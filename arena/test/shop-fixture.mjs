import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {digest} from '../src/validation.mjs';
import {migrate} from '../src/migrate.mjs';

const products='/api/operator/products';
async function buyer(postgres){
  const user=randomUUID(),secret=randomBytes(32).toString('base64url');
  await postgres.query('INSERT INTO profiles(id,subject,nickname,name_chosen,onboarding_pending) VALUES($1,$2,$3,true,false)',
    [user,'shop:'+user,'购'+user.slice(0,5)]);
  await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(secret),user]);
  await postgres.query('INSERT INTO polar_accounts(user_id,coin_units) VALUES($1,100000*120)',[user]);
  return {user,cookie:'arena_session='+secret};
}
export async function testShop({postgres,request,admin,origin}){
  const {user,cookie}=await buyer(postgres);
  async function call(path,who,body,status=200,method=body?'POST':'GET'){
    const res=await request(path,{cookie:who,method,body});
    const data=await res.json();assert.equal(res.status,status,JSON.stringify(data));return data;
  }
  const all=async()=> (await call(products,admin)).products;
  const edit=(id,patch,status)=>call(products+'/'+id,admin,patch,status);
  const inventory=()=>call('/api/account/inventory',cookie);
  const initial=await all();
  assert.equal(initial.length,13);assert.equal(new Set(initial.map(i=>i.id)).size,13);
  assert.ok(initial.every(p=>p.listed&&p.price===({skin:6300,page:8888,'rename-card':2888,'download-credit':648})[p.kind]));
  const ids=['aurora','page','rename-card','download-credit'];
  const start=[6300,8888,2888,648],quotes=[5000,...start.slice(1)];
  const paths=['/api/polar/shop','/api/polar/shop','/api/shop/rename-cards','/api/shop/downloads'];
  const options=[{kind:'skin',skinId:'aurora'},{kind:'page',pageId:4},{},{}];
  function buy(i,expectedPrice,requestId=randomUUID(),status=200){
    return call(paths[i],cookie,{...options[i],requestId,expectedPrice},status);
  }
  const restore=async()=>{
    for(const {id,price} of initial)if(ids.includes(id))await edit(id,{listed:true,price});
  };
  try{
    await call(products,cookie,undefined,401);
    await call(products+'/aurora',cookie,{price:1234},401);
    await call(products,admin,{id:'new',price:1},404);
    await call(products+'/aurora',admin,undefined,404,'DELETE');
    await edit('new',{price:1,listed:true},404);
    for(const patch of [{},{id:'other'},{price:0},{price:-1},{price:2.5},{price:'300'},{listed:null},{listed:0},{name:'x',listed:false},{kind:'new'}])
      await edit('aurora',patch,422);
    assert.deepEqual(await all(),initial);
    await edit('aurora',{price:5000});
    assert.equal((await all()).filter(p=>p.kind==='skin'&&p.price===6300).length,9);
    const changed=await buy(0,6300,randomUUID(),409);
    assert.equal(changed.price,5000);assert.equal(changed.code,'shop_price_changed');
    assert.equal((await buy(0,undefined,randomUUID(),409)).price,5000);
    assert.equal((await inventory()).coins,100000);
    assert.deepEqual((await inventory()).ownedSkins,[]);
    const orders=ids.map(()=>randomUUID());
    for(const [i,id] of ids.entries()){
      const receipts=await Promise.all([buy(i,quotes[i],orders[i]),buy(i,quotes[i],orders[i])]);
      assert.ok(receipts.every(r=>r.paidPrice===quotes[i]));
      await edit(id,{listed:false});
      assert.equal((await buy(i,quotes[i],randomUUID(),409)).code,'shop_unlisted');
      assert.equal((await buy(i,quotes[i],orders[i])).paidPrice,quotes[i]);
    }
    const owned=await inventory();
    assert.equal(owned.coins,100000-quotes.reduce((a,b)=>a+b));
    assert.deepEqual(owned.ownedSkins,['aurora']);
    assert.deepEqual(owned.pageIds,[1,2,3,4]);
    assert.equal(owned.renameCards,1);assert.equal(owned.downloadCredits,1);
    assert.ok(ids.every(id=>!(id in owned.prices)));
    assert.equal(owned.renamePrice,null);assert.equal(owned.downloadPrice,null);
    assert.equal((await call('/api/videos/quota',cookie)).purchasedRemaining,1);
    const rules=await call('/api/polar/rules',cookie);
    assert.equal(rules.pagePrice,null);assert.equal(rules.skins.find(s=>s.id==='aurora').listed,false);
    await call('/api/collection/tanks',cookie,{name:'肤'+user.slice(0,5),skin:'aurora'});
    await call('/api/polar/pages/4',cookie,{version:1,name:'保留页'},200,'PATCH');
    await call('/api/account/nickname',cookie,{nickname:'易'+user.slice(0,5),renameRequestId:randomUUID()},200,'PATCH');
    assert.equal((await inventory()).renameCards,0);
    await edit('download-credit',{price:999});
    await migrate(postgres);
    assert.ok((await all()).filter(i=>ids.includes(i.id)).every(i=>!i.listed));
    await edit('download-credit',{listed:true});
    assert.equal((await buy(3,648,randomUUID(),409)).price,999);
    assert.equal((await buy(3,999)).coins,owned.coins-999);
    assert.equal((await buy(3,648,orders[3])).paidPrice,648);
    await edit('rename-card',{listed:true});
    const [purchase]=await Promise.all([
      request(paths[2],{cookie,method:'POST',body:{requestId:randomUUID(),expectedPrice:2888}}),
      edit('rename-card',{price:7000})
    ]);
    assert.ok([200,409].includes(purchase.status));
    const after=await inventory(),purchased=purchase.status===200;
    assert.equal(after.coins,owned.coins-999-(purchased?2888:0));
    assert.equal(after.renameCards,purchased?1:0);
    assert.equal(after.renamePrice,7000);
    await edit('rename-card',{price:100000});
    const insufficient=await buy(2,100000,randomUUID(),409);
    assert.equal(insufficient.code,'shop_insufficient_coins');assert.match(insufficient.error,/100,000/);
    if(process.env.ARENA_BROWSER_TEST==='1'){
      await restore();
      const shopper=await buyer(postgres);
      await shopBrowser(origin,admin,shopper,call,edit);
    }
  }finally{await restore();}
}

async function shopBrowser(origin,admin,{cookie:player,user},call,edit){
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    const page=async(cookie,path)=>{
      const [name,value]=cookie.split('='),tab=await browser.newPage({viewport:{width:1366,height:850}});
      await tab.context().addCookies([{name,value,url:origin}]);await tab.goto(origin+path);
      return tab;
    };
    const operator=await page(admin,'/management'),shop=await page(player,'/shop');
    await operator.getByRole('button',{name:'商城商品'}).click();
    await operator.locator('#listedCount').getByText('已上架 13 / 13').waitFor();
    assert.equal(await operator.locator('#productRows tr').count(),13);
    assert.equal(await operator.locator('#products').getByRole('button',{name:/新增|删除/}).count(),0);
    const row=name=>operator.locator('#productRows tr').filter({hasText:name});
    async function save(product){
      await product.getByRole('button',{name:'保存'}).click();
      await product.getByText('已保存',{exact:true}).waitFor();
    }
    const card=id=>shop.locator('[data-product="'+id+'"]');
    const confirm=shop.getByRole('dialog').getByRole('button',{name:'确认购买'});
    await card('aurora').getByRole('button',{name:/6,300/}).click();await confirm.waitFor();
    const skin=row('极光织幕');
    await skin.getByRole('spinbutton').fill('5000');await save(skin);
    await operator.screenshot({path:join(tmpdir(),'shop-desktop.png')});
    await confirm.click();
    await shop.getByText('商品价格已调整为 5,000 金币，请重新确认。').waitFor();
    await card('aurora').getByRole('button',{name:/5,000/}).click();await confirm.click();
    await shop.getByText('购买成功，余额 95,000 金币。').waitFor();
    await card('download-credit').getByRole('button',{name:/648/}).click();await confirm.waitFor();
    const credit=row('回放下载次数');
    await credit.getByRole('combobox').selectOption('false');await save(credit);
    await confirm.click();await shop.getByText('商品已下架。',{exact:true}).waitFor();
    assert.equal(await card('download-credit').count(),0);
    await shop.goto(origin+'/shop?item=download-credit&returnTo=%2Fhistory');
    await shop.getByText(/回放下载次数 · 商品已下架/).waitFor();
    await shop.getByRole('button',{name:'返回回放'}).waitFor();
    await operator.setViewportSize({width:390,height:844});
    await operator.evaluate(()=>window.scrollTo(0,0));
    assert.equal(await operator.evaluate(()=>document.documentElement.scrollWidth),390);
    await operator.screenshot({path:join(tmpdir(),'shop-mobile.png')});

    // Keep the shop open while other sessions spend, grant and remove items.
    await edit('rename-card',{price:100000});
    await shop.clock.install();await shop.goto(origin+'/shop');
    const buyCard=card('rename-card').getByRole('button',{name:/100,000/});
    await buyCard.waitFor();assert.equal(await buyCard.isDisabled(),true);
    const buyPage=pageId=>call('/api/polar/shop',player,{kind:'page',pageId,requestId:randomUUID(),expectedPrice:8888});
    const manage=body=>call('/api/operator/players/'+user,admin,{...body,requestId:randomUUID()});
    await buyPage(4);await manage({type:'coins',amount:20000});await manage({type:'skin',id:'aurora'});
    await shop.clock.fastForward(11000);
    await card('page').getByText('已拥有 4 / 10 页').waitFor();
    await card('aurora').getByRole('button',{name:/5,000/}).waitFor();
    assert.equal(await buyCard.isEnabled(),true);
    await buyPage(5);await buyCard.click();
    await shop.getByText('本次购买需要 100,000 金币，余额不足。').waitFor();
    assert.equal(await confirm.isVisible(),false);assert.equal(await buyCard.isDisabled(),true);
    await card('page').getByText('已拥有 5 / 10 页').waitFor();
    await edit('rename-card',{price:3456});
    await call('/api/shop/rename-cards',player,{requestId:randomUUID(),expectedPrice:3456});
    await shop.clock.fastForward(11000);
    await card('rename-card').getByText('持有改名卡 1 张').waitFor();
    await call('/api/account/nickname',player,{nickname:'新'+user.slice(0,5),renameRequestId:randomUUID()},200,'PATCH');
    const tankName='测'+user.slice(0,5);
    await call('/api/collection/tanks',player,{name:tankName});
    await shop.goto(origin+'/tanks');
    await shop.locator('#tankLibrary .collection-items').getByText(tankName,{exact:true}).click();
    const trigger=shop.getByRole('button',{name:'修改坦克名称'}),dialog=shop.locator('#tankRenameDialog');
    await trigger.waitFor();await edit('rename-card',{price:4567});await trigger.click();
    await dialog.getByRole('link',{name:/4,567/}).waitFor();
    await dialog.getByRole('button',{name:'取消'}).click();
    await edit('rename-card',{listed:false});await trigger.click();
    await dialog.getByText(/商品已下架/).waitFor();
    assert.equal(await dialog.getByRole('link').count(),0);
    await dialog.getByRole('button',{name:'取消'}).click();
    await shop.goto(origin+'/account');await shop.locator('#nicknameCards').getByText(/商品已下架/).waitFor();
    await edit('rename-card',{listed:true,price:2345});
    const form=shop.locator('#editNickname');
    await form.locator('input').fill('名'+user.slice(0,5));
    await form.getByRole('link',{name:/2,345/}).waitFor();
    await edit('rename-card',{listed:false});await form.getByRole('button').click();
    await shop.locator('#sessionFeedback').getByText('改名卡不足，商品已下架。').waitFor();
    assert.equal(await form.getByRole('link').count(),0);
    await shop.setViewportSize({width:390,height:844});await shop.goto(origin+'/shop?item=rename-card&returnTo=%2Faccount');
    await shop.getByText('改名卡 · 商品已下架。').waitFor();
    await shop.getByRole('button',{name:'返回改名'}).waitFor();
    assert.equal(await shop.locator('[data-product]').count(),0);
  }finally{await browser.close();}
}
