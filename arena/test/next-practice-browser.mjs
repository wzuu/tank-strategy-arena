import {openReplaySettings,chooseRecord} from './record-browser.mjs';
import assert from 'node:assert/strict';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {navigateTo} from './arena-navigation-browser.mjs';

export async function playSample(page){
  const explicit=page.locator('#samplePractice');
  await page.locator('body.signed-in').waitFor();
  await explicit.click();
}

// The caller has opened a ranked replay as a signed-in player.
export async function testNextPractice(page) {
  const path='**/api/practice';
  const requests=[];
  let releaseSecond;
  const gate=new Promise(resolve=>{releaseSecond=resolve;});
  const name=index=>index===1?'示例对手':'榜首 '+index;
  async function simulate(route) {
    requests.push(route.request().postDataJSON());
    const index=requests.length;
    if (index===2) await gate;
    if (index===4) return route.fulfill({status:503,json:{error:'练习场正忙，请稍后重试。'}});
    const response=await route.fetch();
    try {
      if (!response.ok()) return await route.fulfill({response});
      const {replay}=await response.json();
      const round=replay.rounds[0];
      // Keep live engine frames, compress playback time and cover each result deterministically.
      const frames=[{...round.frames[0],tick:0},{...round.frames.at(-1),tick:15}];
      await route.fulfill({json:{fallback:index===1,replay:{...replay,
        players:[replay.players[0],name(index),replay.players[2]],rounds:[{...round,frames,winner:[0,1,null][(index-1)%3]}]}}});
    } finally { await response.dispose(); }
  }
  const enter=async()=>{await page.goto(new URL('/simulation',page.url()).href);await playSample(page);};
  await page.route(path,simulate);
  try{
    await enter();await page.locator('#battleEnd').waitFor();
    assert.equal(await page.locator('#play').isVisible(),false);
    assert.match(await page.locator('#battleRows').innerText(),/第 1 局/);
    assert.match(await page.locator('#battleTotals').innerText(),/示例对手/);
    await page.locator('#battleLeave').click();assert.equal(new URL(page.url()).pathname,'/');
    await enter();releaseSecond();await page.locator('#battleEnd').waitFor();
    assert.match(await page.locator('#battleTotals').innerText(),/榜首 2/);
    await enter();await page.locator('#battleEnd').waitFor();
    await page.locator('#battleAgain').click();
    await page.locator('#battleAgainStatus').getByText('练习场正忙，请稍后重试。',{exact:true}).waitFor();
    await page.locator('#battleAgain').click();
    await page.waitForFunction(()=>document.querySelector('#battleTotals').textContent.includes('榜首 5'));
    assert.ok(requests.length===5 && requests.every(r=>r.source===JSON.stringify(EXAMPLE)));
    await navigateTo(page,'/history');
    await chooseRecord(page);
    await page.locator('.watch-record').click();
    await openReplaySettings(page);
    await page.locator('#historyPlayer #videoEntry').waitFor();
    assert.equal(await page.locator('#battleEnd').isVisible(),false);
  }finally{releaseSecond();await page.unroute(path,simulate);}
}
