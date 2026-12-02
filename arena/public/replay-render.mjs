import {paintObjective} from './match-view.mjs';
import {paintReplayEffect} from './replay-effects.mjs';

const tankColors=[['#b85d3b','#7a3a22'],['#6b539b','#423163'],['#287a64','#174d40']];
const weaponLabels={shotgun:'散弹',laser:'激光',missile:'导弹',gatling:'加特林'};

export function paintBattle(ctx,width,height,round,frame,players,effect=null,colors=null) {
  ctx.fillStyle='#12212b';
  ctx.fillRect(0,0,width,height);
  if (!frame) return;
  ctx.save();
  ctx.scale(width/round.width,height/round.height);
  paintObjective(ctx,round,frame);
  for(const [x,y,type] of frame.powerups) {
    ctx.fillStyle='#a1a1aa';
    ctx.strokeStyle='#27272a';
    ctx.lineWidth=1.8;
    ctx.fillRect(x-10.5,y-10.5,21,21);
    ctx.strokeRect(x-10.5,y-10.5,21,21);
    ctx.fillStyle='#18181b';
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
    ctx.strokeStyle='#fffffff0';
    ctx.lineWidth=3;
    ctx.fillStyle=color;
    const label=players[id]+(weaponLabels[weapon]?' ['+weaponLabels[weapon]+']':'');
    ctx.strokeText(label,x,Math.max(14,y-21),140);
    ctx.fillText(label,x,Math.max(14,y-21),140);
  }
  for(const [x,y,r,type,owner] of frame.bullets) {
    ctx.fillStyle=colors?.[owner]?.bullet ?? (type==='missile'?'#dc2626':'#eef8e8');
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
  ctx.strokeStyle='#89b4b1';
  ctx.lineWidth=6;
  ctx.lineCap='square';
  ctx.beginPath();
  for(const [x1,y1,x2,y2] of round.walls) {
    ctx.moveTo(x1,y1);
    ctx.lineTo(x2,y2);
  }
  ctx.stroke();
  paintReplayEffect(ctx,round,frame,effect);
  ctx.restore();
}
