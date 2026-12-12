import assert from 'node:assert/strict';
import {test} from 'node:test';
import {simulate,serialRunner} from '../src/simulation.mjs';
import {queueWake} from '../src/queue-wake.mjs';
import {drawFrontlineBot} from '../src/frontline-bots.mjs';
import {frontlineSettings,frontlineVersions} from '../src/frontline-versions.mjs';

test('queue wake coalesces arrivals before sleep and cancels sleep on shutdown',async()=>{
  const controller=new AbortController(),wake=queueWake(controller.signal);
  wake.notify('matches');wake.notify('matches');
  await wake.wait('matches');
  let ran=false;
  const wait=wake.wait('matches').then(()=>ran=true);
  await Promise.resolve();
  assert.equal(ran,false);
  wake.notify('matches');await wait;
  const idle=wake.wait('polar_matches');
  controller.abort();await idle;
});

test('frontline worker interleaves maps, isolates reviews, restores a saved slice after replacement',async t=>{
  const runner=serialRunner({maxJobs:3});
  t.after(()=>runner.close());
  const version=frontlineVersions['frontline-v2'],url=version.runner;
  const jobs=[0,2].map((i,slot)=>({
    teams:[drawFrontlineBot(i),drawFrontlineBot(i+1)].map((team,n)=>({...team,userId:n===slot?'human':null})),
    seed:41200+i,mapSnapshot:version.maps[i],rulesSnapshot:frontlineSettings('frontline-v2')
  }));
  for(const job of jobs){
    const original=await simulate(url,job);
    assert.deepEqual(await runner.run(url,job),original);
    job.checkpoint=original.checkpoint;
  }
  for(const job of jobs){
    const part=await runner.run(url,job);
    assert.deepEqual(part,await simulate(url,job));
    assert.deepEqual(await runner.run(url,job),part);
  }
});

test('a failed, busy or timed out worker cannot leak a reply into the next job',async t=>{
  const slow=new URL("data:text/javascript,import{parentPort as p}from'node:worker_threads';p.on('message',()=>{});");
  const fast=new URL("data:text/javascript,import{parentPort as p}from'node:worker_threads';p.on('message',n=>{if(!n)throw Error('bad job');p.postMessage(n)});");
  const runner=serialRunner({timeout:1500});
  t.after(()=>runner.close());
  const waiting=runner.run(slow,1);
  await assert.rejects(runner.run(fast,2),/busy/);
  await assert.rejects(waiting,/timed out/);
  await assert.rejects(runner.run(fast,0),/bad job/);
  assert.equal(await runner.run(fast,7),7);
});
