import assert from 'node:assert/strict';
import {installReplayAudioProbe} from './replay-audio-probe.mjs';
import {navigateTo,signIn} from './arena-navigation-browser.mjs';

export async function testReplayAudioBrowser(browser,origin) {
  const frame={tanks:[[0,25,35,0,true,0],[1,65,45,0,true,0]],bullets:[],powerups:[],lasers:[]};
  const round={width:100,height:80,durationTicks:180,winner:null,walls:[],
    frames:Array.from({length:61},(_,n)=>({...frame,tick:n*3})),
    sounds:Array.from({length:15},(_,n)=>({tick:6+n*10,type:'fire',weapon:'normal'}))};
  const clip={version:1,players:['用户','练习对手'],rounds:[round]};
  for (const viewport of [{width:1280,height:800},{width:390,height:844}]) {
    const context=await browser.newContext({viewport,hasTouch:viewport.width<500});
    try {
      await context.addInitScript(installReplayAudioProbe);
      const page=await context.newPage(),errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/api/practice',r=>r.fulfill({json:{fallback:true,replay:clip}}));
      const open=async()=>{
        await page.goto(origin+'/workbench');
        await signIn(page,'a');
        assert.equal(await page.evaluate(()=>window.arenaAudioProbe.context),null);
        if (!await page.locator('#manualTools').evaluate(el=>el.open)) await page.locator('#manualTools summary').first().click();
        if(await page.locator('#samplePractice').isVisible()) await page.locator('#samplePractice').click();
        else {await page.locator('#guideImport').click();await page.locator('#fillExample').click();await page.locator('#strategyPractice').click();}
        await page.locator('#replaySound').waitFor();
      };
      await open();
      await page.waitForFunction(()=>window.arenaAudioProbe.peak>.001);
      await page.locator('#play').click();
      const quiet=async()=>{
        await page.waitForTimeout(100);
        await page.evaluate(()=>{window.arenaAudioProbe.peak=0;});
        await page.waitForTimeout(240);
        assert.ok(await page.evaluate(()=>window.arenaAudioProbe.peak<.0001));
      };
      await quiet();
      const slider=(id,value)=>page.locator(id).evaluate((el,v)=>{el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));},value);
      await slider('#seek','1');
      await quiet();
      await page.locator('#play').click();
      await page.waitForFunction(()=>window.arenaAudioProbe.peak>.001);
      await slider('#replayVolume','31');
      await page.locator('#replayMute').click();
      await quiet();
      await open();
      assert.equal(await page.locator('#volumePercent').textContent(),'31%');
      assert.equal(await page.locator('#replayMute').getAttribute('aria-pressed'),'true');
      assert.equal(await page.evaluate(()=>window.arenaAudioProbe.context),null);
      await page.locator('#replayMute').click();
      await page.waitForFunction(()=>window.arenaAudioProbe.peak>.001);
      await navigateTo(page,'/history');
      await quiet();
      assert.deepEqual(errors,[]);
    } finally {await context.close();}
  }
}
