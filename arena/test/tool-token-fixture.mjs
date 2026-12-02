import assert from 'node:assert/strict';

export async function grantToken(origin,master,scopes,approve){
  const post=(path,body,token)=>fetch(origin+path,{method:'POST',headers:{
    'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})
  },body:JSON.stringify(body)});
  const request=await post('/api/v1/access',{name:'集成验证',scopes},master);
  assert.equal(request.status,201);
  const {id,requestSecret}=await request.json();
  assert.equal((await approve('/api/tools/'+id)).status,200);
  const claim=await post('/api/v1/access/'+id+'/claim',{requestSecret});
  assert.equal(claim.status,200);
  return (await claim.json()).token;
}
