export function trainingPrompt(origin) {
  return '请帮我管理坦克策略竞技场。每次创建或优化策略前，先读取最新提示词 '+origin+'/strategy-prompt 和公开接口说明 '+origin+'/training-api。用授权工具读取本人对局，按当场版本、风格与我的委托修改指定策略文件。';
}
export function initAiWorkflow(api,{getUser}) {
  const root=document.getElementById('aiWorkflow');
  root.innerHTML=`<div class="action-group"><button id="copyAiPrompt">复制 AI 提示词</button>
  <a href="/strategy-prompt" target="_blank" rel="noopener">阅读最新提示词</a></div>
  <details id="aiSettings"><summary>密钥与工具授权</summary>
  <p>个人密钥用于发起接入申请。请核对工具名称、申请编号和权限后批准。</p>
  <div class="action-group"><button id="copyAiKey">复制我的 API 密钥</button><button id="replaceAiKey">重新生成密钥</button></div>
  <p id="aiKeyMeta"></p><div id="toolList"></div></details><p id="aiFeedback" role="status"></p>`;
  const $=id=>root.querySelector('#'+id);
  let serial=0,status=null;
  function reset(){serial++;status=null;$('aiSettings').open=false;$('toolList').replaceChildren();$('aiFeedback').textContent='';}
  const scopeNames={history:'读取本人记录与回放',strategies:'管理策略文件',tanks:'管理坦克',practice:'发起练习',ranked:'发起排位',simulate:'候选试跑'};
  async function refresh(){
    if(!$('aiSettings').open||!getUser())return;
    const s=++serial;
    try{
      const [info,tools]=await Promise.all([api('/api/ai-key'),api('/api/tools')]);
      if(s!==serial)return;
      status=info;
      $('copyAiKey').textContent=info.key?'复制我的 API 密钥':'生成并复制 API 密钥';
      $('copyAiKey').disabled=!info.canIssue;$('replaceAiKey').disabled=!info.canIssue||!info.key&&!info.hasLegacy;
      $('aiKeyMeta').textContent=(info.accessExpiresAt?'截止 '+new Date(info.accessExpiresAt).toLocaleString():'无固定到期日')+(info.hasLegacy?'。该账号仍有旧版授权。':'。');
      $('toolList').replaceChildren(...tools.map(tool=>{
        const row=document.createElement('p'),action=document.createElement('button');
        row.append(tool.name+' · '+tool.id+' · '+tool.scopes.map(k=>scopeNames[k]).join('、')+' ');
        action.textContent=tool.status==='pending'?'批准接入':'停用';
        action.onclick=()=>act(async()=>{
          if(tool.status==='pending'&&!confirm('批准该申请列出的操作？此前直接使用个人密钥的工具需要分别接入。'+(status.hasLegacy?'旧版凭据将失效。':'')))return;
          await api('/api/tools/'+tool.id,tool.status==='pending'?'POST':'DELETE',{});
          await refresh();
        });row.append(action);return row;
      }));
    }catch(e){if(s===serial)$('aiFeedback').textContent=e.message;}
  }
  async function act(fn){try{await fn();}catch(e){$('aiFeedback').textContent=e.message||'操作失败，请重试。';}}
  $('copyAiPrompt').onclick=()=>act(async()=>{await navigator.clipboard.writeText(trainingPrompt(location.origin));$('aiFeedback').textContent='已复制公开接入说明。';});
  $('copyAiKey').onclick=()=>act(async()=>{
    const current=getUser()?.id,s=serial;
    const value=api('/api/ai-key/prepare','POST',{}).then(r=>{
      if(s!==serial||!current||getUser()?.id!==current)throw Error('账号状态已改变。');return r.token;
    });
    if(typeof ClipboardItem==='function'&&navigator.clipboard.write){
      const blob=value.then(v=>new Blob([v],{type:'text/plain'}));
      const results=await Promise.allSettled([value,blob,navigator.clipboard.write([new ClipboardItem({'text/plain':blob})])]);
      if(results.some(r=>r.status==='rejected'))throw Error('复制未成功，请重试。');
    }else await navigator.clipboard.writeText(await value);
    $('aiFeedback').textContent='已复制我的 API 密钥。';await refresh();
  });
  $('replaceAiKey').onclick=()=>act(async()=>{
    if(!confirm('重新生成后，旧密钥、工具授权及待批准申请将立即失效。'+(status?.hasLegacy?'旧版授权也会失效。':'')))return;
    await api('/api/ai-key/rotate','POST',{});$('aiFeedback').textContent='已重新生成，请复制新密钥。';await refresh();
  });
  $('aiSettings').ontoggle=refresh;
  const reload=document.createElement('button');reload.textContent='刷新接入申请';reload.onclick=refresh;$('aiSettings').append(reload);
  return {reset,refresh};
}
