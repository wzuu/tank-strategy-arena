import assert from 'node:assert/strict';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {navigateTo} from './arena-navigation-browser.mjs';

export async function openManualTools(page) {
  const details=page.locator('#manualTools');
  await details.waitFor();
  if (!await details.evaluate(element=>element.open)) await details.locator('summary').first().click();
}

// The caller has opened a ranked replay as a signed-in player.
export async function testNextPractice(page) {
  const next=page.getByRole('button',{name:'开始下一局',exact:true,includeHidden:true});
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
  const seekEnd=()=>page.locator('#seek').evaluate(input=>{
    input.value=input.max;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  async function finished(index) {
    await page.waitForFunction(opponent=>document.querySelectorAll('#battleNames strong')[1]?.textContent===opponent &&
      !document.getElementById('nextPractice').hidden && !document.getElementById('nextPractice').disabled,name(index));
  }
  assert.equal(await page.locator('#round option').count(),3);
  await seekEnd();
  assert.equal(await next.isVisible(),false);
  await page.route(path,simulate);
  try {
    await navigateTo(page,'/workbench');
    await openManualTools(page);
    await page.locator('#samplePractice').click();
    await finished(1);
    await page.getByText('榜单对手不足，已用内置策略补足',{exact:true}).waitFor();
    await page.locator('#play').click();
    await finished(1);
    assert.equal(requests.length,1);
    await next.click();
    await page.locator('#nextPractice:disabled').waitFor();
    await next.evaluate(button=>button.click());
    releaseSecond();
    await finished(2);
    assert.equal(requests.length,2);
    assert.deepEqual(requests[0],{source:JSON.stringify(EXAMPLE)});
    assert.deepEqual(requests[1],requests[0]);

    const source=JSON.stringify({...EXAMPLE,rules:[]},null,2);
    await page.locator('#guideImport').click();
    await page.locator('#strategy').fill(source);
    await page.getByRole('button',{name:'用这份策略练习',exact:true}).click();
    await finished(3);
    await page.locator('#guideImport').click();
    await page.locator('#fillExample').click();
    await page.locator('#close-workbench').click();
    await next.click();
    await page.getByText('练习场正忙，请稍后重试。',{exact:true}).waitFor();
    await next.click();
    await finished(5);
    assert.deepEqual(requests.slice(2),[{source},{source},{source}]);
    assert.equal(await page.locator('#round option').count(),1);

    await navigateTo(page,'/history');
    await page.locator('#history button').first().click();
    await page.waitForFunction(()=>document.querySelectorAll('#round option').length===3);
    await seekEnd();
    assert.equal(await next.isVisible(),false);
  } finally {
    releaseSecond();
    await page.unroute(path,simulate);
  }
}
