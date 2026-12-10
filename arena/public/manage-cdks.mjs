export function cdkPanel({api,safe,feedback,button,node}){
  const $=id=>document.getElementById(id);
  const number=n=>Number(n).toLocaleString('zh-CN');
  const kindLabel=kind=>kind==='single_use'?'一次性':'长期';
  const dateLabel=value=>new Date(value).toLocaleString('zh-CN',{hour12:false});
  const pageSize=10;
  let offset=0,selected=null,page=0,generation=null,loading=false;
  let listRequest=0,batchRequest=0,claimRequest=0,session=0;

  function markBatch(){
    for(const row of $('batches').children)row.setAttribute('aria-current',String(row.dataset.id===selected?.id));
    if(selected)$('batchSelect').value=selected.id;
  }
  async function batches(nextOffset=offset,preferred=selected?.id){
    const request=++listRequest;
    const {batches:rows,more}=await api('cdks?offset='+nextOffset);
    if(request!==listRequest)return;
    offset=nextOffset;
    $('batches').replaceChildren();$('batchSelect').replaceChildren();
    for(const b of rows){
      const title=b.custom_code||number(b.quantity)+' 个'+kindLabel(b.kind)+'码';
      const row=button('',()=>open(b.id),'batch-option');row.dataset.id=b.id;
      row.append(node('strong',title),node('span',dateLabel(b.created_at)),node('small','每码 '+number(b.coins)+' 金币 · 已领 '+number(b.uses)+' 次'));
      $('batches').append(row);
      $('batchSelect').add(new Option(title+' · '+number(b.coins)+' 金币 · '+dateLabel(b.created_at),b.id));
    }
    $('batchNav').hidden=!offset&&!more;$('batchPrev').disabled=!offset;$('batchNext').disabled=!more;
    $('batchPage').textContent='第 '+(1+offset/20)+' 页';
    $('noBatch').hidden=rows.length>0;$('batchSelect').disabled=!rows.length;
    if(rows.length)await open(rows.some(b=>b.id===preferred)?preferred:rows[0].id);
    else{selected=null;$('batch').hidden=true;$('codes').replaceChildren();}
  }
  async function open(id){
    const request=++batchRequest,b=await api('cdks/'+id);
    if(request!==batchRequest)return;
    if(selected?.id!==b.id){page=0;$('findCode').value='';$('codeState').value='all';}
    selected=b;markBatch();$('batch').hidden=false;
    $('batchTitle').textContent=kindLabel(b.kind)+'兑换码';
    $('batchDate').textContent=dateLabel(b.created_at)+' 生成';
    $('rewardCoins').textContent=number(b.coins);$('issuedCodes').textContent=number(b.quantity);
    $('totalClaims').textContent=number(b.codes.reduce((sum,c)=>sum+Number(c.uses),0));
    showCodes();
  }
  function showCodes(){
    if(!selected)return;
    const term=$('findCode').value.trim().toLowerCase(),state=$('codeState').value;
    const matches=selected.codes.filter(c=>c.code.toLowerCase().includes(term) && (state==='all'||(Number(c.uses)>0)===(state==='used')));
    page=Math.min(page,Math.max(0,Math.ceil(matches.length/pageSize)-1));
    const start=page*pageSize,visible=matches.slice(start,start+pageSize);
    $('codes').replaceChildren(...visible.map(c=>{
      const row=node('tr'),value=node('td'),wrap=node('div',undefined,'code-value'),code=node('code',c.code);
      const copy=button('',async()=>{
        await navigator.clipboard.writeText(c.code);
        copy.classList.add('copied');copy.title='已复制';feedback('已复制兑换码。');
        setTimeout(()=>{copy.classList.remove('copied');copy.title='复制兑换码';},1500);
      },'copy-code');
      copy.setAttribute('aria-label','复制 '+c.code);copy.title='复制兑换码';wrap.append(code,copy);value.append(wrap);
      const used=Number(c.uses)>0,status=node('td');
      status.append(node('span',used?(selected.kind==='single_use'?'已核销':'已领取 '+number(c.uses)+' 次'):'未领取',used?'cdk-status used':'cdk-status'));
      const action=node('td');action.append(button('领取记录',()=>usage(c,0),'record-link'));row.append(value,status,action);return row;
    }));
    $('noCodes').hidden=matches.length>0;
    $('codeRange').textContent=matches.length?(start+1)+'–'+(start+visible.length)+' / '+number(matches.length)+' 个':'0 个兑换码';
    $('codePrev').disabled=page===0;$('codeNext').disabled=start+pageSize>=matches.length;
  }
  async function usage(code,start){
    const request=++claimRequest,host=$('claims'),dialog=$('claimsDialog');
    $('claimsCode').textContent=code.code;host.replaceChildren(node('p','正在读取…'));
    if(!dialog.open)dialog.showModal();
    try{
      const {claims,more}=await api('cdks/usage/'+code.usageKey+'?offset='+start);
      if(request!==claimRequest||!dialog.open)return;
      host.replaceChildren();
      if(!claims.length)host.append(node('p','暂无领取记录。','cdk-empty'));
      for(const c of claims){
        const record=node('div',undefined,'claim-item');
        record.append(node('strong',c.nickname),node('time',dateLabel(c.claimed_at)),node('small',c.user_id));host.append(record);
      }
      if(start)host.append(button('上一页记录',()=>usage(code,start-30)));
      if(more)host.append(button('下一页记录',()=>usage(code,start+30)));
    }catch(e){if(request===claimRequest)host.textContent=e.message;}
  }
  $('closeClaims').onclick=()=>$('claimsDialog').close();
  $('claimsDialog').onclose=()=>{claimRequest++;$('claims').replaceChildren();};
  $('batchPrev').onclick=()=>safe(()=>batches(Math.max(0,offset-20)));
  $('batchNext').onclick=()=>safe(()=>batches(offset+20));
  $('batchSelect').onchange=e=>safe(()=>open(e.target.value));
  $('findCode').oninput=$('codeState').onchange=()=>{page=0;showCodes();};
  $('codePrev').onclick=()=>{page--;showCodes();};$('codeNext').onclick=()=>{page++;showCodes();};

  const form=$('generate'),fields=form.elements,dialog=$('generateDialog');
  function customField(){const enabled=fields.kind.value==='per_account'&&Number(fields.quantity.value)===1;$('customField').hidden=!enabled;fields.customCode.disabled=!enabled;}
  fields.kind.onchange=fields.quantity.oninput=customField;customField();
  $('newBatch').onclick=()=>{$('generateError').hidden=true;dialog.showModal();};
  $('cancelGenerate').onclick=()=>dialog.close();
  form.onsubmit=async e=>{
    e.preventDefault();if(loading)return;
    const ticket=session,kind=fields.kind.value,coins=Number(fields.coins.value),quantity=Number(fields.quantity.value);
    const customCode=fields.customCode.disabled?'':fields.customCode.value.trim(),key=JSON.stringify([kind,coins,quantity,customCode]);
    if(generation?.key!==key)generation={key,id:crypto.randomUUID()};
    loading=true;form.querySelector('[type=submit]').disabled=true;$('generateError').hidden=true;
    try{
      const batch=await api('cdks',{requestId:generation.id,kind,coins,quantity,customCode});
      if(ticket!==session)return;
      generation=null;dialog.close();feedback('已生成 '+batch.quantity+' 个兑换码。');await batches(0,batch.id);
    }catch(e){if(dialog.open){$('generateError').textContent=e.message;$('generateError').hidden=false;}else feedback(e.message);}
    finally{loading=false;form.querySelector('[type=submit]').disabled=false;}
  };
  async function download(format){
    if(!selected)return;
    const group=await api('cdks/'+selected.id);
    const rows=group.codes.map(c=>({code:c.code,type:group.kind,coins:group.coins,uses:c.uses,available:group.kind==='per_account'||c.uses===0,redeem_url:new URL('/account',location.origin).href}));
    const csv=v=>'"'+String(v).replaceAll('"','""')+'"';
    const data=format==='json'?JSON.stringify(rows,null,2):'\ufeff'+[Object.keys(rows[0]),...rows.map(Object.values)].map(r=>r.map(csv).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([data],{type:format==='json'?'application/json':'text/csv;charset=utf-8'}));
    const link=node('a');link.href=url;link.download='cdk-'+group.id+'.'+format;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  $('exportJson').onclick=()=>safe(()=>download('json'));
  $('exportCsv').onclick=()=>safe(()=>download('csv'));
  function reset(){
    session++;listRequest++;batchRequest++;claimRequest++;selected=null;generation=null;offset=0;page=0;
    for(const el of [dialog,$('claimsDialog')])if(el.open)el.close();
    form.reset();customField();$('batch').hidden=true;$('noBatch').hidden=true;
    for(const id of ['codes','batches','batchSelect','claims','claimsCode'])$(id).replaceChildren();
  }
  return {batches,reset};
}
