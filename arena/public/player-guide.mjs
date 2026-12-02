import validate from './generated/validate.mjs';
import {paintBattle} from './replay-render.mjs';
import {LIMITS} from './generated/strategy-spec.mjs';

export function initPlayerGuide({state,api,bind,option,when,showDialog,setStrategy,loadLoadout}) {
  const $=id=>document.getElementById(id);
  const feedback=message=>{ $('guideFeedback').textContent=message; };
  const pendingKey='arena-pending-strategy-submit';
  let colorOwner=null;
  function previewColors() {
    const canvas=$('colorPreview'),colors={tank:$('tankColor').value,bullet:$('bulletColor').value};
    paintBattle(canvas.getContext('2d'),canvas.width,canvas.height,{width:100,height:32,walls:[]},
      {tanks:[[0,25,16,0,true,0,null]],bullets:[[65,16,4,'standard',0],[80,16,3,'standard',0]],lasers:[],powerups:[]},null,null,[colors]);
  }
  $('colorForm').addEventListener('input',()=>{previewColors();$('colorFeedback').textContent='';});
  bind('colorForm','submit',async event=>{
    event.preventDefault();
    const owner=state.user?.id;
    if (!owner || $('saveColors').disabled) return;
    const colors={tank:$('tankColor').value,bullet:$('bulletColor').value};
    $('saveColors').disabled=true;
    try {
      const saved=await api('/api/colors','POST',colors);
      if (state.user?.id!==owner) return;
      state.user.colors=saved.colors;
      $('colorFeedback').textContent=$('tankColor').value===saved.colors.tank && $('bulletColor').value===saved.colors.bullet
        ? '配色已保存，将用于新对战。':'配色已保存。预览中还有未保存的修改。';
    } finally { $('saveColors').disabled=false; }
  },'colorFeedback');
  let draftRead=0,garageRead=0,submitting=false,submission=null,displayed=null;
  function pending() {
    try {return JSON.parse(sessionStorage.getItem(pendingKey));} catch {return null;}
  }
  function openEditor(edit=false) {
    showDialog('workbench');
    if (edit && !matchMedia('(pointer: coarse)').matches) $('strategy').focus();
  }
  function selection() {
    const {tank,version}=state.loadout ?? {};
    return tank && version?{tank:tank.id,version:version.id}:null;
  }
  function versionActions(version) {
    const group=document.createElement('div'),controls=document.createElement('div'),status=document.createElement('p');
    controls.className='row wrap';
    status.className='notice';
    status.setAttribute('role','status');
    const label=(version.version_name??'出战策略');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','策略版本 '+label);
    group.append(controls,status);
    if (!version.strategy) {
      status.textContent='该版本缺少策略原文，无法复制或导出。';
      return group;
    }
    // Preserve array order and keep exported files within the existing import size limit.
    const formatted=JSON.stringify(version.strategy,null,2);
    const source=new TextEncoder().encode(formatted).length<=LIMITS.bytes?formatted:JSON.stringify(version.strategy);
    const copy=document.createElement('button'),download=document.createElement('button');
    copy.type=download.type='button';
    copy.textContent='复制策略 JSON';download.textContent='导出 JSON';
    controls.append(copy,download);
    copy.addEventListener('click',async()=>{
      try {
        if (!navigator.clipboard?.writeText) {
          status.textContent='当前浏览器无法使用剪贴板，可导出 JSON 或从版本详情中复制。';
          return;
        }
        await navigator.clipboard.writeText(source);
        status.textContent='已复制策略版本 '+label+'。';
      } catch {
        status.textContent='复制失败，请允许本站访问剪贴板，或使用导出 JSON。';
      }
    });
    download.addEventListener('click',()=>{
      let url;
      const link=document.createElement('a');
      try {
        if (!('download' in link)) throw new Error();
        url=URL.createObjectURL(new Blob([source],{type:'application/json'}));
        link.href=url;
        link.download='strategy-'+label+'-'+version.id.slice(0,8)+'.json';
        link.hidden=true;
        group.append(link);
        link.click();
        status.textContent='已请求下载 '+link.download+'。';
      } catch {
        status.textContent='无法开始下载，请重试或复制策略 JSON。';
      } finally {
        link.remove();
        if (url) setTimeout(()=>URL.revokeObjectURL(url),60000);
      }
    });
    return group;
  }
  function versionBody(version) {
    const body=document.createElement('div');
    const metadata=document.createElement('p');
    const source=version.strategy;
    const checked=source?(validate(source)?'通过当前校验':'未通过当前校验'):'未提供策略原文';
    const ruleCount=Array.isArray(source?.rules)?source.rules.length+' 条规则 · ':'';
    metadata.textContent=ruleCount+checked+' · '+version.rule_version;
    const identity=document.createElement('p');
    identity.textContent='版本 ID '+version.id;
    body.append(metadata,identity);
    if (source) {
      const rules=document.createElement('pre');
      rules.textContent=JSON.stringify(source,null,2);
      body.append(rules);
    }
    return body;
  }
  function render() {
    const member=Boolean(state.user);
    $('colorPanel').hidden=!member;
    if (colorOwner!==state.user?.id) {
      colorOwner=state.user?.id;
      $('tankColor').value=state.user?.colors?.tank ?? '#b85d3b';
      $('bulletColor').value=state.user?.colors?.bullet ?? '#111111';
      $('colorFeedback').textContent='';
      if (member) previewColors();
    }
    $('guideGuest').hidden=member;
    $('guideMember').hidden=!member;
    $('versionPanel').hidden=!member || Boolean(state.loadoutError);
    $('otherGarage').hidden=!member;
    $('submitStrategy').textContent=member?'保存并应用到出战坦克':'登录并保存策略';
    $('submitStrategy').disabled=submitting;
    $('submitDraft').disabled=submitting;
    if (!member) return;
    const {tank,version,versions=[]}=state.loadoutError?{}:state.loadout ?? {};
    $('retryVersions').hidden=!state.loadoutError;
    $('guideSelection').textContent=state.loadoutError?'读取策略版本失败，请重新读取。':
      version?tank.name+' · '+(version.version_name??'出战策略'):state.loadout?'尚无出战策略可复制或导出。提交有效策略后即可出战。':'正在读取版本…';
    const fingerprint=JSON.stringify([version?.id,versions.map(v=>v.id),Boolean(state.loadoutError)]);
    if (displayed===fingerprint) return;
    displayed=fingerprint;
    $('currentVersionDetail').hidden=!version;
    const current=versions.find(v=>v.id===version?.id) ?? version;
    $('currentVersionActions').hidden=!current;
    $('currentVersionActions').replaceChildren(...(current?[versionActions(current)]:[]));
    $('currentVersionBody').replaceChildren(...(current?[versionBody(current)]:[]));
    const previous=versions.filter(v=>v.id!==version?.id);
    $('versionEmpty').hidden=Boolean(previous.length);
    $('versionList').replaceChildren(...previous.map(versionEntry));
  }
  function versionEntry(version) {
    const entry=document.createElement('details'),summary=document.createElement('summary');
    summary.textContent=(version.version_name??'出战策略')+' · '+when(version.created_at);
    entry.append(summary);
    entry.addEventListener('toggle',()=>{
      if (entry.open && entry.children.length===1) entry.append(versionActions(version),versionBody(version));
    });
    return entry;
  }
  async function otherVersions() {
    const read=++garageRead,tank=$('otherTank').value;
    $('otherVersions').replaceChildren();
    if (!tank) return;
    const {version,versions}=await api('/api/tanks/'+tank+'/strategies');
    if (read!==garageRead || !$('otherGarage').open) return;
    $('otherGarageStatus').textContent=versions.length?'':'这辆坦克还没有策略版本。';
    const entries=versions.map(v=>{
      const entry=versionEntry(v);
      if (v.id===version?.id) entry.querySelector('summary').prepend('该坦克当前版本 · ');
      return entry;
    });
    $('otherVersions').replaceChildren(...entries);
  }
  bind('otherGarage','toggle',async()=>{
    const read=++garageRead;
    $('otherVersions').replaceChildren();
    $('otherTank').replaceChildren();
    $('otherTankLabel').hidden=true;
    if (!$('otherGarage').open) return;
    $('otherGarageStatus').textContent='正在读取其他坦克…';
    const {tanks}=await api('/api/tanks');
    if (read!==garageRead || !$('otherGarage').open) return;
    const others=tanks.filter(tank=>tank.id!==state.loadout?.tank?.id);
    $('otherTank').replaceChildren(...others.map(tank=>option(tank.id,tank.name)));
    $('otherTankLabel').hidden=!others.length;
    $('otherGarageStatus').textContent=others.length?'':'没有其他已有坦克。';
    await otherVersions();
  },'otherGarageStatus');
  bind('otherTank','change',otherVersions,'otherGarageStatus');
  async function refreshDrafts() {
    if (!state.user) return;
    const read=++draftRead;
    const {drafts}=await api('/api/strategy-drafts');
    if (read!==draftRead) return;
    const selected=$('draftChoice').value;
    $('draftChoice').replaceChildren(...drafts.map(d=>option(d.id,d.digest.slice(0,8)+' · '+when(d.created_at))));
    if (drafts.some(d=>d.id===selected)) $('draftChoice').value=selected;
    $('legacyDrafts').hidden=!drafts.length;
  }
  async function submit(source,draft=null) {
    if (submitting) return;
    if (!submission || submission.source!==source || submission.draft!==draft) submission={source,draft,requestId:crypto.randomUUID()};
    if (!state.user) {
      try {sessionStorage.setItem(pendingKey,JSON.stringify(submission));}
      catch {throw new Error('当前浏览器无法暂存策略，请先登录。');}
      showDialog('account');
      $('accountFeedback').textContent='登录后会将这份策略设为下一场的出战版本。';
      return;
    }
    submitting=true;
    render();
    try {
      const {requestId}=submission;
      const path=draft?'/api/strategy-drafts/'+draft+'/submit':'/api/strategies';
      const result=await api(path,'POST',draft?{requestId}:{source,requestId});
      await loadLoadout();
      submission=null;
      if (pending()) sessionStorage.removeItem(pendingKey);
      $('workbench').close();
      feedback('出战策略已更新 · '+result.tank.name+' · '+(result.version.version_name??'出战策略')+'。');
      $('guideSelection').focus();
    } finally {
      submitting=false;
      render();
    }
  }
  async function resumeDraft() {
    const saved=pending();
    if (!state.user || !saved?.source) return;
    submission=saved;
    try {await submit(saved.source);}
    catch(error) {
      $('strategy').value=saved.source;
      openEditor(true);
      $('strategyStatus').textContent=error.message+' 可重试提交。';
    }
  }
  // The account dialog was replaced by a dedicated login screen; resume a pending
  // draft once the visitor signs in rather than on dialog close.
  const accountDialog=$('account');
  if (accountDialog) accountDialog.addEventListener('close',()=>{
    if (state.user || document.querySelector('dialog[open]')) return;
    const saved=pending();
    if (!saved) return;
    sessionStorage.removeItem(pendingKey);
    $('strategy').value=saved.source;
    openEditor(true);
  });
  bind('guideImport','click',()=>openEditor(true));
  bind('retryVersions','click',()=>loadLoadout(),'guideFeedback');
  bind('guideLogin','click',()=>showDialog('account'));
  bind('inspectDraft','click',async()=>{
    const {draft}=await api('/api/strategy-drafts/'+$('draftChoice').value);
    setStrategy(draft.strategy);openEditor();
  },'guideFeedback');
  bind('deleteDraft','click',async()=>{
    const id=$('draftChoice').value;
    if (!id || !window.confirm('移除所选草稿？已保存的正式版本仍可使用。')) return;
    await api('/api/strategy-drafts/'+id,'DELETE');
    await refreshDrafts();
    feedback('已移除所选草稿。');
  },'guideFeedback');
  bind('submitDraft','click',()=>submit(null,$('draftChoice').value),'guideFeedback');
  return {render,refreshDrafts,submit,resumeDraft,selection};
}
