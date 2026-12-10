import {chooseRecord,openReplaySettings} from './record-browser.mjs';
import assert from 'node:assert/strict';
import {rankedSystemOpponents} from '../src/system-opponents.mjs';
import {navigateTo} from './arena-navigation-browser.mjs';

export async function testPointsDisplay(browser,origin) {
  const tank={id:'mixed-tank',name:'青松'},version={id:'mixed-version',digest:'ed213f673ef3'};
  const mode={rankingMode:'points',rankedRounds:5,initialPoints:100};
  const tied={points:100,games:4,wins:2,rank:2};
  const rows=[{type:'player',tank_name:tank.name,nickname:'我的账号',points:108,games:6,wins:4,rank:1},
    {type:'player',tank_name:'muse1.3',nickname:'系统人机',...tied},
    ...rankedSystemOpponents.map(bot=>({type:'system',tank_name:bot.name,bot_key:bot.key,nickname:null,...tied}))];
  assert.equal(rows.filter(entry=>entry.type==='system').length,4);
  for(let i=rows.length;i<100;i++){
    rows.push({type:'player',tank_name:'测试坦克'+i,nickname:'测试玩家'+i,points:90-i,games:1,wins:0,rank:i+1});
  }
  const frame=tick=>({tick,tanks:[[0,80,80,0,true,0,'laser'],[1,280,120,0,true,0,'shotgun']],bullets:[],powerups:[],lasers:[]});
  const rounds=[0,0,0,1,null].map(winner=>({winner,outcome:winner==null?'timeout':'elimination',durationTicks:120,
    width:836,height:532,walls:[],frames:[frame(0),frame(120)]}));
  const base={type:'ranked',kind:'challenge',ranking_mode:'points',status:'completed',slot:0,tank_name:tank.name,
    has_replay:true,round_count:5,rounds,winner_slot:0,completed_at:'2026-12-01T05:00:00Z'};
  const matches=[
    {...base,id:'qualify',kind:'qualification',opponent:'doubao2.1',system_opponent:'doubao2.1-v1',
      points_before:100,points_after:104,rank_before:null,rank_after:1,
      opponent_points_before:100,opponent_points_after:100,opponent_rank_before:1,opponent_rank_after:2},
    {...base,id:'attack',opponent:'muse1.3',system_opponent:'muse1.3-v1',
      points_before:104,points_after:108,rank_before:3,rank_after:1,
      opponent_points_before:108,opponent_points_after:104,opponent_rank_before:1,opponent_rank_after:3},
    {...base,id:'defend',slot:1,opponent:'grok4.7',system_opponent:'grok4.7-v1',
      points_before:108,points_after:104,rank_before:1,rank_after:3,
      opponent_points_before:104,opponent_points_after:108,opponent_rank_before:3,opponent_rank_after:1}
  ];
  for (const viewport of [{width:1280,height:800},{width:390,height:663}]) {
    const context=await browser.newContext({viewport}),page=await context.newPage();
    const writes=[];
    const nav=path=>navigateTo(page,path);
    await page.route('**/api/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if (req.method()!=='GET') writes.push(path);
      const send=json=>route.fulfill({json});
      if(path==='/api/personal-keys') return send({canIssue:true,keys:[{first_used_at:'2026-12-01T00:00:00Z'}]});
      if (path==='/api/me') return send({user:{id:'points-user',nickname:'我的账号'}});
      if (path==='/api/rules') return send({...mode,text:''});
      if (path==='/api/leaderboard') return send({...mode,rows,standing:{rank:1,points:108}});
      if (path==='/api/history') return send({matches});
      if (path==='/api/loadout') return send({tank,version,versions:[version]});
      if (path==='/api/strategy-drafts') return send({drafts:[]});
      if (path==='/api/challenges') return send({match:null});
      if (path==='/api/videos/quota') return send({freeRemaining:1,purchasedRemaining:0,remaining:1,pending:0});
      const match=matches.find(m=>path==='/api/matches/'+m.id+'/replay');
      if (match) return send({version:1,rounds,players:match.slot===1?[match.opponent,tank.name]:[tank.name,match.opponent]});
      return route.continue();
    });
    try {
      await page.goto(origin+'/leaderboard');
      const board=page.locator('#board li');
      await page.locator('#myStanding').getByText('本榜第 1 名 · 积分 108').waitFor();
      assert.equal(await board.count(),rows.length);
      for (const index of [0,1,2,3,4,5,99]) {
        const entry=rows[index];
        const row=board.nth(index);
        assert.equal(await row.locator('.rank').textContent(),String(entry.rank));
        assert.equal(await row.locator('strong').textContent(),entry.tank_name);
        assert.equal(await row.locator('small').first().textContent(),entry.type==='system'?'系统人机':'玩家 · '+entry.nickname);
        assert.ok((await row.locator('.wins').textContent()).startsWith(entry.points+' 分'));
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),viewport.width);
      await nav('/workbench');
      await page.locator('#filesTab').waitFor();
      await nav('/');
      if(viewport.width>=960)await page.locator('#launch').waitFor();
      else await page.locator('#queue:visible:enabled, #mobileRankButton:visible:enabled, #mobileRankButtonFallback:visible:enabled').waitFor();
      await nav('/history');
      for (const [index,match] of matches.entries()) {
        const card=await chooseRecord(page,page.locator('#history .record-choice').nth(index));
        const defense=match.slot===1,ownFirst=[tank.name,match.opponent];
        const type=match.kind==='qualification'?'积分定级赛':defense?'积分排位 · 防守系统人机':'积分排位 · 挑战系统人机';
        assert.equal(await card.locator('.record-type').textContent(),type);
        assert.equal(await card.locator('h2').textContent(),ownFirst.join(' 对 '));
        assert.equal(await card.locator('.record-score span').textContent(),defense?'负':'胜');
        const score=defense?['1','3']:['3','1'];
        assert.equal(await card.locator('.record-score strong').textContent(),score.join(' : '));
        const [ownChange,opponentChange]=(await card.locator('.rating-change').textContent()).split('\n');
        assert.ok(ownChange.includes('我方积分 '+match.points_before+' → '+match.points_after));
        assert.ok(opponentChange.includes('对方积分 '+match.opponent_points_before+' → '+match.opponent_points_after));
        assert.ok(opponentChange.endsWith('排名 第 '+match.opponent_rank_before+' 名 → 第 '+match.opponent_rank_after+' 名'));
        if (match.kind==='qualification') assert.ok(opponentChange.includes('100 → 100（0）'));
        await card.locator('.watch-record').click();
        await page.waitForFunction(name=>document.getElementById('team1').textContent===name,match.opponent);
        assert.deepEqual(await page.locator('#team0,#team1').allTextContents(),ownFirst);
        assert.equal(await page.locator('.scoreboard').getAttribute('data-first'),String(match.slot));
        assert.ok((await page.locator('#replayLabel').textContent()).includes(ownFirst.join(' 对 ')));
        await openReplaySettings(page);
        await page.locator('#round').selectOption('4');
        await page.locator('#seek').evaluate(input=>{input.value=input.max;input.dispatchEvent(new Event('input',{bubbles:true}));});
        assert.deepEqual(await page.locator('#points0,#points1').allTextContents(),score);
        assert.equal(await page.locator('#drawCount').textContent(),'1 平');
      }
      await nav('/');
      assert.equal(await page.locator('.scoreboard').getAttribute('data-first'),'0');
      await nav('/leaderboard');
      assert.equal(await board.count(),rows.length);
      assert.deepEqual(writes,[]);
    } finally {
      await page.unrouteAll({behavior:'wait'});
      await context.close();
    }
  }
}
