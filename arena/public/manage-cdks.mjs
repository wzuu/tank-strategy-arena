export function cdkPanel({api,safe,feedback,button,node}){
  const $=id=>document.getElementById(id),label=kind=>kind==='single_use'?'一次性':'长期';
  let offset=0,selected=null,generation=null,loading=false,version=0,claimsVersion=0;
  async function batches(){
    const requested=offset,{batches:rows,more}=await api('cdks?offset='+offset);
    if(requested!==offset)return;
    $('batches').replaceChildren(...rows.map(b=>button(new Date(b.created_at).toLocaleString('zh-CN')+' · '+label(b.kind)+' · '+b.quantity+' 个 · 领取 '+b.uses+' 次',()=>open(b.id),'player')));
    if(!rows.length)$('batches').append(node('p','暂无生成批次。'));$('batchPrev').disabled=!offset;$('batchNext').disabled=!more;
  }
  async function open(id){
    const v=++version,b=await api('cdks/'+id);if(v!==version)return;
    selected=b;claimsVersion++;$('claims').replaceChildren();$('batch').hidden=false;
    $('batchInfo').textContent=label(b.kind)+' · 每码 '+b.coins+' 金币 · '+b.quantity+' 个';
    $('codes').replaceChildren(...b.codes.map(c=>{
      const row=node('div',undefined,'line');row.append(node('code',c.code),node('span',b.kind==='single_use'?(c.uses?'已核销':'未领取'):'已领取 '+c.uses+' 次'),button('领取记录',()=>usage(c,0)));return row;
    }));
  }
  async function usage(code,start){
    const v=++claimsVersion,{claims,more}=await api('cdks/usage/'+code.usageKey+'?offset='+start);if(v!==claimsVersion)return;
    const host=$('claims');host.replaceChildren(node('h3',code.code+' · 领取记录'));
    if(!claims.length)host.append(node('p','暂无领取记录。'));
    for(const c of claims)host.append(node('p',c.nickname+' · '+new Date(c.claimed_at).toLocaleString('zh-CN')+' · '+c.user_id));
    if(start)host.append(button('上一页记录',()=>usage(code,start-30)));
    if(more)host.append(button('下一页记录',()=>usage(code,start+30)));
  }
  const fields=$('generate').elements;
  function customField(){const enabled=fields.kind.value==='per_account'&&Number(fields.quantity.value)===1;$('customField').hidden=!enabled;fields.customCode.disabled=!enabled;}
  fields.kind.onchange=fields.quantity.oninput=customField;customField();
  $('generate').onsubmit=e=>{e.preventDefault();if(loading)return;safe(async()=>{
    const f=$('generate'),kind=f.elements.kind.value,coins=Number(f.elements.coins.value),quantity=Number(f.elements.quantity.value);
    const customCode=f.elements.customCode.disabled?'':f.elements.customCode.value.trim();
    const key=JSON.stringify([kind,coins,quantity,customCode]);if(generation?.key!==key)generation={key,id:crypto.randomUUID()};
    loading=true;f.querySelector('button').disabled=true;
    try{
      const batch=await api('cdks',{requestId:generation.id,kind,coins,quantity,customCode});generation=null;offset=0;
      await batches();await open(batch.id);feedback('已生成 '+batch.quantity+' 个兑换码。');
    }finally{loading=false;f.querySelector('button').disabled=false;}
  });};
  $('batchPrev').onclick=()=>{offset=Math.max(0,offset-20);safe(batches);};$('batchNext').onclick=()=>{offset+=20;safe(batches);};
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
  return batches;
}
