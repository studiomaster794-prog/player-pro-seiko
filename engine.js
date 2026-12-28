// Wagner Roots DJ - motor de som (mixer, decks, EQ, vinhetas independentes, pré-escuta no fone, limitador)
const PROCESSOR_URL = new URL('./deck-processor.js', import.meta.url).href;
export const RPM = 100 / 3; // 33 1/3 rotações por minuto

const dbToGain = (db) => Math.pow(10, db / 20);

export class DeckAudio {
  constructor(engine, id) {
    this.engine = engine; this.id = id;
    const ctx = engine.ctx;
    this.node = new AudioWorkletNode(ctx, 'deck-processor', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    // EQ (graves / médios / agudos)
    this.eqLow = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 220, gain: 0 });
    this.eqMid = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 1000, Q: 0.7, gain: 0 });
    this.eqHigh = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 3200, gain: 0 });
    this.fader = new GainNode(ctx, { gain: 1 });     // volume do canal na festa
    this.xfade = new GainNode(ctx, { gain: 1 });     // parte do crossfader na festa
    this.cueSend = new GainNode(ctx, { gain: 0 });   // envio PRÉ-FADER para o FONE (0 = desligado, 1 = no fone)
    this.analyser = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
    // Leitura independente dos graves: esta ramificacao nao altera o som da festa.
    this.bassFilter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 180, Q: 0.707 });
    this.bassAnalyser = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
    this.bassBuf = new Float32Array(1024);
    this.bassLight = 0;
    this.bassLightAt = ctx.currentTime;

    this.node.connect(this.eqLow).connect(this.eqMid).connect(this.eqHigh);
    // Caminho da FESTA (somente música dos decks — sem ducking de vinheta!)
    this.eqHigh.connect(this.fader);
    this.fader.connect(this.analyser);
    this.fader.connect(this.bassFilter).connect(this.bassAnalyser);
    this.fader.connect(this.xfade).connect(engine.decksBus);
    // Caminho do FONE (pré-fader e pré-crossfader — nunca vaza para a festa!)
    this.eqHigh.connect(this.cueSend).connect(engine.cueDecksBus);

    this.cueEnabled = false;
    this.bpm = 120;
    this.sr = ctx.sampleRate; this.length = 0; this.loaded = false;
    this.st = { pos: 0, slipPos: 0, rolling: false, rate: 0, playing: false, ramp: null, at: performance.now() };
    this.onEnded = null; this.onBrakeDone = null; this.onReleaseDone = null;
    this.meterBuf = new Float32Array(1024);
    this.node.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'state') {
        this.st = {
          pos: m.pos,
          slipPos: m.slipPos ?? m.pos,
          rolling: !!m.rolling,
          rate: m.rate,
          playing: m.playing,
          ramp: m.ramp || null,
          at: performance.now(),
        };
      } else if (m.type === 'ended') {
        this.st.playing = false; this.st.rate = 0; this.st.ramp = null; this.st.rolling = false;
        this.onEnded && this.onEnded();
      } else if (m.type === 'brakeDone') {
        this.st.playing = false; this.st.rate = 0; this.st.ramp = null;
        this.onBrakeDone && this.onBrakeDone();
      } else if (m.type === 'releaseDone') {
        this.st.ramp = null;
        this.onReleaseDone && this.onReleaseDone();
      }
    };
  }
  post(m, transfer) { this.node.port.postMessage(m, transfer || []); }

  load(audioBuffer) {
    const L = audioBuffer.getChannelData(0).slice();
    const R = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1).slice() : null;
    this.length = L.length; this.loaded = true;
    this.loopRange = null;
    this.bpm = 120;
    this.st = { pos: 0, slipPos: 0, rolling: false, rate: 0, playing: false, ramp: null, at: performance.now() };
    this.post({ type: 'load', L, R }, R ? [L.buffer, R.buffer] : [L.buffer]);
  }
  async loadSmooth(audioBuffer, { gentle = false, onProgress = null } = {}) {
    const token = (this._loadToken = (this._loadToken || 0) + 1);
    const srcL = audioBuffer.getChannelData(0);
    const stereo = audioBuffer.numberOfChannels > 1;
    const srcR = stereo ? audioBuffer.getChannelData(1) : null;
    const totalLen = srcL.length;

    // Se o outro deck estiver parado, carrega direto e rapidinho
    if (!gentle || totalLen === 0) {
      this.load(audioBuffer);
      onProgress && onProgress(100);
      return true;
    }

    // Se o outro deck estiver tocando, envia a música em pedacinhos pequenos
    // ao longo de ~2 a 3 segundos (estilo Virtual DJ) para não engasgar!
    const chunkSize = 65536; // ~256 KB por pedaço
    const numChunks = Math.max(1, Math.ceil(totalLen / chunkSize));
    const targetMs = Math.min(2800, Math.max(1400, numChunks * 14));
    const delayMs = Math.max(10, Math.min(28, Math.round(targetMs / numChunks)));

    this.post({ type: 'loadStart', totalLen, stereo });
    let offset = 0;
    while (offset < totalLen) {
      if (this._loadToken !== token) return false; // cancelado por outra música
      const end = Math.min(totalLen, offset + chunkSize);
      const chunkL = srcL.slice(offset, end);
      const chunkR = srcR ? srcR.slice(offset, end) : null;
      this.post(
        { type: 'loadChunk', offset, L: chunkL, R: chunkR },
        chunkR ? [chunkL.buffer, chunkR.buffer] : [chunkL.buffer]
      );
      offset = end;
      onProgress && onProgress(Math.round((offset / totalLen) * 95));
      await new Promise(r => setTimeout(r, delayMs));
    }

    if (this._loadToken !== token) return false;
    this.length = totalLen;
    this.loaded = true;
    this.loopRange = null;
    this.bpm = 120;
    this.st = { pos: 0, slipPos: 0, rolling: false, rate: 0, playing: false, ramp: null, at: performance.now() };
    this.post({ type: 'loadCommit' });
    onProgress && onProgress(100);
    return true;
  }
  async loadAsync(audioBuffer) {
    return this.loadSmooth(audioBuffer, { gentle: false });
  }
  /** Detecta o BPM real da música em ~15 ms (offline) para que 1/4, 1/2, 1 e 2 tempos caiam cravados na batida */
  static detectBpm(audioBuffer) {
    const sr = audioBuffer.sampleRate;
    const ch = audioBuffer.getChannelData(0);
    const dur = ch.length / sr;
    if (dur < 3) return 120;
    const sliceSec = Math.min(28, dur);
    const startSample = Math.floor(Math.max(0, (dur - sliceSec) * 0.35) * sr);
    const hop = Math.max(1, Math.floor(sr / 200)); // envelope a 200 Hz
    const envLen = Math.floor((sliceSec * sr) / hop);
    if (envLen < 400) return 120;
    const env = new Float32Array(envLen);
    let prevE = 0, totalFlux = 0;
    for (let i = 0; i < envLen; i++) {
      let sum = 0;
      const base = startSample + i * hop;
      for (let j = 0; j < hop; j += 4) { const s = ch[base + j] || 0; sum += s * s; }
      const e = Math.sqrt(sum);
      const flux = e > prevE ? e - prevE : 0;
      env[i] = flux;
      totalFlux += flux;
      prevE = e;
    }
    if (totalFlux / envLen < 1e-4) return 120; // sinal contínuo sem batida
    const envRate = sr / hop;
    const minLag = Math.round((60 / 165) * envRate);
    const maxLag = Math.round((60 / 72) * envRate);
    let bestLag = Math.round((60 / 120) * envRate), bestCorr = -1;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < envLen - lag; i++) corr += env[i] * env[i + lag];
      // leve preferência pela faixa central de DJ (90..145 BPM) contra múltiplos/metades
      const bpm = (60 * envRate) / lag;
      const weight = (bpm >= 88 && bpm <= 148) ? 1.08 : 1.0;
      if (corr * weight > bestCorr) { bestCorr = corr * weight; bestLag = lag; }
    }
    const detected = (60 * envRate) / bestLag;
    return Math.max(70, Math.min(170, Math.round(detected * 10) / 10));
  }
  /** VOLTA / Hot Cue instantâneo: salta em 0 ms para sec e continua tocando sem pausa e sem estalo */
  stutter(sec) {
    if (!this.loaded) return false;
    const f = Math.max(0, Math.min(this.length - 2, sec * this.sr));
    this.post({ type: 'stutter', frame: f });
    this.st.pos = f;
    this.st.slipPos = f;
    this.st.playing = true;
    this.st.rolling = false;
    this.st.ramp = null;
    this.st.at = performance.now();
    return true;
  }
  /** Liga a repetição temporária de batida (beats = 0.25, 0.5, 1, 2) mantendo o tempo em modo Slip */
  rollStart(beats) {
    if (!this.loaded) return false;
    const beatSec = 60 / (this.bpm || 120);
    const lengthFrames = Math.round(beats * beatSec * this.sr);
    this.st.playing = true;
    this.st.rolling = true;
    this.post({ type: 'rollStart', lengthFrames });
    return true;
  }
  /** Solta a repetição de batida: a música continua exatamente onde estaria sem perder o ritmo! */
  rollEnd() {
    if (!this.loaded) return;
    this.st.rolling = false;
    this.post({ type: 'rollEnd' });
  }
  play() { this.post({ type: 'play' }); this.st.playing = true; this.st.ramp = null; }
  pause() { this.post({ type: 'pause' }); this.st.playing = false; this.st.ramp = null; }
  seek(sec) {
    const f = Math.max(0, Math.min(this.length - 1, sec * this.sr));
    this.post({ type: 'seek', frame: f });
    this.st.pos = f; this.st.at = performance.now();
  }
  setPitch(v) { this.post({ type: 'pitch', value: v }); }
  setNudge(v) { this.post({ type: 'nudge', value: v }); }
  brake(sec) {
    if (!this.loaded || (!this.st.playing && this.st.rate === 0)) return false;
    this.st.ramp = 'brake';
    this.post({ type: 'brake', seconds: sec });
    return true;
  }
  release(sec) {
    if (!this.loaded) return false;
    this.st.playing = true; this.st.ramp = 'release';
    this.post({ type: 'release', seconds: sec });
    return true;
  }
  scratchStart() {
    if (!this.loaded) return false;
    this.st.ramp = 'scratch';
    this.post({ type: 'scratchStart' });
    return true;
  }
  scratchMoveSeconds(deltaSec) {
    if (!this.loaded) return;
    this.post({ type: 'scratchMove', dFrames: deltaSec * this.sr });
  }
  scratchEnd() {
    if (!this.loaded) return;
    this.post({ type: 'scratchEnd' });
  }
  setLoop(on, startSec = 0, endSec = 0) {
    if (!this.loaded || !on) {
      this.loopRange = null;
      this.post({ type: 'loop', on: false });
      return;
    }
    const s = Math.max(0, Math.min(this.duration - 0.05, startSec));
    const e = Math.max(s + 0.05, Math.min(this.duration, endSec));
    this.loopRange = { start: s, end: e };
    this.post({ type: 'loop', on: true, start: Math.round(s * this.sr), end: Math.round(e * this.sr) });
  }

  get duration() { return this.length / this.sr; }
  get isPlaying() { return this.st.playing; }
  get isRolling() { return !!this.st.rolling; }
  get rampKind() { return this.st.ramp; }
  position() {
    const s = this.st;
    let p = s.pos + s.rate * this.sr * (performance.now() - s.at) / 1000;
    if (p < 0) p = 0; if (p > this.length) p = this.length;
    return p / this.sr;
  }
  slipPosition() {
    const s = this.st;
    let p = (s.slipPos ?? s.pos) + s.rate * this.sr * (performance.now() - s.at) / 1000;
    if (p < 0) p = 0; if (p > this.length) p = this.length;
    return p / this.sr;
  }
  rate() { return this.st.rate; }

  setVolume(v) { this.engine.ramp(this.fader.gain, v * v); }
  setCue(on) {
    this.cueEnabled = !!on;
    this.engine.ramp(this.cueSend.gain, this.cueEnabled ? 1 : 0);
  }
  setEqNorm(band, normVal) {
    const v = Math.max(-1, Math.min(1, normVal));
    const db = v >= 0 ? v * 12 : v * 26;
    this.setEq(band, db);
  }
  setEq(band, db) {
    const node = band === 'low' ? this.eqLow : band === 'mid' ? this.eqMid : this.eqHigh;
    this.engine.ramp(node.gain, db);
  }
  bassIntensity(active) {
    const now = this.engine.ctx.currentTime;
    const dt = Math.max(0, Math.min(0.1, now - this.bassLightAt));
    this.bassLightAt = now;
    if (!active || !this.loaded) { this.bassLight = 0; return 0; }
    this.bassAnalyser.getFloatTimeDomainData(this.bassBuf);
    let energy = 0;
    for (const sample of this.bassBuf) energy += sample * sample;
    const rms = Math.sqrt(energy / this.bassBuf.length);
    // Limiar de silencio e intensidade absoluta: grave forte = luz mais intensa.
    const target = Math.pow(Math.min(1, Math.max(0, (rms - 0.003) / 0.32)), 0.8);
    const response = 1 - Math.exp(-dt / (target > this.bassLight ? 0.012 : 0.09));
    this.bassLight += (target - this.bassLight) * response;
    return this.bassLight;
  }
  peak() {
    this.analyser.getFloatTimeDomainData(this.meterBuf);
    let m = 0; for (let i = 0; i < this.meterBuf.length; i++) { const a = Math.abs(this.meterBuf[i]); if (a > m) m = a; }
    return m;
  }
}

export class Engine {
  async init() {
    this.ctx = new AudioContext({ latencyHint: 'playback' });
    await this.ctx.audioWorklet.addModule(PROCESSOR_URL);
    const ctx = this.ctx;

    // -------- 1. Barramento exclusivo das MÚSICAS (Decks A + B) --------
    // O limitador fica SOMENTE nos decks, para que nenhuma vinheta jamais faça o volume da música baixar ou oscilar!
    this.decksBus = new GainNode(ctx, { gain: 1 });
    this.limiter = new DynamicsCompressorNode(ctx, { threshold: -3, knee: 0, ratio: 20, attack: 0.001, release: 0.12 });
    this.decksClip = new WaveShaperNode(ctx, { curve: Engine.softClipCurve(), oversample: '2x' });
    this.decksOutAnalyser = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });

    // -------- 2. Barramento exclusivo das VINHETAS (16 Pads) --------
    // Tem sua própria alavanca geral de volume (samplerMaster) e nunca mexe no ganho dos decks!
    this.samplerBus = new GainNode(ctx, { gain: 1 });
    this.samplerMaster = new GainNode(ctx, { gain: 1 });
    this.samplerClip = new WaveShaperNode(ctx, { curve: Engine.softClipCurve(), oversample: '2x' });
    this.samplerAnalyser = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
    this.samplerBus.connect(this.samplerMaster).connect(this.samplerClip);
    this.samplerClip.connect(this.samplerAnalyser);

    // -------- 3. Saída Principal (FESTA): soma linear limpa + Volume Master geral --------
    this.partySum = new GainNode(ctx, { gain: 1 });
    this.master = new GainNode(ctx, { gain: 1 });
    this.masterAnalyser = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });

    this.decksBus.connect(this.limiter).connect(this.decksClip);
    this.decksClip.connect(this.decksOutAnalyser);
    this.decksClip.connect(this.partySum);
    this.samplerClip.connect(this.partySum);
    this.partySum.connect(this.master);
    this.master.connect(this.masterAnalyser);
    this.master.connect(ctx.destination);

    // -------- 4. Barramento Independente de Pré-escuta (FONE) --------
    this.cueDecksBus = new GainNode(ctx, { gain: 1 });
    this.cueMixCue = new GainNode(ctx, { gain: 1 });
    this.cueMixParty = new GainNode(ctx, { gain: 0 });
    this.cueMaster = new GainNode(ctx, { gain: 0.85 * 0.85 });
    this.cueClip = new WaveShaperNode(ctx, { curve: Engine.softClipCurve(), oversample: '2x' });
    this.cueAnalyser = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });
    this.cueStreamDest = new MediaStreamAudioDestinationNode(ctx, { channelCount: 2 });

    this.cueDecksBus.connect(this.cueMixCue);
    this.partySum.connect(this.cueMixParty); // cópia de leitura da festa para comparar no fone
    this.cueMixCue.connect(this.cueMaster);
    this.cueMixParty.connect(this.cueMaster);
    this.cueMaster.connect(this.cueClip);
    this.cueClip.connect(this.cueAnalyser);
    this.cueClip.connect(this.cueStreamDest);

    this.cueAudio = new Audio();
    this.cueAudio.srcObject = this.cueStreamDest.stream;
    this.cueAudio.muted = true;
    this.cueHardwareActive = false;
    this.mainSinkId = 'default';
    this.cueSinkId = 'none';

    this.decks = { A: new DeckAudio(this, 'A'), B: new DeckAudio(this, 'B') };
    this.meterBuf = new Float32Array(2048);
    this.cueMeterBuf = new Float32Array(2048);
    this.samplerMeterBuf = new Float32Array(1024);
    this.xf = 0;
    this.activePads = new Map();
    this.setCrossfader(0);
    this.setCueMix(-1);
  }

  static softClipCurve() {
    const n = 4096, c = new Float32Array(n), knee = 0.9;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
      const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
      c[i] = Math.sign(x) * Math.min(y, 0.995);
    }
    return c;
  }

  ramp(param, value) { param.setTargetAtTime(value, this.ctx.currentTime, 0.015); }

  setCrossfader(x) {
    this.xf = x;
    const t = (x + 1) / 2;
    this.ramp(this.decks.A.xfade.gain, Math.cos(t * Math.PI / 2));
    this.ramp(this.decks.B.xfade.gain, Math.sin(t * Math.PI / 2));
  }
  setMaster(v) { this.ramp(this.master.gain, v * v * dbToGain(0)); }

  // ---------- Controles do FONE ----------
  setCueVolume(v) {
    const clamped = Math.max(0, Math.min(1.2, v));
    this.ramp(this.cueMaster.gain, clamped * clamped);
  }
  setCueMix(mix) {
    this.cueMixVal = Math.max(-1, Math.min(1, mix));
    const t = (this.cueMixVal + 1) / 2;
    this.ramp(this.cueMixCue.gain, Math.cos(t * Math.PI / 2));
    this.ramp(this.cueMixParty.gain, Math.sin(t * Math.PI / 2));
  }
  cuePeak() {
    this.cueAnalyser.getFloatTimeDomainData(this.cueMeterBuf);
    let m = 0; for (let i = 0; i < this.cueMeterBuf.length; i++) { const a = Math.abs(this.cueMeterBuf[i]); if (a > m) m = a; }
    return m;
  }

  async applyAudioOutputs(mainId, cueId, effectiveMainRealId) {
    const targetMain = (!mainId || mainId === 'default') ? '' : mainId;
    if (typeof this.ctx.setSinkId === 'function') {
      try {
        await this.ctx.setSinkId(targetMain);
        this.mainSinkId = mainId || 'default';
      } catch (err) {
        await this.ctx.setSinkId('');
        this.mainSinkId = 'default';
        throw err;
      }
    }

    const sameAsMain = !cueId || cueId === 'none' || cueId === mainId || (effectiveMainRealId && cueId === effectiveMainRealId);
    if (sameAsMain) {
      this.cueHardwareActive = false;
      this.cueSinkId = sameAsMain && cueId && cueId !== 'none' ? cueId : 'none';
      this.cueAudio.muted = true;
      try { this.cueAudio.pause(); } catch { /* ok */ }
      return { mainOk: true, cueActive: false, reason: cueId && cueId !== 'none' ? 'same-device' : 'none' };
    }

    try {
      if (typeof this.cueAudio.setSinkId === 'function') {
        await this.cueAudio.setSinkId(cueId);
      }
      this.cueSinkId = cueId;
      this.cueAudio.muted = false;
      await this.cueAudio.play();
      this.cueHardwareActive = true;
      return { mainOk: true, cueActive: true, reason: 'ok' };
    } catch {
      this.cueHardwareActive = false;
      this.cueAudio.muted = true;
      try { this.cueAudio.pause(); } catch { /* ok */ }
      return { mainOk: true, cueActive: false, reason: 'error' };
    }
  }

  playTestTone(target = 'main') {
    const ctx = this.ctx, now = ctx.currentTime;
    const osc = new OscillatorNode(ctx, { type: 'sine', frequency: target === 'main' ? 523.25 : 783.99 });
    const g = new GainNode(ctx, { gain: 0.0001 });
    g.gain.exponentialRampToValueAtTime(0.25, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    osc.connect(g);
    if (target === 'main') g.connect(this.partySum);
    else g.connect(this.cueMaster);
    osc.start(now);
    osc.stop(now + 0.48);
  }

  // ---------- Vinhetas (100% independentes do volume da música!) ----------
  /** Alavanca geral de volume das vinhetas (0 a 1.2) — altera SOMENTE as vinhetas */
  setSamplerVolume(v) {
    const clamped = Math.max(0, Math.min(1.4, v));
    this.ramp(this.samplerMaster.gain, clamped * clamped);
  }
  samplerPeak() {
    this.samplerAnalyser.getFloatTimeDomainData(this.samplerMeterBuf);
    let m = 0; for (let i = 0; i < this.samplerMeterBuf.length; i++) { const a = Math.abs(this.samplerMeterBuf[i]); if (a > m) m = a; }
    return m;
  }
  isPadPlaying(index) { return this.activePads.has(index); }
  padProgress(index) {
    const e = this.activePads.get(index);
    if (!e) return null;
    return Math.max(0, Math.min(1, (this.ctx.currentTime - e.startedAt) / Math.max(0.01, e.duration)));
  }
  playPad(index, audioBuffer, volume = 1, onEnd = null) {
    if (this.activePads.has(index)) this.stopPad(index);
    const ctx = this.ctx;
    const src = new AudioBufferSourceNode(ctx, { buffer: audioBuffer });
    const gain = new GainNode(ctx, { gain: Math.max(0, volume * volume) });
    src.connect(gain).connect(this.samplerBus);
    const entry = { src, gain, startedAt: ctx.currentTime, duration: audioBuffer.duration, onEnd };
    this.activePads.set(index, entry);
    src.onended = () => {
      if (this.activePads.get(index) === entry) {
        this.activePads.delete(index);
        try { src.disconnect(); gain.disconnect(); } catch { /* ok */ }
        if (entry.onEnd) entry.onEnd();
      }
    };
    src.start();
  }
  setPadLiveVolume(index, volume) {
    const e = this.activePads.get(index);
    if (e) this.ramp(e.gain.gain, Math.max(0, volume * volume));
  }
  stopPad(index) {
    const e = this.activePads.get(index);
    if (!e) return false;
    this.activePads.delete(index);
    const now = this.ctx.currentTime;
    e.gain.gain.setTargetAtTime(0, now, 0.004);
    const cb = e.onEnd; e.onEnd = null;
    setTimeout(() => {
      try { e.src.stop(); e.src.disconnect(); e.gain.disconnect(); } catch { /* ok */ }
    }, 30);
    if (cb) cb();
    return true;
  }
  stopAllPads() {
    for (const k of [...this.activePads.keys()]) this.stopPad(k);
  }

  masterPeak() {
    this.masterAnalyser.getFloatTimeDomainData(this.meterBuf);
    let m = 0; for (let i = 0; i < this.meterBuf.length; i++) { const a = Math.abs(this.meterBuf[i]); if (a > m) m = a; }
    return m;
  }
  async decode(bytes) {
    const raw = bytes instanceof ArrayBuffer
      ? bytes
      : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    // Usa um contexto separado (offline) para não engasgar o som que já está tocando!
    if (!this.decodeCtx && typeof OfflineAudioContext !== 'undefined') {
      try {
        this.decodeCtx = new OfflineAudioContext(2, 1, this.ctx.sampleRate || 44100);
      } catch {
        this.decodeCtx = null;
      }
    }
    const decoder = this.decodeCtx || this.ctx;
    return decoder.decodeAudioData(raw);
  }
}
