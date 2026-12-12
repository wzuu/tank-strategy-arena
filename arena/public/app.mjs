import {matchSearch} from './match-search.mjs';
import {enableTabKeys,selectRoomTab} from './room-tabs.mjs';
import {battleSpeeds as speeds,liveBattle,receivePractice} from './live-battle.mjs';
import {loadoutLabel} from './strategy-label.mjs';
import {accountPage,ensureGlisseStyles} from './account.mjs';
import {initSetup} from './setup.mjs';
import {crownLobby} from './crown.mjs';
import {library} from './library.mjs';
import {paintBattle} from './replay-render.mjs';
import {initVideoDownload} from './video-download.mjs';
import {EXAMPLE} from './generated/strategy-spec.mjs';
import {viewerOrder,trioResult,displayScore} from './trio-score.mjs';
import {initScoreboard,clockTime,recordButton,recordReport,rankedLabel,rankedReward,rankingChange,roundLines} from './match-view.mjs';
import {copyConnectionPrompt,initAiWorkflow,openPromptTask} from './ai-workflow.mjs';
import {frontlineDesktop} from './frontline-ui.mjs';
import {frontlineReview} from './frontline-review.mjs';
import {polarDesktop,isPolarRoute} from './polar-ui.mjs';
import {initHistoryStats} from './history-stats.mjs';
import {createReplayMotion} from './replay-motion.mjs';
import {createReplayTimeline,replayEffectLabel} from './replay-effects.mjs';
import {createReplayAudio} from './replay-audio.mjs';

const $ = id => document.getElementById(id);
const replayAudio=createReplayAudio({muteButton:$('replayMute'),volumeInput:$('replayVolume'),volumeLabel:$('volumePercent')});
const state={user:null,dev:false,rules:null,loadout:null,historyType:'ranked',board:null,rankingMode:null,challenge:null,clip:null,frame:0,round:0};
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
// The reverse proxy answers bursts with its own 429 page, so a rate limit can
// arrive without a JSON body. Surface it as a throttle with a wait time instead
// of a generic format error.
function throttleError(response,message) {
  const header=Number(response.headers.get('retry-after'));
  const wait=Number.isFinite(header) && header>0 ? header : 60;
  return Object.assign(new Error(message || '请求过于频繁，请稍后重试。'),{status:429,retryAfter:wait});
}
import {watchAnnouncement} from './notice.mjs';
async function api(path, method='GET', value, signal, headers={}) {
  const response=await fetch(path,{method,signal,headers:value===undefined ? headers : {...headers,'Content-Type':'application/json'},
    body:value===undefined ? undefined : JSON.stringify(value)});
  let data;
  try {data=await response.json();}
  catch(cause) {
    if (cause.name==='AbortError') throw cause;
    if (response.status===429) throw throttleError(response);
    const failure=new Error('服务响应格式异常（HTTP '+response.status+'），请重试。',{cause});
    failure.status=response.status;
    throw failure;
  }
  if (response.status===429) throw throttleError(response,data?.error);
  if(response.status===403 && data.code==='account_restricted'){showLogin();text('accountFeedback',data.error);}
  if (!response.ok) throw Object.assign(new Error(data.error || '请求失败。'),{status:response.status,code:data.code});
  return data;
}
function bind(id,event,fn,notice='accountFeedback') {
  $(id).addEventListener(event,async input=>{
    try { await fn(input); } catch(error) {
      text(notice,error.message);
      $(id).dispatchEvent(new CustomEvent('arena-action-error',{bubbles:true,detail:error}));
    }
  });
}
function option(value,label) {
  const node=document.createElement('option');
  node.value=value;
  node.textContent=label;
  return node;
}
function selectedLoadout(){
  const {tank,version}=state.loadout??{};
  return tank&&version?{tank:tank.id,version:version.id}:null;
}
const percent=(wins,games)=>games ? (wins/games*100).toFixed(1)+'%' : '暂无';
const when=value=>new Date(value).toLocaleString('zh-CN',{hour12:false});
let loadRead=0,loadoutChanged=false;
async function loadLoadout(checkOnly=false) {
  if (!state.user) return;
  const read=++loadRead;
  let data;
  try {
    if (checkOnly && state.loadout && !state.loadoutError) {
      const latest=await api('/api/loadout?summary=1','GET',undefined,AbortSignal.timeout(12000));
      if (read!==loadRead || replacingAccount || (latest.version?.id===state.loadout.version?.id && JSON.stringify(latest.tank)===JSON.stringify(state.loadout.tank) && latest.version?.version_name===state.loadout.version?.version_name && latest.version?.style===state.loadout.version?.style && latest.version?.file_name===state.loadout.version?.file_name)) return;
    }
    data=await api('/api/loadout','GET',undefined,AbortSignal.timeout(12000));
  } catch(error) {
    if (read===loadRead && !replacingAccount) {
      state.loadoutError=true;
      loadoutReadError=readFailure('出战策略读取',error);
      showChallenge();
    }
    throw error;
  }
  if (read!==loadRead || replacingAccount) return;
  state.loadoutError=false;
  loadoutReadError='';
  if (state.loadout && data.version && data.version.id!==state.loadout.version?.id) {
    loadoutChanged=true;
  }
  state.loadout=data;
  loadoutReady=true;
  showChallenge();
}
function showRankingMode(data) {
  const mode=data.rankingMode;
  if (!['trio','points','elo'].includes(mode)) return;
  state.rankingMode=mode;
  const points=mode!=='elo';
  const caption=(mode==='trio'?'三人积分排位':points?'积分排位':'Elo 排位')+' · 每场 '+data.rankedRounds+' 局';
  text('arenaMode',caption);
  text('boardMode',caption);
  $('modeRules').hidden=false;
  text('modeRulesText',mode==='trio'?'三人各自为战，同一张地图打满三局，轮换出生位。每局比赛分 3／1／0，并列均分。累计同分先比独胜，再比直接交手。整场按名次分配赛季积分 +4／0／−4，并列均分。':points?'先与 doubao2.1 进行五局定级。之后挑战积分更高、分差最小的玩家或系统人机。每局胜加 2 分、负扣 2 分、平局不计分。'+(Number.isInteger(data.initialPoints)?'人机积分最低为 '+data.initialPoints+' 分。':''):
    '每场三局，优先匹配真人。没有合格真人时，从四名系统人机中等概率选择本场对手。赛季榜分为胜场榜和胜率榜。');
}
let boardRead=0;
async function refreshBoard() {
  const tab=state.board,read=++boardRead;
  const params=new URLSearchParams();
  if (tab) params.set('by',tab);
  const data=await api('/api/leaderboard'+(params.size?'?'+params:''));
  if (read!==boardRead || tab!==state.board) return;
  const points=data.rankingMode!=='elo',standing=data.standing;
  showRankingMode(data);
  state.standing=standing;state.crownBoard=data.rows;crown.render();
  showHomeStanding();
  state.board=points?'points':tab==='rate'?'rate':'wins';
  $('eloTabs').hidden=points;
  text('rankingTitle',points?'当前赛季积分榜':'当前赛季榜单');
  text('boardLegend',points?'最多展示 100 条记录。玩家与系统人机按积分排名，同分并列。':'平局计入场次，满 10 场参与胜率排名。');
  let personal=state.user?'暂无排名':'登录后可查看个人排名。';
  if (standing) {
    const rank=standing.rank==null?(points?'尚未定级':'暂无排名'):'本榜第 '+standing.rank+' 名';
    const score=points?standing.points:standing.rating;
    personal=rank+(score==null?'':' · '+(points?'积分 ':'Elo ')+score);
  }
  text('myStanding',personal);
  text('homeStanding',personal);
  const rows=renderBoardRows(data.rows,points);
  $('board').replaceChildren(...rows);
  $('homeBoard').replaceChildren(...rows.slice(0,8).map(row=>row.cloneNode(true)));
  text('boardStatus',data.rows.length?'':'本榜暂时没有符合条件的战绩。');
  text('homeBoardStatus',data.rows.length?'':'本榜暂时没有符合条件的战绩。');
}
function renderBoardRows(rows,points) {
  const colors=['','tank-purple','tank-blue','tank-green','tank-gray'];
  return rows.map((item,index)=>{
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
    owner.textContent=item.type==='system'?'系统人机':points?'玩家 · '+item.nickname:item.nickname;
    details.append(name,owner);
    const results=document.createElement('div');
    results.className='wins';
    results.textContent=points?item.points+' 分':item.wins+' 胜';
    const rate=document.createElement('small');
    rate.className='score-name';
    rate.textContent=points?item.games+' 场 · '+item.wins+' 胜':item.games+' 场 · '+percent(item.wins,item.games);
    results.append(rate);
    row.append(rank,tankIcon(colors[index%colors.length]),details,results);
    return row;
  });
}
function showHomeStanding() {
  const standing=state.standing;
  const match=state.challenge;
  const awaitingResult=submittingChallenge || pendingRank || unfinished(match) ||
    (match?.status==='completed' && match.has_replay && !(liveId===match.id && liveFinished));
  $('arenaStanding').hidden=!state.user || state.rankingMode==='elo' || !standing || awaitingResult;
  if ($('arenaStanding').hidden) return;
  const info=standing.rank==null?(state.rankingMode==='trio'?'尚未定级，首场将对阵 doubao2.1 和 muse1.3。':'尚未定级，首场将对阵 doubao2.1。'):
    '赛季积分 '+standing.points+' · 第 '+standing.rank+' 名'+(standing.rank===1?'（榜首，可接受挑战）':'');
  text('arenaStanding',info);
}
function matchResult(item) {
  if (item.kind==='practice') return {score:practiceScore(item.rounds),result:'练习完成'};
  if (item.status!=='completed') return {score:'待定',result:item.status==='invalid'?'场次无效':
    item.status==='running'?'模拟、结算中':'等待模拟'};
  if (item.ranking_mode==='trio') {
    const participants=item.participants??[],mine=participants.find(p=>p.slot===item.slot);
    const score=viewerOrder(3,item.slot).map(slot=>displayScore(participants.find(p=>p.slot===slot)?.score)).join(' : ');
    if(mine?.place==null)return {score,result:'暂无名次'};
    const result=mine.place===1?(item.winner_slot===null?'平':'胜'):'负';
    return {score,result:result+' · 第 '+mine.place+' 名'};
  }
  const score=[0,0];
  for (const round of item.rounds ?? []) if (round.winner!==null) score[round.winner]++;
  const result=item.winner_slot===null?'平局':item.winner_slot===item.slot?'胜':'负';
  return {score:score[item.slot]+' : '+score[1-item.slot],result};
}
function practiceScore(rounds) {
  if(rounds[0]?.places?.length===3) {
    let sole=0,tied=0;
    for(const {places} of rounds) {
      if(places[0]===1) { if(places.filter(p=>p===1).length===1) sole++; else tied++; }
    }
    return sole+' 独得第一 / '+tied+' 并列第一 / '+(rounds[0].scoringVersion?'比赛分 ':'净分 ')+displayScore(trioResult(rounds).scores[0]);
  }
  let wins=0,losses=0;
  for (const {winner} of rounds) {
    if (winner===0) wins++;
    if (winner===1) losses++;
  }
  return wins+' 胜 / '+(rounds.length-wins-losses)+' 平 / '+losses+' 负';
}
let submittingChallenge=false,challengesKnown=false;
let challengeError='';
let challengeRequest=0;
let pendingRank=null;
let leftRankSubmission=false,rankSearch=null,waitingSince=0,replayFailure=null,progressError='',pendingTimer=0,readingPending=false;
let accountKnown=false,loadoutReady=false,replacingAccount=false,accountCheck=null;
let identityReadError='',loadoutReadError='',challengeReadError='',retryingArena=false;
let throttleUntil=0,throttleTimer=0;
function readFailure(label,error) {
  return label+'失败，请重新读取。'+(error.name==='TimeoutError'?'请求超时。':error.message || '');
}
// A throttle is temporary, so the arena owns the countdown instead of asking the
// player to retry a request that is bound to fail again immediately.
function throttled() {
  return throttleUntil>Date.now();
}
function throttleWait() {
  return Math.max(1,Math.ceil((throttleUntil-Date.now())/1000));
}
function beginThrottle(error) {
  const seconds=Math.min(600,Math.max(1,Number(error.retryAfter) || 60));
  throttleUntil=Date.now()+seconds*1000;
  clearInterval(throttleTimer);
  // Tick every second so the countdown visibly moves; stop as soon as it ends.
  throttleTimer=setInterval(()=>{
    if(!throttled()) clearThrottle();
    showChallenge();
  },1000);
}
function clearThrottle() {
  if(!throttleUntil) return;
  throttleUntil=0;
  clearInterval(throttleTimer);
  throttleTimer=0;
}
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
  if (!accountCheck) accountCheck=api('/api/me','GET',undefined,AbortSignal.timeout(12000)).then(({user})=>{
    if (user?.id!==state.user?.id) reloadAccount();
    return !replacingAccount;
  }).finally(()=>{accountCheck=null;});
  return accountCheck;
}
function checkReturningAccount() {
  if(state.user)void refreshVisiblePage(true);
  else verifyAccount().catch(()=>{ /* A later focus or poll retries the identity check. */ });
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
  if (!match || match.ranking_mode==='trio' || (!match.system_opponent && !['qualification','placement','system'].includes(match.kind))) return '';
  return rankedLabel(match)+' · '+match.opponent;
}
function showRankWaiting(match) {
  const layer=$('rankWaiting');
  const pending=match?.status==='queued' || match?.status==='running';
  const loading=match?.status==='completed' && match.has_replay && (!isLivePlayer() || replayFailure?.id===match.id);
  let mode='';
  if(route==='/') {
    if(submittingChallenge) mode='prepare';
    else if(pending && !isLivePlayer()) mode=match.status;
    else if(match?.status==='invalid') mode='invalid';
    else if(loading) mode=replayFailure?.id===match.id?'replay-error':'replay';
  }
  if(desktopLobby() || (leftRankSubmission && submittingChallenge))mode='';
  const failed=mode==='invalid' || mode==='replay-error';
  if(!mode || failed){
    rankSearch?.stop();rankSearch=null;$('waitSearch').replaceChildren();
  }else if(!rankSearch){
    rankSearch=matchSearch(waitingSince || Date.now(),()=>{
      if(submittingChallenge)leftRankSubmission=true;
      if(state.challenge?.id)writeStored('dismissed',state.challenge.id);
      views.delete('/');clearPlayer();navigate('/');showChallenge();
    });
    $('waitSearch').replaceChildren(rankSearch.element);
  }
  if(match?.id && !submittingChallenge)rankSearch?.lock();
  layer.hidden=!mode;
  if(!mode) return;
  layer.dataset.state=mode;
  const title={prepare:'正在准备对战',queued:'正在匹配对手',running:'正在准备战场',replay:'正在准备战场',
    invalid:'本场对战未能开始','replay-error':'本场对战画面加载失败'}[mode];
  if($('waitTitle').textContent!==title) text('waitTitle',title);
  let detail='';
  if(mode==='invalid') detail=match.failure_reason || '服务端未能完成本场模拟。';
  if(mode==='replay-error') detail=replayFailure.message;
  if(pending && mode!=='prepare')detail=progressError;
  $('waitDetail').hidden=!detail;
  if($('waitDetail').textContent!==detail) text('waitDetail',detail);
  $('waitHistory').hidden=!failed;
  $('waitRetryMatch').hidden=mode!=='invalid';
  $('waitRetryReplay').hidden=mode!=='replay-error';
}
const mobileArena=matchMedia('(max-width:959px)');
let mobileAccessRead,hasPairedAi,hasPersonalAi,copyingMobilePrompt=false;
let mobileControls=null,mobileControlsLoading=null,mobileControlsFallbackBound=false;
function showMobileAccess(){
  const access=hasPairedAi || hasPersonalAi?'ready':hasPairedAi===false && hasPersonalAi===false?'setup':'checking';
  document.body.dataset.mobileArenaAccess=access;
  if(access==='ready'){
    text('mobilePromptFeedback','');
    $('mobilePromptManualCopy').value='';
    $('mobilePromptManualCopy').hidden=true;
  }
  if(typeof positionRankAction==='function')positionRankAction();
  renderMobileControls();
}

async function refreshMobileAccess(){
  const user=state.user;
  if(!user || !mobileArena.matches || route!=='/' || mobileAccessRead)return;
  mobileAccessRead=api('/api/personal-keys','GET',undefined,AbortSignal.timeout(8000));
  try{
    const {keys,canIssue}=await mobileAccessRead;
    if(state.user?.id===user.id && !replacingAccount){
      hasPersonalAi=Boolean(canIssue && keys.length);
      showMobileAccess();
    }
  }catch{
    // Keep the last known state until the next status read.
  }finally{mobileAccessRead=null;}
}
mobileArena.addEventListener('change',()=>void refreshMobileAccess());
function showChallenge() {
  const match=dismissed(state.challenge)?null:state.challenge;
  const {tank,version}=state.loadout ?? {};
  const pending=Boolean(unfinished(match));
  const complete=match?.status==='completed';
  const finished=complete && (!match.has_replay || (liveId===match.id && liveFinished));
  const inMatch=pending || complete;
  // Mobile hides the scoreboard until a match actually exists, keeping the home screen calm.
  document.body.dataset.match=submittingChallenge || pending?'live':complete?'finished':match?.status==='invalid'?'invalid':'';
  let tankName=tank?.name ?? '尚未提交出战策略';
  if (inMatch) tankName=match.tank_name ?? '正在读取本场坦克';
  else if (!accountKnown || (state.user && !loadoutReady)) tankName='正在读取出战信息…';
  else if (!state.user) tankName='尚未登录';
  text('arenaTank',tankName);
  // The hero panel mirrors the desktop loadout line.
  text('heroTank',tankName);
  const digest=inMatch?match.strategy_digest:version?.digest;
  text('arenaVersion',digest?(inMatch?(match.version_name??'本场出战策略'):loadoutLabel(version)):inMatch?'':state.user?'在坦克管理中绑定策略后即可出战。':'登录后使用自己的坦克参加排位。');
  text('heroVersion',digest?((inMatch?match.version_name:loadoutLabel(version))??'本场出战策略'):state.user?(version?'':'还没有出战策略'):'登录后可参加排位');
  text('nextLoadout',tank && version?'再战使用 '+tank.name+' · '+loadoutLabel(version):'');
  text('arenaOpponent',inMatch && match.opponent?'本场对手　'+match.opponent:'');
  if (route==='/' && !state.clip) {
    const own=inMatch?match.tank_name:tank?.name;
    const seats=inMatch?match.participants:state.rankingMode==='trio'?[{name:own ?? '我方坦克'},{name:'等待对手 1'},{name:'等待对手 2'}]:null;
    scoreboard.clear(own,inMatch?match.opponent:null,seats);
  }

  const hasStrategy=Boolean(version) || inMatch;
  document.body.dataset.mobileLoadout=hasStrategy?'ready':'setup';
  $('mobileArenaTankSetup').hidden=hasStrategy || !loadoutReady;
  text('mobileReplaySummary',inMatch ? (match.tank_name ?? '本场对战') : '暂无对战记录');
  const wait=throttled()?throttleWait():0;
  $('queue').toggleAttribute('data-battle-start',!pendingRank);
  $('mobileRankControlHost').toggleAttribute('data-rank-retry',Boolean(pendingRank));
  $('queue').hidden=!hasStrategy || (!submittingChallenge && !pendingRank && finished && !wait);
  const waitLabel=wait?'请等 '+wait+' 秒':'';
  const retryLabel=challengeError?'重试排位':'';
  text('queueLabel',submittingChallenge?'正在准备对战':pending?'对战已受理':
    waitLabel || (pendingRank?'确认上次排位':retryLabel || '开始排位'));
  $('queue').disabled=!accountKnown || retryingArena || submittingChallenge || pending || Boolean(wait) ||
    !loadoutReady || !challengesKnown || !version;
  $('samplePractice').hidden=!hasStrategy;
  $('prepareStrategy').hidden=hasStrategy || !loadoutReady;
  $('rankResult').hidden=!finished || submittingChallenge || Boolean(pendingRank);
  text('rankAgain',waitLabel || retryLabel || '再战一场');
  $('rankAgain').disabled=submittingChallenge || Boolean(wait) || !version;
  $('mobileRankNext').disabled=$('rankAgain').disabled;
  $('rankReplay').hidden=!match?.has_replay;
  const label=systemMatchLabel(match) || (match?rankedLabel(match):'排位挑战');
  let message=loadoutChanged?'下一场的出战策略已更新。':'';
  if (submittingChallenge) message='正在准备对战。';
  else if (wait) message='请求过于频繁，倒计时结束后可重试。';
  else if (state.user && !challengesKnown) message='正在读取排位状态…';
  else if (match?.status==='queued') message=label+'，已创建，等待服务端模拟。';
  else if (match?.status==='running') message=label+'，正在模拟，结束后自动结算。';
  else if (match?.status==='invalid') message=label+'，未能结算，可重新发起。';
  else if (complete) {
    const opponent=systemMatchLabel(match)?'':' · '+match.opponent;
    const count=match.round_count ?? match.rounds?.length;
    message=label+opponent+(finished?'，已结算。':isLivePlayer()?'，对战中'+(count?' · 共 '+count+' 局':'')+'。':'，对战画面已就绪。');
  }
  if(finished && !submittingChallenge) {
    const {score,result}=matchResult(match);
    text('rankMatchup',rankedLabel(match)+' · '+match.tank_name+' 对 '+match.opponent);
    text('rankScore',result+'（'+score+'）');
    text('rankChange',rankingChange(match));
    if ($('rankRounds').dataset.match!==match.id) {
      const players=match.participants?.map(p=>p.name) ?? (match.slot===1?[match.opponent,match.tank_name]:[match.tank_name,match.opponent]);
      $('rankRounds').replaceChildren(...roundLines(match.rounds ?? [],players));
      $('rankRounds').dataset.match=match.id;
    }
  } else if($('rankScore').textContent) {
    text('rankMatchup','');text('rankScore','');text('rankChange','');$('rankRounds').replaceChildren();delete $('rankRounds').dataset.match;
  }
  const readError=identityReadError || loadoutReadError || challengeReadError;
  const feedback=wait?message:readError || challengeError || message;
  if(isLivePlayer()){
    $('battleAgain').disabled=$('rankAgain').disabled || !loadoutReady || !challengesKnown || pending;
    text('battleAgainStatus',waitLabel || readError || challengeError || (!version?'请先绑定出战策略。':''));
  }
  if ($('queueStatus').textContent!==feedback) text('queueStatus',feedback);
  // A failed launch must be visibly distinct from an idle arena, so mark the
  // status line whenever the last attempt was rejected or throttled.
  $('queueStatus').classList.toggle('bad',Boolean((readError || challengeError) && !wait));
  $('queueStatus').classList.toggle('warn',Boolean(wait));
  $('retryArena').hidden=!readError && !retryingArena;
  $('retryArena').disabled=retryingArena;
  $('retryLogin').hidden=accountKnown || (!identityReadError && !retryingArena);
  $('retryLogin').disabled=retryingArena;
  text('retryArena',retryingArena?'正在重新读取…':'重新读取出战状态');
  crown.render();
  positionRankAction();
  renderMobileControls();
  showRankWaiting(match);
  showHomeStanding();
  schedulePendingRead();
}
function schedulePendingRead(delay=1000) {
  const pending=state.challenge?.status==='queued' || state.challenge?.status==='running';
  if(!pending || route!=='/' || document.hidden || submittingChallenge || replacingAccount) {
    clearTimeout(pendingTimer);pendingTimer=0;return;
  }
  if(pendingTimer || readingPending) return;
  pendingTimer=setTimeout(async()=>{
    pendingTimer=0;
    readingPending=true;
    try { await refreshChallenge(); }
    catch { progressError='暂时无法读取对战状态，正在重新连接。'; }
    finally {readingPending=false;showChallenge();}
  },delay);
}
function rememberChallenge(match) {
  if (state.challenge?.id!==match?.id) {
    challengeError='';
    views.delete('/');
    if (route==='/') clearPlayer();
    liveId=null;
    liveFinished=false;
    replayFailure=null;
    progressError='';
    if(!submittingChallenge)waitingSince=0;
  }
  if(match?.status==='invalid' && isLivePlayer()){clearPlayer();views.delete('/');liveId=null;}
  state.challenge=match;
  if(unfinished(match) && !waitingSince) waitingSince=Date.parse(match.queued_at) || Date.now();
  try {
    const key='arena-challenge:'+state.user.id;
    if (match) sessionStorage.setItem(key,match.id);
    else sessionStorage.removeItem(key);
  } catch { /* The open page still tracks the challenge without storage. */ }
  if(pendingRank && match && match.id!==pendingRank.previous) {
    if(leftRankSubmission)writeStored('dismissed',match.id);
    pendingRank=null;
    writeStored('pending-rank',null);
  }
}
async function refreshChallenge() {
  if (!state.user || submittingChallenge) return;
  const request=++challengeRequest;
  try {
  if (unfinished(state.challenge)) {
    try {
      const result=await api('/api/challenges/'+encodeURIComponent(state.challenge.id),'GET',undefined,AbortSignal.timeout(12000));
      if (request===challengeRequest) rememberChallenge(result.match);
    } catch(error) {
      if (request!==challengeRequest) return;
      if (error.status!==404) throw error;
      rememberChallenge(null);
    }
  } else {
    const {match}=await api('/api/challenges','GET',undefined,AbortSignal.timeout(12000));
    if(request!==challengeRequest) return;
    if(match) rememberChallenge(match);
  }
  if(request!==challengeRequest) return;
  progressError='';
  challengeReadError='';
  challengesKnown=true;
  showChallenge();
  await openLiveMatch();
  } catch(error) {
    if(request===challengeRequest) {
      // A burst limit on a read is transient; the poll retries it. Only launch
      // attempts own the countdown, so a background read never locks the arena.
      challengeReadError=readFailure('排位状态读取',error);
      showChallenge();
    }
    throw error;
  }
}
async function playMatch(item) {
  if(item.kind==='frontline')return navigate('/frontline?'+new URLSearchParams({match:item.id,view:'history',round:String(item.selectedRound??1)}));
  if(item.kind==='polar')return navigate('/polar?match='+encodeURIComponent(item.id)+'&view=history');
  text('battleStatus','');
  const host=$('historyPlayer'),loading=$('historyReplayLoading');
  host.hidden=false;loading.hidden=false;
  loading.textContent='正在载入回放…';loading.setAttribute('aria-busy','true');
  $('backToRecords').focus({preventScroll:true});
  let replay;
  try{replay=await requestClip('/api/matches/'+item.id+'/replay');}
  catch(error){
    loading.removeAttribute('aria-busy');loading.textContent=error.message+' ';
    const retry=document.createElement('button');retry.type='button';retry.textContent='重新载入';
    retry.onclick=()=>playMatch(item);loading.append(retry);return;
  }
  const type=item.kind==='practice'?'practice':'ranked';
  if (!replay || selectedRecord!==item.id || route!=='/history' || state.historyType!==type) return;
  loading.hidden=true;loading.removeAttribute('aria-busy');
  if (item.kind==='practice') loadClip(replay,'练习对战','不计排位。',null,{tank:item.tank_id,version:item.strategy_id},{},item);
  else loadClip(replay,'排位对战',systemMatchLabel(item),null,null,{},item);
  $('historyPlayer').closest('.room-content').scrollTop=0;
  $('backToRecords').focus({preventScroll:true});
}
let historyRead=0,historyPage=0,historyCursors=[null],historyKey='',historyBusy=false,historyHasMore=false;
let records=[],selectedRecord=null;
function selectRecord(id,open=false){
  const item=records.find(row=>row.id===id);
  if(selectedRecord!==id)closeHistoryReplay();
  selectedRecord=item?.id??null;
  for(const button of $('history').children)button.setAttribute('aria-pressed',String(button.dataset.matchId===selectedRecord));
  $('historyDetail').hidden=!item;
  if(open || !item)$('historyMember').classList.toggle('reading-record',Boolean(item && open));
  const play=row=>playMatch(row).catch(error=>text('historyStatus',error.message));
  const review=item?.kind==='frontline' && item.rounds?.length?frontlineReview(item,api):null;
  $('recordReport').replaceChildren(...(item?[recordReport(item,{when,result:matchResult(item),change:rankingChange(item),play,review})]:[]));
  if(open && phoneScreen.matches)$('backToList').focus();
}
function returnToRecord(id,type='polar'){
  navigate('/history',{record:id});
  if(state.historyType===type && records.some(r=>r.id===id)){selectRecord(id,true);return;}
  // A freshly opened replay may belong to an older page. Start the archive at that match.
  changeHistoryFilter(type,{at:id}).then(()=>{if(route==='/history' && records.some(r=>r.id===id))selectRecord(id,true);})
    .catch(error=>text('historyStatus',error.message));
}
function pageControls(){
  $('historyPrev').disabled=historyBusy||historyPage===0;
  $('historyNext').disabled=historyBusy||!historyHasMore;
  text('historyPageNumber','第 '+(historyPage+1)+' 页');
}
function closeHistoryReplay(){
  views.delete('/history');
  if(route!=='/history')return;
  clipRequest?.abort();clipRequest=null;
  if(document.fullscreenElement===$('practice'))void document.exitFullscreen().catch(()=>{});
  if(clipMatch)clearPlayer();
  $('historyPlayer').hidden=true;$('historyReplayLoading').hidden=true;
}
async function refreshHistory(page=historyPage){
  if(!state.user || (historyBusy && page===historyPage))return false;
  const type=state.historyType,read=++historyRead,cursor=historyCursors[page];
  const query=new URLSearchParams({type,limit:'10'});
  if(type==='polar')query.set('role',$('polarHistoryRole').value);
  if(cursor?.at)query.set('startingAt',cursor.at);
  else if(cursor){
    query.set('before',cursor.id);
    query.set('beforeTime',cursor.cursor_time);
  }
  historyBusy=true;
  if(page!==historyPage)pageControls();
  try{
    const {matches,hasMore}=await api('/api/history?'+query);
    if(read!==historyRead || replacingAccount)return false;
    const key=JSON.stringify([type,page,matches,hasMore]);
    if(key===historyKey)return false;
    const samePage=page===historyPage;
    const selected=samePage && matches.some(row=>row.id===selectedRecord)?selectedRecord:matches[0]?.id;
    if(!samePage || selected!==selectedRecord)$('historyMember').classList.remove('reading-record');
    records=matches;
    $('history').replaceChildren(...matches.map(item=>recordButton(item,selectRecord)));
    selectRecord(selected);
    if(!samePage)$('history').scrollTop=0;
    if(samePage && historyKey)void stats.refresh(true);
    historyPage=page;historyKey=key;historyHasMore=Boolean(hasMore);
    historyCursors.length=page+1;
    if(historyHasMore)historyCursors.push(matches.at(-1));
    if(!matches.length && page===0){
      const empty=$('historyEmpty').content.cloneNode(true);
      empty.querySelector('.archive-empty-label').textContent=emptyHistory(type);
      $('historyStatus').replaceChildren(empty);
    }else text('historyStatus',matches.length?'':emptyHistory(type));
    return true;
  }finally{
    if(read===historyRead){historyBusy=false;pageControls();}
  }
}
function emptyHistory(type){
  if(type==='polar' && $('polarHistoryRole').value==='passive')return '暂无离线参赛战绩';
  if(type==='polar' && $('polarHistoryRole').value==='active')return '暂无主动参赛战绩';
  return {frontline:'暂无极地战线战绩',polar:'暂无大乱斗战绩',ranked:'还没有排位记录。',practice:'还没有练习记录。'}[type];
}
function historyTab(statistics){
  $('polarHistoryRole').hidden=statistics || state.historyType!=='polar';
  selectRoomTab($(statistics?'historyStatsTab':'historyListTab'));
  text('historyAreaTitle',statistics?'战绩统计':({frontline:'极地战线战绩',polar:'大乱斗战绩',practice:'练习战绩',ranked:'排位战绩'})[state.historyType]);
  if(statistics){closeHistoryReplay();void stats.refresh();}
}
function renderNickname(user){
  text('accountIdentity',user?.nickname??'');
  buttonLabel('sessionLink',user?user.nickname:'登录');
  text('appAvatarText',[...(user?.nickname||'?').trim()][0]?.toUpperCase()??'?');
  $('appAvatar').title=user?.nickname??'';
}
async function initAccount() {
  const {user,dev,onboarding}=await api('/api/me','GET',undefined,AbortSignal.timeout(12000));
  identityReadError='';
  state.user=user;
  polar.renderOffline(user?.id);
  state.dev=dev;
  state.onboarding=Boolean(onboarding);
  $('setupInvite').hidden=!state.onboarding;
  accountKnown=true;
  announceAccount(user);
  $('devLogin').hidden=Boolean(user) || !dev;
  $('historyGuest').hidden=Boolean(user);
  $('historyMember').hidden=!user;
  // Signed-out visitors get a dedicated login screen; the app itself stays hidden.
  document.body.classList.toggle('signed-in',Boolean(user));
  document.body.classList.toggle('signed-out',!user);
  if(!user)void accountSettings.enhanceMobileLogin();
  else {void mountMobileControls();void refreshMobileAccess();void aiWorkflow.refreshConnections();}
  renderNickname(user);
  $('appAvatar').hidden=!user;
  $('logout').hidden=!user;
  if (user) {
    const image=$('appAvatarImage');
    image.hidden=true;
    image.onload=()=>{image.hidden=false;};
    image.onerror=()=>{image.hidden=true;};
    if(user.avatar_url)image.src=user.avatar_url;else image.removeAttribute('src');
  }
  if(user)text('accountFeedback','');
  if (user) {
    if(isPolarRoute(route))void polar.open();
    if(route==='/frontline')void frontline.open();
    if(route==='/')void polar.offline();
    if(route==='/setup')openSetup();
    if(route==='/account')await accountSettings.open();
    if(['/workbench','/tanks'].includes(route))refreshLibrary();
    if(route==='/history')void stats.refresh();
    pendingRank=readStored('pending-rank');
    if(pendingRank) challengeError='上次排位请求尚未确认。请重试以读取原场。';
    try {
      const id=sessionStorage.getItem('arena-challenge:'+user.id);
      if (id) state.challenge={id};
    } catch { /* Storage can be unavailable in private browsing. */ }
    await Promise.all([loadLoadout(),route==='/history' && refreshHistory(),refreshChallenge(),
      (route==='/' || route==='/leaderboard') && refreshBoard()]);
  }
  showChallenge();
  if (route==='/workbench') aiWorkflow.refresh();
}
const scoreboard=initScoreboard();
const canvas=$('battle');
const ctx=canvas.getContext('2d');
let canvasWidth=0,paintedFrame,paintedEffect,activeMotion,activeRound;
new ResizeObserver(([{contentRect}])=>{
  canvasWidth=contentRect.width;
  paintedFrame=null;
}).observe(canvas);
let speedIndex=0;
let animation=0;
let replayTime=null,replayMs=0,archiveRoundEnded=false;
function currentReplayEffect() {return state.clip && replayTime ? replayTime.effectAt(replayMs) : null;}
let sampleClip,previewStarted=false;
let battleState='';
let practiceSource=null;
let practicePending=false;
let activeBatch=null;
let batchRequest=null,practiceStream=null,simulationVisit=0;
const director=liveBattle({audio:replayAudio,next:playBatchRound,finished:()=>{if(isLivePlayer())finishLiveMatch();},
  leave:()=>{
    if(isLivePlayer()){writeStored('dismissed',liveId);views.delete('/');}
    clearPlayer();navigate('/');showChallenge();
  }});
function dismissed(match){return Boolean(match?.id && readStored('dismissed')===match.id);}
const pages=new Map([
  ['/',{id:'arenaPage',host:'arenaPlayer'}],
  ['/frontline',{id:'frontlinePage',title:'极地战线'}],['/polar',{id:'polarPage',title:'极地大乱斗'}],['/talents',{id:'polarPage',title:'天赋页'}],['/shop',{id:'polarPage',title:'冰原商城'}],['/setup',{id:'setupPage'}],['/simulation',{id:'simulationPage',host:'simulationPlayer'}],['/modes',{id:'modesPage'}],['/tanks',{id:'tankPage'}],
  ['/account',{id:'accountPage'}],['/workbench',{id:'workbenchPage'}],
  ['/leaderboard',{id:'leaderboardPage'}],
  ['/history',{id:'historyPanel',host:'historyPlayer'}]
]);
const views=new Map();
let route,clipLabel='',clipStatus='',clipMatch=null;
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
  return {round:state.round,frame:state.frame,replayMs,playing:Boolean(animation)};
}
function savePosition() {
  if (!replacingAccount && isLivePlayer()) writeStored('progress',{...position(),id:liveId,finished:liveFinished});
}
function finishLiveMatch() {
  liveFinished=true;
  savePosition();
  showChallenge();
  refreshBoard().catch(error=>text('boardStatus',error.message));
}
function clearPlayer() {
  if($('practice').dataset.historyLayout){
    $('historyPlayer').prepend($('backToRecords'));
    $('practice').append($('videoEntry'));
    $('stage').prepend($('battleTools'));
    $('nextPractice').after($('nextBatchRound'),$('repeatBatch'));
    delete $('practice').dataset.historyLayout;$('practice').removeAttribute('data-ranked-archive');
    $('openBattleSettings').removeAttribute('aria-expanded');
    $('openBattleSettings').removeAttribute('aria-controls');
    setReplayExpanded(false);
  }
  director.reset();
  document.body.removeAttribute('data-playing-round');
  stop();
  replayAudio.setRound(null);
  $('replaySound').hidden=true;
  state.clip=null;
  replayTime=null;
  activeRound=activeMotion=paintedFrame=paintedEffect=null;
  replayMs=0;
  state.frame=0;
  state.round=0;
  practiceSource=null;
  activeBatch=null;
  battleState='';
  for (const id of ['replayControls','replayLabel','batchResults','currentBattle','nextPractice','nextBatchRound','repeatBatch']) $(id).hidden=true;
  text('battleStatus','');
  scoreboard.clear();
  clipMatch=null;
  videoDownload.select(null);
  text('clock','0:00.0');
  text('roundLabel','');
  text('modeBadge','待开始');
  $('modeBadge').removeAttribute('data-mode');
  $('play').disabled=true;
  draw();
}
function desktopLobby(){return location.pathname==='/' && matchMedia('(min-width:960px)').matches;}
async function openLiveMatch() {
  const match=state.challenge;
  const partial=match?.status==='running';
  if(desktopLobby() || route!=='/' || dismissed(match) || (!partial && !(match?.status==='completed' && match.has_replay)) ||
    (isLivePlayer() && (partial || !state.clip.provisional)) || loadingLive===match.id || replayFailure?.id===match.id)return;
  const user=state.user;
  loadingLive=match.id;
  try {
    const clip=await api(partial?'/api/challenges/'+match.id+'/opening':'/api/matches/'+match.id+'/replay','GET',undefined,AbortSignal.timeout(45000));
    if (state.user!==user || state.challenge?.id!==match.id || desktopLobby() || route!=='/') return;
    if(!clip || state.challenge?.status==='invalid' || dismissed(state.challenge))return;
    if(!Array.isArray(clip.rounds) || !clip.rounds.length || clip.rounds.some(r=>!r.frames?.length))
      throw new Error('对局数据尚不可用。');
    if(isLivePlayer() && state.clip.provisional && !partial){
      state.clip.rounds=clip.rounds;
      $('round').replaceChildren(...clip.rounds.map((_,i)=>option(i,'第 '+(i+1)+' 局')));$('round').value=state.round;
      state.clip.provisional=false;clipMatch=match;
      director.update(true,rankedReward(match));showChallenge();return;
    }
    const saved=readStored('progress');
    if(rankSearch && saved?.id!==match.id){
      if(!await rankSearch.ready(clip.players,match.slot??0,clip.rounds[0],clip.colors))return;
      if(state.user!==user || state.challenge?.id!==match.id || desktopLobby() || route!=='/' || dismissed(match))return;
    }
    clip.provisional=partial;clip.total=match.round_count??clip.rounds.length;
    const resume=saved?.id===match.id?saved:{};
    liveId=match.id;
    liveFinished=Boolean(resume.finished);
    loadClip(clip,'排位对战',systemMatchLabel(match),null,null,resume,match);
    showChallenge();
  } catch(error) {
    if (state.user===user && state.challenge?.id===match.id && route==='/') {
      if(partial)return;
      replayFailure={id:match.id,message:error.message};
      showChallenge();
    }
  } finally {
    if (loadingLive===match.id) loadingLive=null;
  }
}
function mountRoute(path,queryChanged=false,freshHistory=false) {
  const address=path;
  document.body.toggleAttribute('data-home-page',address==='/');
  document.body.toggleAttribute('data-frontline-link',address==='/frontline' || (['/workbench','/tanks'].includes(address) && new URLSearchParams(location.search).get('mode')==='frontline'));
  if(path==='/battle')path='/';
  if(path===route){
    crown.route(address);
    if(queryChanged && ['/tanks','/workbench'].includes(path))refreshLibrary();
    if(queryChanged && path==='/frontline')void frontline.open();
    if(queryChanged && path==='/polar')void polar.open();
    if(path==='/'){
      if(desktopLobby()){savePosition();clearPlayer();}
      else {showChallenge();void openLiveMatch();}
    }
    return;
  }
  const page=pages.get(path);
  if (!page || path===route) return;
  if (route) {
    if(isPolarRoute(route))polar.close();
    if(route==='/frontline')frontline.close();
    collectionUi.leave();
    if(route==='/simulation'){
      simulationVisit++;
      practiceStream?.abort();practiceStream=null;state.batchPending=false;practicePending=false;batchRequest=null;
      for(const id of ['runSimulation','samplePractice','repeatSample','nextPractice'])$(id).disabled=false;
    }
    const visitingDownloadShop=path==='/shop' && new URLSearchParams(location.search).get('item')==='download-credit';
    if(route==='/history'){
      $('historyReplayLoading').hidden=true;
      views.delete('/history');$('historyMember').classList.remove('reading-record');
    }
    if(route==='/shop' && path!=='/history')views.delete('/history');
    if (state.clip && route!=='/simulation' && (route!=='/history' || visitingDownloadShop)) views.set(route,{owner:state.user?.id,clip:state.clip,label:clipLabel,status:clipStatus,source:practiceSource,batch:activeBatch,position:position(),match:clipMatch});
    savePosition();
    for (const modal of document.querySelectorAll('.collection-dialog[open]')) modal.close();
    if (route==='/workbench' || route==='/setup') aiWorkflow.reset();
    if(route==='/setup')$('aiHome').append($('aiWorkflow'));
    if (clipRequest) {
      const old=clipRequest;
      clipRequest=null;
      old.abort();
    }
  }
  clearPlayer();
  route=path;
  crown.route(address);
  document.body.dataset.route=path;
  positionRankAction();
  renderMobileControls();
  if(isMobileTankPickerOpen())closeMobileTankPicker(false);
  placeReplayLabels();
  if(path!=='/') { showRankWaiting(null);schedulePendingRead(); }
  for (const entry of pages.values()) $(entry.id).hidden=entry.id!==page.id;
  if(path==='/'){
    void refreshMobileAccess();
    void aiWorkflow.refreshConnections();
    if(state.user){
      void refreshBoard().catch(e=>text('boardStatus',e.message));
      if(!pendingTimer && !readingPending)void refreshChallenge().catch(e=>text('queueStatus',e.message));
    }
  }
  for (const link of document.querySelectorAll('#siteNav a, #mobileArenaNav a')) {
    if (link.pathname===path) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  if(page.title)$(page.id).querySelector('h1').textContent=page.title;
  document.title=$(page.id).querySelector('h1').textContent+' · 坦克策略竞技场';
  setDrawer(false);
  if (page.host) {
    const host=$(page.host);
    host.append($('practice'));
    const saved=views.get(path),previous=saved?.owner===state.user?.id?saved:null;
    if(path==='/history')views.delete(path);
    host.hidden=path!=='/' && !previous;
    if (previous && !(path==='/' && (desktopLobby() || dismissed(state.challenge) || previous.match?.id!==state.challenge?.id))) loadClip(previous.clip,previous.label,previous.status,previous.source,previous.batch,previous.position,previous.match);
  }
  if(isPolarRoute(path))void polar.open();
  if(path==='/frontline')void frontline.open();
  if(path==='/' && state.user)void polar.offline();
  if(path==='/setup')openSetup();
  if(path==='/account' && state.user)void accountSettings.open().catch(e=>text('sessionFeedback',e.message));
  if(['/workbench','/tanks'].includes(path))refreshLibrary();
  if (path==='/workbench') selectTab($('filesTab'));
  if (state.user && (path==='/' || path==='/workbench')) loadLoadout(true).catch(error=>text('queueStatus',error.message));
  if (path==='/leaderboard') refreshBoard().catch(error=>text('boardStatus',error.message));
  if (path==='/') {
    if (!previewStarted) previewArena();
    showChallenge();
    void openLiveMatch();
  }
  if (path==='/history' && state.user) {
    if(freshHistory && !clipMatch && state.historyType!=='ranked')resetHistoryFilter('ranked');
    historyTab(false);
    void stats.refresh(true);
    refreshHistory().catch(error=>text('historyStatus',error.message));
  }
  window.scrollTo(0,0);
}
let historyIndex=history.state?.arenaIndex??0;
history.replaceState({...history.state,arenaIndex:historyIndex},'');
function guardedNavigation(path,apply,queryChanged=false){
  if(path===route && !queryChanged)return apply();
  const allowed=isPolarRoute(route)?polar.allowLeave():collectionUi.allowLeave();
  if(allowed===true)return apply();
  if(allowed!==false)return allowed.then(ok=>ok && apply());
  return false;
}
function navigate(path,entry={}){
  const target=new URL(path,location.origin),queryChanged=target.search!==location.search;
  return guardedNavigation(target.pathname,()=>{
    if(path!==location.pathname+location.search)history.pushState({...entry,arenaIndex:++historyIndex},'',path);
    mountRoute(target.pathname,queryChanged,target.pathname==='/history' && !entry.record);return true;
  },queryChanged);
}
document.addEventListener('click',event=>{
  const link=event.target.closest('a[data-route]');
  if (!link || event.button!==0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(link.pathname+link.search);
});
window.addEventListener('popstate',async()=>{
  const path=location.pathname,index=history.state?.arenaIndex;
  const checkMode=path===route && ['/frontline','/tanks','/workbench'].includes(path);
  const moved=await guardedNavigation(path,()=>{historyIndex=index??historyIndex;mountRoute(path,checkMode);return true;},checkMode);
  if(!moved && location.pathname===path){
    if(Number.isInteger(index) && index!==historyIndex)history.go(historyIndex-index);
    else history.pushState({arenaIndex:historyIndex},'',route);
  }
});
window.addEventListener('pagehide',savePosition);
const phoneScreen=matchMedia('(max-width:959px)');
function placeReplayLabels(){
  const outside=route==='/history' || (phoneScreen.matches && route==='/');
  const host=document.querySelector(outside?'#practice .scoreboard':'#practice .canvas-wrap');
  host.append($('replayLabel'),$('battleStatus'));
}
function arrangeHistoryPlayer(){
  if(route!=='/history' || !clipMatch)return;
  const mobile=phoneScreen.matches && clipMatch.kind!=='practice';
  const layout=mobile?'ranked-phone':'battle';
  const player=$('practice'),tools=$('battleTools'),bar=$('replayControlsBar');
  if(player.dataset.historyLayout!==layout)setReplayExpanded(false);
  $('battleLedger').hidden=mobile || clipMatch.kind==='practice';
  player.toggleAttribute('data-ranked-archive',clipMatch.kind!=='practice');
  player.dataset.historyLayout=layout;player.dataset.singleRound=String(state.clip.rounds.length===1);
  $('stage').before(tools);tools.hidden=mobile;
  (mobile?$('historyPlayer'):tools).prepend($('backToRecords'));
  (mobile?bar:tools).append($('videoEntry'));
  if(clipMatch.kind==='practice')$('batchResults').append($('nextBatchRound'),$('repeatBatch'));
  $('openBattleSettings').setAttribute('aria-controls','replayControlsBar');
  $('openBattleSettings').setAttribute('aria-expanded',bar.dataset.expanded??'false');
}
phoneScreen.addEventListener('change',()=>{placeReplayLabels();arrangeHistoryPlayer();});
function phoneRank(){return route==='/' && phoneScreen.matches;}
function draw(tick,subFrame=false) {
  const clip=state.clip ?? sampleClip;
  const round=clip?.rounds[state.round];
  if(activeRound!==round){
    activeRound=round;activeMotion=round && createReplayMotion(round);
    paintedFrame=null;
  }
  const at=tick??replayTime?.tickAt(replayMs);
  const frame=state.clip && at!=null?activeMotion?.sample(state.frame,at):round?.frames[state.frame];
  const effect=currentReplayEffect();
  const clientWidth=director.active?(canvasWidth || canvas.clientWidth):0;
  if(director.active){
    if(frame) director.clock(frame.tick,round.objective?.activationTick);
    const width=Math.max(836,Math.round(clientWidth*Math.min(window.devicePixelRatio||1,2)));
    const height=Math.round(width*(phoneRank() && round?round.height/round.width:532/836));
    if(canvas.width!==width || canvas.height!==height){canvas.width=width;canvas.height=height;paintedFrame=null;}
  }else if(round && route==='/history'){
    if(canvas.width!==round.width || canvas.height!==round.height){canvas.width=round.width;canvas.height=round.height;}
    if(frame)director.clock(frame.tick,round.objective?.activationTick);
    const ended=replayTime && replayMs>=replayTime.durationMs;
    if(clipMatch && clipMatch.kind!=='practice' && archiveRoundEnded!==ended){
      archiveRoundEnded=ended;director.historyRound(state.clip,state.round,ended);
    }
  }else if(canvas.width!==836 || canvas.height!==532){canvas.width=836;canvas.height=532;}
  const changed=paintedEffect?.event!==effect?.event || paintedEffect?.impact!==effect?.impact;
  if(!subFrame || changed || frame!==paintedFrame){
    paintBattle(ctx,canvas.width,canvas.height,round,frame,state.clip?.players,effect,state.clip?.colors,
      director.active?Math.max(1,Math.min(1.85,640/(clientWidth || 836))):1,phoneRank());
    paintedFrame=frame;paintedEffect=effect;
  }
  if (!frame || (subFrame && !changed) || (director.active && !phoneRank())) return;
  $('seek').value=state.frame;
  text('clock',clockTime(frame.tick));
  if (!state.clip) return;
  const first=clipMatch?.slot ?? 0,order=viewerOrder(clip.players.length,first);
  const caption=clipLabel+'  '+order.map(slot=>clip.players[slot]).join(' 对 ')+(effect?' · '+replayEffectLabel(effect,clip.players):'');
  if($('replayLabel').textContent!==caption) text('replayLabel',caption);
  const finished=state.frame===round.frames.length-1 && replayMs>=replayTime.durationMs;
  scoreboard.frame(clip,state.round,state.frame,first,finished,frame);
  $('nextPractice').hidden=practiceSource===null || !finished;
  $('nextBatchRound').hidden=!activeBatch || !finished || state.round===clip.rounds.length-1;
  $('repeatBatch').hidden=!activeBatch || !finished || state.round!==clip.rounds.length-1;
  const status=frame.tanks.map(tank=>tank[0]+':'+tank[4]).join('|');
  if (status===battleState) return;
  battleState=status;
  $('battleNames').replaceChildren(...[...frame.tanks].sort((a,b)=>order.indexOf(a[0])-order.indexOf(b[0])).map(([id,,,,alive])=>{
    const row=document.createElement('li');
    row.className='score-row';
    const name=document.createElement('strong');
    name.className='score-name';
    name.textContent=clip.players[id];
    const label=document.createElement('small');
    label.textContent=alive?'存活':'出局';
    const icon=tankIcon(['','tank-purple','tank-green'][id]);
    if (clip.colors?.[id]?.tank) icon.style.color=clip.colors[id].tank;
    row.append(icon,name,label);
    return row;
  }));
}
function stop(cutSound=true) {
  cancelAnimationFrame(animation);
  if (cutSound) replayAudio.silence();
  animation=0;
  if(phoneRank() && state.clip)text('modeBadge','已暂停');
  buttonLabel('play','播放','play');
}
function start() {
  if(state.clip)document.body.setAttribute('data-playing-round','');
  if (!state.clip || animation) return;
  const round=state.clip.rounds[state.round];
  if ((!director.active || phoneRank()) && replayMs>=replayTime.durationMs) {
    if(director.active){director.round(state.round);director.timing(replayTime,0);liveFinished=false;showChallenge();}
    state.frame=0;
    replayMs=0;
    for (const id of ['nextPractice','nextBatchRound','repeatBatch']) $(id).hidden=true;
  }
  const speed=speeds[speedIndex];
  replayAudio.seek(replayTime.tickAt(replayMs));
  let last=performance.now();
  const render=now=>{
    const elapsed=Math.max(0,now-last);last=now;
    const replaySpeed=$('practice').dataset.historyLayout==='battle'?director.speed:speed;
    const next=Math.min(replayTime.durationMs,replayMs+(director.active?(phoneRank()?speed:director.speed)*Math.min(200,elapsed):replaySpeed*elapsed));
    const previous=replayMs,index=state.frame;
    replayMs=director.active?director.frame(now,replayMs,next):next;
    const tick=replayTime.tickAt(replayMs);
    while(state.frame+1<round.frames.length && round.frames[state.frame+1].tick<=tick+.00001) state.frame++;
    if(previous!==replayMs || !paintedFrame)draw(tick,index===state.frame && replayMs<replayTime.durationMs);
    replayAudio.advance(tick);
    if(replayMs<replayTime.durationMs || (director.active && director.holding)) animation=requestAnimationFrame(render);
    else {
      stop(false);
      if(director.active){if(phoneRank())text('modeBadge','本局结束');director.endRound();}
    }
  };
  if(phoneRank())text('modeBadge','播放中');
  buttonLabel('play','暂停','pause');
  animation=requestAnimationFrame(render);
}
function pickRound(index) {
  stop();
  state.round=index;
  archiveRoundEnded=false;
  if(route==='/history' && clipMatch?.kind!=='practice')director.historyRound(state.clip,index,false);
  videoDownload.select(route==='/history' && clipMatch ? {
    user:state.user.id,matchId:clipMatch.id,round:index+1,clip:state.clip,viewer:clipMatch.slot??0
  } : null);
  state.frame=0;
  battleState='';
  text('roundLabel','第 '+(index+1)+' / '+(state.clip.total??state.clip.rounds.length)+' 局');
  const round=state.clip.rounds[index];
  $('stage').style.setProperty('--map-aspect',String(round.width/round.height));
  replayTime=createReplayTimeline(round);
  if(director.active){director.round(index);director.timing(replayTime,0);}
  replayAudio.setRound(round);
  replayMs=0;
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
function loadClip(clip,label,status='',source=null,batch=null,position={},match=null) {
  $('practice').parentElement.hidden=false;
  clipLabel=label;
  clipStatus=status;
  clipMatch=match;
  text('battleStatus',status);
  practiceSource=source;
  activeBatch=batch;
  state.clip=clip;
  if(route==='/history'){
    arrangeHistoryPlayer();director.historyControls();
  }
  if(route==='/simulation' || isLivePlayer()){
    director.begin(clip,clip.total??clip.rounds.length,match?.slot??0,!clip.provisional,isLivePlayer() && !clip.provisional?rankedReward(match):'');
    $('rankWaiting').hidden=true;
  }
  $('repeatSample').hidden=route!=='/simulation';
  $('replayLabel').hidden=false;
  $('replayControls').hidden=false;
  $('replaySound').hidden=false;
  $('currentBattle').hidden=false;
  const historical=route==='/history';
  $('modeBadge').dataset.mode=historical?'replay':'playing';
  text('modeBadge',historical?'观战中':isLivePlayer()?'排位对战':'练习');
  $('batchResults').hidden=!batch;
  $('batchRounds').replaceChildren();
  if (batch && !director.active) {
    text('batchScore','十局练习 · '+practiceScore(clip.rounds));
    for (const [index,round] of (route==='/history'?[]:clip.rounds).entries()) {
      const button=document.createElement('button');
      button.type='button';
      button.textContent='第 '+(index+1)+' 局 · '+(round.places?'第 '+round.places[0]+' 名':round.winner===null?'平':round.winner===0?'胜':'负');
      button.addEventListener('click',()=>playBatchRound(index));
      $('batchRounds').append(button);
    }
  }
  $('round').replaceChildren(...clip.rounds.map((_,index)=>option(index,'第 '+(index+1)+' 局')));
  for(const id of ['round','seek','play']) $(id).disabled=false;
  pickRound(Math.min(position.round ?? 0,clip.rounds.length-1));
  state.frame=Math.min(position.frame ?? 0,Number($('seek').max));
  replayMs=Number.isFinite(position.replayMs)?Math.max(0,Math.min(replayTime.durationMs,position.replayMs)):
    replayTime.timeAt(clip.rounds[state.round].frames[state.frame].tick);
  draw();
  if(director.active){
    director.timing(replayTime,replayMs);
    if(replayMs>=replayTime.durationMs && (liveFinished || position.finished))director.endRound();
    else if(position.playing!==false)start();
  }else if(position.playing!==false)start();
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
  if (state.batchPending || practicePending) return;
  if (!choice?.tank || !choice.version) {
    text('battleStatus','请先在坦克管理中绑定策略。');
    return;
  }
  if (!batchRequest || batchRequest.tank!==choice.tank || batchRequest.version!==choice.version) {
    batchRequest={...choice,requestId:crypto.randomUUID()};
  }
  $(pages.get(route).host).hidden=false;
  state.batchPending=true;
  const request=new AbortController(),locked={...choice};practiceStream=request;
  const timeout=setTimeout(()=>request.abort(new Error('练习连接超时。')),330000);
  text('battleStatus','正在准备第一局…');
  try{
    const result=await receivePractice(batchRequest,request.signal,record=>{
      if(practiceStream!==request)return;
      if(!record.index){
        loadClip({players:record.players,colors:record.colors,rounds:[record.round],total:record.total,provisional:true},'模拟对战','',null,locked);
      }else{
        state.clip.rounds.push(record.round);director.update(false);
      }
    });
    if(practiceStream!==request)return;
    batchRequest=null;
    if(result.replay)loadClip(result.replay,'模拟对战','',null,locked);
    else{state.clip.provisional=false;director.update(true);}
    refreshHistory().catch(error=>text('historyStatus',error.message));
  }catch(error){
    if(practiceStream!==request)return;
    clearPlayer();text('battleStatus',error.message+' 可重试本次练习。');
  }finally{
    clearTimeout(timeout);
    if(practiceStream===request){practiceStream=null;state.batchPending=false;}
  }
}
async function practice(source) {
  if (practicePending || state.batchPending || source===null) return;
  const pending=Symbol();practicePending=pending;
  $(pages.get(route).host).hidden=false;
  const buttons=['runSimulation','samplePractice','repeatSample','nextPractice'];
  if (!state.clip) buttons.push('play');
  for (const id of buttons) $(id).disabled=true;
  text('battleStatus','正在模拟练习。');
  try {
    const result=await requestClip('/api/practice','POST',{source});
    if (result) loadClip(result.replay,'模拟对战','',source);
  } catch(error) {
    text('battleStatus',error instanceof TypeError?'无法连接练习服务，请重试。':error.message);
  } finally {
    if(practicePending===pending){
      practicePending=false;
      for(const id of buttons)$(id).disabled=false;
      $('play').disabled=!state.clip;
    }
  }
}

function samplePractice() {
  if(route!=='/simulation')navigate('/simulation');
  return practice(JSON.stringify(EXAMPLE));
}
bind('samplePractice','click',samplePractice,'battleStatus');
bind('repeatSample','click',samplePractice,'battleStatus');
bind('battleAgain','click',async()=>{
  if(!director.active || $('battleEnd').hidden) return;
  if(isLivePlayer()) return submitChallenge();
  if(route!=='/simulation') return;
  const previous=state.clip;
  $('battleAgain').disabled=true;
  text('battleAgainStatus','正在准备新对战…');
  try{
    if(activeBatch) await startBatch(activeBatch);
    else await practice(practiceSource);
  }finally{
    if(state.clip===previous && !$('battleEnd').hidden){
      $('battleAgain').disabled=false;
      text('battleAgainStatus',$('battleStatus').textContent);
    }
  }
},'battleAgainStatus');
bind('nextPractice','click',()=>practice(practiceSource),'battleStatus');
bind('nextBatchRound','click',()=>playBatchRound(state.round+1),'battleStatus');
bind('repeatBatch','click',()=>{const choice=activeBatch;navigate('/simulation');return startBatch(choice);},'battleStatus');
// Mobile: replay controls stay collapsed until the player asks for the full set.
function setReplayExpanded(expanded){
  $('replayControlsBar').dataset.expanded=String(expanded);
  if($('practice').dataset.historyLayout==='battle')$('openBattleSettings').setAttribute('aria-expanded',String(expanded));
  $('replayMore').setAttribute('aria-expanded',String(expanded));
  $('replayMore').setAttribute('aria-label',expanded?'收起回放控件':'展开回放控件');
}
bind('replayMore','click',()=>setReplayExpanded($('replayControlsBar').dataset.expanded!=='true'),'battleStatus');
// Home-screen practice entry: reuse the same ten-round batch flow as the workbench.
bind('arenaPractice','click',()=>{
  if (!state.user) return showLogin();
  const selected=selectedLoadout();
  if (!selected) return navigate('/setup');
  navigate('/simulation');return startBatch(selected);
},'queueStatus');
bind('play','click',()=>animation?stop():start(),'battleStatus');
bind('speed','click',()=>{
  const playing=Boolean(animation);
  if (playing) stop();
  speedIndex=(speedIndex+1)%speeds.length;
  buttonLabel('speed',speeds[speedIndex]+'x');
  $('speed').title='当前倍速 '+speeds[speedIndex]+'x';
  if (playing) start();
},'battleStatus');
function copyTrainingPrompt() {openPromptTask();}
bind('historyLogin','click',showLogin);
bind('copyAiPromptBar','click',copyTrainingPrompt,'queueStatus');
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
bind('round','change',e=>{
  if(isLivePlayer()){liveFinished=false;showChallenge();}
  if(activeBatch)playBatchRound(Number(e.target.value));else pickRound(Number(e.target.value));
},'battleStatus');
bind('seek','input',e=>{
  stop();
  if(director.active){director.round(state.round);liveFinished=false;showChallenge();}
  state.frame=Number(e.target.value);
  const round=state.clip.rounds[state.round];
  replayMs=state.frame===round.frames.length-1?replayTime.durationMs:replayTime.timeAt(round.frames[state.frame].tick);
  if(director.active)director.timing(replayTime,replayMs);
  draw();
},'battleStatus');
async function login(e) {
  e.preventDefault();
  const google=e.currentTarget.id==='googleLogin';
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
    }
  } finally {
    /* Login controls stay enabled; failures surface in accountFeedback. */
  }
}
bind('googleLogin','click',login);
bind('inviteLogin','submit',login);
bind('devLogin','click',async e=>{
  const choice=e.target.dataset.dev;
  if (choice) {await api('/api/dev-session','POST',{choice});location.reload();}
});
async function logout() {
  await api('/api/auth/logout','POST',{});
  if(route==='/account')history.replaceState(null,'',pages.has(history.state?.returnTo)?history.state.returnTo:'/');
  announceAccount(null);
  reloadAccount();
}
bind('logout','click',logout,'sessionFeedback');
bind('accountLogout','click',logout,'sessionFeedback');
function openAccountPage(){
  if(!state.user)return showLogin();
  return navigate('/account',{returnTo:route});
}
bind('sessionLink','click',openAccountPage);
bind('appAvatar','click',openAccountPage);
// Signed-out visitors see a dedicated login screen instead of the app shell.
function showLogin() {
  document.body.classList.add('signed-out');
  document.body.classList.remove('signed-in');
  const page=$('loginPage');
  if (page) page.scrollIntoView({block:'start'});
}
async function submitChallenge() {
  if (!accountKnown) return;
  if (!state.user) return showLogin();
  if(dismissed(state.challenge) && unfinished(state.challenge)){
    writeStored('dismissed',null);showChallenge();schedulePendingRead(0);void openLiveMatch();return;
  }
  if (throttled()) {showChallenge();return;}
  const loadout=selectedLoadout();
  if (!loadoutReady || !challengesKnown || !loadout || submittingChallenge || unfinished(state.challenge)) return;
  const previousRequest=pendingRank;
  challengeError='';
  leftRankSubmission=false;waitingSince=Date.now();submittingChallenge=true;
  challengeRequest++;
  showChallenge();
  try {
    if (!await verifyAccount()) return;
    if(!pendingRank) {
      pendingRank={key:crypto.randomUUID(),previous:state.challenge?.id ?? null};
      writeStored('pending-rank',pendingRank);
    }
    const {match}=await api('/api/challenges','POST',{},AbortSignal.timeout(15000),{'Idempotency-Key':pendingRank.key});
    if (replacingAccount) return;
    clearThrottle();
    rememberChallenge(match);
    pendingRank=null;
    writeStored('pending-rank',null);
    // Fetch the accepted match immediately. Fast jobs can already have a replay.
    clearTimeout(pendingTimer);pendingTimer=0;
  } catch(error) {
    if(error.status===429 && error.message.includes('主动发起')) {
      // The daily launch cap is a business rule, not a burst throttle.
      pendingRank=null;writeStored('pending-rank',null);
      challengeError=error.message;
    } else if(error.status===429) {
      // This attempt was rejected. Keep the key only if an earlier attempt is
      // still unconfirmed and may have created a match.
      pendingRank=previousRequest;writeStored('pending-rank',previousRequest);
      beginThrottle(error);
      challengeError='';
    } else if([400,401,403,404,409,422].includes(error.status) || error.message==='排位已暂停。') {
      pendingRank=null;writeStored('pending-rank',null);
      challengeError=error.message;
    } else challengeError=pendingRank?'暂未确认排位请求。可重试上次请求，以同一编号确认结果。':'暂时无法确认登录状态，请重新发起排位。';
  } finally {
    submittingChallenge=false;
    schedulePendingRead(0);
    showChallenge();
    void openLiveMatch();
  }
}
async function retryArenaRead() {
  if(retryingArena) return;
  retryingArena=true;showChallenge();
  try {
    if(!accountKnown) await initAccount();
    else if(state.user) await Promise.all([loadLoadout(),refreshChallenge()]);
  } catch(error) {accountReadFailed(error);}
  finally {retryingArena=false;showChallenge();}
}
bind('retryArena','click',retryArenaRead,'queueStatus');
bind('retryLogin','click',retryArenaRead);
bind('queue','click',submitChallenge,'queueStatus');
// Without a strategy the hero action becomes the AI prompt that produces one.
$('mobileArenaAccess').addEventListener('click',async event=>{
  if(event.button!==0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)return;
  event.preventDefault();
  event.stopPropagation();
  await openAiAccess();
});
async function openAiAccess(){
  if(await navigate('/workbench'))selectTab($('accessTab'));
}
bind('pendingAiAccess','click',openAiAccess);
bind('promptReviewAccess','click',()=>{$('promptTask').close();return openAiAccess();});
bind('prepareStrategy','click',async()=>{
  if (!state.user) return showLogin();
  await copyTrainingPrompt();
},'queueStatus');
let mobileTankRead=0,mobileTankOptions=[];
async function openMobileTankPicker(){
  if(!state.user)return showLogin();
  const picker=$('mobileTankPicker'),list=$('mobileTankList'),status=$('mobileTankPickerStatus');
  const nativePopover='showPopover' in HTMLElement.prototype;
  if(nativePopover && picker.matches(':popover-open')){closeMobileTankPicker(false);return;}
  if(!nativePopover && picker.dataset.open==='true'){closeMobileTankPicker(false);return;}
  const read=++mobileTankRead;
  if(mobileControls)mobileControls.renderTankOptions([],state.loadout?.tank?.id,selectRankedTank);
  else list.replaceChildren();
  $('mobileTankCreate').hidden=true;status.textContent='读取坦克…';
  if(nativePopover)picker.showPopover();
  else {picker.dataset.open='true';$('mobileTankButton').setAttribute('aria-expanded','true');}
  try{
    const {tanks}=await api('/api/collection/tanks','GET',undefined,AbortSignal.timeout(10000));
    if(read!==mobileTankRead || !isMobileTankPickerOpen())return;
    mobileTankOptions=tanks;
    status.textContent=tanks.length?'':'还没有坦克，可以先创建一辆。';
    $('mobileTankCreate').hidden=Boolean(tanks.length);
    if(mobileControls){
      mobileControls.renderTankOptions(tanks,state.loadout?.tank?.id,tank=>selectRankedTank(tank));
    }else{
      list.replaceChildren(...tanks.map(tank=>{
        const item=document.createElement('div'),button=document.createElement('button');
        const image=document.createElement('img'),details=document.createElement('span'),name=document.createElement('strong'),strategy=document.createElement('small');
        button.type='button';button.className='mobile-tank-option';button.setAttribute('aria-pressed',String(Boolean(tank.ranked)));
        image.src='/art-'+(tank.skin||'dawn')+'.webp';image.alt='';image.loading='lazy';
        details.className='mobile-tank-option-details';name.textContent=tank.name;
        strategy.textContent=tank.file_name || '未绑定策略';details.append(name,strategy);
        const selected=document.createElement('span');selected.className='mobile-tank-selected';selected.textContent=tank.ranked?'当前出战':'';
        button.append(image,details,selected);button.addEventListener('click',()=>selectRankedTank(tank));
        item.append(button);return item;
      }));
    }
  }catch(error){status.textContent=error.message||'读取坦克失败，请重试。';}
}
function isMobileTankPickerOpen(){
  const picker=$('mobileTankPicker');
  return 'showPopover' in HTMLElement.prototype?picker.matches(':popover-open'):picker.dataset.open==='true';
}
function closeMobileTankPicker(returnFocus=true){
  const picker=$('mobileTankPicker');
  mobileTankRead++;
  if('hidePopover' in picker) {if(isMobileTankPickerOpen())picker.hidePopover();}
  else delete picker.dataset.open;
  renderMobileControls();
  if(returnFocus)$('mobileTankButton')?.focus({preventScroll:true});
}
async function selectRankedTank(tank){
  if(tank.ranked){closeMobileTankPicker();return;}
  const status=$('mobileTankPickerStatus');
  status.textContent='正在切换出战坦克…';
  const previousId=state.loadout?.tank?.id;
  mobileTankOptions=mobileTankOptions.map(option=>({...option,ranked:option.id===tank.id}));
  mobileControls?.renderTankOptions(mobileTankOptions,tank.id,selectRankedTank,true);
  try{
    await api('/api/collection/tanks/'+tank.id,'PATCH',{ranked:true});
    await loadLoadout();
    closeMobileTankPicker();
  }catch(error){
    status.textContent=error.message||'切换失败，请重试。';
    mobileTankOptions=mobileTankOptions.map(option=>({...option,ranked:option.id===previousId}));
    mobileControls?.renderTankOptions(mobileTankOptions,previousId,selectRankedTank);
  }
}
// Drawer: on phones #siteNav itself slides in from the left.
function setDrawer(open) {
  const backdrop=$('appDrawerBackdrop');
  if (!backdrop) return;
  backdrop.hidden=!open;
  $('appMenu').setAttribute('aria-expanded',String(open));
  document.body.classList.toggle('drawer-open',open);
}
bind('appMenu','click',()=>setDrawer(!document.body.classList.contains('drawer-open')),'queueStatus');
$('mobileTankPickerClose').addEventListener('click',()=>closeMobileTankPicker());
$('mobileTankCreate').addEventListener('click',async()=>{closeMobileTankPicker();await navigate('/tanks');});
$('mobileTankPicker').addEventListener('toggle',renderMobileControls);
async function copyMobilePrompt(){
  if(copyingMobilePrompt || document.body.dataset.mobileArenaAccess!=='setup')return;
  copyingMobilePrompt=true;
  const manual=$('mobilePromptManualCopy');
  manual.hidden=true;manual.value='';
  text('mobilePromptFeedback','');
  try{
    const value=await copyConnectionPrompt();
    if(route!=='/' || document.body.dataset.mobileArenaAccess!=='setup')return;
    text('mobilePromptFeedback',value?'请手动复制下方指令。':'已复制，可以发给 AI。');
    if(value){
      manual.value=value;manual.hidden=false;manual.focus();manual.select();
    }
  }catch(error){
    text('mobilePromptFeedback',error.message||'连接指令生成失败，请重试。');
  }finally{copyingMobilePrompt=false;}
}
function bindMobileControlFallbacks(){
  if(mobileControlsFallbackBound)return;
  $('mobileRankButtonFallback')?.addEventListener('click',()=>{if(!$('queue').disabled)$('queue').click();});
  $('mobileArenaPrompt')?.addEventListener('click',copyMobilePrompt);
  $('mobileTankButton')?.addEventListener('click',openMobileTankPicker);
  mobileControlsFallbackBound=true;
}
$('mobileTankPicker').addEventListener('toggle',renderMobileControls);
bindMobileControlFallbacks();
$('mobileTankPicker').addEventListener('click',event=>{if(event.target===$('mobileTankPicker'))closeMobileTankPicker();});
bind('appDrawerBackdrop','click',()=>setDrawer(false),'queueStatus');
$('siteNav').addEventListener('click',event=>{
  if (event.target.closest('a[data-route]')) setDrawer(false);
});
window.addEventListener('keydown',event=>{
  if (event.key==='Escape' && document.body.classList.contains('drawer-open')) setDrawer(false);
});
bind('waitRetryMatch','click',submitChallenge,'queueStatus');
bind('waitRetryReplay','click',async()=>{
  if(replayFailure?.id!==state.challenge?.id) return;
  replayFailure=null;
  showChallenge();
  await openLiveMatch();
},'queueStatus');
bind('mobileRankNext','click',submitChallenge,'queueStatus');
bind('rankAgain','click',submitChallenge,'queueStatus');
bind('rankReplay','click',()=>{
  if (!isLivePlayer()) return;
  liveFinished=false;
  pickRound(0);
  start();
  savePosition();
  showChallenge();
},'queueStatus');
function resetHistoryFilter(type,cursor=null){
  state.historyType=type;
  $('polarHistoryRole').value='all';
  historyRead++;historyBusy=false;historyPage=0;historyCursors=[cursor];historyHasMore=false;historyKey='';
  records=[];selectRecord(null);$('history').replaceChildren();
  for(const button of $('historyFilters').children)button.setAttribute('aria-pressed',String(type===button.dataset.type));
  pageControls();text('historyStatus','正在读取战绩…');
}
async function changeHistoryFilter(type,cursor=null){
  if(!type || (type===state.historyType && !cursor && !historyCursors[0]?.at))return;
  resetHistoryFilter(type,cursor);
  void stats.refresh();
  historyTab(!$('historyStats').hidden);
  await refreshHistory();
}
bind('historyFilters','click',event=>changeHistoryFilter(event.target.closest('[data-type]')?.dataset.type),'historyStatus');
bind('polarHistoryRole','change',()=>{
  historyRead++;historyBusy=false;historyPage=0;historyCursors=[null];historyKey='';
  return refreshHistory(0);
},'historyStatus');
bind('historyPrev','click',()=>refreshHistory(historyPage-1),'historyStatus');
bind('historyNext','click',()=>refreshHistory(historyPage+1),'historyStatus');
bind('historyListTab','click',()=>historyTab(false));
bind('historyStatsTab','click',()=>historyTab(true));
bind('backToList','click',()=>{
  $('historyMember').classList.remove('reading-record');
  $('history').querySelector('[aria-pressed=true]')?.focus();
});
bind('backToRecords','click',()=>{
  const id=clipMatch?.id;
  closeHistoryReplay();
  const card=[...$('history').children].find(el=>el.dataset.matchId===id);
  ($('recordReport').querySelector('.watch-record')??card??$('historyListTab')).focus();
});
const strategyTabs=[...$('strategyTabs').querySelectorAll('[role=tab]')];
function selectTab(tab){
  selectRoomTab(tab);
  if(tab.id==='accessTab')aiWorkflow.refresh();
}
async function changeStrategyTab(tab){
  if(tab.getAttribute('aria-selected')==='true')return;
  const allowed=collectionUi.allowLeave();
  if(!await allowed)return;
  if(allowed!==true)refreshLibrary();
  selectTab(tab);tab.focus();
}
for(const tab of strategyTabs)tab.onclick=()=>changeStrategyTab(tab);
for(const list of document.querySelectorAll('.room-tabs'))enableTabKeys(list);
const collectionUi=library({state,api,reload:()=>loadLoadout()});
function refreshLibrary(){void collectionUi.render(route);}
const setup=initSetup({state,api,loadLoadout,refreshAccess:()=>aiWorkflow.refresh(),simulate:choice=>{navigate('/simulation');return startBatch(choice);}});
async function dismissSetup(){
  if(!state.onboarding)return;
  await api('/api/onboarding/dismiss','POST',{});
  state.onboarding=false;$('setupInvite').hidden=true;crown.render();
}
function openSetup(){
  $('setupAccess').append($('aiWorkflow'));
  if(!state.user)return;
  void setup.open();
  dismissSetup().catch(error=>text('setupStatus',error.message));
}
$('skipSetup').onclick=()=>dismissSetup().catch(error=>text('setupInviteStatus',error.message));
const polar=polarDesktop({api,state,navigate,returnToRecord,archiveDownload:choice=>{videoDownload.select(choice);videoDownload.open();},audio:replayAudio,director,showOffline:summary=>crown.offline(summary)});
const frontline=frontlineDesktop({api,state,navigate,returnToRecord,audio:replayAudio,director});
const crown=crownLobby({api,state,navigate,dismissSetup,login:showLogin,startRank:()=>{
  if(!loadoutReady||!challengesKnown){retryArenaRead();return;}
  if(!state.loadout?.version){navigate('/setup');return;}
  if(!unfinished(state.challenge))void submitChallenge();
},startSim:runSimulation});
watchAnnouncement($('crown').shadowRoot);
async function runSimulation(){
  if(batchRequest)return startBatch(batchRequest);
  const visit=simulationVisit;
  try{
    const loadout=state.user && (!loadoutReady || state.loadoutError)
      ?await api('/api/loadout?summary=1','GET',undefined,AbortSignal.timeout(12000)):state.loadout;
    if(route!=='/simulation' || visit!==simulationVisit)return;
    return loadout?.version?startBatch({tank:loadout.tank.id,version:loadout.version.id}):samplePractice();
  }catch(error){
    if(route==='/simulation' && visit===simulationVisit){
      $('simulationPlayer').hidden=false;text('battleStatus',readFailure('出战策略读取',error));
    }
  }
}
bind('runSimulation','click',runSimulation,'battleStatus');
const accountSettings=accountPage({api,bind,initAccount,battle:()=>director.accountSettings(),onNickname(nickname){
  state.user.nickname=nickname;renderNickname(state.user);crown.render();
  refreshBoard().catch(error=>text('boardStatus',error.message));
}});
const stats=initHistoryStats(api,state);
const videoDownload=initVideoDownload(api);
const aiWorkflow=initAiWorkflow(api,{getUser:()=>state.user,onConnections:({connections,canIssue})=>{
  const pending=canIssue && connections.some(connection=>connection.status==='pending');
  if($('pendingAiAccess').hidden===pending){
    $('pendingAiAccess').hidden=!pending;
    text('pendingAiStatus',pending?'收到 AI 接入申请，等待你的批准。':'');
  }
  hasPairedAi=Boolean(canIssue && connections.some(connection=>connection.status==='active'));
  showMobileAccess();
}});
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
const mobileLayout=mobileArena;
function positionRankAction(){ $('heroActions').prepend($('queue')); }
function renderMobileControls(){
  const controls=mobileControls;
  const queue=$('queue');
  const promptVisible=mobileLayout.matches && route==='/' && document.body.dataset.mobileArenaAccess==='setup';
  if(!controls){
    const fallback=$('mobileTankName');
    if(fallback)fallback.textContent=state.loadout?.tank?.name ?? (loadoutReady?'配置坦克':'读取中…');
    const fallbackButton=$('mobileTankButton');
    if(fallbackButton)fallbackButton.setAttribute('aria-label',state.loadout?.tank?.name?'配置出战坦克，当前 '+state.loadout.tank.name:'配置出战坦克');
    const queue=$('queue'),fallbackRank=$('mobileRankButtonFallback');
    const startVisible=mobileLayout.matches && route==='/' && document.body.dataset.mobileArenaAccess==='ready' &&
      document.body.dataset.mobileLoadout==='ready' && !queue.hidden &&
      !document.body.hasAttribute('data-playing-round');
    if(fallbackRank){fallbackRank.hidden=!startVisible;fallbackRank.disabled=queue.disabled;fallbackRank.textContent=queue.querySelector('span')?.textContent??'开始排位';}
    const fallbackPrompt=$('mobileArenaPrompt');
    if(fallbackPrompt)fallbackPrompt.hidden=!promptVisible;
    return;
  }
  const startVisible=mobileLayout.matches && route==='/' && document.body.dataset.mobileArenaAccess==='ready' &&
    document.body.dataset.mobileLoadout==='ready' && !queue.hidden &&
    !document.body.hasAttribute('data-playing-round');
  controls.update({
    tankName:state.loadout?.tank?.name ?? (loadoutReady?'配置坦克':'读取中…'),
    activePath:route??'/',expanded:isMobileTankPickerOpen(),startVisible,promptVisible,
    startDisabled:queue.disabled,startLabel:queue.querySelector('span')?.textContent??'开始排位'
  });
}
async function mountMobileControls(){
  if(!mobileLayout.matches || !state.user || mobileControls)return;
  if(mobileControlsLoading)return mobileControlsLoading;
  document.body.dataset.glisseFallback='true';
  mobileControlsLoading=(async()=>{
    await ensureGlisseStyles();
    const {mountMobileControls}=await import('/generated/mobile-controls.mjs');
    mobileControls=mountMobileControls({
      tankHost:$('mobileTankControl'),navHost:$('mobileArenaNav'),startHost:$('mobileRankControlHost'),promptHost:$('mobileArenaPromptHost'),tankListHost:$('mobileTankList'),
      onTankClick:openMobileTankPicker,onNavigate:navigate,onStartRank:()=>{const queue=$('queue');if(!queue.disabled)queue.click();},
      onPrompt:copyMobilePrompt
    });
    delete document.body.dataset.glisseFallback;
    renderMobileControls();
  })().catch(error=>{
    document.body.dataset.glisseFallback='true';
    text('queueStatus','手机控件加载失败：'+error.message);
    bindMobileControlFallbacks();
    renderMobileControls();
  }).finally(()=>{mobileControlsLoading=null;});
  return mobileControlsLoading;
}
mobileLayout.addEventListener('change',()=>{
  if(mobileLayout.matches)void mountMobileControls();
  positionRankAction();renderMobileControls();
  if(['/workbench','/tanks'].includes(route) && new URLSearchParams(location.search).get('mode')==='frontline')refreshLibrary();
});
mountRoute(location.pathname);
positionRankAction();
const pageUrl=new URL(location.href);
if (['failed','restricted'].includes(pageUrl.searchParams.get('login'))) {
  showLogin();
  const until=pageUrl.searchParams.get('until');
  const restriction=until?'账号已冻结至 '+new Date(until).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）。':'账号已封禁。';
  text('accountFeedback',pageUrl.searchParams.get('login')==='restricted'?restriction:'Google 登录未完成，请重试。');
  pageUrl.searchParams.delete('until');pageUrl.searchParams.delete('login');
  history.replaceState(null,'',pageUrl);
}
refreshBoard().catch(error=>text('boardStatus',error.message));
api('/api/rules').then(rules=>{
  state.rules=rules;
  showRankingMode(rules);
  showChallenge();
}).catch(error=>text('queueStatus',error.message));
function accountReadFailed(error) {
  text('accountFeedback',error.message);
  if(!accountKnown) identityReadError=readFailure('登录状态读取',error);
  showChallenge();
}
initAccount().catch(accountReadFailed).finally(()=>{
  $('loginChoices').inert=false;
  $('mobileLoginChoices').inert=false;
});
let cycles=0;
let refreshing=false;
async function refreshVisiblePage(returned=false){
  if (!state.user || document.hidden || refreshing || throttled()) return;
  refreshing=true;
  try {
    if (!await verifyAccount()) return;
    const home=route==='/';
    const lobby=home && !isLivePlayer();
    const historyVisible=route==='/history' && $('historyPlayer').hidden;
    const editor=route==='/workbench' || route==='/setup';
    const checkRank=(lobby || unfinished(state.challenge) || pendingRank) && !pendingTimer && !readingPending;
    if(lobby || editor || route==='/account')void aiWorkflow.refreshConnections();
    await Promise.all([checkRank && refreshChallenge(),historyVisible && refreshHistory(),
      (lobby || editor || route==='/tanks') && loadLoadout(true)]);
    cycles++;
    if(returned || cycles%4===0){
      if(historyVisible && (returned || historyPage>0 || !$('historyStats').hidden))void stats.refresh(true);
      if(lobby || route==='/leaderboard')await refreshBoard();
    }
    if(lobby && (returned || cycles%2===0))void refreshMobileAccess();
  } catch(error) {
    // Polling is best effort; a rejected refresh must never blank the arena or
    // overwrite the visible launch feedback.
    if (error.status!==429) text('accountFeedback',error.message);
  }
  finally {refreshing=false;}
}
setInterval(()=>void refreshVisiblePage(),3000);
