import {openReplaySettings,chooseRecord} from './record-browser.mjs';

import assert from 'node:assert/strict';
import {installReplayAudioProbe} from './replay-audio-probe.mjs';
import {navigateTo,signIn} from './arena-navigation-browser.mjs';

export async function openFixtureReplay(page,origin,clip,onRequest=()=>{}){
  const match={id:'sound-fixture',kind:'legacy',slot:0,tank_name:clip.players[0],opponent:clip.players[1],winner_slot:null,
    status:'completed',completed_at:'2026-05-01T12:00:00Z',has_replay:true,rounds:clip.rounds};
  await page.route('**/api/history?*',r=>r.fulfill({json:{matches:[match]}}));
  await page.route('**/api/matches/sound-fixture/replay',r=>{onRequest();return r.fulfill({json:clip});});
  await page.goto(origin+'/history');await signIn(page,'a');
  await chooseRecord(page);
  await page.locator('.watch-record').click();
  await openReplaySettings(page);
  await page.locator('#replayControls').waitFor();
}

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
      const open=()=>openFixtureReplay(page,origin,clip);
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
      await page.locator('#replayMute:visible,#battleMute:visible').click();
      await quiet();
      await open();
      assert.equal(await page.locator('#volumePercent').textContent(),'31%');
      assert.equal(await page.locator('#replayMute:visible,#battleMute:visible').getAttribute('aria-pressed'),'true');
      assert.equal(await page.evaluate(()=>window.arenaAudioProbe.context),null);
      await page.locator('#replayMute:visible,#battleMute:visible').click();
      await page.waitForFunction(()=>window.arenaAudioProbe.peak>.001);
      await navigateTo(page,'/tanks');
      await quiet();
      assert.deepEqual(errors,[]);
    } finally {await context.close();}
  }
}
