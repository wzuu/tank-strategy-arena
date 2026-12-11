import {accountProgress} from './account-progress.mjs';
import {openPromptTask} from './ai-workflow.mjs';
import {matchSearch} from './match-search.mjs';
import {el,button,link,equipment,mobileFrontlineMessage} from './frontline-garage.mjs';
import {showFrontlineReplay,paintFrontline} from './frontline-replay.mjs';

export function frontlineDesktop({api,state,navigate,returnToRecord,audio,director}){
  const host=document.getElementById('frontlineApp');
  let visit=0,search,stopReplay,poll,owner;
  const desktop=()=>document.body.dataset.polarDesktop==='true';
  const active=ticket=>ticket===visit && location.pathname==='/frontline' && state.user?.id===owner && desktop();
  function close(){
    visit++;search?.stop();search=null;stopReplay?.();stopReplay=null;clearTimeout(poll);host.replaceChildren();
  }
  function errorView(error,retry){
    const box=el('div',null,'frontline-message');box.append(el('p',error.message),button('重试',retry),link('返回大厅','/'));
    host.replaceChildren(box);
  }
  function waiting(archive){
    search?.stop();search=matchSearch(Date.now(),()=>navigate('/'),{archive,paintPreview:(canvas,{replay})=>{
      const opening=replay.rounds[0];paintFrontline(canvas,replay,opening,opening.frames[0]);
    }});
    const box=el('section',null,'frontline-wait match-search-panel'),title=el('h2',archive?'正在载入对局':'正在准备战场');
    title.setAttribute('aria-live','polite');box.append(title,search.element);host.replaceChildren(box);
  }
  async function watch(id,training,archive,ticket){
    try{
      const data=await api('/api/frontline/'+(training?'training/':'matches/')+encodeURIComponent(id));
      if(!active(ticket))return;
      if(['queued','running','pending'].includes(data.status)){
        if(data.progress){
          const {round,seconds,overtime}=data.progress;
          let status=host.querySelector('.frontline-job');
          if(!status){status=el('p',null,'frontline-job');status.setAttribute('role','status');host.querySelector('.frontline-wait h2').after(status);}
          status.textContent='比赛进行中 · 第 '+round+' 局 · '+(overtime?'加时 ':'')+Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
        }
        poll=setTimeout(()=>watch(id,training,archive,ticket),1200);return;
      }
      if(data.status!=='completed'||!data.result?.rounds?.length)throw Error('比赛暂未产生可观看的回放。');
      const replay=data.result;
      if(!archive && search){
        const names=replay.teams.flatMap(team=>team.slots.map(t=>team.name+' · '+t.name));
        if(!await search.ready(names,-1,{width:900,height:576,replay})||!active(ticket))return;
      }
      search?.stop();search=null;
      const round=Number(new URLSearchParams(location.search).get('round'))||1;
      stopReplay=showFrontlineReplay(host,data,{round,training,archive,audio,director,
        home:()=>navigate('/'),again:()=>start(training,training?{referenceId:id}:{}),back:()=>returnToRecord(id,'frontline')});
    }catch(error){if(active(ticket)){search?.stop();search=null;errorView(error,()=>void open());}}
  }
  function start(training,options={}){
    close();const ticket=visit;
    if(!active(ticket))return;
    const key='arena-frontline-'+owner+'-'+(training?'training':'match');
    let payload;
    try{payload=JSON.parse(sessionStorage.getItem(key));}catch{}
    payload??={requestId:crypto.randomUUID(),...options};
    sessionStorage.setItem(key,JSON.stringify(payload));
    waiting(false);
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
    if(id){const archive=params.get('view')==='history';waiting(archive);await watch(id,training,archive,ticket);return;}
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
        const current=account.activeMatch,score=current.progress;
        actions.append(link('继续观看'+(score?' · 第 '+score.round+' 局'+(score.overtime?'加时':''):''),'/frontline?match='+encodeURIComponent(current.id)));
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
      caption.append(el('strong','攻点与护送'),el('p','五车对五车 · 交换攻守 · 三局两胜'));scene.append(caption);
      brief.append(info,scene);box.append(header,brief);host.replaceChildren(box);
    }catch(error){if(active(ticket))errorView(error,()=>open());}
  }
  matchMedia('(min-width:960px)').addEventListener('change',()=>{if(location.pathname==='/frontline')void open();});
  return {open,close};
}
