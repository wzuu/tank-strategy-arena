import assert from 'node:assert/strict';
import {chromium} from 'playwright';

export async function testLoginBrowser({base,origin,invite,authorize}) {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  let context;
  try {
    context=await browser.newContext({viewport:{width:390,height:844}});
    const page=await context.newPage();
    const starts=[],actions=[],pageErrors=[];
    page.on('pageerror',error=>pageErrors.push(error.message));
    page.on('console',message=>{
      if(message.type()==='error' && message.text().includes('Content Security Policy'))pageErrors.push(message.text().replace(/'data:[^']+'/g,"'data:'"));
    });
    // Playwright forwards redirect continuations directly to the network. Give Chromium a
    // fresh navigation for each hop so the fixture also proxies the public callback and home.
    const navigation=location=>'<meta http-equiv="refresh" content="0;url='+location.replaceAll('&','&amp;').replaceAll('"','&quot;')+'">';
    await context.route(origin+'/**',async route=>{
      // The browser sees the public HTTPS origin and applies production Cookie rules.
      const request=route.request();
      const {pathname,search}=new URL(request.url());
      if (pathname==='/api/auth/start') starts.push(request.postDataJSON());
      if (request.method()==='POST' && ['/api/personal-keys','/api/challenges'].includes(pathname)) actions.push(pathname);
      const headers={'X-Real-IP':'192.0.2.14'};
      if (request.method()==='POST') {
        headers.Origin=await request.headerValue('origin');
        headers['Content-Type']=await request.headerValue('content-type');
      }
      const cookies=await context.cookies(request.url());
      headers.Cookie=cookies.map(cookie=>cookie.name+'='+cookie.value).join('; ');
      const response=await route.fetch({url:base+pathname+search,headers,maxRedirects:0});
      if(pathname==='/api/auth/callback'){
        assert.equal(response.status(),303);
        await route.fulfill({response,status:200,contentType:'text/html',body:navigation(response.headers().location)});
      }else await route.fulfill({response});
      await response.dispose();
    });
    await context.route('**/authorize?**',async route=>{
      const location=authorize(new URL(route.request().url()));
      await route.fulfill({contentType:'text/html',body:navigation(location)});
    });
    // Signed-out visitors land on the login screen directly, so there is no dialog to open.
    const openLogin=async()=>{
      await page.locator('#mobileLoginStart.lg-button').waitFor();
      await page.locator('#mobileLoginChoices:not([inert])').waitFor();
    };
    const openMethods=async()=>{
      await openLogin();
      await page.locator('#mobileLoginStart').click();
    };
    const google=page.getByRole('button',{name:'使用 Google 登录',exact:true});
    const inviteLogin=page.getByRole('button',{name:'使用邀请码登录',exact:true});
    const input=page.getByLabel('邀请码',{exact:true});
    async function logout() {
      if(new URL(page.url()).pathname==='/')await page.locator('#mobileArenaNav').getByText('坦克',{exact:true}).click();
      await page.locator('#appMenu').click();
      await page.getByRole('button',{name:'退出登录',exact:true}).click();
      await openLogin();
    }

    await page.goto(origin);
    await openLogin();
    for(const viewport of [{width:320,height:568},{width:390,height:844},{width:844,height:390}]){
      await page.setViewportSize(viewport);
      assert.equal(await page.locator('#loginPage h1').innerText(),'坦克策略竞技场');
      const buttons=page.locator('#loginPage').getByRole('button');
      assert.equal(await buttons.count(),2);
      assert.ok(await page.getByRole('button',{name:'登录',exact:true}).isVisible());
      assert.ok(await page.getByRole('button',{name:'邀请码登录',exact:true}).isVisible());
      assert.equal(await page.locator('#loginPage').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
      assert.equal(await page.locator('#mobileLoginStart').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(23, 23, 23)');
      assert.ok((await page.locator('#mobileLoginStart').boundingBox()).height>=44);
      assert.ok(await page.locator('#loginPage').evaluate(el=>el.scrollWidth===el.clientWidth));
    }
    await page.setViewportSize({width:1440,height:900});
    assert.equal(await page.locator('#mobileLoginStart').isVisible(),false);
    assert.ok(await google.isVisible());
    assert.ok(await page.locator('#passwordLoginChoice').isVisible());
    await page.setViewportSize({width:390,height:844});
    await page.locator('#mobileInviteChoice').click();
    await input.waitFor();
    assert.equal(await input.evaluate(el=>el===document.activeElement),true);
    await page.locator('#loginBack').click();
    assert.equal(await page.locator('#mobileInviteChoice').evaluate(el=>el===document.activeElement),true);
    await openMethods();
    await google.waitFor();
    await page.locator('#loginBack').click();
    assert.equal(await page.locator('#mobileLoginStart').evaluate(el=>el===document.activeElement),true);
    await openMethods();
    assert.equal(await page.locator('#loginPage a[href="/strategy-prompt"], #guestPrompt').count(),0);
    assert.equal(await input.isVisible(),false);
    await page.getByRole('button',{name:'注册账号',exact:true}).click();
    assert.equal(await page.locator('#passwordLoginForm').getByLabel('密码',{exact:true}).getAttribute('autocomplete'),'new-password');
    await page.locator('#loginBack').click();
    await page.locator('#passwordLoginChoice').click();
    assert.equal(await page.locator('#passwordLoginForm').getByLabel('密码',{exact:true}).getAttribute('autocomplete'),'current-password');
    await page.locator('#loginBack').click();
    await page.locator('#loginBack').click();
    for(const choice of ['registerChoice','passwordLoginChoice']){
      await openMethods();
      await page.locator('#'+choice).click();
      const form=page.locator('#passwordLoginForm');
      await form.getByLabel('用户名').fill('login-screen-pilot');
      await form.getByLabel('密码',{exact:true}).fill('screen-test-password');
      await form.locator('#passwordAction').click();
      await page.locator('body.signed-in').waitFor();
      await logout();
    }
    await page.locator('#mobileInviteChoice').click();
    await input.fill('invalid');
    const failure=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/auth/invite');
    await inviteLogin.click();
    const invalid=await failure;
    assert.equal(invalid.ok(),false);
    await page.getByText((await invalid.json()).error,{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.body.classList.contains('signed-out')),'failed login keeps the login screen');
    await input.fill(invite);
    await inviteLogin.click();
    await page.waitForFunction(()=>document.body.classList.contains('signed-in'));
    const nickname=await page.locator('#appAvatar').getAttribute('title');
    const session=(await context.cookies(origin)).find(cookie=>cookie.name==='__Host-arena');
    assert.ok(session?.secure && session.httpOnly);
    assert.deepEqual(starts,[]);
    await page.reload();
    await page.waitForFunction(()=>document.body.classList.contains('signed-in'));
    await logout();

    for (const path of ['/workbench','/']) {
      await page.goto(origin+path);
      await openMethods();
      assert.equal(await input.inputValue(),'');
      await google.click();
      await page.waitForFunction(()=>document.body.classList.contains('signed-in'));
      assert.equal(new URL(page.url()).pathname,path);
      await logout();
    }
    assert.deepEqual(pageErrors,[]);
    assert.deepEqual(actions,[]);
    assert.deepEqual(starts,[{},{}]);
  } finally {
    try {
      await context?.unrouteAll({behavior:'wait'});
    } finally {
      await browser.close();
    }
  }
}
