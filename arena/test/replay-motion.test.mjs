import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {createReplayMotion} from '../public/replay-motion.mjs';
import {videoScene,fps,width} from '../public/video-scene.mjs';
import {polarField} from '../public/polar-replay.mjs';
import {simulateRound} from '../public/generated/engine.mjs';
import {EXAMPLE} from '../public/generated/strategy-spec.mjs';

const tau=Math.PI*2;
const tank=(id,x,a=0)=>[id,x,80,a,true,0,null,-a,3,null,null,10];
const frame=(tick,tanks=[],bullets=[])=>({tick,tanks,bullets,powerups:[],lasers:[]});
const near=(a,b)=>assert.ok(Math.abs(a-b)<.00001,a+' vs '+b);

test('interpolation pairs IDs, turns on the shortest arc and preserves discrete values and snapshots',()=>{
  const next=tank(0,12,.1);
  next[5]=2;next[6]='laser';next[8]=2;
  const round={frames:[frame(0,[tank(0,0,tau-.1),tank(1,3)]),frame(3,[tank(1,6),next])]};
  const original=structuredClone(round);
  const {sample}=createReplayMotion(round);
  const {tanks:[a,b]}=sample(0,1.5);
  near(a[1],6);near(a[3],tau);near(a[7],-tau);near(b[1],4.5);
  assert.equal(a[5],0);assert.equal(a[6],null);assert.equal(a[8],3);
  assert.equal(sample(1,3),round.frames[1]);
  assert.deepEqual(round,original);
  const still=frame(0,[tank(0,3)]);
  assert.equal(createReplayMotion({frames:[still,frame(3,still.tanks)]}).sample(0,1),still);
});

test('a six-car hit, death, respawn and hit flash change at their recorded ticks even in a slow segment',()=>{
  const dead=tank(0,10);dead[4]=false;dead[8]=0;dead[10]=5;dead[11]=9;
  const {round}=polarField({map:{},participants:[],frames:[
    frame(0,[tank(0,10),tank(1,90)]),frame(3,[dead,tank(1,94)]),frame(6,[tank(0,780),tank(1,98)])],
    effects:[{type:'hit',slot:1,tick:1,hp:2},{type:'hit',slot:0,tick:1,hp:1},{type:'kill',victim:0,tick:2}]});
  const {sample,recentHits}=createReplayMotion(round);
  assert.equal(sample(0,.9).tanks[1][8],3);
  assert.equal(sample(0,1).tanks[1][8],2);
  assert.equal(sample(0,1.99).tanks[0][4],true);
  assert.equal(sample(0,1.99).tanks[0][8],1);
  assert.equal(sample(0,2).tanks[0][4],false);
  assert.equal(sample(1,4.99).tanks[0][1],10);
  assert.equal(sample(1,5).tanks[0][1],780);
  assert.deepEqual([.99,1,18.9,19].map(t=>recentHits(t).length),[0,2,2,0]);
});

test('crossing shots use independent substeps, with no invented diagonal or premature appearance on seek',()=>{
  const shot=(x,y,id)=>[x,y,2,'normal',0,id];
  const frames=[frame(0,[],[shot(0,0,1),shot(4,0,2)]),
    frame(3,[],[shot(1.5,1.5,1),shot(1,0,2)]),frame(6)];
  const shotChanges=[[2,1,1.5,0,.5],[2,3,0,1,2,'normal',0],[3,3,2,1],[4,1,1.5,2.5],[4,2,0,0]];
  const {sample}=createReplayMotion({frames,shotChanges});
  const xy=t=>sample(0,t).bullets.map(s=>s.slice(0,2));
  assert.deepEqual(xy(1.5),[[1.5,0],[2.5,0]]);
  assert.deepEqual(xy(2),[[1.5,.5],[2,0],[1,1]]);
  assert.deepEqual(sample(0,2).trails[0],[1.5,0]);
  assert.deepEqual(sample(1,4).bullets,[]);
  assert.deepEqual(xy(1),[[1,0],[3,0]]);
  const legacy=createReplayMotion({frames:frames.map(f=>({...f,bullets:f.bullets.map(b=>b.slice(0,5))}))});
  assert.deepEqual(legacy.sample(0,2).bullets,[[0,0,2,'normal',0],[4,0,2,'normal',0]]);
});

test('generated ranked observer follows the actual contacts, including shots that vanish before a sample',()=>{
  const teams=[0,1,2].map(slot=>({slot,strategy:EXAMPLE}));
  const round=simulateRound(teams,112,[0,1,2]);
  const traced=simulateRound(teams,112,[0,1,2],{fullTrace:true});
  assert.deepEqual(round.shotChanges,traced.shotChanges);
  const contacts=round.shotChanges.filter(c=>c.length===5);
  assert.ok(contacts.length>0);
  const {sample}=createReplayMotion(round);
  for(const f of traced.frames){
    const i=Math.floor(f.tick/3);
    const shots=sample(i,f.tick).bullets;
    assert.equal(f.bullets.length,shots.length);
    for(const b of f.bullets){
      const shot=shots.find(s=>s[5]===b[5]);
      assert.ok(shot);
      // A substep's wall correction may slow the segment just before contact.
      assert.ok(Math.hypot(b[0]-shot[0],b[1]-shot[1])<2);
    }
  }
  let checked=0;
  for(const [t,id,x,y,f] of contacts){
    const tick=t-1+f;
    const bullet=sample(Math.floor(tick/3),tick).bullets.find(s=>s[5]===id);
    if(!bullet)continue;
    assert.ok(Math.hypot(bullet[0]-x,bullet[1]-y)<.001);
    checked++;
  }
  assert.ok(checked>0);
});

test('the shared browser / server MP4 scene draws the same interpolated pose during slow motion',()=>{
  const round={width:836,height:532,walls:[],winner:0,
    frames:[frame(0,[tank(0,100)]),frame(3,[tank(0,106)]),frame(18,[tank(0,136)])],
    events:[{type:'kill',tick:18,killer:0,victim:1,x:180,y:70}]};
  const scene=videoScene({rounds:[round],players:['A','B']},1,0,false);
  const ctx=createCanvas(width,scene.height).getContext('2d');
  const positions=[],translate=ctx.translate.bind(ctx);
  ctx.translate=(x,y)=>{if(y===80)positions.push(x);translate(x,y);};
  scene.draw(ctx,1);
  const t=scene.plan.tickAt(1000/fps);
  assert.ok(t>0 && t<3);
  near(positions[0],createReplayMotion(round).sample(0,t).tanks[0][1]);
});
