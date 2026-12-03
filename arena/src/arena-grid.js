// All routing is over the game's fixed 11×7 maze tiles.
function createArenaGrid(grid, size, seeds, seed) {
  const cols=grid[0].length, rows=grid.length, count=cols*rows;
  const adjacent=grid.flat().map(({r,c,walls})=>{
    const id=r*cols+c,list=[];
    if (!walls.top) list.push(id-cols);
    if (!walls.right) list.push(id+1);
    if (!walls.bottom) list.push(id+cols);
    if (!walls.left) list.push(id-1);
    return list;
  });
  const tile=({x,y})=>Math.max(0,Math.min(rows-1,Math.floor(y/size)))*cols+
    Math.max(0,Math.min(cols-1,Math.floor(x/size)));
  const center=id=>({x:(id%cols+.5)*size,y:(Math.floor(id/cols)+.5)*size});
  const distance=adjacent.map((_,start)=>{
    const dist=new Uint8Array(count).fill(255),queue=[start];
    dist[start]=0;
    for (let i=0;i<queue.length;i++) for(const next of adjacent[queue[i]]) {
      if(dist[next]!==255) continue;
      dist[next]=dist[queue[i]]+1;
      queue.push(next);
    }
    return dist;
  });
  const starts=seeds.map(tile);
  // Begin at a seed-specific tile so tied candidates do not favor an absolute map edge.
  let objectiveId=0,best=Infinity;
  for(let offset=0;offset<count;offset++) {
    const id=((seed>>>0)%count+offset)%count;
    const walks=starts.map(start=>distance[start][id]);
    if (walks.includes(255)) continue;
    const cost=(Math.max(...walks)-Math.min(...walks))*count*starts.length+walks.reduce((a,b)=>a+b,0);
    if(cost<best){best=cost;objectiveId=id;}
  }
  return {size,adjacent,tile,center,distance,objectiveId,objective:{
    ...center(objectiveId),radius:size*.40,activationTick:1800,requiredTicks:900,honorTarget:15
  }};
}

function advanceObjective(tick,objective,capture,players) {
  const alive=players.filter(p=>p.alive);
  if (alive.length<2) return {winner:alive[0]?.id ?? null,outcome:alive.length?'elimination':'mutual'};
  if (tick>objective.activationTick) {
    const inside=alive.filter(p=>Math.hypot(p.x-objective.x,p.y-objective.y)<=objective.radius);
    if(objective.honorTarget){
      const owner=inside.length===1?inside[0].id:null;
      for(let slot=0;slot<capture.length;slot++){
        if(slot!==owner) capture[slot]-=capture[slot]%60;
      }
    }
    if(inside.length===1 && ++capture[inside[0].id]>=objective.requiredTicks)
      return {winner:inside[0].id,outcome:objective.honorTarget?'honor':'capture'};
  }
  return tick>=5400?{winner:null,outcome:'timeout'}:null;
}

// Larger finish values rank ahead. All tanks removed on the same physics tick tie.
function roundPlaces(players,eliminated,capturer,honor=null) {
  const finish=eliminated.map((tick,slot)=>slot===capturer?Infinity:players.find(p=>p.id===slot).alive?(5401+(honor?.[slot]??0)):tick);
  return finish.map(value=>1+finish.filter(other=>other>value).length);
}

function routeInMaze(tank,target) {
  const {tile,center,adjacent,distance,size}=roundGrid;
  const current=tile(tank),goal=tile(target);
  if(current===goal) return Math.hypot(tank.x-target.x,tank.y-target.y)<4?{move:0,turn:0}:aimAt(tank,target);
  const next=adjacent[current].find(id=>distance[id][goal]<distance[current][goal]);
  if(next===undefined) return {move:0,turn:0};
  const point=center(next),here=center(current);
  // Align with the open edge before crossing a tile boundary. This keeps turns clear of corner sprites.
  if (point.x===here.x && Math.abs(tank.x-here.x)>size*.18) point.y=here.y;
  if (point.y===here.y && Math.abs(tank.y-here.y)>size*.18) point.x=here.x;
  return aimAt(tank,point);
}
