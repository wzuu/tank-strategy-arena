import {skinPicker} from './skin-picker.mjs';
import {openTankRename} from './tank-rename.mjs';
import {confirmAction} from './confirm-action.mjs';
import {strategyLabel} from './strategy-label.mjs';
import {computeTravelBonus} from './frontline-talents.mjs';

export const equipment={shield:'范围护盾',machinegun:'机关枪',shotgun:'散弹',laser:'激光',homing:'追踪弹'};
export const frontlineClock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
export function shotgunRange(config){
  return config.range?'含反弹总射程 '+config.range+' 单位。':'';
}
export function rapidFireText(policy,shield=false){
  if(!policy?.rapidFireSeconds)return '';
  return '超过 '+frontlineClock(policy.rapidFireSeconds)+' 开启无限火力，'+
    (shield?'护盾拦截次数和冷却不变。':'攻击装备免装填，开火间隔统一为 '+policy.fireInterval+' 秒。');
}
export function el(tag,text,css){
  const element=document.createElement(tag);
  if(text!=null)element.textContent=text;
  if(css)element.className=css;
  return element;
}
export function button(label,click,css){
  const b=el('button',label,css);b.type='button';b.onclick=click;return b;
}
export function link(label,href){
  const a=el('a',label);a.href=href;a.dataset.route='';return a;
}
export function mobileFrontlineMessage(){
  const box=el('div',null,'frontline-message');box.append(el('p','该模式暂仅支持电脑版'),link('返回大厅','/'));return box;
}
function select(entries,value,change){
  const input=el('select');
  for(const [id,title] of entries)input.add(new Option(title,id));
  input.value=value??'';input.onchange=()=>change(input.value);return input;
}
function field(label,control){const f=el('label',label);if(!control.hasAttribute('aria-label'))control.setAttribute('aria-label',label);f.append(control);return f;}
let shopReturn;
export function frontlineGarage({area,toolbar,account,rules,files:library,api,owner,reload,current}){
  const original=account.team;
  const files=library.filter(f=>f.compatible && f.fileType!=='command');
  const commands=library.filter(f=>f.compatible && f.fileType==='command');
  const back=new URLSearchParams(location.search).get('edit');
  const restored=back && shopReturn?.owner===owner && shopReturn.team===original?.id?shopReturn:null;
  shopReturn=null;
  let draft=restored?.draft,slot=restored?.slot??0,busy=false,dirty=restored?.dirty??false;
  function allowChange(){
    if(busy)return false;
    return !dirty||confirmAction({title:'放弃尚未保存的战队配置？',description:'离开后，五个槽位将恢复到最近保存的配置。',cancel:'继续编辑',accept:'放弃修改并离开',discard:true});
  }
  const focusEditor=()=>editor.querySelector('input')?.focus();
  const add=button(original?'编辑战队':'新建战队',()=>{
    if(original){focusEditor();return;}
    draft={name:'',passive:false,commandFileId:null,tanks:Array.from({length:5},(_,i)=>({slot:i+1,name:'',weapon:'machinegun',
      fileId:files[0]?.id??'',pageId:account.pages[0]?.id,skinId:'dawn'}))};
    dirty=true;draw();focusEditor();
  });
  add.disabled=!original && Boolean(draft);
  const controls=el('div',null,'action-group');controls.append(add);
  toolbar.append(el('span',original?'1 支战队':'0 支战队'),controls);
  const rail=el('aside',null,'collection-rail'),items=el('div',null,'collection-items'),editor=el('section',null,'collection-editor');
  rail.append(items);const panes=el('div',null,'collection-panes');panes.append(rail,editor);
  const notice=el('p',null,'collection-feedback');notice.setAttribute('role','status');
  editor.oninput=()=>{notice.textContent='';};
  area.replaceChildren(toolbar,panes,notice);
  if(original){
    const title=button('',focusEditor);title.append(el('strong',original.name),el('small','五车战队'));title.setAttribute('aria-pressed','true');items.append(title);
    draft??=structuredClone(original);
  }else items.append(el('p','暂无战队'));
  function draw(){
    if(!draft){editor.replaceChildren(el('p','新建战队，配置五辆出战坦克。'));return;}
    add.disabled=!original;
    const tank=draft.tanks[slot],heading=el('header',null,'editor-heading');
    heading.append(el('h2',original?'编辑战队':'新建战队'));
    const form=el('form',null,'library-editor tank-editor frontline-editor'),teamName=el('input');
    teamName.required=true;teamName.maxLength=32;teamName.value=draft.name;teamName.oninput=()=>{draft.name=teamName.value;dirty=true;};
    const teamFields=el('div',null,'editor-fields');
    const command=select([['','关闭指挥，按各车策略行动'],...commands.map(f=>[f.id,strategyLabel(f)])],
      draft.commandFileId,value=>{draft.commandFileId=value||null;dirty=true;});
    teamFields.append(field('战队名称',teamName),field('指挥策略',command));form.append(teamFields);
    if(!commands.length)form.append(link('创建指挥策略','/workbench?mode=frontline'));
    const slots=el('div',null,'collection-modes frontline-slots');slots.setAttribute('role','group');slots.setAttribute('aria-label','队内槽位');
    draft.tanks.forEach((t,i)=>{const b=button('槽位 '+t.slot,()=>{slot=i;draw();editor.querySelector('.frontline-slots [aria-pressed=true]')?.focus();});b.setAttribute('aria-pressed',String(i===slot));slots.append(b);});
    form.append(slots);
    const fields=el('div',null,'editor-fields');
    let rename;
    if(original){
      const b=button('',()=>rename());b.className='tank-name-trigger';b.setAttribute('aria-label','修改坦克名称');
      b.append(el('span',tank.name),el('span','改名'));fields.append(field('名称',b));
      let request;
      rename=(value)=>openTankRename({api,tank:{name:tank.name,name_chosen:tank.name_chosen??true},draft:value,
        shopUrl:'/shop?'+new URLSearchParams({item:'rename-card',returnTo:'/tanks?'+new URLSearchParams({mode:'frontline',edit:original.id})}),
        onShop:name=>{shopReturn={owner,team:original.id,slot,draft,dirty,name};dirty=false;},
        save:async name=>{
          busy=true;
          try{
            if(request?.name!==name)request={name,id:crypto.randomUUID()};
            const response=await api('/api/frontline/team/rename','POST',{slot:tank.slot,name,requestId:request.id,desktopWidth:innerWidth});
            if(!current())return;
            tank.name=name;tank.name_chosen=true;
            draft.version=response.team?.version??response.version??draft.version;
            b.firstElementChild.textContent=name;
          }finally{busy=false;}
        }});
    }else{
      const name=el('input');name.required=true;name.maxLength=32;name.value=tank.name;
      name.oninput=()=>{tank.name=name.value;dirty=true;};fields.append(field('坦克名称',name));
    }
    const weapon=select(Object.entries(equipment),tank.weapon,value=>{tank.weapon=value;dirty=true;preview();});
    const file=select([['','选择策略'],...files.map(f=>[f.id,strategyLabel(f)])],tank.fileId,value=>{tank.fileId=value;dirty=true;});
    file.required=true;
    const page=select(account.pages.map(p=>[p.id,p.name]),tank.pageId,value=>{tank.pageId=Number(value);dirty=true;preview();});
    fields.append(field('武器',weapon),field('绑定策略',file),field('天赋页',page));
    form.append(fields);
    const timing=el('small');form.append(timing);
    if(!files.length)form.append(link('创建坦克策略','/workbench?mode=frontline'));
    const details=el('details',null,'frontline-talents'),summary=el('summary','查看本车天赋效果'),effects=el('ul');
    function preview(){
      const base=rules.equipment[tank.weapon],capture=rules.captureEquipment?.[tank.weapon];
      const finale=rapidFireText(rules.overtimePolicy,tank.weapon==='shield');
      timing.hidden=!capture&&!finale;
      const different=rules.maps?.filter(m=>rules.mapTuning?.[m.id]?.equipment?.[tank.weapon]?.interval!=null)??[];
      const intervals=different.map(m=>m.name+' '+rules.mapTuning[m.id].equipment[tank.weapon].interval+' 秒');
      intervals.push((different.length?'其余地图 ':'')+base.interval+' 秒');
      const standard=capture?'基础装填为攻点 '+(capture.reload??base.reload)+' 秒，护送 '+base.reload+' 秒。两发间隔为'+intervals.join('，')+'。'+shotgunRange(base):'';
      timing.textContent=standard+finale;
      const nodes=account.pages.find(p=>String(p.id)===String(tank.pageId))?.nodes??{};
      const talents=rules.talents.filter(t=>nodes[t.id]>0);
      const applies=t=>t.applicable && (!t.weapons?.length||t.weapons.includes(tank.weapon));
      effects.replaceChildren(...talents.map(t=>el('li',t.name+' × '+nodes[t.id]+' · '+
        (applies(t)?t.description:'本车不生效。'+(t.inactiveReason??'')))));
      if(!talents.length)effects.append(el('li','本页尚未投入天赋点。'));
      const total=effect=>talents.filter(t=>t.effect===effect&&!t.conditional&&applies(t))
        .reduce((sum,t)=>sum+t.perRank*nodes[t.id],0);
      const reduction=total('reload');
      const groups=new Map();
      for(const map of rules.maps??[]){
        const delays=rules.firingTiming?.[map.id]?.[tank.weapon]?.emptyDelayByReduction;
        if(delays?.[reduction]==null)continue;
        const label=delays[reduction]+' 秒'+(reduction?delays[0]===delays[reduction]?'（间隔或取整限制，未缩短）':'（原 '+delays[0]+' 秒）':'');
        if(!groups.has(label))groups.set(label,[]);
        groups.get(label).push(map.name);
      }
      if(groups.size){
        const line=el('li','常驻装填缩短 '+reduction+'% · 打空至下一发（瞄准就绪，不含临时增益'+(finale?'和无限火力':'')+'）');
        for(const [label,maps] of groups)line.append(el('div',maps.join('、')+'　'+label));
        effects.prepend(line);
      }
      if(rules.talentVersion==='frontline-talents-v3' && talents.length){
        const speed=total('speed'),travel=computeTravelBonus(speed);
        const stats=['常驻移速 +'+travel+'%','车体转速 +'+total('turn')+'%'];
        if(tank.weapon!=='shield')stats.push('炮塔转速 +'+total('turretTurn')+'%');
        const line=el('li',stats.join(' · '));
        if(speed>travel)line.append(el('div','移速加成合计 '+speed+'%，超过 6% 的部分减半。'));
        effects.prepend(line);
      }
    }
    preview();details.append(summary,effects);form.append(details);
    const cards=el('div');skinPicker(cards,tank.skinId??'dawn',value=>{tank.skinId=value;dirty=true;notice.textContent='';},null,account.ownedSkins);
    form.append(cards);
    const passive=el('input');passive.type='checkbox';passive.checked=draft.passive;passive.onchange=()=>{draft.passive=passive.checked;dirty=true;};
    const offline=el('label',null,'frontline-passive');offline.append(passive,'允许被匹配，离线也参赛');form.append(offline);
    const actions=el('div',null,'action-group editor-actions'),save=el('button','保存整队','primary');save.type='submit';
    actions.append(link('出战配置','/frontline'),save);form.append(actions);editor.replaceChildren(heading,form);
    form.onsubmit=async e=>{
      e.preventDefault();if(busy)return;
      const invalid=draft.tanks.findIndex(t=>!t.name.trim()||!t.fileId||!t.pageId);
      if(invalid>=0){slot=invalid;draw();notice.textContent='请先补全槽位 '+(slot+1)+' 的名称、策略和天赋页。';return;}
      busy=true;form.inert=true;notice.textContent='';
      try{
        await api('/api/frontline/team','POST',{name:draft.name,passive:draft.passive,version:draft.version,commandFileId:draft.commandFileId,
          tanks:draft.tanks.map(({slot,name,weapon,fileId,pageId,skinId})=>({slot,name,weapon,fileId,pageId,skinId})),desktopWidth:innerWidth});
        if(!current())return;dirty=false;await reload();
        if(area.isConnected)area.querySelector('[role=status]').textContent='五辆坦克的出战配置已保存。';
      }catch(e){notice.textContent=e.message;}finally{form.inert=false;busy=false;}
    };
    if(restored?.name && rename){const value=restored.name;delete restored.name;rename(value);}
  }
  draw();return allowChange;
}
