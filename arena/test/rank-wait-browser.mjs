import {openReplaySettings,chooseRecord} from './record-browser.mjs';
import assert from 'node:assert/strict';
import {navigateTo} from './arena-navigation-browser.mjs';

const frame=tick=>({tick,tanks:[[0,100,100,0,true,0,null],[1,400,250,2,true,0,null]],powerups:[],bullets:[],lasers:[]});
const rounds=Array.from({length:5},(_,i)=>({width:836,height:532,winner:i<4?0:1,outcome:'elimination',
  durationTicks:90,walls:[],frames:[frame(0),frame(45),frame(90)]}));
const names=['云杉','白桦'];
const version={id:'wait-version',digest:'abcdef0123456789'};
const tank={id:'wait-tank',name:names[0]};
const gate=()=>{let release;const ready=new Promise(resolve=>{release=resolve;});return {ready,release};};

export async function testRankWaitBrowser(browser,origin) {
  async function scenario(mode,viewport,reducedMotion,work,{rankingMode='points',kind='challenge',opponent=names[1],systemOpponent=null}={}) {
    const context=await browser.newContext({viewport,reducedMotion});
    const page=await context.newPage(),errors=[];
    const roundCount=rankingMode==='points'?5:3;
    const clip={version:1,players:[tank.name,opponent],rounds:rounds.slice(0,roundCount)};
    page.on('pageerror',e=>errors.push(e.message));
    const accepting=gate(),replaying=gate();
    let posts=0,status='queued',match=null;
    const replays=[],keys=[];
    function current() {
      if(!match) return null;
      const complete=status==='completed';
      return {...match,status,has_replay:complete,
        failure_reason:status==='invalid'?'服务端多次尝试后仍未能完成本场模拟。':null,
        ...(complete?{completed_at:new Date().toISOString(),rounds:clip.rounds.map(({winner,outcome,durationTicks})=>({winner,outcome,durationTicks})),
          winner_slot:0,points_after:106,rank_after:2,opponent_points_before:111,opponent_points_after:105,
          opponent_rank_before:1,opponent_rank_after:3}:{})};
    }
    await page.clock.install();
    await page.route('**/api/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      const send=(json,status=200)=>route.fulfill({status,json});
      if(path==='/api/personal-keys') return send({canIssue:true,keys:[{first_used_at:'2026-12-01T00:00:00Z'}]});
      if(path==='/api/me') return send({user:{id:'wait-user',nickname:'等待验收'},dev:true});
      if(path==='/api/loadout') return send({tank,version,versions:[version]});
      if(path==='/api/strategy-drafts') return send({drafts:[]});
      if(path==='/api/rules') return send({rankingMode,rankedRounds:roundCount,text:''});
      if(path==='/api/leaderboard') return send({rankingMode,rankedRounds:roundCount,standing:{points:status==='completed'?106:100,rating:1000,rank:2},rows:[]});
      if(path==='/api/history') return send({matches:current()?[current()]:[]});
      if(path==='/api/challenges' && route.request().method()==='GET') return send({match:['queued','running'].includes(status)?current():null});
      if(path==='/api/challenges') {
        posts++;
        keys.push(await route.request().headerValue('idempotency-key'));
        if(posts===1) await accepting.ready;
        if(mode==='business' && posts===1) return send({error:'暂无可挑战的更高积分对手'},409);
        if(mode==='lost' && posts>1) {
          assert.equal(keys.at(-1),keys[0]);
          if(posts===2) return route.fulfill({status:429,headers:{'Retry-After':'1'},body:'Too Many Requests'});
          return send({ok:true,match:current()},202);
        }
        status='queued';
        match={id:'wait-match-'+posts,ranking_mode:rankingMode,kind,round_count:roundCount,slot:0,
          tank_name:tank.name,opponent,system_opponent:systemOpponent,tank_id:tank.id,strategy_id:version.id,strategy_digest:version.digest,
          points_before:100,rank_before:3,queued_at:new Date(Date.now()-(mode==='slow'?20000:0)).toISOString()};
        const accepted=current();
        if(mode==='quick' || mode==='retry' || mode==='lost' || posts>1) status='completed';
        if(mode==='lost') return route.abort('failed');
        return send({ok:true,match:accepted},202);
      }
      if(path==='/api/challenges/'+match?.id) return send({match:current()});
      if(path==='/api/challenges/'+match?.id+'/opening')
        return send(mode==='progressive'?{...clip,rounds:[clip.rounds[0]]}:null);
      if(path==='/api/matches/'+match?.id+'/replay') {
        replays.push(match.id);
        if(mode==='retry' && replays.length===1) return send({error:'回放暂时无法读取。'},503);
        await replaying.ready;
        return send(clip);
      }
      return route.continue();
    });
    try {
      await page.goto(origin+'/battle');
      await page.locator('#queue:visible:enabled, #mobileRankButton:visible:enabled, #mobileRankButtonFallback:visible:enabled').waitFor();
      if(viewport.width<960){assert.equal(await page.locator('#arenaPlayer').isVisible(),true);assert.equal(await page.locator('#matchDetails').isVisible(),false);}
      await page.locator('#queue:visible, #mobileRankButton:visible, #mobileRankButtonFallback:visible').click();
      await page.locator('#waitSearch .search-time').waitFor();
      await page.locator('#queue').evaluate(b=>b.click());
      assert.equal(await page.locator('#rankWaiting').isVisible(),true);
      await page.waitForFunction(()=>document.querySelector('#waitTitle').textContent==='正在准备对战');
      accepting.release();
      await work({page,releaseReplay:replaying.release,setStatus:value=>{status=value;},posts:()=>posts,replays,keys});
      assert.deepEqual(errors,[]);
    } finally {
      accepting.release();replaying.release();
      await page.unrouteAll({behavior:'wait'});
      await context.close();
    }
  }
  await scenario('quick',{width:1280,height:800},'no-preference',async({page,releaseReplay,posts,replays,keys})=>{
    await page.getByText('正在准备战场',{exact:true}).waitFor();
    assert.equal(await page.locator('.search-lineup').count(),0);
    assert.equal(await page.locator('#rankScore').textContent(),'');
    assert.equal(await page.locator('#arenaStanding').isVisible(),false);
    await page.evaluate(()=>{
      const layer=document.getElementById('rankWaiting'),search=layer.querySelector('.match-search');
      window.stageTimes={};
      const record=new MutationObserver(()=>{
        if(search.dataset.phase==='locked')window.stageTimes.opponent=search.querySelectorAll('.search-reel b')[1].textContent;
        if(layer.hidden){window.stageTimes.play=performance.now();record.disconnect();}
        else window.stageTimes[search.dataset.phase]??=performance.now();
      });
      record.observe(layer,{attributes:true,attributeFilter:['hidden']});
      record.observe(search,{attributes:true,attributeFilter:['data-phase']});
    });
    releaseReplay();
    const intro=page.locator('#waitSearch .search-lineup');
    await intro.waitFor();assert.deepEqual(await intro.locator('li').allTextContents(),[names[0]+'我',names[1]]);
    assert.equal(await page.locator('#battleTime').textContent(),'0:00');
    await page.waitForFunction(()=>document.querySelector('#rankWaiting').hidden && document.querySelector('#play').textContent==='暂停');
    const times=await page.evaluate(()=>window.stageTimes);
    assert.equal(times.opponent,'旗鼓相当的对手');
    assert.ok(times.intro>times.locked && times.play-times.intro>=1450,JSON.stringify(times));
    assert.ok(times.play-times.locked<2500,JSON.stringify(times));
    assert.equal(await page.locator('#round').inputValue(),'0');
    assert.equal(await page.locator('#rankResult').isVisible(),false);
    assert.equal(await page.locator('#rankChange').textContent(),'');
    await page.clock.runFor(25000);await page.locator('#battleEnd').waitFor();
    assert.match(await page.locator('#rankScore').textContent(),/4 : 1/);
    assert.match(await page.locator('#rankChange').textContent(),/100.*106/);
    assert.equal(posts(),1);assert.deepEqual(replays,['wait-match-1']);
    assert.equal(await page.locator('#battleTools').isVisible(),false);
    const paused=route=>route.fulfill({json:{open:false,announcement:'',pauseReason:'结算后停赛'}});
    await page.route('**/api/announcement',paused);
    await page.locator('#battleAgain').click();await page.locator('#pauseMessage[open]').waitFor();
    assert.equal(await page.locator('#battleEnd').isVisible(),true);assert.equal(posts(),1);
    assert.match(await page.locator('#pauseMessageText').textContent(),/结算后停赛/);
    await page.locator('#pauseMessage button').click();await page.unroute('**/api/announcement',paused);
    await Promise.all([
      page.waitForResponse(response=>response.url().endsWith('/wait-match-2/replay')),
      page.locator('#battleAgain').evaluate(button=>{button.click();button.click();})
    ]);
    assert.equal(posts(),2);assert.notEqual(keys[0],keys[1]);
  });
  await scenario('progressive',{width:1280,height:800},'reduce',async({page,setStatus,releaseReplay})=>{
    await page.getByText('正在匹配对手',{exact:true}).waitFor();
    setStatus('running');
    await page.locator('#battleLedger').waitFor();
    assert.equal(await page.locator('#battleRows li').count(),5);
    await page.getByText('正在准备下一局…',{exact:true}).waitFor();
    assert.equal(await page.locator('#battleRows small').count(),1);
    setStatus('completed');releaseReplay();
    await page.waitForFunction(()=>document.querySelector('#battleRows li:nth-child(2)').hasAttribute('aria-current'));
    assert.equal(await page.locator('#battleRows small').count(),1);
  });
  await scenario('slow',{width:390,height:844},'reduce',async({page,setStatus,releaseReplay,posts})=>{
    await page.locator('#rankWaiting[data-state]:not([data-state=prepare])').waitFor();
    const leave=page.locator('#rankWaiting').getByRole('button',{name:'返回首页'});
    assert.equal(await leave.isVisible(),false);
    await page.clock.fastForward(31000);
    await leave.waitFor();assert.match(await page.locator('#waitSearch .search-time').textContent(),/已等待 0:3/);
    assert.equal(await page.locator('#waitSearch .search-scope i').evaluate(el=>getComputedStyle(el).animationName),'none');
    await leave.click();await page.waitForURL(origin+'/');
    setStatus('completed');releaseReplay();
    await navigateTo(page,'/history');
    const card=await chooseRecord(page);
    await card.locator('.watch-record').click();
    await openReplaySettings(page);
    await page.locator('#historyPlayer #videoEntry').waitFor();
    assert.equal(await page.locator('#rankWaiting').isVisible(),false);
    assert.equal(posts(),1);
  });
  await scenario('quick',{width:1280,height:800},'reduce',async({page,releaseReplay,posts})=>{
    await page.locator('#rankWaiting[data-state=replay]').waitFor();
    await page.clock.fastForward(31000);releaseReplay();
    await page.locator('.search-lineup').waitFor();
    await page.locator('#waitSearch').getByRole('button',{name:'返回首页'}).click();
    await page.waitForURL(origin+'/');await page.clock.runFor(4000);
    assert.equal(await page.locator('#battleLedger').isVisible(),false);
    assert.equal(posts(),1);
  });
  await scenario('invalid',{width:1280,height:800},'no-preference',async({page,setStatus,releaseReplay,posts})=>{
    await page.locator('#rankWaiting[data-state]:not([data-state=prepare])').waitFor();setStatus('invalid');
    await page.locator('#waitRetryMatch').waitFor();
    assert.match(await page.locator('#waitDetail').textContent(),/多次尝试/);
    await page.locator('#waitRetryMatch').click();
    releaseReplay();
    await page.locator('#arenaPlayer #battleLedger').waitFor();
    assert.equal(posts(),2);
  });
  await scenario('retry',{width:390,height:844},'no-preference',async({page,releaseReplay,posts,replays})=>{
    await page.locator('#waitRetryReplay').waitFor();
    assert.equal(await page.locator('#waitRetryMatch').isVisible(),false);
    assert.equal(await page.locator('#rankResult').isVisible(),false);
    await page.locator('#waitRetryReplay').click();
    releaseReplay();
    await page.locator('#arenaPlayer #battleLedger').waitFor();
    assert.deepEqual(replays,['wait-match-1','wait-match-1']);assert.equal(posts(),1);
  });
  await scenario('lost',{width:390,height:844},'no-preference',async({page,releaseReplay,posts,replays,keys})=>{
    await page.waitForFunction(()=>document.querySelector('#queueStatus').textContent.includes('暂未确认排位请求'));
    await page.reload();
    await page.getByRole('button',{name:'确认上次排位'}).waitFor();
    assert.equal(posts(),1);
    await page.locator('#queue:visible, #mobileRankButton:visible, #mobileRankButtonFallback:visible').click();
    await page.getByRole('button',{name:/请等 \d+ 秒/}).waitFor();
    await page.getByRole('button',{name:'确认上次排位'}).click();
    releaseReplay();
    await page.locator('#arenaPlayer #battleLedger').waitFor();
    assert.equal(posts(),3);
    assert.ok(keys[0] && keys.every(key=>key===keys[0]));
    assert.deepEqual(replays,['wait-match-1']);
  });
  await scenario('business',{width:1280,height:800},'no-preference',async({page,releaseReplay,keys,posts})=>{
    await page.getByText('暂无可挑战的更高积分对手',{exact:true}).waitFor();
    await page.getByRole('button',{name:'重试排位',exact:true}).click();
    releaseReplay();
    await page.locator('#arenaPlayer #battleLedger').waitFor();
    assert.equal(posts(),2);
    assert.ok(keys[0] && keys[1] && keys[0]!==keys[1]);
  });
  for (const [rankingMode,kind,opponent,systemOpponent,label] of [
    ['elo','system','muse1.3','muse1.3-v1','Elo 系统排位'],
    ['elo','system','doubao2.1','doubao2.1-v1','Elo 系统排位'],
    ['elo','challenge','muse1.3',null,'Elo 排位'],
    ['points','qualification','doubao2.1','doubao2.1-v1','积分定级赛']
  ]) {
    await scenario('quick',{width:390,height:663},'reduce',async({page,releaseReplay})=>{
      await page.locator('#rankWaiting[data-state]:not([data-state=prepare])').waitFor();
      releaseReplay();
      await page.locator('.search-lineup').getByText(opponent,{exact:true}).waitFor();
      await page.locator('#arenaPlayer #battleLedger').waitFor();
      await page.clock.runFor(25000);await page.locator('#battleEnd').waitFor();
      assert.ok((await page.locator('#battleTotals').innerText()).includes(opponent));
      assert.equal(await page.locator('#rankMatchup').textContent(),label+' · '+tank.name+' 对 '+opponent);
      await navigateTo(page,'/history');
      const card=await chooseRecord(page);
      await card.waitFor();
      assert.equal(await card.locator('.record-type').textContent(),label);
      assert.equal(await card.locator('h2').textContent(),tank.name+' 对 '+opponent);
      await card.locator('.watch-record').click();
      await openReplaySettings(page);
      await page.locator('#historyPlayer #videoEntry').waitFor();
      assert.equal(await page.locator('#team1').textContent(),opponent);
    },{rankingMode,kind,opponent,systemOpponent});
  }
}
