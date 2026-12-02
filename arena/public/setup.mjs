import {paintBattle} from './replay-render.mjs';
import {skinColors,skinNames} from './skins.mjs';
const steps=['tank','skin','file','ai','apply'];
const $=id=>document.getElementById(id);
const option=(value,text)=>new Option(text,value);

export function initSetup({state,api,simulate,loadLoadout}){
  let owner=null,draft={},files=[],tanks=[],sequence=0,loading=false;
  const selectedTank=()=>tanks.find(t=>t.id===draft.tank);
  const selectedFile=()=>files.find(f=>f.id===draft.file);
  const key=()=>'arena-setup:'+owner;
  function store(){
    try{sessionStorage.setItem(key(),JSON.stringify(draft));}catch{}
  }
  function loadOwner(id){
    if(owner===id)return;
    owner=id;files=[];tanks=[];draft={};
    try{draft=JSON.parse(sessionStorage.getItem(key()))??{};}catch{}
    if(!draft || typeof draft!=='object' || Array.isArray(draft))draft={};
    if(!steps.includes(draft.step))draft.step='tank';
    $('setupStatus').textContent='';
    $('setupName').value='';
    $('setupIntent').value=draft.intent??'';
  }
  function pickTank(tank){
    draft.tank=tank?.id??'';
    draft.skin=tank?tank.skin??'legacy':'dawn';
    draft.file=tank?.file_id??'';
    delete draft.applied;
  }
  function setStep(step){
    if(step==='ai'&&draft.step!=='ai')draft.beforeAI=loading?null:files.map(f=>f.id);
    draft.step=step;
    $('setupStatus').textContent='';
    store();paint();
  }
  function paint(){
    const tank=selectedTank(),file=selectedFile(),step=draft.step;
    for(const panel of $('setupForm').querySelectorAll('[data-panel]'))panel.hidden=panel.dataset.panel!==step;
    for(const b of $('setupSteps').children)b.setAttribute('aria-current',b.dataset.step===step?'step':'false');
    $('setupTank').replaceChildren(option('','请选择坦克'),...tanks.map(t=>option(t.id,t.name)));
    $('setupTank').value=draft.tank??'';
    $('setupCurrent').textContent=tank?'已保存：'+tank.name+' · '+(skinNames[tank.skin]??'经典外观')+' · '+(tank.file_name??'未绑定'):'创建一辆坦克，或从列表选择已有车辆。';
    $('setupFile').replaceChildren(option('','请选择策略文件'),...files.map(f=>option(f.id,f.name+' · '+f.style)));
    $('setupFile').value=draft.file??'';
    $('setupFileDetail').textContent=file?file.description+(file.compatible?'':' · '+file.reason):files.length?'选择策略可查看打法说明。':'当前没有策略文件，可以请 AI 创建。';
    for(const b of $('setupSkins').children){
      b.setAttribute('aria-pressed',String(b.dataset.skin===draft.skin));
      if(b.dataset.skin==='legacy'){
        b.hidden=!tank||Boolean(tank.skin);
        if(!b.hidden)preview(b.querySelector('canvas'),state.user?.colors);
      }
    }
    $('setupSummary').textContent=[tank?.name??'尚未选择坦克',skinNames[draft.skin]??'经典外观',file?file.name+' · '+file.style:'尚未选择策略'].join(' · ');
    $('setupApply').disabled=loading||!tank||!file?.compatible;
    const applied=draft.applied;
    const ready=Boolean(applied&&tank&&file&&applied.tank===tank.id&&applied.file===tank.file_id&&applied.file===file.id&&applied.revision===file.revision&&(tank.skin??'legacy')===draft.skin&&applied.skin===draft.skin);
    $('setupSaved').textContent=ready?'已保存：'+tank.name+' · '+(skinNames[tank.skin]??'经典外观')+' · '+file.name:'';
    $('setupPlay').hidden=!ready;
    $('setupCreate').disabled=loading;
  }
  async function refresh({feedback=false,selectId}={}){
    if(!state.user)return;
    loadOwner(state.user.id);
    const serial=++sequence;
    loading=true;paint();
    try{
      const [garage,library]=await Promise.all([api('/api/collection/tanks'),api('/api/collection/files')]);
      if(serial!==sequence||owner!==state.user?.id)return;
      files=library.files;tanks=garage.tanks;
      if(draft.step==='ai'&&!draft.beforeAI)draft.beforeAI=files.map(f=>f.id);
      if(selectId||!selectedTank())pickTank(tanks.find(t=>t.id===selectId)??tanks.find(t=>t.ranked)??tanks[0]);
      if(!selectedFile())draft.file='';
      if(feedback){
        const added=files.filter(f=>!draft.beforeAI?.includes(f.id));
        $('setupStatus').textContent=draft.beforeAI?(added.length?'已收到：'+added.map(f=>f.name).join('、')+'。请选择要应用的策略。':'还没收到新策略。请确认工具已完成上传，然后再刷新。'):'策略列表已刷新。';
      }
      store();
    }finally{if(serial===sequence){loading=false;paint();}}
  }
  function action(id,fn){
    $(id).onclick=async()=>{
      const button=$(id);button.disabled=true;
      try{await fn();}catch(error){$('setupStatus').textContent=error.message;}
      finally{button.disabled=false;paint();}
    };
  }
  for(const button of $('setupPage').querySelectorAll('[data-step]'))button.onclick=()=>setStep(button.dataset.step);
  $('setupTank').onchange=()=>{pickTank(tanks.find(t=>t.id===$('setupTank').value));store();paint();};
  $('setupFile').onchange=()=>{draft.file=$('setupFile').value;delete draft.applied;store();paint();};
  $('setupIntent').oninput=()=>{draft.intent=$('setupIntent').value;store();};
  function preview(canvas,colors){
    paintBattle(canvas.getContext('2d'),130,48,{width:130,height:48,walls:[]},{tanks:[[0,33,24,0,true,0,null]],bullets:[[97,24,4,'normal',0]],lasers:[],powerups:[]},null,null,[colors]);
  }
  for(const [skin,title] of Object.entries({...skinNames,legacy:'沿用经典外观'})){
    const button=document.createElement('button'),art=new Image(),canvas=document.createElement('canvas');
    button.type='button';button.dataset.skin=skin;art.alt='';
    if(skin!=='legacy')art.src='/art-'+skin+'.webp';
    canvas.width=130;canvas.height=48;
    preview(canvas,skinColors(skin));
    if(skin!=='legacy')button.append(art);
    button.append(canvas,title);button.onclick=()=>{draft.skin=skin;delete draft.applied;store();paint();};$('setupSkins').append(button);
  }
  action('setupCreate',async()=>{
    const {id}=await api('/api/collection/tanks','POST',{name:$('setupName').value,skin:'dawn'});
    $('setupName').value='';await refresh({selectId:id});setStep('skin');
  });
  action('setupCopy',async()=>{
    const intent=$('setupIntent').value.trim();
    if(!intent)throw Error('请先写下想要的打法。');
    await navigator.clipboard.writeText('请先读取最新规则和提示词 '+location.origin+'/strategy-prompt 以及公开接口说明 '+location.origin+'/training-api。我的打法需求：'+intent+'。请校验策略，根据需要设置风格标签，按我的授权上传到我的策略列表，完成后告诉我策略名。');
    $('setupStatus').textContent='已复制公开指令，可以发给你的 AI。';
  });
  action('setupReturn',async()=>{setStep('file');await refresh({feedback:true});});
  action('setupRefresh',()=>refresh({feedback:true}));
  action('setupApply',async()=>{
    const tank=selectedTank(),file=selectedFile(),skin=draft.skin;
    const {versionId}=await api('/api/collection/tanks/'+tank.id,'PATCH',{fileId:file.id,...(skin==='legacy'?{}:{skin})});
    draft.applied={tank:tank.id,version:versionId,file:file.id,revision:file.revision,skin};store();
    await refresh();await loadLoadout();
  });
  action('setupPlay',()=>simulate({tank:draft.applied.tank,version:draft.applied.version}));
  return {open:()=>refresh().catch(e=>{$('setupStatus').textContent=e.message;})};
}
