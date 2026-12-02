import assert from 'node:assert/strict';
import {captureClipboard} from './ai-prompt-browser.mjs';

export async function checkVersionExport(page,controls,version,expected) {
  const copied=await page.evaluate(()=>window.arenaTestClipboard.length);
  await controls.getByRole('button',{name:'复制策略 JSON'}).click();
  await page.waitForFunction(n=>window.arenaTestClipboard.length===n+1,copied);
  const text=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
  assert.deepEqual(JSON.parse(text),expected);
  const label=(await controls.evaluate(el=>el.getAttribute('aria-label')??el.querySelector('[aria-label]').getAttribute('aria-label'))).replace('策略版本 ','');
  assert.ok(label&& (await controls.getByRole('status').textContent()).includes(label));
  const [download]=await Promise.all([
    page.waitForEvent('download'),controls.getByRole('button',{name:'导出 JSON'}).click()
  ]);
  const name=download.suggestedFilename();
  assert.ok(name.endsWith('.json') && name.includes(version.id.slice(0,8)) && name.includes(label));
  const chunks=[];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  assert.equal(await download.failure(),null);
  const file=Buffer.concat(chunks);
  assert.equal(file.toString(),text);
  await page.locator('#guideImport').click();
  await page.locator('#upload').setInputFiles({name,mimeType:'application/json',buffer:file});
  await page.locator('#strategyStatus').getByText('文件已导入。',{exact:true}).waitFor();
  assert.deepEqual(JSON.parse(await page.locator('#strategy').inputValue()),expected);
  await page.locator('#close-workbench').click();
}

export async function checkExportFailures(page) {
  const controls=page.locator('#currentVersionActions'),status=controls.getByRole('status');
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined}));
  await controls.getByRole('button',{name:'复制策略 JSON'}).click();
  await status.getByText(/当前浏览器无法使用剪贴板/).waitFor();
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    writeText:async()=>{throw new DOMException('Denied','NotAllowedError');}
  }}));
  await controls.getByRole('button',{name:'复制策略 JSON'}).click();
  await status.getByText(/复制失败/).waitFor();
  await page.evaluate(captureClipboard);
  await page.evaluate(()=>{
    const create=URL.createObjectURL;
    URL.createObjectURL=function() {URL.createObjectURL=create;throw new Error('test download failure');};
  });
  await controls.getByRole('button',{name:'导出 JSON'}).click();
  await status.getByText(/无法开始下载/).waitFor();
  await page.route('**/api/loadout*',r=>r.fulfill({status:503,json:{error:'测试读取失败。'}}));
  await page.reload();
  await page.locator('#retryVersions').waitFor();
  assert.equal(await controls.isVisible(),false);
  assert.match(await page.locator('#guideSelection').textContent(),/读取策略版本失败/);
  await page.unroute('**/api/loadout*');
  await page.locator('#retryVersions').click();
  await controls.waitFor();
}
