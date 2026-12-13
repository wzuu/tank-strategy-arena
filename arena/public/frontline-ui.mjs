import {accountProgress} from './account-progress.mjs';
import {openPromptTask} from './ai-workflow.mjs';
import {matchSearch} from './match-search.mjs';
import {el,button,link,equipment,mobileFrontlineMessage,frontlineClock,rapidFireText} from './frontline-garage.mjs';
import {showFrontlineReplay,paintFrontline} from './frontline-replay.mjs';

// Keep the active round and its frame indices stable as new segments arrive.
function appendSegment(match,packet){
  const {result,...fields}=packet;
  Object.assign(match,fields);
  const replay=match.result;
  replay.status=result.status;
  replay.score=result.score;
  replay.winnerTeamId=result.winnerTeamId;
  if(result.recovery)replay.recovery=result.recovery;
  for(const part of result.rounds){
    const round=replay.rounds[part.number-1];
    if(!round){replay.rounds.push(part);continue;}
    const {frames,events,...metadata}=part;
    Object.assign(round,metadata);
    for(const frame of frames)round.frames.push(frame);
    for(const event of events)round.events.push(event);
  }
}

export function frontlineDesktop({api,state,navigate,returnToRecord,audio,director}){
  const host=document.getElementById('frontlineApp');
  let visit=0,search,player,poll,owner,controller;
  const desktop=()=>document.body.dataset.polarDesktop==='true';
  const active=ticket=>ticket===visit && location.pathname==='/frontline' && state.user?.id===owner && desktop();
  function close(){
    visit++;controller?.abort();search?.stop();search=null;player?.stop();player=null;clearTimeout(poll);host.replaceChildren();
  }
  function errorView(error,retry,record){
    const box=el('div',null,'frontline-message');box.append(el('p',error.message),button('重试',retry),link('返回大厅','/'));
    if(record)box.append(button('返回本场详情',()=>returnToRecord(record,'frontline')));
    host.replaceChildren(box);
  }
  function waiting(archive,id,training){
    const timing=archive||training?{}:{minimumMs:5000,introMs:3000};
    search?.stop();search=matchSearch(Date.now(),()=>navigate('/'),{archive,...timing,paintPreview:(canvas,{replay})=>{
      const opening=replay.rounds[0];paintFrontline(canvas,replay,opening,opening.frames[0]);
    }});
    const box=el('section',null,'frontline-wait match-search-panel'),title=el('h2',archive?'正在载入对局':'正在准备战场');
    title.setAttribute('aria-live','polite');box.append(title);
    if(archive)box.append(button('返回本场详情',()=>returnToRecord(id,'frontline')));
    if(!archive)box.append(el('p','准备完成后将从第 1 局开场','frontline-job'));
    box.append(search.element);host.replaceChildren(box);
  }
  function watch(id,training,archive,ticket,jumpRound=0,after=0){
    const path='/api/frontline/'+(training?'training/':'matches/')+encodeURIComponent(id);
    const round=jumpRound||(archive?Number(new URLSearchParams(location.search).get('round')??1):1);
    const suffix=archive||jumpRound?'&round='+round:'';
    search.lock();
    controller=new AbortController();
    const {signal}=controller;
    let match,cursor=after,failures=0;
    function fail(error){
      if(!active(ticket)||signal.aborted)return;
      controller.abort();clearTimeout(poll);
      search?.stop();search=null;player?.stop();player=null;
      errorView(error,()=>void open(),archive?id:null);
    }
    async function begin(){
      if(!archive&&!jumpRound){
        const replay=match.result;
        const names=replay.teams.flatMap(team=>team.slots.map(t=>team.id.startsWith('system-')
          ?[t.name,'人机',team.difficulty].filter(Boolean).join(' · '):team.name+' · '+t.name));
        if(!await search.ready(names,-1,{width:900,height:576,replay})||!active(ticket)||signal.aborted)return;
      }
      search?.stop();search=null;
      player=showFrontlineReplay(host,match,{round,training,archive,audio,director,jumpRound,
        seek:(number,from)=>{
          close();
          waiting(archive,id,training);
          void watch(id,training,archive,visit,number,from);
        },
        home:()=>navigate('/'),again:()=>start(training,training?{referenceId:id}:{}),back:()=>returnToRecord(id,'frontline')});
    }
    async function read(){
      if(!active(ticket)||signal.aborted)return;
      // Stop fetching far ahead during unlimited overtime or a suspended tab.
      // Count available presentation time, not simulated time. At 3x a
      // 60-second archive segment only buys 20 seconds of playback.
      const buffered=player?player.bufferedSeconds():match?.result.rounds.reduce((sum,r)=>sum+r.duration,0);
      if(buffered>(archive?30:90)){poll=setTimeout(read,500);return;}
      let data;
      try{
        const timeout=AbortSignal.timeout(archive?45000:20000);
        const requestSignal=AbortSignal.any?AbortSignal.any([signal,timeout]):timeout;
        data=await api(path+'/stream?after='+cursor+suffix+(jumpRound&&!cursor?'&tail=1':''),'GET',undefined,requestSignal);
      }catch(error){
        if(!active(ticket)||signal.aborted)return;
        if((archive&&!match) || (error.status<500 && error.status!==429))return fail(error);
        const pause=error.retryAfter*1000 || Math.min(5000,400*2**failures++);
        poll=setTimeout(read,pause);
        return;
      }
      if(!active(ticket)||signal.aborted)return;
      failures=0;
      const interrupted=data.status==='paused'||data.status==='stalled';
      if(!interrupted&&!['queued','running','pending','completed'].includes(data.status))return fail(Error('本场模拟未能完成。'));
      if(data.result && data.cursor>cursor){
        cursor=data.cursor;
        if(!match){
          match=data;
          const first=match.result.rounds[round-1]?.frames[0];
          if(!first||(!jumpRound&&first.t!==0))return fail(Error('比赛缺少开场画面。'));
          // Fetch ahead during the lineup reveal, before the playback clock starts.
          void begin().catch(fail);
        }else{
          appendSegment(match,data);
          player?.resume();
        }
      }
      if(interrupted){
        // A technical pause may freeze the current cursor without another
        // slice. Wake a player already waiting at that exact frame once.
        if(match){match.status=data.status;player?.resume();}
        else{
          search?.stop();
          host.replaceChildren(el('p',data.status==='paused'?'技术暂停，进度已保存':'僵局无结果'),link('返回大厅','/'));
        }
        return;
      }
      if(data.status==='completed'){
        if(match?.status!=='completed')fail(Error('未收到完整的比赛结果。'));
        return;
      }
      // Request the first continuation immediately, even if the worker
      // was still computing it when the opening was served.
      poll=setTimeout(read,data.more || (data.result && cursor===1)?0:data.result?100:350);
    }
    return read();
  }
  function start(training,options={}){
    close();const ticket=visit;
    if(!active(ticket))return;
    const key='arena-frontline-'+owner+'-'+(training?'training':'match');
    let payload;
    try{payload=JSON.parse(sessionStorage.getItem(key));}catch{}
    payload??={requestId:crypto.randomUUID(),...options};
    sessionStorage.setItem(key,JSON.stringify(payload));
    waiting(false,null,training);
    api('/api/frontline/'+(training?'training':'matches'),'POST',{...payload,desktopWidth:innerWidth}).then(data=>{
      sessionStorage.removeItem(key);
      if(!active(ticket))return;
      const url=new URL(location.href);url.search=new URLSearchParams({[training?'training':'match']:data.id});
      history.replaceState(history.state,'',url);return watch(data.id,training,false,ticket);
    }).catch(error=>{
      if(error.status>=400 && error.status<500 && error.status!==429)sessionStorage.removeItem(key);
      if(active(ticket)){search?.stop();search=null;errorView(error,()=>start(training,options));}
    });
  }
  async function open(){
    close();const ticket=visit;owner=state.user?.id;
    if(!desktop()){host.replaceChildren(mobileFrontlineMessage());return;}
    if(!owner)return;
    const params=new URLSearchParams(location.search),training=params.has('training'),id=params.get(training?'training':'match');
    if(id){const archive=params.get('view')==='history';waiting(archive,id,training);await watch(id,training,archive,ticket);return;}
    host.textContent='正在读取战队…';
    try{
      const [account,rules]=await Promise.all([api('/api/frontline/state'),api('/api/frontline/rules')]);
      if(!active(ticket))return;
      const team=account.team,box=el('section',null,'frontline-config');
      const header=el('header');header.append(el('h2','极地战线'),accountProgress(account,true));
      const brief=el('div',null,'frontline-brief'),info=el('div',null,'frontline-deploy');
      info.append(el('h3',team?.name??'出战战队'));
      if(team){
        const lineup=el('ol',null,'frontline-lineup');
        for(const tank of team.tanks){const row=el('li');row.append(el('span',tank.slot),el('b',tank.name),el('small',equipment[tank.weapon]));lineup.append(row);}
        info.append(lineup,el('p','战队 Elo '+Number(team.elo).toLocaleString('zh-CN',{maximumFractionDigits:1})+' · '+(team.passive?'已启用离线参赛':'仅主动参赛')));
      }else info.append(el('p','先在车库创建五车战队，为每个槽位选择装备、策略和天赋。'));
      const actions=el('div',null,'action-group');
      if(account.activeMatch){
        actions.append(link('返回比赛准备页','/frontline?match='+encodeURIComponent(account.activeMatch.id)));
      }else if(team){
        const formal=button('开始匹配',()=>start(false),'primary');formal.dataset.battleStart='';formal.dataset.checkIntake='';
        actions.append(formal);
      }
      actions.append(link(team?'编辑战队':'新建战队','/tanks?mode=frontline'),button('复制 AI 提示词',()=>openPromptTask('','create')));
      info.append(actions);
      if(team){
        const trainingBox=el('details',null,'frontline-train');trainingBox.append(el('summary','固定种子试跑'));
        const form=el('form'),seed=el('input');seed.type='number';seed.min='1';seed.max='4294967295';seed.value='1';seed.required=true;
        const seedLabel=el('label','种子');seedLabel.append(seed);
        const maps=el('select');maps.add(new Option('按种子抽取',''));
        for(const map of rules.maps??[])maps.add(new Option(map.name,map.id));
        const mapLabel=el('label','地图');mapLabel.append(maps);const launch=el('button','开始试跑');launch.type='submit';
        form.append(seedLabel,mapLabel,launch);form.onsubmit=e=>{e.preventDefault();start(true,{seed:Number(seed.value),...(maps.value?{mapId:maps.value}:{})});};
        trainingBox.append(form);info.append(trainingBox);
      }
      const scene=el('div',null,'frontline-scene'),caption=el('div');
      caption.append(el('strong','攻点与护送'),el('p','五车对五车 · 交换攻守 · 三局两胜'));
      if(rules.mapTuning){
        const table=el('dl',null,'frontline-map-times');
        for(const map of rules.maps){
          const tune=rules.mapTuning[map.id],goal={...rules.objectives,...tune?.objectives};
          const target=map.mode==='capture'?'独占 '+goal.captureSeconds+' 秒':'单车护送 '+goal.cartTravelSeconds+' 秒';
          table.append(el('dt',map.name),el('dd',target+' · 复活 '+(tune?.rounds?.respawnSeconds??rules.rounds.respawnSeconds)+' 秒'));
        }
        caption.append(table);
        const policy=rules.overtimePolicy;
        if(policy?.rapidFireSeconds){
          const rulesText=el('section',null,'frontline-overtime-rules');
          rulesText.append(el('b','常规 '+frontlineClock(rules.rounds.seconds)+' · 小局时限 '+frontlineClock(policy.limitSeconds)),
            el('p','加时僵持满 '+policy.intervalSeconds+' 秒会复查受阻路线。'+rapidFireText(policy)+'护盾规则不变。到 '+frontlineClock(policy.limitSeconds)+' 仍未完成目标，防守方获胜。'));
          caption.append(rulesText);
        }else if(policy)caption.append(el('p','加时僵持满 '+policy.intervalSeconds+' 秒会复查受阻路线。确认双方永久静守则无结果，长期受阻难以判明则保存进度并暂停。两者均不计战绩。'));
      }
      scene.append(caption);
      brief.append(info,scene);box.append(header,brief);host.replaceChildren(box);
    }catch(error){if(active(ticket))errorView(error,()=>open());}
  }
  matchMedia('(min-width:960px)').addEventListener('change',()=>{if(location.pathname==='/frontline')void open();});
  return {open,close};
}
