import {EXAMPLE,LIMITS} from './generated/strategy-spec.mjs';
import {strategyLabel,strategyIdentity,nextStrategyName} from './strategy-label.mjs';
import {skinPicker} from './skin-picker.mjs';
import {MAX_TANKS,MAX_STRATEGIES} from './collection-limits.mjs';
import validate from './generated/validate.mjs';
import validatePolar from './generated/validate-polar.mjs';
import {strategyError} from './strategy-error.mjs';
import {confirmAction} from './confirm-action.mjs';
import {skinNames} from './skins.mjs';

function node(tag,text){
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  return el;
}
function checkSource(source){
  if(new TextEncoder().encode(source).length>LIMITS.bytes)throw Error('策略文件最大为 32 KiB。');
  let data;
  try{data=JSON.parse(source);}catch{throw Error('策略必须是有效的 JSON。');}
  const validator=data?.version==='polar-v1'?validatePolar:validate;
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
  let sequence=0,guard=null;
  function leave(){sequence++;guard=null;}
  function allowLeave(){return guard?guard():true;}
  async function render(path,focusId){
    const fileMode=path==='/workbench',kind=fileMode?'files':'tanks';
    const area=document.getElementById(fileMode?'fileLibrary':'tankLibrary');
    const seq=++sequence,owner=state.user?.id;
    const prior=area.dataset.owner===owner && area.querySelector('.collection-feedback');
    if(!owner){guard=null;area.removeAttribute('data-owner');area.inert=false;area.textContent='登录后管理自己的策略与坦克。';return;}
    area.dataset.owner=owner;
    if(!prior){guard=null;area.textContent='正在读取…';}
    area.inert=true;
    let files,tanks;
    try{[files,tanks]=await Promise.all(['files','tanks'].map(async k=>(await api('/api/collection/'+k))[k]));}
    catch(e){
      if(seq===sequence && location.pathname===path && state.user?.id===owner){
        area.inert=false;(prior||area).textContent=e.message;
      }
      return false;
    }
    if(seq!==sequence||location.pathname!==path||state.user?.id!==owner)return;
    area.inert=false;
    const scroll=area.querySelector('.collection-items')?.scrollTop??0;
    const items=fileMode?files:tanks;
    const limit=fileMode?MAX_STRATEGIES:MAX_TANKS,unit=fileMode?'份策略':'辆坦克';
    const list=node('div'),rail=node('aside'),toolbar=node('header'),editor=node('section'),notice=node('p');
    rail.className='collection-rail';list.className='collection-items';toolbar.className='collection-heading';
    editor.className='collection-editor';editor.setAttribute('aria-label',fileMode?'策略编辑':'坦克编辑');
    notice.className='collection-feedback';notice.setAttribute('role','status');
    const buttons=new Map();let dirty=false,pending=false,selected=null;
    const allowChange=()=>!pending && (!dirty || confirmAction({title:'放弃尚未保存的修改？',description:'离开后，尚未保存的编辑内容将丢失。',cancel:'继续编辑',accept:'放弃修改并离开'}));
    guard=allowChange;
    const add=button(fileMode?'新建策略':'创建坦克',async()=>{if(await allowChange())edit(null,true);});
    add.disabled=items.length>=limit;
    const refresh=button('刷新',async()=>{if(await allowChange())try{await render(path,selected?.id);}catch(e){notice.textContent=e.message;}});
    const actions=node('div');actions.className='action-group';actions.append(add,refresh);
    toolbar.append(node('strong',fileMode?'我的策略':'我的坦克'),node('span',items.length+' / '+limit+' '+unit),actions);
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
      b.setAttribute('aria-label',title);
      if(fileMode)b.append(...strategyIdentity(item.name,item.style??'均衡型'));
      else b.append(node('strong',title));
      if(!fileMode){
        b.append(node('small',tankCaption(item)));
        if(skinNames[item.skin]){
          const image=new Image();image.src='/art-'+item.skin+'.webp';image.alt=skinNames[item.skin];b.prepend(image);
        }
      }else if(!item.compatible)b.append(node('small','需要修正'));
      buttons.set(item.id,b);list.append(b);
    }
    if(!items.length)list.append(node('p',fileMode?'暂无策略':'暂无坦克'));
    const initial=items.find(i=>i.id===focusId)??items[0];
    function idle(){
      dirty=false;selected=null;editor.replaceChildren(node('p',fileMode?'新建一份策略开始编辑。':'创建一辆坦克开始配置。'));
      add.setAttribute('aria-pressed','false');
    }
    if(initial)edit(initial);else idle();
    list.scrollTop=scroll;
    if(focusId!==undefined)(buttons.get(focusId)??add).focus({preventScroll:true});
    return true;
    function edit(item,focus=false){
      selected=item;dirty=false;notice.textContent='';
      for(const [id,b] of buttons)b.setAttribute('aria-pressed',String(id===item?.id));
      add.setAttribute('aria-pressed',String(!item));
      const title=node('h2',(item?'编辑':'新建')+(fileMode?'策略':'坦克'));
      const form=node('form');form.className='library-editor '+(fileMode?'file-editor':'tank-editor');form.oninput=()=>{dirty=true;};
      const name=node('input');
      const suggested=fileMode?nextStrategyName(files):'';
      name.required=true;name.maxLength=32;name.value=item?.name??suggested;
      const fields=node('div');fields.className='editor-fields';fields.append(field('名称',name));form.append(fields);
      let payload;
      const error=node('p');error.className='editor-error';error.setAttribute('role','alert');
      if(fileMode){
        const style=select(['进攻型','防守型','均衡型'].map(x=>[x,x]),item?.style??'均衡型');
        const source=node('textarea'),initial=JSON.stringify(item?.strategy??EXAMPLE,null,2);
        source.value=initial;source.required=true;source.spellcheck=false;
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
            source.value=content;dirty=true;
            checkSource(content);
            error.textContent='';
          }catch(e){error.textContent=e.message;}
          finally{if(id===readId)save.disabled=false;}
        };
        if(item && !item.compatible)form.append(node('p',item.reason));
        fields.append(field('策略风格',style));
        form.append(field('策略内容',source),fileRow);
        payload=()=>({...(!item&&name.value===suggested?{}:{name:name.value}),style:style.value,...(!item||source.value!==initial?{source:source.value}:{})});
      }else{
        const file=select([['','未绑定'],...files.filter(f=>f.compatible && f.strategy?.version!=='polar-v1').map(f=>[f.id,strategyLabel(f)])],item?.file_id);
        let skin=item?item.skin??'legacy':'dawn';
        const cards=node('div');skinPicker(cards,skin,key=>{skin=key;dirty=true;},state.user?.colors);
        fields.append(field('绑定策略',file));form.append(cards);
        if(item){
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
          name:name.value,
          ...(file.value!==(item?.file_id??'')?{fileId:file.value||null}:{}),
          ...(skin==='legacy'?{}:{skin})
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
      const url='/api/collection/'+kind+(item?'/'+item.id:'');

      async function update(method){
        if(pending)return;
        pending=true;error.textContent='';
        for(const b of controls.children)b.disabled=true;
        try{
          const body=method==='DELETE'?undefined:payload();
          if(body?.source!==undefined)checkSource(body.source);
          const result=await api(url,method,body);
          if(state.user?.id!==owner||location.pathname!==path||!form.isConnected)return;
          dirty=false;
          const [,updated]=await Promise.all([reload(),render(path,method==='DELETE'?null:result.id)]);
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
      if(focus)name.focus();
    }
  }
  return {render,allowLeave,leave};
}
