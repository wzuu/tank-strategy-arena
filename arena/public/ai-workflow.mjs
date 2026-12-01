function trainingPrompt(origin,token) {
  return [
    '请为我在坦克策略竞技场生成一份可以出战的策略，并上传为我的待选草稿。',
    '先打开公开接口说明 '+origin+'/training-api，再从 '+origin+'/api/rules 获取当前规则、JSON Schema 和示例。',
    '使用下面的请求头访问本站的个人接口。仅向 '+origin+' 发送此凭据，最终回复中请省略密钥。',
    'Authorization: Bearer '+token,
    '查询 /api/v1/training/matches?type=all 获取我的练习及排位历史，按需翻页并下载有代表性的回放，结合局次和赛果改进策略。如果没有历史数据，就根据当前规则生成我的第一份策略。',
    '按接口说明用 /api/v1/strategies/validate 校验策略 JSON，修正校验错误后提交到 /api/v1/strategy-drafts。返回成功响应中的草稿 ID，并简要说明策略思路，之后我会在工作台选择并绑定。'
  ].join('\n\n');
}

export function initAiWorkflow(api,{getUser,login,ready=()=>true}) {
  const root=document.getElementById('aiWorkflow');
  root.innerHTML=`
    <div class="stack">
      <div class="row wrap">
        <button type="button" class="primary" id="copyAiPrompt" aria-describedby="aiDisclosure">复制 AI 提示词</button>
      </div>
      <p class="hint" id="aiDisclosure">复制内容含你的个人 AI 密钥。交给 AI 后，它可读取你的练习和排位记录、下载回放并上传策略草稿。</p>
      <details id="aiSettings">
        <summary>AI 高级设置</summary>
        <div class="stack">
          <a id="openAiDocs" href="/training-api" target="_blank" rel="noopener noreferrer">打开公开接口说明</a>
          <p id="aiKeyMeta" role="status"></p>
          <p class="hint">替换或撤销会同时停用当前密钥和此账号的所有旧版 AI 授权。</p>
          <div class="row wrap">
            <button type="button" id="copyAiKey">复制当前密钥</button>
            <button type="button" id="replaceAiKey" disabled>替换密钥</button>
            <button type="button" id="revokeAiKey" disabled>撤销全部密钥</button>
          </div>
        </div>
      </details>
      <p id="aiFeedback" class="notice" role="status"></p>
    </div>`;
  const $=id=>root.querySelector('#'+id);
  const settings=$('aiSettings'),prompt=$('copyAiPrompt'),copyKey=$('copyAiKey');
  const replace=$('replaceAiKey'),revoke=$('revokeAiKey'),feedback=$('aiFeedback'),meta=$('aiKeyMeta');
  let generation=0,read=0,busy=false,status=null;

  function renderButtons() {
    prompt.disabled=busy || !ready();
    copyKey.disabled=prompt.disabled || !getUser();
    const hasKey=Boolean(status?.key || status?.hasLegacy);
    replace.disabled=busy || !hasKey || !status?.canIssue;
    revoke.disabled=busy || !hasKey;
  }
  async function refresh() {
    const serial=++read,user=getUser();
    status=null;
    renderButtons();
    if (!settings.open) return;
    meta.textContent=user?'正在读取授权状态…':'登录后可管理 AI 密钥。';
    if (!user) return;
    const current=()=>serial===read && settings.open && user.id===getUser()?.id;
    try {
      const data=await api('/api/ai-key');
      if (!current()) return;
      status=data;
      const issued=data.key?'签发于 '+new Date(data.key.createdAt).toLocaleString('zh-CN')+'。':'尚未领取统一密钥。';
      const expires=data.accessExpiresAt?'邀请码授权截止于 '+new Date(data.accessExpiresAt).toLocaleString('zh-CN')+'。':'无固定到期时间。';
      meta.textContent=issued+expires+(data.hasLegacy?'此账号仍有旧版授权。':'此账号没有旧版授权。');
      renderButtons();
    } catch {
      if (current()) meta.textContent='暂时无法读取密钥状态，请重新展开高级设置重试。';
    }
  }
  function reset() {
    generation++;
    read++;
    busy=false;
    status=null;
    feedback.textContent='';
    meta.textContent='';
    settings.open=false;
    renderButtons();
  }

  async function act(action) {
    if (busy) return;
    const user=getUser();
    if (!user) { login(); return; }
    const serial=generation;
    const current=()=>serial===generation && user.id===getUser()?.id && location.pathname==='/workbench';
    busy=true;
    renderButtons();
    feedback.textContent='';
    try {
      if (action==='rotate' || action==='revoke') {
        if (action==='rotate') await api('/api/ai-key/rotate','POST',{});
        else await api('/api/ai-key','DELETE');
        if (current()) feedback.textContent=action==='rotate'?'已替换密钥，下次复制将使用新密钥。':'已撤销全部 AI 密钥。';
      } else {
        const clipboard=navigator.clipboard;
        if (!clipboard?.writeText && !clipboard?.write) throw new Error('浏览器无法使用剪贴板，请在 HTTPS 或本机页面重试。');
        const prepared=api('/api/ai-key/prepare','POST',{});
        const content=prepared.then(({token})=>{
          if (!current()) throw new Error('已离开工作台。');
          return action==='prompt' ? trainingPrompt(location.origin,token) : token;
        });
        // Start the write inside the click gesture, including browsers that check activation before awaiting the key.
        const writes=[];
        if (typeof ClipboardItem==='function' && clipboard.write) {
          const blob=content.then(value=>new Blob([value],{type:'text/plain'}));
          const item=new ClipboardItem({'text/plain':blob});
          // A denied clipboard write can finish before the browser consumes the item's promise.
          writes.push(blob,item.getType('text/plain'));
          writes.push(clipboard.write([item]));
        } else {
          writes.push(content.then(value=>clipboard.writeText(value)));
        }
        const [keyResult,...copyResults]=await Promise.allSettled([prepared,...writes]);
        if (!current()) return;
        if (keyResult.status==='rejected') throw keyResult.reason;
        if (copyResults.some(result=>result.status==='rejected')) throw new Error('复制未成功，请允许本站使用剪贴板，再点一次复制。');
        feedback.textContent=action==='prompt'?'已复制含个人 AI 密钥的提示词。':'已复制当前 AI 密钥。';
      }
    } catch(error) {
      if (current()) feedback.textContent=error.message || '操作未完成，请重试。';
    } finally {
      if (current()) {
        busy=false;
        renderButtons();
        if (settings.open) await refresh();
      }
    }
  }
  prompt.addEventListener('click',()=>act('prompt'));
  copyKey.addEventListener('click',()=>act('key'));
  replace.addEventListener('click',()=>act('rotate'));
  revoke.addEventListener('click',()=>act('revoke'));
  settings.addEventListener('toggle',refresh);
  window.addEventListener('pagehide',reset);
  reset();
  return {refresh,reset};
}
