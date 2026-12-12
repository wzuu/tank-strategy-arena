import {frontlineRules} from './frontline-rules.mjs';

const wall = (x, y, w, h) => ({x, y, w, h});
const point = (x, y) => ({x, y});
const spawn = (x, y) => ({x, y, w: 10, h: 8});
const pack = (id, x, y, size) => {
  const {hp,respawn}=size===1?frontlineRules.healing.small:frontlineRules.healing.large;
  return {id,x,y,heal:hp,respawn};
};

// The two protected bays open directly onto separate bends. Shorter outer
// baffles split again at street level, without a common single-file exit.
const blueBase = [
  wall(76, 3.2, 10, 10.8), wall(86, 12, 10.5, 10),
  wall(70.8, 0, 2, 14), wall(68, 17.2, 14.8, 2), wall(76, 14, 6.8, 3.2),
  wall(86, 25.4, 14, 2), wall(80.8, 14, 2, 17.5)
];
const bases = [...blueBase, ...blueBase.map(b => wall(100-b.x-b.w,64-b.y-b.h,b.w,b.h))];
const doors = [point(79, 1.6), point(98.25, 17)];
const exits = {blue:doors, red:doors.map(p=>point(100-p.x,64-p.y))};
const path = (...pairs) => pairs.map(([x,y]) => point(x,y));
// On capture maps alternatives approach the same three gates. On escort
// maps each flank lists an interception path for each third of the course.
function field(id, name, mode, palette, obstacles, target, route, packs, lanes, flanks) {
  return {id, name, mode, version: 'frontline-map-v5', palette, width: 100, height: 64,
    spawns: {red: spawn(2, 54), blue: spawn(88, 2)}, walls: [...bases, ...obstacles], exits,
    target: {...target, r: mode === 'capture' ? 7 : 5}, route, cartRadius: 5.8,
    cartBodyRadius: 1.65, packs, lanes, flanks};
}
function court(id,name,palette,walls,target,packs,approaches,red,blue){
  const lanes={left:approaches.left[0],right:approaches.right[0]};
  const van=Object.fromEntries(Object.entries(approaches).map(([key,posts])=>[key,
    [posts,...red[key].map(p=>[...p,posts.at(-1)])]]));
  const rear=Object.fromEntries(Object.entries(blue).map(([key,paths])=>[key,
    paths.map(p=>[...p,approaches[key].at(-1)])]));
  return {...field(id,name,'capture',palette,walls,target,[],packs,lanes,{red:van,blue:rear}),approaches};
}
export const FRONTLINE_MAPS = [
  court('salt-court','盐晶中庭','salt',[
    // A shorter north entrance and an open rear doorway let blue contest
    // from either exit. Staggered sheds divide the west and south approaches.
    wall(55,21,6,2), wall(68,21,10,2), wall(76,23,2,5), wall(76,34,2,7),
    wall(55,23,2,5), wall(55,35,2,6), wall(55,40,12,2), wall(74,40,4,2),
    wall(8,8,10,3),wall(14,17,3,7),wall(22,20,16,3),wall(40,9,3,8),
    wall(43,17,9,2),wall(54,6,3,7),wall(32,3,6,3),
    wall(9,25,4,4),wall(23,29,4,7),wall(33,23,3,7),wall(44,32,3,9),wall(49,24,3,4),
    wall(33,40,8,2),wall(45,45,13,3),wall(55,51,3,7),wall(63,48,8,3),
    wall(75,54,3,6),wall(84,42,3,8),wall(89,55,7,2),wall(38,56,8,3),
    wall(89,34,6,3),wall(4,16,3,6)
  ],point(66,31),[pack('well',9,5,1),pack('salt',73,35,1),pack('cistern',88,59,2)],{
    direct:path([38,34],[42,29.5],[51,31],[59,31]),
    left:path([20,14],[28,8],[37,7.5],[45,6.5],[48,12],[55,15.5],[62,16],[64,25]),
    right:path([79,51],[72,46],[70,37])
  },{
    direct:[path([22,39],[31,34],[43,29],[52,31]),path([47,52],[51,38],[51,31])],
    left:[path([3,35],[2,14],[3,4],[10,2],[26,2],[43,2],[60,5]),path([18,26],[30,26],[40,21],[53,20])],
    right:[path([32,60],[51,62],[70,62],[82,60],[81,51]),path([45,49],[61,45],[71,45])]
  },{
    direct:[path([68,15],[65,24]),path([66,15],[54,15],[53,30]),path([85,31],[74,31])],
    left:[path([66,15]),path([68,4],[61,2],[60,8]),path([65,14],[57,16])],
    right:[path([85,31],[81,40]),path([95,30],[98,45],[98,59],[89,60],[81,54],[80,48]),path([86,30],[87,39],[81,44])]
  }),
  court('forge-lock','铸炉水闸','forge',[
    // The west route no longer doubles back at the lock. A cross passage
    // joins the two lower spillways and the sluice opens toward the south.
    wall(54,22,8,2),wall(70,22,7,2),wall(75,24,2,11),
    wall(54,24,2,6),wall(54,38,2,6),wall(56,42,9,2),wall(71,42,6,2),
    wall(8,9,9,3),wall(19,17,3,8),wall(25,19,13,3),wall(32,6,3,8),
    wall(43,5,6,3),wall(47,13,3,9),wall(54,16,7,2),
    wall(8,25,4,4),wall(25,29,7,2),wall(30,33,3,7),wall(39,23,3,8),
    wall(46,38,3,7),wall(50,27,2,4),wall(37,44,7,3),
    wall(70,27,3,2),wall(60,38,2,3),
    wall(45,53,9,3),wall(57,46,2,7),wall(59,51,7,2),wall(74,56,6,3),
    wall(83,56,7,3),wall(87,41,3,6),wall(35,58,7,3),wall(94,32,2,7),wall(4,16,7,3)
  ],point(65,33),[pack('gate',80,33,1),pack('valve',93,57,1),pack('kiln',15,5,2)],{
    direct:path([36,36],[44,34],[52,34],[59,34]),
    left:path([22,13],[27,16],[39,16],[44.5,10.8],[54,11],[64,14],[66,21],[66,27]),
    right:path([81,54],[83,46],[81,38],[71,37])
  },{
    direct:[path([23,26],[35,26],[36,34],[47,34]),path([41,50],[53,44],[52,34])],
    left:[path([4,33],[2,12],[4,3],[13,3],[27,3],[40,2],[57,3],[65,14]),path([27,39],[35,24],[44,19],[53,12],[65,16])],
    right:[path([32,56],[44,61],[65,62],[80,62],[82,53],[68,47]),path([42,50],[52,48],[62,47],[68,45])]
  },{
    direct:[path([66,15],[65,26]),path([67,14],[53,14],[52,33]),path([85,32],[78,38],[64,35])],
    left:[path([66,15]),path([67,3],[57,3],[57,9],[65,14]),path([62,15],[62,20])],
    right:[path([85,31],[81,37]),path([97,30],[98,47],[96,59],[81,60],[81,49]),path([88,32],[85,42],[79,38])]
  }),
  field('frost-docks','冻港货线','escort','harbor',[
    // The loading dock starts west of the first warehouse, so red can
    // arrive before defenders crossing the crane yard; blue can cut ahead.
    wall(30,32,2,10),wall(21,18,15,2),wall(39,38,2,15),
    wall(48,12,2,10),wall(51,38,12,2),wall(62,10,2,10),
    wall(72,42,2,7),wall(85,44,7,2),
    wall(10,18,4,9),wall(19,33,4,3),wall(32,55,7,3),
    wall(40,7,5,3),wall(40,20,3,4),wall(47,33,5,2),
    wall(63,35,4,3),wall(77,31,6,3),wall(51,48,3,5),
    wall(14,7,8,2),wall(77,57,7,2),wall(89,53,2,6),wall(93,35,2,5),wall(65,46,2,4)
  ],point(21,14),path([48,57],[68,56],[79,52],[80,47.5],[79,40],[70,39],[70,27],
    [55,27],[44,30],[37,26],[39,16],[29,14],[21,14]),
  [pack('wharf',12,5,1),pack('pier',67,31,1),pack('crane',85,53,2)],
  {left:point(18,16),right:point(83,49)},{
    red:{
      direct:[path([41,56],[48,57]),path([34,48],[49,43],[67,40]),path([34,47],[27,41],[27,26],[34,15])],
      left:[path([43,51],[50,53]),path([25,41],[27,27],[40,29],[55,27]),path([4,32],[3,13],[10,5],[20,13])],
      right:[path([46,61],[66,61],[75,54]),path([56,59],[81,52],[84,39],[68,36]),path([31,48],[48,44],[45,26],[39,16])]
    },
    blue:{
      direct:[path([84,36],[80,49],[70,55]),path([66,17],[69,29]),path([66,15],[53,11],[38,15])],
      left:[path([63,27],[60,47],[61,55]),path([67,7],[54,9],[54,28]),path([68,4],[49,2],[28,3],[13,4],[18,13])],
      right:[path([95,31],[98,50],[94,60],[84,54]),path([88,33],[85,40],[70,39]),path([75,32],[60,32],[40,29],[39,16])]
    }
  }),
  field('tundra-rail','苔原矿轨','escort','mine',[
    wall(23,16,2,7),wall(34,12,12,2),wall(32,41,14,2),
    wall(45,26,2,7),wall(54,47,2,9),wall(61,11,7,2),
    wall(64,32,2,9),wall(76,49,5,2),
    wall(9,20,4,7),wall(19,31,5,3),wall(32,55,6,3),
    wall(35,27,6,3),wall(43,48,3,6),wall(53,8,3,6),
    wall(58,31,3,5),wall(76,35,6,3),wall(89,51,4,7),
    wall(7,8,7,2),wall(19,6,6,2),wall(72,58,8,2),wall(88,32,6,3),wall(50,17,2,4)
  ],point(83,45),path([17,20],[16,17],[19,12],[28,12],[30,21],
    [43,21],[50,26],[51,36],[61,45],[69,45],[72,53],[78,55],[84,54],[83,45]),
  [pack('crossing',52,38,1),pack('siding',19,15,1),pack('depot',85,53,2)],
  {left:point(18,16),right:point(82,52)},{
    red:{
      direct:[path([17,29],[17,20]),path([29,39],[44,38],[51,33]),path([34,46],[49,45],[68,45])],
      left:[path([4,35],[3,12],[5,5],[16,5],[18,13]),path([22,28],[30,21],[44,21]),path([34,38],[52,37],[61,44])],
      right:[path([30,43],[28,38],[28,23],[26,12]),path([42,58],[50,56],[51,44],[54,37]),path([31,59],[44,62],[64,62],[72,54],[84,53],[85,46])]
    },
    blue:{
      direct:[path([62,16],[43,19],[26,12]),path([63,17],[52,29]),path([84,32],[86,45])],
      left:[path([68,3],[52,3],[31,2],[17,4],[17,12]),path([66,6],[47,7],[42,20]),path([70,30],[68,44])],
      right:[path([68,27],[45,23],[30,22]),path([72,30],[67,43],[57,41]),path([97,32],[98,47],[97,61],[84,61],[85,53])]
    }
  })
];

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function routeLength(route) {
  return route.slice(1).reduce((length, p, i) => length + distance(route[i], p), 0);
}
export function cartPosition(route, travel) {
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i], length = distance(a, b);
    if (travel <= length) return point(a.x + (b.x - a.x) * travel / length, a.y + (b.y - a.y) * travel / length);
    travel -= length;
  }
  return {...route.at(-1)};
}
