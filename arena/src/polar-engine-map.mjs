const COLS=13,ROWS=9,SIZE=66;
const directions=[[0,-1,'top','bottom'],[1,0,'right','left'],[0,1,'bottom','top'],[-1,0,'left','right']];
function shuffled(values,random) {
  const list=values.slice();
  for(let i=list.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1));
    [list[i],list[j]]=[list[j],list[i]];
  }
  return list;
}

function makeGrid(random,open=false) {
  const grid=Array.from({length:ROWS},(_,r)=>Array.from({length:COLS},(_,c)=>({
    r,c,walkable:true,walls:{top:true,right:true,bottom:true,left:true}
  })));
  function openEdge(from,dir) {
    const [dc,dr,wall,opposite]=dir;
    const next=grid[from.r+dr]?.[from.c+dc];
    if(!next)return;
    from.walls[wall]=false; next.walls[opposite]=false;return next;
  }
  if(!open){
    // Randomized depth-first spanning tree, then add short loops for escape routes.
    const visited=new Set([0]),stack=[grid[0][0]];
    while(stack.length) {
      const cell=stack.at(-1);
      const options=directions.filter(([dc,dr])=>{
        const next=grid[cell.r+dr]?.[cell.c+dc];
        return next && !visited.has(next.r*COLS+next.c);
      });
      if(!options.length){stack.pop();continue;}
      const next=openEdge(cell,options[Math.floor(random()*options.length)]);
      visited.add(next.r*COLS+next.c);stack.push(next);
    }
  }
  for(const cell of grid.flat()) for(const dir of directions.slice(1,3))
    if(open || random()<.33)openEdge(cell,dir);
  if(open){
    // Symmetric interior ice walls leave the six fallback routes connected.
    for(const [r,c] of [[1,1],[1,10],[3,3],[3,8],[5,3],[5,8],[7,1],[7,10]]){
      grid[r][c].walls.right=true;grid[r][c+1].walls.left=true;
    }
    for(const [r,c] of [[2,1],[2,11],[5,1],[5,11],[3,5],[3,7]]){
      grid[r][c].walls.bottom=true;grid[r+1][c].walls.top=true;
    }
  }
  return grid;
}

export function createPolarMap(random,createGrid,seed) {
  const all=Array.from({length:ROWS*COLS},(_,index)=>index);
  for(let attempt=0;attempt<=32;attempt++) {
    const fixed=attempt===32;
    const grid=makeGrid(random,fixed);
    const routing=createGrid(grid,SIZE,[],seed);
    const objectives=fixed?[58]:shuffled(all,random);
    for(const id of objectives) {
      let starts=[];
      if(fixed) starts=[6,28,36,80,88,110];
      else for(let min=4;min<=7 && starts.length!==6;min++) {
        starts=[];
        const candidates=shuffled(all.filter(i=>routing.distance[i][id]>=min &&
          routing.distance[i][id]<=min+3),random);
        for(const cell of candidates) {
          if(starts.every(i=>routing.distance[i][cell]>=4))starts.push(cell);
          if(starts.length===6)break;
        }
      }
      if(starts.length!==6)continue;
      const distances=starts.map(i=>routing.distance[i][id]);
      if(Math.min(...distances)<3 || Math.max(...distances)-Math.min(...distances)>3 ||
        starts.some((i,j)=>starts.slice(0,j).some(k=>routing.distance[i][k]<4)))continue;
      routing.objectiveId=id;
      routing.objective={...routing.center(id),radius:.48*SIZE,activationTick:7200,
        requiredTicks:1800,honorTarget:30};
      const width=COLS*SIZE,height=ROWS*SIZE;
      const walls=[[0,0,width,0],[0,height,width,height],[0,0,0,height],[width,0,width,height]];
      for(const cell of grid.flat()){
        const x=cell.c*SIZE,y=cell.r*SIZE;
        if(cell.c<COLS-1 && cell.walls.right)walls.push([x+SIZE,y,x+SIZE,y+SIZE]);
        if(cell.r<ROWS-1 && cell.walls.bottom)walls.push([x,y+SIZE,x+SIZE,y+SIZE]);
      }
      const segments=walls.map(([x1,y1,x2,y2])=>({x1,y1,x2,y2}));
      // Preserve wall order at corners. Include a full neighbouring cell so a
      // collision correction can still encounter the next wall in this step.
      routing.wallsByCell=all.map(i=>{
        const {x,y}=routing.center(i),margin=SIZE*1.5;
        return segments.filter(w=>Math.max(w.x1,w.x2)>=x-margin && Math.min(w.x1,w.x2)<=x+margin &&
          Math.max(w.y1,w.y2)>=y-margin && Math.min(w.y1,w.y2)<=y+margin);
      });
      return {grid,routing,starts:shuffled(starts,random),walls:segments,
        dim:{cols:COLS,rows:ROWS,cellSize:SIZE,virtualW:width,virtualH:height}};
    }
  }
  throw Error('Invalid polar fallback map');
}
