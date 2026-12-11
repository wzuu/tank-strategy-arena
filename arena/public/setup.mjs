import {openPromptTask} from './ai-workflow.mjs';
import {MAX_TANKS} from './collection-limits.mjs';
import {strategyLabel} from './strategy-label.mjs';
import {skinPicker} from './skin-picker.mjs';
import {availableSkins,skinNames} from './skins.mjs';
const steps=['tank','skin','file','apply'];
const $=id=>document.getElementById(id);
const option=(value,text)=>new Option(text,value);

export function initSetup({state,api,simulate,loadLoadout,refreshAccess}){
  let owner=null,draft={},files=[],tanks=[],ownedSkins=[],sequence=0,loading=false;
  const selectedTank=()=>tanks.find(t=>t.id===draft.tank);
  const selectedFile=()=>files.find(f=>f.id===draft.file);
  const key=()=>'arena-setup:'+owner;
  function store(){
    try{sessionStorage.setItem(key(),JSON.stringify(draft));}catch{}
  }
  function loadOwner(id){
    if(owner===id)return;
    owner=id;files=[];tanks=[];ownedSkins=[];draft={};
    try{draft=JSON.parse(sessionStorage.getItem(key()))??{};}catch{}
    if(!draft || typeof draft!=='object' || Array.isArray(draft))draft={};
    if(!steps.includes(draft.step) && draft.step!=='ai')draft.step='tank';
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
    store();paint();if(step==='ai')refreshAccess();
  }
  function paint(){
    const tank=selectedTank(),file=selectedFile(),bound=files.find(f=>f.id===tank?.file_id),step=draft.step;
    for(const panel of $('setupForm').querySelectorAll('[data-panel]'))panel.hidden=panel.dataset.panel!==step;
    const index=steps.indexOf(step==='ai'?'file':step);
    $('setupProgress').textContent='第 '+(index+1)+' / '+steps.length+' 步 · '+['选择坦克','选择皮肤','选择策略','确认配置'][index];
    $('setupBack').hidden=index===0 || step==='ai';
    $('setupNext').hidden=step==='apply'||step==='ai';
    $('setupNext').disabled=loading||!tank||(step==='file'&&!file?.compatible);

    $('setupTank').replaceChildren(option('','请选择坦克'),...tanks.map(t=>option(t.id,t.name)));
    $('setupTank').value=draft.tank??'';
    $('setupCurrent').textContent=tank?'已保存：'+tank.name+' · '+(skinNames[tank.skin]??'经典外观')+' · '+(bound?strategyLabel(bound):'未绑定'):'创建一辆坦克，或从列表选择已有车辆。';
    $('setupFile').replaceChildren(option('','请选择策略'),...files.map(f=>option(f.id,strategyLabel(f))));
    $('setupFile').value=draft.file??'';
    $('setupFileDetail').textContent=file?file.description+(file.compatible?'':' · '+file.reason):files.length?'选择策略可查看打法说明。':'当前没有策略，可以请 AI 创建。';
    const group=$('setupSkins'),classic=Boolean(tank&&!tank.skin);
    if(!group.children.length||Boolean(group.querySelector('[data-skin=legacy]'))!==classic||group.dataset.owner!==owner||group.dataset.owned!==ownedSkins.join()){
      skinPicker(group,classic?'legacy':draft.skin,skin=>{draft.skin=skin;delete draft.applied;store();paint();},state.user?.colors,ownedSkins);
      group.dataset.owner=owner;group.dataset.owned=ownedSkins.join();
    }
    for(const b of group.children)b.setAttribute('aria-pressed',String(b.dataset.skin===draft.skin));
    $('setupSummary').textContent=[tank?.name??'尚未选择坦克',skinNames[draft.skin]??'经典外观',file?strategyLabel(file):'尚未选择策略'].join(' · ');
    $('setupApply').disabled=loading||!tank||!file?.compatible;
    const applied=draft.applied;
    const ready=Boolean(applied&&tank&&file&&applied.tank===tank.id&&applied.file===tank.file_id&&applied.file===file.id&&applied.revision===file.revision&&(tank.skin??'legacy')===draft.skin&&applied.skin===draft.skin);
    $('setupSaved').textContent=ready?'已保存：'+tank.name+' · '+(skinNames[tank.skin]??'经典外观')+' · '+strategyLabel(file):'';
    $('setupPlay').hidden=!ready;
    $('setupCreate').disabled=loading||tanks.length>=MAX_TANKS;
    $('setupCreate').title=tanks.length>=MAX_TANKS?'最多创建 '+MAX_TANKS+' 辆坦克。':'';
  }
  async function refresh({feedback=false,selectId}={}){
    if(!state.user)return;
    loadOwner(state.user.id);
    const serial=++sequence;
    loading=true;paint();
    try{
      const [garage,library,inventory]=await Promise.all([api('/api/collection/tanks'),api('/api/collection/files'),api('/api/account/inventory')]);
      if(serial!==sequence||owner!==state.user?.id)return;
      files=library.files;tanks=garage.tanks;ownedSkins=inventory.ownedSkins??[];
      if(draft.skin && draft.skin!=='legacy' && !availableSkins(ownedSkins).some(([id])=>id===draft.skin))draft.skin=selectedTank()?.skin??'legacy';
      if(draft.step==='ai'&&!draft.beforeAI)draft.beforeAI=files.map(f=>f.id);
      if(selectId||!selectedTank())pickTank(tanks.find(t=>t.id===selectId)??tanks.find(t=>t.ranked)??tanks[0]);
      if(!selectedFile())draft.file='';
      if(!selectedTank() && draft.step!=='tank')draft.step='tank';
      if(draft.step==='apply'&&!selectedFile()?.compatible)draft.step='file';
      if(feedback){
        const added=files.filter(f=>!draft.beforeAI?.includes(f.id));
        $('setupStatus').textContent=draft.beforeAI?(added.length?'已收到：'+added.map(strategyLabel).join('、')+'。请选择要应用的策略。':'还没收到新策略。请确认工具已完成上传，然后再刷新。'):'策略列表已刷新。';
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
  $('setupNext').onclick=()=>setStep(steps[steps.indexOf(draft.step)+1]);
  $('setupBack').onclick=()=>setStep(steps[steps.indexOf(draft.step)-1]);
  for(const button of $('setupPage').querySelectorAll('[data-step]'))button.onclick=()=>setStep(button.dataset.step);
  $('setupTank').onchange=()=>{pickTank(tanks.find(t=>t.id===$('setupTank').value));store();paint();};
  $('setupFile').onchange=()=>{draft.file=$('setupFile').value;delete draft.applied;store();paint();};
  $('setupIntent').oninput=()=>{draft.intent=$('setupIntent').value;store();};
  const createDialog=$('setupCreateDialog'),createForm=$('setupCreateForm');
  $('setupCreate').onclick=()=>{$('setupName').value='';$('setupCreateError').textContent='';createDialog.showModal();$('setupName').focus();};
  $('setupCancel').onclick=()=>createDialog.close();
  createForm.onsubmit=async event=>{
    event.preventDefault();
    if(createForm.inert)return;
    createForm.inert=true;
    createDialog.oncancel=e=>e.preventDefault();
    try{
      const {id}=await api('/api/collection/tanks','POST',{name:$('setupName').value,skin:'dawn'});
      createDialog.close();await refresh({selectId:id});$('setupNext').focus();
    }catch(e){$(createDialog.open?'setupCreateError':'setupStatus').textContent=e.message;}
    finally{createForm.inert=false;createDialog.oncancel=null;}
  };
  action('setupCopy',()=>openPromptTask($('setupIntent').value));
  action('setupReturn',async()=>{setStep('file');await refresh({feedback:true});});
  action('setupRefresh',()=>refresh({feedback:true}));
  action('setupApply',async()=>{
    const tank=selectedTank(),file=selectedFile(),skin=draft.skin;
    const {versionId}=await api('/api/collection/tanks/'+tank.id,'PATCH',{fileId:file.id,...(skin==='legacy'?{}:{skin})});
    draft.applied={tank:tank.id,version:versionId,file:file.id,revision:file.revision,skin};store();
    await refresh();await loadLoadout();
  });
  action('setupPlay',()=>simulate({tank:draft.applied.tank,version:draft.applied.version}));
  return {open:()=>refresh().then(()=>{if(draft.step==='ai')refreshAccess();}).catch(e=>{$('setupStatus').textContent=e.message;})};
}
