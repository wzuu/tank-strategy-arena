import {paintObjective} from './match-view.mjs';
import {paintReplayEffect} from './replay-effects.mjs';

const tankColors=[['#b85d3b','#7a3a22'],['#6b539b','#423163'],['#287a64','#174d40']];
const weaponLabels={shotgun:'散弹',laser:'激光',missile:'导弹',gatling:'加特林'};
// The client and video encoder share the same arena paint and collision geometry.
const MAP_BACKGROUND='#18343b';
const MAP_GRID='#26454a';
const MAP_WALL='#81938c';

// Inset keeps walls clear of the rounded corners so nothing gets clipped. It scales
// with the canvas so the web view and the exported video keep the same framing.
const MAP_INSET_RATIO=0.02;

export function paintBattle(ctx,width,height,round,frame,players,effect=null,colors=null) {
  // The wrapper supplies the rounded, padded frame; the canvas paints the arena inside it.
  ctx.clearRect(0,0,width,height);
  if (!frame) return;
  const inset=Math.round(Math.min(width,height)*MAP_INSET_RATIO);
  ctx.save();
  ctx.translate(inset,inset);
  ctx.scale((width-inset*2)/round.width,(height-inset*2)/round.height);
  ctx.fillStyle=MAP_BACKGROUND;
  ctx.fillRect(0,0,round.width,round.height);
  paintGrid(ctx,round);
  paintObjective(ctx,round,frame);
  for(const [x,y,type] of frame.powerups) {
    ctx.fillStyle='#cfcfcb';
    ctx.strokeStyle='#555';
    ctx.lineWidth=1.8;
    ctx.fillRect(x-10.5,y-10.5,21,21);
    ctx.strokeRect(x-10.5,y-10.5,21,21);
    ctx.fillStyle='#171717';
    ctx.font='700 11px system-ui';
    ctx.textAlign='center';
    ctx.fillText(weaponLabels[type]?.[0] ?? '',x,y+4);
  }
  for(const [id,x,y,angle,alive,shield,weapon,turretAngle=angle] of frame.tanks) {
    if (!alive) continue;
    const [fallback,dark]=tankColors[id];
    const color=colors?.[id]?.tank ?? fallback;
    ctx.save();
    ctx.translate(x,y);
    if(shield>0){
      ctx.strokeStyle='#0ea5e9d9';
      ctx.fillStyle='#0ea5e924';
      ctx.lineWidth=2;
      ctx.setLineDash([4,3]);
      ctx.beginPath();
      ctx.arc(0,0,19,0,Math.PI*2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.rotate(angle);
    ctx.fillStyle='#27272a';
    ctx.fillRect(-12.5,-12,25,4.8);
    ctx.fillRect(-12.5,7.2,25,4.8);
    ctx.strokeStyle='#111';
    ctx.lineWidth=1.6;
    ctx.fillStyle=color;
    const skin=colors?.[id]?.skin;
    if(skin==='frost') {
      ctx.beginPath();ctx.moveTo(13,0);ctx.lineTo(4,-9);ctx.lineTo(-11,-8);ctx.lineTo(-11,8);ctx.lineTo(4,9);ctx.closePath();ctx.fill();ctx.stroke();
    } else ctx.fillRect(-10.5,-8.2,21,16.4);
    if(skin!=='frost')ctx.strokeRect(-10.5,-8.2,21,16.4);
    if(skin){
      const trim=skin==='dawn'?'#f1c575':skin==='frost'?'#c5f6ff':'#f7a66e';
      ctx.fillStyle='#627073';
      for(let x=-11;x<12;x+=4){ctx.fillRect(x,-11,2,3);ctx.fillRect(x,8,2,3);}
      ctx.fillStyle=trim;
      ctx.fillRect(-7,-7,10,1.5);ctx.fillRect(-7,5.5,10,1.5);
      ctx.fillStyle=['#76e5ec','#f5aaf1','#d4ef8d'][id];ctx.fillRect(-9,-5,2.5,10);
    }
    ctx.rotate(turretAngle-angle);
    ctx.fillStyle=weapon?'#f59e0b':dark;
    ctx.fillRect(2,-2.4,15.5,4.8);
    ctx.strokeRect(2,-2.4,15.5,4.8);
    ctx.fillStyle=color;
    ctx.beginPath();
    if(skin==='dawn')ctx.rect(-7,-5,12,10);else ctx.arc(-1,0,6,0,Math.PI*2);
    ctx.fill();
    ctx.stroke();
    if(skin){
      ctx.fillStyle=skin==='forge'?'#ff9d52':skin==='frost'?'#b9fbff':'#8ee8dc';
      ctx.fillRect(-3,-4,5,1.6);
      ctx.fillStyle='#26353a';
      for(let i=0;i<3;i++)ctx.fillRect(-5+i*2,1,1,2.5);
    }
    ctx.restore();
    if (!players) continue;
    ctx.font='700 11px system-ui';
    ctx.textAlign='center';
    // Outline the name so it stays legible over stonework and projectiles.
    ctx.strokeStyle='#11272eee';
    ctx.lineWidth=3;
    ctx.fillStyle='#fff5d9';
    const label=players[id]+(weaponLabels[weapon]?' ['+weaponLabels[weapon]+']':'');
    ctx.strokeText(label,x,Math.max(14,y-21),140);
    ctx.fillText(label,x,Math.max(14,y-21),140);
  }
  const index=round.frames?.indexOf(frame)??-1;
  const previous=index>0?round.frames[index-1].bullets:[];
  for(const [x,y,r,type,owner] of frame.bullets) {
    const paint=colors?.[owner];
    if(paint?.skin){
      let nearest=null,distance=26;
      for(const prior of previous){
        if(prior[3]!==type||prior[4]!==owner)continue;
        const d=Math.hypot(prior[0]-x,prior[1]-y);
        if(d>0&&d<distance){nearest=prior;distance=d;}
      }
      if(nearest){
        ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(y-nearest[1],x-nearest[0]));
        ctx.strokeStyle=paint.trail;ctx.lineWidth=paint.skin==='frost'?2:3;
        ctx.beginPath();ctx.moveTo(-r,0);ctx.lineTo(-r-Math.min(distance,12),0);ctx.stroke();
        if(paint.skin==='forge'){ctx.fillStyle='#ffad53';ctx.fillRect(-r-8,-2,2,1);ctx.fillRect(-r-11,2,1,1);}
        ctx.restore();
      }
      ctx.fillStyle=paint.trail;ctx.beginPath();ctx.arc(x,y,r+2,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle=['#76e5ec','#f5aaf1','#d4ef8d'][owner];ctx.lineWidth=1;ctx.stroke();
    }
    ctx.fillStyle=colors?.[owner]?.bullet ?? (type==='missile'?'#c62828':'#171717');
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fill();
    {
      ctx.strokeStyle=paint?.skin?['#76e5ec','#f5aaf1','#d4ef8d'][owner]:'#ddd8c8';
      ctx.lineWidth=1;
      ctx.stroke();
    }
  }
  for(const [index,[first,...rest]] of frame.lasers.entries()) {
    const custom=colors?.[frame.laserOwners?.[index]]?.bullet;
    ctx.beginPath();
    ctx.moveTo(...first);
    for(const point of rest) ctx.lineTo(...point);
    if (custom) {
      ctx.strokeStyle='#27272a';
      ctx.lineWidth=5;
      ctx.stroke();
    }
    ctx.strokeStyle=custom ?? '#ef4444';
    ctx.lineWidth=3;
    ctx.stroke();
  }
  ctx.strokeStyle=MAP_WALL;
  ctx.lineWidth=9;
  ctx.lineCap='square';
  ctx.lineJoin='miter';
  ctx.beginPath();
  for(const [x1,y1,x2,y2] of round.walls) {
    ctx.moveTo(x1,y1);
    ctx.lineTo(x2,y2);
  }
  ctx.stroke();
  ctx.strokeStyle='#3c5659';ctx.lineWidth=5;ctx.stroke();
  ctx.strokeStyle='#c2a169';ctx.lineWidth=1;ctx.stroke();
  ctx.fillStyle='#907f61';
  for(const [x1,y1,x2,y2] of round.walls){
    const length=Math.hypot(x2-x1,y2-y1);
    for(let along=12;along<length-2;along+=32){
      const x=x1+(x2-x1)*along/length,y=y1+(y2-y1)*along/length;
      ctx.fillRect(x-1.5,y-1.5,3,3);
    }
  }
  paintReplayEffect(ctx,round,frame,effect);
  ctx.restore();
}

// Faint cell grid under the maze, matching the proposal's blueprint canvas.
// Replay rounds expose only width and height; the arena is always an 11x7 maze of square cells.
function paintGrid(ctx,round) {
  const cell=round.width/11;
  if (!Number.isFinite(cell) || cell<=0) return;
  ctx.save();
  ctx.fillStyle='#ffffff05';
  for(let col=0;col<11;col++)for(let row=col%2;row*cell<round.height;row+=2)ctx.fillRect(col*cell,row*cell,cell,Math.min(cell,round.height-row*cell));
  ctx.strokeStyle=MAP_GRID;
  ctx.lineWidth=1;
  ctx.beginPath();
  for(let x=cell;x<round.width-0.5;x+=cell){ctx.moveTo(x,0);ctx.lineTo(x,round.height);}
  for(let y=cell;y<round.height-0.5;y+=cell){ctx.moveTo(0,y);ctx.lineTo(round.width,y);}
  ctx.stroke();
  ctx.restore();
}
