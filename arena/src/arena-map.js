/* Each street and intersection shares the same traversable grid and collision mesh.
   In a strip with a pair of facing interior walls, successive faces are one cell apart.
   Perpendicular streets leave openings in the mesh at turns and crossings. */
function createStreetMap(random) {
  const rows=7,cols=11;
  const cellSize=WALL_THICK+TANK_RADIUS*6+Math.floor(random()*(2*TANK_RADIUS+1));
  function streets(count) {
    const selected=new Set();
    for(let i=Math.floor(random()*2);i<count;i+=2+Math.floor(random()*2)) selected.add(i);
    return selected;
  }
  const horizontal=streets(rows),vertical=streets(cols);
  const virtualW=cols*cellSize,virtualH=rows*cellSize;
  const walls=[];
  const segment=(x1,y1,x2,y2)=>walls.push({x1:x1*cellSize,y1:y1*cellSize,x2:x2*cellSize,y2:y2*cellSize});
  segment(0,0,cols,0); segment(0,rows,cols,rows);
  segment(0,0,0,rows); segment(cols,0,cols,rows);
  const grid=Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>{
    const tile={r,c,walkable:horizontal.has(r)||vertical.has(c),walls:{
      top:r===0 || !vertical.has(c),bottom:r===rows-1 || !vertical.has(c),
      left:c===0 || !horizontal.has(r),right:c===cols-1 || !horizontal.has(r)
    }};
    if(c<cols-1 && tile.walls.right) segment(c+1,r,c+1,r+1);
    if(r<rows-1 && tile.walls.bottom) segment(c,r+1,c+1,r+1);
    return tile;
  }));
  return {grid,walls,dim:{cols,rows,cellSize,virtualW,virtualH}};
}
generateMaze=function generateStreetMaze() {
  const {grid,walls,dim}=createStreetMap(arenaRandom);
  mazeDim=dim;
  gameState.grid=grid;
  gameState.walls=walls;
  gameState.mazeId=100+Math.floor(arenaRandom()*899);
};
