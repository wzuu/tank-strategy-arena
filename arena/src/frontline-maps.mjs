import {frontlineRules} from './frontline-rules.mjs';

const wall = (x, y, w, h) => ({x, y, w, h});
const point = (x, y) => ({x, y});
const spawn = (x, y) => ({x, y, w: 10, h: 8});
const pack = (id, x, y, size) => {
  const {hp,respawn}=size===1?frontlineRules.healing.small:frontlineRules.healing.large;
  return {id,x,y,heal:hp,respawn};
};

// Both bases open into a dogleg. The return trip to the point runs around
// two screens; no segment from an invulnerable position faces the street.
const blueBase = [
  wall(84, 0, 2, 34), wall(85, 12, 9, 22), wall(98.5, 12, 1.5, 22),
  wall(69, 32, 18, 2), wall(69, 38, 31, 2)
];
const bases = [...blueBase, ...blueBase.map(b => wall(100-b.x-b.w,64-b.y-b.h,b.w,b.h))];
function field(id, name, mode, palette, obstacles, target, route, packs, lanes) {
  return {id, name, mode, version: 'frontline-map-v1', palette, width: 100, height: 64,
    spawns: {red: spawn(2, 54), blue: spawn(88, 2)}, walls: [...bases, ...obstacles],
    target: {...target, r: mode === 'capture' ? 7 : 5}, route, cartRadius: 5.8,
    cartBodyRadius: 1.65, packs, lanes};
}
export const FRONTLINE_MAPS = [
  field('salt-court', '盐晶中庭', 'capture', 'salt', [
    wall(25, 20, 19, 2), wall(35, 35, 2, 15), wall(47, 7, 2, 13),
    wall(49, 38, 12, 2), wall(59, 20, 2, 9), wall(76, 48, 10, 2),
    wall(67, 49, 13, 2), wall(73, 19, 1.8, 1.8)
  ], point(71, 22), [], [pack('well', 56, 33, 1), pack('salt', 78, 28, 1), pack('cistern', 48, 55, 2)],
  {left: point(36, 12), right: point(63, 53)}),
  field('forge-lock', '铸炉水闸', 'capture', 'forge', [
    wall(26, 34, 14, 2), wall(30, 9, 2, 15), wall(44, 21, 13, 2),
    wall(46, 38, 2, 13), wall(57, 30, 5, 2), wall(69, 8, 2, 11),
    wall(75, 42, 2, 10), wall(68, 24, 1.8, 1.8), wall(75, 28, 1.8, 1.8)
  ], point(71.5, 26), [], [pack('gate', 63, 24, 1), pack('valve', 82, 31, 1), pack('kiln', 34, 44, 2)],
  {left: point(46, 12), right: point(58, 46)}),
  field('frost-docks', '冻港货线', 'escort', 'harbor', [
    wall(30, 32, 2, 10), wall(21, 18, 15, 2), wall(39, 38, 2, 15),
    wall(48, 12, 2, 10), wall(51, 38, 12, 2), wall(62, 10, 2, 10),
    wall(74, 42, 2, 10), wall(82, 44, 10, 2)
  ], point(75, 23), [point(24, 46), point(35, 46), point(35, 30), point(54, 30), point(54, 25), point(70, 25), point(75, 23)],
  [pack('wharf', 43, 27, 1), pack('pier', 68, 31, 1), pack('crane', 54, 50, 2)],
  {left: point(42, 15), right: point(66, 46)}),
  field('tundra-rail', '苔原矿轨', 'escort', 'mine', [
    wall(23, 8, 2, 11), wall(34, 12, 12, 2), wall(32, 41, 14, 2),
    wall(46, 25, 2, 8), wall(55, 44, 2, 12), wall(61, 14, 11, 2),
    wall(64, 32, 2, 11), wall(77, 49, 10, 2)
  ], point(76, 24), [point(25, 47), point(29, 36), point(49, 36), point(55, 23), point(67, 23), point(73, 28), point(76, 24)],
  [pack('crossing', 52, 38, 1), pack('siding', 63, 26, 1), pack('depot', 39, 52, 2)],
  {left: point(46, 17), right: point(61, 51)})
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
