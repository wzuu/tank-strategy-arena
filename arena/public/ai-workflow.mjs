export function trainingPrompt(origin) {
  return '请帮我管理坦克策略竞技场。每次创建或优化策略前，先读取最新提示词 '+origin+'/strategy-prompt 和公开接口说明 '+origin+'/training-api。用授权工具读取本人对局，按当场版本、风格与我的委托修改指定策略文件。';
}
export function initAiWorkflow(api,{getUser}) {
  const root=document.getElementById('aiWorkflow');
  root.innerHTML=`<section class="access-section"><h2>AI 提示词</h2><div class="action-group"><button id="copyAiPrompt">复制 AI 提示词</button><a href="/strategy-prompt" target="_blank" rel="noopener">阅读最新提示词</a></div></section>
    <section class="access-section"><h2>新建个人 API 密钥</h2><p>为每个 AI 单独创建一把密钥。持钥者可管理策略和坦克、练习和读取回放。正式排位由你亲自开始。</p>
    <form id="newKeyForm"><label>密钥名称 <input id="personalKeyName" maxlength="32" required placeholder="例如：日常教练"></label> <button id="createPersonalKey" disabled>创建密钥</button></form><p id="aiKeyMeta"></p></section>
    <section class="access-section tool-access"><header><h2>我的密钥</h2><button id="refreshTools">刷新列表</button></header><div id="toolList"></div></section><p id="aiFeedback" role="status"></p>`;
  const $=id=>root.querySelector('#'+id);
  let serial=0;
  function reset(){serial++;$('createPersonalKey').disabled=true;$('toolList').replaceChildren();$('personalKeyName').value='';$('aiKeyMeta').textContent='';$('aiFeedback').textContent='';}
  function act(fn){return async()=>{try{await fn();}catch(e){$('aiFeedback').textContent=e.message||'操作失败，请重试。';}};}
  function action(label,fn){
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=act(fn);return b;
  }
  async function copyKey(id){
    const owner=getUser()?.id;
    const value=api('/api/personal-keys/'+id+'/copy','POST',{}).then(r=>{
      if(!owner||getUser()?.id!==owner)throw Error('账号已切换。');return r.token;
    });
    if(typeof ClipboardItem==='function' && navigator.clipboard.write){
      const blob=value.then(token=>new Blob([token],{type:'text/plain'}));
      const results=await Promise.allSettled([blob,navigator.clipboard.write([new ClipboardItem({'text/plain':blob})])]);
      if(results.some(r=>r.status==='rejected'))throw Error('复制失败，请重试。');
    }else await navigator.clipboard.writeText(await value);
    $('aiFeedback').textContent='已复制我的 API 密钥。';
  }
  async function refresh(){
    if(!getUser()||!root.getClientRects().length)return;
    const ticket=++serial;
    try{
      const [status,oldTools]=await Promise.all([api('/api/personal-keys'),api('/api/tools')]);
      if(ticket!==serial)return;
      $('createPersonalKey').disabled=!status.canIssue;
      $('aiKeyMeta').textContent=status.expiresAt?'密钥截止 '+new Date(status.expiresAt).toLocaleString():'密钥有效至撤销。';
      const rows=[];
      function row(name,buttons){
        const el=document.createElement('div'),label=document.createElement('strong'),actions=document.createElement('div');
        el.className='tool-entry';label.textContent=name;actions.className='action-group';actions.append(...buttons);el.append(label,actions);rows.push(el);
      }
      for(const key of status.keys){
        const copy=action('复制密钥',()=>copyKey(key.id));copy.disabled=!status.canIssue;
        row(key.name,[copy,action('撤销',async()=>{
          if(!confirm('撤销「'+key.name+'」后，使用它的 AI 会立即失去访问权限。'))return;
          await api('/api/personal-keys/'+key.id,'DELETE');await refresh();
        })]);
      }
      for(const tool of oldTools)row('旧接入 · '+tool.name,[action('移除旧授权',async()=>{
        if(confirm('移除这个旧工具授权？')){await api('/api/tools/'+tool.id,'DELETE');await refresh();}
      })]);
      if(status.hasOldKeys)row('旧版凭据',[action('清除旧版凭据',async()=>{
        if(confirm('清除旧主密钥及其全部旧工具授权？新建的具名密钥继续有效。')){await api('/api/ai-key','DELETE');await refresh();}
      })]);
      $('toolList').replaceChildren(...(rows.length?rows:['暂无个人 API 密钥。']));
    }catch(e){if(ticket===serial)$('aiFeedback').textContent=e.message;}
  }
  $('newKeyForm').onsubmit=async e=>{
    e.preventDefault();if($('createPersonalKey').disabled)return;
    $('createPersonalKey').disabled=true;
    try{await api('/api/personal-keys','POST',{name:$('personalKeyName').value});$('personalKeyName').value='';$('aiFeedback').textContent='已创建，可从列表复制密钥。';}
    catch(e){$('aiFeedback').textContent=e.message;}
    finally{await refresh();}
  };
  $('copyAiPrompt').onclick=act(async()=>{await navigator.clipboard.writeText(trainingPrompt(location.origin));$('aiFeedback').textContent='已复制公开接入说明。';});
  $('refreshTools').onclick=refresh;
  return {reset,refresh};
}
