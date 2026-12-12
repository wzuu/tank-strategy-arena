import {matchSearch} from './match-search.mjs';
import {polarParticipantLabel} from './match-view.mjs';
import {TALENTS,POLAR_SKINS,polarRules,validateTalents} from './polar-rules.mjs';
import {confirmAction} from './confirm-action.mjs';
import {openPromptTask} from './ai-workflow.mjs';
import {showPolarReplay,paintPolarPreview,polarField} from './polar-replay.mjs';
import {accountProgress,formatPolarAmount as amount} from './account-progress.mjs';

// Path artwork from the approved desktop talent tree.
const paths=[
['M3 17 15 5l4-1-1 4L6 20z M3 10l5-5 M9 21l5-5','M5 8a8 8 0 1 1-1 7 M4 3v6h6 M9 14h6','M4 17h13v3H4z M7 16v-4l4-3 3 2 7-5 1 2-7 6v2','M3 19l7-7m0 0 4-6 5-1-1 5-6 4z M4 8l2-3m11 12 3-1','M4 5v6m4-6v6 M13 7a7 7 0 1 1-5 11 M12 12v4h4','M2 12h19m-4-4 4 4-4 4 M4 7v10','M3 7h8l5 5 5-5m-4 0h4v4 M3 17h7l2-2','M4 8h10v13H4z M6 4h6v4 M16 15l3-3 3 3m-3-3v8','M2 15h8l5-5m-1-4 6-2-2 6 M3 19h5','M4 16l8-8 3 3-8 8z M15 3v4m4-2-2 3m4 2-4 1','M2 14l7-7m-3 10 8-8m-3 11L21 9','M3 16l5 4 6-6 M13 6h7v7m0-7-8 8','M2 17l5-2 5-9 3-2-1 5-5 9-5 2z M12 18l4-2 4-8 2-2v5l-4 8-5 2z'],
['M5 17l7-7 7 7 M5 10l7-7 7 7','M5 6l7 7 7-7 M5 13l7 7 7-7','M4 13a8 8 0 1 1 8 7m-6-11-2 5-3-4','M4 20l12-12m-5 0h5v5 M3 10l5-6','M20 5H9a5 5 0 0 0 0 10h7m-4-4 4 4-4 4','M3 19l7-7 3 2 8-10m-5 0h5v5','M3 13h4l2-5 4 10 2-5h6','M18 7H9l-5 5 5 5h9 M8 12h12','M12 2l8 3v6c0 5-4 8-8 11-5-3-8-6-8-11V5z M8 12h3l2-4 2 6 2-2','M4 20v-6a7 7 0 0 1 7-7h9m-4-4 4 4-4 4','M3 16h5l4-7 3 4 6-9 M3 20h6','M4 18l6-6-6-6 M12 18l6-6-6-6','M12 2l8 3v6c0 5-4 8-8 11-5-3-8-6-8-11V5z M14 5l-4 7h4l-4 7'],
['M4 4v5a8 8 0 0 0 16 0V4h-4v6a4 4 0 0 1-8 0V4z','M12 3v5m-4-1 4 4 4-4 M4 13v6h16v-6','M3 18l6-4 3 2 8-9 M17 5h4v4','M4 8l7-4 7 4-7 4z M4 8v7l5 3m7-3h6m-3-3 3 3-3 3','M10 3a6 6 0 1 0 .1 0 M15 15l6 6','M3 7h10a6 6 0 0 1 0 12m-2-3 3 3 3-3','M3 8h16l-3-3m3 3-3 3 M21 16H5l3-3m-3 3 3 3','M6 21V3l12 2-3 4 3 3-12-2','M3 7l5-3 5 3-5 3z M8 10v5 M13 17h6l-3-4m3 4-3 4','M4 20l8-15 8 15-8-4z','M4 12l8-8 8 8-8 8z M12 8v5m0 3v.1','M3 7h12l-3-3m3 3-3 3 M21 17H9l3-3m-3 3 3 3','M3 10l7-4 7 4-7 4z M3 10v8l7 4 7-4v-8 M10 14v8 M12 4l3-2 7 4v8l-3 2']];

const treeInfo=[
  ['fire','火力','射击 · 装填','#f3b37e'],['body','车体','机动 · 撤离','#8ed3e0'],['tactic','战术','拾取 · 生存','#acd49c']
];
const $=id=>document.getElementById(id);
function el(tag,content,css){
  const e=document.createElement(tag);if(css)e.className=css;if(content!==undefined)e.textContent=content;return e;
}
function action(label,handler,css){
  const b=el('button',label,css);b.type='button';b.onclick=handler;return b;
}
function icon(tree,idx){
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',tree===null?'M12 2v20M3.4 7l17.2 10M3.4 17l17.2-10M8 4l4 3 4-3M8 20l4-3 4 3M3 11l4-2-1-5M21 13l-4 2 1 5M3 13l4 2-1 5M21 11l-4-2 1-5':paths[tree][idx]);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');
  path.setAttribute('stroke-width','1.65');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');svg.append(path);return svg;
}
function field(label,control){const f=el('label',label);f.append(control);return f;}
function selector(entries,value){
  const s=el('select');for(const [v,l] of entries)s.add(new Option(l,v));s.value=value??'';return s;
}
function stylesheet(){const link=el('link');link.rel='stylesheet';link.href='/polar.css';return link;}
const ask=(title,description,accept)=>confirmAction({title,description,accept});
export function isPolarRoute(path){return ['/polar','/talents','/shop'].includes(path);}
const withinDesktop=()=>matchMedia('(min-width:960px)').matches && navigator.userAgentData?.mobile!==true && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

export function polarDesktop({api,state,navigate,returnToRecord,archiveDownload,audio,director,showOffline}){
  const root=$('polarApp').attachShadow({mode:'open'}),content=el('div'),notice=el('p',undefined,'feedback');
  notice.setAttribute('role','status');root.append(stylesheet(),content,notice);
  const commonShop=()=>location.pathname==='/shop'&&['download-credit','rename-card'].includes(new URLSearchParams(location.search).get('item'));
  let account=null,tanks=[],rankedTanks=[],owner=null,seq=0,active='config',pageId=1,draft=null;
  let busy=false,pollTimer=0,stopReplay=null,matchId=null,loadedMatch=null,offlineRead=null,waitingSince=0,search=null;
  const page=()=>account?.pages.find(p=>p.id===pageId);
  let teamTalents;
  const dirty=()=>Boolean(draft && (draft.name!==page()?.name || TALENTS.some(n=>(draft.nodes[n.id]??0)!==(page()?.nodes[n.id]??0))));
  const allowLeave=()=>(!busy || Boolean(search)) && (!dirty() || confirmAction({title:'放弃本页未保存的配点？',description:'离开后将恢复到最近保存的天赋页。',cancel:'继续配点',accept:'放弃修改',discard:true}));
  function close(){seq++;clearTimeout(pollTimer);stopReplay?.();stopReplay=null;search=null;draft=null;account=null;busy=false;content.inert=false;notice.textContent='';}
  function activeVisit(token){return token===seq && state.user?.id===owner && isPolarRoute(location.pathname) && (withinDesktop() || commonShop());}
  function draftPage(){draft={name:page().name,nodes:{...page().nodes},version:page().version};}
  async function open(){
    close();owner=state.user?.id;const token=seq;
    const desktop=withinDesktop(),enabled=desktop||commonShop(),shop=location.pathname==='/shop';
    $('polarApp').hidden=!enabled;$('polarMobile').hidden=enabled;
    if(!owner||!enabled)return;
    matchId=location.pathname==='/polar'?new URLSearchParams(location.search).get('match'):null;loadedMatch=null;
    if(matchId){
      waitingSince=Date.now();active='replay';render();void watch(matchId);return;
    }
    content.textContent=shop?'正在读取商城商品…':'正在读取出战配置…';
    try{
      const [a,t,ranked,frontline]=await Promise.all([api(shop?'/api/account/inventory':'/api/polar/state'),desktop&&location.pathname!=='/talents'?api('/api/polar/collection/tanks'):null,desktop&&shop?api('/api/collection/tanks'):null,
        desktop&&location.pathname==='/talents'&&!teamTalents?api('/api/frontline/rules').catch(()=>null):null]);
      if(!activeVisit(token))return;
      if(frontline?.talents)teamTalents=new Map(frontline.talents.map(t=>[t.id,t]));
      rankedTanks=ranked?.tanks??[];account=a;tanks=t?.tanks??[];if(!shop){pageId=Number(a.config.pageId)||a.pages[0].id;draftPage();}
      active=location.pathname==='/shop'?'shop':location.pathname==='/talents'?'talents':'config';render();
      if(shop&&commonShop()){const id=new URLSearchParams(location.search).get('item');content.querySelector('[data-product='+id+']')?.focus();}
      if(shop)pollTimer=setTimeout(()=>refreshShop(token),10000);
    }catch(e){if(activeVisit(token)){content.replaceChildren(action('重新读取',open));notice.textContent=e.message;}}
  }
  function visibility(){document.body.dataset.polarDesktop=String(withinDesktop());}
  visibility();matchMedia('(min-width:960px)').addEventListener('change',()=>{
    visibility();
    if(isPolarRoute(location.pathname))void open();if(!withinDesktop() && ['polar','frontline'].includes(state.historyType))$('historyFilters').querySelector('[data-type=ranked]').click();
  });
  async function run(job){
    if(busy || !(withinDesktop()||commonShop()))return;
    const token=seq;busy=true;content.inert=true;notice.textContent='';
    try{await job(token);}catch(e){if(activeVisit(token))notice.textContent=e.message;}
    finally{if(activeVisit(token)){busy=false;content.inert=false;}}
  }
  function render(atResult=false){
    stopReplay?.();stopReplay=null;search=null;content.className='view view-'+active;
    $('polarApp').toggleAttribute('data-match',active==='replay');
    if(active==='replay'){content.replaceChildren();replayView(content,atResult);return;}
    const hero=el('header',undefined,'hero'),inner=el('div',undefined,'wrap'),unit=el('div',undefined,'unit');
    unit.append(icon(null));const title=el('div');title.append(el('small','极地大乱斗'),el('h2',{config:'冰原出战',talents:'天赋',shop:'冰原商城'}[active]));
    inner.append(unit,title,accountProgress(account,true));hero.append(inner);
    const wrap=el('div',undefined,'wrap workspace');content.replaceChildren(hero,wrap);
    if(active==='talents')talentView(wrap);
    else if(active==='shop')shopView(wrap);
    else configView(wrap);
  }
  function configView(wrap){
    const grid=el('div',undefined,'briefing'),form=el('form',undefined,'deploy-form');
    const c=account.config;
    const firstValid=tanks.find(t=>t.valid),savedTank=tanks.find(t=>t.id===c.tankId);
    const tank=selector([['','选择大乱斗坦克'],...tanks.map(t=>[t.id,t.name])],savedTank?.id??firstValid?.id);
    const lastPage=c.tankId?c.pageId:Number(sessionStorage.getItem('arena-polar-page-'+owner))||c.pageId;
    const tree=selector(account.pages.map(p=>[p.id,p.name]),account.pages.find(p=>p.id===lastPage)?.id??account.pages[0].id);
    const selected=()=>tanks.find(t=>t.id===tank.value);
    const passive=el('input');passive.type='checkbox';passive.checked=!c.tankId||Boolean(c.passive);
    const passiveLabel=el('label',undefined,'check');passiveLabel.append(passive,'允许被匹配，离线也参赛');
    const heading=el('div',undefined,'deploy-heading');heading.append(el('h3','出战配置'),
      action('管理坦克',()=>navigate('/tanks?mode=polar'),'text-link'));
    const fields=el('div',undefined,'deploy-fields');fields.append(field('大乱斗坦克',tank),field('天赋页',tree));
    const hint=el('p',undefined,'rule');hint.setAttribute('role','status');
    form.append(heading,fields,hint,passiveLabel);
    const cfg=()=>({tankId:tank.value,pageId:Number(tree.value),passive:passive.checked,desktopWidth:window.innerWidth});
    const edited=()=>Object.entries(cfg()).some(([key,val])=>key!=='desktopWidth' && val!==account.config[key]);
    async function save(token){
      if(!selected()?.valid)throw Error('请先在坦克管理为这辆车绑定可用的大乱斗策略。');
      const saved=await api('/api/polar/config','POST',cfg());if(!activeVisit(token))return false;
      account.config=saved;labelLaunch();return true;
    }
    const controls=el('div',undefined,'actions');
    const store=action('保存配置',()=>run(async token=>{if(await save(token))notice.textContent='出战配置已保存。';}),'secondary');
    const formal=action('',()=>run(async token=>{
      const saveFirst=edited() || !account.config.valid;
      beginWaiting();
      try{
        if(saveFirst && !await save(token))return;
        await startMatch(token,false);
      }catch(error){
        if(activeVisit(token)){active='config';render();}throw error;
      }
    }),'save');
    formal.setAttribute('data-battle-start','');formal.setAttribute('data-check-intake','');
    function labelLaunch(){
      const prefix=edited()||!account.config.valid?'保存并':'';
      formal.textContent=prefix+'开始匹配';
      formal.disabled=store.disabled=!selected()?.valid;
      hint.textContent=tank.value&&!selected()?.valid?'此坦克尚无有效策略，请前往坦克管理绑定。':
        !tanks.length?'先在坦克管理创建大乱斗坦克并绑定策略。':'';
    }
    form.onchange=labelLaunch;labelLaunch();controls.append(formal,store);form.append(controls);
    form.onsubmit=e=>e.preventDefault();
    const detail=el('details',undefined,'brief-rules');detail.append(el('summary','赛制与收益'),
      el('p','每车 10 条命，每命 3 血。阵亡后还有余命，5 秒后复活。血包可恢复当前生命。'),
      el('p',polarRules.phases[2]),
      el('p','主动匹配获得全额金币和经验，被动参赛获得半额。'));
    const scene=el('div',undefined,'deploy-scene'),caption=el('div',undefined,'scene-caption');
    caption.append(el('strong','冰原生存战'),el('p','6 辆坦克　/　10 条命　/　4 分钟'));scene.append(caption);
    form.append(detail);grid.append(form,scene);wrap.append(grid);
  }
  function beginWaiting(){
    active='replay';matchId=null;loadedMatch=null;waitingSince=Date.now();render();content.inert=false;
  }
  function openCreated(created){
    loadedMatch=null;matchId=created.id;active='replay';
    const url=new URL(location.href);url.searchParams.delete('view');url.searchParams.set('match',matchId);history.replaceState(history.state,'',url);if(!search)render();
  }
  async function startMatch(token,training){
    notice.textContent='';
    const mode=training?'training':'matches',key='arena-polar-'+owner+'-'+(training?'training':'match');
    let requestId=sessionStorage.getItem(key);
    if(!requestId){requestId=crypto.randomUUID();sessionStorage.setItem(key,requestId);}
    let created;
    try{created=await api('/api/polar/'+mode,'POST',{requestId,desktopWidth:window.innerWidth});}
    catch(e){if(e.status>=400 && e.status<500 && e.status!==429)sessionStorage.removeItem(key);throw e;}
    sessionStorage.removeItem(key);if(activeVisit(token)){openCreated(created);await watch(matchId);}
  }
  async function watch(id){
    clearTimeout(pollTimer);const token=seq;notice.textContent='';
    search?.lock();
    try{
      const data=await api('/api/polar/matches/'+encodeURIComponent(id)+'?view=battle');if(!activeVisit(token)||id!==matchId)return;
      if(data.frames?.length && search && !new URLSearchParams(location.search).has('view')){
        const {round,colors}=polarField(data);
        const entered=await search.ready(data.participants.map(polarParticipantLabel),data.slot,round,colors);
        if(!entered || !activeVisit(token) || id!==matchId)return;
      }
      loadedMatch=data;
      if(['pending','queued','running'].includes(data.status))pollTimer=setTimeout(()=>watch(id),1500);
      else render();
    }catch(e){
      if(activeVisit(token)&&id===matchId){
        loadedMatch={id,status:'unavailable'};render();
        notice.replaceChildren(document.createTextNode(e.message+' '),action('重试',()=>{loadedMatch=null;render();void watch(id);}));
      }
    }
  }
  function replayView(wrap,atResult){
    const host=el('section',undefined,'replay'),archive=Boolean(matchId) && new URLSearchParams(location.search).get('view')==='history';
    const back=()=>archive?returnToRecord(matchId):navigate('/');
    let archiveNav;
    if(archive){
      const nav=el('nav',undefined,'archive-actions');
      nav.append(action('返回本场详情',back,'archive-button'));
      if(loadedMatch?.frames?.length && loadedMatch.mode==='polar'){
        nav.append(action('下载',()=>{
          const {round,names,colors}=polarField(loadedMatch);
          const clip={players:names,colors,rounds:[{...round,events:loadedMatch.effects,sounds:loadedMatch.sounds}]};
          archiveDownload({user:owner,matchId,round:1,polar:true,clip});
        },'archive-button'));
      }
      wrap.append(nav);archiveNav=nav;
    }
    if(loadedMatch?.id===matchId && loadedMatch.frames?.length){
      const actions=el('div',undefined,'actions');
      actions.append(action('返回首页',()=>navigate('/')));
      const training=loadedMatch.mode==='polar-training';
      const again=action('再来一局',()=>run(async token=>{
        const previous=loadedMatch;
        beginWaiting();
        try{await startMatch(token,training);}
        catch(error){
          if(activeVisit(token)){
            loadedMatch=previous;matchId=previous.id;render(true);
            notice.replaceChildren(document.createTextNode(error.message+' '),action('出战配置',()=>navigate('/polar')));
          }
        }
      }),'save');
      again.setAttribute('data-battle-start','');again.setAttribute('data-check-intake','');actions.append(again);
      stopReplay=showPolarReplay(host,loadedMatch,{actions,atResult,audio,director,archiveNav});
    }else{
      const status=loadedMatch?.status,failed=['failed','invalid','unavailable'].includes(status);
      const waiting=el('div',undefined,'ice-wait match-search-panel');
      const label=el('h2',failed?(status==='unavailable'?'对局暂时无法读取':'本场对局未能开始'):archive?'正在载入对局':'正在准备战场');
      label.setAttribute('aria-live','polite');waiting.append(label);
      if(!failed){
        search=matchSearch(waitingSince,()=>navigate('/'),{archive});waiting.append(search.element);stopReplay=search.stop;
      }else if(!archive)waiting.append(action('返回首页',back));
      host.append(waiting);
    }
    wrap.append(host);
  }
  function talentView(wrap){
    const current=page(),top=el('div',undefined,'top'),pages=el('nav',undefined,'pages'),budget=el('div',undefined,'budget');
    pages.setAttribute('aria-label','天赋页');
    for(const p of account.pages){
      const b=action('',async()=>{if(p.id===pageId || !await allowLeave())return;pageId=p.id;draftPage();notice.textContent='';render();},p.id===pageId?'active':'');
      b.textContent=String(p.id).padStart(2,'0');b.setAttribute('aria-pressed',String(p.id===pageId));pages.append(b);
    }
    const free=account.level-Object.values(draft.nodes).reduce((a,b)=>a+b,0);
    budget.append(el('span','剩余点数'),el('b',free),' / '+account.level);
    const rename=el('input');rename.value=draft.name;
    const nameError=()=>!draft.name.trim()?'请输入天赋页名称。':[...draft.name.trim()].length>15 && draft.name!==current.name?'天赋页名称最多 15 个字。':'';
    rename.oninput=()=>{draft.name=rename.value;rename.setCustomValidity(nameError());};
    top.append(pages,field('第 '+String(pageId).padStart(2,'0')+' 页名称',rename),budget);
    const trees=el('div',undefined,'trees'),tooltip=el('div',undefined,'talent-tip');
    tooltip.hidden=true;tooltip.id='talentTooltip';tooltip.setAttribute('role','tooltip');
    for(const [i,[key,title,caption]] of treeInfo.entries()){
      const nodes=TALENTS.filter(n=>n.tree===key),tree=el('section',undefined,'tree b'+i);
      const header=el('div',undefined,'th'),heading=el('div');heading.append(el('h2',title),el('small',caption));
      header.append(icon(i,12),heading,el('span',nodes.reduce((a,n)=>a+(draft.nodes[n.id]??0),0),'tcount'));tree.append(header);
      let before=0;
      for(let tier=1;tier<=6;tier++){
        const threshold=(tier-1)*4,row=el('div',undefined,'tier'),gate=el('div',undefined,'gate'),items=el('div',undefined,'nodes');
        gate.append(el('em',threshold));let invested=0;
        for(const n of nodes.filter(n=>n.tier===tier)){
          const rank=draft.nodes[n.id]??0;invested+=rank;
          const locked=before<threshold?'本系前层需 '+threshold+' 点，当前 '+before+' 点。':'';
          const effect=r=>!r?'尚未生效':n.perRank?n.description.replace(/每级(增加|缩短) [0-9]+%/,(_,verb)=>verb+' '+(n.perRank*r)+'%'):n.description;
          const b=action('',()=>change(1),'node');b.dataset.node=n.id;
          function show(){
            const status=locked|| (rank>=n.max?'节点已点满。':!free?'本页点数已用完。':'');
            tooltip.replaceChildren(el('strong',n.name+' · '+rank+'/'+n.max),el('p','大乱斗当前效果 · '+effect(rank)),el('p','下一级 · '+(rank===n.max?'已达满级':effect(rank+1))));
            const team=teamTalents?.get(n.id);
            if(team){
              const name=team.description.startsWith(team.name)?'':team.name+' · ';
              tooltip.append(el('p','极地战线 · '+name+team.description+(team.inactiveReason??'')));
            }
            if(status)tooltip.append(el('small',status));
            tooltip.hidden=false;b.setAttribute('aria-describedby',tooltip.id);
            const box=b.getBoundingClientRect(),tip=tooltip.getBoundingClientRect(),margin=8;
            tooltip.style.left=Math.max(margin,Math.min(box.left+(box.width-tip.width)/2,innerWidth-tip.width-margin))+'px';
            tooltip.style.top=Math.max(margin,box.bottom+tip.height+margin<innerHeight?box.bottom+4:box.top-tip.height-4)+'px';
          }
          function hide(){b.removeAttribute('aria-describedby');tooltip.hidden=true;}
          function change(delta){
            const value=rank+delta,next={...draft.nodes};if(value>0)next[n.id]=value;else delete next[n.id];
            const error=delta>0?(rank===n.max?'节点已点满。':locked||(!free?'本页点数已用完。':'')):(!rank?'此节点尚未投入点数。':'');
            const reason=error||validateTalents(next,account.level);
            if(reason){notice.textContent=reason;show();return;}
            draft.nodes=next;notice.textContent='';render();content.querySelector('[data-node="'+n.id+'"]').focus({preventScroll:true});
          }
          b.oncontextmenu=e=>{e.preventDefault();change(-1);};
          b.onkeydown=e=>{if(e.key==='Escape')hide();if(e.key==='-'||e.key==='Delete'){e.preventDefault();change(-1);}};
          b.onpointerenter=b.onfocus=show;b.onpointerleave=b.onblur=hide;
          b.classList.toggle('lock',Boolean(locked));b.classList.toggle('cap',rank>0);b.classList.toggle('ult',tier===6);
          b.setAttribute('aria-label',n.name+' '+rank+'/'+n.max);
          const art=el('span',undefined,'icon');art.append(icon(i,nodes.indexOf(n)),el('span',rank+'/'+n.max,'points'));
          b.append(art,el('span',n.name,'nk'));items.append(b);
        }
        before+=invested;row.append(gate,items);tree.append(row);
      }
      trees.append(tree);
    }
    const save=()=>run(async token=>{
      if(nameError()){rename.reportValidity();throw Error(nameError());}
      let saved;
      try{saved=await api('/api/polar/pages/'+pageId,'PATCH',{...draft,desktopWidth:window.innerWidth});}
      catch(e){if(e.status===409 && activeVisit(token)){
        const latest=await api('/api/polar/state');if(!activeVisit(token))return;account=latest;
        if(await ask('当前页已被其他编辑器修改','重新载入可查看最新配点。如要保留草稿，请先记录所需的修改。','重新载入')){
          draftPage();render();
        }
      }throw e;}
      if(!activeVisit(token))return;sessionStorage.setItem('arena-polar-page-'+owner,String(current.id));account.pages=account.pages.map(p=>p.id===current.id?saved:p);draftPage();render();notice.textContent='已保存「'+saved.name+'」。';
    });
    const minor=el('div',undefined,'minor');
    minor.append(action('重置本页',async()=>{if(await ask('重置「'+draft.name+'」？','将收回本页全部点数，保存后生效。','收回点数')){draft.nodes={};render();}}),
      action('撤销未保存修改',()=>{draftPage();render();notice.textContent='已恢复已保存的配置。';}));
    const controls=el('footer',undefined,'talent-actions');
    controls.append(el('small','左键加点 · 右键减点'),minor,action('AI 配点',()=>openPromptTask('请调整极地大乱斗第 '+pageId+' 页「'+draft.name+'」，保留其他页。','polar'),'ai'),action('保存当前页',save,'save'));
    wrap.append(top,trees,controls,tooltip);
  }
  // Refresh ownership and funds even when none of the prices have changed.
  function syncShop(next){
    const changed=['coins','xp','renameCards','downloadCredits'].some(key=>account[key]!==next[key])||
      account.ownedSkins.join()!==next.ownedSkins.join()||account.pageIds.join()!==next.pageIds.join()||
      Object.keys({...account.prices,...next.prices}).some(id=>account.prices[id]!==next.prices[id]);
    account=next;
    if(!changed)return;
    const top=content.querySelector('.shop-grid').scrollTop;
    render();content.querySelector('.shop-grid').scrollTop=top;
  }
  async function refreshShop(token){
    if(!activeVisit(token)||active!=='shop')return;
    try{
      if(document.hidden||busy)return;
      const previous=account,next=await api('/api/account/inventory');
      if(activeVisit(token)&&!busy&&account===previous)syncShop(next);
    }catch{/* A purchase also reads the offer immediately before confirmation. */}
    finally{if(activeVisit(token)&&active==='shop')pollTimer=setTimeout(()=>refreshShop(token),10000);}
  }
  function shopView(wrap){
    const list=el('div',undefined,'shop-grid');
    const prices=account.prices;
    const params=new URLSearchParams(location.search);
    const requested=params.get('returnTo');let back=null;
    if(requested?.startsWith('/')){const u=new URL(requested,location.origin);if(u.origin===location.origin && ['/account','/tanks','/history','/polar','/simulation','/'].includes(u.pathname))back=u.pathname+u.search+u.hash;}
    async function buy(kind,skinId){
      const common=['rename-card','download-credit'].includes(kind);
      const product=skinId??kind,oldTop=list.scrollTop,visit=seq;
      await run(async token=>{
        const next=await api('/api/account/inventory');
        if(!activeVisit(token))return;
        const expectedPrice=next.prices[product],changed=expectedPrice!==prices[product];
        syncShop(next);
        if(!expectedPrice)throw Error('商品已下架。');
        if(kind==='skin'&&next.ownedSkins.includes(skinId))throw Error('已拥有该皮肤。');
        if(kind==='page'&&next.pageIds.length>=polarRules.pageLimit)throw Error('已达 '+polarRules.pageLimit+' 页上限。');
        if(next.coins<expectedPrice)throw Error((changed?'商品价格已调整为 ':'本次购买需要 ')+amount(expectedPrice)+' 金币，余额不足。');
        const label={page:'天赋页',skin:POLAR_SKINS.find(s=>s.id===skinId)?.name,'rename-card':'改名卡','download-credit':'回放下载次数'}[kind];
        const description=(changed?'商品价格已调整。':'')+'本次将使用 '+amount(expectedPrice)+' 金币。';
        if(!await ask('确认购买'+label+'？',description,'确认购买')||!activeVisit(token))return;
        const targetPage=kind==='page'?Array.from({length:polarRules.pageLimit},(_,i)=>i+1).find(id=>!next.pageIds.includes(id)):undefined;
        const key='arena-polar-purchase-'+owner+'-'+(common?kind:skinId??'page-'+targetPage);
        let id=sessionStorage.getItem(key);if(!id){id=crypto.randomUUID();sessionStorage.setItem(key,id);}
        let updated;
        try{
          updated=common?await api('/api/shop/'+(kind==='rename-card'?'rename-cards':'downloads'),'POST',{requestId:id,expectedPrice})
            :await api('/api/polar/shop','POST',{kind,skinId,pageId:targetPage,requestId:id,expectedPrice,desktopWidth:window.innerWidth});
        }catch(e){
          if(e.status>=400&&e.status<500&&e.status!==429)sessionStorage.removeItem(key);
          if(e.status===409){
            const fresh=await api('/api/account/inventory').catch(()=>null);
            if(fresh&&activeVisit(token))syncShop(fresh);
          }
          throw e;
        }
        sessionStorage.removeItem(key);if(!activeVisit(token))return;
        syncShop(common?updated:{...next,coins:updated.coins,xp:updated.xp,ownedSkins:updated.ownedSkins,pageIds:updated.pages.map(p=>p.id)});
        notice.textContent='购买成功，余额 '+amount(account.coins)+' 金币。';
      });
      if(!activeVisit(visit)||active!=='shop'||list.isConnected)return;
      const grid=content.querySelector('.shop-grid'),card=[...grid.children].find(c=>c.dataset.product===product);
      grid.scrollTop=oldTop;
      (card?.querySelector('button:enabled')??card??grid).focus({preventScroll:true});
    }
    function purchase(kind,skinId){
      const price=prices[skinId??kind],b=action('购买 · '+amount(price)+' 金币',()=>buy(kind,skinId));
      if(kind==='page'&&account.pageIds.length>=polarRules.pageLimit)b.title='已达 '+polarRules.pageLimit+' 页上限';
      else if(account.coins<price)b.title='余额不足，需要 '+amount(price)+' 金币。';
      b.disabled=Boolean(b.title);
      return b;
    }
    for(const [kind,label,description,stock,artIndex] of [
      ['rename-card','改名卡','修改一次已命名的玩家昵称或坦克名称。','持有改名卡 '+(account.renameCards??0)+' 张',2],
      ['download-credit','回放下载次数','增加一次永久下载额度，每日免费额度优先使用。','持有 '+(account.downloadCredits??0)+' 次永久额度',1]]){
      const targeted=params.get('item')===kind;
      if(!prices[kind]){
        if(targeted){
          const unavailable=el('section',undefined,'shop-unavailable');
          unavailable.append(el('strong',label+' · 商品已下架。'));
          if(back)unavailable.append(action(kind==='rename-card'?'返回改名':'返回回放',()=>navigate(back)));
          list.append(unavailable);
        }
        continue;
      }
      const card=el('article',undefined,'product');card.dataset.product=kind;card.tabIndex=-1;
      const art=el('div',undefined,'talent-page-art'),leaf=el('span');leaf.append(icon(2,artIndex));art.append(leaf);
      card.append(art,el('h3',label),el('p',description),el('small',stock),purchase(kind));
      if(back&&params.get('item')===kind)card.append(action(kind==='rename-card'?'返回改名':'返回回放',()=>navigate(back)));
      list.append(card);
    }
    list.tabIndex=0;list.setAttribute('role','region');list.setAttribute('aria-label','商城商品');wrap.append(list);
    const desktop=withinDesktop();
    if(desktop)for(const s of POLAR_SKINS){
      if(!prices[s.id])continue;
      const card=el('article',undefined,'product'),art=el('canvas');card.dataset.product=s.id;card.tabIndex=-1;art.width=200;art.height=90;art.setAttribute('aria-label',s.name+'车体与弹效预览');
      paintPolarPreview(art,s.id);card.append(art,el('h3',s.name),el('p',s.description+'。排位与大乱斗通用。'));
      if(account.ownedSkins.includes(s.id)){
        const equipped=[...rankedTanks.filter(t=>t.skin===s.id).map(t=>'排位 · '+t.name),
          ...tanks.filter(t=>t.skin===s.id).map(t=>'大乱斗 · '+t.name)];
        card.append(el('small',equipped.length?'已装备 · '+equipped.join('、'):'已拥有'),action('排位坦克',()=>navigate('/tanks')),action('大乱斗坦克',()=>navigate('/tanks?mode=polar')));
      }else card.append(purchase('skin',s.id));
      list.append(card);
    }
    if(!desktop||!prices.page){
      if(!list.childElementCount)list.append(el('p','暂无上架商品。','shop-unavailable'));
      return;
    }
    const extra=el('article',undefined,'product talent-page-product'),b=purchase('page');
    extra.dataset.product='page';extra.tabIndex=-1;
    const art=el('div',undefined,'talent-page-art');art.setAttribute('aria-hidden','true');
    const leaf=el('span');leaf.append(icon(null));art.append(leaf);
    extra.append(art,el('h3','额外天赋页'),el('p','独立保存一套天赋配置，每场选择一页出战。'),el('small','已拥有 '+account.pageIds.length+' / '+polarRules.pageLimit+' 页'),b);
    if(list.querySelector('.shop-unavailable'))list.querySelector('.shop-unavailable').after(extra);
    else list.prepend(extra);
  }
  let offlineOwner=null,heldSummary=null;
  function renderOffline(user){
    if(offlineOwner!==user){offlineOwner=user;heldSummary=null;showOffline(null);}
    if(heldSummary && location.pathname==='/')showOffline(heldSummary);
  }
  async function offline(){
    const user=state.user?.id;renderOffline(user);
    if(!user || !withinDesktop() || offlineRead)return;
    const present=()=>state.user?.id===user && location.pathname==='/' && withinDesktop();
    offlineRead=api('/api/polar/offline');
    try{
      const {unread}=await offlineRead;if(!unread||!present())return;
      const r=await api('/api/polar/offline','POST',{desktopWidth:window.innerWidth});
      if(r.games && state.user?.id===user){heldSummary={...r,coins:amount(r.coins),xp:amount(r.xp)};renderOffline(user);}
    }catch{/* Retry an unavailable summary on the next lobby visit. */}
    finally{offlineRead=null;if(state.user?.id!==user && location.pathname==='/')void offline();}
  }
  return {open,close,allowLeave,offline,renderOffline};
}
