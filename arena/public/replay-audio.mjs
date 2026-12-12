const voices={
  normal:['triangle',210,48,.10,.40],shotgun:['noise',2200,420,.14,.55],laser:['sawtooth',1080,185,.17,.23],
  missile:['sawtooth',85,215,.18,.27],gatling:['square',240,90,.045,.18],
  bounce:['sine',1450,790,.060,.27],impact:['square',470,110,.066,.28],
  explosion:['noise',1050,75,.27,.67],pickup:['sine',540,1200,.16,.36],rapidFire:['triangle',360,1440,.38,.62]
};
const priority={rapidFire:6,explosion:5,pickup:4,impact:3,fire:2,bounce:1};
const gap=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

// Old snapshots contain projectile positions but no persistent projectile IDs.
// Follow nearby shots of the same type and only infer pickup at an actual tank.
function snapshotCues(round) {
  const cues=[];
  if (!Array.isArray(round.frames)) return cues;
  let tracks=[];
  for (let n=1;n<round.frames.length;n++) {
    const prev=round.frames[n-1],frame=round.frames[n],tick=frame.tick;
    const heard=new Set();
    const add=(type,weapon)=>{
      const key=type+' '+weapon;
      if (!heard.has(key)) {heard.add(key);cues.push({tick,type,weapon});}
    };
    for (const tank of frame.tanks) {
      const old=prev.tanks.find(t=>t[0]===tank[0]);
      if (old?.[4] && !tank[4]) {add('impact');add('explosion');}
      if (tank[6] && tank[6]!==old?.[6] && prev.powerups?.some(item=>
        item[2]===tank[6] && gap(item,[tank[1],tank[2]])<30 && !frame.powerups?.some(p=>p[0]===item[0] && p[1]===item[1]))) add('pickup',tank[6]);
    }
    if ((frame.lasers?.length ?? 0)>(prev.lasers?.length ?? 0)) add('fire','laser');
    if (n===1) tracks=(prev.bullets ?? []).map(shot=>({shot}));
    const unused=new Set(tracks);
    tracks=(frame.bullets ?? []).map(shot=>{
      let best,range=(tick-prev.tick)*5+2;
      for (const track of unused) {
        if (track.shot[3]!==shot[3]) continue;
        const d=gap(shot,track.shot);
        if (d<=range) {range=d;best=track;}
      }
      if (!best) {
        if (frame.tanks.some(t=>gap(shot,[t[1],t[2]])<34)) add('fire',shot[3] ?? 'normal');
        return {shot};
      }
      unused.delete(best);
      const dx=shot[0]-best.shot[0],dy=shot[1]-best.shot[1];
      if (shot[3]!=='missile' && dx*best.dx+dy*best.dy<0) add('bounce');
      return {shot,dx,dy};
    });
  }
  return cues;
}

export function replayCues(round) {
  if (!round) return [];
  const cues=Array.isArray(round.sounds)?round.sounds:snapshotCues(round);
  return cues.filter(e=>e && Number.isFinite(e.tick) && e.tick>=0 && Object.hasOwn(priority,e.type))
    .sort((a,b)=>a.tick-b.tick || priority[b.type]-priority[a.type]);
}

// Web Audio and exported AAC use these same short PCM voices.
export const audioRate=24000;
const sampleCache=new Map();
const defaultVolume=45;
const volumeGain=volume=>.25*(volume/100)**1.5;
function voiceName(event) {
  return event.type==='fire'?(Object.hasOwn(voices,event.weapon)?event.weapon:'normal'):event.type;
}
function voiceSamples(name) {
  if (sampleCache.has(name)) return sampleCache.get(name);
  const [shape,from,to,seconds,amplitude]=voices[name];
  const samples=new Float32Array(Math.ceil(seconds*audioRate));
  let phase=0,noiseState=12437,filtered=0;
  for (let i=0;i<samples.length;i++) {
    const t=i/audioRate,hz=from*(to/from)**(t/seconds);
    phase=(phase+hz/audioRate)%1;
    let wave;
    if (shape==='noise') {
      noiseState=(Math.imul(1664525,noiseState)+1013904223)>>>0;
      filtered+=(2*noiseState/4294967296-1-filtered)*(1-Math.exp(-2*Math.PI*hz/audioRate));
      wave=filtered;
    } else if (shape==='square') wave=phase<.5?1:-1;
    else if (shape==='triangle') wave=1-4*Math.abs(phase-.5);
    else if (shape==='sawtooth') wave=2*phase-1;
    else wave=Math.sin(phase*2*Math.PI);
    const envelope=t<.006?t/.006:Math.exp(-8*(t-.006)/(seconds-.006));
    samples[i]=amplitude*envelope*wave;
  }
  sampleCache.set(name,samples);
  return samples;
}

function voiceLimiter() {
  const last=new Map();
  let ends=[];
  return {reset(){last.clear();ends=[];},accept(event,now) {
    const name=voiceName(event);
    ends=ends.filter(end=>end>now);
    if (ends.length>=5 || now-(last.get(name) ?? -Infinity)<(name==='bounce' ? .085 : .045)) return;
    const samples=voiceSamples(name);
    last.set(name,now);ends.push(now+samples.length/audioRate);
    return {name,samples};
  }};
}

export function mixReplayPcm(round,plan,durationMs) {
  const pcm=new Int16Array(Math.ceil(durationMs/1000*audioRate));
  const limiter=voiceLimiter(),gain=volumeGain(defaultVolume)*32767;
  const end=round.frames?.at(-1)?.tick ?? round.durationTicks;
  for (const event of replayCues(round)) {
    if (event.tick>end) continue;
    const when=plan.timeAt(event.tick)/1000;
    const voice=limiter.accept(event,when);
    if (!voice) continue;
    const offset=Math.round(when*audioRate);
    for (let i=0;i<voice.samples.length && offset+i<pcm.length;i++) pcm[offset+i]+=Math.round(gain*voice.samples[i]);
  }
  return pcm;
}

export function createReplayAudio({muteButton,volumeInput,volumeLabel,environment=window}) {
  const key='tsa.replay.audio.v1';
  let muted=false,volume=defaultVolume;
  try {
    const saved=JSON.parse(environment.localStorage.getItem(key));
    if (saved && typeof saved.muted==='boolean') muted=saved.muted;
    if (Number.isInteger(saved?.volume) && saved.volume>=0 && saved.volume<=100) volume=saved.volume;
  } catch {}
  let context,master,unavailable=false,resuming=false,discardNext=false;
  let cues=[],index=0,lastTick=0;
  const active=new Set(),buffers=new Map(),limiter=voiceLimiter();
  function silence() {
    for (const source of active) {try {source.stop();} catch {}}
    active.clear();limiter.reset();
  }
  function render() {
    muteButton.setAttribute('aria-pressed',String(muted));
    muteButton.textContent=muted?'已静音':'静音';
    volumeInput.value=String(volume);
    volumeLabel.textContent=volume+'%';
    if (master) master.gain.value=muted?0:volumeGain(volume);
    if (muted || !volume) silence();
  }
  function save() {
    try {environment.localStorage.setItem(key,JSON.stringify({muted,volume}));} catch {}
    render();
  }
  function unlock(event) {
    if (!event?.isTrusted || unavailable || muted || !volume) return;
    try {
      if (!context) {
        const Audio=environment.AudioContext ?? environment.webkitAudioContext;
        if (!Audio) {unavailable=true;return;}
        context=new Audio();
        master=context.createGain();master.connect(context.destination);
        render();
      }
      if (context.state!=='running' && !resuming) {
        resuming=true;
        Promise.resolve(context.resume()).catch(()=>{}).finally(()=>{resuming=false;});
      }
    } catch {unavailable=true;}
  }
  function play(event) {
    if (!master || unavailable || context.state!=='running' || muted || !volume || environment.document.hidden) return;
    let source;
    try {
      const voice=limiter.accept(event,context.currentTime);
      if (!voice) return;
      if (!buffers.has(voice.name)) {
        const buffer=context.createBuffer(1,voice.samples.length,audioRate);
        buffer.getChannelData(0).set(voice.samples);
        buffers.set(voice.name,buffer);
      }
      source=context.createBufferSource();source.buffer=buffers.get(voice.name);
      source.connect(master);
      source.onended=()=>{active.delete(source);source.disconnect();};
      active.add(source);source.start();
    } catch {active.delete(source);unavailable=true;silence();}
  }
  function seek(tick) {
    silence();
    let lo=0,hi=cues.length;
    while (lo<hi) {
      const mid=(lo+hi)>>>1;
      if (cues[mid].tick<=tick) lo=mid+1;
      else hi=mid;
    }
    index=lo;lastTick=tick;
  }
  function advance(tick,liveCues) {
    if (discardNext || tick<lastTick || tick-lastTick>30) {discardNext=false;seek(tick);return;}
    lastTick=tick;
    const first=index;
    while (index<cues.length && cues[index].tick<=tick) index++;
    if (first===index && !liveCues?.length) return;
    const due=cues.slice(first,index);
    if(liveCues)due.push(...liveCues);
    due.sort((a,b)=>priority[b.type]-priority[a.type]).forEach(play);
  }
  function toggleMute(event){muted=!muted;save();unlock(event);}
  muteButton.addEventListener('click',toggleMute);
  volumeInput.addEventListener('input',event=>{volume=Number(volumeInput.value);save();unlock(event);});
  for (const name of ['click','keydown','touchend']) environment.document.addEventListener(name,unlock,{capture:true,passive:true});
  environment.document.addEventListener('visibilitychange',()=>{discardNext=true;silence();});
  environment.addEventListener('pagehide',silence);
  render();
  let previous=null;
  return {toggleMute,get preferences(){return {muted,volume};},
    configure(values,event){previous??={muted,volume};({muted,volume}=values);render();unlock(event);},
    restore(){if(previous){({muted,volume}=previous);previous=null;render();}},
    setRound(round){cues=replayCues(round);seek(0);},seek,advance,silence};
}
