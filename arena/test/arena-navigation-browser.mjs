import assert from 'node:assert/strict';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testArenaNavigation(browser,origin,device={}) {
  // iPhone 390 × 844 leaves 663 CSS pixels with MobileSafari's toolbars expanded.
  const mobileViewport={width:390,height:663};
  const viewport=device.isMobile?mobileViewport:{width:1280,height:800};
  const context=await browser.newContext({...device,viewport});
  const page=await context.newPage();
  const posts=[],errors=[];
  page.on('request',request=>{
    if (request.method()==='POST' && new URL(request.url()).pathname==='/api/challenges') posts.push(request.postDataJSON());
  });
  page.on('pageerror',error=>errors.push(error.message));
  const nav=path=>page.locator('#siteNav a[href="'+path+'"]').click();
  const responseAt=path=>page.waitForResponse(r=>new URL(r.url()).pathname===path && r.request().method()==='POST');
  async function holdResponse(path) {
    let release;
    const ready=new Promise(resolve=>{release=resolve;});
    await page.route('**'+path,async route=>{await ready;await route.continue();},{times:1});
    return release;
  }
  const seekTo=frame=>page.locator('#seek').evaluate((input,value)=>{
    input.value=String(value==='nearEnd'?Number(input.max)-1:value);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    return Number(input.value);
  },frame);
  async function assertFirstScreen() {
    const navBox=await page.locator('#siteNav').boundingBox();
    const limit=page.viewportSize().width<960?navBox.y:page.viewportSize().height;
    for (const id of ['battle','queue']) {
      const box=await page.locator('#'+id).boundingBox();
      assert.ok(box && box.width>40 && box.y>=0 && box.y+box.height<=limit,id+' should fit above the navigation');
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewportSize().width);
  }
  async function finishRound(index) {
    await page.waitForFunction(i=>Number(document.getElementById('round').value)===i,index);
    await seekTo('nearEnd');
    await page.locator('#play').click();
  }
  async function waitForSettlement(id) {
    await page.waitForFunction(async matchId=>{
      const response=await fetch('/api/challenges/'+matchId);
      return response.ok && (await response.json()).match.status==='completed';
    },id,{polling:500,timeout:60000});
  }
  try {
    const rules=await (await page.request.get(origin+'/api/rules')).json();
    const points=rules.rankingMode==='points',rounds=points?5:3;
    assert.equal(rules.rankedRounds,rounds);
    const loadIdentity=await holdResponse('/api/me');
    await page.goto(origin);
    assert.ok(await page.locator('#queue').isDisabled());
    loadIdentity();
    await assertFirstScreen();
    if (!device.isMobile) {
      const desktopNav=await page.locator('#siteNav').boundingBox();
      assert.ok(desktopNav.y<100);
      await page.setViewportSize(mobileViewport);
    }
    await page.waitForFunction(()=>getComputedStyle(document.getElementById('siteNav')).position==='fixed');
    const mobileNav=await page.locator('#siteNav').boundingBox();
    assert.ok(Math.abs(mobileNav.y+mobileNav.height-mobileViewport.height)<2);
    await assertFirstScreen();
    await page.locator('#queue').click();
    const loadTanks=await holdResponse('/api/loadout');
    await page.getByRole('button',{name:'测试账号 C',exact:true}).click();
    await page.waitForFunction(()=>document.getElementById('sessionLink')?.textContent.includes('C'));
    assert.ok(await page.locator('#queue').isDisabled());
    assert.equal(await page.locator('#prepareStrategy').isVisible(),false);
    loadTanks();
    await page.locator('#prepareStrategy').waitFor();
    assert.deepEqual(posts,[]);
    await page.locator('#prepareStrategy').click();
    assert.equal(new URL(page.url()).pathname,'/workbench');
    assert.match(await page.locator('#guideSelection').textContent(),/尚无出战策略可复制或导出/);
    assert.equal(await page.locator('#currentVersionActions').isVisible(),false);
    await page.locator('#guideImport').click();
    await page.locator('#strategy').fill(JSON.stringify(EXAMPLE));
    const submitting=responseAt('/api/strategies');
    await page.locator('#submitStrategy').click();
    const {tank,version}=await (await submitting).json();
    assert.equal(tank.name,'测试玩家 C');
    await page.locator('#guideRank').click();
    assert.equal(new URL(page.url()).pathname,'/');
    assert.equal(await page.locator('#arenaTank').textContent(),tank.name);
    assert.match(await page.locator('#arenaVersion').textContent(),new RegExp(version.digest.slice(0,8)));
    assert.deepEqual(posts,[]);
    await assertFirstScreen();
    const created=responseAt('/api/challenges');
    await page.locator('#queue').click();
    const first=(await (await created).json()).match;
    assert.equal(first.round_count,rounds);
    assert.equal(first.ranking_mode,rules.rankingMode);
    if (points) assert.equal(first.kind,'qualification');
    assert.deepEqual(posts,[{}]);
    await nav('/leaderboard');
    await waitForSettlement(first.id);
    await nav('/');
    await page.locator('#arenaPlayer #replayControls').waitFor({timeout:30000});
    assert.equal(await page.locator('#round option').count(),rounds);
    assert.equal(await page.locator('#round').inputValue(),'0');
    await finishRound(0);
    await page.waitForFunction(()=>document.getElementById('round').value==='1');
    const middle=await seekTo(2);
    await nav('/history');
    const row=page.locator('#history article').filter({hasText:tank.name}).first();
    await row.getByRole('button',{name:'回放'}).click();
    await page.locator('#historyPlayer #replayControls').waitFor();
    await page.locator('#round').selectOption('2');
    await nav('/');
    assert.equal(await page.locator('#round').inputValue(),'1');
    assert.equal(Number(await page.locator('#seek').inputValue()),middle);
    await page.reload();
    await page.locator('#arenaPlayer #replayControls').waitFor();
    assert.equal(await page.locator('#round').inputValue(),'1');
    assert.equal(Number(await page.locator('#seek').inputValue()),middle);
    for (let index=1;index<rounds;index++) await finishRound(index);
    await page.locator('#rankResult').waitFor();
    const liveScore=await page.locator('#points0').textContent()+' : '+await page.locator('#points1').textContent();
    assert.ok((await page.locator('#rankScore').textContent()).includes(liveScore));
    assert.equal(await page.locator('#rankRounds li').count(),rounds);
    assert.equal(await page.locator('#clipEvents li').count(),rounds);
    assert.match(await page.locator('#rankScore').textContent(),/[胜负平].*\d.*:\s*\d/);
    assert.match(await page.locator('#rankChange').textContent(),points?/我方积分 100 → .*排名 未上榜 →/:/Elo.*胜场榜/);
    await nav('/workbench');
    await page.goBack();
    await page.locator('#rankResult').waitFor();
    assert.equal(await page.locator('#round').inputValue(),String(rounds-1));
    await nav('/leaderboard');
    const {standing}=await page.evaluate(async()=>await (await fetch('/api/leaderboard')).json());
    assert.ok(standing);
    const score=points?'积分 '+standing.points:'Elo '+standing.rating;
    await page.waitForFunction(expected=>document.getElementById('myStanding').textContent.includes(expected),score);
    assert.equal(await page.locator('#eloTabs').isVisible(),!points);
    const own=await page.locator('#myStanding').textContent();
    assert.ok(own.includes(standing.rank==null?'暂无排名':'本榜第 '+standing.rank+' 名'));
    await nav('/');
    await page.locator('#rankReplay').click();
    assert.equal(await page.locator('#round').inputValue(),'0');
    assert.deepEqual(posts,[{}]);
    await page.locator('#round').selectOption(String(rounds-1));
    await seekTo('nearEnd');
    await page.locator('#play').click();
    const again=responseAt('/api/challenges');
    await page.locator('#rankAgain').click();
    const againResponse=await again;
    if (points && standing.rank===1) {
      assert.equal(againResponse.status(),409);
      await page.locator('#queueStatus').getByText(/暂无可挑战的更高积分对手/).waitFor();
      assert.equal(await page.locator('#rankResult').isVisible(),true);
    } else {
      assert.equal(againResponse.status(),202);
      const next=(await againResponse.json()).match;
      assert.notEqual(next.id,first.id);
      await waitForSettlement(next.id);
    }
    const other=await context.newPage();
    await other.goto(origin+'/history');
    await other.locator('#historyMember').waitFor();
    await other.locator('#sessionLink').click();
    await other.locator('#logout').click();
    await page.waitForFunction(()=>document.getElementById('arenaTank')?.textContent==='尚未登录');
    assert.equal(await page.locator('#rankResult').isVisible(),false);
    assert.equal(await page.locator('#replayControls').isVisible(),false);
    await page.goto(origin+'/training-api');
    await other.locator('#historyLogin').click();
    await other.getByRole('button',{name:'测试账号 B',exact:true}).click();
    await other.locator('#historyMember').waitFor();
    await page.goBack();
    await page.waitForFunction(()=>document.getElementById('sessionLink')?.textContent.includes('B'));
    assert.notEqual(await page.locator('#arenaTank').textContent(),tank.name);
    assert.equal(await page.locator('#replayControls').isVisible(),false);
    assert.equal(posts.length,2);
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
  }
}
