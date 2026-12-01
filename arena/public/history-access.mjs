export function initKeyAccess(api,formatTime,details,endpoint) {
  const panel=details.closest('dialog');
  const control=name=>details.querySelector('[data-key="'+name+'"]');
  const token=control('token'),issue=control('issue'),revoke=control('revoke'),retry=control('retry');
  let revision=0,pendingChange,expiryTimer,accessExpiresAt,canIssue=false;
  const visible=()=>panel.open && details.open;
  const current=request=>request===revision && visible();

  function reveal(enabled) {
    token.type=enabled?'text':'password';
    control('show').textContent=enabled?'隐藏密钥':'显示密钥';
    control('show').setAttribute('aria-pressed',String(enabled));
  }
  function clearSecret() {
    token.value='';
    reveal(false);
    control('secret').hidden=true;
  }
  function resetView() {
    revision++;
    clearTimeout(expiryTimer);
    clearSecret();
    issue.disabled=true;
    revoke.hidden=true;
    retry.hidden=true;
    for (const name of ['meta','expiry','feedback']) control(name).textContent='';
  }
  function display(key) {
    const cutoff=key?.expiresAt ?? accessExpiresAt;
    const remaining=cutoff ? Date.parse(cutoff)-Date.now() : Infinity;
    issue.disabled=!canIssue || remaining<=0;
    issue.textContent=key?'替换现有密钥':'签发密钥';
    revoke.hidden=!key;
    control('meta').textContent=key?'签发时间 '+formatTime(key.createdAt)+'。':'尚未签发密钥。';
    let expiry=cutoff?(key?'密钥到期时间 ':'邀请码到期时间 ')+formatTime(cutoff)+'。':'';
    if (remaining<=0) expiry+='邀请码已到期，无法签发新密钥。';
    else if (!canIssue) expiry+='当前账号无法签发新密钥。';
    else if (!cutoff) expiry='密钥无固定到期时间。';
    if (key && remaining>0) expiry+='替换或撤销会使当前密钥立即失效。';
    control('expiry').textContent=expiry;
    if (remaining<=0) clearSecret();
    else if (cutoff) expiryTimer=setTimeout(()=>display(key),Math.min(remaining+1,2_147_483_647));
  }
  async function manage(method) {
    resetView();
    const request=revision;
    if (!visible()) return;
    control('meta').textContent=method==='GET'?'正在读取密钥状态。':'正在更新密钥。';
    let operation;
    try {
      // A just-closed dialog may still have a committed change in flight.
      if (pendingChange) await pendingChange.catch(()=>{});
      if (!current(request)) return;
      operation=api(endpoint,method,method==='POST'?{}:undefined);
      if (method!=='GET') pendingChange=operation;
      const data=await operation;
      if (!current(request)) return;
      if (method==='GET') {
        accessExpiresAt=data.accessExpiresAt;
        canIssue=data.canIssue;
        display(data.key);
      } else if (method==='POST') {
        display({createdAt:data.createdAt,expiresAt:data.expiresAt});
        if (!issue.disabled) {
          token.value=data.token;
          control('secret').hidden=false;
        }
      } else {
        display(null);
        control('feedback').textContent='密钥已撤销。';
      }
    } catch(error) {
      if (!current(request)) return;
      control('meta').textContent='';
      control('feedback').textContent=error.message;
      retry.hidden=false;
    } finally {
      if (operation && pendingChange===operation) pendingChange=null;
    }
  }
  function close() {
    details.open=false;
    resetView();
  }
  details.addEventListener('toggle',()=>visible()?manage('GET'):resetView());
  panel.addEventListener('close',close);
  window.addEventListener('pagehide',close);
  issue.addEventListener('click',()=>manage('POST'));
  revoke.addEventListener('click',()=>manage('DELETE'));
  retry.addEventListener('click',()=>manage('GET'));
  control('show').addEventListener('click',()=>reveal(token.type==='password'));
  control('copy').addEventListener('click',async()=>{
    const request=revision;
    try {
      await navigator.clipboard.writeText(token.value);
      if (current(request)) control('feedback').textContent='密钥已复制。';
    } catch {
      if (!current(request) || !token.value) return;
      reveal(true);
      token.focus();
      token.select();
      control('feedback').textContent='已选中密钥，请手动复制。';
    }
  });
}
