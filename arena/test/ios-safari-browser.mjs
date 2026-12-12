import {installReplayAudioProbe} from '/__ios/audio-probe.mjs';
installReplayAudioProbe();
const $=selector=>document.querySelector(selector);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const visible=selector=>Boolean($(selector)?.getClientRects().length);
let stage='loading';
let lastControl='';
let actionError;
function errorSite(error) {
  const frames=String(error?.stack ?? '').split('\n').map(line=>line.match(/([\w-]+\.mjs):(\d+):(\d+)/)?.[0]).filter(Boolean);
  return {name:error?.name,status:error?.status,frames:frames.slice(0,6)};
}
document.addEventListener('arena-action-error',event=>{
  actionError={control:event.target.id,...errorSite(event.detail),cause:errorSite(event.detail?.cause)};
});
function check(value,message) {
  if (!value) throw new Error(message);
}
async function report(status,detail) {
  const body=JSON.stringify({stage,status,detail,route:location.pathname});
  for (let attempt=0;attempt<3;attempt++) {
    try {
      const response=await fetch('/__ios/event',{method:'POST',headers:{'Content-Type':'application/json'},body});
      if (!response.ok) throw Error('HTTP '+response.status);
      return;
    } catch(error) {
      if (attempt===2) throw Error('Cannot report '+status+' in '+stage+': '+error.message);
      await sleep(300*(attempt+1));
    }
  }
}
async function step(name) {
  stage=name;
  await report('checking',name);
}
async function until(condition,label,timeout=12000) {
  const end=Date.now()+timeout;
  while (!condition() && Date.now()<end) await sleep(80);
  check(condition(),'Timed out waiting for '+label);
}
function hittable(element) {
  const r=element.getBoundingClientRect();
  const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
  return r.width>0 && r.height>0 && (hit===element || element.contains(hit));
}
async function tap(selector) {
  lastControl=selector;
  await until(()=>visible(selector) && !$(selector).disabled,selector);
  const element=$(selector);
  if (document.activeElement!==element && document.activeElement?.matches('textarea,input:not([type=range])')) {
    document.activeElement.blur();
  }
  await until(()=>{
    if (hittable(element)) return true;
    element.scrollIntoView({block:'center',behavior:'instant'});
    return false;
  },'unobstructed '+selector);
  element.click();
}
async function firstScreen() {
  const viewport=window.visualViewport;
  const config=$('#mobileTankButton').getBoundingClientRect();
  check(config.width>0 && config.height>0,'tank picker is missing');
  check(config.top>=viewport.offsetTop-1,'tank picker is above the visible area');
  check(visible('#mobileArenaNav'),'bottom navigation is missing');
  const action=$('#mobileRankButton')??$('#mobileArenaPrompt');
  const rect=action.getBoundingClientRect();
  check(rect.top>=viewport.offsetTop-1 && rect.bottom<=viewport.height+viewport.offsetTop,
    'primary action is outside the usable first screen: '+JSON.stringify({top:rect.top,bottom:rect.bottom}));
  await until(()=>hittable(action),'primary action to be unobstructed');
  check(document.documentElement.scrollWidth<=document.documentElement.clientWidth,'page overflows horizontally');
}
async function nav(path) {
  const label={'/':'对战','/tanks':'坦克','/leaderboard':'排行榜'}[path];
  if(label){
    const button=[...document.querySelectorAll('#mobileArenaNav button')].find(item=>item.textContent.trim()===label);
    check(button,'bottom navigation button missing for '+path);
    button.click();
  }else{
    if(location.pathname==='/')await nav('/tanks');
    await tap('#appMenu');
    await until(()=>document.body.classList.contains('drawer-open'),'drawer open');
    await tap('#siteNav a[href="'+path+'"]');
  }
  await until(()=>location.pathname===path,path);
}
function seek(frame) {
  const range=$('#seek');
  range.value=String(frame);
  range.dispatchEvent(new Event('input',{bubbles:true}));
}
async function verifyMp4(score) {
  await step('save-and-decode-history-mp4');
  if(!visible('#replayMute'))await tap('#replayMore');
  if ($('#replayMute').getAttribute('aria-pressed')==='false') await tap('#replayMute');
  await tap('#videoEntry');
  // Capture the actual downloadable File for both WebCodecs and HTTP delivery.
  const createURL=URL.createObjectURL,files=new Map();
  URL.createObjectURL=function(value){
    const url=createURL.call(URL,value);
    if(value instanceof File && value.type==='video/mp4')files.set(url,value);
    return url;
  };
  try {
    await tap('#videoStart');
    await until(()=>{
      if (visible('#videoStart') && !$('#videoStart').disabled && $('#videoStart').textContent.includes('重试')) {
        throw new Error('MP4 export failed: '+$('#videoStatus').textContent);
      }
      return visible('#videoSave') && $('#videoSave').href.startsWith('blob:');
    },'finished MP4 export',180000);
  } finally {URL.createObjectURL=createURL;}
  const link=$('#videoSave');
  check(link.download.endsWith('.mp4'),'MP4 filename missing');
  const matchId=link.download.match(/^arena-([a-f0-9-]+)-round-/)?.[1];
  const exported=await (await fetch('/api/matches/'+matchId+'/replay')).json();
  check(exported.players.length===3 && exported.rounds.length===3,'expected three participants and rounds');
  const totals=[0,0,0];
  for (const r of exported.rounds) r.places.forEach((place,slot)=>{
    totals[slot]+=r.places.reduce((sum,other)=>sum+Math.sign(other-place),0);
  });
  check(totals.join(' : ')===score,'recorded placements differ from scoreboard');
  const round=exported.rounds[Number($('#round').value)];
  const firstSound=round.sounds?.find(cue=>cue.tick>0);
  check(firstSound,'ranked replay has no recorded sound cue');
  await tap('#videoTools [aria-label="关闭"]');
  await tap('#replayMute');
  seek(Math.max(0,round.frames.findLastIndex(frame=>frame.tick<firstSound.tick)-2));
  // File storage and decoding run inside MobileSafari. No media is uploaded to the runner or a share target.
  const blob=files.get(link.href);
  check(blob && blob.name===link.download,'video delivery file missing');
  const openStore=()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('arena-ios-video',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('downloads');
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  const db=await openStore();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction('downloads','readwrite');
    tx.objectStore('downloads').put(new File([blob],link.download,{type:'video/mp4'}),link.download);
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
  });
  db.close();
  const reopened=await openStore();
  const saved=await new Promise((resolve,reject)=>{
    const req=reopened.transaction('downloads').objectStore('downloads').get(link.download);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  reopened.close();
  check(saved.size===blob.size && saved.size>1024,'saved MP4 is incomplete');
  const native=(await (await fetch('/__ios/native')).json()).enabled;
  // Read the persisted File once, before XCTest activates Safari. Keep the exact
  // bytes alive for playback while the simulator may suspend the IndexedDB store.
  const savedBytes=await saved.arrayBuffer();
  const movie=new File([savedBytes],saved.name,{type:'video/mp4'});
  const player=document.createElement('video');
  player.width=240;player.height=174;player.playsInline=true;player.preload='metadata';
  player.src=URL.createObjectURL(movie);
  const play=document.createElement('button');
  play.type='button';play.textContent='播放回放音效';
  let heard=false,touched=false,playError='';
  play.addEventListener('click',event=>{
    if (!event.isTrusted) return;
    if (!heard) {
      if (!$('#play').textContent.includes('暂停')) $('#play').click();
      return;
    }
    touched=true;
    player.muted=false;
    player.play().catch(error=>{playError=error.name;});
  });
  link.parentElement.before(player,play);
  play.scrollIntoView({block:'center'});
  let keepPlaybackMarker=false;
  try {
    lastControl='native-replay-audio';
    if (native) {
      const hash=await crypto.subtle.digest('SHA-256',savedBytes);
      const sha256=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
      await report('native-ready',{name:link.download,sha256,savedBytes:movie.size});
    }
    await until(()=>window.arenaAudioProbe.peak>.0001,'XCTest gesture and audible ranked replay',180000);
    if ($('#play').textContent.includes('暂停')) $('#play').click();
    heard=true;
    play.textContent='播放已下载的 MP4';
    play.scrollIntoView({block:'center'});
    await report('checking',{phase:'ranked-replay-audible',audioPeak:window.arenaAudioProbe.peak});
    lastControl='native-play-saved-movie';
    await until(()=>touched,'XCTest tap on saved MP4 playback',120000);
    const audioTrack=()=>Boolean(player.audioTracks?.length && player.audioTracks[0].enabled || player.webkitAudioDecodedByteCount>0);
    const state=()=>({ready:player.readyState,mediaError:player.error?.code ?? null,playError,muted:player.muted,
      currentTime:player.currentTime,video:[player.videoWidth,player.videoHeight],audioTracks:player.audioTracks?.length,
      selected:player.audioTracks?.[0]?.enabled,decodedAudioBytes:player.webkitAudioDecodedByteCount});
    lastControl='native-media-audio-and-video';
    try {await until(()=>player.currentTime>0 && audioTrack() || player.error || playError,'audible AAC and H.264 playback',40000);}
    catch {throw new Error('Native playback timed out '+JSON.stringify(state()));}
    check(!playError && !player.error && !player.muted && audioTrack() && player.videoWidth===640 && player.videoHeight===464 && player.duration>0,
      'Saved H.264/AAC movie cannot play '+JSON.stringify(state()));
    check(navigator.canShare?.({files:[movie]}),'iOS cannot share the saved movie');
    player.pause();
    lastControl='native-report-before-save';
    await report('verified',{savedBytes:movie.size,video:[player.videoWidth,player.videoHeight],duration:player.duration,
      playedTo:player.currentTime,canShare:true,audioPeak:window.arenaAudioProbe.peak,nativeMedia:state(),nativeAudio:true});
    if (native) {
      keepPlaybackMarker=true;
      player.hidden=true;
      play.textContent='已验证下载视频播放';
      link.scrollIntoView({block:'center'});
    }
    return native;
  } finally {
    player.pause();URL.revokeObjectURL(player.src);player.remove();
    if (!keepPlaybackMarker) play.remove();
    indexedDB.deleteDatabase('arena-ios-video');
  }
}
async function run() {
  const agent=navigator.userAgent;
  check(/iPhone/.test(agent) && /Mobile\//.test(agent) && /Version\/.*Safari\//.test(agent),'Expected MobileSafari: '+agent);
  await report('device',{agent,screen:[screen.width,screen.height],viewport:[innerWidth,innerHeight],touch:navigator.maxTouchPoints});
  check(navigator.maxTouchPoints>0 && screen.width<screen.height,'Expected a portrait touch device');
  if (sessionStorage.getItem('ios-test-login')!=='requested') {
    await step('guest-first-screen');
    await until(()=>visible('#loginPage'),'guest login');
    check(!visible('#appShell'),'guest shell should be hidden');
    sessionStorage.setItem('ios-test-login','requested');
    await until(()=>!$('#mobileLoginChoices').inert,'login controls ready');
    await tap('#mobileLoginStart');
    await tap('#devLogin button[data-dev="a"]');
    return; // Development login reloads the real page.
  }
  await step('empty-loadout-and-workbench');
  await until(()=>visible('#mobileArenaPrompt'),'new player without a strategy');
  await nav('/tanks');
  await tap('#tankLibrary .action-group button');
  const form='#tankLibrary .collection-editor ';
  $(form+'input').value='测试车';
  const file=$(form+'select');file.selectedIndex=1;
  check(Boolean(file.value),'starter strategy missing');
  await tap(form+'button[type=submit]');
  await until(()=>$('#tankLibrary .collection-feedback').textContent==='已保存。','saved tank');
  const postKey=(path,body)=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const issued=await postKey('/api/personal-keys',{name:'Safari 验收'});
  check(issued.ok,'cannot create fixture key');
  const {id}=await issued.json();
  const copied=await postKey('/api/personal-keys/'+id+'/copy',{});
  check(copied.ok,'cannot retrieve fixture key');
  const {token}=await copied.json();
  const verified=await fetch('/api/v1/training/matches',{headers:{Authorization:'Bearer '+token}});
  check(verified.ok,'fixture authorization failed');
  await nav('/');
  await until(()=>visible('#mobileRankButton') && !$('#mobileRankButton').disabled,'prepared player rank button');
  window.scrollTo(0,0);
  await sleep(150);
  await firstScreen();
  const avatar=$('#appAvatar').getBoundingClientRect();
  check(avatar.width===avatar.height && getComputedStyle($('#appAvatar')).borderRadius==='50%','avatar must be circular');
  check(visible('.mobile-replay-heading'),'replay card is missing');
  await step('rank-and-playback');
  await tap('#mobileRankButton');
  await until(()=>$('#queue').disabled || visible('#replayControls'),'rank submitted');
  await nav('/leaderboard');
  await nav('/');
  await until(()=>visible('#arenaPlayer #battleLedger') && $('#battleRows').children.length===3,'three settled qualification rounds',90000);
  check($('#arenaMode').textContent.includes('三人积分排位'),'expected a three-player ranked season');
  check(!$('#lockedId'),'strategy ID appeared on the battlefield');
  const controls=['#play','#speed','#round','#replayMore'].map(s=>$(s).getBoundingClientRect());
  check(controls.every(r=>Math.abs(r.top-controls[0].top)<3),'main control bounds '+JSON.stringify(controls.map(r=>[r.x,r.top,r.width,r.height])));
  check($('#seek').getBoundingClientRect().top>=controls[0].bottom-1,'progress not on a separate row');
  await tap('#play');check($('#modeBadge').textContent==='已暂停' && !visible('#mobileRankNext'),'pause offered a rematch');
  await tap('#play');await tap('#speed');
  const round=$('#round').value;
  await nav('/history');
  await tap('#historyFilters [data-type="practice"]');
  await until(()=>$('#historyFilters [data-type="practice"]').getAttribute('aria-pressed')==='true','practice filter');
  await tap('#historyFilters [data-type="ranked"]');
  await until(()=>visible('#history .record-choice'),'ranked history card');
  if(!visible('#recordReport .watch-record'))await tap('#history .record-choice');
  await tap('#recordReport .watch-record');
  await until(()=>visible('#historyPlayer #videoEntry'),'historical playback');
  await nav('/');
  check($('#round').value===round,'arena round was lost');
  await step('settlement-and-history');
  await tap('#speed');await tap('#speed');await tap('#speed');
  await until(()=>visible('#mobileRankNext'),'rank result',360000);
  check($('#battleRows').querySelectorAll('small').length===3,'three round results missing');
  check($('#battleTotals').children.length===3,'final standings missing');
  const score=$('#rankScore').textContent.match(/（([^）]+)）/)[1];
  await nav('/history');
  const card=$('#recordReport');
  const tableScores=[...card.querySelectorAll('.report-table tbody tr')].map(tr=>tr.cells[2].textContent).join(' : ');
  check((tableScores||card.querySelector('.record-score strong')?.textContent)===score,'history score differs from scoreboard: '+score);
  await nav('/');
  check(visible('#battleEnd') && $('#rankScore').textContent.includes(score),'returning home lost the settled result');
  await report('verified',{milestone:'mobile-ranked-arena',score,rounds:3,viewport:[innerWidth,innerHeight]});
  if(window.iosRankedOnly){
    const {user}=await (await fetch('/api/me')).json();
    const marker='arena-challenge:'+user.id,first=sessionStorage.getItem(marker);
    check(Boolean(first),'completed match ID missing');
    await tap('#mobileRankNext');
    await until(()=>visible('#rankWaiting') || !visible('#mobileRankNext'),'rematch loading');
    await until(()=>Boolean(sessionStorage.getItem(marker)) && sessionStorage.getItem(marker)!==first,'a newly accepted match ID');
    const second=sessionStorage.getItem(marker);
    await report('ranked-passed',{first,second,viewport:[innerWidth,innerHeight]});return;
  }
  await nav('/history');
  if(!visible('#recordReport .watch-record'))await tap('#history .record-choice');
  await tap('#recordReport .watch-record');
  await until(()=>visible('#historyPlayer #videoEntry'),'historical replay for MP4 export');
  // On iPhone the runner completes the check after Safari's native Downloads
  // directory contains the matching bytes. Safari may suspend this page there.
  if (!await verifyMp4(score)) await report('passed',{score,rounds:3,viewport:[innerWidth,innerHeight]});
}
function reportFailure(error) {
  const viewport=window.visualViewport;
  return report('failed',{message:error?.message ?? String(error),name:error?.name,stack:error?.stack,actionError,lastControl,focus:document.activeElement?.id,
    dialog:$('dialog[open]')?.id,viewport:[viewport.width,viewport.height,viewport.offsetTop,viewport.scale],
    feedback:['#strategyError','#strategyStatus','#guideFeedback','#queueStatus'].map(id=>$(id)?.textContent).filter(Boolean)});
}
window.addEventListener('error',event=>void reportFailure(event.error ?? event.message));
window.addEventListener('unhandledrejection',event=>void reportFailure(event.reason));
run().catch(reportFailure);
