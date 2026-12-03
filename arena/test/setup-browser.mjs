import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {EXAMPLE} from '../src/strategy-spec.mjs';
import {digest} from '../src/validation.mjs';
import {giveStarterFiles} from '../src/collection.mjs';
import {captureClipboard} from './ai-prompt-browser.mjs';

export async function testSetupBrowser(browser,origin,postgres){
  for(const width of [390,1440]){
    const id=randomUUID(),session=randomBytes(32).toString('base64url');
    await postgres.query("INSERT INTO profiles(id,subject,nickname,onboarding_pending) VALUES($1,$2,$3,true)",[id,'wizard:'+id,'新玩家'+width]);
    await giveStarterFiles(postgres,id);
    await postgres.query("INSERT INTO sessions VALUES($1,$2,now()+interval '1 hour')",[digest(session),id]);
    const context=await browser.newContext({viewport:{width,height:850}});
    try{
      await context.addCookies([{url:origin,name:'arena_session',value:session}]);
      await context.addInitScript(captureClipboard,width===390);
      const page=await context.newPage();
      await page.goto(origin);
      if(width===390){
        const promptButton=page.locator('#mobileArenaPrompt');
        await promptButton.click();
        await page.locator('#mobilePromptFeedback').getByText(/已复制，可以发给 AI/).waitFor();
        assert.ok(await page.locator('#promptTask').isHidden());
        const prompt=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
        assert.ok(prompt.includes(origin+'/strategy-prompt') && prompt.includes(origin+'/training-api'));
        assert.doesNotMatch(prompt,/tsa_(?:personal|connection)_/);
        assert.equal(await page.evaluate(()=>window.arenaTestClipboard.length),1);
        await page.evaluate(()=>{
          navigator.clipboard.write=async()=>{throw new DOMException('Denied','NotAllowedError');};
          navigator.clipboard.writeText=navigator.clipboard.write;
        });
        await promptButton.click();
        const manualPrompt=page.locator('#mobilePromptManualCopy');
        await manualPrompt.waitFor();
        assert.ok(await page.locator('#promptTask').isHidden());
        const code=(await manualPrompt.inputValue()).match(/tsa_pair_[A-Za-z0-9_-]{43}/)?.[0];
        assert.ok(code);
        const claimSecret=randomBytes(32).toString('base64url');
        const request=await page.request.post(origin+'/api/v1/ai-connections',{data:{
          code,claimSecret,name:'手机策略助手',scopes:['strategies','tanks']
        }});
        assert.equal(request.status(),202);
        const {id:connection}=await request.json();
        const headers={origin};
        const grant=origin+'/api/ai-connections/'+connection;
        assert.ok((await page.request.post(grant,{headers,data:{}})).ok());
        const claimed=await page.request.post(origin+'/api/v1/ai-connections/'+connection+'/claim',{data:{claimSecret}});
        assert.equal((await claimed.json()).status,'active');
        const tankSetup=page.locator('#mobileArenaTankSetup');
        await tankSetup.waitFor();
        assert.ok(await promptButton.isHidden());
        assert.equal(await manualPrompt.inputValue(),'');
        assert.ok((await page.request.delete(grant,{headers})).ok());
        await promptButton.waitFor();
        const issued=await page.request.post(origin+'/api/personal-keys',{headers,data:{name:'既有个人密钥'}});
        assert.equal(issued.status(),201);
        await page.reload();
        await tankSetup.waitFor();
        assert.ok(await promptButton.isHidden());
        await page.goto(origin+'/setup');
      }else{
        const root=page.locator('#crown .setup-prompt');
        await root.getByRole('button',{name:'跳过'}).click();
        await root.waitFor({state:'hidden'});await page.reload();await page.locator('body.signed-in').waitFor();
        assert.equal(await root.isVisible(),false);
        await page.locator('#crown .setup-link').click();
      }
      const next=()=>page.locator('#setupNext').click();
      assert.equal(await page.locator('#setupSteps button').count(),0);
      await page.locator('#setupCreate').click();await page.locator('#setupName').fill('晨星'+width);await page.locator('#setupCreateForm .primary').click();
      await next();await page.locator('#setupSkins [data-skin=frost]').click();await next();
      await page.locator('[data-step=ai]').click();await page.locator('#setupIntent').fill('需要一份守点反击的策略');
      await page.locator('#setupCopy').click();
      await page.locator('#promptTask [data-task=create]').click();
      assert.equal(await page.locator('#promptNeeds').inputValue(),'需要一份守点反击的策略');
      await page.locator('#promptSubmit').click();await page.locator('#promptFeedback').getByText('已复制，可以发给 AI').waitFor();
      await page.locator('#promptCancel').click();
      const prompt=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
      assert.ok(prompt.includes('/strategy-prompt')&&prompt.includes('守点反击')&&!prompt.includes('tsa_ai_'));
      await page.locator('#setupReturn').click();
      await page.locator('#setupStatus').getByText(/还没收到新策略/).waitFor();
      const fileId=await page.locator('#setupFile option').filter({hasText:'守距反击'}).getAttribute('value');
      await page.locator('#setupFile').selectOption(fileId);await next();
      await page.locator('#setupApply').click();await page.locator('#setupSaved').getByText(/晨星.*霜境前哨.*守距反击/).waitFor();
      const batchPromise=page.waitForResponse(r=>r.url().endsWith('/api/practice/batches'));
      await page.locator('#setupPlay').click();
      const response=await batchPromise;
      assert.match(response.headers()['content-type'],/ndjson/);
      await page.locator('#battleLedger').waitFor();
      assert.equal(await page.locator('#battleRows li').count(),10);
      const records=(await response.text()).trim().split('\n').map(line=>JSON.parse(line));
      assert.deepEqual(records.slice(0,-1).map(r=>r.index),Array.from({length:10},(_,i)=>i));
      assert.ok(records.slice(0,-1).every(r=>r.round.frames.length && !r.round.decisions));
      const batch=records.at(-1);assert.ok(batch.complete);
      const {rows:[snapshot]}=await postgres.query('SELECT tank_id,file_revision FROM practice_batches WHERE id=$1 AND user_id=$2',[batch.id,id]);
      assert.equal((await postgres.query('SELECT file_id FROM file_revisions WHERE id=$1',[snapshot.file_revision])).rows[0].file_id,fileId);
      await page.goto(origin+'/setup');
      await page.locator('#setupSaved').getByText(/晨星.*霜境前哨/).waitFor();
      if(width===390)continue;
      await page.evaluate(async()=>{
        const api=async(path,method,body)=>{const res=await fetch('/api/collection/'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(!res.ok)throw Error('setup fixture '+res.status);return res.json();};
        const {tanks}=await api('tanks','GET');await api('tanks/'+tanks[0].id,'PATCH',{fileId:null});
        const {files}=await api('files','GET');for(const f of files)await api('files/'+f.id,'DELETE');
        await api('tanks','POST',{name:'备用坦克'});
      });
      await page.reload();await page.locator('#setupFileDetail').getByText(/当前没有策略/).waitFor();
      await page.locator('[data-step=ai]').click();await page.locator('#personalKeyName').fill('策略助手');
      await page.locator('#createPersonalKey').click();
      await page.locator('.tool-entry').filter({hasText:'策略助手'}).getByText('复制密钥').click();
      await page.locator('#aiFeedback').getByText(/已复制我的/).waitFor();
      const token=await page.evaluate(()=>window.arenaTestClipboard.at(-1));
      const post=(path,body,key)=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify(body)});
      await page.locator('#setupReturn').click();await page.locator('#setupStatus').getByText(/还没收到/).waitFor();
      const uploaded=await post('/api/v1/account/collection/files',{modelVersion:'Test v1',name:'月下守望',style:'防守型',source:JSON.stringify(EXAMPLE)},token);assert.equal(uploaded.status,200);
      const file=await uploaded.json();
      await page.locator('#setupRefresh').click();await page.locator('#setupStatus').getByText(/已收到：【防守型】月下守望/).waitFor();
      assert.equal((await postgres.query('SELECT file_id FROM tanks WHERE id=$1',[snapshot.tank_id])).rows[0].file_id,null);
      await page.locator('#setupFile').selectOption(file.id);await next();await page.locator('#setupApply').click();
      await page.locator('#setupSaved').getByText(/晨星.*霜境前哨.*月下守望/).waitFor();
      const {rows}=await postgres.query('SELECT name,file_id,skin FROM tanks WHERE owner_id=$1 ORDER BY created_at',[id]);
      assert.deepEqual(rows.map(t=>t.file_id),[file.id,null]);assert.equal(rows[0].skin,'frost');
    }finally{await context.close();}
  }
}
