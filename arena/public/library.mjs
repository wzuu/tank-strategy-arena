import {EXAMPLE,LIMITS} from './generated/strategy-spec.mjs';
import {strategyLabel,nextStrategyName} from './strategy-label.mjs';
import {skinPicker} from './skin-picker.mjs';
import {skinNames} from './skins.mjs';

function node(tag,text){
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  return el;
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
  const dialog=document.getElementById('collectionDialog');
  let sequence=0;
  async function render(path,focusId){
    const fileMode=path==='/workbench',kind=fileMode?'files':'tanks';
    const area=document.getElementById(fileMode?'fileLibrary':'tankLibrary');
    const seq=++sequence,owner=state.user?.id;
    if(!owner){area.textContent='登录后管理自己的策略与坦克。';return;}
    const [files,tanks]=await Promise.all(['files','tanks'].map(async k=>(await api('/api/collection/'+k))[k]));
    if(seq!==sequence||location.pathname!==path||state.user?.id!==owner)return;
    const items=fileMode?files:tanks;
    const list=node('div'),actions=node('div'),notice=node('p');
    list.className='library-list';actions.className='action-group';notice.setAttribute('role','status');
    const add=button(fileMode?'新建策略':'创建坦克',()=>edit(null));
    const refresh=button('刷新',async()=>{try{await render(path);}catch(e){notice.textContent=e.message;}});
    actions.append(add,refresh);
    area.replaceChildren(actions,notice,list);
    let focusTarget=add;
    for(const item of items){
      const b=button(fileMode?strategyLabel(item):item.name,()=>edit(item));
      const row=node('article');
      if(!fileMode && item.skin){
        const image=new Image(76,42);image.src='/art-'+item.skin+'.webp';image.alt=skinNames[item.skin];row.append(image);
      }
      const bound=files.find(f=>f.id===item.file_id);
      row.append(b,node('span',fileMode?(item.compatible?item.description:'需修改：'+item.reason):(bound?strategyLabel(bound):'未绑定策略')));
      list.append(row);
      if(item.id===focusId)focusTarget=b;
    }
    if(!items.length)list.append(node('p',fileMode?'暂无策略。':'暂无坦克。'));
    if(focusId!==undefined)focusTarget.focus();

    function edit(item){
      const title=document.getElementById('collectionTitle');
      title.textContent=(item?'编辑':'新建')+(fileMode?'策略':'坦克');
      const form=node('form');form.className='library-editor';
      const name=node('input');
      const suggested=fileMode?nextStrategyName(files):'';
      name.required=true;name.maxLength=32;name.value=item?.name??suggested;
      form.append(field('名称',name));
      let payload;
      const error=node('p');error.className='editor-error';error.setAttribute('role','alert');
      if(fileMode){
        const style=select(['进攻型','防守型','均衡型'].map(x=>[x,x]),item?.style??'均衡型');
        const source=node('textarea'),initial=JSON.stringify(item?.strategy??EXAMPLE,null,2);
        source.value=initial;source.required=true;source.spellcheck=false;
        const upload=node('input');upload.type='file';upload.accept='.json,application/json';
        upload.onchange=async()=>{
          const file=upload.files[0];if(!file)return;
          try{
            if(file.size>LIMITS.bytes)throw Error('策略文件最大为 32 KiB。');
            source.value=await file.text();error.textContent='';
          }catch(e){error.textContent=e.message;}
        };
        form.append(field('策略风格',style),field('策略内容',source),field('导入 JSON',upload));
        payload=()=>({...(!item&&name.value===suggested?{}:{name:name.value}),style:style.value,...(!item||source.value!==initial?{source:source.value}:{})});
      }else{
        const file=select([['','未绑定'],...files.map(f=>[f.id,strategyLabel(f)])],item?.file_id);
        let skin=item?item.skin??'legacy':'dawn';
        const cards=node('div');skinPicker(cards,skin,key=>{skin=key;},state.user?.colors);
        const ranked=node('input');ranked.type='checkbox';ranked.checked=Boolean(item?.ranked);ranked.disabled=ranked.checked;
        const rankedLabel=field('设为出战坦克',ranked);rankedLabel.className='checkbox-field';
        form.append(field('绑定策略',file),cards,rankedLabel);
        payload=()=>({
          name:name.value,
          ...(file.value!==(item?.file_id??'')?{fileId:file.value||null}:{}),
          ...(skin==='legacy'?{}:{skin}),ranked:ranked.checked
        });
      }
      const controls=node('div');controls.className='action-group editor-actions';
      const save=node('button','保存');save.type='submit';save.className='primary';
      const cancel=button('取消',()=>dialog.close());
      if(item)controls.append(button('删除',()=>{if(confirm('删除「'+item.name+'」？'))update('DELETE');}));
      controls.append(cancel,save);
      form.append(error,controls);
      const url='/api/collection/'+kind+(item?'/'+item.id:'');
      let pending=false;
      async function update(method){
        if(pending)return;
        pending=true;error.textContent='';
        for(const b of controls.children)b.disabled=true;
        try{
          const result=await api(url,method,method==='DELETE'?undefined:payload());
          if(state.user?.id!==owner||location.pathname!==path||!dialog.contains(form))return;
          dialog.close();
          await Promise.all([reload(),render(path,method==='DELETE'?null:result.id)]);
        }catch(e){(dialog.open?error:notice).textContent=e.message;}
        finally{pending=false;for(const b of controls.children)b.disabled=false;}
      }
      form.onsubmit=e=>{e.preventDefault();update(item?'PATCH':'POST');};
      dialog.oncancel=e=>{if(pending)e.preventDefault();};
      dialog.querySelector('.editor-body').replaceChildren(form);
      dialog.showModal();name.focus();
    }
  }
  return {render};
}
