import validate from './generated/validate.mjs';
import {EXAMPLE,LIMITS,RULE_TEXT} from './generated/strategy-spec.mjs';
import {initAiWorkflow} from './ai-workflow.mjs';
import {initPlayerGuide} from './player-guide.mjs';

const $ = id => document.getElementById(id);
const state={user:null,dev:false,rules:null,tanks:[],versions:[],board:'wins',historyCursor:null,historyKey:'',challenge:null,clip:null,frame:0,round:0};
const text=(id,value)=>{
  $(id).textContent=value;
  if (id==='battleStatus') $(id).hidden=!value;
};
const SVG_NS='http://www.w3.org/2000/svg';
function tankIcon(color='') {
  const icon=document.createElementNS(SVG_NS,'svg');
  icon.setAttribute('class','tk '+color);
  icon.setAttribute('aria-hidden','true');
  const use=document.createElementNS(SVG_NS,'use');
  use.setAttribute('href','#i-tank');
  icon.append(use);
  return icon;
}
function buttonLabel(id,label,icon) {
  const button=$(id);
  button.querySelector('span').textContent=label;
  if (icon) button.querySelector('use').setAttribute('href','#i-'+icon);
}
function showDialog(id) {
  for (const dialog of document.querySelectorAll('dialog[open]')) {
    if (dialog.id!==id) dialog.close();
  }
  if (!$(id).open) $(id).showModal();
}
async function api(path, method='GET', value, signal) {
  const response=await fetch(path,{method,signal,headers:value===undefined ? {} : {'Content-Type':'application/json'},
    body:value===undefined ? undefined : JSON.stringify(value)});
  const data=await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || '请求失败。'),{status:response.status});
  return data;
}
function bind(id,event,fn,notice='accountFeedback') {
  $(id).addEventListener(event,async input=>{
    try { await fn(input); } catch(error) { text(notice,error.message); }
  });
}
function cell(value) {
  const td=document.createElement('td');
  td.textContent=value;
  td.title=String(value);
  return td;
}
function option(value,label) {
  const node=document.createElement('option');
  node.value=value;
  node.textContent=label;
  return node;
}
function strategyError(message='') {
  const editor=$('strategy');
  text('strategyError',message);
  $('strategyError').hidden=!message;
  editor.setAttribute('aria-invalid',String(Boolean(message)));
  editor.setAttribute('aria-describedby',message?'strategyHint strategyError':'strategyHint');
}
function readStrategy() {
  const source=$('strategy').value;
  if (new TextEncoder().encode(source).length>LIMITS.bytes) throw new Error('策略文件最大为 32 KiB。');
  let value;
  try { value=JSON.parse(source); } catch { throw new Error('请输入有效的 JSON。'); }
  if (!validate(value)) {
    const error=validate.errors[0];
    const location=error.instancePath+(error.keyword==='required' ? '/'+error.params.missingProperty :
      error.keyword==='additionalProperties' ? '/'+error.params.additionalProperty : '');
    throw new Error('策略字段 '+(location || '/')+' 无效。');
  }
  return source;
}
function setStrategy(value) {
  $('strategy').value=JSON.stringify(value,null,2);
  strategyError();
}
const percent=(wins,games)=>games ? (wins/games*100).toFixed(1)+'%' : '暂无';
const when=value=>new Date(value).toLocaleString('zh-CN',{hour12:false});
let manualVersion=null;
function showOwnStats() {
  const choice=state.tanks.find(t=>t.id===$('tanks').value);
  text('ownStats',choice ? `${choice.wins} 胜 / ${choice.games} 场，胜率 ${percent(choice.wins,choice.games)}${choice.ranked?'，当前排位坦克':''}` : '');
}
async function loadVersions(preferred) {
  const id=$('tanks').value;
  const previous=preferred || $('versions').value;
  state.versions=[];
  loadoutReady=false;
  showChallenge();
  const versions=id ? (await api('/api/tanks/'+id+'/strategies')).versions : [];
  if (id!==$('tanks').value) return;
  state.versions=versions;
  loadoutReady=true;
  $('versions').replaceChildren(...versions.map(v=>option(v.id, v.digest.slice(0,8)+'  '+when(v.created_at))));
  const compatible=versions.filter(v=>v.rule_version===state.rules?.version);
  const explicit=manualVersion?.tank===id && manualVersion.version===previous;
  const selected=(explicit?versions:compatible).find(v=>v.id===previous) ?? compatible[0] ?? versions.find(v=>v.id===previous);
  if (selected) $('versions').value=selected.id;
  $('editVersion').disabled=!versions.length;
  showOwnStats();
  showChallenge();
}
async function loadTanks(preferred,version) {
  const previous=preferred || $('tanks').value || readStored('loadout')?.tank;
  state.tanks=(await api('/api/tanks')).tanks;
  $('tanks').replaceChildren(...state.tanks.map(t=>option(t.id,t.name)));
  const choice=state.tanks.find(t=>t.id===previous) ?? state.tanks.find(t=>t.ranked && t.has_current_strategy)
    ?? state.tanks.find(t=>t.has_current_strategy);
  if (choice) $('tanks').value=choice.id;
  $('saveVersion').disabled=!state.tanks.length;
  const saved=readStored('loadout');
  await loadVersions(version ?? (saved?.tank===$('tanks').value?saved.version:null));
}
async function refreshBoard() {
  const tab=state.board;
  const data=await api('/api/leaderboard?by='+tab);
  if (tab!==state.board) return;
  const colors=['','tank-purple','tank-blue','tank-green','tank-gray'];
  $('board').replaceChildren(...data.rows.map((item,index)=>{
    const row=document.createElement('li');
    row.className='score-row';
    const rank=document.createElement('span');
    rank.className='rank'+(item.rank===1?' first':'');
    rank.textContent=item.rank;
    const details=document.createElement('div');
    const name=document.createElement('strong');
    name.className='score-name';
    name.textContent=item.tank_name;
    name.title=item.tank_name;
    const owner=document.createElement('small');
    owner.className='score-name';
    owner.textContent=item.nickname;
    details.append(name,owner);
    const results=document.createElement('div');
    results.className='wins';
    results.textContent=item.wins+' 胜';
    const rate=document.createElement('small');
    rate.className='score-name';
    rate.textContent=item.games+' 场 · '+percent(item.wins,item.games);
    results.append(rate);
    row.append(rank,tankIcon(colors[index%colors.length]),details,results);
    return row;
  }));
  text('boardStatus',data.rows.length?'':'本榜暂时没有符合条件的战绩。');
}
function matchResult(item) {
  if (item.kind==='practice') return {score:practiceScore(item.rounds),result:'练习完成'};
  if (item.status!=='completed') return {score:'待定',result:item.status==='invalid'?'场次无效':
    item.status==='running'?'模拟、结算中':'等待模拟'};
  const score=[0,0];
  for (const round of item.rounds ?? []) if (round.winner!==null) score[round.winner]++;
  const result=item.winner_slot===null?'平局':item.winner_slot===item.slot?'胜':'负';
  return {score:score[item.slot]+' : '+score[1-item.slot],result};
}
function practiceScore(rounds) {
  let wins=0,losses=0;
  for (const {winner} of rounds) {
    if (winner===0) wins++;
    if (winner===1) losses++;
  }
  return wins+' 胜 / '+(rounds.length-wins-losses)+' 平 / '+losses+' 负';
}
function rankingChange(match) {
  if (match.kind==='practice') return '不计排位';
  if (match.status!=='completed') return '—';
  if (match.rating_before==null) return '该场未记录变化';
  const rank=value=>value==null?'未上榜':'第 '+value+' 名';
  return 'Elo '+match.rating_before+' → '+match.rating_after+'，胜场榜 '+rank(match.rank_before)+' → '+rank(match.rank_after);
}
let submittingChallenge=false,challengesKnown=false;
let challengeError='';
let challengeRequest=0;
let accountKnown=false,loadoutReady=false,replacingAccount=false,accountCheck=null;
const identitySignal='arena-active-account';
function announceAccount(user) {
  try { localStorage.setItem(identitySignal,user?.id ?? ''); } catch {}
}
function reloadAccount() {
  if (replacingAccount) return;
  savePosition();
  replacingAccount=true;
  challengeRequest++;
  stop();
  aiWorkflow.reset();
  document.body.hidden=true;
  location.reload();
}
async function verifyAccount() {
  if (replacingAccount || !accountKnown) return false;
  if (!accountCheck) accountCheck=api('/api/me').then(({user})=>{
    if (user?.id!==state.user?.id) reloadAccount();
    return !replacingAccount;
  }).finally(()=>{accountCheck=null;});
  return accountCheck;
}
function checkReturningAccount() {
  verifyAccount().catch(()=>{ /* A later focus or poll retries the identity check. */ });
}
window.addEventListener('storage',event=>{
  if (accountKnown && event.key===identitySignal && event.newValue!==(state.user?.id ?? '')) reloadAccount();
});
window.addEventListener('pageshow',event=>{if (event.persisted) checkReturningAccount();});
document.addEventListener('visibilitychange',()=>{if (!document.hidden) checkReturningAccount();});
function unfinished(match) {
  return match && match.status!=='completed' && match.status!=='invalid';
}
function systemMatchLabel(match) {
  if (match?.kind==='placement') return '定级赛 · 系统示例';
  return match?.kind==='system' ? '系统排位 · '+match.opponent : '';
}
function showChallenge() {
  const match=state.challenge;
  const tank=state.tanks.find(t=>t.id===$('tanks').value);
  const version=state.versions.find(v=>v.id===$('versions').value && v.rule_version===state.rules?.version);
  const pending=Boolean(unfinished(match));
  const complete=match?.status==='completed';
  const finished=complete && (!match.has_replay || (liveId===match.id && liveFinished));
  const needsStrategy=state.user && loadoutReady && challengesKnown && !version && !pending && (!complete || finished);
  const inMatch=pending || complete;
  let tankName=tank?.name ?? '尚未绑定出战策略';
  if (inMatch) tankName=match.tank_name ?? '正在读取本场坦克';
  else if (!accountKnown || (state.user && !loadoutReady)) tankName='正在读取出战信息…';
  else if (!state.user) tankName='尚未登录';
  text('loadoutHeading',inMatch?'本场出战':'当前出战');
  text('arenaTank',tankName);
  const digest=inMatch?match.strategy_digest:version?.digest;
  text('arenaVersion',digest?'策略版本 '+digest.slice(0,8):inMatch?'':state.user?'在工作台绑定策略后即可出战。':'登录后使用自己的坦克参加排位。');
  text('nextLoadout',tank && version?'再战使用 '+tank.name+' · '+version.digest.slice(0,8):'');
  if (version) writeStored('loadout',{tank:tank.id,version:version.id});
  $('queue').hidden=Boolean(needsStrategy || complete);
  $('queue').disabled=!accountKnown || submittingChallenge || pending || Boolean(state.user && (!loadoutReady || !challengesKnown || !version));
  $('prepareStrategy').hidden=!needsStrategy;
  $('rankResult').hidden=!finished;
  $('rankAgain').disabled=submittingChallenge || !version;
  $('rankReplay').hidden=!match?.has_replay;
  const label=systemMatchLabel(match) || '排位挑战';
  let message='';
  if (submittingChallenge) message='正在提交挑战。';
  else if (state.user && !challengesKnown) message='正在读取排位状态…';
  else if (match?.status==='queued') message=label+'，已创建，等待服务端模拟。';
  else if (match?.status==='running') message=label+'，正在模拟，结束后自动结算。';
  else if (match?.status==='invalid') message=label+'，未能结算，可重新发起。';
  else if (complete) {
    const {score,result}=matchResult(match);
    const opponent=systemMatchLabel(match)?'':' · '+match.opponent;
    message=label+opponent+(finished?'，已结算。':'，已结算，播放三局回放。');
    text('rankScore',result+'（'+score+'）');
    text('rankChange',rankingChange(match));
  }
  text('queueStatus',challengeError || message);
  guide.render();
}
function rememberChallenge(match) {
  if (state.challenge?.id!==match?.id) {
    challengeError='';
    views.delete('/');
    if (route==='/') clearPlayer();
    liveId=null;
    liveFinished=false;
  }
  state.challenge=match;
  try {
    const key='arena-challenge:'+state.user.id;
    if (match) sessionStorage.setItem(key,match.id);
    else sessionStorage.removeItem(key);
  } catch { /* The open page still tracks the challenge without storage. */ }
}
async function refreshChallenge() {
  if (!state.user || submittingChallenge) return;
  const request=++challengeRequest;
  const {match}=await api('/api/challenges');
  if (request!==challengeRequest) return;
  if (match) rememberChallenge(match);
  else if (unfinished(state.challenge)) {
    try {
      const result=await api('/api/challenges/'+encodeURIComponent(state.challenge.id));
      if (request===challengeRequest) rememberChallenge(result.match);
    } catch(error) {
      if (request!==challengeRequest) return;
      if (error.status!==404) throw error;
      rememberChallenge(null);
    }
  }
  challengesKnown=true;
  showChallenge();
  await openLiveMatch();
}
async function playMatch(item) {
  text('battleStatus','');
  const replay=await requestClip('/api/matches/'+item.id+'/replay');
  if (!replay) return;
  if (item.kind==='practice') loadClip(replay,'练习回放','不计排位。',null,{tank:item.tank_id,version:item.strategy_id});
  else loadClip(replay,'排位回放',systemMatchLabel(item));
  $('practice').scrollIntoView({block:'start'});
  $('play').focus();
}
function addMatch(item) {
  const row=document.createElement('tr');
  const {score,result}=matchResult(item);
  row.append(...[when(item.queued_at),item.kind==='practice'?'练习':'排位',item.tank_name,
    systemMatchLabel(item) || item.opponent,score,result,rankingChange(item)].map(cell));
  const action=cell('');
  if (item.status==='completed' && item.has_replay) {
    const button=document.createElement('button');
    button.type='button';
    button.className='btn';
    button.textContent='回放';
    button.addEventListener('click',async ()=>{
      try { await playMatch(item); }
      catch(error) { text('historyStatus',error.message); }
    });
    action.append(button);
  } else if (item.status==='completed') action.textContent='暂无回放';
  row.append(action);
  return row;
}
async function refreshHistory(append=false) {
  const cursor=append?state.historyCursor:null;
  const query=cursor?'?'+new URLSearchParams({before:cursor.id,beforeTime:cursor.cursor_time ?? cursor.queued_at}):'';
  const {matches}=await api('/api/history'+query);
  const key=JSON.stringify(matches.map(m=>[m.id,m.status,m.has_replay]));
  if (!append && key===state.historyKey) return false;
  if (!append) {
    state.historyKey=key;
    $('history').replaceChildren();
  }
  $('history').append(...matches.map(addMatch));
  state.historyCursor=matches.at(-1);
  $('more').hidden=matches.length<25;
  text('historyStatus',matches.length || append?'':'还没有对战记录。');
  return true;
}
async function initAccount() {
  const {user,dev}=await api('/api/me');
  state.user=user;
  state.dev=dev;
  accountKnown=true;
  announceAccount(user);
  $('devLogin').hidden=Boolean(user) || !dev;
  $('loginOptions').hidden=Boolean(user) || dev;
  for (const id of ['logout','garage']) $(id).hidden=!user;
  $('historyGuest').hidden=Boolean(user);
  $('historyMember').hidden=!user;
  buttonLabel('sessionLink',user?user.nickname:'登录');
  text('accountStatus',user?'为坦克保存策略后即可排位。':
    dev?'当前为本地体验，请选择测试账号。':'登录后保存策略和参加排位。');
  if (user) {
    try {
      const id=sessionStorage.getItem('arena-challenge:'+user.id);
      if (id) state.challenge={id};
    } catch { /* Storage can be unavailable in private browsing. */ }
    await Promise.all([rulesReady.then(()=>loadTanks()),refreshHistory(),refreshChallenge(),guide.refreshDrafts()]);
    await guide.resumeDraft();
  }
  showChallenge();
  if (route==='/workbench') aiWorkflow.refresh();
}
const canvas=$('battle');
const ctx=canvas.getContext('2d');
const tankColors=[['#b85d3b','#7a3a22'],['#6b539b','#423163']];
const weaponLabels={shotgun:'散弹',laser:'激光',missile:'导弹',gatling:'加特林'};
const speeds=[1,1.5,2,3];
let speedIndex=0;
let animation=0;
let sampleClip,previewStarted=false;
let battleState='';
let practiceSource=null;
let practicePending=false;
let activeBatch=null;
let batchRequest=null;
const pages=new Map([
  ['/',{id:'arenaPage',host:'arenaPlayer'}],
  ['/workbench',{id:'workbenchPage',host:'workbenchPlayer'}],
  ['/leaderboard',{id:'leaderboardPage'}],
  ['/history',{id:'historyPanel',host:'historyPlayer'}]
]);
const views=new Map();
let route,clipLabel='',clipStatus='';
let liveId=null,liveFinished=false,loadingLive=null;
function readStored(name) {
  if (!state.user) return null;
  try { return JSON.parse(sessionStorage.getItem('arena-'+name+':'+state.user.id)); }
  catch { return null; }
}
function writeStored(name,value) {
  if (!state.user) return;
  try { sessionStorage.setItem('arena-'+name+':'+state.user.id,JSON.stringify(value)); }
  catch { /* The open tab can still retain the selection and playback. */ }
}
function isLivePlayer() {
  return route==='/' && state.clip && liveId && liveId===state.challenge?.id;
}
function position() {
  return {round:state.round,frame:state.frame,playing:Boolean(animation)};
}
function savePosition() {
  if (!replacingAccount && isLivePlayer()) writeStored('progress',{...position(),id:liveId,finished:liveFinished});
}
function finishLiveMatch() {
  liveFinished=true;
  savePosition();
  showChallenge();
}
function clearPlayer() {
  stop();
  state.clip=null;
  state.frame=0;
  state.round=0;
  practiceSource=null;
  activeBatch=null;
  battleState='';
  for (const id of ['replayControls','replayLabel','batchResults','currentBattle','nextPractice','nextBatchRound','repeatBatch']) $(id).hidden=true;
  text('battleStatus','');
  text('clock','0:00.0');
  text('roundLabel','');
  text('modeBadge','待开始');
  $('modeBadge').removeAttribute('data-mode');
  $('play').disabled=true;
  draw();
}
async function openLiveMatch() {
  const match=state.challenge;
  if (route!=='/' || match?.status!=='completed' || !match.has_replay || isLivePlayer() || loadingLive===match.id) return;
  const user=state.user;
  loadingLive=match.id;
  try {
    const clip=await api('/api/matches/'+match.id+'/replay','GET',undefined,AbortSignal.timeout(45000));
    if (state.user!==user || state.challenge?.id!==match.id || route!=='/') return;
    const saved=readStored('progress');
    const resume=saved?.id===match.id?saved:{};
    liveId=match.id;
    liveFinished=Boolean(resume.finished);
    loadClip(clip,'排位回放',systemMatchLabel(match),null,null,resume);
    showChallenge();
  } catch(error) {
    if (route==='/' && state.challenge?.id===match.id) text('queueStatus','回放加载失败，将自动重试。'+error.message);
  } finally {
    if (loadingLive===match.id) loadingLive=null;
  }
}
function mountRoute(path) {
  const page=pages.get(path);
  if (!page || path===route) return;
  if (route) {
    if (state.clip) views.set(route,{clip:state.clip,label:clipLabel,status:clipStatus,source:practiceSource,batch:activeBatch,position:position()});
    savePosition();
    if (route==='/workbench') aiWorkflow.reset();
    if (clipRequest) {
      const old=clipRequest;
      clipRequest=null;
      old.abort();
    }
  }
  clearPlayer();
  route=path;
  for (const [url,entry] of pages) $(entry.id).hidden=url!==path;
  for (const link of $('siteNav').querySelectorAll('a')) {
    if (link.pathname===path) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  document.title=$(page.id).querySelector('h1').textContent+' · 坦克策略竞技场';
  if (page.host) {
    const host=$(page.host);
    host.append($('practice'));
    const previous=views.get(path);
    host.hidden=path!=='/' && !previous;
    if (previous) loadClip(previous.clip,previous.label,previous.status,previous.source,previous.batch,previous.position);
  }
  if (path==='/workbench') aiWorkflow.refresh();
  if (path==='/') {
    if (!previewStarted) previewArena();
    showChallenge();
    void openLiveMatch();
  }
  if (path==='/history' && state.user) refreshHistory().catch(error=>text('historyStatus',error.message));
  window.scrollTo(0,0);
}
function navigate(path) {
  if (path!==route) history.pushState(null,'',path);
  mountRoute(path);
}
document.addEventListener('click',event=>{
  const link=event.target.closest('a[data-route]');
  if (!link || event.button!==0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(link.pathname);
});
window.addEventListener('popstate',()=>mountRoute(location.pathname));
window.addEventListener('pagehide',savePosition);
function draw() {
  const clip=state.clip ?? sampleClip;
  const round=clip?.rounds[state.round];
  const frame=round?.frames[state.frame];
  ctx.fillStyle='#e6e6e6';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  if (!frame) return;
  ctx.save();
  ctx.scale(canvas.width/round.width,canvas.height/round.height);
  for(const [x,y,type] of frame.powerups) {
    ctx.fillStyle='#a1a1aa';
    ctx.strokeStyle='#27272a';
    ctx.lineWidth=1.8;
    ctx.fillRect(x-10.5,y-10.5,21,21);
    ctx.strokeRect(x-10.5,y-10.5,21,21);
    ctx.fillStyle='#18181b';
    ctx.font='700 11px system-ui';
    ctx.textAlign='center';
    ctx.fillText(weaponLabels[type]?.[0] ?? '',x,y+4);
  }
  for(const [id,x,y,angle,alive,shield,weapon] of frame.tanks) {
    if (!alive) continue;
    const [color,dark]=tankColors[id];
    ctx.save();
    ctx.translate(x,y);
    if(shield>0){
      ctx.strokeStyle='#0ea5e9d9';
      ctx.fillStyle='#0ea5e924';
      ctx.lineWidth=2;
      ctx.setLineDash([4,3]);
      ctx.beginPath();
      ctx.arc(0,0,19,0,Math.PI*2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.rotate(angle);
    ctx.fillStyle='#27272a';
    ctx.fillRect(-12.5,-12,25,4.8);
    ctx.fillRect(-12.5,7.2,25,4.8);
    ctx.strokeStyle='#111';
    ctx.lineWidth=1.6;
    ctx.fillStyle=color;
    ctx.fillRect(-10.5,-8.2,21,16.4);
    ctx.strokeRect(-10.5,-8.2,21,16.4);
    ctx.fillStyle=weapon?'#f59e0b':dark;
    ctx.fillRect(2,-2.4,15.5,4.8);
    ctx.strokeRect(2,-2.4,15.5,4.8);
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.arc(-1,0,6,0,Math.PI*2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    if (!state.clip) continue;
    ctx.font='700 11px system-ui';
    ctx.textAlign='center';
    ctx.strokeStyle='#fffffff0';
    ctx.lineWidth=3;
    ctx.fillStyle=color;
    const label=clip.players[id]+(weaponLabels[weapon]?' ['+weaponLabels[weapon]+']':'');
    ctx.strokeText(label,x,Math.max(14,y-21),140);
    ctx.fillText(label,x,Math.max(14,y-21),140);
  }
  for(const [x,y,r,type] of frame.bullets) {
    ctx.fillStyle=type==='missile'?'#dc2626':'#111';
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fill();
  }
  ctx.strokeStyle='#ef4444';
  ctx.lineWidth=3;
  for(const [first,...rest] of frame.lasers) {
    ctx.beginPath();ctx.moveTo(...first);for(const point of rest)ctx.lineTo(...point);ctx.stroke();
  }
  ctx.strokeStyle='#1a1a1a';
  ctx.lineWidth=6;
  ctx.lineCap='square';
  ctx.beginPath();
  for(const [x1,y1,x2,y2] of round.walls) {
    ctx.moveTo(x1,y1);
    ctx.lineTo(x2,y2);
  }
  ctx.stroke();
  ctx.restore();
  $('seek').value=state.frame;
  const seconds=frame.tick/60;
  text('clock',Math.floor(seconds/60)+':'+(seconds%60).toFixed(1).padStart(4,'0'));
  if (!state.clip) return;
  const finished=state.frame===round.frames.length-1;
  $('nextPractice').hidden=practiceSource===null || !finished;
  $('nextBatchRound').hidden=!activeBatch || !finished || state.round===clip.rounds.length-1;
  $('repeatBatch').hidden=!activeBatch || !finished || state.round!==clip.rounds.length-1;
  const status=frame.tanks.map(tank=>tank[0]+':'+tank[4]).join('|');
  if (status===battleState) return;
  battleState=status;
  $('battleNames').replaceChildren(...[...frame.tanks].sort((a,b)=>a[0]-b[0]).map(([id,,,,alive])=>{
    const row=document.createElement('li');
    row.className='score-row';
    const name=document.createElement('strong');
    name.className='score-name';
    name.textContent=clip.players[id];
    const label=document.createElement('small');
    label.textContent=alive?'存活':'出局';
    row.append(tankIcon(id?'tank-purple':''),name,label);
    return row;
  }));
}
function stop() {
  cancelAnimationFrame(animation);
  animation=0;
  buttonLabel('play','播放','play');
}
function start() {
  if (!state.clip || animation) return;
  const round=state.clip.rounds[state.round];
  if (state.frame===round.frames.length-1) {
    state.frame=0;
    for (const id of ['nextPractice','nextBatchRound','repeatBatch']) $(id).hidden=true;
  }
  const speed=speeds[speedIndex];
  const startTime=performance.now()-round.frames[state.frame].tick*1000/(60*speed);
  const render=now=>{
    const tick=(now-startTime)*60*speed/1000;
    while(state.frame+1<round.frames.length && round.frames[state.frame+1].tick<=tick) state.frame++;
    draw();
    if(state.frame<round.frames.length-1) animation=requestAnimationFrame(render);
    else {
      stop();
      if (isLivePlayer()) {
        if (state.round+1<state.clip.rounds.length) {
          pickRound(state.round+1);
          start();
        } else finishLiveMatch();
      }
    }
  };
  buttonLabel('play','暂停','pause');
  animation=requestAnimationFrame(render);
}
function pickRound(index) {
  stop();
  state.round=index;
  state.frame=0;
  battleState='';
  text('roundLabel','第 '+(index+1)+' / '+state.clip.rounds.length+' 局');
  const round=state.clip.rounds[index];
  $('seek').max=round.frames.length-1;
  $('round').value=index;
  if (activeBatch) {
    for (const [i,button] of [...$('batchRounds').children].entries()) button.setAttribute('aria-pressed',String(i===index));
  }
  draw();
}
function playBatchRound(index) {
  pickRound(index);
  start();
}
function loadClip(clip,label,status='',source=null,batch=null,position={}) {
  $('practice').parentElement.hidden=false;
  clipLabel=label;
  clipStatus=status;
  text('battleStatus',status);
  practiceSource=source;
  activeBatch=batch;
  state.clip=clip;
  $('repeatSample').hidden=route!=='/workbench';
  $('replayLabel').hidden=false;
  $('replayControls').hidden=false;
  $('currentBattle').hidden=false;
  const historical=label.endsWith('回放');
  $('modeBadge').dataset.mode=historical?'replay':'playing';
  text('modeBadge',historical?'回放中':'练习');
  $('batchResults').hidden=!batch;
  $('batchRounds').replaceChildren();
  if (batch) {
    text('batchScore','十局练习 · '+practiceScore(clip.rounds));
    for (const [index,round] of clip.rounds.entries()) {
      const button=document.createElement('button');
      button.type='button';
      button.textContent='第 '+(index+1)+' 局 · '+(round.winner===null?'平':round.winner===0?'胜':'负');
      button.addEventListener('click',()=>playBatchRound(index));
      $('batchRounds').append(button);
    }
  }
  $('round').replaceChildren(...clip.rounds.map((_,index)=>option(index,'第 '+(index+1)+' 局')));
  for(const id of ['round','seek','play']) $(id).disabled=false;
  pickRound(Math.min(position.round ?? 0,clip.rounds.length-1));
  state.frame=Math.min(position.frame ?? 0,Number($('seek').max));
  draw();
  text('replayLabel',label+'  '+clip.players.join(' 对 '));
  if (position.playing!==false) start();
}
function previewArena() {
  previewStarted=true;
  const worker=new Worker('/practice.mjs',{type:'module'});
  const timer=setTimeout(finish,30000);
  function finish() {
    clearTimeout(timer);
    worker.terminate();
  }
  worker.onmessage=({data})=>{
    finish();
    if (!data.error) {
      sampleClip=data;
      if (!state.clip) draw();
    }
  };
  worker.onerror=finish;
  worker.postMessage(null);
}
let clipRequest;
async function requestClip(path,method,value,timeout=45000) {
  clipRequest?.abort();
  const request=new AbortController();
  clipRequest=request;
  const timer=setTimeout(()=>request.abort(new Error('等待回放超时，请重试。')),timeout);
  try {
    const data=await api(path,method,value,request.signal);
    if (!request.signal.aborted) return data;
  } catch(error) {
    if (clipRequest===request) throw request.signal.reason ?? error;
  } finally {
    clearTimeout(timer);
    if (clipRequest===request) clipRequest=null;
  }
}
async function startBatch(choice) {
  if (state.batchPending) return;
  if (!choice?.tank || !choice.version) {
    text('guideFeedback','请选择已绑定策略的坦克，再开始十局练习。');
    $('playerGuide').scrollIntoView();
    return;
  }
  if (batchRequest?.tank!==choice.tank || batchRequest?.version!==choice.version) {
    batchRequest={...choice,requestId:crypto.randomUUID()};
  }
  if (route!=='/workbench') navigate('/workbench');
  $('workbenchPlayer').hidden=false;
  state.batchPending=true;
  $('repeatBatch').disabled=true;
  guide.render();
  text('guideFeedback','正在模拟十局，完成后将保存到个人历史。');
  text('battleStatus','正在模拟十局。');
  try {
    const result=await requestClip('/api/practice/batches','POST',batchRequest,330000);
    if (!result) {
      text('guideFeedback','可重试以读取本次十局练习。');
      return;
    }
    batchRequest=null;
    loadClip(result.replay,'十局练习',result.fallback?'暂无榜首，当前对战示例策略':'',null,choice);
    text('guideFeedback','十局练习已保存到个人历史，可回放或交给 AI 复盘。');
    $('practice').scrollIntoView({block:'start'});
    $('play').focus({preventScroll:true});
    refreshHistory().catch(error=>text('historyStatus',error.message));
  } catch(error) {
    const message=error.message+' 可重试本次练习。';
    text('guideFeedback',message);
    text('battleStatus',message);
  } finally {
    state.batchPending=false;
    $('repeatBatch').disabled=false;
    guide.render();
  }
}
async function practice(source) {
  if (practicePending || source===null) return;
  practicePending=true;
  $('workbenchPlayer').hidden=false;
  const buttons=['samplePractice','repeatSample','strategyPractice','nextPractice'];
  if (!state.clip) buttons.push('play');
  for (const id of buttons) $(id).disabled=true;
  text('battleStatus','正在模拟练习。');
  try {
    const result=await requestClip('/api/practice','POST',{source});
    if (result) loadClip(result.replay,result.fallback?'示例练习':'胜场榜首练习',
      result.fallback?'暂无榜首，当前对战示例策略':'',source);
  } catch(error) {
    text('battleStatus',error instanceof TypeError?'无法连接练习服务，请重试。':error.message);
  } finally {
    practicePending=false;
    for (const id of buttons) $(id).disabled=false;
    $('play').disabled=!state.clip;
  }
}

function samplePractice() {
  return practice(JSON.stringify(EXAMPLE));
}
bind('fillExample','click',()=>setStrategy(EXAMPLE),'strategyStatus');
bind('samplePractice','click',samplePractice,'battleStatus');
bind('repeatSample','click',samplePractice,'battleStatus');
bind('nextPractice','click',()=>practice(practiceSource),'battleStatus');
bind('nextBatchRound','click',()=>playBatchRound(state.round+1),'battleStatus');
bind('repeatBatch','click',()=>startBatch(activeBatch),'battleStatus');
bind('play','click',()=>animation?stop():start(),'battleStatus');
bind('speed','click',()=>{
  const playing=Boolean(animation);
  if (playing) stop();
  speedIndex=(speedIndex+1)%speeds.length;
  buttonLabel('speed',speeds[speedIndex]+'x');
  $('speed').title='当前倍速 '+speeds[speedIndex]+'x';
  if (playing) start();
},'battleStatus');
for (const [button,dialog] of [['showRules','rules'],['sessionLink','account'],['historyLogin','account']]) {
  bind(button,'click',()=>showDialog(dialog));
}
bind('fullscreen','click',async ()=>{
  if (document.fullscreenElement) await document.exitFullscreen();
  else if ($('practice').requestFullscreen) await $('practice').requestFullscreen();
  else text('battleStatus','当前浏览器无法进入全屏。');
},'battleStatus');
document.addEventListener('fullscreenchange',()=>{
  const active=Boolean(document.fullscreenElement);
  buttonLabel('fullscreen',active?'退出全屏':'全屏',active?'shrink':'expand');
  $('fullscreen').setAttribute('aria-label',active?'退出全屏':'全屏');
});
bind('round','change',e=>activeBatch?playBatchRound(Number(e.target.value)):pickRound(Number(e.target.value)),'battleStatus');
bind('seek','input',e=>{
  stop();
  state.frame=Number(e.target.value);
  draw();
  if (isLivePlayer() && state.round===state.clip.rounds.length-1 && state.frame===Number($('seek').max)) finishLiveMatch();
},'battleStatus');
bind('strategy','input',()=>{strategyError();text('strategyStatus','');},'strategyStatus');
bind('upload','change',async e=>{
  const file=e.target.files[0];
  e.target.value='';
  if (!file) return;
  if (!/\.json$/i.test(file.name) || file.size>LIMITS.bytes) {
    strategyError('请选择 32 KiB 以内的 JSON 文件。');
    $('strategy').focus();
    return;
  }
  $('strategy').value=await file.text();
  try {readStrategy();strategyError();text('strategyStatus','文件已导入。');}
  catch(error) {strategyError(error.message);$('strategy').focus();}
},'strategyStatus');
bind('strategyForm','submit',async e=>{
  e.preventDefault();
  let source;
  try {source=readStrategy();strategyError();}
  catch(error){strategyError(error.message);$('strategy').focus();return;}
  if (e.submitter?.id==='saveDraft') return guide.saveDraft(source);
  if (e.submitter?.id!=='saveVersion') {
    $('workbench').close();
    return practice(source);
  }
  const tank=$('tanks').value;
  const {version}=await api('/api/tanks/'+tank+'/strategies','POST',{source});
  if (tank===$('tanks').value) await loadVersions(version.id);
  text('strategyStatus','已保存策略版本 '+version.digest.slice(0,8)+'。');
},'strategyStatus');
async function login(e) {
  e.preventDefault();
  const google=e.currentTarget.id==='googleLogin';
  $('loginOptions').disabled=true;
  text('accountFeedback','');
  try {
    if (google) {
      const {url}=await api('/api/auth/start','POST',{});
      try { sessionStorage.setItem('arena-login-return',route); } catch {}
      location.assign(url);
    } else {
      await api('/api/auth/invite','POST',{invite:$('invite').value.trim()});
      await initAccount();
      if (!state.user) throw new Error('会话未建立，请检查浏览器是否允许本站使用 Cookie。');
      $('inviteLogin').reset();
      $('account').close();
    }
  } finally {
    $('loginOptions').disabled=false;
  }
}
bind('googleLogin','click',login);
bind('inviteLogin','submit',login);
bind('devLogin','click',async e=>{
  const choice=e.target.dataset.dev;
  if (choice) {await api('/api/dev-session','POST',{choice});location.reload();}
});
bind('logout','click',async()=>{
  await api('/api/auth/logout','POST',{});
  announceAccount(null);
  reloadAccount();
});
bind('newTank','submit',async e=>{
  e.preventDefault();
  const {tank}=await api('/api/tanks','POST',{name:$('tankName').value});
  e.target.reset();
  await loadTanks(tank.id);
  text('garageFeedback','已创建坦克。');
},'garageFeedback');
bind('tanks','change',()=>loadVersions());
bind('versions','change',()=>{
  manualVersion={tank:$('tanks').value,version:$('versions').value};
  showChallenge();
});
bind('editVersion','click',()=>{
  const version=state.versions.find(v=>v.id===$('versions').value);
  if (version) {setStrategy(version.strategy);showDialog('workbench');$('strategy').focus();}
});
async function submitChallenge() {
  if (!accountKnown) return;
  if (!state.user) return showDialog('account');
  const loadout=guide.selection();
  if (!loadoutReady || !challengesKnown || !loadout || submittingChallenge || unfinished(state.challenge)) return;
  challengeError='';
  submittingChallenge=true;
  challengeRequest++;
  showChallenge();
  try {
    if (!await verifyAccount()) return;
    const {match}=await api('/api/challenges','POST',loadout);
    if (replacingAccount) return;
    rememberChallenge(match);
  } catch(error) {
    challengeError=error.message;
  } finally {
    submittingChallenge=false;
    showChallenge();
  }
}
bind('queue','click',submitChallenge,'queueStatus');
bind('rankAgain','click',submitChallenge,'queueStatus');
bind('rankReplay','click',()=>{
  if (!isLivePlayer()) return;
  liveFinished=false;
  pickRound(0);
  start();
  savePosition();
  showChallenge();
},'queueStatus');
bind('more','click',()=>refreshHistory(true),'historyStatus');
const guide=initPlayerGuide({state,api,bind,option,when,showDialog,setStrategy,loadTanks,startBatch});
const aiWorkflow=initAiWorkflow(api,{getUser:()=>state.user,ready:()=>accountKnown && !replacingAccount,login:()=>showDialog('account')});
for (const tab of ['wins','rate']) bind(tab,'click',async()=>{
  state.board=tab;
  for(const button of ['wins','rate']) $(button).setAttribute('aria-pressed',String(button===tab));
  await refreshBoard();
},'boardStatus');

try {
  const back=sessionStorage.getItem('arena-login-return');
  sessionStorage.removeItem('arena-login-return');
  if (location.pathname==='/' && pages.has(back)) history.replaceState(null,'',back+location.search);
} catch { /* Login can still return to the arena when storage is unavailable. */ }
mountRoute(location.pathname);
$('samplePractice').disabled=false;
text('rulesText',RULE_TEXT);
const pageUrl=new URL(location.href);
if (pageUrl.searchParams.get('login')==='failed') {
  showDialog('account');
  text('accountFeedback','Google 登录未完成，请重试。');
  pageUrl.searchParams.delete('login');
  history.replaceState(null,'',pageUrl);
}
refreshBoard().catch(error=>text('boardStatus',error.message));
const rulesReady=api('/api/rules').then(rules=>{
  state.rules=rules;
  text('rulesText',rules.text);
  showChallenge();
}).catch(error=>text('rulesStatus',error.message));
initAccount().catch(error=>text('accountFeedback',error.message));
let cycles=0;
let refreshing=false;
setInterval(async()=>{
  if (!state.user || document.hidden || refreshing) return;
  refreshing=true;
  try {
    if (!await verifyAccount()) return;
    const [,changed]=await Promise.all([refreshChallenge(),refreshHistory()]);
    if (changed) await loadTanks();
    if (changed || ++cycles%4===0) await refreshBoard();
  } catch(error) {text('accountFeedback',error.message);}
  finally {refreshing=false;}
},3000);
