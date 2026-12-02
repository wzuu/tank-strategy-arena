import assert from 'node:assert/strict';
import {signIn} from './arena-navigation-browser.mjs';
import {EXAMPLE,LEGACY_EXAMPLE} from '../src/strategy-spec.mjs';
import {simulateRound} from '../public/generated/engine-duel-v2.mjs';

export async function testReplayEffectsBrowser(browser,origin) {
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const {decisions,...round}=simulateRound([EXAMPLE,LEGACY_EXAMPLE].map((strategy,slot)=>({slot,strategy})),1,false);
  const dodge=round.events.find(e=>e.type==='dodge'),kill=round.events.find(e=>e.type==='kill');
  assert.ok(dodge && kill);
  const clip={version:1,players:['我的策略','示例对手'],rounds:[round]};
  let requests=0;
  try {
    await page.route('**/api/practice',async r=>{requests++;await r.fulfill({json:{fallback:true,replay:clip}});});
    await page.goto(origin+'/workbench');
    await signIn(page,'a');
    const details=page.locator('#manualTools');
    if(!await details.evaluate(el=>el.open)) await details.locator('summary').first().click();
    if(await page.locator('#samplePractice').isVisible()) await page.locator('#samplePractice').click();
        else {await page.locator('#guideImport').click();await page.locator('#fillExample').click();await page.locator('#strategyPractice').click();}
    await page.locator('#replayControls').waitFor();
    const seek=async tick=>{
      const index=round.frames.findLastIndex(f=>f.tick<=tick);
      await page.locator('#seek').evaluate((el,i)=>{el.value=String(i);el.dispatchEvent(new Event('input',{bubbles:true}));},index);
    };
    await seek(dodge.tick);
    const label=page.locator('#replayLabel');
    assert.match(await label.textContent(),/极限闪避/);
    assert.match(await page.locator('#play').textContent(),/播放/);
    await page.locator('#speed').click();
    const chosen=await page.locator('#speed').textContent();
    await page.locator('#play').click();
    await page.locator('#play').click();
    assert.match(await page.locator('#play').textContent(),/播放/);
    await seek(kill.tick-12);
    assert.match(await label.textContent(),/击杀慢放/);
    await page.locator('#play').click();
    await page.waitForFunction(()=>document.querySelector('#replayLabel').textContent.endsWith('击毁'));
    await page.locator('#nextPractice').waitFor();
    assert.equal(await page.locator('#speed').textContent(),chosen);
    assert.equal(await page.locator('#seek').inputValue(),String(round.frames.length-1));
    await page.locator('#play').click();
    await page.waitForFunction(()=>Number(document.querySelector('#seek').value)<10);
    await seek(0);
    assert.doesNotMatch(await label.textContent(),/闪避|击毁|慢放/);
    assert.equal(requests,1);
    assert.deepEqual(errors,[]);
  } finally { await context.close(); }
}
