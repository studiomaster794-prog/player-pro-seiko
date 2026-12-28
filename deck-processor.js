// Wagner Roots DJ - "agulha virtual" de cada deck.
// Roda no processador de áudio (thread de tempo real), separado da tela.
// Inclui: vinil com tom variável, freio, soltar, scratch, loop, VOLTA/Hot Cue instantâneo sem estalo e repetição de batida (Slip Roll).

const FADE_MS = 6;
const DECLICK_SAMPLES = Math.round(sampleRate * 0.004); // 4 ms em qualquer sample rate; sem rampa de velocidade.

function hermite(x, y0, y1, y2, y3) {
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * x + c2) * x + c1) * x + y1;
}

class DeckProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.L = null; this.R = null; this.len = 0;
    this.pos = 0;          // posição real da agulha (amostras)
    this.slipPos = 0;      // agulha fantasma (mantém o tempo da música durante repetição de batida)
    this.rate = 0;         // velocidade atual (1 = normal)
    this.pitch = 1;        // velocidade do motor (pitch)
    this.nudge = 0;        // ajuste fino temporário
    this.playing = false;  // motor ligado?
    this.mode = 'run';     // 'run' | 'ramp' | 'scratch'
    this.ramp = null;      // { from, to, dur, t, kind }
    this.scratchTarget = 0;
    this.loop = null;      // { start, end }
    this.roll = null;      // { start, end } repetição temporária de batida (1/4, 1/2, 1, 2 tempos)
    this.g = 0; this.gTarget = 0;
    this.gStep = 1 / (FADE_MS * 0.001 * sampleRate);
    this.pending = null;

    // Anti-estalo instantâneo (0 ms de atraso para VOLTA, Hot Cues e saída do Slip Roll)
    this.lastOutL = 0; this.lastOutR = 0;
    this.armDeclick = false;
    this.dcL = 0; this.dcR = 0; this.dcStep = 0;

    this.blockCount = 0;
    this.port.onmessage = (e) => this.onMsg(e.data);
  }

  motorTarget() { return this.playing ? this.pitch * (1 + this.nudge) : 0; }

  onMsg(m) {
    switch (m.type) {
      case 'load':
        if (this.g > 0) { this.gTarget = 0; this.pending = () => this.onMsg(m); return; }
        this.L = m.L; this.R = m.R || m.L; this.len = m.L.length;
        this.loadingL = null; this.loadingR = null; this.loadingLen = 0;
        this.pos = 0; this.slipPos = 0; this.rate = 0; this.playing = false; this.mode = 'run';
        this.ramp = null; this.loop = null; this.roll = null;
        this.g = 0; this.gTarget = 0; this.pending = null;
        this.armDeclick = false; this.dcStep = 0;
        this.report(true);
        break;
      // Carregamento suave em pedacinhos (estilo Virtual DJ) para não engasgar o outro deck!
      case 'loadStart':
        this.loadingLen = m.totalLen | 0;
        this.loadingL = new Float32Array(this.loadingLen);
        this.loadingR = m.stereo ? new Float32Array(this.loadingLen) : null;
        break;
      case 'loadChunk':
        if (!this.loadingL) return;
        this.loadingL.set(m.L, m.offset | 0);
        if (this.loadingR && m.R) this.loadingR.set(m.R, m.offset | 0);
        break;
      case 'loadCommit':
        if (!this.loadingL) return;
        if (this.g > 0) { this.gTarget = 0; this.pending = () => this.onMsg(m); return; }
        this.L = this.loadingL;
        this.R = this.loadingR || this.loadingL;
        this.len = this.loadingLen;
        this.loadingL = null; this.loadingR = null; this.loadingLen = 0;
        this.pos = 0; this.slipPos = 0; this.rate = 0; this.playing = false; this.mode = 'run';
        this.ramp = null; this.loop = null; this.roll = null;
        this.g = 0; this.gTarget = 0; this.pending = null;
        this.armDeclick = false; this.dcStep = 0;
        this.report(true);
        break;
      case 'unload':
        this.L = this.R = null; this.len = 0; this.playing = false; this.rate = 0;
        this.roll = null; this.loop = null; this.g = this.gTarget = 0;
        this.report(true);
        break;
      case 'play':
        if (!this.L) return;
        if (this.pos >= this.len - 2) this.pos = 0;
        this.playing = true; this.mode = 'run'; this.ramp = null; this.pending = null;
        this.rate = this.motorTarget(); this.gTarget = 1;
        this.report(true);
        break;
      case 'pause': {
        this.roll = null;
        const prev = this.pending;
        this.gTarget = 0;
        this.pending = () => { if (prev) prev(); this.playing = false; this.rate = 0; this.mode = 'run'; this.ramp = null; this.report(true); };
        break;
      }
      case 'seek': {
        const f = Math.max(0, Math.min(this.len - 1, m.frame));
        this.slipPos = f;
        if (this.g === 0 && this.gTarget === 0 && !this.pending) { this.pos = f; this.report(true); return; }
        const prev = this.pending;
        const restore = this.gTarget;
        this.gTarget = 0;
        this.pending = () => { if (prev) prev(); this.pos = f; this.slipPos = f; this.gTarget = restore; this.report(true); };
        break;
      }
      // VOLTA e HOT CUE: resposta instantânea (0 ms) e contínua, sem pausa e sem estalo!
      case 'stutter': {
        if (!this.L) return;
        const f = Math.max(0, Math.min(this.len - 2, m.frame));
        this.roll = null;
        this.pending = null;
        this.ramp = null;
        this.mode = 'run';
        this.playing = true;
        this.pos = f;
        this.slipPos = f;
        this.rate = this.motorTarget();
        this.g = 1;
        this.gTarget = 1;
        this.armDeclick = true;
        this.report(true);
        break;
      }
      // REPETIÇÃO DE BATIDA (1/4, 1/2, 1, 2 tempos) com modo SLIP!
      case 'rollStart': {
        if (!this.L) return;
        const span = Math.max(256, Math.round(m.lengthFrames));
        if (!this.playing) {
          if (this.pos >= this.len - 2) this.pos = 0;
          this.playing = true;
          this.mode = 'run';
          this.ramp = null;
          this.pending = null;
          this.rate = this.motorTarget();
          this.g = 1;
          this.gTarget = 1;
          this.armDeclick = true;
        }
        if (!this.roll) {
          this.slipPos = this.pos;
          const s = Math.max(0, Math.min(this.len - 257, this.pos));
          this.roll = { start: s, end: Math.min(this.len - 1, s + span) };
        } else {
          // Trocar tamanho (ex.: de 1 tempo para 1/4) sem soltar mantém o ponto inicial e o slip!
          const s = this.roll.start;
          this.roll = { start: s, end: Math.min(this.len - 1, s + span) };
          if (this.pos >= this.roll.end) {
            this.pos = s + ((this.pos - s) % Math.max(1, this.roll.end - s));
            this.armDeclick = true;
          }
        }
        this.report(true);
        break;
      }
      case 'rollEnd': {
        if (!this.L || !this.roll) return;
        this.pos = Math.max(0, Math.min(this.len - 2, this.slipPos));
        this.roll = null;
        this.armDeclick = true;
        this.report(true);
        break;
      }
      case 'pitch': this.pitch = m.value; break;
      case 'nudge': this.nudge = m.value; break;
      case 'brake':
        if (!this.L || (!this.playing && this.rate === 0)) return;
        this.roll = null;
        this.mode = 'ramp';
        this.ramp = { from: this.rate, to: 0, dur: Math.max(1, m.seconds * sampleRate), t: 0, kind: 'brake' };
        this.report(true);
        break;
      case 'release': {
        if (!this.L) return;
        this.roll = null;
        if (this.pos >= this.len - 2) this.pos = 0;
        const wasRunningFull = this.playing && this.mode === 'run' && this.rate >= this.pitch * 0.9;
        const startRate = !this.playing ? 0 : wasRunningFull ? 0.06 : Math.max(0, this.rate);
        this.playing = true; this.gTarget = 1; this.pending = null; this.mode = 'ramp';
        this.ramp = { from: startRate, to: this.motorTarget(), dur: Math.max(1, m.seconds * sampleRate), t: 0, kind: 'release' };
        this.rate = startRate;
        this.report(true);
        break;
      }
      case 'scratchStart':
        if (!this.L) return;
        this.roll = null;
        this.mode = 'scratch';
        this.ramp = null;
        this.pending = null;
        this.scratchTarget = this.pos;
        this.gTarget = 1;
        this.report(true);
        break;
      case 'scratchMove':
        if (!this.L || this.mode !== 'scratch') return;
        this.scratchTarget = Math.max(0, Math.min(this.len - 1, this.scratchTarget + m.dFrames));
        break;
      case 'scratchEnd':
        if (!this.L || this.mode !== 'scratch') return;
        if (this.playing) {
          this.mode = 'ramp';
          this.gTarget = 1;
          this.ramp = {
            from: this.rate,
            to: this.motorTarget(),
            dur: Math.max(1, 0.24 * sampleRate),
            t: 0,
            kind: 'scratchReturn',
          };
          this.report(true);
        } else {
          this.gTarget = 0;
          this.pending = () => {
            this.pos = Math.max(0, Math.min(this.len - 1, this.scratchTarget));
            this.rate = 0;
            this.mode = 'run';
            this.ramp = null;
            this.report(true);
          };
        }
        break;
      case 'loop':
        this.loop = m.on && m.end > m.start + 64
          ? { start: Math.max(0, m.start), end: Math.min(this.len - 1, m.end) }
          : null;
        this.report(true);
        break;
    }
  }

  report(force) {
    this.blockCount++;
    if (!force && this.blockCount % 2) return;
    const ramp = this.mode === 'scratch' ? 'scratch' : (this.mode === 'ramp' && this.ramp ? this.ramp.kind : null);
    this.port.postMessage({
      type: 'state',
      pos: this.pos,
      slipPos: this.roll ? this.slipPos : this.pos,
      rolling: !!this.roll,
      rate: this.rate,
      playing: this.playing,
      ramp,
      t: currentTime,
    });
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const oL = out[0], oR = out[1] || out[0];
    const n = oL.length;
    const L = this.L, R = this.R;
    if (!L || (this.g === 0 && this.gTarget === 0 && !this.pending && this.mode !== 'scratch' && this.dcStep === 0 && !this.armDeclick)) {
      oL.fill(0); if (oR !== oL) oR.fill(0);
      this.lastOutL = 0; this.lastOutR = 0;
      if (this.pending && this.g === 0) { const p = this.pending; this.pending = null; p(); }
      if (L) this.report(false);
      return true;
    }
    const len = this.len;
    let ended = false;
    for (let i = 0; i < n; i++) {
      // 1) velocidade desta amostra
      if (this.mode === 'ramp') {
        const r = this.ramp; r.t++;
        const x = Math.min(1, r.t / r.dur);
        const to = r.kind === 'brake' ? 0 : this.motorTarget();
        const c = r.kind === 'brake' ? x * (2 - x) * 0.35 + x * 0.65 : 1 - (1 - x) * (1 - x);
        this.rate = r.from + (to - r.from) * c;
        if (x >= 1) {
          const finishedKind = r.kind;
          this.mode = 'run'; this.ramp = null;
          if (finishedKind === 'brake') {
            this.playing = false; this.rate = 0; this.gTarget = 0;
            this.report(true);
            this.port.postMessage({ type: 'brakeDone' });
          } else {
            this.rate = to;
            this.report(true);
            if (finishedKind === 'release') this.port.postMessage({ type: 'releaseDone' });
          }
        }
      } else if (this.mode === 'scratch') {
        const err = this.scratchTarget - this.pos;
        const desired = Math.max(-4.5, Math.min(4.5, err / (0.016 * sampleRate)));
        this.rate += (desired - this.rate) * 0.016;
        if (!this.pending) {
          this.gTarget = (Math.abs(this.rate) > 0.008 || Math.abs(err) > 12) ? 1 : 0;
        }
      } else {
        const tgt = this.motorTarget();
        const d = tgt - this.rate;
        const maxStep = 3 / sampleRate;
        this.rate += d > maxStep ? maxStep : d < -maxStep ? -maxStep : d;
      }

      // 2) envelope de ganho normal (play/pause/seek)
      if (this.g < this.gTarget) this.g = Math.min(this.gTarget, this.g + this.gStep);
      else if (this.g > this.gTarget) this.g = Math.max(this.gTarget, this.g - this.gStep);
      if (this.pending && this.g === 0) { const p = this.pending; this.pending = null; p(); }

      // 3) leitura interpolada + crossfade de 4ms na emenda de loop / roll
      const p = this.pos;
      const i1 = p | 0; const fr = p - i1;
      const i0 = i1 > 0 ? i1 - 1 : 0;
      const i2 = i1 + 1 < len ? i1 + 1 : len - 1;
      const i3 = i1 + 2 < len ? i1 + 2 : len - 1;
      const g = this.g;
      let sL = hermite(fr, L[i0], L[i1], L[i2], L[i3]);
      let sR = hermite(fr, R[i0], R[i1], R[i2], R[i3]);

      const activeLoop = this.roll || this.loop;
      if (activeLoop && this.rate > 0 && activeLoop.start >= 192 && p >= activeLoop.end - 192 && p < activeLoop.end) {
        const a = (p - (activeLoop.end - 192)) / 192;
        const lp = activeLoop.start - 192 + (p - (activeLoop.end - 192));
        const li1 = lp | 0, lfr = lp - li1;
        const li0 = li1 > 0 ? li1 - 1 : 0;
        const li2 = li1 + 1 < len ? li1 + 1 : len - 1;
        const li3 = li1 + 2 < len ? li1 + 2 : len - 1;
        sL = sL * (1 - a) + hermite(lfr, L[li0], L[li1], L[li2], L[li3]) * a;
        sR = sR * (1 - a) + hermite(lfr, R[li0], R[i1 !== undefined ? li1 : 0], R[li2], R[li3]) * a;
      }

      let outL = sL * g;
      let outR = sR * g;

      // Anti-estalo instantâneo ao saltar no VOLTA, Hot Cue ou retorno do Slip Roll
      if (this.armDeclick) {
        this.dcL = this.lastOutL - outL;
        this.dcR = this.lastOutR - outR;
        this.dcStep = DECLICK_SAMPLES;
        this.armDeclick = false;
      }
      if (this.dcStep > 0) {
        const prog = 1 - (this.dcStep / DECLICK_SAMPLES);
        const w = 0.5 * (1 + Math.cos(Math.PI * prog));
        outL += this.dcL * w;
        outR += this.dcR * w;
        this.dcStep--;
      }

      oL[i] = outL;
      oR[i] = outR;
      this.lastOutL = outL;
      this.lastOutR = outR;

      // 4) avançar a agulha (e a agulha fantasma slipPos se estiver em repetição de batida!)
      this.pos += this.rate;
      if (this.roll) {
        this.slipPos += this.rate;
        if (this.loop && this.rate > 0 && this.slipPos >= this.loop.end) {
          this.slipPos -= (this.loop.end - this.loop.start);
        }
        if (this.slipPos >= len - 1) this.slipPos = len - 1;
        if (this.rate > 0 && this.pos >= this.roll.end) {
          this.pos -= (this.roll.end - this.roll.start);
          if (this.roll.start < 192) this.armDeclick = true;
        }
      } else if (this.loop && this.rate > 0 && this.pos >= this.loop.end) {
        this.pos -= (this.loop.end - this.loop.start);
        if (this.loop.start < 192) this.armDeclick = true;
      }

      if (this.pos < 0) { this.pos = 0; if (this.mode !== 'scratch') this.rate = 0; }
      if (this.pos >= len - 1) {
        this.pos = len - 1;
        if (this.mode !== 'scratch' && !this.roll && this.playing) {
          ended = true; this.playing = false; this.rate = 0; this.mode = 'run'; this.ramp = null; this.gTarget = 0;
        }
      }
    }
    if (ended) this.port.postMessage({ type: 'ended' });
    this.report(false);
    return true;
  }
}

registerProcessor('deck-processor', DeckProcessor);
