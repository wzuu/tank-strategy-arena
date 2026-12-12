import {confirmAction} from './confirm-action.mjs';
const polarAssets='大乱斗使用专用目录。先读 /api/polar/rules。策略目录为 /api/v1/account/polar/collection/files，坦克目录为 /api/v1/account/polar/collection/tanks。玩家委托绑定时，将专用策略的 id 填入专用坦克的 fileId。';
function polarLibraryOpen(){
  return document.body.dataset.polarDesktop==='true' && (['/polar','/talents'].includes(location.pathname) ||
    (['/workbench','/tanks'].includes(location.pathname) && new URLSearchParams(location.search).get('mode')==='polar'));
}
function frontlineLibraryOpen(){
  return document.body.dataset.polarDesktop==='true' && (location.pathname==='/frontline' ||
    (['/workbench','/tanks'].includes(location.pathname) && new URLSearchParams(location.search).get('mode')==='frontline'));
}
const officialTasks={
  polar_match:['用我的当前大乱斗配置打 1 场正式大乱斗，报告名次、击毁数和奖励。','polar'],
  frontline_match:['用我的当前五车战队打 1 场正式 5V5，报告地图、比分、各局胜因和奖励。','frontline']
};
function officialInstruction(task){
  const mode=officialTasks[task][1],path='/api/v1/account/'+mode+'/matches';
  return '本次委托会计入正式战绩。仅使用 '+task+' 权限或已有具名个人密钥。先查 /api/'+mode+'/rules 的 aiMatchesEnabled。按委托场数逐场 POST '+path+
    '，只传 JSON {"requestId":"<每场新 UUID>"}，同场重试用原编号。用 GET '+path+'/{id}/summary 查询到结算再开下一场，按比赛 id 去重。遇到关闭、停赛或权限不足时停止并说明原因。';
}
const frontlineTasks={
  create:['用五个固定槽位写一份极地战线策略，安排前排护送、残血交接和侧路偷点。','按 /api/frontline/rules 的示例与 schema 保存 frontline-v1 策略。'],
  optimize:['根据我的极地战线复盘优化当前战队策略。','读取本人使用的策略版本和可见决策，再按委托保存。'],
  review:['复盘我最近一场极地战线，每局说明占点或护车的关键时刻。','只分析我方可见信息与本人战绩。'],
  simulate:['用我的五车战队固定种子试跑极地战线，报告逐局比分和五车贡献。','用本模式试跑接口，报告种子和每局攻守。']
};
const tasks={
  polar:['为我生成一份大乱斗生存策略，把第 2 页天赋配成适合这套策略的生存流，保留其他页。',polarAssets+' 根据委托生成 polar-v1 策略并为指定页分配天赋。配点后报告节点变化和剩余点数。仅在受托试跑或复盘时读取对应对局。正式参赛另选「正式大乱斗」授权。'],
  create:['帮我生成一份进攻型策略，叫「突袭」，保存到我的策略列表。','按我的要求命名、标注风格并保存策略，告诉我保存的名称。'],
  optimize:['帮我优化「铁壁」。保留防守风格，敌人逼近时优先拉开距离，把修改保存回「铁壁」。','定位原策略文件并保留其风格，按委托保存回同一文件，说明改动。优化闪避时先查本人的 rule 和 steering，再用新引擎的同一批次 compareTo 验证。'],
  review:['读一下我的战绩，找出最近使用「铁壁」的对局。举一局说明它为什么丢分，再据此优化「铁壁」。','读取我自己的战绩和回放，按那场实际使用的策略版本分析。没有相关对局时请说明；仅在我要求时修改策略。'],
  ranked:['用我当前的出战坦克参加一场正式排位，结束后告诉我名次和积分变化。','用当前出战配置按委托场数参加正式排位。每场生成一个 Idempotency-Key，重试时复用。跟踪比赛到结算后报告结果。'],
  simulate:['用「突袭」和两名系统对手做模拟。我希望胜率达到 80% 以上，所有批次加起来最多跑 500 局。告诉我实际跑了几局、赢了几局、有没有达标。','按我指定的目标和总局数上限执行，达到目标或上限时停止。每批 1–20 局，同一时间只运行一批。以独得第一局数除以实际完成局数计算胜率，并列第一单列。报告对手、实际局数、胜局、胜率和是否达标。']
};

const polarLibraryTasks={
  create:['帮我生成一份大乱斗进攻型策略，叫「冰原突袭」，保存到大乱斗策略目录。','按玩家要求命名、标注风格并保存专用策略。'],
  optimize:['用最近的大乱斗复盘优化「冰原突袭」，保存回原文件，再用同一组对手试跑。','读取本人当场版本，按委托 PATCH 同一份大乱斗文件。调整后的六人试跑传 referenceId 复用原场对手和种子，报告改动及前后结果。'],
  review:['复盘最近使用「冰原突袭」的大乱斗，找出一场丢分的原因。','先取同策略版本、同天赋配置的最近 30 场摘要，再挑 3～5 场本人回放，用实际场数、局内时间和本人决策解释结果。'],
  simulate:['用我当前的大乱斗坦克做一次六人试跑，告诉我名次和剩余命数。','POST /api/v1/account/polar/training 并通过响应中的 id 读取试跑结果，报告种子、名次和剩余命数。']
};
const scopeNames={polar_match:'发起正式大乱斗并查看战果（计入战绩）',frontline_match:'发起正式 5V5 并查看战果（计入战绩）',polar:'读取大乱斗配置与修改天赋页',strategy_read:'读取策略',history:'读取本人战绩与回放',strategies:'读取和管理策略',tanks:'读取和管理坦克',simulate:'运行和读取模拟对战',ranked:'发起正式排位并查看结果（计入赛季积分）'};
const modelVersionInstruction='每次创建或修改策略时，在请求 JSON 顶层填写 modelVersion，使用运行环境提供的本次实际模型名称和版本。无法确认版本时先向玩家核实。接口若返回 422 且 field 为 modelVersion，补全后重新提交。';

async function pairingText(task){
  const response=await fetch('/api/ai-connections/pair',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({task})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'配对码生成失败。');
  return '一次性配对码：'+data.code+'。10 分钟内按接口文档申请所需权限，允许范围：'+JSON.stringify(data.scopes)+
    '。请生成并私下保存领取凭证，待玩家批准后自动领取工具凭据。';
}

async function copyPrompt(prompt){
  if(typeof ClipboardItem==='function' && navigator.clipboard?.write){
    const blob=prompt.then(value=>new Blob([value],{type:'text/plain'}));
    const results=await Promise.allSettled([blob,navigator.clipboard.write([new ClipboardItem({'text/plain':blob})])]);
    if(results.some(result=>result.status==='rejected'))throw Error('复制失败。');
  }else await navigator.clipboard.writeText(await prompt);
}

export async function copyConnectionPrompt(){
  const prompt=pairingText('create').then(pairing=>[
    '请先了解坦克策略竞技场。',
    '首次接入请读 '+location.origin+'/training-api/access。收到具体委托后只读取对应模式的资料。大乱斗用 '+location.origin+'/strategy-prompt/polar 和 '+location.origin+'/training-api/polar，5V5 用 '+location.origin+'/strategy-prompt/frontline 和 '+location.origin+'/training-api/frontline，排位用 '+location.origin+'/strategy-prompt/ranked 和 '+location.origin+'/training-api/ranked。',
    pairing,
    '此授权用于按我的要求管理策略和坦克。连接成功后，请等待我的具体需求。修改大乱斗天赋页请我在 AI 接入中选择「极地大乱斗」授权。正式参赛另选「正式排位」或桌面端开放的「正式大乱斗」「正式 5V5」授权。',
    modelVersionInstruction
  ].join('\n'));
  try{
    await copyPrompt(prompt);
    return null;
  }catch{
    return await prompt;
  }
}

export function openPromptTask(intent='',defaultTask=''){
  const dialog=document.getElementById('promptTask'),needs=document.getElementById('promptNeeds');
  const feedback=document.getElementById('promptFeedback'),cancel=document.getElementById('promptCancel');
  const choices=dialog.querySelectorAll('[data-task]'),submit=document.getElementById('promptSubmit');
  const manual=document.getElementById('promptManualCopy'),existing=document.getElementById('promptExistingAccess');
  const review=document.getElementById('promptReviewAccess');
  const edits=new Map();
  let copying=false,closed=false;
  existing.checked=false;review.hidden=true;manual.hidden=true;manual.value='';
  dialog.addEventListener('close',()=>{closed=true;manual.value='';manual.hidden=true;},{once:true});
  const inPolarLibrary=polarLibraryOpen();
  const inFrontline=frontlineLibraryOpen();
  const taskText=key=>officialTasks[key]?[officialTasks[key][0],officialInstruction(key)]:(inFrontline && frontlineTasks[key])||(inPolarLibrary && polarLibraryTasks[key])||tasks[key];
  let selected=null;
  feedback.textContent='';cancel.textContent='取消';needs.value='';needs.disabled=true;submit.disabled=true;
  for(const choice of choices){
    choice.hidden=Boolean(choice.dataset.formal) || (inFrontline && !frontlineTasks[choice.dataset.task]);
    choice.setAttribute('aria-pressed','false');
    choice.onclick=()=>{
      if(selected)edits.set(selected,needs.value);
      selected=choice.dataset.task;
      for(const b of choices)b.setAttribute('aria-pressed',String(b===choice));
      needs.disabled=false;submit.disabled=false;
      needs.value=edits.get(selected)??(intent.trim()||taskText(selected)[0]);
      feedback.textContent='';cancel.textContent='取消';needs.focus();
    };
  }
  if(document.body.dataset.polarDesktop==='true'){
    fetch('/api/v1/ai-matches',{cache:'no-store'}).then(r=>r.ok?r.json():{}).then(modes=>{
      if(closed)return;
      for(const choice of choices){
        const mode=choice.dataset.formal;
        if(mode)choice.hidden=!(modes[mode] && (!inFrontline||mode==='frontline') && (!inPolarLibrary||mode==='polar'));
      }
    }).catch(()=>{});
  }
  needs.oninput=()=>{feedback.textContent='';cancel.textContent='取消';};
  cancel.onclick=()=>dialog.close();
  submit.onclick=async()=>{
    const request=needs.value.trim();
    if(!request){feedback.textContent='请先填写我的需求。';needs.focus();return;}
    if(copying)return;
    copying=true;submit.disabled=true;
    const origin=location.origin,task=selected,hasAccess=existing.checked;
    const mode=officialTasks[task]?.[1]??(inFrontline?'frontline':task==='polar'||(inPolarLibrary && polarLibraryTasks[task])?'polar':'ranked');
    const prompt=Promise.resolve().then(async()=>[
      '请帮我管理坦克策略竞技场。','','我想做的事：'+request,
      hasAccess?'使用你已保存的工具凭据。':(await pairingText(task))+' 首次接入说明 '+origin+'/training-api/access。','',
      '请读取本次模式的策略提示词 '+origin+'/strategy-prompt/'+mode+' 和接口说明 '+origin+'/training-api/'+mode+'。',
      inPolarLibrary && polarLibraryTasks[task]?polarAssets+' '+taskText(task)[1]:taskText(task)[1],
      ...(officialTasks[task]?[]:[modelVersionInstruction,
      '涉及已有策略但无法确定文件时，请列出可读的策略名称让我选择。'])
    ].join('\n'));
    try{
      await copyPrompt(prompt);
      if(!closed){
        feedback.textContent='已复制，可以发给 AI';cancel.textContent='完成';review.hidden=hasAccess;
      }
    }catch(error){
      if(!closed){
        try{
          const value=await prompt;
          if(closed)return;
          manual.value=value;manual.hidden=false;manual.focus();manual.select();
          feedback.textContent='请手动复制下方指令。';review.hidden=hasAccess;
        }catch(failure){if(!closed)feedback.textContent=failure.message||error.message;}
      }
    }finally{
      if(!closed){copying=false;submit.disabled=false;}
    }
  };
  dialog.showModal();
  if(defaultTask)dialog.querySelector(`[data-task="${defaultTask}"]`)?.click();
}

export function initAiWorkflow(api,{getUser,onConnections}) {
  const root=document.getElementById('aiWorkflow');
  root.innerHTML=`<section class="access-section prompt-actions"><h2>AI 提示词</h2><div class="action-group"><button id="copyAiPrompt">复制 AI 提示词</button><a id="modeGuide" href="/strategy-prompt/ranked" target="_blank" rel="noopener">阅读最新提示词</a></div></section>
    <section class="access-section tool-access"><h2>AI 接入申请</h2><ul id="aiConnections" aria-label="AI 接入申请"></ul></section>
    <section class="access-section key-creation">
      <div class="key-intro">
        <h2>个人 API 密钥</h2>
        <p>已有工具可以继续使用个人密钥。具名密钥可代打正式排位，也能在开放时参加正式大乱斗和 5V5，结果计入战绩。新工具可用上方的连接指令申请所需权限。</p>
      </div>
      <form id="newKeyForm">
        <label for="personalKeyName">密钥名称</label>
        <input id="personalKeyName" maxlength="32" required placeholder="例如：日常教练">
        <button id="createPersonalKey" class="primary" type="submit" disabled>创建密钥</button>
      </form>
      <p id="aiKeyMeta"></p>
    </section>
    <section class="access-section tool-access"><header><h2>我的密钥</h2><button id="refreshTools" type="button">刷新列表</button></header><ul id="toolList" aria-label="个人 API 密钥"></ul></section><p id="aiFeedback" role="status"></p>`;
  const $=id=>root.querySelector('#'+id);
  let serial=0,connectionRead,connectionSignature='';
  function renderConnections({connections,canIssue}){
    const signature=JSON.stringify([connections,canIssue]);
    if(signature===connectionSignature)return;
    connectionSignature=signature;
    $('aiConnections').replaceChildren(...connections.map(connection=>{
      const row=document.createElement('li'),identity=document.createElement('div'),label=document.createElement('strong');
      const detail=document.createElement('small'),buttons=document.createElement('div');
      row.className='tool-entry';identity.className='key-identity';buttons.className='key-actions';
      label.textContent=connection.name;
      detail.textContent=({pending:'待批准',approved:'待领取',active:'已连接'})[connection.status]+' · '+
        connection.scopes.map(scope=>scopeNames[scope]).join('、');
      identity.append(label,detail);
      if(connection.status==='pending' && canIssue)buttons.append(action('批准',async()=>{
        await api('/api/ai-connections/'+connection.id,'POST',{});await refreshConnections();
      }));
      buttons.append(action(connection.status==='active'?'撤销':'拒绝',async()=>{
        await api('/api/ai-connections/'+connection.id,'DELETE');await refreshConnections();
      }));
      row.append(identity,buttons);
      return row;
    }));
    if(!connections.length){
      const empty=document.createElement('li');empty.className='key-empty';empty.textContent='暂无 AI 接入申请。';$('aiConnections').append(empty);
    }
  }
  async function refreshConnections(){
    const owner=getUser()?.id;
    if(!owner)return null;
    if(connectionRead)return connectionRead;
    connectionRead=api('/api/ai-connections','GET',undefined,AbortSignal.timeout(8000)).then(status=>{
      if(getUser()?.id!==owner || !Array.isArray(status.connections))return null;
      renderConnections(status);onConnections?.(status);
      return status;
    }).catch(()=>null).finally(()=>{connectionRead=null;});
    return connectionRead;
  }
  function reset(){serial++;connectionSignature='';$('aiConnections').replaceChildren();$('createPersonalKey').disabled=true;$('toolList').replaceChildren();$('personalKeyName').value='';$('aiKeyMeta').textContent='';$('aiFeedback').textContent='';}
  function act(fn){return async()=>{try{await fn();}catch(e){$('aiFeedback').textContent=e.message||'操作失败，请重试。';}};}
  function action(label,fn){
    const b=document.createElement('button');b.type='button';b.textContent=label;let busy=false;b.onclick=async()=>{if(busy)return;busy=true;try{await act(fn)();}finally{busy=false;}};return b;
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
    $('modeGuide').href='/strategy-prompt/'+(frontlineLibraryOpen()?'frontline':polarLibraryOpen()?'polar':'ranked');
    if(!getUser()||!root.getClientRects().length)return;
    void refreshConnections();
    const ticket=++serial;
    try{
      const status=await api('/api/personal-keys');
      if(ticket!==serial)return;
      $('createPersonalKey').disabled=!status.canIssue;
      $('aiKeyMeta').textContent=status.expiresAt?'密钥截止 '+new Date(status.expiresAt).toLocaleString():'密钥有效至撤销。';
      const rows=status.keys.map(key=>{
        const el=document.createElement('li'),identity=document.createElement('div'),label=document.createElement('strong');
        const created=document.createElement('small'),actions=document.createElement('div');
        el.className='tool-entry';
        identity.className='key-identity';label.textContent=key.name;created.textContent='创建于 '+new Date(key.created_at).toLocaleDateString('zh-CN');identity.append(label,created);
        const copy=action('复制密钥',()=>copyKey(key.id));copy.disabled=!status.canIssue;
        const revoke=action('撤销',async()=>{
          if(!await confirmAction({title:'撤销「'+key.name+'」？',description:'使用这把密钥的 AI 会立即失去访问权限。',accept:'撤销密钥',danger:true}))return;
          await api('/api/personal-keys/'+key.id,'DELETE');await refresh();
        });
        revoke.className='key-revoke';actions.className='key-actions';actions.append(copy,revoke);
        el.append(identity,actions);return el;
      });
      if(!rows.length){
        const empty=document.createElement('li');empty.className='key-empty';empty.textContent='暂无个人 API 密钥。';rows.push(empty);
      }
      $('toolList').replaceChildren(...rows);
    }catch(e){if(ticket===serial)$('aiFeedback').textContent=e.message;}
  }
  $('newKeyForm').onsubmit=async e=>{
    e.preventDefault();if($('createPersonalKey').disabled)return;
    $('createPersonalKey').disabled=true;
    try{await api('/api/personal-keys','POST',{name:$('personalKeyName').value});$('personalKeyName').value='';$('aiFeedback').textContent='已创建，可从列表复制密钥。';}
    catch(e){$('aiFeedback').textContent=e.message;}
    finally{await refresh();}
  };
  $('copyAiPrompt').onclick=()=>openPromptTask(root.closest('#setupAccess')?document.getElementById('setupIntent').value:'',
    frontlineLibraryOpen()?'create':polarLibraryOpen()?'polar':'');
  $('refreshTools').onclick=refresh;
  return {reset,refresh,refreshConnections};
}
