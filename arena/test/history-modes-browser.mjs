import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {navigateTo} from './arena-navigation-browser.mjs';

export async function testHistoryModes(browser,origin){
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[],requested=[];
  page.on('pageerror',e=>errors.push(e.message));
  const base={status:'completed',ranked_role:'active',ranked_coins:100,xp:120,slot:0};
  const time=i=>new Date(Date.UTC(2026,11,11,12,45-5*i)).toISOString();
  const teams=['天理','侧门游骑队'].map((name,slot)=>({id:'team'+slot,name,slot,
    tanks:Array.from({length:5},(_,i)=>({name:name+(i+1),slot:i+1}))}));
  const frontline=[0,1,1].map((winner,i)=>({...base,type:'frontline',kind:'frontline',id:'f'+i,
    tank_name:teams[0].name,opponent:teams[1].name,participants:teams,winner_slot:winner,completed_at:time(i),
    rounds:[winner,1-winner,winner].map((w,j)=>({number:j+1,winnerTeamId:teams[w].id,attackerId:teams[j%2].id}))}));
  const polar=[1,5,3,2,4,6].map((place,i)=>({...base,type:'polar',kind:'polar',id:'p'+i,
    tank_name:'凝光',opponent:'对手1、对手2、对手3、对手4、对手5',completed_at:time(i),participants:Array.from({length:6},(_,slot)=>({
      slot,name:slot?'对手'+slot:'凝光',place:(place-1+slot)%6+1,kills:6-slot,lives:0,hp:0,eliminatedTick:7200-slot*100
    }))}));
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url()),path=url.pathname,type=url.searchParams.get('type');
    const send=json=>route.fulfill({json});
    if(path==='/api/me')return send({user:{id:'history-owner',nickname:'战绩验收'}});
    if(path==='/api/rules')return send({rankingMode:'trio',rankedRounds:3,text:''});
    if(path==='/api/leaderboard')return send({rankingMode:'trio',rows:[]});
    if(path==='/api/history'||path==='/api/history/stats'){
      requested.push(type);
      const matches=({polar,frontline})[type]??[],games=matches.length;
      if(path==='/api/history')return send({matches});
      return send({totals:{games,wins:games?1:0,losses:games?games-1:0,draws:0},months:[]});
    }
    if(path==='/api/personal-keys')return send({canIssue:true,keys:[{first_used_at:time(1)}]});
    return send({match:null,versions:[],connections:[],drafts:[]});
  });
  const filter=mode=>page.locator('#historyFilters [data-type="'+mode+'"]');
  const colors=selector=>page.locator(selector).evaluateAll(items=>items.map(el=>{
    const style=getComputedStyle(el,'::before');
    return style.backgroundImage+' '+style.backgroundColor;
  }));
  try{
    await page.goto(origin+'/history');
    await page.locator('#historyStatus').getByText('还没有排位记录。').waitFor();
    assert.equal(await filter('ranked').getAttribute('aria-pressed'),'true');
    assert.equal(await filter('all').count(),0);
    await filter('frontline').click();
    const badges='#history .place-badge';
    await page.locator(badges+'[data-outcome=win]').waitFor();
    assert.deepEqual(await page.locator(badges).allTextContents(),['胜','负','负']);
    assert.equal(new Set(await colors(badges)).size,2);
    const result=page.locator('#recordReport .report-place');
    const win=await result.evaluate(el=>getComputedStyle(el).color);
    await page.locator('#history [data-match-id=f1]').click();
    assert.equal(await result.textContent(),'负');
    assert.notEqual(win,await result.evaluate(el=>getComputedStyle(el).color));
    await page.locator('#historyMember').screenshot({path:join(tmpdir(),'history-frontline.png')});
    await filter('polar').click();
    await page.locator(badges+'[data-place="5"]').waitFor();
    assert.equal(new Set(await colors(badges)).size,6);
    await page.locator('#history [data-match-id=p1]').click();
    assert.equal(await result.textContent(),'第 5 名');
    await page.locator('#historyMember').screenshot({path:join(tmpdir(),'history-polar.png')});
    await page.setViewportSize({width:390,height:844});
    await page.locator('#historyStatus').getByText('还没有排位记录。').waitFor();
    assert.equal(await filter('ranked').getAttribute('aria-pressed'),'true');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await page.setViewportSize({width:1440,height:900});
    await filter('practice').click();
    await navigateTo(page,'/leaderboard');await navigateTo(page,'/history');
    await page.locator('#historyStatus').getByText('还没有排位记录。').waitFor();
    assert.ok(requested.every(mode=>['ranked','practice','polar','frontline'].includes(mode)));
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}
