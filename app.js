import { Engine, RPM } from './engine.js';
import { PlayedTracker } from './played-tracker.js';

const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const readSettings=()=>{try{return JSON.parse(localStorage.getItem('seiko-dj-v1'))||{}}catch{return {}}};
const saved=readSettings();
const DEFAULT_PAD_COLORS=['#e6243a','#ff731d','#f5bd1f','#1fd14b','#1296ff','#9c2bff'];
const state={
  played:saved.played||{},
  queue:saved.queue||[],
  logo:saved.logo||'',
  logoSize:saved.logoSize||1,
  brake:3,
  pads:Array.from({length:6},(_,i)=>({...{name:'Vinheta '+(i+1),color:DEFAULT_PAD_COLORS[i],volume:1,fileId:null},...saved.pads?.[i]}))
};
let storageWarned=false;
function save(){try{localStorage.setItem('seiko-dj-v1',JSON.stringify(state))}catch{if(!storageWarned){storageWarned=true;toast('Não foi possível salvar as configurações. Verifique o espaço do navegador.')}}}
function toast(msg){const t=document.createElement('div');t.className='toast';t.textContent=msg;$('#toasts').append(t);setTimeout(()=>t.remove(),5500)}
const dbPromise=new Promise((resolve,reject)=>{const req=indexedDB.open('seiko-mobile-files',1);req.onupgradeneeded=()=>req.result.createObjectStore('files',{keyPath:'id'});req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
async function dbAction(mode,fn){const db=await dbPromise;return new Promise((resolve,reject)=>{const tx=db.transaction('files',mode);let result;const req=fn(tx.objectStore('files'));req.onsuccess=()=>result=req.result;tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Armazenamento cancelado'))})}
const files=new Map();let hidePlayed=false;
const muted={pad:false,A:false,B:false,master:false};
const engine=new Engine();let init=null;
async function audioReady(){if(!init){init=engine.init().catch(e=>{init=null;if(location.protocol==='file:')throw new Error('O navegador bloqueou o áudio de arquivo local. Use testar-no-pc.cmd.');throw e});if(engine.ctx)engine.ctx.resume().catch(()=>{})}await init;await engine.ctx.resume();return engine}
async function safely(fn){try{await fn()}catch(e){console.error(e);toast('Não foi possível concluir: '+(e.message||e))}}
function bind(id,fn){$(id).addEventListener('click',()=>safely(fn))}
function tab(name){$$('.page').forEach(p=>p.hidden=p.id!==name);$$('nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===name));if(name==='decks')Object.values(decks).forEach(drawWave)}
$$('nav button').forEach(b=>b.onclick=()=>tab(b.dataset.tab));
function fmt(sec){sec=Math.max(0,Number(sec)||0);return `${Math.floor(sec/60)}:${String(Math.floor(sec%60)).padStart(2,'0')}`}
const hour=iso=>new Date(iso).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});

const ICON_NOTE='<svg class="deck-note" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
const ICON_VOLTA='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
const ICON_SPK_ON='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
const ICON_SPK_OFF='<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>';

const decks={};
for(const id of ['A','B']){
  const el=document.createElement('article');
  el.className='deck '+id.toLowerCase();
  el.innerHTML=`
    <div class="deck-head">
      <span class="deck-id">${id}</span>
      ${ICON_NOTE}
      <span class="deck-title">Sem música</span>
      <button type="button" class="deck-more" data-action="choose" aria-label="Escolher música para o Deck ${id}" title="Escolher música">•••</button>
    </div>
    <div class="wave-row">
      <span class="times-val elapsed">0:00</span>
      <canvas class="wave" aria-label="Forma de onda do Deck ${id}"></canvas>
      <span class="times-val remain">-0:00</span>
    </div>
    <div class="deck-stage">
      <div class="pitch-box" title="Velocidade (toque duplo para zerar)">
        <span class="pitch-sign">+</span>
        <div class="pitch-slot">
          <input class="pitch" type="range" min="-.16" max=".16" step=".001" value="0" aria-label="Pitch do Deck ${id}">
        </div>
        <span class="pitch-sign">−</span>
        <span class="pitch-readout"></span>
      </div>
      <div class="disc-wrap">
        <div class="disc">
          <div class="disc-face"><img alt="Logo"><span class="marker"></span></div>
        </div>
      </div>
      <div class="side-btns">
        <button type="button" data-action="zoom-reset" aria-label="Zoom normal">1x</button>
        <button type="button" data-action="zoom-in" aria-label="Aumentar zoom">+</button>
        <button type="button" data-action="zoom-out" aria-label="Diminuir zoom">−</button>
        <button type="button" class="volta" data-action="volta" aria-label="Volta rápida" title="VOLTA">${ICON_VOLTA}</button>
      </div>
    </div>
    <div class="controls">
      <button type="button" class="play" data-action="play">▶ PLAY</button>
      <button type="button" data-action="pause">Ⅱ PAUSE</button>
      <button type="button" class="stop" data-action="stop" title="Parar e voltar para o início">■ STOP</button>
      <button type="button" data-action="cue">CUE</button>
      <button type="button" class="brake" data-action="brake">FREIO</button>
      <button type="button" class="fade" data-action="fade" title="Baixar o volume em 3 segundos">FADE 3s</button>
      <button type="button" data-action="choose">+ MÚSICA</button>
    </div>`;
  $('#deck-grid').append(el);
  const d={id,el,track:null,cue:0,tracker:null,peaks:null,zoom:1,volume:.9,pitch:0,eq:{low:0,mid:0,high:0},scratch:false,fade:null};
  decks[id]=d;
  el.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>safely(()=>deckAction(d,b.dataset.action)));
  const pitchInput=el.querySelector('.pitch'), pitchReadout=el.querySelector('.pitch-readout');
  const setPitchUi=val=>{
    d.pitch=val;
    pitchInput.value=val;
    pitchReadout.textContent=Math.abs(val)<0.0005?'':(val>0?'+':'')+(val*100).toFixed(1)+'%';
    engine.decks?.[id].setPitch(1+d.pitch);
  };
  pitchInput.oninput=e=>setPitchUi(+e.target.value);
  pitchInput.ondblclick=()=>setPitchUi(0);

  const disc=el.querySelector('.disc');let angle=0;
  const ang=e=>{const r=disc.getBoundingClientRect();return Math.atan2(e.clientY-r.top-r.height/2,e.clientX-r.left-r.width/2)};
  disc.onpointerdown=e=>{if(!d.track||!engine.decks[id].scratchStart())return;disc.setPointerCapture(e.pointerId);d.scratch=true;angle=ang(e)};
  disc.onpointermove=e=>{if(!d.scratch)return;const a=ang(e);let delta=a-angle;if(delta>Math.PI)delta-=2*Math.PI;if(delta<-Math.PI)delta+=2*Math.PI;angle=a;engine.decks[id].scratchMoveSeconds(delta/(2*Math.PI)*60/RPM)};
  disc.onpointerup=disc.onpointercancel=disc.onlostpointercapture=()=>{if(d.scratch){d.scratch=false;engine.decks[id].scratchEnd()}};
  const wave=el.querySelector('.wave');
  wave.onpointerdown=e=>{if(!d.track)return;const r=wave.getBoundingClientRect(),a=engine.decks[id];const range=waveRange(d);a.seek(range.start+(e.clientX-r.left)/r.width*range.span);d.tracker.previous=null};
}

function updateLogo(){for(const d of Object.values(decks)){d.el.querySelector('.disc-face img').src=state.logo||'assets/logo-studio-seiko.png';d.el.style.setProperty('--logo-size',state.logoSize)}}
updateLogo();

function applyMixer(){
  if(!engine.decks)return;
  for(const d of Object.values(decks)){
    const a=engine.decks[d.id];
    a.setVolume(muted[d.id]?0:d.volume);
    a.setPitch(d.pitch+1);
    for(const [band,val] of Object.entries(d.eq))a.setEqNorm(band,val);
  }
  engine.setMaster(muted.master?0:+$('#master').value);
  engine.setCrossfader(+$('#cross').value);
  engine.setSamplerVolume(muted.pad?0:+$('#pad-volume').value);
}

async function loadTrack(id,key){
  const d=decks[id],t=files.get(key);
  if(!t){toast('Arquivo indisponível. Adicione a pasta novamente.');return false}
  if(d.loading)return false;
  d.loading=true;
  const titleEl=d.el.querySelector('.deck-title');
  const otherId=id==='A'?'B':'A';
  const gentle=!!engine.decks?.[otherId]?.isPlaying;
  try{
    await audioReady();
    const a=engine.decks[id];
    titleEl.textContent=`⏳ CARREGANDO... ${t.name}`;
    if(gentle)tab('decks');
    const raw=await t.file.arrayBuffer();
    const buf=await engine.decode(raw);
    cancelFade(d,true);
    a.pause();
    const ok=a.loadSmooth
      ?await a.loadSmooth(buf,{gentle,onProgress:pct=>{if(d.loading)titleEl.textContent=`⏳ ${pct}% • ${t.name}`}})
      :(a.load(buf),true);
    if(!ok)return false;
    const peaks=gentle?await makePeaksAsync(buf):makePeaks(buf);
    d.track=t;d.cue=0;d.tracker=new PlayedTracker(buf.duration);d.zoom=1;d.peaks=peaks;
    titleEl.textContent=t.name;
    applyMixer();drawWave(d);
    const mark=state.played[t.id];
    if(mark)toast(`⚠ Já tocou ${mark.count}x — última vez às ${hour(mark.lastPlayed)}`);
    if(!gentle)tab('decks');
    return true;
  }catch(err){
    if(!d.track)titleEl.textContent='SEM MÚSICA';
    throw err;
  }finally{d.loading=false}
}

function markPlayed(d){const entry=state.played[d.track.id];state.played[d.track.id]={count:(entry?.count||0)+1,lastPlayed:new Date().toISOString()};save();renderLibrary()}

function setDeckFaderUi(id,val){
  const mix=$(`#mix-vol-${id}`), live=$(`#live-${id.toLowerCase()}`);
  if(mix)mix.value=val;
  if(live)live.value=val;
}
function cancelFade(d,restore=true){
  if(!d.fade)return;
  cancelAnimationFrame(d.fade.raf);
  const startVol=d.fade.startVol;
  d.fade=null;
  d.el.querySelector('.fade')?.classList.remove('active');
  if(restore){
    d.volume=startVol;
    setDeckFaderUi(d.id,startVol);
    if(engine.decks)engine.decks[d.id].setVolume(muted[d.id]?0:startVol);
  }
}
function startFade(d,seconds=3){
  const a=engine.decks?.[d.id];
  if(!a)return;
  if(d.fade){cancelFade(d,true);return}
  if(!a.isPlaying)return;
  const startVol=d.volume, started=performance.now(), duration=seconds*1000;
  const btn=d.el.querySelector('.fade');
  btn?.classList.add('active');
  const tick=()=>{
    if(!d.fade)return;
    const t=Math.min(1,(performance.now()-started)/duration);
    const cur=startVol*(1-t);
    d.volume=cur;
    setDeckFaderUi(d.id,cur);
    a.setVolume(muted[d.id]?0:cur);
    if(t>=1){
      d.fade=null;
      btn?.classList.remove('active');
      a.pause();
      d.volume=startVol;
      setDeckFaderUi(d.id,startVol);
      a.setVolume(muted[d.id]?0:startVol);
      return;
    }
    d.fade.raf=requestAnimationFrame(tick);
  };
  d.fade={startVol,raf:requestAnimationFrame(tick)};
}

async function deckAction(d,action){
  if(action==='choose'){tab('library');return}
  if(action.startsWith('zoom')){d.zoom=action==='zoom-reset'?1:Math.max(1,Math.min(16,d.zoom*(action==='zoom-in'?2:.5)));drawWave(d);return}
  if(!d.track){toast(`Escolha uma música para o Deck ${d.id}.`);tab('library');return}
  await audioReady();
  const a=engine.decks[d.id];
  if(action==='fade'){startFade(d,3);return}
  cancelFade(d,true);
  if(action==='play'){if(a.position()>=a.duration-.1&&d.tracker.marked)d.tracker=new PlayedTracker(a.duration);d.tracker.eligible=true;a.play()}
  else if(action==='pause')a.pause();
  else if(action==='stop'){a.pause();a.seek(0);if(d.tracker)d.tracker.previous=null}
  else if(action==='volta'){d.tracker.previous=null;a.stutter(d.cue)}
  else if(action==='cue'){if(a.isPlaying){a.pause();a.seek(d.cue)}else{d.cue=a.position();toast(`CUE ${d.id}: ${fmt(d.cue)}`)}d.tracker.previous=null}
  else if(action==='brake')a.brake(3);
}

function makePeaks(buf){const ch=buf.getChannelData(0),n=900,p=new Float32Array(n);for(let i=0;i<n;i++){const start=Math.floor(i*ch.length/n),end=Math.floor((i+1)*ch.length/n),step=Math.max(1,Math.floor((end-start)/24));let peak=0;for(let j=start;j<end;j+=step)peak=Math.max(peak,Math.abs(ch[j]));p[i]=peak}return p}
async function makePeaksAsync(buf){
  const ch=buf.getChannelData(0),n=900,p=new Float32Array(n),slice=180;
  for(let i=0;i<n;i++){
    const start=Math.floor(i*ch.length/n),end=Math.floor((i+1)*ch.length/n),step=Math.max(1,Math.floor((end-start)/24));
    let peak=0;for(let j=start;j<end;j+=step)peak=Math.max(peak,Math.abs(ch[j]));
    p[i]=peak;
    if(i%slice===slice-1)await new Promise(r=>setTimeout(r,8));
  }
  return p;
}
function waveRange(d){const a=engine.decks?.[d.id],duration=a?.duration||1,span=duration/d.zoom;return {start:Math.max(0,Math.min(duration-span,(a?.position()||0)-span/2)),span,duration}}
function drawWave(d){
  const c=d.el.querySelector('.wave'),w=c.clientWidth,h=c.clientHeight;
  if(!w||!h)return;
  if(c.width!==w*devicePixelRatio||c.height!==h*devicePixelRatio){c.width=w*devicePixelRatio;c.height=h*devicePixelRatio}
  const ctx=c.getContext('2d');
  ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0);
  ctx.clearRect(0,0,w,h);
  const a=engine.decks?.[d.id],range=waveRange(d);
  const isA=d.id==='A';
  const mainCol=isA?'#22dcff':'#c84dff';
  const coreCol=isA?'#b8f6ff':'#f0c4ff';
  // Linha central sutil de referência
  ctx.strokeStyle=isA?'rgba(34,220,255,.2)':'rgba(200,77,255,.2)';
  ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke();
  const p=d.peaks;
  if(p){
    const grad=ctx.createLinearGradient(0,0,0,h);
    grad.addColorStop(0,mainCol);
    grad.addColorStop(0.5,coreCol);
    grad.addColorStop(1,mainCol);
    ctx.strokeStyle=grad;
    ctx.lineWidth=1.5;
    ctx.beginPath();
    for(let x=0;x<w;x+=2){
      const i=Math.floor((range.start+x/w*range.span)/range.duration*p.length),v=(p[i]||0)*h*.46;
      ctx.moveTo(x,h/2-v);ctx.lineTo(x,h/2+v);
    }
    ctx.stroke();
  }
  if(a?.loaded){
    const x=(a.position()-range.start)/range.span*w;
    ctx.save();
    ctx.shadowColor=mainCol;
    ctx.shadowBlur=7;
    ctx.fillStyle='#ffffff';
    ctx.fillRect(x-1,0,2,h);
    ctx.restore();
  }
  d.el.querySelector('[data-action=zoom-reset]').textContent=d.zoom+'x';
}

/* Medidores VU de 10 LEDs reais */
const vuEls={};
const vuLevel={pad:0,A:0,B:0,master:0};
for(const el of $$('.vu-meter')){
  const key=el.dataset.vu;
  const leds=[];
  for(let i=0;i<10;i++){
    const led=document.createElement('span');
    led.className='vu-led '+(i<5?'g':i<8?'y':'r');
    el.append(led);
    leds.push(led);
  }
  vuEls[key]=leds;
}
function updateVu(key,raw){
  const scaled=Math.min(1,Math.pow(Math.max(0,raw),0.65)*1.15);
  vuLevel[key]=scaled>vuLevel[key]?scaled:vuLevel[key]*0.84;
  const lit=Math.round(vuLevel[key]*10);
  const leds=vuEls[key];
  if(!leds)return;
  for(let i=0;i<10;i++)leds[i].classList.toggle('on',i<lit);
}

/* Analisador de espectro profissional (LEDs em linhas que batem com o som) */
const SPEC_BANDS=16, SPEC_SEGS=9;
const specVals=new Float32Array(SPEC_BANDS);
const specPeaks=new Float32Array(SPEC_BANDS);
const specHold=new Float32Array(SPEC_BANDS);
const specColors=[
  '#26c8ff','#3b9eff','#5c72ff','#7f52ff',
  '#a642ff','#cc3ef5','#ee3ac4','#ff388c',
  '#ff3a5c','#ff4d3b','#ff6e2a','#ff9224',
  '#ffb824','#ffd838','#e6f042','#48f06e'
];
let specFreqBuf=null;
function drawHeaderSpectrum(){
  const c=$('#header-spectrum');
  if(!c)return;
  const w=c.clientWidth,h=c.clientHeight;
  if(!w||!h)return;
  const dpr=window.devicePixelRatio||1;
  if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){
    c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);
  }
  const ctx=c.getContext('2d');
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);

  const analyser=engine.masterAnalyser;
  const active=!!(analyser&&engine.ctx&&engine.ctx.state==='running'&&!muted.master);
  if(active){
    if(!specFreqBuf||specFreqBuf.length!==analyser.frequencyBinCount){
      specFreqBuf=new Uint8Array(analyser.frequencyBinCount);
    }
    analyser.getByteFrequencyData(specFreqBuf);
  }

  const padX=3,padY=2.5,gapX=1.6,gapY=1.2;
  const colW=(w-padX*2-gapX*(SPEC_BANDS-1))/SPEC_BANDS;
  const segH=(h-padY*2-gapY*(SPEC_SEGS-1))/SPEC_SEGS;
  const maxBin=specFreqBuf?Math.min(specFreqBuf.length-1,420):420;

  for(let b=0;b<SPEC_BANDS;b++){
    let target=0;
    if(active&&specFreqBuf){
      const t0=b/SPEC_BANDS,t1=(b+1)/SPEC_BANDS;
      const start=Math.max(1,Math.floor(Math.pow(maxBin,t0)));
      const end=Math.max(start+1,Math.floor(Math.pow(maxBin,t1)));
      let sum=0,peak=0;
      for(let i=start;i<end;i++){
        const v=specFreqBuf[i]/255;
        sum+=v;if(v>peak)peak=v;
      }
      const avg=sum/(end-start);
      target=Math.min(1,Math.pow(avg*0.55+peak*0.45,0.88)*1.22);
    }
    specVals[b]=target>specVals[b]?specVals[b]+(target-specVals[b])*0.62:specVals[b]*0.82;
    if(specVals[b]>=specPeaks[b]){
      specPeaks[b]=specVals[b];
      specHold[b]=14;
    }else if(specHold[b]>0){
      specHold[b]--;
    }else{
      specPeaks[b]=Math.max(0,specPeaks[b]-0.032);
    }

    const x=padX+b*(colW+gapX);
    const lit=Math.round(specVals[b]*SPEC_SEGS);
    const peakSeg=Math.min(SPEC_SEGS-1,Math.floor(specPeaks[b]*SPEC_SEGS));
    const colColor=specColors[b];

    for(let s=0;s<SPEC_SEGS;s++){
      const y=h-padY-(s+1)*segH-s*gapY;
      const isLit=s<lit||(s===0&&specVals[b]>0.02);
      const isPeak=specPeaks[b]>0.06&&s===peakSeg;
      if(isPeak){
        ctx.fillStyle='#ffffff';
        ctx.shadowColor=colColor;
        ctx.shadowBlur=6;
        ctx.fillRect(x,y,colW,segH);
        ctx.shadowBlur=0;
      }else if(isLit){
        ctx.fillStyle=s>=SPEC_SEGS-2?'#ffea66':colColor;
        ctx.shadowColor=colColor;
        ctx.shadowBlur=4;
        ctx.fillRect(x,y,colW,segH);
        ctx.shadowBlur=0;
      }else{
        ctx.fillStyle=s===0?'rgba(140,185,255,.22)':'rgba(130,170,225,.09)';
        ctx.fillRect(x,y,colW,segH);
      }
    }
  }
}

function frame(){
  for(const d of Object.values(decks)){
    const a=engine.decks?.[d.id];
    if(!a||!d.track)continue;
    const pos=a.position(),playing=a.isPlaying;
    const prev=d.tracker.previous;
    if(d.tracker.marked&&playing&&prev&&prev.position>15&&pos<2&&pos<prev.position-10){d.tracker=new PlayedTracker(a.duration);d.tracker.eligible=true}
    const audible=playing&&engine.ctx.state==='running'&&!d.scratch&&a.rampKind!=='scratch'&&a.xfade.gain.value>.001&&engine.master.gain.value>.001&&a.peak()>.0001;
    if(d.tracker.sample({now:performance.now()/1000,position:pos,audible,rate:a.rate()}))markPlayed(d);
    d.el.querySelector('.elapsed').textContent=fmt(pos);
    d.el.querySelector('.remain').textContent='-'+fmt(a.duration-pos);
    d.el.querySelector('.disc-face').style.transform=`rotate(${pos*RPM*6}deg)`;
    d.el.querySelector('.disc').style.setProperty('--glow',a.bassIntensity(playing)*.65);
    if(!$('#decks').hidden)drawWave(d);
    $('#now-'+d.id.toLowerCase()).textContent=`${d.id} • ${playing?'▶ ':''}${d.track.name}`;
  }
  if(!$('#decks').hidden&&engine.decks){
    updateVu('pad',muted.pad?0:engine.samplerPeak());
    updateVu('A',muted.A?0:engine.decks.A.peak());
    updateVu('B',muted.B?0:engine.decks.B.peak());
    updateVu('master',muted.master?0:engine.masterPeak());
  }
  drawHeaderSpectrum();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function trackId(f){return `${f.webkitRelativePath||f.name}|${f.size}|${f.lastModified}`}
async function importFiles(list){
  let count=0,failed=0;
  for(const f of list){
    if(!(/\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|webm)$/i.test(f.name)||f.type.startsWith('audio/')))continue;
    const id=trackId(f);if(files.has(id))continue;
    const rec={id,name:f.name.replace(/\.[^.]+$/,''),path:f.webkitRelativePath||f.name,file:f,kind:'track'};
    files.set(id,rec);
    try{await dbAction('readwrite',s=>s.put(rec))}catch{failed++}
    count++;
  }
  renderLibrary();
  toast(`${count} música(s) adicionada(s).${failed?' '+failed+' apenas nesta sessão por falta de armazenamento.':''}`);
}
$('#add-folder').onclick=()=>$('#folder-input').click();
$('#add-files').onclick=()=>$('#files-input').click();
for(const id of ['folder-input','files-input'])$('#'+id).onchange=e=>safely(async()=>{await importFiles([...e.target.files]);e.target.value=''});
$('#search').oninput=renderLibrary;
$('#hide-played').onclick=()=>{hidePlayed=!hidePlayed;$('#hide-played').setAttribute('aria-pressed',hidePlayed);$('#hide-played').textContent=hidePlayed?'MOSTRAR TOCADAS':'OCULTAR TOCADAS';renderLibrary()};
$('#new-party').onclick=()=>{if(!confirm('Começar nova festa? Isso limpa todas as marcas de músicas tocadas.'))return;state.played={};for(const d of Object.values(decks))if(d.tracker){const eligible=d.tracker.eligible;d.tracker=new PlayedTracker(engine.decks[d.id].duration);d.tracker.eligible=eligible}save();renderLibrary();toast('Nova festa iniciada.')};

function button(label,fn,cls=''){const b=document.createElement('button');b.textContent=label;b.className=cls;b.onclick=()=>safely(fn);return b}
function trackRow(t,queueIndex=null){
  const row=document.createElement('div');row.className='track';
  const info=document.createElement('div'),name=document.createElement('div');
  name.className='track-name';name.textContent=t.name;info.append(name);
  const folder=document.createElement('div');folder.className='track-folder';folder.textContent=t.path;info.append(folder);
  const mark=state.played[t.id];
  if(mark){row.classList.add('played');const badge=document.createElement('span');badge.className='played-tag';const check=document.createElement('b');check.textContent='✓ ';badge.append(check,`Tocou ${mark.count}x • ${hour(mark.lastPlayed)}`);info.append(badge)}
  const actions=document.createElement('div');actions.className='track-actions';
  for(const id of ['A','B'])actions.append(button(id,async()=>{if(await loadTrack(id,t.id)&&queueIndex!==null){state.queue.splice(queueIndex,1);save();renderQueue()}},id==='A'?'gold':'cyan'));
  if(queueIndex===null)actions.append(button('+FILA',()=>{state.queue.push(t.id);save();renderQueue();toast('Adicionada à fila')}));
  else actions.append(button('↑',()=>moveQueue(queueIndex,-1)),button('↓',()=>moveQueue(queueIndex,1)),button('×',()=>{state.queue.splice(queueIndex,1);save();renderQueue()}));
  row.append(info,actions);return row;
}
function empty(text){const e=document.createElement('div');e.className='empty';e.textContent=text;return e}
function renderLibrary(){
  const search=$('#search').value.toLocaleLowerCase('pt-BR'),all=[...files.values()].filter(t=>t.kind==='track').sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
  $('#lib-count').textContent=all.length;
  const filtered=all.filter(t=>(!hidePlayed||!state.played[t.id])&&(t.name+' '+t.path).toLowerCase().includes(search));
  $('#tracks').replaceChildren(...(filtered.length?filtered.map(t=>trackRow(t)):[empty(all.length?'Nenhuma música encontrada.':'Adicione uma pasta ou selecione músicas do celular.')]));
}
function renderQueue(){
  const list=$('#queue-list');$('#queue-count').textContent=state.queue.length;
  list.replaceChildren(...(state.queue.length?state.queue.map((id,i)=>files.has(id)?trackRow(files.get(id),i):empty('Arquivo indisponível: adicione a pasta novamente.')):[empty('Fila vazia. Use +FILA na biblioteca.')]));
}
function moveQueue(i,d){const j=i+d;if(j<0||j>=state.queue.length)return;[state.queue[i],state.queue[j]]=[state.queue[j],state.queue[i]];save();renderQueue()}
bind('#next',async()=>{if(!state.queue.length)return toast('Fila vazia.');const id=!engine.decks?.A.isPlaying?'A':!engine.decks?.B.isPlaying?'B':null;if(!id)return toast('Os dois decks estão tocando.');if(await loadTrack(id,state.queue[0])){state.queue.shift();save();renderQueue()}});
bind('#clear-queue',()=>{if(confirm('Limpar a fila?')){state.queue=[];save();renderQueue()}});

/* Mixer tab + sincronização com as 4 alavancas verticais */
for(const id of ['A','B']){
  const box=document.createElement('div');box.className='mix-card '+id.toLowerCase();
  box.innerHTML=`<h3>DECK ${id}</h3><label class="slider-label">VOLUME<input id="mix-vol-${id}" type="range" min="0" max="1" step=".01" value=".9"></label>${[['high','AGUDOS'],['mid','MÉDIOS'],['low','GRAVES']].map(([band,label])=>`<label class="slider-label">${label}<input data-eq="${band}" type="range" min="-1" max="1" value="0" step=".01"></label>`).join('')}`;
  $('#mix-grid').append(box);
  box.querySelector(`#mix-vol-${id}`).oninput=e=>{cancelFade(decks[id],false);decks[id].volume=+e.target.value;applyMixer()};
  box.querySelectorAll('[data-eq]').forEach(i=>i.oninput=()=>{decks[id].eq[i.dataset.eq]=+i.value;applyMixer()});
}
for(const sel of ['#cross','#master','#pad-volume'])$(sel).oninput=applyMixer;
bind('#reset-eq',()=>{$$('[data-eq]').forEach(i=>i.value=0);for(const d of Object.values(decks))d.eq={low:0,mid:0,high:0};applyMixer()});

for(const [live,source] of [['#live-pad','#pad-volume'],['#live-a','#mix-vol-A'],['#live-b','#mix-vol-B'],['#live-master','#master']]){
  const slider=$(live), original=$(source);
  const sync=()=>{slider.value=original.value};
  slider.addEventListener('input',()=>{original.value=slider.value;original.dispatchEvent(new Event('input',{bubbles:true}));sync()});
  original.addEventListener('input',sync);
  sync();
}

/* Botões de Mudo das 4 alavancas */
function renderMute(btn){
  const key=btn.dataset.mute;
  const isMuted=muted[key];
  btn.setAttribute('aria-pressed',String(isMuted));
  btn.innerHTML=isMuted?ICON_SPK_OFF:ICON_SPK_ON;
}
for(const btn of $$('.mute-btn')){
  renderMute(btn);
  btn.addEventListener('click',()=>{
    const key=btn.dataset.mute;
    muted[key]=!muted[key];
    renderMute(btn);
    applyMixer();
  });
}

/* Vinhetas */
let editPad=0;const buffers=new Map();
function renderPads(){
  const grid=$('#pad-grid'),quickGrid=$('#quick-pad-grid');
  grid.replaceChildren();quickGrid.replaceChildren();
  state.pads.forEach((p,i)=>{
    const playing=!!(engine.activePads&&engine.isPadPlaying(i));
    const action=()=>p.fileId?togglePad(i):openPad(i);
    const el=document.createElement('div');el.className='pad';el.style.setProperty('--pad',p.color);
    const hit=button(p.fileId?p.name:`${i+1} • Escolher`,action,playing?'playing':'');
    el.append(hit,button('⚙',()=>openPad(i)));grid.append(el);

    const quick=button('',action,'quick-pad'+(playing?' playing':'')+(!p.fileId?' unassigned':''));
    quick.style.setProperty('--pad',p.color);
    quick.title=p.fileId?p.name:`Configurar vinheta ${i+1}`;
    quick.setAttribute('aria-label',p.fileId?`${playing?'Parar':'Tocar'} ${p.name}`:`Configurar vinheta ${i+1}`);
    quick.setAttribute('aria-pressed',String(playing));
    const number=document.createElement('span');number.className='quick-pad-number';number.textContent=String(i+1).padStart(2,'0');
    const label=document.createElement('span');label.className='quick-pad-name';label.textContent=p.fileId?p.name:'Escolher';
    const indicator=document.createElement('span');indicator.className='quick-pad-indicator';indicator.textContent=playing?'■':p.fileId?'▶':'+';indicator.setAttribute('aria-hidden','true');
    quick.append(number,label,indicator);quickGrid.append(quick);
  });
}
function openPad(i){editPad=i;const p=state.pads[i];$('#pad-title').textContent='Vinheta '+(i+1);$('#pad-name').value=p.name;$('#pad-color').value=p.color;$('#pad-gain').value=p.volume;$('#pad-file').value='';$('#pad-dialog').showModal()}
$('#pad-file').onchange=e=>safely(async()=>{const file=e.target.files[0];if(!file)return;const i=editPad,id='pad:'+i;const rec={id,name:file.name,path:file.name,kind:'pad',file};await dbAction('readwrite',s=>s.put(rec));files.set(id,rec);buffers.delete(i);state.pads[i].fileId=id;$('#pad-name').value=file.name.replace(/\.[^.]+$/,'').slice(0,32);state.pads[i].name=$('#pad-name').value;save();renderPads()});
for(const [sel,key] of [['#pad-name','name'],['#pad-color','color'],['#pad-gain','volume']])$(sel).oninput=e=>{state.pads[editPad][key]=key==='volume'?+e.target.value:e.target.value;if(key==='volume'&&engine.activePads)engine.setPadLiveVolume(editPad,+e.target.value);save();renderPads()};
bind('#pad-clear',async()=>{engine.activePads&&engine.stopPad(editPad);state.pads[editPad].fileId=null;buffers.delete(editPad);save();renderPads();$('#pad-dialog').close()});
async function getPad(i){const p=state.pads[i],rec=files.get(p?.fileId);if(!rec)return null;if(!buffers.has(i))buffers.set(i,await engine.decode(new Uint8Array(await rec.file.arrayBuffer())));return buffers.get(i)}
async function togglePad(i){await audioReady();applyMixer();if(engine.isPadPlaying(i)){engine.stopPad(i);renderPads();return}const b=await getPad(i);if(!b)return toast('Escolha o arquivo da vinheta.');engine.playPad(i,b,state.pads[i].volume,renderPads);renderPads()}
function stopAllVinhetas(){if(engine.activePads)engine.stopAllPads();renderPads()}
bind('#stop-pads',stopAllVinhetas);
bind('#quick-stop-pads',stopAllVinhetas);

$('#settings').onclick=()=>{$('#logo-size').value=state.logoSize;$('#settings-dialog').showModal()};
$('#logo-size').oninput=e=>{state.logoSize=+e.target.value;updateLogo();save()};
$('#logo-reset').onclick=()=>{state.logo='';state.logoSize=1;$('#logo-size').value=1;updateLogo();save()};
$('#logo-input').onchange=e=>{const f=e.target.files[0];if(!f)return;if(f.size>1500000)return toast('Escolha uma logo de até 1,5 MB.');const reader=new FileReader();reader.onload=()=>{state.logo=reader.result;updateLogo();save()};reader.readAsDataURL(f)};

function clock(){$('#clock').textContent=hour(new Date().toISOString())}clock();setInterval(clock,5000);
async function start(){
  try{const items=await dbAction('readonly',s=>s.getAll());for(const item of items)files.set(item.id,item)}catch{toast('Não foi possível acessar os arquivos salvos.')}
  renderLibrary();renderQueue();renderPads();
  if(location.protocol!=='file:'&&'serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(console.error);
}
start();
