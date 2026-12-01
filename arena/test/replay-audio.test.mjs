import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mixReplayPcm,replayCues,audioRate,createReplayAudio} from '../public/replay-audio.mjs';
import {createReplayTimeline} from '../public/replay-effects.mjs';
import {encodeVideo} from '../src/video-encoder.mjs';
import {simulateRound} from '../public/generated/engine.mjs';
import {RULE_VERSION} from '../src/strategy-spec.mjs';
import {createReplayEventCapture} from '../src/replay-event-capture.js';

const frame=(tick,extras={})=>({tick,tanks:[[0,10,10,0,true,0],[1,70,70,0,true,0],[2,40,40,0,true,0]],
  bullets:[],lasers:[],powerups:[],...extras});

test('archived frames recover third-slot pickup, death, shot and bounce while ignoring expiry',()=>{
  const f=frame(3,{bullets:[[15,10,2,'normal']],powerups:[[40,40,'laser'],[99,99,'shotgun']]});
  const g=frame(6,{bullets:[[21,10,2,'normal']]});
  g.tanks[2][6]='laser';
  const h=frame(9,{bullets:[[17,10,2,'normal']],lasers:[[[10,20],[20,30]]]});
  h.tanks[2][4]=false;
  const round={frames:[frame(0),f,g,h]};
  assert.deepEqual(replayCues(round).map(e=>[e.tick,e.type,e.weapon]),[
    [3,'fire','normal'],[6,'pickup','laser'],[9,'explosion',undefined],[9,'impact',undefined],[9,'fire','laser'],[9,'bounce',undefined]]);
  assert.deepEqual(replayCues({...round,sounds:[]}),[]);
  assert.deepEqual(replayCues({}),[]);
});

test('fresh event evidence distinguishes shield contacts, self elimination and third-slot kills',()=>{
  const observer=createReplayEventCapture(()=>{},10);
  const victim={id:0,alive:true,shieldTimer:1,x:1,y:2};
  observer.kill(victim,2,'laser',true,2);
  observer.kill({...victim,alive:false},2,'laser',false,3);
  observer.kill({...victim,shieldTimer:0},0,'shotgun',false,4);
  observer.kill({...victim,shieldTimer:0},2,'normal',false,5);
  observer.sound(5,'impact');
  assert.deepEqual(observer.sounds.map(e=>[e.tick,e.type]),[[2,'impact'],[4,'impact'],[4,'explosion'],[5,'impact'],[5,'explosion']]);
  assert.equal(observer.events().length,1);
  assert.equal(observer.events()[0].killer,2);
});

test('live pickups and discharge are captured for all four special weapons',()=>{
  const idle={version:RULE_VERSION,rules:[],fallback:{move:'hold',shoot:'never'}};
  const collector={version:RULE_VERSION,rules:[{when:[{field:'weapon',op:'eq',value:'normal'}],do:{move:'collect',shoot:'never'}}],
    fallback:{move:'pursue',shoot:'safe'}};
  for (const [seed,weapon] of [[4,'shotgun'],[1,'missile'],[3,'laser'],[2,'gatling']]) {
    const round=simulateRound([collector,idle].map((strategy,slot)=>({slot,strategy})),seed,false);
    const pickup=round.sounds.find(s=>s.type==='pickup' && s.weapon===weapon);
    const shots=round.sounds.filter(s=>s.type==='fire' && s.weapon===weapon);
    assert.ok(pickup && shots.length>0 && shots[0].tick>=pickup.tick);
    if (weapon==='gatling') assert.ok(shots.length>1);
    assert.deepEqual(round.sounds.map(s=>s.tick),round.sounds.map(s=>s.tick).sort((a,b)=>a-b));
    assert.equal(new Set(round.sounds.map(s=>[s.type,s.tick,s.weapon].join('/'))).size,round.sounds.length);
  }
});

test('offline mix uses slow-motion time once, preserves headroom, caps voices and distinguishes weapons',()=>{
  const base={frames:[frame(0),frame(120)],events:[{type:'kill',tick:120}],sounds:[{type:'explosion',tick:120}]};
  const plan=createReplayTimeline(base),len=plan.durationMs+1000;
  const pcm=mixReplayPcm(base,plan,len);
  const at=Math.round(audioRate*plan.timeAt(120)/1000);
  assert.ok(at>2*audioRate);
  assert.ok(pcm.subarray(0,at).every(value=>value===0));
  assert.ok(pcm.subarray(at,at+400).some(value=>Math.abs(value)>12));
  assert.ok(pcm.subarray(at+audioRate*.28).every(value=>value===0));
  const weapons=['normal','shotgun','laser','gatling','missile'];
  const sounds=weapons.map(weapon=>({type:'fire',tick:60,weapon}));
  const voices=sounds.map(cue=>Buffer.from(mixReplayPcm({...base,sounds:[cue]},plan,len).buffer).toString('base64'));
  assert.equal(new Set(voices).size,5);
  const five=mixReplayPcm({...base,sounds},plan,len);
  assert.deepEqual(mixReplayPcm({...base,sounds:[...sounds,{type:'bounce',tick:60},...sounds]},plan,len),five);
  assert.ok(five.every(value=>Math.abs(value)<12000));
});

test('a denied audio device still permits replay transport and preference updates',()=>{
  const element=()=>({events:{},setAttribute(){},addEventListener(name,fn){this.events[name]=fn;}});
  const muteButton=element(),volumeInput=element(),volumeLabel=element(),document=element();
  const environment={document,addEventListener(){},AudioContext:class {constructor(){throw Error('audio device unavailable');}}};
  const audio=createReplayAudio({muteButton,volumeInput,volumeLabel,environment});
  audio.setRound({sounds:[{type:'pickup',tick:6}]});
  document.events.click({isTrusted:true});audio.advance(6);audio.seek(2);audio.advance(8);audio.silence();
  muteButton.events.click({isTrusted:true});
  assert.equal(muteButton.textContent,'已静音');
});

test('real AAC-LC decodes with signal only from selected round, synchronized with terminal slow motion',async()=>{
  const shot={width:100,height:80,durationTicks:120,winner:0,walls:[],frames:[frame(0),frame(120)],
    events:[{type:'kill',tick:120,killer:0,victim:1,x:20,y:20}],sounds:[{type:'explosion',tick:120}]};
  const clip=gzipSync(JSON.stringify({version:1,players:['A','B'],rounds:[{...shot,sounds:[{tick:12,type:'pickup'}]},shot]}));
  const bytes=await encodeVideo(clip,2,AbortSignal.timeout(30000));
  assert.ok(bytes.includes(Buffer.from('mp4a')) && bytes.includes(Buffer.from('avc1')));
  const ffmpeg=process.env.FFMPEG_PATH || createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
  const decoded=spawnSync(ffmpeg,['-v','error','-i','pipe:0','-map','0:a:0','-f','s16le','-ar',String(audioRate),'-ac','1','pipe:1'],
    {input:bytes,maxBuffer:1024*1024,windowsHide:true,timeout:15000});
  assert.equal(decoded.status,0);
  const pcm=new Int16Array(decoded.stdout.buffer,decoded.stdout.byteOffset,decoded.stdout.length/2);
  const start=Math.round(createReplayTimeline(shot).timeAt(120)/1000*audioRate);
  assert.ok(pcm.subarray(0,start-2400).every(s=>Math.abs(s)<20));
  assert.ok(pcm.subarray(start,start+4800).some(s=>Math.abs(s)>40));
  assert.ok(pcm.subarray(start+audioRate*.45).every(s=>Math.abs(s)<20));
});
