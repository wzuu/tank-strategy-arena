import {skinNames} from './skins.mjs';
import {strategyIdentity} from './strategy-label.mjs';
import {openPromptTask} from './ai-workflow.mjs';
import {markup,symbols} from './crown-view.mjs';
import {accountProgress} from './account-progress.mjs';
export function crownLobby({api,state,navigate,startRank,startSim,login,dismissSetup}){
  const host=document.getElementById('crown'),root=host.attachShadow({mode:'open'});
  root.innerHTML='<link rel="stylesheet" href="/crown.css"><link rel="stylesheet" href="/strategy-style.css">'+symbols+markup;
  const q=s=>root.querySelector(s),qa=s=>root.querySelectorAll(s);
  const hint=document.createElement('div');hint.id='compatibility';hint.hidden=true;
  const dismiss=document.createElement('button');dismiss.textContent='知道了';hint.append(document.createElement('span'),dismiss);q('.showcase').append(hint);
  const tutorial=document.createElement('button');tutorial.className='setup-link';tutorial.textContent='新手配置';tutorial.onclick=()=>go('/setup');q('.profile').append(tutorial);
  const invite=document.createElement('div');invite.className='setup-prompt';invite.hidden=true;
  const begin=document.createElement('button'),skip=document.createElement('button'),status=document.createElement('span');
  begin.textContent='配置我的第一辆坦克';begin.onclick=()=>go('/setup');skip.textContent='跳过';
  skip.onclick=()=>dismissSetup().catch(e=>{status.textContent=e.message;});invite.append(begin,skip,status);q('.armory').prepend(invite);
  const initials=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
  const slides=[['dawn','熔金曙光'],['frost','霜境前哨'],['forge','赤炉之心']];
  let i=0,mode='rank',page='',battle=false;
  function slide(n){i=(n+3)%3;q('#art').src='/art-'+slides[i][0]+'.webp';q('#art').alt=q('#artname').textContent=slides[i][1];qa('[data-slide]').forEach((b,j)=>b.setAttribute('aria-pressed',j===i));}
  function select(value){mode=value;qa('[data-choice]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.choice===mode));q('#confirm b').textContent=mode==='rank'?'开始排位':mode==='frontline'?'进入极地战线':mode==='polar'?'进入极地大乱斗':'开始模拟对战';}
  function syncManagementLinks(){
    const path=location.pathname;
    const polar=['/polar','/shop','/talents'].includes(path) ||
      (['/tanks','/workbench'].includes(path) && new URLSearchParams(location.search).get('mode')==='polar');
    const frontline=path==='/frontline' || (['/tanks','/workbench'].includes(path) && new URLSearchParams(location.search).get('mode')==='frontline');
    for(const link of qa('[data-nav=strategy],[data-nav=tanks]'))link.search=frontline?'?mode=frontline':polar?'?mode=polar':'';
  }
  const progressSlot=q('.profile-progress'),desktop=matchMedia('(min-width:960px)');
  let progressOwner=null,progressRead=0;
  function syncProgress(home,refresh=false){
    const user=home && desktop.matches?state.user?.id:null;
    if(user===progressOwner && !refresh)return;
    const read=++progressRead,changed=user!==progressOwner;
    progressOwner=user;
    if(changed)progressSlot.replaceChildren(accountProgress(null));
    if(!user)return;
    api('/api/account/inventory','GET',undefined,AbortSignal.timeout(12000)).then(account=>{
      if(read===progressRead && state.user?.id===user)progressSlot.replaceChildren(accountProgress(account));
    }).catch(()=>{/* The next visit or visible tab refresh retries the balance. */});
  }
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden && (page==='/' || page==='/modes') && !battle)syncProgress(true,true);
  });
  function render(path=page){
    syncManagementLinks();
    const polarOption=q('[data-choice=polar]');polarOption.hidden=document.body.dataset.polarDesktop==='false';
    for(const link of qa('[data-polar-nav]'))link.hidden=polarOption.hidden;
    q('[data-choice=frontline]').hidden=polarOption.hidden;
    if(polarOption.hidden && ['polar','frontline'].includes(mode))select('rank');
    page=path;invite.hidden=!state.onboarding;
    const home=page==='/'&&!battle,modes=page==='/modes';
    syncProgress(home||modes);
    host.toggleAttribute('compact',!home&&!modes);
    document.body.classList.toggle('crown-home',home||modes);
    q('#home').hidden=!home;q('#standings').hidden=!home;q('#modes').hidden=!modes;
    q('#launch').toggleAttribute('data-battle-start',home);q('#launch').classList.toggle('returning',!home);q('#launch b').textContent=home?'开始游戏':'返回大厅';
    for(const link of qa('.command-nav nav a')){
      if(link.pathname===page)link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    const t=state.loadout?.tank,v=state.loadout?.version;
    const nickname=state.user?.nickname?.trim() || '登录';
    const initial=initials?.segment(nickname).containing(0).segment??Array.from(nickname)[0];
    btn.textContent=initial.toUpperCase();
    btn.setAttribute('aria-label','账号设置 · '+nickname);
    q('#profileName').textContent=nickname;
    q('.profile h2').textContent=state.user?.nickname??'游客';
    q('.ready').textContent=v?'就绪':'待整备';q('.load-field strong').textContent=t?.name??'未选择坦克';
    const strategy=q('.load-strategy');
    if(v)strategy.replaceChildren(...strategyIdentity(v.file_name||v.version_name||'出战策略',v.style??(v.file_name?'均衡型':null)));
    else strategy.textContent='未绑定';
    const skin=t?.skin;
    let image=q('.veh-case img');
    if(skin){if(!image){image=document.createElement('img');q('.veh-case').append(image);}image.src='/art-'+skin+'.webp';image.alt=skinNames[skin]??'';}else image?.remove();
    const hint=q('#compatibility'),mobileHint=document.getElementById('mobileRulesChange');
    if(state.user&&state.loadout&&state.rules) {
      const marker='arena-rules:'+state.user.id;
      const current=[state.rules.version,state.rules.rankingMode,state.rules.compatibleVersions].join(':');
      let seen=false;try{seen=localStorage.getItem(marker)===current;}catch{}
      hint.hidden=seen;
      if(!seen){
        const strategy=state.loadout.version?.strategy;
        const explicit=/(?:other1|other2)/.test(JSON.stringify(strategy));
        hint.firstChild.textContent='排位已从双人改为三人，接受 v1 和 v2 策略。'+(v?'当前策略可出战，'+(explicit?'指定目标沿固定槽位选择，目标出局后跳过依赖它的规则。':'默认选择最近的存活敌方。'):'请在坦克管理绑定通过当前校验的策略。')+'可在模拟对战中查看实际表现。';
        hint.lastChild.onclick=()=>{try{localStorage.setItem(marker,current);}catch{}hint.hidden=true;mobileHint.hidden=true;};
      }
    }else hint.hidden=true;
    mobileHint.hidden=hint.hidden;mobileHint.firstElementChild.textContent=hint.firstChild.textContent;mobileHint.lastElementChild.onclick=hint.lastChild.onclick;
    const rows=state.crownBoard??[],first=rows[0];
    q('.champion strong').textContent=first?.tank_name??'暂无上榜选手';q('.champion b').textContent=first?.points??'—';
    q('.board').replaceChildren(...rows.slice(1).map(r=>{const li=document.createElement('li');for(const [tag,value] of [['em',r.rank],['span',r.tank_name],['b',r.points]]){const el=document.createElement(tag);el.textContent=value;li.append(el);}return li;}));
    q('.champion small').textContent=first?'第 '+first.rank+' 名':'';
    const nums=qa('.personal-numbers strong');nums[0].textContent=state.standing?.rank??'未定级';nums[1].textContent=state.standing?.points??'—';
  }
  function go(path){return navigate(path);}
  q('#launch').onclick=()=>go(page==='/'&&!battle?'/modes':'/');
  for(const [s,path] of [['.titlemark','/'],['[data-nav=leaderboard]','/leaderboard'],['.gear-link','/tanks'],['[data-nav=history]','/history'],['[data-nav=talents]','/talents'],['[data-nav=shop]','/shop']])q(s).onclick=e=>{e.preventDefault();go(path);};
  for(const link of qa('[data-nav=strategy],[data-nav=tanks]')){
    link.onfocus=link.onpointerenter=syncManagementLinks;
    link.onclick=e=>{
      syncManagementLinks();
      if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
      e.preventDefault();go(link.pathname+link.search);
    };
  }
  q('#prev').onclick=()=>slide(i-1);q('#next').onclick=()=>slide(i+1);
  qa('[data-slide]').forEach(b=>b.onclick=()=>slide(+b.dataset.slide));
  qa('[data-choice]').forEach(b=>b.onclick=()=>select(b.dataset.choice));
  q('#confirm').onclick=()=>{if(['frontline','polar'].includes(mode)){go('/'+mode);return;}if(mode==='sim'){go('/simulation');startSim();return;}navigate('/battle');battle=true;render('/');if(!state.user){login();return;}startRank();};
  const btn=q('#profileButton');btn.onclick=()=>document.getElementById('sessionLink').click();
  const copy=document.createElement('button');copy.textContent='复制 AI 提示词';copy.className='gear-link';
  copy.onclick=()=>openPromptTask();
  q('.gear-link').before(copy);
  matchMedia('(min-width:960px)').addEventListener('change',()=>render());
  return {render,offline(summary){const el=q('.offline-reward');el.hidden=!summary?.games;el.textContent=summary?.games?'离线参赛 '+summary.games+' 场 · 获得 '+summary.coins+' 金币、'+summary.xp+' 经验':'';},route(path){battle=path==='/battle';render(battle?'/':path);},showBattle(){battle=true;render();}};
}
