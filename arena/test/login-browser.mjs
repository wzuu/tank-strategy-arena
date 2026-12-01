import assert from 'node:assert/strict';
import {chromium} from 'playwright';

export async function testLoginBrowser({base,origin,invite,authorize}) {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  let context;
  try {
    context=await browser.newContext({viewport:{width:390,height:844}});
    const page=await context.newPage();
    const starts=[],actions=[];
    await context.route(origin+'/**',async route=>{
      // The browser sees the public HTTPS origin and applies production Cookie rules.
      const request=route.request();
      const {pathname,search}=new URL(request.url());
      if (pathname==='/api/auth/start') starts.push(request.postDataJSON());
      if (request.method()==='POST' && ['/api/ai-key/prepare','/api/challenges'].includes(pathname)) actions.push(pathname);
      const headers={'X-Real-IP':'192.0.2.14'};
      if (request.method()==='POST') {
        headers.Origin=await request.headerValue('origin');
        headers['Content-Type']=await request.headerValue('content-type');
      }
      const cookies=await context.cookies(request.url());
      headers.Cookie=cookies.map(cookie=>cookie.name+'='+cookie.value).join('; ');
      const response=await route.fetch({url:base+pathname+search,headers,maxRedirects:0});
      await route.fulfill({response});
      await response.dispose();
    });
    await context.route('**/authorize?**',async route=>{
      const location=authorize(new URL(route.request().url()));
      await route.fulfill({status:302,headers:{location},body:''});
    });
    const openLogin=()=>page.locator('#sessionLink').click();
    const google=page.getByRole('button',{name:'使用 Google 登录',exact:true});
    const inviteLogin=page.getByRole('button',{name:'使用邀请码登录',exact:true});
    const input=page.getByLabel('邀请码',{exact:true});
    async function logout() {
      await page.locator('#sessionLink').click();
      await page.getByRole('button',{name:'退出',exact:true}).click();
      await page.locator('#account:not([open])').waitFor({state:'attached'});
    }

    await page.goto(origin);
    await openLogin();
    await google.waitFor();
    await input.fill('invalid');
    const failure=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/auth/invite');
    await inviteLogin.click();
    const invalid=await failure;
    assert.equal(invalid.ok(),false);
    await page.getByText((await invalid.json()).error,{exact:true}).waitFor();
    assert.equal(await page.locator('#account[open]').count(),1);
    assert.equal(await page.locator('#sessionLink span').textContent(),'登录');
    await input.fill(invite);
    await inviteLogin.click();
    await page.waitForFunction(()=>!document.querySelector('#account').open &&
      document.querySelector('#sessionLink span').textContent!=='登录');
    const nickname=await page.locator('#sessionLink span').textContent();
    const session=(await context.cookies(origin)).find(cookie=>cookie.name==='__Host-arena');
    assert.ok(session?.secure && session.httpOnly);
    assert.deepEqual(starts,[]);
    await page.reload();
    await page.getByRole('button',{name:nickname,exact:true}).waitFor();
    await logout();

    for (const path of ['/workbench','/']) {
      await page.goto(origin+path);
      await page.locator(path==='/workbench'?'#copyAiPrompt':'#queue').click();
      assert.equal(await input.inputValue(),'');
      await google.click();
      await page.getByRole('button',{name:'OIDC 玩家',exact:true}).waitFor();
      assert.equal(new URL(page.url()).pathname,path);
      await logout();
    }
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
