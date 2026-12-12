import {paintObjective} from './match-view.mjs';
import {paintReplayEffect} from './replay-effects.mjs';

const tankColors=[['#b85d3b','#7a3a22'],['#6b539b','#423163'],['#287a64','#174d40'],['#4185b6','#244969'],['#b3843c','#6a471e'],['#be6188','#763857']];
export const slotAccents=['#76e5ec','#f5aaf1','#d4ef8d','#a7c6ff','#ffd891','#ffa7b9'];
const weaponLabels={shotgun:'散弹',laser:'激光',missile:'导弹',gatling:'加特林'};
// The client and video encoder share the same arena paint and collision geometry.
const MAP_BACKGROUND='#18343b';
const MAP_GRID='#26454a';
const MAP_WALL='#81938c';

// Inset keeps walls clear of the rounded corners so nothing gets clipped. It scales
// with the canvas so the web view and the exported video keep the same framing.
const MAP_INSET_RATIO=0.02;

// The approved artwork uses a 24-unit grid inside the existing 21-unit pickup.
const pickupBacking=[7,1,17,1,23,7,23,17,17,23,7,23,1,17,1,7];
const pickupArt={
  normal:{color:'#D9D6BE',shapes:[[6,15,12,9,18,6,16,12,10,18],[4,18,6,16,9,19,7,21]]},
  shotgun:{color:'#FFBB72',shapes:[[4,8,6,6,10,12,8,14],[10.6,4,13.4,4,13.4,11,10.6,11],[18,6,20,8,16,14,14,12],[9,17,12,13,15,17,12,20]]},
  laser:{color:'#78E4F3',shapes:[[4,16,8,12,12,16,8,20],[10,11.8,17,4.8,19.2,7,12.2,14],[5,8,6,5,7,8,10,9,7,10,6,12,5,10,3,9]]},
  missile:{color:'#FF967D',shapes:[[11,9,15,6,19,5,18,10,15,14,15,18,12,20,11,15,9,13,5,12,8,9],[7,15,9,17,5,20,4,20]],window:[13,9,15,8,16,9,15,11,13,11]},
  gatling:{color:'#CFB4FF',shapes:[[8,4,16,4,20,8,20,15,16,19,8,19,4,15,4,8]],bores:[[9,9.5],[15,9.5],[12,15]]}
};

function fillShape(ctx,points){
  ctx.beginPath();
  ctx.moveTo(points[0],points[1]);
  for(let i=2;i<points.length;i+=2)ctx.lineTo(points[i],points[i+1]);
  ctx.closePath();
  ctx.fill();
}

export function paintWeaponIcon(ctx,x,y,type,size=21){
  const art=pickupArt[type],back='#10292F';
  ctx.save();
  ctx.translate(x-size/2,y-size/2);
  ctx.scale(size/24,size/24);
  ctx.fillStyle=back;
  fillShape(ctx,pickupBacking);
  ctx.strokeStyle=art?.color??'#b5c6bd';
  ctx.lineJoin='round';
  ctx.lineWidth=1.5;
  ctx.stroke();
  if(art){
    ctx.fillStyle=art.color;
    for(const shape of art.shapes)fillShape(ctx,shape);
    ctx.fillStyle=back;
    if(art.window)fillShape(ctx,art.window);
    for(const [cx,cy] of art.bores??[]){
      ctx.beginPath();
      ctx.arc(cx,cy,2,0,Math.PI*2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// The polyline comes from the replay. Interior vertices are wall reflections;
// the far endpoint alone does not identify a tank hit.
function paintLaser(ctx,points,color,tick) {
  if(points.length<2)return;
  ctx.save();
  ctx.lineCap='round';
  ctx.lineJoin='round';
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for(const point of points.slice(1))ctx.lineTo(...point);
  // A narrow saturated band keeps the skin color readable around the white core.
  ctx.strokeStyle=color;
  for(const [width,opacity] of [[15,.09],[10,.18],[7,.4],[4.5,1]]){
    ctx.lineWidth=width;ctx.globalAlpha=opacity;ctx.stroke();
  }
  ctx.strokeStyle='#f5ffff';ctx.lineWidth=1.6;ctx.stroke();
  ctx.globalAlpha=.66;ctx.lineWidth=3;
  ctx.setLineDash([9,49]);ctx.lineDashOffset=-(tick*2.4%58);ctx.stroke();
  ctx.setLineDash([]);ctx.globalAlpha=1;

  for(let i=0;i<points.length;i++){
    const [x,y]=points[i],near=points[i===0?1:i-1];
    const reflection=i>0 && i<points.length-1;
    const radius=reflection?14:i===0?9:5;
    ctx.save();ctx.translate(x,y);
    if(reflection){
      // Send the two flecks back into the arena, on the open side of the wall.
      const next=points[i+1],incoming=Math.atan2(near[1]-y,near[0]-x),outgoing=Math.atan2(next[1]-y,next[0]-x);
      const normal=Math.atan2(Math.sin(incoming)+Math.sin(outgoing),Math.cos(incoming)+Math.cos(outgoing));
      ctx.rotate(normal);
      ctx.fillStyle=color;
      fillShape(ctx,[4,-1,12,-6,8,-2]);
      fillShape(ctx,[6,2,16,6,9,5]);
    }else ctx.rotate(Math.atan2(y-near[1],x-near[0]));
    const glow=ctx.createRadialGradient(0,0,0,0,0,radius);
    glow.addColorStop(0,color);glow.addColorStop(1,'transparent');
    ctx.fillStyle=glow;ctx.beginPath();ctx.arc(0,0,radius,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#f4ffff';
    const tip=radius*.75;
    fillShape(ctx,[-tip,0,-1,-1,0,-tip*.55,1,-1,tip,0,1,1,0,tip*.55,-1,1]);
    ctx.restore();
  }
  ctx.restore();
}

export function paintBattle(ctx,width,height,round,frame,players,effect=null,colors=null,labelScale=1,light=false,hits=[]) {
  // The wrapper supplies the rounded, padded frame; the canvas paints the arena inside it.
  ctx.clearRect(0,0,width,height);
  if (!frame) return;
  const inset=Math.round(Math.min(width,height)*MAP_INSET_RATIO);
  ctx.save();
  ctx.translate(inset,inset);
  ctx.scale((width-inset*2)/round.width,(height-inset*2)/round.height);
  paintTerrain(ctx,round,light);
  if(round.mode==='polar')paintIceObjective(ctx,round,frame);else paintObjective(ctx,round,frame);
  for(const [x,y,type] of frame.powerups){
    if(round.mode==='polar')paintIcePickup(ctx,x,y,type);else paintWeaponIcon(ctx,x,y,type);
  }
  for(const [id,x,y,angle,alive,shield,weapon,turretAngle=angle,hp] of frame.tanks) {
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
    paintVehicle(ctx,color,dark,colors?.[id]?.skin,turretAngle-angle,weapon,id,colors?.[id]?.style);
    ctx.restore();
    if(round.mode==='polar'){
      ctx.fillStyle=slotAccents[id];ctx.strokeStyle='#14354a';ctx.lineWidth=1.3;
      ctx.beginPath();ctx.arc(x+12,y+11,6,0,2*Math.PI);ctx.fill();ctx.stroke();
      ctx.font='bold 9px system-ui';ctx.textAlign='center';ctx.fillStyle='#102630';ctx.fillText(String(id+1),x+12,y+14);
    }
    if(round.mode==='polar' && Number.isFinite(hp)){
      const left=Math.max(0,Math.min(round.width-28,x-14)),top=Math.max(17,y-21);
      ctx.fillStyle='#10242b';ctx.fillRect(left,top,28,6);
      for(let n=0;n<3;n++){
        ctx.fillStyle=n>=hp?'#475b61':hp===1?'#ff967b':hp===2?'#f6ce84':'#8be3bd';
        ctx.fillRect(left+1+n*9,top+1,8,4);
      }
    }
    if (!players) continue;
    ctx.font='700 '+Math.round(11*labelScale)+'px system-ui';
    ctx.textAlign='center';
    // Outline the name so it stays legible over stonework and projectiles.
    ctx.strokeStyle='#11272eee';
    ctx.lineWidth=3;
    ctx.fillStyle='#fff5d9';
    const honor=round.objective?.honorTarget && frame.tick>=round.objective.activationTick?' '+frame.honor[id]+'/'+round.objective.honorTarget:'';
    const label=players[id]+honor+(weaponLabels[weapon]?' ['+weaponLabels[weapon]+']':'');
    const limit=140*labelScale;
    const half=Math.min(limit,ctx.measureText(label).width)/2+2;
    const center=Math.max(half,Math.min(round.width-half,x));
    const labelY=Math.max(round.mode==='polar'?15:14*labelScale,y-(round.mode==='polar'?25:21));
    ctx.strokeText(label,center,labelY,limit);ctx.fillText(label,center,labelY,limit);
  }
  const index=frame.sourceIndex??round.frames?.indexOf(frame)??-1;
  const previous=index>0?round.frames[index-1].bullets:[];
  for(let i=0;i<frame.bullets.length;i++) {
    const [x,y,r,type,owner,id]=frame.bullets[i];
    const paint=colors?.[owner];
    if(paint?.skin){
      // Keep the tail on the current leg, including when two shots cross.
      let nearest=frame.trails?.[i],distance=nearest?Math.hypot(nearest[0]-x,nearest[1]-y):26;
      if(!nearest)for(const prior of previous){
        if(prior[3]!==type||prior[4]!==owner || (id!=null && prior[5]!==id))continue;
        const d=Math.hypot(prior[0]-x,prior[1]-y);
        if(d>0&&d<distance){nearest=prior;distance=d;}
      }
      if(nearest && distance>0){
        ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(y-nearest[1],x-nearest[0]));
        ctx.strokeStyle=paint.trail;ctx.lineWidth=paint.skin==='frost'?2:3;
        ctx.beginPath();ctx.moveTo(-r,0);ctx.lineTo(-r-Math.min(distance,12),0);ctx.stroke();
        if(paint.skin==='forge'){ctx.fillStyle='#ffad53';ctx.fillRect(-r-8,-2,2,1);ctx.fillRect(-r-11,2,1,1);}
        ctx.restore();
      }
      ctx.fillStyle=paint.trail;ctx.beginPath();ctx.arc(x,y,r+2,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle=slotAccents[owner];ctx.lineWidth=1;ctx.stroke();
    }
    ctx.fillStyle=colors?.[owner]?.bullet ?? (type==='missile'?'#c62828':'#171717');
    ctx.beginPath();
    if(paint?.style?.shot==='diamond'){ctx.moveTo(x+r*1.5,y);ctx.lineTo(x,y+r);ctx.lineTo(x-r*1.5,y);ctx.lineTo(x,y-r);ctx.closePath();}
    else ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fill();
    if(paint?.style?.shot==='ring'){ctx.strokeStyle=paint.bullet;ctx.lineWidth=1;ctx.beginPath();ctx.arc(x,y,r+3,0,Math.PI*2);ctx.stroke();}
    if(paint?.style?.shot==='star'){ctx.fillRect(x-5,y-.7,10,1.4);ctx.fillRect(x-.7,y-4,1.4,8);}
    {
      ctx.strokeStyle=paint?.skin?slotAccents[owner]:'#ddd8c8';
      ctx.lineWidth=1;
      ctx.stroke();
    }
  }
  for(const [index,points] of frame.lasers.entries()) {
    const color=colors?.[frame.laserOwners?.[index]]?.bullet ?? pickupArt.laser.color;
    paintLaser(ctx,points,color,frame.tick??0);
  }
  for(const hit of hits){
    const tank=frame.tanks.find(t=>t[0]===hit.slot);
    if(!tank)continue;
    const age=(frame.tick-hit.tick)/18,x=tank[1],y=tank[2];
    ctx.save();ctx.translate(x,y);ctx.globalAlpha=Math.max(0,1-age);
    ctx.strokeStyle='#ffdf98';ctx.lineWidth=2.4;ctx.beginPath();
    ctx.arc(0,0,14+age*11,0,Math.PI*2);ctx.stroke();
    for(let i=0;i<6;i++){
      const a=hit.tick+i*Math.PI/3,r=12+age*14;
      ctx.beginPath();ctx.moveTo(Math.cos(a)*r,Math.sin(a)*r);
      ctx.lineTo(Math.cos(a)*(r+5),Math.sin(a)*(r+5));ctx.stroke();
    }
    ctx.restore();
  }
  paintReplayEffect(ctx,round,frame,effect,players);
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

function polygon(ctx,points,fill,line){
  ctx.beginPath();ctx.moveTo(...points[0]);for(const point of points.slice(1))ctx.lineTo(...point);
  ctx.closePath();ctx.fillStyle=fill;ctx.fill();
  if(line){ctx.strokeStyle=line;ctx.lineWidth=.9;ctx.stroke();}
}
export function paintVehicle(ctx,color,dark,skin,rotation,weapon,slot,style,turretLayer){
  const frost=skin==='frost',forge=skin==='forge',dawn=skin==='dawn';
  const trim=style?.trim??(frost?'#c5f4ff':forge?'#f49a62':dawn?'#efd69a':'#c3c5b2');
  const edge='#142329',mid=frost?'#516f88':forge?'#804331':dawn?'#826542':dark;
  ctx.fillStyle='#06131a80';ctx.beginPath();ctx.ellipse(-1,2,15,12,0,0,Math.PI*2);ctx.fill();
  for(const side of [-1,1]){
    ctx.save();ctx.scale(1,side);
    polygon(ctx,[[-13,7],[-10,5],[10,5],[14,8],[10,12],[-10,12],[-13,10]],edge);
    for(let x=-10;x<=10;x+=4){ctx.fillStyle='#657477';ctx.fillRect(x,9,2.5,2);}
    polygon(ctx,[[-12,7],[-8,5],[10,5],[13,8],[7,9],[-11,9]],mid);
    ctx.fillStyle=trim;ctx.fillRect(-8,6,14,.9);
    ctx.restore();
  }
  const nose=style?.nose??(frost?15:forge?10:13);
  polygon(ctx,[[-12,-6],[-9,-8],[6,-8],[nose,-3],[nose,3],[6,8],[-9,8],[-12,5]],color,edge);
  polygon(ctx,[[4,-7],[nose,-3],[nose,3],[4,7],[7,0]],mid);
  for(const side of [-1,1]){
    polygon(ctx,[[-10,side*6],[-6,side*7],[8,side*6],[frost?13:8,side*3],[1,side*5]],trim);
    if(frost)polygon(ctx,[[-13,side*9],[-8,side*4],[6,side*4]],'#8baac1');
    if(forge){ctx.fillStyle='#ff9c54';for(let i=0;i<3;i++)ctx.fillRect(-10+i*2,side*4,1,2);}
  }
  if(style) {
    ctx.fillStyle=trim;ctx.strokeStyle=trim;ctx.lineWidth=1.3;
    switch(style.detail){
      case 'stripe':ctx.fillRect(-7,-7,2,14);break;
      case 'arc':for(const side of [-1,1]){ctx.beginPath();ctx.arc(0,side*2,7,0,Math.PI);ctx.stroke();}break;
      case 'prow':polygon(ctx,[[4,-6],[17,0],[4,6],[8,0]],trim);break;
      case 'drill':for(let i=0;i<3;i++)polygon(ctx,[[7+i*3,-4+i],[13+i*2,0],[7+i*3,4-i]],trim);break;
      case 'facet':polygon(ctx,[[0,-7],[10,-4],[4,1],[-1,3]],trim);break;
      case 'lamp':ctx.beginPath();ctx.arc(10,-4,2.5,0,2*Math.PI);ctx.fill();break;
      case 'float':for(const y of [-9,7])ctx.fillRect(-8,y,16,3);break;
      case 'wing':for(const side of [-1,1])polygon(ctx,[[5,side*4],[-15,side*12],[-8,side*4]],trim);break;
      case 'rivets':for(const y of [-6,6])for(const x of [-7,0,7])ctx.fillRect(x,y,2,2);break;
      case 'orbit':ctx.beginPath();ctx.ellipse(0,0,10,5,-.4,0,2*Math.PI);ctx.stroke();break;
    }
  }
  ctx.fillStyle=slotAccents[slot];ctx.fillRect(-12,-3,2,6);
  // A replay can cache the two layers separately and rotate them at display time.
  if(turretLayer)ctx=turretLayer;
  ctx.rotate(rotation);
  polygon(ctx,[[1,-2.5],[17,-2],[19,-3],[20,-2],[20,2],[17,3],[16,1.6],[1,2.5]],weapon?'#d39742':mid,edge);
  ctx.fillStyle=trim;ctx.fillRect(5,-1.7,12,.9);
  const turret=frost?[[-7,-4],[-2,-6],[8,-2],[9,0],[5,3],[-6,5]]:
    forge?[[-7,-4],[-4,-6],[4,-6],[7,-3],[7,3],[4,6],[-6,5]]:
    [[-8,-3],[-4,-6],[3,-6],[7,-3],[7,3],[2,6],[-5,5]];
  if(style?.dome){ctx.beginPath();ctx.ellipse(0,0,7,6,0,0,2*Math.PI);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle=edge;ctx.stroke();}
  else polygon(ctx,turret,color,edge);
  polygon(ctx,[turret[0],turret[1],turret[2],[3,-3],[-4,-3]],trim);
  ctx.fillStyle=mid;ctx.fillRect(-5,2,7,1.3);
  ctx.fillStyle=frost?'#d3fcff':forge?'#ffba75':'#9be1e1';ctx.fillRect(3,-2,2,1.5);
}
const terrainCache=new WeakMap();
function paintTerrain(ctx,round,light){
  if(light){
    ctx.fillStyle='#f3f4f5';ctx.fillRect(0,0,round.width,round.height);
    ctx.strokeStyle='#d3d7da';ctx.lineWidth=1;ctx.beginPath();
    for(let x=0;x<=round.width;x+=38){ctx.moveTo(x,0);ctx.lineTo(x,round.height);}
    for(let y=0;y<=round.height;y+=38){ctx.moveTo(0,y);ctx.lineTo(round.width,y);}
    ctx.stroke();ctx.strokeStyle='#111';ctx.lineWidth=9;ctx.beginPath();
    for(const [x,y,xx,yy] of round.walls){ctx.moveTo(x,y);ctx.lineTo(xx,yy);}ctx.stroke();return;
  }
  let layer=terrainCache.get(round);
  if(!layer){
    layer=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(round.width,round.height):
      typeof document!=='undefined'?document.createElement('canvas'):new ctx.canvas.constructor(round.width,round.height);
    layer.width=round.width;layer.height=round.height;
    const g=layer.getContext('2d');
    if(round.mode==='polar')paintIceTerrain(g,round);
    else paintRankedTerrain(g,round);
    terrainCache.set(round,layer);
  }
  ctx.drawImage(layer,0,0);
}
function paintIceTerrain(g,round){
  const ice=g.createLinearGradient(0,0,round.width,round.height);
  ice.addColorStop(0,'#e0f0f0');ice.addColorStop(.48,'#adcbda');ice.addColorStop(1,'#cbdde3');
  g.fillStyle=ice;g.fillRect(0,0,round.width,round.height);
  g.strokeStyle='#83aebe77';g.lineWidth=1;g.beginPath();
  for(let x=0;x<round.width;x+=23){
    for(let y=(x%5)*19;y<round.height;y+=96){
      g.moveTo(x,y);g.lineTo(x+7,y-4);g.lineTo(x+11,y-3);
    }
  }
  g.stroke();
  g.lineJoin='bevel';g.lineCap='square';g.beginPath();
  for(const [x,y,xx,yy] of round.walls){g.moveTo(x,y);g.lineTo(xx,yy);}
  for(const [width,color] of [[10,'#578498'],[7,'#9ccee1'],[2,'#e9faff']]){
    g.strokeStyle=color;g.lineWidth=width;g.stroke();
  }
}
function paintRankedTerrain(g,round){
  const sky=g.createLinearGradient(0,0,round.width,round.height);
  sky.addColorStop(0,'#334b4e');sky.addColorStop(.55,MAP_BACKGROUND);sky.addColorStop(1,'#2d4140');
  g.fillStyle=sky;g.fillRect(0,0,round.width,round.height);
  paintGrid(g,round);
  for(let y=0,row=0;y<round.height;y+=22,row++){
    for(let x=-(row%2)*23;x<round.width;x+=46){
      g.fillStyle='#a4b3a30b';g.fillRect(x+1,y+1,44,1);
      g.fillStyle='#06191c30';g.fillRect(x,y+21,46,1);g.fillRect(x,y,1,21);
    }
  }
  paintWalls(g,round);
}
function paintWalls(ctx,round){
  ctx.save();ctx.translate(2.2,3.5);ctx.lineCap='square';ctx.strokeStyle='#07191eaa';ctx.lineWidth=11;ctx.beginPath();
  for(const [x,y,xx,yy] of round.walls){ctx.moveTo(x,y);ctx.lineTo(xx,yy);}ctx.stroke();ctx.restore();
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

  for(const [x,y,xx,yy] of round.walls){
    const length=Math.hypot(xx-x,yy-y);if(!length)continue;
    ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(yy-y,xx-x));
    for(let start=0;start<length;start+=23){
      const w=Math.min(22,length-start);
      ctx.fillStyle='#adc1b1';ctx.fillRect(start,-3.5,w,1.25);
      ctx.fillStyle='#263b3c';ctx.fillRect(start,1.8,w,1.6);
      ctx.fillStyle='#a89977';ctx.fillRect(start,-2,1.6,4);
    }ctx.restore();
  }
}

function paintIceObjective(ctx,round,frame){
  const goal=round.objective;if(!goal)return;
  const remaining=Math.ceil((goal.activationTick-frame.tick)/60);
  const eligible=frame.tanks.filter(([,x,y,,alive,shield])=>alive && !shield && Math.hypot(x-goal.x,y-goal.y)<=goal.radius);
  const area=goal.tactical?'战术区':'资源点';
  let label=area;
  if(remaining>10)label=area+'预告';
  else if(remaining>0)label=remaining+' 秒后激活';
  else if(eligible.length>1)label='争夺中';
  else if(eligible.length===1){
    const points=frame.honor?.[eligible[0][0]];
    label=Number.isFinite(points)?'独占中 · '+points+'/30 分':'独占中';
  }
  ctx.save();ctx.beginPath();ctx.arc(goal.x,goal.y,goal.radius,0,Math.PI*2);
  ctx.fillStyle=remaining>0?'#b4e7f055':'#69dcf07f';ctx.fill();ctx.setLineDash([6,3]);
  ctx.strokeStyle='#166480';ctx.lineWidth=2;ctx.stroke();ctx.setLineDash([]);
  ctx.textAlign='center';ctx.font='bold 12px system-ui';ctx.fillStyle='#e2f4f5';ctx.strokeStyle='#132a34';ctx.lineWidth=3;
  ctx.strokeText(label,goal.x,Math.max(12,goal.y-goal.radius-4));
  ctx.fillText(label,goal.x,Math.max(12,goal.y-goal.radius-4));ctx.restore();
}

export function paintIcePickup(ctx,x,y,type){
  const glow=pickupArt[type]?.color??'#cbf2fc';
  ctx.save();ctx.translate(x,y);
  // A dark socket keeps the shared weapon glyph readable against snow.
  polygon(ctx,[[-13,-4],[-7,-12],[2,-14],[11,-8],[14,1],[7,12],[-3,14],[-12,7]],'#48728a','#194058');
  polygon(ctx,[[-13,-4],[-7,-12],[2,-14],[-3,-6]],'#e5faff');
  polygon(ctx,[[2,-14],[11,-8],[14,1],[5,-4]],'#95e1f6');
  polygon(ctx,[[7,12],[-3,14],[-12,7],[-4,7]],glow);
  if(type==='smallHealth'||type==='largeHealth'){
    const large=type==='largeHealth',size=large?18:13;
    ctx.fillStyle=large?'#6e2740':'#1b5c54';ctx.fillRect(-10,-9,20,18);
    ctx.fillStyle='#fff5dd';ctx.fillRect(-size/2,-2,size,4);ctx.fillRect(-2,-size/2,4,size);
  }else paintWeaponIcon(ctx,0,0,type,17);
  ctx.restore();
}
