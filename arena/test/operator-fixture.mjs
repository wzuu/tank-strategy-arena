import assert from 'node:assert/strict';
import {randomUUID,randomBytes,scryptSync} from 'node:crypto';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {digest} from '../src/validation.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {testShop} from './shop-fixture.mjs';

export async function testOperator({postgres,request,origin}){
  const user=randomUUID(),secret=randomBytes(32).toString('base64url'),password=randomUUID(),salt=randomUUID();
  await postgres.query("INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,false)",[user,'operator-test:'+user,'后台'+user.slice(0,5)]);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),user]);
  const username='test-'+randomUUID();
  await postgres.query('INSERT INTO operator_login VALUES($1,$2,$3)',['superadmin',salt,scryptSync(password,salt,64).toString('hex')]);
  const oldToken=randomBytes(32).toString('base64url');
  await postgres.query("INSERT INTO operator_sessions VALUES($1,now()+interval '1 hour')",[digest(oldToken)]);
  const renamed=spawnSync(process.execPath,[fileURLToPath(new URL('../src/set-operator-password.mjs',import.meta.url)),'--rename'],{
    input:username,encoding:'utf8',env:{...process.env,DATABASE_URL:postgres.options.connectionString}
  });
  assert.equal(renamed.status,0,renamed.stderr);
  let admin;
  const player='arena_session='+secret;
  async function call(path,{body,cookie=admin,status=200,source=origin}={}){
    const res=await request(path,{cookie,method:body?'POST':'GET',source,body});
    const data=await res.json();assert.equal(res.status,status,JSON.stringify(data));return data;
  }
  const root='/api/operator/',target=root+'players/'+user;
  const op=(type,data={},status=200)=>call(target,{body:{requestId:randomUUID(),type,...data},status});
  await call(root+'intake',{cookie:player,status:401});
  await call(root+'intake',{cookie:'arena_operator='+oldToken,status:401});
  await call(root+'login',{body:{username,password:'incorrect'},status:401});
  await call(root+'login',{body:{username:'superadmin',password},status:401});
  const login=await request(root+'login',{method:'POST',body:{username,password}});
  assert.equal(login.status,200);admin=login.headers.get('set-cookie').split(';')[0];
  await call(root+'intake',{body:{open:false,announcement:'维护测试'},source:'https://invalid.test',status:403});
  try{
    await testShop({postgres,request,admin,origin});
    const state=await call(root+'intake',{body:{open:false,announcement:'维护测试'}});
    assert.equal(state.open,false);
    assert.deepEqual(await call('/api/announcement'),{open:false,announcement:'',pauseReason:'维护测试'});
    const denied=await call('/api/practice',{cookie:player,body:{source:JSON.stringify(EXAMPLE)},status:503});assert.equal(denied.error,'维护测试');
    await call('/api/challenges',{cookie:player,body:{},status:503});
    await call('/api/polar/training',{cookie:player,body:{desktopWidth:1440,requestId:randomUUID()},status:503});
    await call(root+'intake',{body:{open:true,announcement:'测试预告'}});
    const time=ms=>new Date(Date.now()+ms).toISOString();
    const future={start:time(3600000),end:time(7200000)};
    await call(root+'intake/pause',{body:{text:'将来停赛',...future}});
    await call(root+'intake/notice',{body:{text:'将来公告',...future}});
    let now=await call('/api/announcement');assert.ok(now.open);assert.equal(now.announcement,'');assert.equal(now.nextChange,future.start);
    await call(root+'intake/pause',{body:{text:'无效',start:future.end,end:future.start},status:422});
    await call(root+'intake/notice',{body:{text:'公告展示',start:time(-5000),end:future.end}});
    await call(root+'intake/pause',{body:{text:'短暂停赛',end:future.end}});
    now=await call('/api/announcement');assert.equal(now.open,false);assert.equal(now.announcement,'公告展示');assert.equal(now.resumeAt,future.end);
    await call(root+'intake/notice',{body:{clear:true}});now=await call('/api/announcement');assert.equal(now.open,false);assert.equal(now.announcement,'');
    await postgres.query("UPDATE settings SET pause_end=now()-interval '1 second',notice_start=now()-interval '2 hours',notice_end=now()-interval '1 hour',announcement='过期公告' WHERE id");
    assert.deepEqual(await call('/api/announcement'),{open:true,announcement:''});
    await call(root+'intake/pause',{body:{clear:true}});
    const id=randomUUID(),grant={type:'coins',amount:100,requestId:id};
    await Promise.all([call(target,{body:grant}),call(target,{body:grant})]);assert.equal((await call(target)).coins,100);
    for(const days of [1,3,7,30,180]){
      const frozen=await op('freeze',{days});assert.equal(frozen.status,'frozen');
      assert.ok(Math.abs(Date.parse(frozen.until)-Date.now()-days*86400000)<60000);
    }
    await call('/api/me',{cookie:player,status:403});
    await postgres.query("UPDATE profiles SET restricted_until=now()-interval '1 second' WHERE id=$1",[user]);
    assert.equal((await call('/api/me',{cookie:player})).user.id,user);
    assert.equal((await op('ban')).status,'banned');await call('/api/me',{cookie:player,status:403});
    assert.equal((await op('release')).status,'active');
    await call('/api/polar/state',{cookie:player});
    await postgres.query("INSERT INTO polar_pages(user_id,id,name) VALUES($1,4,'四'),($1,5,'五')",[user]);
    await postgres.query('UPDATE polar_accounts SET page_id=4,coin_units=120*20000 WHERE user_id=$1',[user]);
    await op('page',{id:1},422);await op('page',{id:4});
    const account=await call('/api/polar/state',{cookie:player});assert.equal(account.config.pageId,1);assert.deepEqual(account.pages.map(p=>p.id),[1,2,3,5]);
    await call('/api/polar/shop',{cookie:player,body:{kind:'page',requestId:randomUUID(),pageId:4,desktopWidth:1440}});
    await postgres.query("INSERT INTO polar_skins VALUES($1,'aurora')",[user]);
    await postgres.query("INSERT INTO polar_tanks(owner_id,name,skin) VALUES($1,$2,'aurora')",[user,'验'+user.slice(0,6)]);
    const ranked=await call('/api/collection/tanks',{cookie:player,body:{name:'排'+user.slice(0,6),skin:'aurora'}});
    assert.equal((await call(target)).skins.find(s=>s.id==='aurora').equipped,2);
    await op('skin',{id:'dawn'},422);await op('skin',{id:'aurora'});
    assert.equal((await postgres.query('SELECT skin FROM polar_tanks WHERE owner_id=$1',[user])).rows[0].skin,null);
    assert.equal((await postgres.query('SELECT skin FROM tanks WHERE id=$1',[ranked.id])).rows[0].skin,'dawn');
    const second=randomUUID(),secret2=randomBytes(32).toString('base64url'),other='arena_session='+secret2;
    await postgres.query('INSERT INTO profiles(id,subject,nickname) VALUES($1,$2,$3)',[second,'cdk:'+second,'领'+second.slice(0,6)]);
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret2),second]);
    const create=kind=>({requestId:randomUUID(),kind,quantity:3,coins:77});
    const custom={...create('per_account'),quantity:1,customCode:'极地VIP-2027'};
    assert.equal((await call(root+'cdks',{body:custom})).codes[0].code,custom.customCode);
    await call(root+'cdks',{body:custom});await call(root+'cdks',{body:{...custom,requestId:randomUUID()},status:409});
    await call(root+'cdks',{body:{...custom,customCode:'superadmin',requestId:randomUUID()},status:409});
    await call(root+'cdks',{body:{...custom,kind:'single_use',requestId:randomUUID()},status:422});
    await call('/api/account/redeem',{cookie:player,body:{code:custom.customCode}});
    const req=create('single_use'),group=await call(root+'cdks',{body:req});
    assert.equal((await call(root+'cdks',{body:req})).codes.length,3);
    const code=group.codes[0].code;
    const responses=await Promise.all([player,other].map(cookie=>request('/api/account/redeem',{cookie,body:{code},method:'POST'})));
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    const long=await call(root+'cdks',{body:create('per_account')}),multi=long.codes[0].code;
    for(const cookie of [player,other]){await call('/api/account/redeem',{cookie,body:{code:multi}});await call('/api/account/redeem',{cookie,body:{code:multi},status:409});}
    assert.equal((await call(root+'cdks/usage/'+long.codes[0].usageKey)).claims.length,2);
    assert.equal((await call(root+'cdks/'+long.id)).codes[0].uses,2);
    if(process.env.ARENA_BROWSER_TEST==='1'){
      const {chromium}=await import('playwright'),browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
      try{
        const ctx=await browser.newContext({viewport:{width:1366,height:768}});
        await ctx.addCookies([{name:'arena_session',value:secret,url:origin}]);
        const accountTab=await ctx.newPage();await accountTab.goto(origin+'/account');
        await accountTab.locator('#redeemCode input').fill('superadmin');
        await accountTab.screenshot({path:join(tmpdir(),'settings-layout.png')});
        const [p]=await Promise.all([ctx.waitForEvent('page'),accountTab.locator('#redeemCode button').click()]);
        await p.waitForURL('**/management');
        assert.equal(accountTab.url(),origin+'/account');assert.equal(await p.evaluate(()=>window.opener),null);
        const nameInput=p.getByLabel('用户名',{exact:true});await nameInput.waitFor();assert.equal(await nameInput.inputValue(),'');
        await nameInput.fill(username);
        await p.getByLabel('密码',{exact:true}).fill(password);
        await p.getByRole('button',{name:'登录后台'}).click();await p.locator('#state').getByText('开放开赛').waitFor();
        const approve=label=>p.getByRole('dialog').getByRole('button',{name:label,exact:true}).click();
        await p.getByRole('button',{name:'撤下公告'}).click();await p.locator('#noticeStatus').getByText('暂无公告').waitFor();
        await p.getByLabel('公告内容').fill('测试预告');await p.getByRole('button',{name:'发布公告'}).click();
        await p.locator('#noticeStatus').getByText(/显示中/).waitFor();
        await p.getByLabel('停赛原因').fill('维护验收');await p.getByLabel('停赛时长').selectOption('hour');
        await p.getByRole('button',{name:'保存停赛安排'}).click();await approve('确认停赛安排');await p.locator('#state').getByText('暂停开赛').waitFor();
        const live=await call('/api/announcement');assert.ok(Math.abs(Date.parse(live.resumeAt)-Date.now()-3600000)<8000);
        const visitor=await ctx.newPage();await visitor.goto(origin+'/');await visitor.getByText('公告　测试预告',{exact:true}).filter({visible:true}).first().waitFor();
        const start=visitor.getByRole('button',{name:'开始游戏'});assert.match(await start.evaluate(el=>getComputedStyle(el).filter),/grayscale/);
        await start.click();await visitor.getByRole('dialog',{name:'比赛已暂停'}).waitFor();assert.equal(await visitor.locator('#pauseMessageText').textContent(),'维护验收');
        assert.equal(await visitor.locator('#pauseResumeTime').getAttribute('datetime'),live.resumeAt);
        assert.equal(await visitor.locator('#pauseScheduleInfo').isVisible(),true);
        assert.equal(visitor.url(),origin+'/');await visitor.locator('#pauseMessage').getByRole('button',{name:'知道了'}).click();
        await p.getByRole('button',{name:'取消停赛'}).click();await p.locator('#state').getByText('开放开赛').waitFor();await visitor.reload();
        await start.click();await visitor.waitForURL('**/modes');
        assert.equal(await visitor.locator('[data-arena-announcement]:visible').count(),0);
        let starts=0;
        visitor.on('request',r=>{if(r.method()==='POST' && /\/api\/(challenges|practice|polar\/matches)/.test(new URL(r.url()).pathname))starts++;});
        await call(root+'intake/pause',{body:{text:'模式页停赛'}});
        for(const choice of ['rank','sim','polar']){
          await visitor.locator('[data-choice="'+choice+'"]').click();await visitor.locator('#confirm').click();
          await visitor.locator('#pauseMessage[open]').waitFor();
          assert.equal(visitor.url(),origin+'/modes');assert.match(await visitor.locator('#pauseMessageText').textContent(),/模式页停赛/);
          assert.equal(await visitor.locator('#pauseScheduleInfo').isVisible(),false);
          await visitor.locator('#pauseMessage button').click();
        }
        assert.equal(starts,0);
        const deadline=time(8000);
        await call(root+'intake/notice',{body:{text:'限时公告',start:time(3500),end:deadline}});
        await call(root+'intake/pause',{body:{text:'到期恢复验收',end:deadline}});
        await visitor.goto(origin+'/');await visitor.locator('#crown[data-battle-paused]').waitFor({state:'attached'});
        const timedNotice=visitor.getByText('公告　限时公告',{exact:true}).filter({visible:true}).first();
        await timedNotice.waitFor();
        await visitor.locator('#crown:not([data-battle-paused])').waitFor({state:'attached'});
        await timedNotice.waitFor({state:'hidden'});
        await start.click();await visitor.waitForURL('**/modes');await visitor.close();
        await call(root+'intake/notice',{body:{text:'测试预告'}});
        await p.getByRole('button',{name:'账号管理',exact:true}).click();await p.getByPlaceholder('昵称、登录用户名或账号 ID').fill(user);
        await p.getByRole('button',{name:'查询',exact:true}).click();await p.locator('#list .player').filter({hasText:'后台'+user.slice(0,5)}).click();
        await p.locator('#detail').getByRole('heading',{name:'金币'}).waitFor();
        await p.getByLabel('发放金币数量').fill('5');await p.getByRole('button',{name:'发放金币',exact:true}).click();await approve('确认操作');
        await p.locator('#feedback').getByText(/已更新/).waitFor();
        await p.getByRole('button',{name:'冻结',exact:true}).click();await approve('确认操作');await p.locator('#detail').getByText(/冻结至/).waitFor();
        await p.getByRole('button',{name:'解除限制'}).click();await approve('确认操作');await p.locator('#detail').getByText('正常',{exact:true}).waitFor();
        await p.screenshot({path:join(tmpdir(),'operator-accounts.png')});
        const hundred=await call(root+'cdks',{body:{requestId:randomUUID(),kind:'single_use',coins:648,quantity:100}});
        await call('/api/account/redeem',{cookie:player,body:{code:hundred.codes[0].code}});
        await p.getByRole('button',{name:'CDK 管理'}).click();
        await p.locator('#codeRange').getByText('1–10 / 100 个').waitFor();
        await p.getByRole('button',{name:'下一页兑换码'}).click();
        await p.locator('#codeRange').getByText('11–20 / 100 个').waitFor();
        await p.getByLabel('筛选领取状态').selectOption('used');
        assert.equal(await p.locator('#codes tr').count(),1);
        await p.getByRole('button',{name:'领取记录',exact:true}).click();await p.locator('#claims .claim-item').waitFor();
        await p.getByRole('button',{name:'关闭',exact:true}).click();
        await p.getByLabel('筛选领取状态').selectOption('all');
        await p.getByLabel('搜索本批兑换码').fill(hundred.codes[9].code);
        assert.equal(await p.locator('#codes tr').count(),1);
        await p.evaluate(()=>Object.defineProperty(navigator.clipboard,'writeText',{value:async text=>{window.copiedCode=text;}}));
        await p.getByRole('button',{name:'复制 '+hundred.codes[9].code,exact:true}).click();
        assert.equal(await p.evaluate(()=>window.copiedCode),hundred.codes[9].code);
        await p.getByLabel('搜索本批兑换码').fill('');
        await p.screenshot({path:join(tmpdir(),'cdk-desktop.png')});
        await p.setViewportSize({width:390,height:844});await p.getByLabel('选择生成批次').selectOption(hundred.id);
        await p.locator('#codes code').first().waitFor();assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
        await p.screenshot({path:join(tmpdir(),'cdk-mobile.png')});
        await p.setViewportSize({width:1366,height:768});
        await p.getByRole('button',{name:'生成兑换码',exact:true}).click();
        await p.getByLabel('每码奖励金币').fill('15');await p.locator('[name=customCode]').fill('长码-'+user.slice(0,8));
        await p.getByRole('button',{name:'生成 CDK',exact:true}).click();await p.locator('#codes code').getByText('长码-'+user.slice(0,8)).waitFor();
        await p.getByRole('button',{name:'生成兑换码',exact:true}).click();
        await p.getByLabel('生成数量').fill('2');assert.equal(await p.locator('#customField').isVisible(),false);
        await p.getByRole('button',{name:'生成 CDK',exact:true}).click();await p.locator('#generateDialog').waitFor({state:'hidden'});
        await p.locator('#issuedCodes').getByText('2',{exact:true}).waitFor();
        for(const [title,ext] of [['导出 JSON','json'],['导出 CSV','csv']]){
          const downloaded=p.waitForEvent('download');await p.getByRole('button',{name:title}).click();const file=await downloaded;
          const {readFile}=await import('node:fs/promises'),data=await readFile(await file.path(),'utf8');
          assert.ok(file.suggestedFilename().endsWith('.'+ext));if(ext==='json'){const rows=JSON.parse(data);assert.equal(rows.length,2);assert.equal(rows[0].coins,15);}else assert.ok(data.includes('"type","coins"'));
        }
        await p.goto(origin+'/');await p.getByText('公告　测试预告',{exact:true}).filter({visible:true}).first().waitFor();
        await p.setViewportSize({width:390,height:844});await p.goto(origin+'/account');
        await p.locator('#redeemCode button').waitFor();assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
      }finally{await browser.close();}
    }
    await call(root+'logout',{body:{}});await call(target,{status:401});
  }finally{await postgres.query("UPDATE settings SET battle_open=true,announcement='' WHERE id=true");}
}
