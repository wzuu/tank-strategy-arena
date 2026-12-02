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
  const before=await page.evaluate(()=>window.arenaTestClipboard.length);
  await page.locator('#copyAiPrompt').click();
  await page.waitForFunction(count=>window.arenaTestClipboard.length>count,before);
  const prompt=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
  for (const required of [origin+'/training-api','/api/rules','/api/v1/training/matches?type=all',
    '/api/v1/strategies/validate','POST /api/v1/strategies','POST /api/v1/simulations','compareTo','最终提交',
    'mobility','enemyWeapon','powerupExpiresMs']) {
    assert.ok(prompt.includes(required),'AI prompt should include '+required);
  }
  assert.ok(/没有历史[^。]*规则/.test(prompt),'AI prompt should cover first-time players');
  const token=prompt.match(/Authorization:\s*Bearer\s+([A-Za-z0-9_-]+)/i)?.[1];
  assert.ok(token && token.length>32,'prompt must carry a usable authorization header');
  return token;
}

export async function testAiPromptBrowser(page,origin) {
  await page.addInitScript(captureClipboard,true);
  let preparations=0;
  const prepareBodies=[];
  const observe=request=>{
    if(new URL(request.url()).pathname==='/api/ai-key/prepare' && request.method()==='POST') {
      preparations++;
      prepareBodies.push(request.postDataJSON());
    }
  };
  const confirm=dialog=>dialog.accept();
  page.on('request',observe);
  page.on('dialog',confirm);
  try {
    await page.goto(origin+'/workbench');
    await page.getByRole('button',{name:'测试玩家 A',exact:true}).waitFor();
    const disclosure=page.locator('#aiDisclosure');
    assert.ok(await disclosure.isVisible());
    assert.equal(await page.locator('#copyAiPrompt').getAttribute('aria-describedby'),'aiDisclosure');
    assert.match(await disclosure.textContent(),/个人 AI 密钥/);
    assert.equal(await page.locator('#aiSettings').evaluate(details=>details.open),false);
    assert.equal(await page.locator('#copyAiKey').isVisible(),false);
    assert.equal(await page.locator('#replaceAiKey').isVisible(),false);
    assert.equal(await page.locator('#openAiDocs').isVisible(),false);
    assert.equal(preparations,0);
    const first=await copyAiPrompt(page,origin);
    assert.deepEqual(prepareBodies.at(-1),{enableSubmission:true});
    assert.ok(await page.evaluate(()=>typeof ClipboardItem!=='function' || window.arenaTestItemWrites>0));
    const exportPath='/api/v1/training/matches';
    const get=(path,token)=>fetch(origin+path,{headers:{Authorization:'Bearer '+token}});
    const upload=token=>fetch(origin+'/api/v1/strategies',{method:'POST',headers:{
      Authorization:'Bearer '+token,'Content-Type':'application/json'
    },body:JSON.stringify({source:JSON.stringify({...EXAMPLE,rules:[]}),requestId:crypto.randomUUID()})});
    const docs=await fetch(origin+'/training-api');
    assert.equal(docs.status,200);
    assert.ok(!(await docs.text()).includes(first));
    const list=await get(exportPath+'?type=all',first);
    assert.equal(list.status,200);
    const {matches}=await list.json();
    assert.ok(matches.length>0);
    const replay=await get(exportPath+'/'+matches[0].id+'/replay',first);
    assert.equal(replay.status,200);
    assert.equal((await replay.json()).match.id,matches[0].id);
    const uploaded=await upload(first);
    assert.ok(uploaded.ok);
    const {version}=await uploaded.json();
    const personal=await page.request.get(origin+'/api/loadout');
    assert.equal((await personal.json()).version.id,version.id);
    assert.ok(await page.evaluate(secret=>![location.href,document.documentElement.innerHTML,...Object.values(sessionStorage),
      ...Object.values(localStorage)].some(value=>value.includes(secret)),first));

    const initialCount=preparations;
    await page.reload();
    await page.getByRole('button',{name:'测试玩家 A',exact:true}).waitFor();
    assert.equal(preparations,initialCount);
    assert.ok((await copyAiPrompt(page,origin))===first);
    await page.locator('#appMenu').click();
    await page.getByRole('button',{name:'退出登录',exact:true}).click();
    await page.waitForSelector('#googleLogin');
    const calls=preparations;
    const copies=await page.evaluate(()=>window.arenaTestClipboard.length);
    // Signed out, the app is replaced by the login screen; signing in resumes the workbench.
    await page.getByRole('button',{name:'测试账号 A',exact:true}).click();
    await page.waitForFunction(()=>document.body.classList.contains('signed-in'));
    assert.equal(preparations,calls);
    assert.equal(await page.evaluate(()=>window.arenaTestClipboard.length),copies);
    assert.ok((await copyAiPrompt(page,origin))===first);
    await page.locator('#aiSettings summary').click();
    const beforeKey=await page.evaluate(()=>window.arenaTestClipboard.length);
    await page.locator('#copyAiKey').click();
    await page.waitForFunction(count=>window.arenaTestClipboard.length>count,beforeKey);
    assert.ok(await page.evaluate(secret=>window.arenaTestClipboard.at(-1)===secret,first));
    assert.deepEqual(prepareBodies.at(-1),{});
    const replaced=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/ai-key/rotate' && r.request().method()==='POST');
    await page.locator('#replaceAiKey').click();
    assert.equal((await replaced).status(),200);
    assert.equal((await get(exportPath,first)).status,401);
    assert.equal((await upload(first)).status,401);
    const beforeRaw=await page.evaluate(()=>window.arenaTestClipboard.length);
    await page.locator('#copyAiKey').click();
    await page.waitForFunction(count=>window.arenaTestClipboard.length>count,beforeRaw);
    const raw=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
    assert.deepEqual(prepareBodies.at(-1),{});
    assert.equal((await upload(raw)).status,403);
    const second=await copyAiPrompt(page,origin);
    assert.ok(second!==first);
    assert.ok(second===raw);
    assert.equal((await get(exportPath,second)).status,200);
    assert.ok((await upload(second)).ok);
    const revoked=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/ai-key' && r.request().method()==='DELETE');
    await page.locator('#revokeAiKey').click();
    assert.equal((await revoked).status(),200);
    assert.equal((await get(exportPath,second)).status,401);
    assert.equal((await upload(second)).status,401);
  } finally {
    page.off('request',observe);
    page.off('dialog',confirm);
  }
}
