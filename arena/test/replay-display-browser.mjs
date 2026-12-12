import {openReplaySettings,chooseRecord,recordsList} from './record-browser.mjs';
import assert from 'node:assert/strict';
import {navigateTo} from './arena-navigation-browser.mjs';

// A defender's replay exercises reversed slots and late capture without depending on a random matchup.
export async function testReplayDisplay(page) {
  const players=['先手坦克','我的坦克'];
  const frame=(tick,capture=[0,0])=>({tick,capture,tanks:[
    [0,120,100,0,true,0,'laser'],[1,600,360,1,true,1,'shotgun',0.5]
  ],walls:[],powerups:[],lasers:[],bullets:[]});
  function round(winner,outcome,durationTicks) {
    return {width:836,height:532,walls:[],winner,outcome,durationTicks,
      objective:{x:400,y:220,radius:35,activationTick:3600,requiredTicks:300},
      frames:durationTicks<3600?[frame(0),frame(durationTicks)]:[frame(0),frame(3600,[120,42]),frame(durationTicks,[300,42])]};
  }
  const rounds=[round(1,'elimination',500),round(0,'capture',4100),round(null,'timeout',5400)];
  const replay={version:1,players,rounds};
  const historic={id:'old',kind:'legacy',slot:1,tank_name:players[1],opponent:players[0],winner_slot:null,status:'completed',
    strategy_id:'locked-old',strategy_digest:'abc123abc123',has_replay:true,completed_at:'2026-05-01T12:00:00Z'};
  const recent={...historic,id:'new',kind:'challenge',rounds};
  const ladder={...historic,id:'points',kind:'challenge',ranking_mode:'points',round_count:5,winner_slot:1,has_replay:false,
    points_before:-4,points_after:0,rank_before:5,rank_after:2,opponent_points_before:7,opponent_points_after:3,
    opponent_rank_before:1,opponent_rank_after:1,rounds:[rounds[0],rounds[1],rounds[2],rounds[0],rounds[0]]};
  const oldRound={width:836,height:532,walls:[],winner:null,durationTicks:180,frames:[frame(0),frame(180)]};
  oldRound.frames.forEach(f=>{delete f.capture;f.tanks[1].pop();});
  let paginated=false;
  const records=Array.from({length:23},(_,i)=>({...recent,id:'match-'+i,cursor_time:recent.completed_at}));
  async function respondHistory(route) {
    const type=new URL(route.request().url()).searchParams.get('type');
    if(paginated && type!=='practice'){
      const before=new URL(route.request().url()).searchParams.get('before');
      const offset=before?records.findIndex(m=>m.id===before)+1:0;
      return route.fulfill({json:{matches:records.slice(offset,offset+10),hasMore:offset+10<records.length}});
    }
    await route.fulfill({json:{matches:type==='practice'?[]:[recent,ladder,{...historic,rounds:[oldRound]}]}});
  }
  const getNew=route=>route.fulfill({json:replay});
  const getOld=route=>route.fulfill({json:{version:1,players,rounds:[oldRound]}});
  await page.route('**/api/history?*',respondHistory);
  await page.route('**/api/matches/match-10/replay',getNew);
  await page.route('**/api/matches/new/replay',getNew);
  await page.route('**/api/matches/old/replay',getOld);
  const seek=number=>page.locator('#seek').evaluate((control,value)=>{
    control.value=value;
    control.dispatchEvent(new Event('input',{bubbles:true}));
  },String(number));
  const center=()=>page.locator('#battle').evaluate(canvas=>Array.from(canvas.getContext('2d').getImageData(400,220,1,1).data));
  try {
    await navigateTo(page,'/history');await recordsList(page);
    await page.locator('#historyFilters [data-type=practice]').click();
    await page.locator('#historyStatus').getByText('还没有练习记录。').waitFor();
    await page.locator('#historyFilters [data-type=ranked]').click();
    const card=await chooseRecord(page);
    const ladderCard=await chooseRecord(page,page.locator('#history .record-choice').nth(1));
    assert.match(await ladderCard.textContent(),/我方积分 -4 → 0（\+4），排名 第 5 名 → 第 2 名/);
    assert.match(await ladderCard.textContent(),/对方积分 7 → 3（-4），排名 第 1 名 → 第 1 名/);

    assert.equal(await ladderCard.locator('li').count(),5);
    assert.equal(await ladderCard.locator('.record-score strong').textContent(),'3 : 1');
    await chooseRecord(page);
    assert.match(await card.textContent(),/1 : 1/);
    assert.match(await card.textContent(),/击毁获胜/);
    assert.match(await card.textContent(),/占领获胜/);
    assert.match(await card.textContent(),/超时平局/);
    const slowReplay=Promise.withResolvers();
    await page.route('**/api/matches/new/replay',async route=>{await slowReplay.promise;await getNew(route);},{times:1});
    await card.locator('.watch-record').click();
    try{
      await page.getByText('正在载入回放…',{exact:true}).waitFor();
      assert.ok(await page.locator('#backToRecords').isVisible());
    }finally{slowReplay.resolve();}
    await page.locator('#historyPlayer #videoEntry').waitFor();
    const original=page.viewportSize();
    const insideStage=async()=>{
      const canvas=await page.locator('#battle').boundingBox(),stage=await page.locator('#stage').boundingBox();
      assert.ok(canvas.y>=stage.y-1 && canvas.y+canvas.height<=stage.y+stage.height+1);
      assert.ok(canvas.x>=stage.x-1 && canvas.x+canvas.width<=stage.x+stage.width+1);
      assert.ok(Math.abs(canvas.width/canvas.height-836/532)<0.01);
      const viewport=page.viewportSize();assert.ok(canvas.y>=0 && canvas.y+canvas.height<=viewport.height+1);
    };
    async function resizePlayer(viewport){
      await page.setViewportSize(viewport);
      // matchMedia moves the tools after the viewport has resized.
      const layout=viewport.width<960?'ranked-phone':'battle';
      await page.locator('#historyPlayer #practice[data-history-layout="'+layout+'"]').waitFor();
    }
    for(const [width,height] of [[1366,768],[1920,1080],[390,844]]){
      await resizePlayer({width,height});await insideStage();
      if(width>=960){
        assert.equal(await page.locator('#battleTools button:visible').count(),5);
        await openReplaySettings(page);await page.locator('#fullscreen').click();
        await page.waitForFunction(()=>Boolean(document.fullscreenElement));await insideStage();
        await page.locator('#fullscreen').click();await page.waitForFunction(()=>!document.fullscreenElement);
        await page.locator('#openBattleSettings').click();await insideStage();
      }
    }
    await resizePlayer(original);await openReplaySettings(page);
    assert.equal(await page.locator('#lockedId').count(),0);
    await page.locator('#round').selectOption('1');
    await seek(0);
    const unoccupied=await center();
    assert.equal(await page.locator('#captureStatus').isVisible(),false);
    assert.equal(await page.locator('#team0').textContent(),players[1]);
    assert.equal(await page.locator('#points0').textContent(),'1');
    assert.match(await page.locator('#status0').textContent(),/散弹.*护盾中/);
    assert.match(await page.locator('#status1').textContent(),/^激光$/);
    await seek(1);
    assert.notDeepEqual(await center(),unoccupied);
    assert.match(await page.locator('#captureStatus').textContent(),/资源点无人占领/);
    assert.equal(await page.locator('#clock').textContent(),'1:00.0');
    await page.locator('#round').selectOption('2');
    await seek(2);
    assert.equal(await page.locator('#points0').textContent(),'1');
    assert.equal(await page.locator('#points1').textContent(),'1');
    assert.equal(await page.locator('#drawCount').textContent(),'1 平');
    assert.equal(await page.locator('#clipEvents li').count(),3);
    await chooseRecord(page,page.locator('#history .record-choice').last());
    await page.locator('.watch-record').click();
    await openReplaySettings(page);
    await page.waitForFunction(()=>document.querySelectorAll('#round option').length===1);
    await seek(1);
    assert.equal(await page.locator('#captureStatus').isVisible(),false);
    assert.match(await page.locator('#clipEvents').textContent(),/平局/);
    assert.doesNotMatch(await page.locator('#clipEvents').textContent(),/超时|击毁|占领/);
    // Leave the old recording before polling can replace it with the pagination fixture.
    await recordsList(page);
    for(const width of [390,1280]){
      await page.setViewportSize({width,height:800});
      await recordsList(page);
      paginated=true;
      await page.locator('#historyFilters [data-type=practice]').click();
      await page.locator('#historyFilters [data-type=ranked]').click();
      const ids=()=>page.locator('#history .record-choice').evaluateAll(rows=>rows.map(el=>el.dataset.matchId));
      await page.locator('#history [data-match-id="match-0"]').waitFor();
      assert.ok(await page.locator('#historyPrev').isDisabled());
      const seen=await ids();
      await page.locator('#historyNext').click();
      await page.locator('#historyPageNumber').getByText('第 2 页').waitFor();
      const middle=await ids();seen.push(...middle);
      const record=page.locator('#history .record-choice').first();
      await chooseRecord(page,record);await page.locator('.watch-record').click();
      await openReplaySettings(page);
      await page.locator('#backToRecords').waitFor();await recordsList(page);
      assert.deepEqual(await ids(),middle);
      await page.locator('#historyNext').click();
      await page.locator('#historyPageNumber').getByText('第 3 页').waitFor();
      seen.push(...await ids());assert.deepEqual(seen,records.map(m=>m.id));
      assert.ok(await page.locator('#historyNext').isDisabled());
      await page.locator('#historyPrev').click();
      await page.locator('#historyPageNumber').getByText('第 2 页').waitFor();
      assert.deepEqual(await ids(),middle);
    }
  } finally {
    await page.unroute('**/api/matches/match-10/replay',getNew);
    await page.unroute('**/api/history?*',respondHistory);
    await page.unroute('**/api/matches/new/replay',getNew);
    await page.unroute('**/api/matches/old/replay',getOld);
  }
}
