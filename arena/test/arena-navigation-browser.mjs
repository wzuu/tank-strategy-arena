import {openReplaySettings,chooseRecord} from './record-browser.mjs';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function settledMatch(page,origin,id) {
  const deadline=Date.now()+60000;
  while (Date.now()<deadline) {
    const response=await page.request.get(origin+'/api/challenges/'+id,{maxRetries:2});
    assert.ok(response.ok(),'challenge lookup: '+response.status());
    const {match}=await response.json();
    if (match.status==='completed') return match;
    assert.notEqual(match.status,'invalid',match.failure_reason);
    await delay(300);
  }
  throw new Error('Challenge did not settle within 60 seconds: '+id);
}

export async function testArenaNavigation(browser,origin,device={}) {
  // iPhone 390 × 844 leaves 663 CSS pixels with MobileSafari's toolbars expanded.
  const mobileViewport={width:390,height:663};
  const viewport=device.isMobile?mobileViewport:{width:1280,height:800};
  const context=await browser.newContext({...device,viewport});
  const page=await context.newPage();
  const posts=[],errors=[];
  let aiConnected=false;
  await page.route('**/api/personal-keys',route=>route.fulfill({json:{canIssue:true,keys:aiConnected?[{first_used_at:'2026-12-01T00:00:00Z'}]:[]}}));
  page.on('request',request=>{
    if (request.method()==='POST' && new URL(request.url()).pathname==='/api/challenges') posts.push(request.postDataJSON());
  });
  page.on('pageerror',error=>errors.push(error.message));
  const nav=path=>navigateTo(page,path);
  const responseAt=path=>page.waitForResponse(r=>new URL(r.url()).pathname===path && r.request().method()==='POST');
  async function holdResponse(path) {
    let release;
    const ready=new Promise(resolve=>{release=resolve;});
    await page.route('**'+path,async route=>{await ready;await route.continue();},{times:1});
    return release;
  }
  async function assertFirstScreen() {
    const limit=page.viewportSize().height;
    for (const id of ['#mobileRankButton:visible, #mobileArenaPrompt:visible']) {
      const box=await page.locator(id==='battle'?'#battle':id).boundingBox();
      assert.ok(box && box.width>40 && box.y>=0 && box.y+box.height<=limit,id+' should fit on the first screen');
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewportSize().width);
  }
  try {
    const rules=await (await page.request.get(origin+'/api/rules')).json();
    assert.equal(rules.rankingMode,'trio');
    const rounds=3;
    assert.equal(rules.rankedRounds,rounds);
    const loadIdentity=await holdResponse('/api/me');
    await page.goto(origin);
    assert.ok(await page.locator('#queue').isDisabled());
    loadIdentity();
    await page.locator('#loginPage').waitFor();
    assert.equal(await page.locator('#appShell').isVisible(),false);
    const loadTanks=await holdResponse('/api/loadout');
    await page.getByRole('button',{name:'测试账号 C',exact:true}).click();
    await page.waitForFunction(()=>document.getElementById('sessionLink')?.textContent.includes('C'));
    assert.ok(await page.locator('#queue').isDisabled());
    assert.equal(await page.locator('#prepareStrategy').isVisible(),false);
    loadTanks();
    await page.locator('#workbenchPage').waitFor({state:'hidden'});
    if (!device.isMobile) {
      const desktopNav=await page.locator('#launch').boundingBox();
      assert.ok(desktopNav.y<100);
      await page.setViewportSize(mobileViewport);
    }
    await page.locator('#mobileArenaPrompt').waitFor();
    assert.deepEqual(posts,[]);
    await nav('/tanks');
    await openDrawer(page);
    const drawerBox=await page.locator('#siteNav').boundingBox();
    assert.ok(drawerBox && drawerBox.width>200);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.body.classList.contains('drawer-open'));
    await nav('/');
    await assertFirstScreen();
    await nav('/workbench');
    await page.getByRole('button',{name:'新建策略'}).click();
    const dialog=page.locator('#appShell .collection-editor:visible');
    await dialog.getByLabel('策略内容').fill(JSON.stringify(EXAMPLE));
    const fileRequest=responseAt('/api/collection/files');
    await dialog.getByRole('button',{name:'保存'}).click();
    const file=await (await fileRequest).json();await page.locator('#fileLibrary .collection-feedback').getByText('已保存。').waitFor();
    await nav('/tanks');
    await page.getByRole('button',{name:'创建坦克'}).click();
    await dialog.getByLabel('名称',{exact:true}).fill('测试玩家 C');
    await dialog.getByLabel('绑定策略').selectOption(file.id);
    const tankRequest=responseAt('/api/collection/tanks');
    await dialog.getByRole('button',{name:'保存'}).click();
    const createdTank=await (await tankRequest).json();
    await page.locator('#tankLibrary .collection-feedback').getByText('已保存。').waitFor();
    const tank={id:createdTank.id,name:'测试玩家 C'};
    aiConnected=true;
    await nav('/');
    assert.equal(new URL(page.url()).pathname,'/');
    await page.locator('body[data-mobile-arena-access=ready]').waitFor();
    assert.equal(await page.locator('#arenaTank').textContent(),tank.name);
    assert.ok((await page.locator('#arenaVersion').textContent()).length);
    assert.deepEqual(posts,[]);
    await assertFirstScreen();
    const created=responseAt('/api/challenges');
    await page.locator('#queue:visible, #mobileRankButton:visible, #mobileRankButtonFallback:visible').click();
    const first=(await (await created).json()).match;
    assert.equal(first.round_count,rounds);
    assert.equal(first.ranking_mode,rules.rankingMode);
    assert.equal(first.kind,'qualification');
    assert.deepEqual(posts,[{}]);
    await nav('/leaderboard');
    await settledMatch(page,origin,first.id);
    await page.route('**/api/matches/*/replay',async route=>{
      const response=await route.fetch(),clip=await response.json();
      for(const round of clip.rounds){
        round.events=[];round.frames=[{...round.frames[0],tick:0},{...round.frames.at(-1),tick:150}];
      }
      await route.fulfill({json:clip});await response.dispose();
    });
    await nav('/');
    await page.locator('#arenaPlayer #battleLedger').waitFor({timeout:30000});
    assert.equal(await page.locator('#battleRows li').count(),rounds);
    assert.equal(await page.locator('#play').isVisible(),true);
    await page.locator('#play').click();
    assert.equal(await page.locator('#modeBadge').textContent(),'已暂停');
    assert.ok(await page.locator('#mobileRankNext').isHidden());
    await page.locator('#play').click();
    await page.locator('#speed').click();
    await page.waitForFunction(()=>document.querySelector('#battleRows li:nth-child(2)').hasAttribute('aria-current'));
    await nav('/history');
    const row=page.locator('#history .record-choice').filter({hasText:tank.name}).first();
    await chooseRecord(page,row);
    await page.locator('.watch-record').click();
    await openReplaySettings(page);
    await page.locator('#historyPlayer #videoEntry').waitFor();
    await page.locator('#round').selectOption('2');
    await nav('/');
    await page.locator('#arenaPlayer #battleLedger').waitFor({timeout:30000});
    assert.equal(await page.locator('#round').inputValue(),'1');
    await page.reload();
    await page.locator('#arenaPlayer #battleLedger').waitFor();
    assert.equal(await page.locator('#round').inputValue(),'1');
    await page.locator('#mobileRankNext').waitFor();
    assert.match(await page.locator('#battleVerdict').textContent(),/^(并列)?第 [123] 名$/);
    for(const id of ['battleTools','replayControlsBar','battleLedger','rankResult'])assert.equal(await page.locator('#'+id).isVisible(),false);
    assert.equal(await page.locator('#battleRows small').count(),rounds);
    assert.equal(await page.locator('#battleTotals li').count(),3);
    assert.ok(await page.locator('#battleLeave').isVisible());
    await nav('/workbench');
    await page.goBack();
    await page.locator('#battleEnd').waitFor();
    await nav('/leaderboard');
    const {standing}=await page.evaluate(async()=>await (await fetch('/api/leaderboard')).json());
    assert.ok(standing);
    const score='积分 '+standing.points;
    await page.waitForFunction(expected=>document.getElementById('myStanding').textContent.includes(expected),score);
    assert.equal(await page.locator('#eloTabs').isVisible(),false);
    const own=await page.locator('#myStanding').textContent();
    assert.ok(own.includes('本榜第 '+standing.rank+' 名'));
    assert.equal(await page.locator('#standings select').count(),0);
    assert.equal(await page.locator('#rankingTitle').textContent(),'当前赛季积分榜');
    assert.equal(await page.locator('#eloTabs').isVisible(),false);
    await nav('/');
    await page.waitForFunction(expected=>document.getElementById('arenaStanding').textContent.includes(expected),score);
    assert.match(await page.locator('#arenaMode').textContent(),/三人积分排位/);
    assert.deepEqual(posts,[{}]);
    const again=responseAt('/api/challenges');
    await page.locator('#mobileRankNext').click();
    const againResponse=await again;
    assert.equal(againResponse.status(),202);
    const next=(await againResponse.json()).match;
    assert.notEqual(next.id,first.id);
    assert.equal(next.participants.length,3);
    await settledMatch(page,origin,next.id);
    const other=await context.newPage();
    await other.setViewportSize(mobileViewport);
    await other.goto(origin+'/history');
    await other.locator('#historyMember').waitFor();
    await other.locator('#appAvatar').click();
    await other.locator('#accountLogout').click();
    await page.waitForFunction(()=>document.getElementById('arenaTank')?.textContent==='尚未登录');
    assert.equal(await page.locator('#rankResult').isVisible(),false);
    assert.equal(await page.locator('#replayControls').isVisible(),false);
    await page.goto(origin+'/training-api');
    await other.locator('#loginPage').waitFor();
    await signIn(other,'b');
    await other.locator('#historyMember').waitFor();
    await page.goBack();
    await page.waitForFunction(()=>document.getElementById('sessionLink')?.textContent.includes('B'));
    assert.notEqual(await page.locator('#arenaTank').textContent(),tank.name);
    assert.equal(await page.locator('#replayControls').isVisible(),false);
    assert.equal(posts.length,2);
    assert.deepEqual(errors,[]);
  } finally {
    await page.unrouteAll({behavior:'ignoreErrors'});
    await context.close();
  }
}

// Phones navigate through a slide-in drawer; desktop keeps the inline nav bar.
async function isPhone(page) {
  return page.evaluate(()=>getComputedStyle(document.querySelector('.app-bar')).display!=='none');
}
export async function openDrawer(page) {
  if (!await isPhone(page)) return;
  if (await page.evaluate(()=>document.body.classList.contains('drawer-open'))) return;
  await page.locator('#appMenu').click();
  await page.waitForFunction(()=>document.body.classList.contains('drawer-open'));
}
export async function navigateTo(page,path) {
  if(await isPhone(page)){
    const label={'/':'对战','/tanks':'坦克','/leaderboard':'排行榜'}[path];
    if(label)await page.locator('#mobileArenaNav').getByText(label,{exact:true}).click();
    else if(await page.evaluate(()=>document.body.dataset.route)==='/')await page.goto(new URL(path,page.url()).href);
    else {await openDrawer(page);await page.locator('#siteNav a[href="'+path+'"]').click();}
  }else{
    const target={'/history':'history','/workbench':'strategy','/tanks':'tanks'}[path];
    if(target)await page.locator('[data-nav="'+target+'"]').click();
    else if(path==='/')await page.locator('.titlemark').click();
    else await page.goto(new URL(path,page.url()).href);
  }
  await page.waitForFunction(target=>location.pathname===target,path);
}

// Signed-out visitors land on a dedicated login screen, so tests sign in first
// when they need to reach a routed page.
export async function signIn(page,choice='a') {
  await page.locator('body.signed-in, #devLogin:not([hidden]), #mobileLoginChoices:not([inert])').filter({visible:true}).first().waitFor();
  if (await page.locator('body.signed-in').count()) return;
  if(await page.locator('#mobileLoginStart').isVisible())await page.locator('#mobileLoginStart').click();
  await page.locator(`#devLogin button[data-dev="${choice}"]`).click();
  await page.waitForFunction(()=>document.body.classList.contains('signed-in'));
}
