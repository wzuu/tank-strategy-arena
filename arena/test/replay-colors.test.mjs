import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {paintBattle} from '../public/replay-render.mjs';

test('shared web and video painter maps hulls, shells and lasers by absolute slot',()=>{
  const canvas=createCanvas(180,100),ctx=canvas.getContext('2d');
  const colors=[{tank:'#226688',bullet:'#ff2277'},null,{tank:'#778833',bullet:'#3388ff'}];
  const frame={tanks:[0,1,2].map(slot=>[slot,30+60*slot,30,0,true,0,null]),
    bullets:[[30,64,4,'normal',0],[90,64,4,'missile',1],[150,64,4,'normal',2]],lasers:[[[10,84],[50,84]],[[125,84],[165,84]]],
    laserOwners:[2,0],powerups:[]};
  // The painter insets the arena by 2% of the shorter side so rounded corners never clip.
  const INSET=Math.round(Math.min(canvas.width,canvas.height)*0.02);
  const round={width:canvas.width-INSET*2,height:canvas.height-INSET*2,walls:[]};
  const pixel=(x,y)=>'#'+Buffer.from(ctx.getImageData(x+INSET,y+INSET,1,1).data.slice(0,3)).toString('hex');
  paintBattle(ctx,canvas.width,canvas.height,round,frame,null,null,colors);
  assert.deepEqual([0,1,2].map(i=>pixel(30+i*60,30)),['#226688','#6b539b','#778833']);
  assert.deepEqual([0,1,2].map(i=>pixel(30+i*60,64)),['#ff2277','#c62828','#3388ff']);
  assert.deepEqual([pixel(30,85),pixel(150,85)],['#3388ff','#ff2277']);
  const core=pixel(30,84),halo=pixel(30,88);
  assert.notEqual(core,pixel(30,85));
  paintBattle(ctx,canvas.width,canvas.height,round,{...frame,lasers:[]},null,null,colors);
  assert.notEqual(halo,pixel(30,88));
  const legacy={...frame,tanks:frame.tanks.slice(0,2),bullets:[[30,64,4,'normal']],laserOwners:undefined};
  paintBattle(ctx,canvas.width,canvas.height,round,legacy,null);
  assert.deepEqual([pixel(30,30),pixel(90,30),pixel(30,64),pixel(30,85)],['#b85d3b','#6b539b','#171717','#78e4f3']);
});
