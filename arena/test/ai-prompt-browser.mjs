import assert from 'node:assert/strict';
import {EXAMPLE} from '../src/strategy-spec.mjs';

// Keep the disposable test credential off the host clipboard.
export function captureClipboard(useItems=false) {
  window.arenaTestClipboard=[];
  window.arenaTestItemWrites=0;
  const clipboard={writeText:async text=>{window.arenaTestClipboard.push(text);}};
  if (useItems && typeof ClipboardItem==='function') clipboard.write=async items=>{
    const payload=await items[0].getType('text/plain');
    window.arenaTestItemWrites++;
    window.arenaTestClipboard.push(await payload.text());
  };
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:clipboard});
}
export async function copyAiPrompt(page,origin) {
  await page.locator('#accessTab').click();
  const before=await page.evaluate(()=>window.arenaTestClipboard.length);
  await page.locator('#copyAiPrompt').click();
  const panel=page.locator('#promptTask'),needs=panel.getByLabel('我的需求');
  assert.equal(await page.evaluate(()=>window.arenaTestClipboard.length),before);
  await panel.getByText('取消',{exact:true}).click();
  assert.equal(await page.evaluate(()=>window.arenaTestClipboard.length),before);
  await page.locator('#copyAiPrompt').click();
  for(const [task,sample] of [['生成策略','突袭'],['复盘','举一局'],['模拟','500 局'],['正式排位','一场正式排位'],['优化策略','铁壁']]){
    await panel.getByRole('button',{name:task,exact:true}).click();
    assert.ok((await needs.inputValue()).includes(sample));
  }
  await needs.fill(' ');await panel.getByText('复制 AI 连接指令',{exact:true}).click();
  await panel.getByText('请先填写我的需求。').waitFor();
  assert.equal(await page.evaluate(()=>window.arenaTestClipboard.length),before);
  await needs.fill('请优化「抢点先锋」');await panel.getByText('复制 AI 连接指令',{exact:true}).click();
  await panel.getByText('已复制，可以发给 AI').waitFor();
  await panel.getByText('完成',{exact:true}).click();
  await page.waitForFunction(n=>window.arenaTestClipboard.length>n,before);
  const prompt=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
  assert.match(prompt,/我想做的事：请优化「抢点先锋」/);assert.match(prompt,/一次性配对码：tsa_pair_[A-Za-z0-9_-]{43}/);assert.doesNotMatch(prompt,/铁壁/);
  assert.ok(prompt.includes(origin+'/training-api/ranked')&&prompt.includes(origin+'/strategy-prompt/ranked'));
  assert.doesNotMatch(prompt,/\/training-api\/polar|\/strategy-prompt\/polar/);
  const guide=new URL('/strategy-prompt/ranked',origin).href;
  assert.ok(prompt.includes(guide));
  assert.match(prompt,/每次创建或修改策略.*modelVersion.*实际模型名称和版本/);
  assert.match(await (await page.request.get(guide)).text(),/两次各占 0.9 秒总计 0 点/);
  assert.doesNotMatch(prompt,/tsa_(?:personal|ai|tool|connection)_|Authorization: Bearer/);
}
export async function createTestKey(page,name){
  const origin=new URL(page.url()).origin;
  const post=(path,data)=>page.request.post(origin+path,{headers:{origin},data});
  const created=await post('/api/personal-keys',{name});
  assert.equal(created.status(),201);
  const {id}=await created.json();
  const copied=await post('/api/personal-keys/'+id+'/copy',{});
  assert.equal(copied.status(),200);
  return (await copied.json()).token;
}
export async function testAiPromptBrowser(page,origin) {
  await page.addInitScript(captureClipboard,true);
  let preparations=0;
  const observe=r=>{if(r.method()==='POST' && r.url().includes('/api/personal-keys'))preparations++;};
  page.on('request',observe);
  try{
    await page.goto(origin+'/workbench');await copyAiPrompt(page,origin);await copyAiPrompt(page,origin);
    assert.equal(preparations,0);
    await page.locator('#personalKeyName').fill('教练');
    await page.locator('#createPersonalKey').click();
    const row=page.locator('.tool-entry').filter({hasText:'教练'});
    await row.getByText('复制密钥').click();
    await page.getByText('已复制我的 API 密钥。',{exact:true}).waitFor();
    const first=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
    assert.match(first,/^tsa_personal_/);
    await row.getByText('复制密钥').click();
    await page.waitForFunction(()=>window.arenaTestClipboard.length>=4);
    assert.equal(await page.evaluate(()=>window.arenaTestClipboard.at(-1)),first);
    await row.getByText('撤销').click();await page.getByRole('button',{name:'撤销密钥',exact:true}).click();await row.waitFor({state:'hidden'});
  }finally{page.off('request',observe);}
}
