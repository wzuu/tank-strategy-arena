// Render the measured cells, rather than a smoothed density estimate.
import {overview} from './frontline-coverage.mjs';

export function chart(sets,selected,configs){
  const colors=['#e8edf0','#b0ded6','#63c4b5','#20898c','#12566c'];
  const s=['<svg xmlns="http://www.w3.org/2000/svg" width="1320" height="2110" viewBox="0 0 1320 2110">',
    '<title>极地战线四图实战覆盖率对照</title>',
    '<rect width="1320" height="2110" fill="#f8faf9"/>',
    '<g font-family="Microsoft YaHei, Noto Sans CJK SC, sans-serif" fill="#16374a">'];
  const text=(x,y,t,size=20,weight=400,color='#16374a')=>s.push('<text x="'+x+'" y="'+y+'" fill="'+color+'" font-size="'+size+'" font-weight="'+weight+'">'+t+'</text>');
  const rect=(x,y,w,h,fill,attrs='')=>s.push('<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+fill+'" '+attrs+'/>');
  text(42,56,'极地战线   /   实战覆盖率',36,700);
  text(42,94,'每图 21 大场，同一批队伍与种子。色阶表示经过该格的比赛数，每场只计一次。',21);
  const legend=['未到访','1 场','2–5 场','6–14 场','15–21 场','墙体','目标与车道'];
  [...colors,'#243641','#ee9935'].forEach((c,i)=>{
    const x=44+i*178;rect(x,122,25,19,c);text(x+32,139,legend[i],18);
  });
  for(const m of [0,1,2,3]){
    const y=198+m*470;
    for(const [k,set] of [sets.baseline,selected].entries()){
      const x=43+634*k,games=set.filter(r=>r.m===m),map=configs[games[0].version].map;
      const h=overview(games,map);
      text(x,y,map.name+'   /   '+(k?'改后':'改前'),23,700);
      text(x+400,y,h.covered+' / '+h.all,20);
      text(x+506,y,h.pct.toFixed(1)+'%',26,700,k?'#067668':'#3b6374');
      s.push('<g transform="translate('+x+' '+(y+17)+') scale(6)">');
      rect(0,0,100,64,'#c4cbd0');
      for(const i of h.mask){
        const f=h.games[i];
        rect(i%25*4,Math.floor(i/25)*4,4,4,colors[f===0?0:f===1?1:f<=5?2:f<=14?3:4],'stroke="#fff" stroke-width=".1" stroke-opacity=".6"');
      }
      for(const w of map.walls)rect(w.x,w.y,w.w,w.h,'#243641');
      for(const [side,b] of Object.entries(map.spawns))rect(b.x,b.y,b.w,b.h,'#f4f7f8','stroke="'+(side==='blue'?'#2377c0':'#c6473a')+'" stroke-width=".55"');
      if(map.route.length)s.push('<polyline points="'+map.route.map(p=>p.x+','+p.y).join(' ')+'" stroke="#ffb24a" stroke-width=".75" fill="none" stroke-dasharray="1.3 .6"/>');
      const t=map.target;
      s.push('<circle cx="'+t.x+'" cy="'+t.y+'" r="'+t.r+'" fill="#ffb24a" fill-opacity=".21" stroke="#ffb24a" stroke-width=".55"/>','</g>');
      text(x,y+426,'平均每场 '+h.avg.toFixed(1)+'%     ·     仅一场到访 '+h.single+' 格     ·     仅一次采样 '+h.once+' 格',17);
    }
  }
  text(43,2085,'4 × 4 单位一格，每 0.25 秒采样一次。只计出生区外的存活车心。红、蓝框是出生区。',18);
  return s.join('\n')+'\n</g></svg>';
}
