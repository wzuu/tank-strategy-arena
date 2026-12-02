const skinNames={dawn:'熔金曙光',frost:'霜境前哨',forge:'赤炉之心'};
const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
function field(label,input){const el=node('label',label);el.append(input);return el;}
function select(values,current){const s=node('select');for(const [value,label] of values){const o=node('option',label);o.value=value;s.append(o);}s.value=current??'';return s;}
export function library({state,api,reload,simulate}){
  let sequence=0;
  async function render(path){
    const fileMode=path==='/workbench',area=document.getElementById(fileMode?'fileLibrary':'tankLibrary');
    const seq=++sequence;
    if(!state.user){area.textContent='登录后管理自己的策略与坦克。';return;}
    const [files,tanks]=await Promise.all(['files','tanks'].map(async k=>(await api('/api/collection/'+k))[k]));
    if(seq!==sequence||location.pathname!==path)return;
    const list=node('div'),editor=node('div'),notice=node('p');list.className='library-list';editor.className='library-editor';
    const button=(text,fn)=>{const b=node('button',text);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){notice.textContent=e.message;}finally{b.disabled=false;}};return b;};
    const edit=item=>{
      editor.replaceChildren();
      const name=node('input');name.maxLength=32;name.value=item?.name??'';
      editor.append(node('h3',item?'编辑'+(fileMode?'策略':'坦克'):'新建'+(fileMode?'策略':'坦克')),field('名称',name));
      let payload;
      if(fileMode){
        const style=select(['进攻型','防守型','均衡型'].map(x=>[x,x]),item?.style??'均衡型');
        const source=node('textarea');source.value=JSON.stringify(item?.strategy??state.rules?.example??{},null,2);
        const upload=node('input');upload.type='file';upload.accept='.json,application/json';upload.onchange=async()=>{if(upload.files[0])source.value=await upload.files[0].text();};
        editor.append(field('策略风格',style),field('导入 JSON 文件',upload),field('策略内容',source));
        editor.append(button('校验策略',async()=>{await api('/api/v1/strategies/validate','POST',{source:source.value});notice.textContent='当前三人赛校验通过。';}),button('模拟一局',async()=>{await api('/api/v1/strategies/validate','POST',{source:source.value});await simulate(source.value);}));
        payload=()=>({...((item||name.value.trim())?{name:name.value}:{}),style:style.value,...(!item||source.value!==JSON.stringify(item.strategy,null,2)?{source:source.value}:{})});
        if(item)editor.append(button('历史版本',async()=>{
          const {versions}=await api('/api/collection/files/'+item.id+'/versions');
          const hist=node('div');for(const v of versions){
            const row=node('p',v.name+' · '+new Date(v.created_at).toLocaleString()+' ');
            const json=JSON.stringify(v.strategy,null,2);row.append(button('复制',()=>navigator.clipboard.writeText(json)),button('下载',()=>{
              const a=node('a');a.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));a.download=v.name+'-'+v.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
            }));const detail=node('details');detail.append(node('summary','版本标识'),node('code',v.id+' · '+v.digest));row.append(detail);hist.append(row);
          }editor.querySelector('.revision-history')?.remove();hist.className='revision-history';editor.append(hist);
        }));
      }else{
        const file=select([['','未绑定'],...files.map(f=>[f.id,f.name+' · '+f.style+' · '+(f.compatible?f.targeting:f.reason)])],item?.file_id);
        const skin=select(Object.entries(skinNames),item?.skin??'dawn');
        const image=node('img');image.className='skin-preview';const sample=node('canvas');sample.width=150;sample.height=54;
        const draw=()=>{image.src='/art-'+skin.value+'.webp';image.alt=skinNames[skin.value];paintBattle(sample.getContext('2d'),150,54,{width:150,height:54,walls:[]},{tanks:[[0,40,26,0,true,0,null]],bullets:[[100,26,4,'normal',0]],lasers:[],powerups:[]},null,null,[skinColors(skin.value)]);};skin.onchange=draw;draw();
        const ranked=node('input');ranked.type='checkbox';ranked.checked=Boolean(item?.ranked);
        const cards=node('div');cards.className='skin-cards';cards.setAttribute('role','group');cards.setAttribute('aria-label','选择坦克皮肤');
        for(const [key,title] of Object.entries(skinNames)){
          const card=button(title,()=>{skin.value=key;skin.dispatchEvent(new Event('change'));});
          const art=node('img');art.src='/art-'+key+'.webp';art.alt='';card.prepend(art);card.dataset.skin=key;cards.append(card);
        }
        skin.onchange=()=>{draw();for(const b of cards.children)b.setAttribute('aria-pressed',b.dataset.skin===skin.value);};
        skin.onchange();
        editor.append(field('绑定策略',file),cards,field('皮肤及配套子弹',skin),image,sample,field('设为出战坦克',ranked));
        payload=()=>({name:name.value,fileId:file.value||null,skin:skin.value,ranked:ranked.checked});
      }
      const url='/api/collection/'+(fileMode?'files':'tanks')+(item?'/'+item.id:'');
      async function update(method,data){await api(url,method,data);await reload();await render(path);}
      editor.append(button('保存',()=>update(item?'PATCH':'POST',payload())));
      if(item)editor.append(button('删除',async()=>{if(confirm('删除「'+item.name+'」？'))await update('DELETE');}));
      name.focus();
    };
    const items=fileMode?files:tanks;
    const add=button(fileMode?'新建策略':'创建坦克',()=>edit(null));area.replaceChildren(add,button(fileMode?'刷新策略':'刷新坦克',()=>render(path)),notice,list,editor);notice.setAttribute('role','status');
    for(const item of items){const b=button(item.name,()=>edit(item));const row=node('article');if(!fileMode&&item.skin){const thumbnail=node('img');thumbnail.src='/art-'+item.skin+'.webp';thumbnail.alt=skinNames[item.skin];thumbnail.width=76;thumbnail.height=42;row.append(thumbnail);}row.append(b,node('span',fileMode?item.style+' · '+item.version_name+' · '+item.description+' · '+(item.compatible?item.targeting:'需修改：'+item.reason):(item.file_name??'未绑定')+' · '+(skinNames[item.skin]??'经典外观')));list.append(row);}
    if(fileMode){
      const {items:archive}=await api('/api/historical-strategies');
      if(seq!==sequence)return;
      if(archive.length){
        const panel=node('details');panel.append(node('summary','待导入的历史策略 · '+archive.filter(a=>!a.file_id).length+' 份'));
        for(const a of archive){
          const entry=node('details');entry.append(node('summary',a.name+(a.file_id?' · 已导入':'')),node('p',a.rule_version+' · '+a.id+' · '+a.digest+' · '+new Date(a.created_at).toLocaleString()),node('pre',JSON.stringify(a.strategy,null,2)));
          entry.append(button('复制',()=>navigator.clipboard.writeText(JSON.stringify(a.strategy,null,2))),button('下载',()=>{const link=node('a');link.href=URL.createObjectURL(new Blob([JSON.stringify(a.strategy,null,2)]));link.download=a.name+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);}));
          if(!a.file_id)entry.append(button('导入为策略文件',async()=>{await api('/api/collection/files','POST',{importId:a.id});await render(path);}));
          panel.append(entry);
        }area.append(panel);
      }
    }
    if(!items.length)edit(null);
  }
  return {render};
}
import {paintBattle} from './replay-render.mjs';
import {skinColors} from './skins.mjs';
