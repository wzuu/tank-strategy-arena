import validate from './generated/validate.mjs';
import {LIMITS} from './generated/strategy-spec.mjs';

const $ = id => document.getElementById(id);
const state={user:null,dev:false,rules:null,tanks:[],versions:[],board:'wins',historyCursor:null,historyKey:'',clip:null,frame:0,round:0};
const text=(id,value)=>{ $(id).textContent=value; };
async function api(path, method='GET', value) {
  const response=await fetch(path,{method,headers:value===undefined ? {} : {'Content-Type':'application/json'},
    body:value===undefined ? undefined : JSON.stringify(value)});
  const data=await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败。');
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
  return value;
}
function setStrategy(value) {
  $('strategy').value=JSON.stringify(value,null,2);
  strategyError();
}
const percent=(wins,games)=>games ? (wins/games*100).toFixed(1)+'%' : '暂无';
const when=value=>new Date(value).toLocaleString('zh-CN',{hour12:false});
function showOwnStats() {
  const choice=state.tanks.find(t=>t.id===$('tanks').value);
  text('ownStats',choice ? `${choice.wins} 胜 / ${choice.games} 场，胜率 ${percent(choice.wins,choice.games)}${choice.ranked?'，当前排位坦克':''}` : '');
}
async function loadVersions(preferred) {
  const id=$('tanks').value;
  const previous=preferred || $('versions').value;
  const versions=id ? (await api('/api/tanks/'+id+'/strategies')).versions : [];
  if (id!==$('tanks').value) return;
  state.versions=versions;
  $('versions').replaceChildren(...versions.map(v=>option(v.id, v.digest.slice(0,8)+'  '+when(v.created_at))));
  if (versions.some(v=>v.id===previous)) $('versions').value=previous;
  $('editVersion').disabled=!versions.length;
  showOwnStats();
  await refreshQueue();
}
async function loadTanks(preferred) {
  const previous=preferred || $('tanks').value;
  state.tanks=(await api('/api/tanks')).tanks;
  $('tanks').replaceChildren(...state.tanks.map(t=>option(t.id,t.name)));
  if (state.tanks.some(t=>t.id===previous)) $('tanks').value=previous;
  $('saveVersion').disabled=!state.tanks.length;
  await loadVersions();
}
async function refreshBoard() {
  const tab=state.board;
  const data=await api('/api/leaderboard?by='+tab);
  if (tab!==state.board) return;
  $('board').replaceChildren(...data.rows.map(item=>{
    const row=document.createElement('tr');
    row.append(...[item.rank,item.nickname,item.tank_name,item.wins,item.games,percent(item.wins,item.games)].map(cell));
    return row;
  }));
  text('boardStatus',data.rows.length?'':'本榜暂时没有符合条件的战绩。');
}
async function refreshQueue() {
  if (!state.user) return;
  const data=await api('/api/queue');
  const stale=data.queue && data.queue.season!==data.season;
  const busy=(data.queue && !stale) || data.match;
  const available=state.versions.some(v=>v.id===$('versions').value && v.rule_version===state.rules?.version);
  $('queue').disabled=Boolean(busy) || !available;
  $('cancelQueue').hidden=!data.queue;
  text('queueStatus',stale?'旧赛季排队已结束，可以重新排队。':data.queue?'正在匹配对手。':data.match?'比赛已匹配，正在等待结算。':'');
}
function addMatch(item) {
  const row=document.createElement('tr');
  const complete=item.status==='completed';
  const score=[0,0];
  for (const round of item.rounds ?? []) if (round.winner!==null) score[round.winner]++;
  const result=complete ? item.winner_slot===null?'平局':item.winner_slot===item.slot?'胜':'负':
    item.status==='invalid'?'场次无效':'等待结算';
  row.append(...[when(item.queued_at),item.tank_name,item.opponent,
    complete?score[item.slot]+' : '+score[1-item.slot]:'待定',result].map(cell));
  const action=cell('');
  if (complete) {
    const button=document.createElement('button');
    button.type='button';
    button.textContent='回放';
    button.addEventListener('click',async ()=>{
      try {
        loadClip(await api('/api/matches/'+item.id+'/replay'),'排位回放');
        $('practice').scrollIntoView();
      } catch(error) { text('historyStatus',error.message); }
    });
    action.append(button);
  }
  row.append(action);
  return row;
}
async function refreshHistory(append=false) {
  const cursor=append?state.historyCursor:null;
  const query=cursor?'?'+new URLSearchParams({before:cursor.id,beforeTime:cursor.cursor_time ?? cursor.queued_at}):'';
  const {matches}=await api('/api/history'+query);
  const key=JSON.stringify(matches.map(m=>[m.id,m.status]));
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
  $('devLogin').hidden=Boolean(user) || !dev;
  $('loginForm').hidden=Boolean(user) || dev;
  for (const id of ['logout','garage','historyPanel']) $(id).hidden=!user;
  text('sessionLink',user?user.nickname:'登录');
  text('accountStatus',user?'为坦克保存策略后即可排位。':'登录后保存策略和参加排位。');
  if (user) await Promise.all([loadTanks(),refreshHistory()]);
}
const canvas=$('battle');
const ctx=canvas.getContext('2d');
const tankColors=['#288996','#e57a52'];
let animation=0;
function draw() {
  const round=state.clip?.rounds[state.round];
  const frame=round?.frames[state.frame];
  ctx.fillStyle='#111819';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  if (!frame) {
    ctx.fillStyle='#bcc7c4';
    ctx.font='18px system-ui';
    ctx.textAlign='center';
    ctx.fillText('运行示例或导入策略开始练习',canvas.width/2,canvas.height/2);
    return;
  }
  ctx.save();
  ctx.scale(canvas.width/round.width,canvas.height/round.height);
  const grid=76;
  ctx.lineWidth=1;
  ctx.strokeStyle='#253031';
  ctx.beginPath();
  for(let x=0;x<round.width;x+=grid) {ctx.moveTo(x,0);ctx.lineTo(x,round.height);}
  for(let y=0;y<round.height;y+=grid) {ctx.moveTo(0,y);ctx.lineTo(round.width,y);}
  ctx.stroke();
  ctx.strokeStyle='#647672';
  ctx.lineWidth=5;
  ctx.beginPath();
  for(const [x1,y1,x2,y2] of round.walls) {ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);}
  ctx.stroke();
  ctx.fillStyle='#d2bd62';
  for(const [x,y] of frame.powerups) ctx.fillRect(x-6,y-6,12,12);
  for(const [id,x,y,angle,alive,shield] of frame.tanks) {
    if (!alive) continue;
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.fillStyle=tankColors[id];
    ctx.fillRect(-13,-10,24,20);
    ctx.fillStyle='#111d1d';
    ctx.fillRect(-12,-12,23,4);
    ctx.fillRect(-12,8,23,4);
    ctx.fillStyle='#dce7dc';
    ctx.fillRect(-2,-2,20,4);
    if(shield>0){ctx.strokeStyle=tankColors[id];ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,19,0,Math.PI*2);ctx.stroke();}
    ctx.restore();
    ctx.font='13px system-ui';
    ctx.textAlign='center';
    ctx.fillStyle='#f0eee3';
    ctx.fillText(state.clip.players[id],x,Math.max(14,y-20),140);
  }
  for(const [x,y,r] of frame.bullets) {
    ctx.fillStyle='#f2b080';ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
  }
  ctx.strokeStyle='#f37c5f';
  ctx.lineWidth=3;
  for(const [first,...rest] of frame.lasers) {
    ctx.beginPath();ctx.moveTo(...first);for(const point of rest)ctx.lineTo(...point);ctx.stroke();
  }
  ctx.restore();
  $('seek').value=state.frame;
  text('clock',(frame.tick/60).toFixed(1)+' 秒');
}
function stop() {
  cancelAnimationFrame(animation);
  animation=0;
  text('play','播放');
}
function start() {
  if (!state.clip || animation) return;
  const round=state.clip.rounds[state.round];
  if (state.frame===round.frames.length-1) state.frame=0;
  const startTime=performance.now()-round.frames[state.frame].tick*1000/60;
  const render=now=>{
    const tick=(now-startTime)*60/1000;
    while(state.frame+1<round.frames.length && round.frames[state.frame+1].tick<=tick) state.frame++;
    draw();
    if(state.frame<round.frames.length-1) animation=requestAnimationFrame(render);
    else stop();
  };
  text('play','暂停');
  animation=requestAnimationFrame(render);
}
function pickRound(index) {
  stop();
  state.round=index;
  state.frame=0;
  const round=state.clip.rounds[index];
  $('seek').max=round.frames.length-1;
  draw();
}
function loadClip(clip,label) {
  practiceWorker?.terminate();
  practiceWorker=null;
  clearTimeout(practiceTimer);
  text('battleStatus','');
  state.clip=clip;
  $('round').replaceChildren(...clip.rounds.map((_,index)=>option(index,'第 '+(index+1)+' 局')));
  for(const id of ['round','seek','play']) $(id).disabled=false;
  pickRound(0);
  text('replayLabel',label+'  '+clip.players.join(' 对 '));
  start();
}
let practiceWorker;
let practiceTimer;
function practice(value) {
  practiceWorker?.terminate();
  clearTimeout(practiceTimer);
  const worker=new Worker('/practice.mjs',{type:'module'});
  practiceWorker=worker;
  text('battleStatus','正在模拟练习。');
  function finish(data) {
    if (worker!==practiceWorker) return;
    clearTimeout(practiceTimer);
    worker.terminate();
    practiceWorker=null;
    text('battleStatus',data.error || '');
    if (!data.error) loadClip(data,'浏览器练习');
  }
  practiceTimer=setTimeout(()=>finish({error:'练习运行超时。'}),30000);
  worker.onmessage=({data})=>finish(data);
  worker.onerror=()=>finish({error:'无法完成练习。'});
  worker.postMessage(value);
}

bind('copyRules','click',async()=>{
  try { await navigator.clipboard.writeText(state.rules.prompt); text('strategyStatus','已复制固定规则和 AI 提示词。'); }
  catch { $('rules').open=true; $('prompt').focus(); $('prompt').select(); text('strategyStatus','请选择复制提示词。'); }
},'strategyStatus');
bind('fillExample','click',()=>setStrategy(state.rules.example),'strategyStatus');
bind('samplePractice','click',()=>practice(state.rules.example),'battleStatus');
bind('play','click',()=>animation?stop():start(),'battleStatus');
bind('round','change',e=>pickRound(Number(e.target.value)),'battleStatus');
bind('seek','input',e=>{stop();state.frame=Number(e.target.value);draw();},'battleStatus');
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
  let value;
  try {value=readStrategy();strategyError();}
  catch(error){strategyError(error.message);$('strategy').focus();return;}
  if (e.submitter?.id!=='saveVersion') return practice(value);
  const tank=$('tanks').value;
  const {version}=await api('/api/tanks/'+tank+'/strategies','POST',{source:$('strategy').value});
  if (tank===$('tanks').value) await loadVersions(version.id);
  text('strategyStatus','已保存策略版本 '+version.digest.slice(0,8)+'。');
},'strategyStatus');
bind('loginForm','submit',async e=>{
  e.preventDefault();
  const data=await api('/api/auth/start','POST',{invite:$('invite').value.trim()});
  location.assign(data.url);
});
bind('devLogin','click',async e=>{
  const choice=e.target.dataset.dev;
  if (choice) {await api('/api/dev-session','POST',{choice});location.reload();}
});
bind('logout','click',async()=>{await api('/api/auth/logout','POST',{});location.reload();});
bind('newTank','submit',async e=>{
  e.preventDefault();
  const {tank}=await api('/api/tanks','POST',{name:$('tankName').value});
  e.target.reset();
  await loadTanks(tank.id);
  text('accountFeedback','已创建坦克。');
});
bind('tanks','change',()=>loadVersions());
bind('versions','change',refreshQueue);
bind('editVersion','click',()=>{
  const version=state.versions.find(v=>v.id===$('versions').value);
  if (version) {setStrategy(version.strategy);$('workbench').scrollIntoView();$('strategy').focus();}
});
bind('queue','click',async()=>{
  await api('/api/queue','POST',{tank:$('tanks').value,version:$('versions').value});
  await refreshQueue();
});
bind('cancelQueue','click',async()=>{await api('/api/queue','DELETE');await refreshQueue();});
bind('more','click',()=>refreshHistory(true),'historyStatus');
for (const tab of ['wins','rate']) bind(tab,'click',async()=>{
  state.board=tab;
  for(const button of ['wins','rate']) $(button).setAttribute('aria-pressed',String(button===tab));
  await refreshBoard();
},'boardStatus');

draw();
try {
  state.rules=await api('/api/rules');
  text('rulesText',state.rules.text);
  $('prompt').value=state.rules.prompt;
  await Promise.all([initAccount(),refreshBoard()]);
  const loginError=new URL(location.href).searchParams.get('login');
  if (loginError==='invite') text('accountFeedback','新账号需要有效邀请码。');
  if (loginError==='failed') text('accountFeedback','登录未完成，请重试。');
} catch(error) {text('accountFeedback',error.message);}
let cycles=0;
setInterval(async()=>{
  if (!state.user || document.hidden) return;
  try {
    const [,changed]=await Promise.all([refreshQueue(),refreshHistory()]);
    if (changed) await loadTanks();
    if (changed || ++cycles%4===0) await refreshBoard();
  } catch(error) {text('accountFeedback',error.message);}
},3000);
