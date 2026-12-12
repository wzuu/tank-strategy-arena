import {EXAMPLE,LIMITS} from './generated/strategy-spec.mjs';
import {strategyLabel,strategyIdentity,nextStrategyName} from './strategy-label.mjs';
import {openTankRename} from './tank-rename.mjs';
import {skinPicker} from './skin-picker.mjs';
import {MAX_TANKS,MAX_STRATEGIES} from './collection-limits.mjs';
import {strategyError} from './strategy-error.mjs';
import {confirmAction} from './confirm-action.mjs';
import {defaultTankSkin,skinNames} from './skins.mjs';
import {frontlineGarage,mobileFrontlineMessage} from './frontline-garage.mjs';
import {polarExample} from './polar-rules.mjs';

function node(tag,text){
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  return el;
}
const loadValidator=polar=>polar?import('./generated/validate-polar.mjs'):import('./generated/validate.mjs');
async function checkSource(source,polar,frontline,command){
  if(new TextEncoder().encode(source).length>LIMITS.bytes)throw Error('策略文件最大为 32 KiB。');
  let data;
  try{data=JSON.parse(source);}catch{throw Error('策略必须是有效的 JSON。');}
  if(frontline){
    const version=command?'frontline-command-v1':'frontline-v1';
    if(data?.version!==version)throw Error('模式不符。'+(command?'指挥':'坦克')+'策略需要 '+version+' 文件。');
    return;
  }
  if(['frontline-v1','frontline-command-v1'].includes(data?.version))throw Error('模式不符。五车战队策略请保存到极地战线。');
  if(!polar && data?.version==='polar-v1')throw Error('六人策略请保存到大乱斗策略库。');
  const {default:validator}=await loadValidator(data?.version==='polar-v1');
  if(!validator(data))throw Error(strategyError(validator.errors));
}
function field(label,input){
  const el=node('label',label);el.append(input);return el;
}
function select(values,current){
  const s=node('select');
  for(const [value,label] of values)s.add(new Option(label,value));
  s.value=current??'';return s;
}
function button(label,click){
  const b=node('button',label);b.type='button';b.onclick=click;return b;
}

export function library({state,api,reload}){
  let sequence=0,guard=null,resume=null;
  function leave(){
    sequence++;guard=null;
    const rename=document.getElementById('tankRenameDialog');if(rename.open)rename.close();
  }
  function allowLeave(){return guard?guard():true;}
  async function render(path,focusId,mode){
    const desktop=document.body.dataset.polarDesktop==='true';
    const requested=mode??new URLSearchParams(location.search).get('mode');
    const polar=desktop && requested==='polar';
    const frontline=desktop && requested==='frontline';
    const activeMode=frontline?'frontline':polar?'polar':'ranked';
    const apiRoot=frontline?'/api/frontline/collection/':polar?'/api/polar/collection/':'/api/collection/';
    const fileMode=path==='/workbench',kind=fileMode?'files':'tanks';
    const area=document.getElementById(fileMode?'fileLibrary':'tankLibrary');
    const seq=++sequence,owner=state.user?.id;
    if(requested==='frontline' && !desktop){guard=null;area.inert=false;area.replaceChildren(mobileFrontlineMessage());return;}
    const prior=area.dataset.owner===owner && area.querySelector('.collection-feedback');
    if(!owner){guard=null;area.removeAttribute('data-owner');area.inert=false;area.textContent='登录后管理自己的策略与坦克。';return;}
    area.dataset.owner=owner;
    if(!prior){guard=null;area.textContent='正在读取…';}
    area.inert=true;
    let files,tanks,wallet,frontlineRules;
    try{
      const [fileList,tankList,inventory,rules]=await Promise.all([
        api(apiRoot+'files'),frontline?null:api(apiRoot+'tanks'),fileMode?null:api(frontline?'/api/frontline/state':'/api/account/inventory'),frontline?api('/api/frontline/rules'):null
      ]);
      files=fileList.files;tanks=tankList?.tanks??[];wallet=inventory;frontlineRules=rules;
    }
    catch(e){
      if(seq===sequence && location.pathname===path && state.user?.id===owner){
        area.inert=false;(prior||area).textContent=e.message;
      }
      return false;
    }
    if(seq!==sequence||location.pathname!==path||state.user?.id!==owner)return;
    area.inert=false;
    if(mode){
      const url=new URL(location.href);
      if(activeMode!=='ranked')url.searchParams.set('mode',activeMode);else url.searchParams.delete('mode');
      history.replaceState(history.state,'',url);
    }
    const scroll=mode?0:area.querySelector('.collection-items')?.scrollTop??0;
    const items=fileMode?files:tanks;
    const limit=fileMode?MAX_STRATEGIES:MAX_TANKS,unit=fileMode?'份策略':'辆坦克';
    const list=node('div'),rail=node('aside'),toolbar=node('header'),editor=node('section'),notice=node('p');
    rail.className='collection-rail';list.className='collection-items';toolbar.className='collection-heading';
    editor.className='collection-editor';editor.setAttribute('aria-label',fileMode?'策略编辑':'坦克编辑');
    notice.className='collection-feedback';notice.setAttribute('role','status');
    const buttons=new Map();let dirty=false,pending=false,selected=null;
    const allowChange=()=>!pending && (!dirty || confirmAction({title:'放弃尚未保存的修改？',description:'离开后，尚未保存的编辑内容将丢失。',cancel:'继续编辑',accept:'放弃修改并离开',discard:true}));
    guard=allowChange;
    const add=button(frontline?'新建坦克策略':fileMode?'新建策略':'创建坦克',async()=>{if(await allowChange())edit(null,true);});
    add.disabled=items.length>=limit;
    const refresh=button('刷新',async()=>{if(await allowChange())try{await render(path,selected?.id);}catch(e){notice.textContent=e.message;}});
    const actions=node('div');actions.className='action-group';actions.append(add);
    if(frontline && fileMode){
      const command=button('新建指挥策略',async()=>{if(await allowChange())edit(null,true,true);});
      command.disabled=add.disabled;actions.append(command);
    }
    actions.append(refresh);
    if(desktop){
      const modes=node('div');modes.className='collection-modes';modes.setAttribute('role','group');
      modes.setAttribute('aria-label',fileMode?'策略模式':'坦克模式');
      for(const [key,label] of [['ranked','排位'],['polar','大乱斗'],['frontline','极地战线']]){
        const toggle=button(label,async()=>{
          if(key!==activeMode && await allowLeave())await render(path,undefined,key);
        });
        toggle.dataset.mode=key;toggle.setAttribute('aria-pressed',String(key===activeMode));modes.append(toggle);
      }
      toolbar.append(modes);
    }else toolbar.append(node('strong',fileMode?'我的策略':'我的坦克'));
    if(frontline && !fileMode){
      guard=frontlineGarage({area,toolbar,account:wallet,rules:frontlineRules,files,api,owner,
        reload:()=>render(path),current:()=>seq===sequence && state.user?.id===owner});
      return true;
    }
    toolbar.append(node('span',items.length+' / '+limit+' '+unit),actions);
    const panes=node('div');panes.className='collection-panes';
    rail.setAttribute('aria-label',fileMode?'策略列表':'坦克列表');rail.append(list);panes.append(rail,editor);
    area.replaceChildren(toolbar,panes,notice);
    function tankCaption(tank){
      const bound=files.find(f=>f.id===tank.file_id);
      return (tank.ranked?'出战 · ':'')+(bound?strategyLabel(bound):'未绑定策略');
    }
    for(const item of items){
      const b=button('',async()=>{if(selected?.id!==item.id && await allowChange())edit(item);});
      const title=fileMode?strategyLabel(item):item.name;
      const type=frontline?(item.fileType==='command'?'指挥策略':'坦克策略'):'';
      b.setAttribute('aria-label',type?type+' '+title:title);
      if(fileMode)b.append(...strategyIdentity(item.name,item.style??'均衡型'));
      else b.append(node('strong',title));
      if(frontline){
        const tag=node('small',type);tag.className='frontline-file-type';tag.dataset.type=item.fileType;b.append(tag);
      }
      if(!fileMode){
        b.append(node('small',tankCaption(item)));
        if(skinNames[item.skin]){
          const image=new Image();image.src='/art-'+item.skin+'.webp';image.alt=skinNames[item.skin];b.prepend(image);
        }
      }else if(!item.compatible)b.append(node('small','需要修正'));
      buttons.set(item.id,b);list.append(b);
    }
    if(!items.length)list.append(node('p',fileMode?'暂无策略':'暂无坦克'));
    const returned=new URLSearchParams(location.search).get('edit');
    const initial=items.find(i=>i.id===(focusId??returned))??items[0];
    function idle(){
      dirty=false;selected=null;editor.replaceChildren(node('p',fileMode?'新建一份策略开始编辑。':'创建一辆坦克开始配置。'));
      add.setAttribute('aria-pressed','false');
    }
    if(initial)edit(initial);else idle();
    list.scrollTop=scroll;
    if(focusId!==undefined)(buttons.get(focusId)??add).focus({preventScroll:true});
    return true;
    function edit(item,focus=false,command=item?.fileType==='command'){
      selected=item;dirty=false;notice.textContent='';
      for(const [id,b] of buttons)b.setAttribute('aria-pressed',String(id===item?.id));
      add.setAttribute('aria-pressed',String(!item&&!command));
      const type=frontline?(command?'指挥策略':'坦克策略'):fileMode?'策略':'坦克';
      const title=node('h2',(item?'编辑':'新建')+type);
      function markDirty(){dirty=true;notice.textContent='';}
      const form=node('form');form.className='library-editor '+(fileMode?'file-editor':'tank-editor');form.oninput=markDirty;
      const name=node('input');
      const suggested=fileMode?nextStrategyName(files):'';
      name.required=true;name.maxLength=32;name.value=item?.name??suggested;
      const fields=node('div');fields.className='editor-fields';
      if(fileMode||!item)fields.append(field('名称',name));
      form.append(fields);
      let payload,focusControl=name,reopenRename;
      const error=node('p');error.className='editor-error';error.setAttribute('role','alert');
      if(fileMode){
        const style=select(['进攻型','防守型','均衡型'].map(x=>[x,x]),item?.style??'均衡型');
        const example=frontline?(command?frontlineRules.commandExample:frontlineRules.example):polar?polarExample:EXAMPLE;
        const source=node('textarea'),initial=JSON.stringify(item?.strategy??example,null,2);
        source.value=initial;source.required=true;source.spellcheck=false;
        if(!frontline)void loadValidator(polar).catch(()=>{});
        const upload=node('input');upload.type='file';upload.accept='.json,application/json';
        const picker=node('label','选择 JSON 文件'),filename=node('span','尚未选择文件'),fileRow=node('div');
        picker.className='json-picker';picker.append(upload);
        fileRow.className='json-file-row';fileRow.append(picker,filename);
        let readId=0;
        upload.oninput=e=>e.stopPropagation();
        upload.onchange=async()=>{
          const file=upload.files[0];if(!file)return;
          const id=++readId;
          save.disabled=true;
          filename.textContent=file.name;
          try{
            if(file.size>LIMITS.bytes)throw Error('策略文件最大为 32 KiB。');
            const content=await file.text();if(id!==readId)return;
            source.value=content;markDirty();
            await checkSource(content,polar,frontline,command);
            if(id===readId)error.textContent='';
          }catch(e){if(id===readId)error.textContent=e.message;}
          finally{if(id===readId)save.disabled=false;}
        };
        if(item && !item.compatible)form.append(node('p',item.reason));
        fields.append(field('策略风格',style));
        form.append(field('策略内容',source),fileRow);
        if(frontline)form.append(node('small',command?'在战队编辑中选择这份指挥策略。各车按自己的策略决定是否执行队令。':'需要听从指挥时，在相应规则中使用 move: "order"。没有可执行的队令时继续检查后续规则。'));
        payload=()=>({...(!item&&name.value===suggested?{}:{name:name.value}),style:style.value,
          ...(frontline?{fileType:command?'command':'tank'}:{}),...(!item||source.value!==initial?{source:source.value}:{})});
      }else{
        const available=files.filter(f=>f.compatible && (polar || f.strategy?.version!=='polar-v1'));
        const file=select([['','未绑定'],...available.map(f=>[f.id,strategyLabel(f)])],item?.file_id);
        let skin=item?.skin??(item && !polar?'legacy':defaultTankSkin);
        if(item){
          const currentName=node('span',item.name),renameButton=button('',()=>showRename());
          renameButton.className='tank-name-trigger';renameButton.setAttribute('aria-label','修改坦克名称');
          renameButton.append(currentName,node('span','改名'));focusControl=renameButton;
          fields.append(field('名称',renameButton));
          let requestName;
          function showRename(draft){
            if(pending)return;
            const back='/tanks?'+new URLSearchParams({...(polar?{mode:'polar'}:{}),edit:item.id});
            openTankRename({api,tank:item,draft,
              shopUrl:'/shop?'+new URLSearchParams({item:'rename-card',returnTo:back}),
              onShop:value=>{resume={owner,id:item.id,polar,name:value,fileId:file.value,skin};dirty=false;},
              save:async value=>{
                pending=true;
                try{
                  if(requestName?.value!==value)requestName={value,id:crypto.randomUUID()};
                  await api(url,'PATCH',{name:value,renameRequestId:requestName.id});
                  if(seq!==sequence||state.user?.id!==owner||!form.isConnected)return;
                  item.name=value;item.name_chosen=true;currentName.textContent=value;
                  const row=buttons.get(item.id);row.setAttribute('aria-label',value);row.querySelector('strong').textContent=value;
                  if(!polar)void reload().catch(e=>{notice.textContent=e.message;});
                }finally{pending=false;}
              }
            });
          }
          if(item.id===returned && resume?.owner===owner && resume.id===item.id && resume.polar===polar){
            const draft=resume;resume=null;file.value=draft.fileId;skin=draft.skin;
            dirty=file.value!==(item.file_id??'')||skin!==(item.skin??'legacy');
            reopenRename=()=>showRename(draft.name);
          }
        }
        fields.append(field('绑定策略',file));
        const cards=node('div');
        skinPicker(cards,skin,key=>{skin=key;markDirty();},state.user?.colors,wallet.ownedSkins);
        form.append(cards);
        if(polar && !available.length){
          const link=node('a','创建大乱斗策略');link.href='/workbench?mode=polar';link.dataset.route='';
          form.append(link);
        }
        if(item && !polar){
          const deploy=button(item.ranked?'当前出战坦克':'设为出战坦克',async()=>{
            if(pending || item.ranked)return;
            pending=true;deploy.disabled=true;error.textContent='';
            try{
              await api(url,'PATCH',{ranked:true});
              if(seq!==sequence || !form.isConnected || state.user?.id!==owner)return;
              for(const tank of tanks){
                tank.ranked=tank.id===item.id;
                buttons.get(tank.id).querySelector('small').textContent=tankCaption(tank);
              }
              deploy.textContent='当前出战坦克';notice.textContent='已设为出战坦克。';
              await reload();
            }catch(e){error.textContent=e.message;}
            finally{pending=false;deploy.disabled=item.ranked;}
          });
          deploy.disabled=item.ranked;form.append(deploy);
        }
        payload=()=>({
          ...(!item?{name:name.value}:{}),
          ...(file.value!==(item?.file_id??'')?{fileId:file.value||null}:{}),
          ...((!polar && skin==='legacy') || (item && skin===item.skin)?{}:{skin})
        });
      }
      const controls=node('div');controls.className='action-group editor-actions';
      const save=node('button','保存');save.type='submit';save.className='primary';
      if(item){
        const type=fileMode?'策略':'坦克';
        const remove=button('删除',async()=>{
          if(pending)return;
          if(await confirmAction({title:'删除「'+item.name+'」？',description:'删除后，这'+(fileMode?'份策略':'辆坦克')+'将从你的'+(fileMode?'策略列表':'车库')+'移除。',accept:'删除'+type,danger:true}))await update('DELETE');
        });
        remove.className='danger-action';controls.append(remove);
      }
      controls.append(save);
      form.append(error,controls);
      const url=apiRoot+kind+(item?'/'+item.id:'');

      async function update(method){
        if(pending)return;
        pending=true;error.textContent='';notice.textContent='';
        for(const b of controls.children)b.disabled=true;
        try{
          const body=method==='DELETE'?undefined:payload();
          if(body?.source!==undefined)await checkSource(body.source,polar,frontline,command);
          if(state.user?.id!==owner||location.pathname!==path||!form.isConnected)return;
          const result=await api(url,method,body);
          if(state.user?.id!==owner||location.pathname!==path||!form.isConnected)return;
          dirty=false;
          const [,updated]=await Promise.all([polar||frontline?null:reload(),render(path,method==='DELETE'?null:result.id)]);
          if(updated && location.pathname===path)area.querySelector('[role=status]').textContent=method==='DELETE'?'已删除。':'已保存。';
        }catch(e){(form.isConnected?error:area.querySelector('[role=status]')??notice).textContent=e.message;}
        finally{pending=false;for(const b of controls.children)b.disabled=false;}
      }
      form.onsubmit=e=>{e.preventDefault();update(item?'PATCH':'POST');};
      const heading=node('header');heading.className='editor-heading';heading.append(title);
      if(item && fileMode){
        const editorName=item.editor_kind==='player'?'本人':item.editor_kind==='system'?'系统':item.editor_kind==='ai'?(item.editor_model?'AI · '+item.editor_model:'AI（版本未知）'):'未知';
        const timestamp=item.modified_at?new Date(item.modified_at):null;
        const when=timestamp && Number.isFinite(timestamp.valueOf())?timestamp.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'未知';
        const meta=node('small');meta.append(node('span','最后修改时间 '+when),node('span','修改者 '+editorName));heading.append(meta);
      }
      editor.replaceChildren(heading,form);
      if(reopenRename)reopenRename();else if(focus)focusControl.focus();
    }
  }
  return {render,allowLeave,leave};
}
