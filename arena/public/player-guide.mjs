export function initPlayerGuide({state,api,bind,option,when,showDialog,copyRules,setStrategy,loadTanks,startBatch}) {
  const $=id=>document.getElementById(id);
  const feedback=message=>{ $('guideFeedback').textContent=message; };
  let drafts=[],draftRead=0,binding=false;
  let tankChoices='';
  const pendingKey='arena-pending-strategy-draft';
  function pendingSource() {
    try { return sessionStorage.getItem(pendingKey); }
    catch { return null; }
  }
  function selection() {
    const version=state.versions.find(v=>v.id===$('versions').value && v.rule_version===state.rules?.version);
    return version ? {tank:$('tanks').value,version:version.id} : null;
  }
  function render() {
    const member=Boolean(state.user);
    $('guideGuest').hidden=member;
    $('guideMember').hidden=!member;
    $('saveDraft').textContent=member?'保存为待绑定草稿':'登录并保存草稿';
    if (!member) return;
    const chosen=selection();
    const tank=state.tanks.find(t=>t.id===chosen?.tank);
    const selectedVersion=state.versions.find(v=>v.id===chosen?.version);
    $('guideTitle').textContent=tank?'练习你的坦克策略':'创建你的坦克策略';
    $('guideIntro').textContent=tank?'先用当前版本练习十局，回看每一局或授权 AI 复盘。也可以导入改进后的策略再比较结果。':
      '把提示词交给 AI 生成策略 JSON，再导入竞技场。支持 API 的工具也可以按说明直接上传草稿。';
    $('guideStep').textContent=tank?'坦克与练习':drafts.length?'为策略绑定坦克':'选择策略草稿';
    $('draftEmpty').hidden=Boolean(drafts.length);
    $('bindDraft').hidden=!drafts.length;
    $('guideReady').hidden=!chosen;
    $('guideBatch').disabled=Boolean(state.batchPending);
    $('guideTanks').hidden=!state.tanks.length;
    $('guideSelection').textContent=tank?'当前坦克 '+tank.name+' · 策略 '+selectedVersion.digest.slice(0,8):'';
    const key=JSON.stringify(state.tanks.map(t=>[t.id,t.name]));
    if (key!==tankChoices) {
      tankChoices=key;
      const previous=$('draftTarget').value;
      $('draftTarget').replaceChildren(option('','新建坦克'),...state.tanks.map(t=>option(t.id,t.name)));
      if (state.tanks.some(t=>t.id===previous)) $('draftTarget').value=previous;
      nameField();
    }
  }
  function nameField() {
    const create=!$('draftTarget').value;
    $('draftNameLabel').hidden=!create;
    $('draftTankName').required=create;
  }
  async function refreshDrafts(preferred) {
    if (!state.user) return;
    const read=++draftRead;
    const data=await api('/api/strategy-drafts');
    if (read!==draftRead) return;
    drafts=data.drafts;
    const previous=preferred ?? $('draftChoice').value;
    $('draftChoice').replaceChildren(...drafts.map(d=>option(d.id,d.digest.slice(0,8)+' · '+when(d.created_at))));
    if (drafts.some(d=>d.id===previous)) $('draftChoice').value=previous;
    render();
  }
  async function saveDraft(source) {
    if (!state.user) {
      try { sessionStorage.setItem(pendingKey,source); }
      catch { throw new Error('当前浏览器无法暂存策略。请先保留 JSON，再登录导入。'); }
      showDialog('account');
      $('accountFeedback').textContent='登录后会将这份策略保存为你的草稿。';
      return;
    }
    const {draft}=await api('/api/strategy-drafts','POST',{source});
    if (pendingSource()!==null) sessionStorage.removeItem(pendingKey);
    await refreshDrafts(draft.id);
    $('workbench').close();
    feedback('已保存草稿，选择坦克或输入新坦克名称后即可绑定。');
    $('draftChoice').focus();
  }
  async function resumeDraft() {
    const source=pendingSource();
    if (!source || !state.user) return;
    try { await saveDraft(source); }
    catch(error) {
      $('strategy').value=source;
      showDialog('workbench');
      $('strategyStatus').textContent=error.message+' 可在工作台重试保存草稿。';
    }
  }
  $('account').addEventListener('close',()=>{
    if (state.user || document.querySelector('dialog[open]')) return;
    const source=pendingSource();
    if (!source) return;
    sessionStorage.removeItem(pendingKey);
    $('strategy').value=source;
    showDialog('workbench');
    $('strategy').focus();
  });
  bind('guidePrompt','click',()=>copyRules('guideFeedback'),'guideFeedback');
  bind('guideApi','click',async()=>{
    try {
      await navigator.clipboard.writeText($('guideDoc').href);
      feedback('已复制公开的 AI 接口说明地址。');
    } catch {
      $('guideDoc').focus();
      feedback('可以从「打开接口说明」复制链接地址。');
    }
  },'guideFeedback');
  bind('guideImport','click',()=>{showDialog('workbench');$('strategy').focus();});
  bind('guideLogin','click',()=>showDialog('account'));
  bind('guideAuthorize','click',()=>{
    showDialog('account');
    if (state.user) {
      $('uploadAccess').open=true;
      $('uploadAccess').querySelector('summary').focus();
    }
  });
  bind('guideTanks','click',()=>{showDialog('account');$('tanks').focus();});
  bind('guideRank','click',()=>{showDialog('account');$('queue').focus();});
  bind('guideHistory','click',()=>showDialog('historyPanel'));
  bind('refreshDrafts','click',async()=>{await refreshDrafts();feedback('已刷新策略草稿。');},'guideFeedback');
  bind('draftTarget','change',nameField);
  bind('inspectDraft','click',async()=>{
    const {draft}=await api('/api/strategy-drafts/'+$('draftChoice').value);
    setStrategy(draft.strategy);
    showDialog('workbench');
  },'guideFeedback');
  bind('deleteDraft','click',async()=>{
    const id=$('draftChoice').value;
    if (!id || !window.confirm('移除所选草稿？已绑定的坦克仍可使用原策略版本。')) return;
    await api('/api/strategy-drafts/'+id,'DELETE');
    await refreshDrafts();
    feedback('已移除所选草稿。');
  },'guideFeedback');
  bind('bindDraft','submit',async event=>{
    event.preventDefault();
    if (binding) return;
    const id=$('draftChoice').value;
    const target=$('draftTarget').value;
    const button=$('bindDraft').querySelector('[type=submit]');
    binding=true;
    button.disabled=true;
    try {
      const body=target?{tank:target}:{name:$('draftTankName').value.trim()};
      const {tank,version}=await api('/api/strategy-drafts/'+id+'/bind','POST',body);
      await loadTanks(tank.id,version.id);
      $('draftTarget').value=tank.id;
      nameField();
      feedback('已将策略绑定到「'+tank.name+'」。');
      $('guideBatch').focus();
    } finally {
      binding=false;
      button.disabled=false;
    }
  },'guideFeedback');
  bind('guideBatch','click',()=>startBatch(selection()),'guideFeedback');
  return {render,refreshDrafts,saveDraft,resumeDraft,selection};
}
