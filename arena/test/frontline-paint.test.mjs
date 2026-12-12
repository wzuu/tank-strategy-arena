import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {paintFrontline} from '../public/frontline-replay.mjs';

test('cached frontline layers keep turret movement, team changes and selection independent',t=>{
  const previous=globalThis.document;
  let layers=0;
  globalThis.document={createElement(tag){
    assert.equal(tag,'canvas');layers++;
    return createCanvas(1,1);
  }};
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document;});
  const canvas=createCanvas(1000,640),ctx=canvas.getContext('2d');
  const pixel=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data).slice(0,3);
  const map={width:100,height:64,target:{x:70,y:32,r:7},spawns:{},walls:[]};
  const replay={map,teams:[{id:'A',slots:[{slot:1,skinId:'dawn'}]}]};
  const tank={slot:1,id:'A/1',teamId:'A',x:30,y:30,hp:3,angle:0,turret:0,weapon:'shotgun'};
  const frame={tanks:[tank],packs:[],objective:{mode:'capture'},projectiles:[]};
  const draw=(attackerId,selected=null)=>paintFrontline(canvas,replay,{attackerId},frame,[],frame,0,selected);
  draw('A');
  const prepared=layers;
  assert.deepEqual(pixel(300,300),[182,62,52]);
  assert.ok(pixel(318,300)[2]<100);
  tank.turret=Math.PI/2;draw('A');
  assert.equal(layers,prepared);
  assert.ok(pixel(318,300)[2]>180 && pixel(300,318)[2]<100);
  draw('B');
  assert.deepEqual(pixel(300,300),[33,99,152]);
  const unmarked=pixel(324,300);
  draw('B',tank.id);assert.notDeepEqual(pixel(324,300),unmarked);
  canvas.width=2000;canvas.height=1280;draw('B');
  assert.deepEqual(pixel(600,600),[33,99,152]);
  assert.ok(pixel(600,636)[2]<100);
});
