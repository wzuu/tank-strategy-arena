import assert from 'node:assert/strict';

export async function issuePersonalKey(post,name='集成验证'){
  const issued=await post('/api/personal-keys',{name});
  assert.equal(issued.status,201);
  const key=await issued.json();
  const copied=await post('/api/personal-keys/'+key.id+'/copy',{});
  assert.equal(copied.status,200);
  const {token}=await copied.json();
  return {...key,token};
}
