import {confirmAction} from './confirm-action.mjs';
import {schedulePanel} from './manage-schedule.mjs';
import {cdkPanel} from './manage-cdks.mjs';
const $=id=>document.getElementById(id),feedback=s=>{$('feedback').textContent=s;};
let current=null,offset=0,query='',session=false,loading=false,listVersion=0,detailVersion=0,pendingAction=null;
async function api(path,body){
  const r=await fetch('/api/operator/'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  const data=await r.json();
  if(!r.ok){if(r.status===401)display(false);throw Error(data.error||'操作失败');}
  return data;
}
function display(active){
  session=active;$('desk').hidden=!active;$('logout').hidden=!active;$('login').hidden=active;
  if(!active){current=null;pendingAction=null;detailVersion++;listVersion++;productVersion++;$('productRows').replaceChildren();$('detail').replaceChildren();$('list').replaceChildren();cdks.reset();$('login').reset();$('login').elements.username.focus();}
}
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function button(text,fn,cls){const b=node('button',text,cls);b.type='button';b.onclick=()=>safe(fn);return b;}
async function safe(fn){try{await fn();}catch(e){feedback(e.message);}}
const matchSwitches=document.querySelectorAll('[data-match-mode]');
for(const control of matchSwitches)control.onclick=()=>safe(async()=>{
  const mode=control.dataset.matchMode,enabled=control.getAttribute('aria-checked')!=='true';
  const name=$(control.getAttribute('aria-labelledby')).textContent;
  const accept=enabled?'确认开放':'确认关闭';
  if(!await confirmAction({title:(enabled?'开放':'关闭')+name+'的 AI 参赛？',accept,
    description:enabled?'获授权的 AI 可发起正式比赛，正常记录战绩和奖励。':'停止接受此模式的 AI 正式开赛请求。已受理的比赛会继续。'}))return;
  control.disabled=true;
  try{
    activity(await api('intake/ai-matches',{mode,enabled}));
    feedback(name+' AI 参赛已'+(enabled?'开放':'关闭')+'。');
  }finally{control.disabled=false;}
});
function activity(s){
  for(const control of matchSwitches){
    const enabled=s.aiMatches[control.dataset.matchMode];
    control.setAttribute('aria-checked',String(enabled));
    control.textContent=enabled?'已开放':'已关闭';
  }
  schedules.status(s);
  $('state').textContent=!s.operational?'发布维护中':s.open?'开放开赛':'暂停开赛';
  let total=0;$('jobs').replaceChildren();
  for(const [k,label] of [['ranked','正式排位'],['polar','极地正式场与试跑'],['frontline','极地战线正式场与试跑'],['practice','即时练习'],['simulations','后台模拟'],['debug','策略调试']]){
    total+=s[k];const row=node('div',undefined,'line');row.append(node('span',label),node('b',s[k]));$('jobs').append(row);
  }
  $('total').textContent=total;$('drain').textContent=s.open&&s.operational?'当前接受新比赛。':total?'已停止开赛，已有对局正在完成。':'已停止开赛，现有对局均已完成。';
}
async function enter(){
  const s=await api('intake');display(true);activity(s);
  schedules.load(s);
  if(!$('cdk').hidden)await cdks.batches();
  if(!$('products').hidden)await products();
}
$('login').onsubmit=e=>{e.preventDefault();safe(async()=>{
  const form=e.currentTarget??$('login');await api('login',Object.fromEntries(new FormData(form)));form.reset();feedback('');await enter();
});};
$('logout').onclick=()=>safe(async()=>{await api('logout',{});display(false);feedback('已退出后台。');});
const schedules=schedulePanel({api,safe,activity,feedback});
setInterval(()=>{if(session&&!document.hidden&&!$('maintenance').hidden)safe(async()=>activity(await api('intake')));},5000);
const status=u=>u.status==='banned'?'已封禁，直至解封':u.status==='frozen'?'冻结至 '+new Date(u.until).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）':'正常';
async function list(){
  const version=++listVersion,data=await api('players?'+new URLSearchParams({q:query,offset}));if(version!==listVersion)return;
  $('list').replaceChildren();for(const u of data.players){const b=button('',()=>select(u.id),'player');b.append(node('strong',u.nickname),node('small',[u.username,status(u)].filter(Boolean).join(' · ')));$('list').append(b);}
  if(!data.players.length)$('list').append(node('p','没有找到账号。'));$('prev').disabled=offset===0;$('next').disabled=!data.more;
}
async function select(id){const v=++detailVersion;current=null;$('detail').replaceChildren(node('p','正在读取账号…'));const u=await api('players/'+id);if(v===detailVersion)render(u);}
$('search').onsubmit=e=>{e.preventDefault();query=$('search').elements.q.value.trim();offset=0;safe(list);};
$('prev').onclick=()=>{offset=Math.max(0,offset-30);safe(list);};$('next').onclick=()=>{offset+=30;safe(list);};
for(const tab of document.querySelectorAll('[data-tab]'))tab.onclick=()=>{
  for(const b of document.querySelectorAll('[data-tab]')){
    const on=b===tab;$(b.dataset.tab).hidden=!on;b.setAttribute('aria-pressed',String(on));
  }
  feedback('');
  if(tab.dataset.tab==='accounts')safe(list);
  if(tab.dataset.tab==='products')safe(products);
  if(tab.dataset.tab==='cdk')safe(cdks.batches);
};
let productVersion=0;
async function products(){
  const version=++productVersion,rows=$('productRows');
  rows.replaceChildren();$('listedCount').textContent='正在读取…';
  const {products:items}=await api('products');
  if(!session||version!==productVersion)return;
  const types={skin:'皮肤',page:'天赋页','rename-card':'改名卡','download-credit':'下载次数'};
  const count=()=>{$('listedCount').textContent='已上架 '+items.filter(i=>i.listed).length+' / '+items.length;};
  count();
  for(const item of items){
    const row=rows.insertRow(),name=node('th',item.name);
    name.scope='row';row.append(name);row.insertCell().textContent=types[item.kind];
    const price=node('input'),listing=node('select'),status=node('small');
    price.type='number';price.min='1';price.max='1000000000';price.required=true;price.inputMode='numeric';
    price.setAttribute('aria-label',item.name+'金币单价');
    listing.setAttribute('aria-label',item.name+'上架状态');
    listing.add(new Option('已上架','true'));listing.add(new Option('已下架','false'));
    status.setAttribute('role','status');
    const save=button('保存',async()=>{
      if(save.disabled||!price.reportValidity())return;
      const patch=changes();
      price.disabled=listing.disabled=save.disabled=true;status.textContent='保存中…';
      try{
        const updated=await api('products/'+item.id,patch);
        if(version!==productVersion)return;
        Object.assign(item,updated);load();count();status.textContent='已保存';
      }catch(e){
        if(version===productVersion){save.disabled=false;status.textContent=e.message;}
      }finally{price.disabled=listing.disabled=false;}
    },'primary');
    function changes(){
      const patch={};
      if(price.valueAsNumber!==item.price)patch.price=price.valueAsNumber;
      if((listing.value==='true')!==item.listed)patch.listed=listing.value==='true';
      return patch;
    }
    function changed(){
      const dirty=Object.keys(changes()).length>0;
      save.disabled=!dirty;status.textContent=dirty?'未保存':'';
      row.classList.toggle('unlisted',listing.value==='false');
    }
    function load(){price.value=item.price;listing.value=String(item.listed);changed();}
    price.oninput=listing.onchange=changed;price.onkeydown=e=>{if(e.key==='Enter')save.click();};
    row.insertCell().append(price);row.insertCell().append(listing);row.insertCell().append(save,status);
    load();
  }
}
function render(u){
  current=u;
  const detail=$('detail'),section=(title)=>{const g=node('section',undefined,'group');g.append(node('h3',title));detail.append(g);return g;};
  detail.replaceChildren(node('h2',u.nickname),node('small',(u.username?u.username+' · ':'')+u.id,'sub'));
  async function change(action,prompt){
    if(loading||current?.id!==u.id)return;
    const approved=await confirmAction({title:prompt+'？',description:'操作账号：'+u.nickname,accept:'确认操作',
      danger:['ban','freeze','page','skin'].includes(action.type)});
    if(!approved||loading||current?.id!==u.id)return;
    const key=JSON.stringify([u.id,action]);if(pendingAction?.key!==key)pendingAction={key,id:crypto.randomUUID()};
    loading=true;const version=detailVersion;
    try{const result=await api('players/'+u.id,{...action,requestId:pendingAction.id});pendingAction=null;
      if(version===detailVersion)render(result);await list();feedback('已更新「'+u.nickname+'」的账号。');
    }finally{loading=false;}
  }
  const access=section('账号状态'),days=node('select');days.setAttribute('aria-label','冻结时长');
  for(const [d,t] of [[1,'24 小时'],[3,'3 天'],[7,'7 天'],[30,'30 天'],[180,'180 天']])days.add(new Option(t,d));
  const actions=node('div',undefined,'row');access.append(node('p',status(u)),actions);
  if(u.status!=='banned')actions.append(days,button('冻结',()=>change({type:'freeze',days:Number(days.value)},'冻结 '+days.selectedOptions[0].text)),button('永久封禁',()=>change({type:'ban'},'永久封禁该账号'),'danger'));
  if(u.status!=='active')actions.append(button('解除限制',()=>change({type:'release'},'恢复账号使用')));
  const wallet=section('金币'),amount=node('input');amount.type='number';amount.min='1';amount.max='1000000000';amount.placeholder='发放数量';amount.setAttribute('aria-label','发放金币数量');
  const grant=node('div',undefined,'row');grant.append(amount,button('发放金币',()=>{const n=Number(amount.value);if(!Number.isSafeInteger(n)||n<1||n>1e9)throw Error('请输入有效的金币数量。');return change({type:'coins',amount:n},'发放 '+n+' 金币');}));wallet.append(node('p','当前余额 '+u.coins.toLocaleString('zh-CN')+' 金币'),grant);
  const goods=section('已购商城物品');
  if(!u.pages.length&&!u.skins.length)goods.append(node('small','暂无可移除的天赋页或皮肤。'));
  for(const [type,items] of [['page',u.pages],['skin',u.skins]])for(const item of items){
    const row=node('div',undefined,'line'),label=type==='page'?'天赋页 '+String(item.id).padStart(2,'0')+' · '+item.name:'皮肤 · '+item.name;
    const effect=type==='page'?'，正在使用时切回第 1 页':'，装备该皮肤的坦克将恢复默认外观';
    row.append(node('span',label+(item.equipped?(type==='page'?'（出战中）':'（'+item.equipped+' 辆装备）'):'')),button('移除',()=>change({type,id:item.id},'移除'+label+effect),'danger'));goods.append(row);
  }
}
const cdks=cdkPanel({api,safe,feedback,button,node});
enter().catch(e=>{display(false);if(e.message!=='请先登录管理后台。')feedback(e.message);});
