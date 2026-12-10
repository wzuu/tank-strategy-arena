import assert from 'node:assert/strict';
import {randomUUID,randomBytes,scryptSync} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {digest} from '../src/validation.mjs';
import {EXAMPLE} from '../src/strategy-spec.mjs';

export async function testOperator({postgres,request,origin}){
  const user=randomUUID(),secret=randomBytes(32).toString('base64url'),password=randomUUID(),salt=randomUUID();
  await postgres.query("INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,false)",[user,'operator-test:'+user,'后台'+user.slice(0,5)]);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),user]);
  await postgres.query('INSERT INTO operator_login VALUES($1,$2,$3)',['superadmin',salt,scryptSync(password,salt,64).toString('hex')]);
  let admin;
  const player='arena_session='+secret;
  async function call(path,{body,cookie=admin,status=200,source=origin}={}){
    const res=await request(path,{cookie,method:body?'POST':'GET',source,body});
    const data=await res.json();assert.equal(res.status,status,JSON.stringify(data));return data;
  }
  const root='/api/operator/',target=root+'players/'+user;
  const op=(type,data={},status=200)=>call(target,{body:{requestId:randomUUID(),type,...data},status});
  await call(root+'intake',{cookie:player,status:401});
  await call(root+'login',{body:{username:'superadmin',password:'incorrect'},status:401});
  const login=await request(root+'login',{method:'POST',body:{username:'superadmin',password}});
  assert.equal(login.status,200);admin=login.headers.get('set-cookie').split(';')[0];
  await call(root+'intake',{body:{open:false,announcement:'维护测试'},source:'https://invalid.test',status:403});
  try{
    const state=await call(root+'intake',{body:{open:false,announcement:'维护测试'}});
    assert.equal(state.open,false);
    assert.deepEqual(await call('/api/announcement'),{open:false,announcement:'维护测试'});
    const denied=await call('/api/practice',{cookie:player,body:{source:JSON.stringify(EXAMPLE)},status:503});assert.equal(denied.error,'维护测试');
    await call('/api/challenges',{cookie:player,body:{},status:503});
    await call('/api/polar/training',{cookie:player,body:{desktopWidth:1440,requestId:randomUUID()},status:503});
    await call(root+'intake',{body:{open:true,announcement:'测试预告'}});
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
    await op('skin',{id:'dawn'},422);await op('skin',{id:'aurora'});
    assert.equal((await postgres.query('SELECT skin FROM polar_tanks WHERE owner_id=$1',[user])).rows[0].skin,null);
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
        const p=await ctx.newPage();await p.goto(origin+'/account');
        await p.locator('#redeemCode input').fill('superadmin');
        await p.screenshot({path:join(tmpdir(),'settings-layout.png')});
        await p.locator('#redeemCode button').click();await p.waitForURL('**/management');
        await p.getByLabel('密码',{exact:true}).fill(password);
        await p.getByRole('button',{name:'登录后台'}).click();await p.locator('#state').getByText('开放开赛').waitFor();
        p.on('dialog',d=>d.accept());
        await p.getByLabel('比赛状态').selectOption('false');await p.getByLabel('玩家公告').fill('维护预告验收');
        await p.getByRole('button',{name:'保存并发布'}).click();await p.locator('#state').getByText('暂停开赛').waitFor();
        const visitor=await ctx.newPage();await visitor.goto(origin+'/');await visitor.getByText('暂停开赛　维护预告验收',{exact:true}).filter({visible:true}).first().waitFor();await visitor.close();
        await p.getByLabel('比赛状态').selectOption('true');await p.getByLabel('玩家公告').fill('测试预告');
        await p.getByRole('button',{name:'保存并发布'}).click();await p.locator('#state').getByText('开放开赛').waitFor();
        await p.getByRole('button',{name:'账号管理',exact:true}).click();await p.getByPlaceholder('昵称、登录用户名或账号 ID').fill(user);
        await p.getByRole('button',{name:'查询',exact:true}).click();await p.locator('#list .player').filter({hasText:'后台'+user.slice(0,5)}).click();
        await p.locator('#detail').getByRole('heading',{name:'金币'}).waitFor();
        await p.getByLabel('发放金币数量').fill('5');await p.getByRole('button',{name:'发放金币',exact:true}).click();
        await p.locator('#feedback').getByText(/已更新/).waitFor();
        await p.getByRole('button',{name:'冻结',exact:true}).click();await p.locator('#detail').getByText(/冻结至/).waitFor();
        await p.getByRole('button',{name:'解除限制'}).click();await p.locator('#detail').getByText('正常',{exact:true}).waitFor();
        await p.screenshot({path:join(tmpdir(),'operator-accounts.png')});
        await p.getByRole('button',{name:'CDK 管理'}).click();
        await p.getByLabel('每码奖励金币').fill('15');await p.locator('[name=customCode]').fill('长码-'+user.slice(0,8));
        await p.getByRole('button',{name:'生成 CDK',exact:true}).click();await p.locator('#codes code').getByText('长码-'+user.slice(0,8)).waitFor();
        await p.getByLabel('生成数量').fill('2');assert.equal(await p.locator('#customField').isVisible(),false);
        await p.getByRole('button',{name:'生成 CDK',exact:true}).click();await p.locator('#batchInfo').getByText(/每码 15 金币/).waitFor();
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
