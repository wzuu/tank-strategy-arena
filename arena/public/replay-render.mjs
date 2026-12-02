import {paintObjective} from './match-view.mjs';
import {paintReplayEffect} from './replay-effects.mjs';

const tankColors=[['#b85d3b','#7a3a22'],['#6b539b','#423163'],['#287a64','#174d40']];
const weaponLabels={shotgun:'散弹',laser:'激光',missile:'导弹',gatling:'加特林'};
// Monochrome arena: light grid canvas, near-black walls, matching the desktop layout proposal.
const MAP_BACKGROUND='#e7e7e4';
const MAP_GRID='#dbdbd8';
const MAP_WALL='#181818';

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
    ctx.fillRect(-10.5,-8.2,21,16.4);
    ctx.strokeRect(-10.5,-8.2,21,16.4);
    ctx.rotate(turretAngle-angle);
    ctx.fillStyle=weapon?'#f59e0b':dark;
    ctx.fillRect(2,-2.4,15.5,4.8);
    ctx.strokeRect(2,-2.4,15.5,4.8);
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.arc(-1,0,6,0,Math.PI*2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    if (!players) continue;
    ctx.font='700 11px system-ui';
    ctx.textAlign='center';
    // Light canvas needs a pale halo behind dark text instead of the old white outline.
    ctx.strokeStyle='#f7f7f5ee';
    ctx.lineWidth=3;
    ctx.fillStyle='#171717';
    const label=players[id]+(weaponLabels[weapon]?' ['+weaponLabels[weapon]+']':'');
    ctx.strokeText(label,x,Math.max(14,y-21),140);
    ctx.fillText(label,x,Math.max(14,y-21),140);
  }
  for(const [x,y,r,type,owner] of frame.bullets) {
    ctx.fillStyle=colors?.[owner]?.bullet ?? (type==='missile'?'#c62828':'#171717');
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fill();
    if (colors?.[owner]?.bullet) {
      ctx.strokeStyle='#27272a';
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
  paintReplayEffect(ctx,round,frame,effect);
  ctx.restore();
}

// Faint cell grid under the maze, matching the proposal's blueprint canvas.
// Replay rounds expose only width and height; the arena is always an 11x7 maze of square cells.
function paintGrid(ctx,round) {
  const cell=round.width/11;
  if (!Number.isFinite(cell) || cell<=0) return;
  ctx.save();
  ctx.strokeStyle=MAP_GRID;
  ctx.lineWidth=1;
  ctx.beginPath();
  for(let x=cell;x<round.width-0.5;x+=cell){ctx.moveTo(x,0);ctx.lineTo(x,round.height);}
  for(let y=cell;y<round.height-0.5;y+=cell){ctx.moveTo(0,y);ctx.lineTo(round.width,y);}
  ctx.stroke();
  ctx.restore();
}
