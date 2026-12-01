const $=selector=>document.querySelector(selector);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const visible=selector=>Boolean($(selector)?.getClientRects().length);
let stage='loading';
let lastControl='';
function check(value,message) {
  if (!value) throw new Error(message);
}
async function report(status,detail) {
  await fetch('/__ios/event',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({stage,status,detail,route:location.pathname})});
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
function firstScreen() {
  const viewport=window.visualViewport;
  const nav=$('#siteNav').getBoundingClientRect();
  check(getComputedStyle($('#siteNav')).position==='fixed','mobile navigation is not fixed');
  check(Math.abs(nav.bottom-viewport.height-viewport.offsetTop)<4,'navigation is not at visible bottom: '+JSON.stringify([nav.bottom,viewport.height,viewport.offsetTop]));
  for (const selector of ['#queue','#battle']) {
    const rect=$(selector).getBoundingClientRect();
    check(rect.top>=viewport.offsetTop-1 && rect.bottom<=nav.top+1,
      selector+' is outside the usable first screen: '+JSON.stringify({top:rect.top,bottom:rect.bottom,nav:nav.top}));
  }
  check(hittable($('#queue')),'rank button is covered');
  check(document.documentElement.scrollWidth<=document.documentElement.clientWidth,'page overflows horizontally');
}
async function nav(path) {
  await tap('#siteNav a[href="'+path+'"]');
  await until(()=>location.pathname===path && $('#siteNav a[aria-current="page"]').pathname===path,path);
}
function seek(frame) {
  const range=$('#seek');
  range.value=String(frame);
  range.dispatchEvent(new Event('input',{bubbles:true}));
}
async function run() {
  const agent=navigator.userAgent;
  check(/iPhone/.test(agent) && /Mobile\//.test(agent) && /Version\/.*Safari\//.test(agent),'Expected MobileSafari: '+agent);
  await report('device',{agent,screen:[screen.width,screen.height],viewport:[innerWidth,innerHeight],touch:navigator.maxTouchPoints});
  check(navigator.maxTouchPoints>0 && screen.width<screen.height,'Expected a portrait touch device');
  if (sessionStorage.getItem('ios-test-login')!=='requested') {
    await step('guest-first-screen');
    await until(()=>!$('#queue').disabled,'guest rank button');
    firstScreen();
    await nav('/history');
    check(visible('#historyGuest'),'guest history missing');
    await nav('/leaderboard');
    await nav('/');
    await tap('#queue');
    check($('#account').open,'rank did not open login');
    sessionStorage.setItem('ios-test-login','requested');
    await tap('#devLogin button[data-dev="a"]');
    return; // Development login reloads the real page.
  }
  await step('empty-loadout-and-workbench');
  await until(()=>visible('#prepareStrategy'),'new player without a strategy');
  await tap('#prepareStrategy');
  await until(()=>visible('#guideGuest')===false && visible('#guideMember'),'member workbench');
  await tap('#guideImport');
  await tap('#fillExample');
  await tap('#submitStrategy');
  await until(()=>visible('#guideRank'),'published default strategy');
  await tap('#guideRank');
  await until(()=>visible('#queue') && !$('#queue').disabled,'prepared player rank button');
  window.scrollTo(0,0);
  await sleep(150);
  firstScreen();
  await step('rank-and-playback');
  await tap('#queue');
  await until(()=>$('#queue').disabled || visible('#replayControls'),'rank submitted');
  await nav('/leaderboard');
  await nav('/');
  await until(()=>visible('#arenaPlayer #replayControls') && $('#round').options.length===3,'three settled ranked rounds',75000);
  check($('#lockedId').textContent.trim().length>0,'locked strategy detail is empty');
  seek(2);
  const round=$('#round').value;
  await nav('/history');
  await tap('#historyFilters [data-type="practice"]');
  await until(()=>$('#historyFilters [data-type="practice"]').getAttribute('aria-pressed')==='true','practice filter');
  await tap('#historyFilters [data-type="ranked"]');
  await until(()=>visible('#history article button'),'ranked history card');
  await tap('#history article button');
  await until(()=>visible('#historyPlayer #replayControls'),'historical playback');
  await nav('/');
  check($('#round').value===round && Number($('#seek').value)===2,'arena replay position was lost');
  await step('settlement-and-history');
  $('#round').value='2';
  $('#round').dispatchEvent(new Event('change',{bubbles:true}));
  seek(Number($('#seek').max)-1);
  await tap('#play');
  await until(()=>visible('#rankResult'),'rank result');
  const score=$('#points0').textContent+' : '+$('#points1').textContent;
  check($('#rankScore').textContent.includes(score),'result score differs from scoreboard');
  check($('#rankRounds').children.length===3,'three round results missing');
  await nav('/history');
  const card=$('#history article');
  check(card && card.textContent.includes(score),'history score differs from scoreboard: '+score);
  await nav('/');
  await report('passed',{score,rounds:3,viewport:[innerWidth,innerHeight]});
}
function reportFailure(error) {
  const viewport=window.visualViewport;
  return report('failed',{message:error?.message ?? String(error),stack:error?.stack,lastControl,focus:document.activeElement?.id,
    dialog:$('dialog[open]')?.id,viewport:[viewport.width,viewport.height,viewport.offsetTop,viewport.scale],
    feedback:['#strategyError','#strategyStatus','#guideFeedback','#queueStatus'].map(id=>$(id)?.textContent).filter(Boolean)});
}
window.addEventListener('error',event=>void reportFailure(event.error ?? event.message));
window.addEventListener('unhandledrejection',event=>void reportFailure(event.reason));
run().catch(reportFailure);
