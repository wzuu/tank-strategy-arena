import assert from 'node:assert/strict';
import {signIn} from './arena-navigation-browser.mjs';

export async function testLiveBattle(browser,origin){
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const players=['霜境','赤炉','曙光'];
  const tank=(slot,alive)=>[slot,80+slot*180,90,0,alive,0,null,0];
  const frame=tick=>({tick,tanks:[tank(0,true),tank(1,tick<69),tank(2,true)],powerups:[],lasers:[],bullets:[]});
  const round={width:836,height:532,walls:[],places:[1,3,2],winner:0,durationTicks:69,objective:{x:400,y:200,radius:20,activationTick:60},
    frames:[frame(0),frame(60),frame(69)],events:[{type:'kill',tick:69,killer:0,victim:1,x:260,y:90}]};
  try{
    await page.route('**/api/loadout*',r=>r.fulfill({json:{tank:{id:'tank',name:players[0]},version:{id:'version',digest:'fixture'},versions:[]}}));
    await page.addInitScript(({players,round})=>{
      const actual=window.fetch;
      window.batchStarts=[];
      window.fetch=(url,opts)=>{
        if(url!=='/api/practice/batches' || opts?.method!=='POST')return actual(url,opts);
        window.batchStarts.push(JSON.parse(opts.body));
        const stream=new ReadableStream({start(controller){
          const emit=record=>controller.enqueue(new TextEncoder().encode(JSON.stringify(record)+'\n'));
          emit({index:0,total:2,players,round:{...round,events:[],evidence:{deaths:[{tick:69,killer:1,victim:1,reflected:true,weapon:'normal'}]}}});
          window.deliverSecond=()=>{emit({index:1,total:2,players,round});emit({complete:true,id:'practice'});controller.close();};
        }});
        return Promise.resolve(new Response(stream,{headers:{'Content-Type':'application/x-ndjson'}}));
      };
    },{players,round});
    await page.goto(origin+'/simulation');await signIn(page,'a');
    await page.locator('#runSimulation').click();
    const log=page.locator('#battleRows li');
    await page.locator('#battleLedger').waitFor();
    assert.deepEqual(await page.locator('#weaponGuide strong').allTextContents(),['普通炮','散弹','激光','导弹','加特林']);
    const icons=await page.locator('#weaponGuide canvas').evaluateAll(items=>items.map(icon=>icon.toDataURL()));
    assert.equal(new Set(icons).size,5);
    assert.equal(await log.nth(1).innerText(),'第 2 局\n未开始');
    assert.equal(await page.locator('#play').isVisible(),false);
    assert.equal(await page.locator('#battleResource').innerText(),'1 秒后出现');
    assert.equal(await page.locator('#battleTime').innerText(),'0:00');
    await page.locator('#battleSpeed').click();
    const kill=page.locator('#battleCall').getByText(/0:01.*赤炉 被自己的反弹炮弹击毁/);
    await kill.waitFor();await page.waitForTimeout(700);assert.ok(await kill.isVisible());
    assert.equal(await page.locator('#battleTime').innerText(),'0:01');
    assert.equal(await page.locator('#battleResource').innerText(),'已开放');
    await page.locator('#openBattleSettings').click();
    await page.locator('#defaultSpeed').selectOption('3');
    await page.locator('#defaultMute').check();
    await page.locator('#saveBattleSettings').click();
    await page.evaluate(()=>window.deliverSecond());
    assert.equal(await log.nth(1).locator('small').count(),0);
    await page.getByText('下一局将在 3 秒后开始').waitFor();
    assert.ok((await log.first().innerText()).includes('霜境 获胜'));
    await page.getByText('下一局将在 2 秒后开始').waitFor();
    await page.getByText('下一局将在 1 秒后开始').waitFor();
    await page.getByText(/霜境 击毁 赤炉/).waitFor();
    await page.locator('#battleEnd').waitFor();
    assert.equal(await page.locator('#battleVerdict').innerText(),'第 1 名');
    assert.equal(await log.locator('small').count(),2);
    assert.equal(await page.locator('#battleTools').isVisible(),false);
    const paused=route=>route.fulfill({json:{open:false,announcement:'',pauseReason:'暂停下一场练习'}});
    await page.route('**/api/announcement',paused);
    await page.locator('#battleAgain').click();await page.locator('#pauseMessage[open]').waitFor();
    assert.equal(await page.locator('#battleEnd').isVisible(),true);
    assert.equal(await page.evaluate(()=>window.batchStarts.length),1);
    await page.locator('#pauseMessage button').click();await page.unroute('**/api/announcement',paused);
    await page.locator('#battleAgain').evaluate(button=>{button.click();button.click();});
    await page.waitForFunction(()=>document.querySelector('#battleEnd').hidden);
    const [first,second,...extra]=await page.evaluate(()=>window.batchStarts);
    assert.deepEqual(extra,[]);assert.notEqual(second.requestId,first.requestId);
    assert.equal(first.tank,second.tank);assert.equal(first.version,second.version);
    assert.equal(await page.locator('#battleSpeed').innerText(),'3×');
    assert.equal(await page.locator('#battleMute').getAttribute('aria-pressed'),'true');
    await page.locator('#battleMute').click();assert.equal(await page.locator('#battleMute').getAttribute('aria-pressed'),'false');
    assert.equal(await page.locator('#battleCount').textContent(),'0 / 2');
  }finally{await page.close();}
}
