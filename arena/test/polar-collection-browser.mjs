import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {giveStarterFiles} from '../src/collection.mjs';
import {digest} from '../src/validation.mjs';
import {captureClipboard} from './ai-prompt-browser.mjs';

export async function testPolarCollectionBrowser(browser,origin,db) {
  const id=randomUUID(),session=randomBytes(32).toString('base64url');
  await db.query('INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,false)',
    [id,'polar-library:'+id,'藏品'+id.slice(0,5)]);
  await db.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(session),id]);
  await giveStarterFiles(db,id);
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  try {
    await context.addCookies([{name:'arena_session',value:session,url:origin}]);
    await context.addInitScript(captureClipboard,true);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const rankedFiles=(await (await page.request.get(origin+'/api/collection/files')).json()).files;
    const rankName='排位'+id.slice(0,5);
    const rankedTank=await page.request.post(origin+'/api/collection/tanks',{headers:{origin},data:{
      name:rankName,fileId:rankedFiles[0].id}});
    assert.ok(rankedTank.ok(),await rankedTank.text());
    const assets='/api/polar/collection/';
    async function save(area,method,path) {
      const received=page.waitForResponse(r=>new URL(r.url()).pathname===assets+path && r.request().method()===method);
      await area.getByRole('button',{name:'保存',exact:true}).click();
      const response=await received;
      assert.ok(response.ok(),await response.text());
      await area.getByRole('status').getByText('已保存。',{exact:true}).waitFor();
      return response.json();
    }
    const fileName='冰原先遣',newTank='冰原甲'+id.slice(0,4),renamed='冰原乙'+id.slice(0,4);
    const files=page.locator('#fileLibrary'),tanks=page.locator('#tankLibrary');
    await page.goto(origin+'/account');
    await page.locator('#redeemCode input').fill('ARENA-DEV-COINS');
    await page.locator('#redeemCode button').click();
    await page.locator('#redeemReward').filter({hasText:'兑换成功'}).waitFor();
    await page.goto(origin+'/workbench?mode=polar');
    await files.getByRole('button',{name:'大乱斗',pressed:true}).waitFor();
    await files.getByRole('button',{name:'新建策略'}).click();
    const source=files.getByLabel('策略内容');
    const rules=await (await page.request.get(origin+'/api/polar/rules')).json();
    assert.deepEqual(JSON.parse(await source.inputValue()),rules.example);
    await files.getByLabel('名称',{exact:true}).fill(fileName);
    await files.getByLabel('策略风格').selectOption('防守型');
    const file=await save(files,'POST','files');
    await files.getByRole('button',{name:'排位',exact:true}).click();
    await files.getByRole('button',{name:'排位',pressed:true}).waitFor();
    assert.equal(await files.locator('.collection-items button').count(),rankedFiles.length);
    assert.equal(await files.locator('.collection-items').getByText(fileName,{exact:true}).count(),0);
    await files.getByRole('button',{name:'大乱斗',exact:true}).click();
    await files.locator('.collection-items').getByText(fileName,{exact:true}).waitFor();
    assert.equal(await files.getByLabel('策略风格').inputValue(),'防守型');
    assert.deepEqual(JSON.parse(await source.inputValue()),rules.example);

    await page.goto(origin+'/tanks?mode=polar');
    await tanks.getByRole('button',{name:'大乱斗',pressed:true}).waitFor();
    await tanks.getByRole('button',{name:'创建坦克'}).click();
    await tanks.getByLabel('名称',{exact:true}).fill(newTank);
    const binding=tanks.getByLabel('绑定策略');
    assert.deepEqual(await binding.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),['',file.id]);
    await binding.selectOption(file.id);
    const skins=tanks.getByRole('group',{name:'坦克皮肤'});
    await skins.getByRole('button',{name:'熔金曙光',pressed:true}).waitFor();
    assert.deepEqual(await skins.getByRole('button').evaluateAll(cards=>cards.map(c=>c.dataset.skin)),['dawn','frost','forge']);
    const tank=await save(tanks,'POST','tanks');
    const trigger=tanks.getByRole('button',{name:'修改坦克名称'}),rename=page.getByRole('dialog',{name:'修改坦克名称'});
    const [nameBox,strategyBox]=await Promise.all([trigger.boundingBox(),binding.boundingBox()]);
    assert.equal(nameBox.y,strategyBox.y);assert.equal(nameBox.height,strategyBox.height);
    assert.equal(await tanks.getByText(/持有改名卡/).count(),0);
    await skins.getByRole('button',{name:'霜境前哨'}).click();
    await trigger.click();
    await rename.getByLabel('新名称').fill(renamed);
    await rename.getByRole('link',{name:'前往商城购买改名卡'}).click();
    const card=page.locator('[data-product="rename-card"]');
    await card.getByRole('button',{name:/购买/}).click();
    await page.getByRole('button',{name:'确认购买',exact:true}).click();
    await card.getByText('持有改名卡 1 张',{exact:true}).waitFor();
    await card.getByRole('button',{name:'返回改名'}).click();
    await rename.getByText(/持有改名卡 1 张/).waitFor();
    const input=rename.getByLabel('新名称'),pay=rename.getByRole('button',{name:'使用 1 张改名卡'});
    assert.equal(await input.inputValue(),renamed);
    await input.fill('');assert.ok(await pay.isDisabled());
    await input.fill(newTank);assert.ok(await pay.isDisabled());
    await input.fill(renamed);
    await input.fill('无\u200b效');await pay.click();await rename.getByRole('status').getByText(/可见字符/).waitFor();
    await input.fill(renamed);
    const renamedRequest=page.waitForRequest(r=>new URL(r.url()).pathname===assets+'tanks/'+tank.id && r.method()==='PATCH');
    await pay.click();const body=(await renamedRequest).postDataJSON();
    assert.deepEqual(Object.keys(body).sort(),['name','renameRequestId']);assert.equal(body.name,renamed);
    await rename.getByRole('status').getByText('坦克名称已改为「'+renamed+'」。').waitFor();
    await rename.getByRole('button',{name:'完成'}).click();
    await skins.getByRole('button',{name:'霜境前哨',pressed:true}).waitFor();
    assert.equal((await (await page.request.get(origin+assets+'tanks/'+tank.id)).json()).skin,'dawn');
    await page.reload();
    await tanks.locator('.collection-items').getByText(renamed,{exact:true}).waitFor();
    assert.equal(await binding.inputValue(),file.id);
    await db.query('UPDATE tanks SET name_chosen=false WHERE owner_id=$1',[id]);
    await tanks.getByRole('button',{name:'排位',exact:true}).click();
    await tanks.locator('.collection-items').getByText(rankName,{exact:true}).waitFor();
    assert.equal(await tanks.locator('.collection-items').getByText(renamed,{exact:true}).count(),0);
    assert.equal(await binding.locator('option[value="'+file.id+'"]').count(),0);
    assert.equal(await binding.inputValue(),rankedFiles[0].id);
    await trigger.click();await rename.getByText(/首次命名免费/).waitFor();
    await input.fill('免费'+id.slice(0,5));await rename.getByRole('button',{name:'保存新名称'}).click();
    await rename.getByRole('status').getByText(/坦克名称已改为/).waitFor();
    await rename.getByRole('button',{name:'完成'}).click();
    assert.equal((await db.query('SELECT rename_cards FROM polar_accounts WHERE user_id=$1',[id])).rows[0].rename_cards,0);

    await page.goto(origin+'/workbench?mode=polar');
    await files.getByRole('button',{name:'大乱斗',pressed:true}).waitFor();
    await page.locator('#accessTab').click();
    await page.locator('#copyAiPrompt').click();
    const dialog=page.locator('#promptTask');
    await dialog.getByRole('button',{name:'极地大乱斗',pressed:true}).waitFor();
    await dialog.locator('#promptExistingAccess').check();
    await dialog.getByRole('button',{name:'复制 AI 连接指令'}).click();
    await dialog.getByText('已复制，可以发给 AI').waitFor();
    const copied=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
    assert.ok(copied.includes(origin+'/strategy-prompt/polar') && copied.includes(origin+'/training-api/polar'));
    assert.doesNotMatch(copied,/\/api\/rules\b|\/training-api\/ranked|\/strategy-prompt\/ranked/);
    assert.equal(await page.locator('#modeGuide').getAttribute('href'),'/strategy-prompt/polar');
    const guide=await (await page.request.get(origin+'/training-api/polar')).text();
    const prompt=await (await page.request.get(origin+'/strategy-prompt/polar')).text();
    for(const text of [guide,prompt]){
      assert.ok(text.includes('/api/polar/rules'));assert.doesNotMatch(text,/\/api\/rules\b|tank-ranked-v2|compareTo/);
    }
    for(const term of ['/state','/pages/','modelVersion','version','nodes'])assert.ok(prompt.includes(term));
    for(const url of ['/api/v1/account/polar/collection/files','/api/v1/account/polar/collection/tanks'])
      for(const text of [copied,guide,prompt])assert.ok(text.includes(url),url);
    await dialog.getByRole('button',{name:'完成'}).click();
    await page.locator('#copyAiPrompt').click();
    await dialog.getByRole('button',{name:'优化策略',exact:true}).click();
    await dialog.locator('#promptExistingAccess').check();
    await dialog.getByRole('button',{name:'复制 AI 连接指令'}).click();
    await dialog.getByText('已复制，可以发给 AI').waitFor();
    const optimization=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
    assert.match(optimization,/referenceId/);
    assert.doesNotMatch(optimization,/compareTo/);
    assert.deepEqual(errors,[]);
  } finally {await context.close();}
}
