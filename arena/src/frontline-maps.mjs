import {frontlineRules} from './frontline-rules.mjs';

const wall = (x, y, w, h) => ({x, y, w, h});
const point = (x, y) => ({x, y});
const spawn = (x, y) => ({x, y, w: 10, h: 8});
const pack = (id, x, y, size) => {
  const {hp,respawn}=size===1?frontlineRules.healing.small:frontlineRules.healing.large;
  return {id,x,y,heal:hp,respawn};
};

// Two independent bends run along the map edges. The centre block shields
// both thresholds, while the outer baffles open onto different streets.
const blueBase = [
  wall(75, 3.5, 11, 11), wall(86, 12, 10.5, 11),
  wall(69.5, 0, 2, 14.5), wall(65, 18, 21, 2), wall(84, 14.5, 2, 3.5),
  wall(86, 26.5, 14, 2), wall(80.5, 12, 2, 21), wall(82.5, 12, 3.5, 2)
];
const bases = [...blueBase, ...blueBase.map(b => wall(100-b.x-b.w,64-b.y-b.h,b.w,b.h))];
function field(id, name, mode, palette, obstacles, target, route, packs, lanes) {
  return {id, name, mode, version: 'frontline-map-v3', palette, width: 100, height: 64,
    spawns: {red: spawn(2, 54), blue: spawn(88, 2)}, walls: [...bases, ...obstacles],
    target: {...target, r: mode === 'capture' ? 7 : 5}, route, cartRadius: 5.8,
    cartBodyRadius: 1.65, packs, lanes};
}
function court(id,name,palette,walls,target,packs,approaches){
  const lanes={left:approaches.left[0],right:approaches.right[0]};
  return {...field(id,name,'capture',palette,walls,target,[],packs,lanes),version:'frontline-map-v4',approaches};
}
export const FRONTLINE_MAPS = [
  court('salt-court','盐晶中庭','salt',[
    // The west gate opens onto a staggered court. The salt sheds separate
    // the northern loading road and the southern cistern from the gun line.
    wall(55,21,6,2), wall(68,21,10,2), wall(76,23,2,18),
    wall(55,23,2,5), wall(55,35,2,6), wall(55,40,12,2), wall(74,40,4,2),
    wall(9,8,10,3),wall(14,17,3,7),wall(22,20,16,3),wall(40,9,3,8),
    wall(43,17,9,2),wall(54,6,3,7),wall(32,3,6,3),
    wall(9,25,4,4),wall(23,29,4,7),wall(33,23,3,8),wall(44,32,3,9),wall(49,24,3,4),
    wall(33,40,8,2),wall(45,45,13,3),wall(55,51,3,7),wall(63,48,8,3),
    wall(75,54,3,6),wall(84,42,3,8),wall(89,57,7,2),wall(38,56,8,3)
  ],point(66,31),[pack('well',22,13,1),pack('salt',73,35,1),pack('cistern',80,52,2)],{
    direct:[point(38,34),point(42,29.5),point(51,31),point(59,31)],
    left:[point(20,14),point(28,8),point(37,7.5),point(45,6.5),point(48,12),point(55,15.5),point(62,16),point(64,25)],
    right:[point(79,51),point(72,46),point(70,37)]
  }),
  court('forge-lock','铸炉水闸','forge',[
    // Raised channels leave three breaks in the quay: north, west, southeast.
    wall(57,23,8,2),wall(72,23,7,2),wall(77,25,2,10),
    wall(57,25,2,6),wall(57,37,2,7),wall(59,42,20,2),
    wall(8,9,9,3),wall(19,17,3,8),wall(25,19,13,3),wall(32,6,3,8),
    wall(43,5,6,3),wall(47,13,3,10),wall(54,16,7,2),
    wall(8,25,4,4),wall(25,29,7,2),wall(30,33,3,7),wall(39,23,3,8),
    wall(46,37,3,7),wall(51,29,2,7),wall(37,44,7,3),
    wall(69,28,4,2),wall(72,26,2,2),wall(62,37,2,3),
    wall(45,53,9,3),wall(57,44,2,8),wall(57,51,16,2),wall(74,56,6,3),
    wall(83,56,7,3),wall(87,41,3,6),wall(35,58,7,3)
  ],point(68,33),[pack('gate',75,37,1),pack('valve',82,47,1),pack('kiln',23,12,2)],{
    direct:[point(36,36),point(42,33.5),point(49,26),point(55,26.5),point(55,33.5),point(61,34)],
    left:[point(22,13),point(27,16),point(39,16),point(44.5,10.8),point(54,11),point(63,14),point(63,21.5),point(68,21.5),point(68,27)],
    right:[point(81,54),point(83,46),point(81,38),point(74,38)]
  }),
  field('frost-docks', '冻港货线', 'escort', 'harbor', [
    wall(30, 32, 2, 10), wall(21, 18, 15, 2), wall(39, 38, 2, 15),
    wall(48, 12, 2, 10), wall(51, 38, 12, 2), wall(62, 10, 2, 10),
    wall(72, 42, 2, 9), wall(84, 44, 8, 2),
    wall(10, 18, 4, 9), wall(19, 33, 4, 3), wall(32, 55, 7, 3),
    wall(40, 7, 5, 3), wall(40, 20, 3, 4), wall(47, 33, 5, 2),
    wall(63, 35, 4, 3), wall(77, 31, 6, 3), wall(61, 54, 7, 3),
    wall(14, 8, 8, 2), wall(77, 56, 7, 2), wall(89, 53, 2, 6)
  ], point(21, 14), [point(77, 51), point(80, 47.5), point(79, 40), point(70, 39), point(70, 27),
    point(55, 27), point(44, 30), point(37, 26), point(39, 16), point(29, 14), point(21, 14)],
  [pack('wharf', 21, 23, 1), pack('pier', 69, 31, 1), pack('crane', 82, 53, 2)],
  {left: point(18, 16), right: point(83, 49)}),
  field('tundra-rail', '苔原矿轨', 'escort', 'mine', [
    wall(23, 16, 2, 7), wall(34, 12, 12, 2), wall(32, 41, 14, 2),
    wall(45, 26, 2, 7), wall(54, 47, 2, 9), wall(61, 11, 7, 2),
    wall(64, 32, 2, 9), wall(76, 49, 5, 2),
    wall(9, 20, 4, 7), wall(19, 31, 5, 3), wall(32, 55, 6, 3),
    wall(35, 25, 6, 3), wall(43, 48, 3, 6), wall(53, 8, 3, 6),
    wall(58, 31, 3, 5), wall(76, 35, 6, 3), wall(89, 51, 4, 7),
    wall(7, 8, 7, 2), wall(19, 6, 6, 2), wall(72, 58, 8, 2)
  ], point(83, 45), [point(17, 20), point(16, 17), point(19, 12), point(28, 12), point(30, 21),
    point(43, 21), point(50, 26), point(51, 36), point(61, 45), point(69, 45),
    point(72, 53), point(78, 55), point(84, 54), point(83, 45)],
  [pack('crossing', 52, 38, 1), pack('siding', 19, 15, 1), pack('depot', 85, 53, 2)],
  {left: point(18, 16), right: point(82, 52)})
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
