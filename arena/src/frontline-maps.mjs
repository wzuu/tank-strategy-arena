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
export const FRONTLINE_MAPS = [
  field('salt-court', '盐晶中庭', 'capture', 'salt', [
    wall(25, 20, 19, 2), wall(35, 35, 2, 11), wall(47, 7, 2, 13),
    wall(49, 38, 12, 2), wall(59, 20, 2, 9), wall(76, 48, 10, 2),
    wall(67, 49, 13, 2), wall(74, 24, 1.8, 1.8),
    wall(9, 20, 3, 9), wall(18, 30, 7, 3), wall(33, 54, 6, 3),
    wall(37, 57, 9, 3), wall(49, 27, 4, 5), wall(54, 4, 8, 3),
    wall(66, 35, 4, 6), wall(81, 34, 3, 6), wall(88, 54, 4, 6),
    wall(7, 9, 9, 2), wall(18, 15, 3, 6), wall(77, 56, 7, 2)
  ], point(71, 27.5), [], [pack('well', 21, 12, 1), pack('salt', 78, 28, 1), pack('cistern', 78, 53, 2)],
  {left: point(22, 14), right: point(82, 52)}),
  field('forge-lock', '铸炉水闸', 'capture', 'forge', [
    wall(26, 34, 14, 2), wall(30, 9, 2, 15), wall(44, 21, 13, 2),
    wall(46, 38, 2, 13), wall(57, 30, 5, 2), wall(60, 6, 2, 11),
    wall(75, 42, 2, 10), wall(68, 24, 1.8, 1.8), wall(75, 28, 1.8, 1.8),
    wall(10, 15, 6, 4), wall(18, 26, 3, 7), wall(34, 54, 5, 3),
    wall(39, 55, 8, 3), wall(49, 7, 3, 6), wall(50, 28, 3, 5),
    wall(63, 40, 3, 7), wall(81, 36, 5, 3), wall(87, 54, 6, 3),
    wall(7, 8, 7, 2), wall(22, 13, 3, 6), wall(76, 54, 6, 2)
  ], point(71.5, 27.5), [], [pack('gate', 63, 24, 1), pack('valve', 82, 50, 1), pack('kiln', 17, 12, 2)],
  {left: point(19, 14), right: point(82, 48)}),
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
