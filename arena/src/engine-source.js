/**
 * ============================================================================
 * TANK TROUBLE 2 - AI 混战锦标赛进阶版
 * 核心升级：
 * 1. 100vw x 100vh 无滚动条布局 + 横屏全屏自适应（原生 Fullscreen + 竖屏 90° 旋转回退）
 * 2. 可折叠悬浮工具栏（Floating Action Dock）+ 居中配置弹窗（打开时自动暂停）
 * 3. 刚体坦克防重叠物理（两两圆碰撞 + 3 次迭代推开 + 紧接墙壁修正）
 * 4. 前瞻式弹道危险场检测（预测 0.85s 含反弹弹道，严格禁止坦克自杀式撞向子弹）
 * ============================================================================
 */

// ==================== 1. 常量与预设配置 ====================
const WALL_THICK = 6;
const WALL_HALF = WALL_THICK / 2;
const TANK_RADIUS = 13;
const BULLET_RADIUS = 3.2;
const TANK_ROT_SPEED = 3.3; // rad/s
const FIXED_DT = 1 / 60;
const SELF_IMMUNITY_TIME = 0.15; // 发射后 0.15s 内免疫自身碰撞
// 倍速档位（单一数据源：按钮文案与倍速值永远同步）
const SPEED_OPTIONS = [
  { label: '1x',   value: 1 },
  { label: '1.5x', value: 1.5 },
  { label: '2x',   value: 2 },
  { label: '3x',   value: 3 }
];
// --- 极限闪避聚焦特效：默认参数（可在「规则」弹窗里调整）---
// focusWindow 是近弹连续来袭的滚动判定窗口。
const DODGE_FOCUS_DEFAULTS = {
  focusWindow: 1.5,
  focusCount: 2,         // 同一段弹幕中最少独立走位数
  focusCooldown: 12,     // 秒：同一坦克两次聚焦的冷却
  focusGlobalGap: 5,     // 秒：全局两次聚焦的最小间隔（同一时刻只聚焦一辆）
  focusDuration: 2.0,    // 秒：聚焦持续时长
  focusSlowmo: 0.45      // 聚焦期间的时间流速（慢镜头）
};
// 运行期生效值（由 activeRules 派生，改规则时同步）
let focusCfg = { ...DODGE_FOCUS_DEFAULTS };

const WEAPON_TYPES = ['shotgun', 'laser', 'missile', 'gatling'];

const MAZE_SIZES = {
  '9x6':  { cols: 9,  rows: 6, cellSize: 88, label: '9×6' },
  '11x7': { cols: 11, rows: 7, cellSize: 76, label: '11×7' },
  '13x8': { cols: 13, rows: 8, cellSize: 66, label: '13×8' }
};

const STRATEGY_PRESETS = {
  balanced: { name: '默认均衡', fireDesire: 55, dodgeWeight: 75, itemPriority: 55 },
  berserk:  { name: '开火狂人', fireDesire: 95, dodgeWeight: 55, itemPriority: 45 },
  evasive:  { name: '极速躲避', fireDesire: 40, dodgeWeight: 100, itemPriority: 60 },
  looter:   { name: '道具优先', fireDesire: 50, dodgeWeight: 78, itemPriority: 98 },
  custom:   { name: '自定义',   fireDesire: 55, dodgeWeight: 75, itemPriority: 55 }
};

const RULE_PRESETS = {
  tactical: {
    mazeSize: '11x7',
    tankSpeed: 105,
    bulletSpeed: 175,
    fireCooldown: 1.1,
    spawnShield: 1.5,
    bulletLife: 8.0,
    maxBullets: 4,
    powerupInterval: 6.5,
    maxRounds: 100,
    allowSelfDamage: true,
    ...DODGE_FOCUS_DEFAULTS
  },
  classic: {
    mazeSize: '11x7',
    tankSpeed: 125,
    bulletSpeed: 215,
    fireCooldown: 0.7,
    spawnShield: 1.0,
    bulletLife: 8.0,
    maxBullets: 5,
    powerupInterval: 5.0,
    maxRounds: 100,
    allowSelfDamage: true,
    ...DODGE_FOCUS_DEFAULTS
  },
  blitz: {
    mazeSize: '9x6',
    tankSpeed: 150,
    bulletSpeed: 255,
    fireCooldown: 0.4,
    spawnShield: 0.5,
    bulletLife: 6.5,
    maxBullets: 6,
    powerupInterval: 3.0,
    maxRounds: 100,
    allowSelfDamage: true,
    ...DODGE_FOCUS_DEFAULTS
  }
};

const INITIAL_TANKS = [
  { id: 0, name: 'Opus 5.5',      color: '#b85d3b', darkColor: '#7a3a22', preset: 'berserk',  fireDesire: 82, dodgeWeight: 62, itemPriority: 50 },
  { id: 1, name: 'Gemini v4 Hyd', color: '#6b539b', darkColor: '#423163', preset: 'looter',   fireDesire: 54, dodgeWeight: 80, itemPriority: 92 },
  { id: 2, name: '6.2 Astra',     color: '#7d858c', darkColor: '#4c5257', preset: 'evasive',  fireDesire: 48, dodgeWeight: 100, itemPriority: 58 },
  { id: 3, name: 'DeepSeek 4.1f', color: '#2b59c3', darkColor: '#1a387d', preset: 'balanced', fireDesire: 68, dodgeWeight: 78, itemPriority: 52 },
  { id: 4, name: 'Grok 4.7',      color: '#27272a', darkColor: '#09090b', preset: 'balanced', fireDesire: 65, dodgeWeight: 82, itemPriority: 64 },
  { id: 5, name: 'DouBao 2.1',    color: '#d64b75', darkColor: '#8f2948', preset: 'evasive',  fireDesire: 44, dodgeWeight: 98, itemPriority: 70 },
  { id: 6, name: 'Qwen3.8',       color: '#087e8b', darkColor: '#084c57', preset: 'balanced', fireDesire: 60, dodgeWeight: 83, itemPriority: 58 },
  { id: 7, name: 'Kimi-K3',       color: '#a36a19', darkColor: '#633e0d', preset: 'evasive',  fireDesire: 46, dodgeWeight: 97, itemPriority: 65 }
];

// ==================== 2. 全局状态 ====================
const isDodgePreview = typeof document === 'undefined';
const gameScript = isDodgePreview ? null : document.currentScript;
const appShell = isDodgePreview ? null : document.getElementById('appShell');
const stageContainer = isDodgePreview ? null : document.getElementById('stageContainer');
const canvasWrapper = isDodgePreview ? null : document.getElementById('canvasWrapper');
const canvas = isDodgePreview ? null : document.getElementById('gameCanvas');
const ctx = canvas?.getContext('2d');

let activeRules = { ...RULE_PRESETS.tactical };
let pendingRules = { ...RULE_PRESETS.tactical };

let mazeDim = {
  cols: 11, rows: 7, cellSize: 76,
  virtualW: 11 * 76, virtualH: 7 * 76
};

const TANK_ROSTER_KEY = 'tank-trouble.roster.v1';
const ASTRA_TANK_ID = 2; // 迁移早期保存的 Astra 策略名称
const MAX_ROUND_TANKS = Math.min(...Object.values(MAZE_SIZES).map(size => size.cols * size.rows));
let tankRoster = [];
let nextTankId = INITIAL_TANKS.length;
let strategyRevision = 0;

let gameState = {
  phase: 'waiting', // 'waiting' | 'playing' | 'ending' | 'finished' | 'replay'
  roundNumber: 1,
  completedRounds: 0,
  mazeId: 100 + Math.floor(Math.random() * 899),
  roundTime: 0,
  speedIndex: 0,
  speedMultiplier: 1.0,
  paused: false,
  autoPausedByModal: false,
  playerTankId: null, // null 表示全部由 AI 控制
  endingTimer: 0,
  powerupSpawnTimer: 4.5,
  physicsTickCount: 0,
  gameplaySeed: 0,
  nextProjectileId: 0,
  isFullscreen: false,

  grid: [],
  walls: [],
  tanks: [],
  bullets: [],
  powerups: [],
  particles: [],
  lasers: [],
  bulletTrajectories: [], // 每帧缓存的前瞻弹道预测
  dodgeFocus: null,       // 极限闪避聚焦特效状态
  lastFocusAt: -999,      // 上一次聚焦的时间（全局间隔控制）

  seasonStats: new Map(),
  roundSummary: null
};

let replayState = {
  hasRecording: false,
  mazeSnapshot: null,
  frames: [],
  index: 0,
  playing: false,
  speed: 1.0,
  returnPhase: 'finished'
};

const keys = {
  up: false, down: false, left: false, right: false,
  fire: false, fireJustPressed: false
};

// ==================== 3. 工具函数 ====================
const STACK_MQ = !isDodgePreview && window.matchMedia('(max-width: 760px), (max-aspect-ratio: 1/1) and (max-width: 1000px)');
const CANVAS_BORDER = 3;

function getTankSVG(color, darkColor, isDead = false, sizeClass = 'tk') {
  const fill = isDead ? '#b4b4bc' : color;
  const dark = isDead ? '#8e8e96' : darkColor;
  const opacity = isDead ? '0.52' : '1';
  return `
    <svg viewBox="0 0 46 24" class="${sizeClass}" style="opacity:${opacity}">
      <rect x="2" y="6.5" width="16" height="3.5" rx="1" fill="${dark}" stroke="#111" stroke-width="1"/>
      <path d="M16 4.5 L28 4.5 L31 11 L14 11 Z" fill="${fill}" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M9 10.5 L36 10.5 L40 15.5 L6 15.5 Z" fill="${fill}" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/>
      <rect x="6" y="15" width="34" height="6" rx="3" fill="#27272a" stroke="#111" stroke-width="1.2"/>
      <circle cx="11" cy="18" r="1.4" fill="#d4d4d8"/>
      <circle cx="17" cy="18" r="1.4" fill="#d4d4d8"/>
      <circle cx="23" cy="18" r="1.4" fill="#d4d4d8"/>
      <circle cx="29" cy="18" r="1.4" fill="#d4d4d8"/>
      <circle cx="35" cy="18" r="1.4" fill="#d4d4d8"/>
    </svg>
  `;
}

function getStrategyLabel(preset) {
  if (preset === 'plugin') return '超级 AI';
  return (STRATEGY_PRESETS[preset] && STRATEGY_PRESETS[preset].name) || '自定义';
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

function formatTimePadded(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

function getWeaponLabel(w) {
  if (w === 'shotgun') return '散弹';
  if (w === 'laser') return '激光';
  if (w === 'missile') return '追踪弹';
  if (w === 'gatling') return '机枪';
  return '';
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function closestPointOnSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: x1, y: y1 };
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return { x: x1 + t * dx, y: y1 + t * dy };
}

function raySegmentIntersect(ox, oy, dx, dy, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const denom = dx * vy - dy * vx;
  if (Math.abs(denom) < 1e-8) return null;
  const qpx = x1 - ox;
  const qpy = y1 - oy;
  const t = (qpx * vy - qpy * vx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;
  if (t > 0.001 && u >= 0 && u <= 1) {
    let nx = -vy;
    let ny = vx;
    const nLen = Math.hypot(nx, ny);
    nx /= nLen;
    ny /= nLen;
    if (nx * dx + ny * dy > 0) {
      nx = -nx;
      ny = -ny;
    }
    return { t, x: ox + dx * t, y: oy + dy * t, nx, ny };
  }
  return null;
}

function rayCircleIntersect(ox, oy, dx, dy, cx, cy, r) {
  const fx = ox - cx;
  const fy = oy - cy;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  let disc = b * b - 4 * c;
  if (disc < 0) return null;
  disc = Math.sqrt(disc);
  const t1 = (-b - disc) / 2;
  const t2 = (-b + disc) / 2;
  if (t1 > 0.001) return t1;
  if (t2 > 0.001) return t2;
  return null;
}

function castRay(ox, oy, angle, maxDist, maxBounces, shooterId, checkTanks = true) {
  let x = ox, y = oy;
  let dx = Math.cos(angle), dy = Math.sin(angle);
  let remaining = maxDist;
  const points = [{ x, y }];
  let hitTank = null;
  let hitSelf = false;
  let totalDist = 0;

  for (let b = 0; b <= maxBounces; b++) {
    let closestWall = null;
    let minWallT = remaining;

    for (const w of gameState.walls) {
      const hit = raySegmentIntersect(x, y, dx, dy, w.x1, w.y1, w.x2, w.y2);
      if (hit && hit.t < minWallT) {
        minWallT = hit.t;
        closestWall = hit;
      }
    }

    if (checkTanks) {
      let minTankT = minWallT;
      let candidateTank = null;
      for (const tank of gameState.tanks) {
        if (!tank.alive) continue;
        if (b === 0 && tank.id === shooterId) continue;
        const tHit = rayCircleIntersect(x, y, dx, dy, tank.x, tank.y, TANK_RADIUS + 2);
        if (tHit !== null && tHit < minTankT) {
          minTankT = tHit;
          candidateTank = tank;
        }
      }
      if (candidateTank) {
        points.push({ x: x + dx * minTankT, y: y + dy * minTankT });
        totalDist += minTankT;
        if (candidateTank.id === shooterId) hitSelf = true;
        else hitTank = candidateTank;
        break;
      }
    }

    if (closestWall) {
      points.push({ x: closestWall.x, y: closestWall.y });
      remaining -= closestWall.t;
      totalDist += closestWall.t;
      const dot = dx * closestWall.nx + dy * closestWall.ny;
      dx -= 2 * dot * closestWall.nx;
      dy -= 2 * dot * closestWall.ny;
      x = closestWall.x + closestWall.nx * 0.5;
      y = closestWall.y + closestWall.ny * 0.5;
    } else {
      points.push({ x: x + dx * remaining, y: y + dy * remaining });
      totalDist += remaining;
      break;
    }
  }

  return { points, hitTank, hitSelf, totalDist };
}

// ==================== 4. 迷宫生成、画布自适应与横屏全屏 ====================
function applyLayoutMode() {
  document.documentElement.dataset.stacked = STACK_MQ.matches ? 'true' : 'false';
}

function resizeCanvas() {
  const isReplay = gameState.phase === 'replay' && replayState.mazeSnapshot;
  const dim = isReplay ? replayState.mazeSnapshot : mazeDim;
  const B = CANVAS_BORDER;
  const stacked = STACK_MQ.matches;

  // 堆叠模式：宽度由容器决定，高度按比例推导（上限为视口高度的 56%）
  const maxW = Math.max(100, stageContainer.clientWidth - 12 - B * 2);
  const maxH = stacked
    ? Math.max(120, window.innerHeight * 0.56)
    : Math.max(100, stageContainer.clientHeight - 12 - B * 2);
  const aspect = dim.virtualW / dim.virtualH;

  let w = maxW;
  let h = w / aspect;
  if (h > maxH) { h = maxH; w = h * aspect; }
  w = Math.floor(w);
  h = Math.floor(h);

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  canvasWrapper.style.width = `${w + B * 2}px`;
  canvasWrapper.style.height = `${h + B * 2}px`;
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
}

function isFullscreenNow() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

function syncFullscreenUI() {
  const on = isFullscreenNow();
  gameState.isFullscreen = on;
  const btn = document.getElementById('dockBtnFullscreen');
  setBtn(btn, on ? 'shrink' : 'expand', on ? '退出全屏' : '全屏');
  btn.classList.toggle('active', on);
  resizeCanvas();
}

async function toggleFullscreen() {
  const el = document.documentElement;
  try {
    if (!isFullscreenNow()) {
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (_) {}
    } else {
      try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (_) {}
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
  } catch (_) { /* 浏览器不支持或被拒绝：保持原布局 */ }
  syncFullscreenUI();
}


function generateMaze() {
  const cfg = MAZE_SIZES[activeRules.mazeSize] || MAZE_SIZES['11x7'];
  mazeDim = {
    cols: cfg.cols,
    rows: cfg.rows,
    cellSize: cfg.cellSize,
    virtualW: cfg.cols * cfg.cellSize,
    virtualH: cfg.rows * cfg.cellSize
  };
  gameState.mazeId = 100 + Math.floor(Math.random() * 899);

  const { cols, rows, cellSize, virtualW, virtualH } = mazeDim;
  const grid = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      row.push({ r, c, visited: false, walls: { top: true, right: true, bottom: true, left: true } });
    }
    grid.push(row);
  }

  // DFS 生成连通迷宫
  const stack = [];
  const startR = Math.floor(Math.random() * rows);
  const startC = Math.floor(Math.random() * cols);
  grid[startR][startC].visited = true;
  stack.push(grid[startR][startC]);

  const dirs = [
    { dr: -1, dc: 0, w1: 'top', w2: 'bottom' },
    { dr: 0, dc: 1, w1: 'right', w2: 'left' },
    { dr: 1, dc: 0, w1: 'bottom', w2: 'top' },
    { dr: 0, dc: -1, w1: 'left', w2: 'right' }
  ];

  while (stack.length > 0) {
    const curr = stack[stack.length - 1];
    const neighbors = [];
    for (const d of dirs) {
      const nr = curr.r + d.dr;
      const nc = curr.c + d.dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !grid[nr][nc].visited) {
        neighbors.push({ cell: grid[nr][nc], d });
      }
    }
    if (neighbors.length > 0) {
      const pick = neighbors[Math.floor(Math.random() * neighbors.length)];
      curr.walls[pick.d.w1] = false;
      pick.cell.walls[pick.d.w2] = false;
      pick.cell.visited = true;
      stack.push(pick.cell);
    } else {
      stack.pop();
    }
  }

  // 随机打通 22% 内部墙体增加战术环路
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c < cols - 1 && grid[r][c].walls.right && Math.random() < 0.22) {
        grid[r][c].walls.right = false;
        grid[r][c + 1].walls.left = false;
      }
      if (r < rows - 1 && grid[r][c].walls.bottom && Math.random() < 0.22) {
        grid[r][c].walls.bottom = false;
        grid[r + 1][c].walls.top = false;
      }
    }
  }

  const walls = [
    { x1: 0, y1: 0, x2: virtualW, y2: 0 },
    { x1: 0, y1: virtualH, x2: virtualW, y2: virtualH },
    { x1: 0, y1: 0, x2: 0, y2: virtualH },
    { x1: virtualW, y1: 0, x2: virtualW, y2: virtualH }
  ];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cellSize;
      const y = r * cellSize;
      if (c < cols - 1 && grid[r][c].walls.right) {
        walls.push({ x1: x + cellSize, y1: y, x2: x + cellSize, y2: y + cellSize });
      }
      if (r < rows - 1 && grid[r][c].walls.bottom) {
        walls.push({ x1: x, y1: y + cellSize, x2: x + cellSize, y2: y + cellSize });
      }
    }
  }

  gameState.grid = grid;
  gameState.walls = walls;
  resizeCanvas();
}

function pickSpreadSpawnCells(count) {
  const { cols, rows } = mazeDim;
  const all = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) all.push({ r, c });
  }
  const chosen = [all[Math.floor(Math.random() * all.length)]];

  while (chosen.length < count) {
    let bestCell = null;
    let bestMinDist = -1;
    for (const cell of all) {
      if (chosen.some(p => p.r === cell.r && p.c === cell.c)) continue;
      let minDist = Infinity;
      for (const p of chosen) {
        const d = Math.hypot(cell.r - p.r, cell.c - p.c);
        if (d < minDist) minDist = d;
      }
      const score = minDist + Math.random() * 0.25;
      if (score > bestMinDist) {
        bestMinDist = score;
        bestCell = cell;
      }
    }
    chosen.push(bestCell);
  }

  for (let i = chosen.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
  }
  return chosen;
}

// ==================== 5. BFS 迷宫寻路 ====================
function findNextCellBFS(startR, startC, targetR, targetC) {
  const { rows, cols } = mazeDim;
  if (startR === targetR && startC === targetC) return null;

  const visited = Array.from({ length: rows }, () => Array(cols).fill(false));
  const parent = Array.from({ length: rows }, () => Array(cols).fill(null));
  const queue = [{ r: startR, c: startC }];
  visited[startR][startC] = true;

  const dirs = [
    { dr: -1, dc: 0, wall: 'top' },
    { dr: 0, dc: 1, wall: 'right' },
    { dr: 1, dc: 0, wall: 'bottom' },
    { dr: 0, dc: -1, wall: 'left' }
  ];

  let found = false;
  while (queue.length > 0) {
    const curr = queue.shift();
    if (curr.r === targetR && curr.c === targetC) {
      found = true;
      break;
    }
    const cell = gameState.grid[curr.r][curr.c];
    for (const d of dirs) {
      if (!cell.walls[d.wall]) {
        const nr = curr.r + d.dr;
        const nc = curr.c + d.dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && !visited[nr][nc]) {
          visited[nr][nc] = true;
          parent[nr][nc] = curr;
          queue.push({ r: nr, c: nc });
        }
      }
    }
  }

  if (!found) return null;
  let step = { r: targetR, c: targetC };
  let dist = 0;
  while (parent[step.r][step.c] && !(parent[step.r][step.c].r === startR && parent[step.r][step.c].c === startC)) {
    step = parent[step.r][step.c];
    dist++;
  }
  return { r: step.r, c: step.c, dist: dist + 1 };
}

// ==================== 6. 回合生命周期 ====================
function getRoundTank(id) {
  return gameState.tanks.find(tank => tank.id === id);
}

function setPlayerTank(id) {
  gameState.playerTankId = id;
  for (const key of Object.keys(keys)) keys[key] = false;
}

function prepareRound(keepMaze = false) {
  activeRules = { ...pendingRules };
  if (!keepMaze) generateMaze();

  gameState.phase = 'waiting';
  gameState.roundTime = 0;
  gameState.paused = false;
  gameState.autoPausedByModal = false;
  gameState.endingTimer = 0;
  gameState.physicsTickCount = 0;
  gameState.gameplaySeed = Math.floor(Math.random() * 0x100000000) || 1;
  gameState.nextProjectileId = 0;
  gameState.lastFocusAt = -999;
  resetDodgePreview();
  gameState.bullets = [];
  gameState.powerups = [];
  gameState.particles = [];
  gameState.lasers = [];
  gameState.bulletTrajectories = [];
  gameState.dodgeFocus = null;
  gameState.powerupSpawnTimer = Math.max(2.0, activeRules.powerupInterval * 0.7);

  const participants = tankRoster.filter(tank => tank.enabled);
  const spawns = pickSpreadSpawnCells(participants.length);
  const { cellSize } = mazeDim;

  const previousStats = gameState.seasonStats;
  gameState.seasonStats = new Map(tankRoster.map(cfg => {
    const previous = previousStats.get(cfg.id);
    return [cfg.id, {...cfg, wins: previous?.wins ?? 0, kills: previous?.kills ?? 0}];
  }));

  gameState.tanks = participants.map((cfg, index) => {
    const cell = spawns[index];
    const sx = cell.c * cellSize + cellSize / 2;
    const sy = cell.r * cellSize + cellSize / 2;
    return {
      id: cfg.id,
      name: cfg.name,
      color: cfg.color,
      darkColor: cfg.darkColor,
      strategy: roundTankStrategy(cfg),
      x: sx,
      y: sy,
      angle: Math.random() * Math.PI * 2,
      alive: true,
      shieldTimer: activeRules.spawnShield,
      weapon: null,
      gatlingLeft: 0,
      gatlingTimer: 0,
      fireTimer: 0.35,
      roundKills: 0,
      shotsFired: 0,
      itemsPicked: 0,
      survivalTime: 0,
      deathReason: '',
      aiState: {
        repathTimer: Math.random() * 0.25,
        targetCell: null,
        stuckTimer: 0,
        lastX: sx,
        lastY: sy,
        unstuckMode: 0,
        unstuckDir: 1,
        aimScanOffset: Math.random() * Math.PI * 2,
        dodgeHold: 0,
        dodgeMove: 0,
        dodgeTurn: 0,
        lastFocusAt: -999,
        motionTrail: []
      }
    };
  });

  setPlayerTank(getRoundTank(gameState.playerTankId) ? gameState.playerTankId : null);
  document.getElementById('waitingRoster').textContent = `${participants.length} 辆坦克已部署，可在工具栏调整出战名单`;

  // 出生后再做一次刚体分离+墙体修正，确保零重叠与安全墙距
  resolveAllTankCollisions();

  document.getElementById('timerDisplay').textContent = '0:00.0';
  document.getElementById('waitingTitle').textContent = `第 ${gameState.roundNumber} 局 已就绪`;
  document.getElementById('waitingOverlay').classList.remove('hidden');
  document.getElementById('shieldToast').classList.add('hidden');
  updateDockPlayButton();
  updateUI();
}

function beginBattle() {
  replayState.frames = [];
  replayState.hasRecording = false;
  replayOverflowWarned = false;
  replayState.mazeSnapshot = {
    ...mazeDim,
    walls: gameState.walls.map(w => ({ ...w }))
  };

  gameState.phase = 'playing';
  gameState.paused = false;
  gameState.autoPausedByModal = false;

  document.getElementById('waitingOverlay').classList.add('hidden');
  document.getElementById('summaryModal').classList.add('hidden');
  document.getElementById('dockBtnReplay').disabled = true;

  recordReplayFrame();
  updateDockPlayButton();
  updateUI();
}

function prepareNextRound() {
  document.getElementById('summaryModal').classList.add('hidden');
  if (gameState.phase === 'replay') exitReplayMode(true); // 残留的结算弹窗随新一局一起关闭
  if (gameState.roundNumber < activeRules.maxRounds) {
    gameState.roundNumber += 1;
    prepareRound();
  } else {
    resetSeason();
  }
}

function resetSeason() {
  if (gameState.phase === 'replay') exitReplayMode(false); // 先拆回放浮层，下面再统一清弹窗
  closeAllModals(false);
  lastFrameTime = 0;
  gameState.roundNumber = 1;
  gameState.completedRounds = 0;
  gameState.roundSummary = null;
  replayState.hasRecording = false;
  replayState.frames = [];
  document.getElementById('dockBtnReplay').disabled = true;

  gameState.seasonStats.clear();
  prepareRound();
}

// ==================== 7. 刚体碰撞系统（严禁坦克重叠 + 防挤入墙体） ====================
function resolveTankWallCollision(tank) {
  const minDist = TANK_RADIUS + WALL_HALF;
  for (let iter = 0; iter < 3; iter++) {
    for (const w of gameState.walls) {
      const cp = closestPointOnSegment(tank.x, tank.y, w.x1, w.y1, w.x2, w.y2);
      const dx = tank.x - cp.x;
      const dy = tank.y - cp.y;
      const dist = Math.hypot(dx, dy);
      if (dist < minDist) {
        if (dist > 0.0001) {
          const push = minDist - dist;
          tank.x += (dx / dist) * push;
          tank.y += (dy / dist) * push;
        } else {
          tank.x += 1;
        }
      }
    }
  }
  tank.x = Math.max(minDist, Math.min(mazeDim.virtualW - minDist, tank.x));
  tank.y = Math.max(minDist, Math.min(mazeDim.virtualH - minDist, tank.y));
}

/**
 * 刚体坦克两两防重叠分离（3次迭代 + 每次紧接墙体碰撞修正）
 */
function resolveAllTankCollisions() {
  const minTankDist = TANK_RADIUS * 2 + 2;
  const tanks = gameState.tanks;

  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < tanks.length; i++) {
      const a = tanks[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < tanks.length; j++) {
        const b = tanks[j];
        if (!b.alive) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        if (dist < minTankDist) {
          if (dist < 0.0001) {
            const ang = (i * 1.1 + j * 2.3) % (Math.PI * 2);
            dx = Math.cos(ang);
            dy = Math.sin(ang);
            dist = 1;
          }
          const overlap = (minTankDist - dist) * 0.5;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
        }
      }
    }
    // 每次分离后立刻进行墙壁修正，防止被挤进墙体或卡死墙角
    for (const t of tanks) {
      if (t.alive) resolveTankWallCollision(t);
    }
  }
}

// ==================== 8. 前瞻式弹道预测系统（彻底杜绝坦克撞向子弹） ====================
/**
 * 预测所有在场子弹未来的飞行轨迹（包含最多 3 次墙面反弹）。
 *
 * horizon 必须 ≥ 躲避前瞻时长，否则 AI 看不到"还在远处、但马上要飞过来"的子弹。
 * 旧版固定 0.85s：子弹 175px/s 只能预测 149px，而交战距离常达 400px+，
 * 结果 AI 直到子弹贴脸才第一次感知到威胁，此时任何动作都已无解。
 */
const TRAJECTORY_HORIZON = 2.4;   // 秒：175px/s × 2.4s ≈ 420px 视野

function buildBulletTrajectories() {
  const horizon = TRAJECTORY_HORIZON;
  const trajectories = [];

  for (const b of gameState.bullets) {
    const spd = Math.hypot(b.vx, b.vy);
    if (spd < 1) continue;

    let remTime = Math.min(horizon, b.life);
    let x = b.x, y = b.y;
    let dx = b.vx / spd, dy = b.vy / spd;
    let tCursor = 0;
    const segments = [];

    for (let bounce = 0; bounce <= 3 && remTime > 0.01; bounce++) {
      const maxDist = spd * remTime;
      let closestWall = null;
      let minT = maxDist;

      for (const w of gameState.walls) {
        const hit = raySegmentIntersect(x, y, dx, dy, w.x1, w.y1, w.x2, w.y2);
        if (hit && hit.t < minT) {
          minT = hit.t;
          closestWall = hit;
        }
      }

      const segDt = minT / spd;
      const ex = x + dx * minT;
      const ey = y + dy * minT;

      segments.push({
        x1: x, y1: y, x2: ex, y2: ey,
        tStart: tCursor, tEnd: tCursor + segDt,
        dx, dy, spd
      });

      tCursor += segDt;
      remTime -= segDt;

      if (closestWall) {
        const dot = dx * closestWall.nx + dy * closestWall.ny;
        dx -= 2 * dot * closestWall.nx;
        dy -= 2 * dot * closestWall.ny;
        x = closestWall.x + closestWall.nx * 1.2;
        y = closestWall.y + closestWall.ny * 1.2;
      } else {
        break;
      }
    }

    trajectories.push({
      id: b.dodgeId,
      ownerId: b.ownerId,
      age: b.age,
      radius: b.radius,
      x: b.x,
      y: b.y,
      vx: b.vx,
      vy: b.vy,
      segments
    });
  }

  gameState.bulletTrajectories = trajectories;
}

// ==================== 前瞻躲避参数 ====================
// 前瞻时长必须覆盖"子弹从远处飞到身边"的全程，否则 AI 只能等子弹贴脸才反应（已无解）。
// 子弹 175px/s、典型交战距离 300~500px，0.7s 只能看到 122px，远远不够。
const DODGE_LOOKAHEAD = 1.6;
const DODGE_REACTION_LOOKAHEAD = 0.42;
const DODGE_STEPS = 12;                                          // 轨迹采样步数
const DODGE_SAFE_R = TANK_RADIUS + BULLET_RADIUS + 14;           // 安全净空（含车身半径）
const DODGE_HARD_R = TANK_RADIUS + BULLET_RADIUS + 3;            // 硬危险：几乎必撞
// 提前预警半径：在这个距离上就要开始远离弹道，而不是等它飞到跟前
const DODGE_EARLY_R = 78;
// 威胁度超过这个值才认为需要躲避（0.42 对应净空约 27px，子弹再飞一会儿就要贴上）
const DODGE_TRIGGER = 0.42;

const DODGE_FOCUS_ZOOM = 1.55;       // 镜头最大放大倍率
const DODGE_TRAIL_MAX = 70;          // 残影轨迹保留点数

/**
 * 评估坦克执行候选动作后，未来 lookahead 秒内的躲避安全度。
 *
 * 三层威胁模型（旧版只有第 1 层，且判定窗口过短，导致 AI 反应太晚）：
 *   1. 命中威胁：时间同步——子弹在 t 时刻的真实位置 vs 坦克在 t 时刻的预测位置
 *   2. 逼近威胁：子弹飞行路径是否正朝坦克收拢（还没飞到，但已经瞄准了）
 *   3. 走廊威胁：坦克是否正横穿一条马上要被扫过的弹道
 *
 * 返回 { threat, minClearance, minTimeClearance, hitsWall, hitsTank, wallMargin, tti }
 *   threat: 0..1，越大越危险（1 = 几乎必撞）
 *   tti:    距离最近威胁还有多少秒（用于提前起手）
 */
function evaluateActionSafety(tank, moveCmd, turnCmd, lookahead = DODGE_LOOKAHEAD, includeCorridor = true) {
  const rotScale = Math.min(1.3, 0.65 + (activeRules.tankSpeed / 105) * 0.35);
  const steps = DODGE_STEPS;
  const stepDt = lookahead / steps;

  let px = tank.x;
  let py = tank.y;
  let ang = tank.angle;
  let minClearance = Infinity;      // 空间净空（含尚未飞到的子弹）
  let minTimeClearance = Infinity;  // 时间同步净空（真正会撞上的）
  let threat = 0;
  let hitsWall = false;
  let hitsTank = false;
  let wallMargin = Infinity;
  let tti = Infinity;               // 最近威胁的到达时间

  const minWallDist = TANK_RADIUS + WALL_HALF;

  for (let s = 1; s <= steps; s++) {
    ang = normalizeAngle(ang + turnCmd * TANK_ROT_SPEED * rotScale * stepDt);
    if (moveCmd !== 0) {
      const spd = moveCmd > 0 ? activeRules.tankSpeed : activeRules.tankSpeed * 0.72;
      px += Math.cos(ang) * spd * moveCmd * stepDt;
      py += Math.sin(ang) * spd * moveCmd * stepDt;
    }

    // 墙体碰撞预检（同时记录贴墙余量：贴墙越近，可躲避空间越小）
    for (const w of gameState.walls) {
      const cp = closestPointOnSegment(px, py, w.x1, w.y1, w.x2, w.y2);
      const d = Math.hypot(px - cp.x, py - cp.y);
      if (d - minWallDist < wallMargin) wallMargin = d - minWallDist;
      if (d < minWallDist) {
        hitsWall = true;
        if (d > 0.0001) {
          px += ((px - cp.x) / d) * (minWallDist - d);
          py += ((py - cp.y) / d) * (minWallDist - d);
        }
      }
    }

    // 其他坦克阻挡预检
    for (const other of gameState.tanks) {
      if (!other.alive || other.id === tank.id) continue;
      if (Math.hypot(px - other.x, py - other.y) < TANK_RADIUS * 2 + 2) {
        hitsTank = true;
      }
    }

    const tFuture = s * stepDt;

    for (const traj of gameState.bulletTrajectories) {
      if (traj.ownerId === tank.id) {
        if (!activeRules.allowSelfDamage) continue;
        if (traj.age + tFuture < SELF_IMMUNITY_TIME) continue;
      }

      for (const seg of traj.segments) {
        // ---- 第 1 层：时间同步命中威胁 ----
        if (tFuture >= seg.tStart && tFuture <= seg.tEnd) {
          const localT = tFuture - seg.tStart;
          const bx = seg.x1 + seg.dx * seg.spd * localT;
          const by = seg.y1 + seg.dy * seg.spd * localT;
          const dTime = Math.hypot(px - bx, py - by) - traj.radius - TANK_RADIUS;
          if (dTime < minTimeClearance) minTimeClearance = dTime;

          if (dTime < DODGE_SAFE_R) {
            const prox = 1 - Math.max(0, dTime) / DODGE_SAFE_R;
            // 越紧迫权重越高，但远期威胁仍保留足够分量，让 AI 提前起手
            const urgency = 0.5 + 0.5 / (1 + tFuture * 1.2);
            const t = prox * urgency;
            if (t > threat) { threat = t; tti = Math.min(tti, tFuture); }
          }
        }

        if (!includeCorridor) continue;

        // ---- 第 2 层：逼近威胁（子弹还没到，但飞行路径正朝我收拢）----
        // 用"弹道线段到坦克的距离"衡量：只要坦克离这条弹道走廊够近，
        // 且子弹正沿着它飞过来，就应当提前侧移让开。
        const cp = closestPointOnSegment(px, py, seg.x1, seg.y1, seg.x2, seg.y2);
        const dPath = Math.hypot(px - cp.x, py - cp.y) - traj.radius - TANK_RADIUS;
        if (dPath < minClearance) minClearance = dPath;

        if (dPath < DODGE_EARLY_R) {
          // 子弹到达该线段起点需要多久（越近越紧迫）
          const arriveT = Math.max(0, seg.tStart - traj.age);
          const prox = 1 - Math.max(0, dPath) / DODGE_EARLY_R;
          // 远期预警权重随到达时间衰减，但保底 0.28，保证"远处就开始让"
          const t = prox * (0.28 + 0.42 / (1 + arriveT * 0.8));
          if (t > threat) { threat = t; tti = Math.min(tti, arriveT); }
        }
      }
    }
  }

  return { threat, minClearance, minTimeClearance, hitsWall, hitsTank, wallMargin, tti,
           endX: px, endY: py,
           travel: Math.hypot(px - tank.x, py - tank.y) };
}

// Emergency steering is based on the time-matched incoming shot.
function evaluateDodgeReaction(tank, moveCmd, turnCmd) {
  return evaluateActionSafety(tank, moveCmd, turnCmd, DODGE_REACTION_LOOKAHEAD, false);
}

/**
 * 开火前自伤模拟：检测 0.5s 内的子弹反弹路径是否会命中自己当前或前进位置
 */
function wouldShotHitSelfSoon(tank) {
  if (!activeRules.allowSelfDamage) return false;
  // 激光是瞬时命中、不产生实弹，不存在"子弹反弹回来打到自己"
  if (tank.weapon === 'laser') return false;
  const spd = activeRules.bulletSpeed;
  const spawnDist = TANK_RADIUS + BULLET_RADIUS + 4;
  const hitRadius = TANK_RADIUS + BULLET_RADIUS + 2; // 真实命中半径（含一点余量）

  // 炮口出膛点必须落在空地里：墙体离车心太近时，子弹会生成在墙里/墙对面，
  // 既会穿墙又会立刻反弹打到自己，直接禁止开火
  const muzzleRay = castRay(tank.x, tank.y, tank.angle, spawnDist + 2, 0, tank.id, false);
  if (muzzleRay.totalDist < spawnDist + 1) return true;

  // 预计算子弹未来 0.65s 的反弹路径（与 buildBulletTrajectories 同构）
  const horizon = 0.65;
  let x = tank.x + Math.cos(tank.angle) * spawnDist;
  let y = tank.y + Math.sin(tank.angle) * spawnDist;
  let dx = Math.cos(tank.angle);
  let dy = Math.sin(tank.angle);
  let remTime = horizon;
  let tCursor = 0;
  const segments = [];

  for (let b = 0; b <= 3 && remTime > 0.01; b++) {
    let closestWall = null;
    let minT = spd * remTime;
    for (const w of gameState.walls) {
      const hit = raySegmentIntersect(x, y, dx, dy, w.x1, w.y1, w.x2, w.y2);
      if (hit && hit.t < minT) {
        minT = hit.t;
        closestWall = hit;
      }
    }

    const segDt = minT / spd;
    segments.push({
      x1: x, y1: y, x2: x + dx * minT, y2: y + dy * minT,
      dx, dy, t0: tCursor, t1: tCursor + segDt
    });

    tCursor += segDt;
    remTime -= segDt;

    if (closestWall) {
      const dot = dx * closestWall.nx + dy * closestWall.ny;
      dx -= 2 * dot * closestWall.nx;
      dy -= 2 * dot * closestWall.ny;
      x = closestWall.x + closestWall.nx * 1.2;
      y = closestWall.y + closestWall.ny * 1.2;
    } else {
      break;
    }
  }

  // 时间同步模拟：子弹与坦克同时推进，只在出膛免疫期结束后比对距离。
  // 旧实现用"坦克位置到整条弹道的最近距离"，会把出膛点本身（距车心仅 20px）
  // 和坦克正前方那条还没反弹的直线弹道判成自伤，导致 AI 永远不敢开火。
  // 同时考虑坦克继续前进/倒车的可能位置（按当前朝向的纵向速度推演）
  const vx = Math.cos(tank.angle) * activeRules.tankSpeed;
  const vy = Math.sin(tank.angle) * activeRules.tankSpeed;
  const step = 0.02;
  for (let t = SELF_IMMUNITY_TIME; t <= horizon; t += step) {
    const seg = segments.find(s => t >= s.t0 && t <= s.t1);
    if (!seg) break;
    const localT = t - seg.t0;
    const bx = seg.x1 + seg.dx * spd * localT;
    const by = seg.y1 + seg.dy * spd * localT;
    if (Math.hypot(tank.x - bx, tank.y - by) < hitRadius) return true;
    if (Math.hypot(tank.x + vx * t - bx, tank.y + vy * t - by) < hitRadius) return true;
  }
  return false;
}

// ==================== 9. 武器发射与击毁 ====================
function getActiveNormalBulletCount(tankId) {
  let count = 0;
  for (const b of gameState.bullets) {
    if (b.ownerId === tankId && b.type === 'normal') count++;
  }
  return count;
}

function fireTankWeapon(tank) {
  if (!tank.alive || tank.fireTimer > 0 || tank.shieldTimer > 0) return false;

  const bulletSpeed = activeRules.bulletSpeed;
  // 从炮管顶端外侧生成，避免高速前进时立刻撞上刚出膛的子弹
  const spawnDist = TANK_RADIUS + BULLET_RADIUS + 4.5;
  const spawnX = tank.x + Math.cos(tank.angle) * spawnDist;
  const spawnY = tank.y + Math.sin(tank.angle) * spawnDist;

  if (tank.weapon === 'shotgun') {
    const spread = [-0.24, -0.12, 0, 0.12, 0.24];
    for (const offset of spread) {
      const a = tank.angle + offset;
      gameState.bullets.push({
        x: spawnX, y: spawnY,
        vx: Math.cos(a) * (bulletSpeed * 1.18),
        vy: Math.sin(a) * (bulletSpeed * 1.18),
        radius: 2.6,
        life: Math.min(3.5, activeRules.bulletLife),
        age: 0,
        ownerId: tank.id,
        type: 'shotgun',
        color: '#111111'
      });
    }
    tank.shotsFired += 1;
    tank.weapon = null;
    tank.fireTimer = Math.max(0.55, activeRules.fireCooldown * 0.85);
    spawnMuzzleFlash(spawnX, spawnY, '#f59e0b');
    return true;
  }

  if (tank.weapon === 'laser') {
    const res = castRay(spawnX, spawnY, tank.angle, 1600, 1, tank.id, false);
    gameState.lasers.push({ points: res.points, life: 0.35, maxLife: 0.35 });

    const hitSet = new Set();
    for (let i = 0; i < res.points.length - 1; i++) {
      const p1 = res.points[i];
      const p2 = res.points[i + 1];
      for (const target of gameState.tanks) {
        if (!target.alive || hitSet.has(target.id)) continue;
        if (i === 0 && target.id === tank.id) continue;
        if (target.id === tank.id && !activeRules.allowSelfDamage) continue;
        const cp = closestPointOnSegment(target.x, target.y, p1.x, p1.y, p2.x, p2.y);
        if (Math.hypot(target.x - cp.x, target.y - cp.y) < TANK_RADIUS + 2) {
          hitSet.add(target.id);
          killTank(target, tank.id, '激光');
        }
      }
    }
    tank.shotsFired += 1;
    tank.weapon = null;
    tank.fireTimer = Math.max(0.6, activeRules.fireCooldown * 0.9);
    return true;
  }

  if (tank.weapon === 'missile') {
    gameState.bullets.push({
      x: spawnX, y: spawnY,
      vx: Math.cos(tank.angle) * (bulletSpeed * 0.92),
      vy: Math.sin(tank.angle) * (bulletSpeed * 0.92),
      angle: tank.angle,
      radius: 4.5,
      life: Math.max(7.5, activeRules.bulletLife),
      age: 0,
      ownerId: tank.id,
      type: 'missile',
      color: '#dc2626'
    });
    tank.shotsFired += 1;
    tank.weapon = null;
    tank.fireTimer = Math.max(0.6, activeRules.fireCooldown * 0.9);
    spawnMuzzleFlash(spawnX, spawnY, '#ef4444');
    return true;
  }

  if (tank.weapon === 'gatling') {
    tank.weapon = null;
    tank.gatlingLeft = 7;
    tank.gatlingTimer = 0;
    tank.fireTimer = 0.25;
    return true;
  }

  if (getActiveNormalBulletCount(tank.id) >= activeRules.maxBullets) return false;

  gameState.bullets.push({
    x: spawnX, y: spawnY,
    vx: Math.cos(tank.angle) * bulletSpeed,
    vy: Math.sin(tank.angle) * bulletSpeed,
    radius: BULLET_RADIUS,
    life: activeRules.bulletLife,
    age: 0,
    ownerId: tank.id,
    type: 'normal',
    color: '#111111'
  });

  tank.shotsFired += 1;
  if (gameState.playerTankId === tank.id) {
    tank.fireTimer = activeRules.fireCooldown;
  } else {
    const strat = tank.strategy;
    const desireFactor = 1.38 - (strat.fireDesire / 100) * 0.56;
    tank.fireTimer = Math.max(0.25, activeRules.fireCooldown * desireFactor);
  }
  spawnMuzzleFlash(spawnX, spawnY, '#52525b');
  return true;
}

function spawnMuzzleFlash(x, y, color) {
  if (isDodgePreview) return;
  for (let i = 0; i < 4; i++) {
    const a = Math.random() * Math.PI * 2;
    const spd = 24 + Math.random() * 40;
    gameState.particles.push({
      x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
      life: 0.16, maxLife: 0.16, size: 2.5, color
    });
  }
}

function killTank(victim, killerId, weaponTag = '') {
  if (!victim.alive || victim.shieldTimer > 0) return;

  victim.alive = false;
  victim.survivalTime = gameState.roundTime;

  const killer = getRoundTank(killerId);
  if (killerId === victim.id) {
    victim.deathReason = weaponTag === '激光' ? '激光反射自爆' : '反弹自爆';
  } else if (killer) {
    killer.roundKills += 1;
    gameState.seasonStats.get(killerId).kills += 1;
    victim.deathReason = `被 ${killer.name} 击毁`;
  } else {
    victim.deathReason = '阵亡';
  }

  for (let i = 0; !isDodgePreview && i < 30; i++) {
    const a = Math.random() * Math.PI * 2;
    const spd = 40 + Math.random() * 170;
    const colors = [victim.color, '#f97316', '#facc15', '#18181b'];
    gameState.particles.push({
      x: victim.x, y: victim.y,
      vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
      life: 0.45 + Math.random() * 0.45, maxLife: 0.9,
      size: 2.5 + Math.random() * 4.2,
      color: colors[Math.floor(Math.random() * colors.length)]
    });
  }

  if (!isDodgePreview) updateUI();
}

// ==================== 10.5 极限闪避聚焦特效 ====================
const DODGE_PREVIEW_TICKS = Math.round(3 / FIXED_DT);
const DODGE_LEAD_TICKS = Math.round(0.2 / FIXED_DT);
const DODGE_CONTACT_WINDOW = 0.36;
const DODGE_CONTACT_TICKS = Math.round(DODGE_CONTACT_WINDOW / FIXED_DT);
const DODGE_PASS_TICKS = Math.round(0.55 / FIXED_DT);
const DODGE_CLOSE_CLEARANCE = 18;
const DODGE_PRESSURE_CLEARANCE = 24;
const DODGE_PRESSURE_COUNT = 3;

function gameplayRandom() {
  let seed = gameState.gameplaySeed;
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  gameState.gameplaySeed = seed >>> 0;
  return gameState.gameplaySeed / 0x100000000;
}

function noteDodgeMovement(tank, baseMove, baseTurn, move, turn) {
  if (gameState.phase !== 'playing' || tank.shieldTimer > 0) return;
  if (Math.abs(move - baseMove) < 0.25 && Math.abs(turn - baseTurn) < 0.35) return;

  const ai = tank.aiState;
  const tick = gameState.physicsTickCount;
  const last = ai.dodgeManeuver;
  if (last) {
    const continuous = tick - last.lastTick <= 8;
    last.lastTick = tick;
    if (tick - last.tick < 8 || (continuous &&
        Math.abs(move - last.move) < 0.35 && Math.abs(turn - last.turn) < 0.45)) return;
  }

  // Remember the start even for an early retreat, so a held command cannot
  // become a new maneuver merely because a projectile is now close.
  ai.dodgeManeuver = {tick, lastTick: tick, move, turn};
  if (!gameState.bullets.length) return;
  (ai.dodgeChecks ??= []).push({
    tick, x: tank.x, y: tank.y, baseMove, baseTurn,
    ghost: {x: tank.x, y: tank.y, angle: tank.angle},
    pressure: closeDodgeThreats(tank).length,
    shots: new Map(), lastProjectileId: gameState.nextProjectileId
  });
}

function prepareDodgeObservers(dt) {
  if (gameState.phase !== 'playing') return [];
  const observers = [];
  const tick = gameState.physicsTickCount;
  for (const tank of gameState.tanks) {
    const checks = tank.aiState.dodgeChecks;
    if (!tank.alive || !checks?.length) continue;
    while (checks.length && tick - checks[0].tick > DODGE_PASS_TICKS) checks.shift();
    if (!checks.length) continue;
    for (const check of checks) moveTank(check.ghost, check.baseMove, check.baseTurn, dt);
    observers.push({tank, checks, passes: new Map()});
  }
  return observers;
}

function observeDodgePasses(observers, bullet, reflected) {
  const radius = TANK_RADIUS + bullet.radius - 1;
  const leg = bullet.dodgeId + ':' + bullet.dodgeLeg;
  const tick = gameState.physicsTickCount;
  for (const {tank, checks, passes} of observers) {
    if (!tank.alive || tank.shieldTimer > 0 || tank.aiState.dodgeUsed?.has(leg) || passes.has(leg)) continue;
    if (bullet.ownerId === tank.id && (!activeRules.allowSelfDamage || bullet.age < SELF_IMMUNITY_TIME)) continue;

    const distance = Math.hypot(tank.x - bullet.x, tank.y - bullet.y);
    for (let i = checks.length - 1; i >= 0; i--) {
      const check = checks[i];
      if (bullet.dodgeId > check.lastProjectileId) continue;
      // The original controls must have caused contact almost immediately
      // and the real tank must move away from that predicted position.
      const wouldHit = tick - check.tick < DODGE_CONTACT_TICKS &&
        Math.hypot(check.ghost.x - bullet.x, check.ghost.y - bullet.y) < radius &&
        Math.hypot(tank.x - check.ghost.x, tank.y - check.ghost.y) >= 5 &&
        Math.hypot(tank.x - check.x, tank.y - check.y) >= 5;
      let shot = check.shots.get(leg);
      if (!shot) {
        if (!wouldHit && distance > radius + DODGE_CLOSE_CLEARANCE) continue;
        shot = {closest: Infinity, wouldHit: false};
        check.shots.set(leg, shot);
      }
      shot.wouldHit ||= wouldHit;
      shot.closest = Math.min(shot.closest, distance);
      if (shot.wouldHit && shot.closest <= radius + DODGE_CLOSE_CLEARANCE &&
          (distance >= shot.closest + 2 || reflected)) {
        passes.set(leg, {check, expires: tick + Math.ceil(bullet.life / FIXED_DT)});
        break;
      }
    }
  }
}

function summarizeDodgePasses(passes) {
  const movements = new Map();
  let threatCount = passes.length;
  for (const pass of passes) {
    movements.set(pass.tick, {x: pass.x, y: pass.y});
    threatCount = Math.max(threatCount, pass.pressure);
  }
  return {events: [...movements.values()], threatCount};
}

function finishDodgePasses(observers) {
  const tick = gameState.physicsTickCount;
  const cutoff = tick - Math.round(focusCfg.focusWindow / FIXED_DT);
  for (const {tank, passes} of observers) {
    if (!tank.alive || !passes.size) continue;
    const ai = tank.aiState;
    const used = ai.dodgeUsed ??= new Map();
    for (const [leg, expires] of used) {
      if (tick > expires) used.delete(leg);
    }

    for (const [leg, {check, expires}] of passes) {
      used.set(leg, expires);
      if (!ai.dodgeSequence || ai.dodgeSequence.lastTick < cutoff) {
        ai.dodgeSequence = {lastTick: tick, passes: [], qualified: false};
      }
      const sequence = ai.dodgeSequence;
      sequence.lastTick = tick;
      sequence.passes.push({tick: check.tick, x: check.x, y: check.y, pressure: check.pressure});
    }

    const sequence = ai.dodgeSequence;
    sequence.passes = sequence.passes.filter(pass => pass.tick >= cutoff);
    if (!sequence.passes.length) continue;
    sequence.firstTick = Math.min(...sequence.passes.map(pass => pass.tick));
    Object.assign(sequence, summarizeDodgePasses(sequence.passes));

    const focus = gameState.dodgeFocus;
    const followsSequence = focus?.tankId === tank.id &&
      (focus.sequence === sequence || (!focus.sequence && sequence.passes.some(pass => pass.tick === focus.firstTick)));
    if (followsSequence) {
      focus.sequence = sequence;
      const visible = summarizeDodgePasses(sequence.passes.filter(pass => pass.tick >= focus.firstTick));
      if (visible.events.length >= focus.count) {
        focus.count = visible.events.length;
        focus.marks = visible.events;
      }
      focus.threatCount = Math.max(focus.threatCount, visible.threatCount);
    }

    if (!sequence.qualified && sequence.events.length >= focusCfg.focusCount &&
        sequence.threatCount >= DODGE_PRESSURE_COUNT) {
      sequence.qualified = true;
      if (isDodgePreview) queuePreviewHighlight(tank, sequence);
      else if (followsSequence) {
        focus.endTick = null;
        focus.duration = Math.max(focus.duration, focus.t + 0.6);
      } else if (canStartDodgeFocus(tank)) {
        startDodgeFocus(tank, sequence);
      }
    }
  }
}

function canStartDodgeFocus(tank) {
  const now = gameState.roundTime;
  return tank?.alive && !gameState.dodgeFocus &&
    now - gameState.lastFocusAt >= focusCfg.focusGlobalGap &&
    now - (tank.aiState.lastFocusAt ?? -999) >= focusCfg.focusCooldown;
}

function startDodgeFocus(tank, sequence = null, plan = null) {
  const ai = tank.aiState;
  const events = sequence?.events ?? [];
  const firstTick = plan?.firstTick ?? sequence?.firstTick;
  const endTick = plan?.endTick ?? null;
  ai.lastFocusAt = gameState.roundTime;
  gameState.lastFocusAt = gameState.roundTime;
  const slowmo = focusCfg.focusSlowmo;
  const remaining = endTick === null ? 0 : endTick - gameState.physicsTickCount;

  gameState.dodgeFocus = {
    tankId: tank.id,
    name: tank.name,
    color: tank.color,
    darkColor: tank.darkColor,
    t: 0,
    duration: Math.max(focusCfg.focusDuration, remaining * FIXED_DT / slowmo + 0.6),
    endTick,
    firstTick,
    sequence,
    slowmo,
    count: events.length,
    threatCount: sequence?.threatCount ?? 0,
    trail: ai.motionTrail.filter(point => point.tick >= firstTick - DODGE_LEAD_TICKS - 1),
    marks: events.slice(),
    live: [],
    threats: captureDodgeThreats(tank),
    threatPeak: 1,
    phase: 'in'
  };
}

// Each file registers one self-contained controller for its stable roster ID.
const tankAIPlugins = new Map();
const tankAILoading = new Map();
const tankAILoadErrors = new Map();
let previewPluginFault = false;

function tankAIFile(id) {
  return `tank-ai-${id}.js`;
}

function installTankAI(id, name, create) {
  if (!Number.isSafeInteger(id) || id < 0 || typeof name !== 'string' || !name.trim() ||
      typeof create !== 'function' || tankAIPlugins.has(id)) return false;

  const source = Function.prototype.toString.call(create);
  // Standard function/arrow expressions and object-method shorthand are both supported.
  const factory = /^create\s*\(/.test(source) ? `({${source}}).create` : `(${source})`;
  if (source.includes('[native code]')) return false;
  try {
    const decide = create(Object.freeze({
      TANK_RADIUS, BULLET_RADIUS, WALL_HALF, TANK_ROT_SPEED, FIXED_DT, SELF_IMMUNITY_TIME,
      DODGE_REACTION_LOOKAHEAD, CANDIDATE_ACTIONS, castRay, closestPointOnSegment,
      evaluateActionSafety, evaluateDodgeReaction, findNextCellBFS,
      getActiveNormalBulletCount, normalizeAngle, resolveTankWallCollision, wouldShotHitSelfSoon,
      random: gameplayRandom
    }));
    if (typeof decide !== 'function') return false;
    tankAIPlugins.set(id, {name: name.trim(), decide,
      workerCode: `\nif (!installTankAI(${id}, ${JSON.stringify(name.trim())}, ${factory})) throw new Error("Tank AI factory failed");\n`});
    return true;
  } catch {
    return false;
  }
}

function loadTankAI(id) {
  if (tankAIPlugins.has(id)) return Promise.resolve(true);
  if (tankAILoading.has(id)) return tankAILoading.get(id);

  const script = document.createElement('script');
  script.src = new URL(tankAIFile(id), document.baseURI).href;
  script.dataset.tankAiId = String(id);
  const promise = new Promise(resolve => {
    function finish(error) {
      tankAILoading.delete(id);
      if (error) tankAILoadErrors.set(id, error);
      else tankAILoadErrors.delete(id);
      script.remove();
      resolve(!error);
    }
    script.onload = () => finish(tankAIPlugins.has(id) ? '' : '文件未注册此坦克，或插件接口无效。');
    script.onerror = () => finish('找不到或无法读取此插件文件。');
  });
  tankAILoading.set(id, promise);
  document.head.append(script);
  return promise;
}

function roundTankStrategy(cfg) {
  return {...strategyValues(cfg.preset, cfg), pluginReady: cfg.preset === 'plugin' && tankAIPlugins.has(cfg.id)};
}

function updatePluginAI(tank, dt) {
  const plugin = tankAIPlugins.get(tank.id);
  if (!plugin || tank.aiState.pluginFault) return false;
  let action;
  try {
    const state = tank.aiState.pluginState ??= {};
    const result = plugin.decide({
      tank, state, dt, tick: gameState.physicsTickCount, time: gameState.roundTime,
      phase: gameState.phase, rules: activeRules, maze: mazeDim,
      grid: gameState.grid, walls: gameState.walls, tanks: gameState.tanks,
      bullets: gameState.bullets, powerups: gameState.powerups,
      trajectories: gameState.bulletTrajectories
    });
    if (result == null) return false;
    if (typeof result.then === 'function') {
      Promise.resolve(result).catch(() => {});
      throw new TypeError('decide must return synchronously');
    }
    if (typeof result !== 'object') throw new TypeError('decide must return a control object');
    const control = value => {
      if (!Number.isFinite(value)) throw new TypeError('move and turn must be finite numbers');
      return Math.max(-1, Math.min(1, value));
    };
    const move = control(result.move ?? 0);
    const turn = control(result.turn ?? 0);
    action = {move, turn, fire: result.fire === true,
      baseMove: control(result.baseMove ?? move), baseTurn: control(result.baseTurn ?? turn)};
  } catch (error) {
    tank.aiState.pluginFault = true;
    delete tank.aiState.pluginState;
    if (isDodgePreview) {
      previewPluginFault = true;
    } else {
      strategyRevision++;
      updateUI();
      console.warn(`[TankAI] ${tankAIFile(tank.id)} switched to built-in AI for this round.`, error);
    }
    return false;
  }
  noteDodgeMovement(tank, action.baseMove, action.baseTurn, action.move, action.turn);
  applyTankControls(tank, action.move, action.turn, action.fire, dt);
  return true;
}

// Run the same fixed-step engine in a worker. A blob lets the game also run from a local HTML file.
let dodgeWorker;
let dodgeWorkerPlugins;
let dodgePreviewVersion = 0;
let dodgePreviewInputs = '';
let dodgePreviewSyncedTick = -1;
let dodgePreviewPlans = [];

function resetDodgePreview() {
  dodgePreviewVersion++;
  dodgePreviewInputs = '';
  dodgePreviewSyncedTick = -1;
  dodgePreviewPlans = [];
  dodgeWorker?.postMessage({version: dodgePreviewVersion, stop: true});
}

function openDodgePreviewWorker() {
  const ids = gameState.tanks.filter(tank => tank.strategy.pluginReady && !tank.aiState.pluginFault).map(tank => tank.id);
  const signature = ids.join(',');
  if (signature !== dodgeWorkerPlugins) {
    dodgeWorker?.terminate();
    dodgeWorker = undefined;
    dodgeWorkerPlugins = signature;
    resetDodgePreview();
  }
  if (dodgeWorker !== undefined) return dodgeWorker;
  let url;
  try {
    const source = ['const window = self;', gameScript.textContent,
      ...ids.map(id => tankAIPlugins.get(id).workerCode)];
    url = URL.createObjectURL(new Blob(source, {type: 'text/javascript'}));
    dodgeWorker = new Worker(url);
    const worker = dodgeWorker;
    dodgeWorker.onerror = () => {
      if (dodgeWorker !== worker) return;
      worker.terminate();
      dodgeWorker = null;
      dodgePreviewPlans = [];
    };
    dodgeWorker.onmessage = ({data}) => {
      if (dodgeWorker !== worker || data.version !== dodgePreviewVersion || data.lockTick < gameState.physicsTickCount) return;
      dodgePreviewPlans.push(data);
      dodgePreviewPlans.sort((a, b) => a.lockTick - b.lockTick || a.endTick - b.endTick);
    };
  } catch {
    dodgeWorker = null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
  return dodgeWorker;
}

function syncDodgePreview() {
  if (gameState.phase !== 'playing') return;
  const previousInputs = dodgePreviewInputs;
  const worker = openDodgePreviewWorker();
  if (!worker) return;
  const tick = gameState.physicsTickCount;
  const player = gameState.playerTankId;
  const inputs = JSON.stringify([activeRules, strategyRevision, player,
    player === null ? null : [keys.up, keys.down, keys.left, keys.right, keys.fire]]);
  if (inputs !== dodgePreviewInputs || (player !== null && keys.fireJustPressed)) {
    const hadPreview = previousInputs !== '';
    resetDodgePreview();
    dodgePreviewInputs = inputs;
    const focus = gameState.dodgeFocus;
    if (hadPreview && focus?.endTick != null) {
      focus.endTick = null;
      focus.duration = focus.t + 0.6;
    }
    const state = {...gameState, particles: [], lasers: [], bulletTrajectories: [], dodgeFocus: null};
    try {
      worker.postMessage({version: dodgePreviewVersion, tick, state, activeRules,
        mazeDim, focusCfg, keys});
      dodgePreviewSyncedTick = tick;
    } catch (error) {
      // Live play still works if a plugin stores data the browser cannot clone.
      console.warn('[TankAI] Could not copy the battle into the preview worker.', error);
    }
  } else if (dodgePreviewSyncedTick >= 0 && tick - dodgePreviewSyncedTick >= 6) {
    worker.postMessage({version: dodgePreviewVersion, tick});
    dodgePreviewSyncedTick = tick;
  }
}

function previewFingerprint() {
  // Compare authoritative physics at the scheduled cut, before slowing the live clock.
  let hash = gameState.gameplaySeed;
  const add = value => { hash = Math.imul(hash ^ Math.round(value * 10000), 16777619); };
  add(gameState.powerupSpawnTimer);
  for (const t of gameState.tanks) {
    add(t.alive);
    add(t.x);
    add(t.y);
    add(t.angle);
    add(t.fireTimer);
    add(t.gatlingLeft);
    add(t.shieldTimer);
    add(WEAPON_TYPES.indexOf(t.weapon));
  }
  add(gameState.bullets.length);
  for (const b of gameState.bullets) {
    add(b.x);
    add(b.y);
    add(b.vx);
    add(b.vy);
    add(b.life);
    add(b.ownerId);
    add(b.dodgeLeg ?? 0);
  }
  for (const p of gameState.powerups) {
    add(p.x);
    add(p.y);
    add(WEAPON_TYPES.indexOf(p.type));
  }
  return hash;
}

function tryPreviewFocus() {
  if (gameState.phase !== 'playing') return false;
  const tick = gameState.physicsTickCount;
  while (dodgePreviewPlans.length && dodgePreviewPlans[0].lockTick <= tick) {
    const plan = dodgePreviewPlans.shift();
    const tank = getRoundTank(plan.tankId);
    if (plan.lockTick !== tick || !canStartDodgeFocus(tank)) continue;
    if (plan.fingerprint !== previewFingerprint()) {
      resetDodgePreview();
      return false;
    }
    startDodgeFocus(tank, null, plan);
    return true;
  }
  return false;
}

let previewFingerprints;
let previewHighlights;

function queuePreviewHighlight(tank, sequence) {
  if (previewPluginFault) return;
  const lockTick = sequence.firstTick - DODGE_LEAD_TICKS - 1;
  const endTick = gameState.physicsTickCount;
  if (endTick - lockTick > DODGE_PREVIEW_TICKS || !previewFingerprints.has(lockTick)) return;
  previewHighlights.push({tankId: tank.id, lockTick, endTick, firstTick: sequence.firstTick,
    fingerprint: previewFingerprints.get(lockTick)});
}

function installDodgePreviewWorker() {
  let version = 0;
  let limit = 0;
  let scheduled = false;

  function advance() {
    scheduled = false;
    const deadline = performance.now() + 12;
    while (!previewPluginFault && gameState.phase === 'playing' && gameState.physicsTickCount < limit) {
      stepPhysics(FIXED_DT);
      const tick = gameState.physicsTickCount;
      previewFingerprints.set(tick, previewFingerprint());
      previewFingerprints.delete(tick - DODGE_PREVIEW_TICKS);
      for (const plan of previewHighlights) self.postMessage({...plan, version});
      previewHighlights.length = 0;
      if (performance.now() >= deadline) {
        scheduled = true;
        setTimeout(advance, 0);
        break;
      }
    }
  }

  self.onmessage = ({data}) => {
    version = data.version;
    if (data.stop) {
      limit = 0;
      return;
    }
    if (data.state) {
      gameState = data.state;
      activeRules = data.activeRules;
      mazeDim = data.mazeDim;
      focusCfg = data.focusCfg;
      Object.assign(keys, data.keys);
      previewPluginFault = false;
      previewFingerprints = new Map([[data.tick, previewFingerprint()]]);
      previewHighlights = [];
    }
    limit = data.tick + DODGE_PREVIEW_TICKS;
    if (!scheduled) advance();
  };
}

/** Short incoming paths for pressure detection and for the camera overlay. */
function closeDodgeThreats(tank) {
  const incoming = [];
  for (const traj of gameState.bulletTrajectories) {
    if (traj.ownerId === tank.id && !activeRules.allowSelfDamage) continue;
    const immunity = traj.ownerId === tank.id ? Math.max(0, SELF_IMMUNITY_TIME - traj.age) : 0;
    const limit = TANK_RADIUS + traj.radius + DODGE_PRESSURE_CLEARANCE;
    let nearest = null;
    for (const seg of traj.segments) {
      if (seg.tStart >= DODGE_CONTACT_WINDOW) break;
      const begin = Math.max(immunity, seg.tStart);
      const end = Math.min(DODGE_CONTACT_WINDOW, seg.tEnd);
      if (end <= begin) continue;
      const x1 = seg.x1 + seg.dx * seg.spd * (begin - seg.tStart);
      const y1 = seg.y1 + seg.dy * seg.spd * (begin - seg.tStart);
      if ((tank.x - x1) * seg.dx + (tank.y - y1) * seg.dy <= 0) continue;
      const x2 = x1 + seg.dx * seg.spd * (end - begin);
      const y2 = y1 + seg.dy * seg.spd * (end - begin);
      const point = closestPointOnSegment(tank.x, tank.y, x1, y1, x2, y2);
      const d = Math.hypot(tank.x - point.x, tank.y - point.y);
      if (d <= limit && (!nearest || d < nearest.d)) nearest = {id: traj.id, x1, y1, x2, y2, d};
    }
    if (nearest) incoming.push(nearest);
  }
  return incoming;
}

function captureDodgeThreats(tank) {
  return closeDodgeThreats(tank).sort((a, b) => a.d - b.d).slice(0, 6);
}

/**
 * 生成聚焦特效的可录制快照（用于回放）。
 * 只保留渲染必需的字段，避免每帧塞入大对象拖慢回放。
 */
function snapshotDodgeFocus() {
  const f = gameState.dodgeFocus;
  if (!f) return null;
  return {
    tankId: f.tankId,
    name: f.name,
    color: f.color,
    darkColor: f.darkColor,
    t: Math.round(f.t * 1000) / 1000,
    duration: f.duration,
    count: f.count,
    threatCount: f.threatCount,
    slowmo: f.slowmo,
    // 轨迹只保留最近一段，够画残影即可
    trail: f.trail.slice(-DODGE_TRAIL_MAX),
    marks: f.marks.slice(),
    live: f.live.slice(-DODGE_TRAIL_MAX),
    threats: f.threats,
    threatPeak: f.threatPeak
  };
}

/** 把回放帧里的聚焦快照还原成可渲染的 camera 对象 */
function replayFocusCamera(focusSnap, frame) {
  if (!focusSnap) return null;
  // 找到该帧里对应坦克的位置
  const tank = frame.tanks.find(t => t.id === focusSnap.tankId);
  if (!tank) return null;

  const total = focusSnap.duration;
  const tIn = 0.35, tOut = 0.6;
  let k;
  if (focusSnap.t < tIn) {
    k = focusSnap.t / tIn;
    k = k * k * (3 - 2 * k);
  } else if (focusSnap.t > total - tOut) {
    k = Math.max(0, (total - focusSnap.t) / tOut);
    k = k * k * (3 - 2 * k);
  } else {
    k = 1;
  }
  if (k <= 0.001) return null;

  return {
    tank,
    k,
    zoom: 1 + (DODGE_FOCUS_ZOOM - 1) * k,
    focus: { ...focusSnap, phase: 'in' }
  };
}

/** 每帧推进聚焦特效（以真实 dt 调用，不受慢镜头影响） */
function updateDodgeFocus(realDt) {
  const f = gameState.dodgeFocus;
  if (!f) return;
  f.t += realDt;

  const tank = getRoundTank(f.tankId);
  if (!tank?.alive) {
    f.duration = Math.min(f.duration, f.t + 0.35);
    f.endTick = null;
  } else if (f.endTick !== null) {
    const remaining = f.endTick - gameState.physicsTickCount;
    if (remaining <= 0) {
      f.endTick = null;
      f.duration = Math.min(f.duration, f.t + 0.6);
    } else {
      f.duration = Math.max(f.duration, f.t + remaining * FIXED_DT / f.slowmo + 0.6);
    }
  }

  // 实时轨迹：记录坦克当前位置
  if (tank && tank.alive) {
    f.threats = captureDodgeThreats(tank);
    f.live.push({ x: tank.x, y: tank.y });
    if (f.live.length > DODGE_TRAIL_MAX * 3) f.live.shift();
  }

  if (f.t >= f.duration) {
    gameState.dodgeFocus = null;
  }
}

/** 聚焦期间的镜头参数：推近目标 + 缓入缓出 */
function getDodgeFocusCamera() {
  const f = gameState.dodgeFocus;
  if (!f) return null;
  const tank = getRoundTank(f.tankId);
  if (!tank) return null;

  // 三段缓动：0.35s 推入 → 保持 → 0.6s 拉回
  const tIn = 0.35, tOut = 0.6;
  const total = f.duration;
  let k;                                   // 0..1 的聚焦强度
  if (f.t < tIn) {
    k = f.t / tIn;
    k = k * k * (3 - 2 * k);               // smoothstep
  } else if (f.t > total - tOut) {
    k = Math.max(0, (total - f.t) / tOut);
    k = k * k * (3 - 2 * k);
  } else {
    k = 1;
  }
  return { tank, k, zoom: 1 + (DODGE_FOCUS_ZOOM - 1) * k, focus: f };
}

/** 计算聚焦镜头的实际取景中心（限制在迷宫内，避免露出画布外黑边） */
function computeFocusAnchor(tank, dim, zoom) {
  const halfW = dim.virtualW / (2 * zoom);
  const halfH = dim.virtualH / (2 * zoom);
  return {
    fx: Math.max(halfW, Math.min(dim.virtualW - halfW, tank.x)),
    fy: Math.max(halfH, Math.min(dim.virtualH - halfH, tank.y))
  };
}

const POWERUP_HALF = 10.5;      // 道具箱体半宽（与 drawPowerup 的 21×21 保持一致）
const POWERUP_WALL_CLEAR = 3;   // 与墙面预留的额外间隙

/** 候选点是否离所有墙体足够远（不嵌墙、坦克能靠边拾取） */
function isPowerupSpotClear(px, py) {
  const need = POWERUP_HALF + WALL_HALF + POWERUP_WALL_CLEAR;
  for (const w of gameState.walls) {
    const cp = closestPointOnSegment(px, py, w.x1, w.y1, w.x2, w.y2);
    if (Math.hypot(px - cp.x, py - cp.y) < need) return false;
  }
  return true;
}

function spawnPowerup() {
  if (gameState.powerups.length >= 3) return;
  const { rows, cols, cellSize } = mazeDim;

  // 随机打乱格子顺序后逐个尝试，避免"单次随机命中贴墙格 → 本周期直接不刷"
  const order = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) order.push({ r, c });
  }
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(gameplayRandom() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  const tries = Math.min(24, order.length);
  for (let i = 0; i < tries; i++) {
    const { r, c } = order[i];
    const px = c * cellSize + cellSize / 2;
    const py = r * cellSize + cellSize / 2;

    if (!isPowerupSpotClear(px, py)) continue;
    if (gameState.powerups.some(p => Math.hypot(p.x - px, p.y - py) < 42)) continue;
    if (gameState.tanks.some(t => t.alive && Math.hypot(t.x - px, t.y - py) < 48)) continue;

    const type = WEAPON_TYPES[Math.floor(gameplayRandom() * WEAPON_TYPES.length)];
    gameState.powerups.push({
      x: px, y: py, r, c, type,
      rot: (Math.random() - 0.5) * 0.35,
      pulse: 0
    });
    return;
  }
  // 本轮没有合法点位：静默跳过，等下一个刷新周期
}

// ==================== 10. 智能 AI 决策（结合前瞻防撞子弹） ====================
const CANDIDATE_ACTIONS = [
  { move: 0,  turn: 0 },
  { move: -1, turn: 0 },
  { move: 1,  turn: 0 },
  { move: 1,  turn: -1 },
  { move: 1,  turn: 1 },
  { move: -1, turn: -1 },
  { move: -1, turn: 1 },
  { move: 0,  turn: -1 },
  { move: 0,  turn: 1 },
  // 小幅转向 + 直行：坦克转向 3.3rad/s，满舵转向时几乎在原地绕圈
  // （实测满舵前进 1s 只位移 22px，直行能走 105px），
  // 所以躲避时必须提供"微调朝向 + 保持直线位移"的选项，否则躲不开。
  { move: 1,  turn: 0.3 },
  { move: 1,  turn: -0.3 },
  { move: 1,  turn: 0.6 },
  { move: 1,  turn: -0.6 },
  { move: -1, turn: 0.3 },
  { move: -1, turn: -0.3 }
];

function updateTankAI(tank, dt) {
  const ai = tank.aiState;
  const strat = tank.strategy;
  const fireDesire = strat.fireDesire / 100;
  const dodgeWeight = strat.dodgeWeight / 100;
  const itemPriority = strat.itemPriority / 100;

  const { rows, cols, cellSize } = mazeDim;
  const myC = Math.max(0, Math.min(cols - 1, Math.floor(tank.x / cellSize)));
  const myR = Math.max(0, Math.min(rows - 1, Math.floor(tank.y / cellSize)));

  let desiredMove = 0;
  let desiredTurn = 0;
  let wantFire = false;

  // --- A. 目标选择（道具 vs 敌人） ---
  let targetGoal = null;
  let bestScore = Infinity;

  if (!tank.weapon && tank.gatlingLeft <= 0 && gameState.powerups.length > 0) {
    for (const p of gameState.powerups) {
      const d = Math.hypot(p.x - tank.x, p.y - tank.y);
      const weighted = d * (1.55 - itemPriority * 1.15);
      if (weighted < bestScore) {
        bestScore = weighted;
        targetGoal = { r: p.r, c: p.c, x: p.x, y: p.y, isPowerup: true };
      }
    }
  }

  let nearestEnemy = null;
  let nearestEnemyDist = Infinity;
  for (const other of gameState.tanks) {
    if (!other.alive || other.id === tank.id) continue;
    const d = Math.hypot(other.x - tank.x, other.y - tank.y);
    if (d < nearestEnemyDist) {
      nearestEnemyDist = d;
      nearestEnemy = other;
    }
    const weighted = d * (1.30 - fireDesire * 0.55);
    if (weighted < bestScore) {
      bestScore = weighted;
      const er = Math.max(0, Math.min(rows - 1, Math.floor(other.y / cellSize)));
      const ec = Math.max(0, Math.min(cols - 1, Math.floor(other.x / cellSize)));
      targetGoal = { r: er, c: ec, x: other.x, y: other.y, isPowerup: false };
    }
  }

  // --- B. 射线瞄准与自伤预防 ---
  const barrelX = tank.x + Math.cos(tank.angle) * (TANK_RADIUS + 5);
  const barrelY = tank.y + Math.sin(tank.angle) * (TANK_RADIUS + 5);
  const allowRicochet = fireDesire > 0.32;
  const currRay = castRay(barrelX, barrelY, tank.angle, 520, allowRicochet ? 1 : 0, tank.id, true);

  if (tank.shieldTimer <= 0 && currRay.hitTank && !(activeRules.allowSelfDamage && currRay.hitSelf) && !wouldShotHitSelfSoon(tank)) {
    wantFire = true;
  }

  let aimAngle = null;
  if (!wantFire && tank.shieldTimer <= 0.3 && nearestEnemy && nearestEnemyDist < 430) {
    const directAngle = Math.atan2(nearestEnemy.y - tank.y, nearestEnemy.x - tank.x);
    const directRay = castRay(
      tank.x + Math.cos(directAngle) * (TANK_RADIUS + 5),
      tank.y + Math.sin(directAngle) * (TANK_RADIUS + 5),
      directAngle, 440, 0, tank.id, true
    );
    if (directRay.hitTank && !directRay.hitSelf) {
      aimAngle = directAngle;
    } else if (fireDesire >= 0.5 && nearestEnemyDist < 340) {
      ai.aimScanOffset = (ai.aimScanOffset + 0.35) % (Math.PI * 2);
      const scanCount = fireDesire > 0.8 ? 8 : 5;
      for (let k = 0; k < scanCount; k++) {
        const testAngle = ai.aimScanOffset + (k * Math.PI * 2) / scanCount;
        const rTest = castRay(
          tank.x + Math.cos(testAngle) * (TANK_RADIUS + 5),
          tank.y + Math.sin(testAngle) * (TANK_RADIUS + 5),
          testAngle, 410, 1, tank.id, true
        );
        if (rTest.hitTank && !(activeRules.allowSelfDamage && rTest.hitSelf)) {
          aimAngle = testAngle;
          break;
        }
      }
    }
  }

  // --- C. 寻路、防卡死与常规意图 ---
  ai.stuckTimer += dt;
  if (ai.stuckTimer > 0.55) {
    const moved = Math.hypot(tank.x - ai.lastX, tank.y - ai.lastY);
    if (moved < 8) {
      ai.unstuckMode = 0.48;
      ai.unstuckDir = gameplayRandom() < 0.5 ? 1 : -1;
    }
    ai.lastX = tank.x;
    ai.lastY = tank.y;
    ai.stuckTimer = 0;
  }

  if (ai.unstuckMode > 0) {
    ai.unstuckMode -= dt;
    desiredMove = -1;
    desiredTurn = ai.unstuckDir;
  } else if (aimAngle !== null && !(targetGoal && targetGoal.isPowerup && itemPriority > 0.82 && nearestEnemyDist > 160)) {
    const diff = normalizeAngle(aimAngle - tank.angle);
    desiredTurn = Math.abs(diff) > 0.06 ? Math.sign(diff) : 0;
    if (nearestEnemyDist < 120) desiredMove = -0.65;
    else if (fireDesire > 0.72 && Math.abs(diff) < 0.45) desiredMove = 0.65;
    else desiredMove = 0;
  } else if (targetGoal) {
    ai.repathTimer -= dt;
    if (ai.repathTimer <= 0 || !ai.targetCell) {
      ai.repathTimer = 0.25 + gameplayRandom() * 0.14;
      const next = findNextCellBFS(myR, myC, targetGoal.r, targetGoal.c);
      if (next) {
        ai.targetCell = {
          x: next.c * cellSize + cellSize / 2,
          y: next.r * cellSize + cellSize / 2
        };
      } else {
        // 目标格不可达（迷宫被临时改动等异常情况）：不指向目标坐标（会直线穿墙），
        // 改为随机挑一个可达的相邻格游走，避免 AI 卡死或贴墙抖动
        const dirs4 = [
          { r: myR - 1, c: myC }, { r: myR + 1, c: myC },
          { r: myR, c: myC - 1 }, { r: myR, c: myC + 1 }
        ];
        let fallback = null;
        for (const d of dirs4) {
          if (d.r < 0 || d.r >= rows || d.c < 0 || d.c >= cols) continue;
          const cell = gameState.grid[d.r][d.c];
          if (!cell.walls.top || !cell.walls.right || !cell.walls.bottom || !cell.walls.left) {
            if (findNextCellBFS(myR, myC, d.r, d.c)) { fallback = d; break; }
          }
        }
        if (fallback) {
          ai.targetCell = {
            x: fallback.c * cellSize + cellSize / 2,
            y: fallback.r * cellSize + cellSize / 2
          };
        } else {
          ai.targetCell = null; // 完全封死：由下方防卡死逻辑接管
        }
        ai.repathTimer = 0.6;   // 稍后重新寻路，防止每帧重试
      }
    }
    if (!ai.targetCell) {
      // 无可用路径点：原地转向搜索，防卡死逻辑会在必要时倒车脱困
      desiredTurn = 1;
      desiredMove = 0;
    } else {
    const desiredAngle = Math.atan2(ai.targetCell.y - tank.y, ai.targetCell.x - tank.x);
    const diff = normalizeAngle(desiredAngle - tank.angle);
    if (Math.abs(diff) > 0.1) desiredTurn = Math.sign(diff);
    if (Math.abs(diff) < 1.15) desiredMove = 1;
    else if (Math.abs(diff) > 2.4) desiredMove = -0.45;
    }
  }

  // --- D. 前瞻式弹道躲避：用时间同步威胁度评估所有候选动作 ---
  let finalMove = desiredMove;
  let finalTurn = desiredTurn;

  if (gameState.bulletTrajectories.length > 0) {
    // 躲避欲望把触发阈值往下压：dodgeWeight=100 时阈值降到约 0.18，几乎见弹就躲
    const trigger = DODGE_TRIGGER * (1.25 - dodgeWeight * 0.75);

    const scoreOf = (ev, mv, tn) => {
      let sc = -ev.threat * 260;                       // 威胁度是首要因素
      if (ev.minTimeClearance < DODGE_HARD_R) sc -= 320; // 时间同步即将命中：重罚
      // 空间净空只作次要参考，避免远期弹道淹没近期威胁
      sc += Math.min(Math.max(ev.minTimeClearance, 0), 90) * 0.9;
      if (ev.hitsWall) sc -= 45;
      if (ev.hitsTank) sc -= 35;
      // 贴墙惩罚：墙边可躲空间小，同等威胁下优先离开墙边
      if (ev.wallMargin < 6) sc -= (6 - ev.wallMargin) * 2.5;
      // 位移奖励：坦克满舵转向时几乎原地绕圈（实测 1s 只挪 22px，直行 105px）。
      // 不奖励位移的话，AI 会选"原地转向"这种看似安全、实则躲不开的动作。
      sc += Math.min(ev.travel, 60) * 0.55;
      // 轻微偏好保持原意图，减少抖动
      if (mv === Math.sign(desiredMove)) sc += 4;
      if (tn === Math.sign(desiredTurn)) sc += 3;
      return sc;
    };

    const desiredEval = evaluateDodgeReaction(tank, desiredMove, desiredTurn);
    const desiredScore = scoreOf(desiredEval, desiredMove, desiredTurn);

    if (desiredEval.threat >= trigger) {
      let bestCand = null;
      let bestCandScore = -Infinity;
      let bestEval = null;

      for (const cand of CANDIDATE_ACTIONS) {
        const ev = evaluateDodgeReaction(tank, cand.move, cand.turn);
        const score = scoreOf(ev, cand.move, cand.turn);
        if (score > bestCandScore) {
          bestCandScore = score;
          bestCand = cand;
          bestEval = ev;
        }
      }

      // 候选必须真的更安全（威胁更低）才覆盖原意图
      if (bestCand && bestEval && bestEval.threat < desiredEval.threat - 0.02 &&
          bestCandScore > desiredScore) {
        finalMove = bestCand.move;
        finalTurn = bestCand.turn;
        // 躲避承诺：记住这个动作，接下来一小段时间内不再重新评估方向。
        // 坦克有惯性，每帧重选会导致"这帧往左、下帧往右"，两边都没躲开。
        tank.aiState.dodgeHold = 0.22;
        tank.aiState.dodgeMove = bestCand.move;
        tank.aiState.dodgeTurn = bestCand.turn;
      }
    }
  }

  // 躲避承诺期内：沿用已选定的躲避动作，直到承诺到期或威胁明显解除。
  // 旧版这里只递减计数、从不真正锁定动作，等于没起作用。
  if (tank.aiState.dodgeHold > 0) {
    tank.aiState.dodgeHold -= dt;
    const stillThreatened = evaluateDodgeReaction(tank, 0, 0).threat > DODGE_TRIGGER * 0.55;
    if (stillThreatened) {
      finalMove = tank.aiState.dodgeMove;
      finalTurn = tank.aiState.dodgeTurn;
    } else {
      tank.aiState.dodgeHold = 0;   // 威胁解除，立刻放开去追目标
    }
  }

  noteDodgeMovement(tank, desiredMove, desiredTurn, finalMove, finalTurn);
  applyTankControls(tank, finalMove, finalTurn, wantFire, dt);
}

function moveTank(tank, moveCmd, turnCmd, dt) {
  const rotScale = Math.min(1.3, 0.65 + (activeRules.tankSpeed / 105) * 0.35);
  tank.angle = normalizeAngle(tank.angle + turnCmd * TANK_ROT_SPEED * rotScale * dt);

  if (moveCmd !== 0) {
    const baseSpd = moveCmd > 0 ? activeRules.tankSpeed : activeRules.tankSpeed * 0.72;
    tank.x += Math.cos(tank.angle) * baseSpd * moveCmd * dt;
    tank.y += Math.sin(tank.angle) * baseSpd * moveCmd * dt;
    resolveTankWallCollision(tank);
  }
}

function applyTankControls(tank, moveCmd, turnCmd, wantFire, dt) {
  moveTank(tank, moveCmd, turnCmd, dt);
  if (tank.gatlingLeft > 0) {
    tank.gatlingTimer -= dt;
    if (tank.gatlingTimer <= 0) {
      tank.gatlingLeft--;
      tank.gatlingTimer = 0.10;
      const spread = (gameplayRandom() - 0.5) * 0.14;
      const a = tank.angle + spread;
      const bSpd = activeRules.bulletSpeed * 1.12;
      const spawnDist = TANK_RADIUS + BULLET_RADIUS + 4.5;
      gameState.bullets.push({
        x: tank.x + Math.cos(tank.angle) * spawnDist,
        y: tank.y + Math.sin(tank.angle) * spawnDist,
        vx: Math.cos(a) * bSpd,
        vy: Math.sin(a) * bSpd,
        radius: 2.4,
        life: Math.min(3.2, activeRules.bulletLife),
        age: 0,
        ownerId: tank.id,
        type: 'gatling',
        color: '#18181b'
      });
      tank.shotsFired += 1;
    }
  } else if (wantFire) {
    fireTankWeapon(tank);
  }
}

// ==================== 11. 物理步进与胜负结算 ====================
function recordTankMotion(tank) {
  const trail = tank.aiState.motionTrail;
  const last = trail.at(-1);
  if (!last || Math.hypot(tank.x - last.x, tank.y - last.y) > 1.5) {
    trail.push({x: tank.x, y: tank.y, tick: gameState.physicsTickCount});
    if (trail.length > 100) trail.shift();
  }
}

function stepPhysics(dt) {
  if (gameState.paused) return;
  if (gameState.phase !== 'playing' && gameState.phase !== 'ending') return;

  gameState.physicsTickCount++;

  if (gameState.phase === 'playing') {
    gameState.roundTime += dt;
    gameState.powerupSpawnTimer -= dt;
    if (gameState.powerupSpawnTimer <= 0) {
      spawnPowerup();
      gameState.powerupSpawnTimer = activeRules.powerupInterval;
    }
  }

  const anyShield = gameState.tanks.some(t => t.alive && t.shieldTimer > 0);
  // 仅在实时对战态刷新该角标；回放态由 updateReplayTimeUI 按帧接管
  if (!isDodgePreview) {
    document.getElementById('shieldToast').classList.toggle('hidden', !anyShield || gameState.phase !== 'playing');
  }

  // 1) 预先计算所有在场子弹的前瞻反弹轨迹（供全部 AI 共享）
  buildBulletTrajectories();

  // 2) 更新每辆坦克控制与移动
  for (const tank of gameState.tanks) {
    if (!tank.alive) continue;
    if (tank.fireTimer > 0) tank.fireTimer -= dt;
    if (tank.shieldTimer > 0) tank.shieldTimer = Math.max(0, tank.shieldTimer - dt);

    recordTankMotion(tank);
    if (gameState.playerTankId === tank.id) {
      let move = 0, turn = 0;
      if (keys.up) move += 1;
      if (keys.down) move -= 1;
      if (keys.left) turn -= 1;
      if (keys.right) turn += 1;
      const wantFire = keys.fire || keys.fireJustPressed;
      keys.fireJustPressed = false;
      applyTankControls(tank, move, turn, wantFire, dt);
    } else if (!tank.strategy.pluginReady || !updatePluginAI(tank, dt)) {
      updateTankAI(tank, dt);
    }

    for (let i = gameState.powerups.length - 1; i >= 0; i--) {
      const p = gameState.powerups[i];
      if (Math.hypot(tank.x - p.x, tank.y - p.y) < TANK_RADIUS + POWERUP_HALF) {
        tank.weapon = p.type;
        tank.itemsPicked += 1;
        gameState.powerups.splice(i, 1);
      }
    }
  }

  // 3) 刚体防重叠求解（3次迭代 + 墙壁修正）
  resolveAllTankCollisions();

  const dodgeObservers = prepareDodgeObservers(dt);

  // 4) 更新炮弹与精确反射
  for (let i = gameState.bullets.length - 1; i >= 0; i--) {
    const b = gameState.bullets[i];
    if (b.dodgeId === undefined) {
      b.dodgeId = ++gameState.nextProjectileId;
      b.dodgeLeg = 0;
    }
    b.life -= dt;
    b.age += dt;
    if (b.life <= 0) {
      gameState.bullets.splice(i, 1);
      continue;
    }

    if (b.type === 'missile') updateMissileGuidance(b, dt);

    const subSteps = 2;
    const subDt = dt / subSteps;
    let destroyed = false;

    for (let s = 0; s < subSteps; s++) {
      b.x += b.vx * subDt;
      b.y += b.vy * subDt;

      let reflected = false;
      const hitDist = b.radius + WALL_HALF;
      for (const w of gameState.walls) {
        const cp = closestPointOnSegment(b.x, b.y, w.x1, w.y1, w.x2, w.y2);
        const dx = b.x - cp.x;
        const dy = b.y - cp.y;
        const dist = Math.hypot(dx, dy);
        if (dist < hitDist && dist > 0.0001) {
          const nx = dx / dist;
          const ny = dy / dist;
          b.x += nx * (hitDist - dist);
          b.y += ny * (hitDist - dist);
          const dot = b.vx * nx + b.vy * ny;
          if (dot < 0) {
            b.vx -= 2 * dot * nx;
            b.vy -= 2 * dot * ny;
            reflected = true;
            if (b.type === 'missile') b.angle = Math.atan2(b.vy, b.vx);
          }
        }
      }

      for (const tank of gameState.tanks) {
        if (!tank.alive) continue;
        // 发射后 0.15s 内仅免疫发射者自身
        if (tank.id === b.ownerId && b.age < SELF_IMMUNITY_TIME) continue;
        if (tank.id === b.ownerId && !activeRules.allowSelfDamage) continue;

        if (Math.hypot(tank.x - b.x, tank.y - b.y) < TANK_RADIUS + b.radius - 1) {
          killTank(tank, b.ownerId);
          destroyed = true;
          break;
        }
      }
      if (!destroyed) observeDodgePasses(dodgeObservers, b, reflected);
      if (reflected) b.dodgeLeg++;
      if (destroyed) break;
    }

    if (destroyed) gameState.bullets.splice(i, 1);
  }

  finishDodgePasses(dodgeObservers);

  // 5) 更新特效
  for (const p of gameState.powerups) p.pulse += dt * 4;
  for (let i = gameState.lasers.length - 1; i >= 0; i--) {
    gameState.lasers[i].life -= dt;
    if (gameState.lasers[i].life <= 0) gameState.lasers.splice(i, 1);
  }
  for (let i = gameState.particles.length - 1; i >= 0; i--) {
    const pt = gameState.particles[i];
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vx *= 0.94;
    pt.vy *= 0.94;
    pt.life -= dt;
    if (pt.life <= 0) gameState.particles.splice(i, 1);
  }

  // 6) 30fps 回放录制
  // 聚焦期间加倍录制密度（每 tick 一帧）：回放按 30fps 播放时，
  // 这段就会自然呈现为慢镜头，和实时看到的节奏一致
  const recordEvery = gameState.dodgeFocus ? 1 : 2;
  if (!isDodgePreview && gameState.physicsTickCount % recordEvery === 0) recordReplayFrame();

  // 7) 胜负判定
  const aliveTanks = gameState.tanks.filter(t => t.alive);
  if (gameState.phase === 'playing' && aliveTanks.length <= 1) {
    gameState.phase = 'ending';
    gameState.endingTimer = 1.4;
  }

  if (gameState.phase === 'ending') {
    gameState.endingTimer -= dt;
    if (gameState.endingTimer <= 0) {
      if (isDodgePreview) gameState.phase = 'finished';
      else finishRound();
    }
  }
}

function updateMissileGuidance(m, dt) {
  let target = null, minD = Infinity;
  for (const t of gameState.tanks) {
    if (!t.alive) continue;
    if (t.id === m.ownerId && m.age < 0.7) continue;
    if (t.id === m.ownerId && !activeRules.allowSelfDamage) continue;
    const d = Math.hypot(t.x - m.x, t.y - m.y);
    if (d < minD) { minD = d; target = t; }
  }
  if (!target) return;

  const { rows, cols, cellSize } = mazeDim;
  const mr = Math.max(0, Math.min(rows - 1, Math.floor(m.y / cellSize)));
  const mc = Math.max(0, Math.min(cols - 1, Math.floor(m.x / cellSize)));
  const tr = Math.max(0, Math.min(rows - 1, Math.floor(target.y / cellSize)));
  const tc = Math.max(0, Math.min(cols - 1, Math.floor(target.x / cellSize)));

  let aimX = target.x, aimY = target.y;
  const next = findNextCellBFS(mr, mc, tr, tc);
  if (next && next.dist > 1) {
    aimX = next.c * cellSize + cellSize / 2;
    aimY = next.r * cellSize + cellSize / 2;
  }

  const desired = Math.atan2(aimY - m.y, aimX - m.x);
  const diff = normalizeAngle(desired - m.angle);
  const turnRate = 5.2 * dt;
  m.angle += Math.max(-turnRate, Math.min(turnRate, diff));

  const spd = activeRules.bulletSpeed * 0.95;
  m.vx = Math.cos(m.angle) * spd;
  m.vy = Math.sin(m.angle) * spd;

  if (!isDodgePreview && Math.random() < 0.4) {
    gameState.particles.push({
      x: m.x, y: m.y,
      vx: (Math.random() - 0.5) * 16, vy: (Math.random() - 0.5) * 16,
      life: 0.2, maxLife: 0.2, size: 2.2, color: '#ef4444'
    });
  }
}

function finishRound() {
  gameState.phase = 'finished';
  gameState.completedRounds = Math.min(activeRules.maxRounds, gameState.completedRounds + 1);
  recordReplayFrame();
  replayState.hasRecording = replayState.frames.length > 1;

  const aliveTanks = gameState.tanks.filter(t => t.alive);
  let winner = null;
  if (aliveTanks.length === 1) {
    winner = aliveTanks[0];
    winner.survivalTime = gameState.roundTime;
    winner.deathReason = '存活获胜';
    gameState.seasonStats.get(winner.id).wins += 1;
  }

  const rows = gameState.tanks.map(t => ({
    id: t.id, name: t.name, color: t.color, darkColor: t.darkColor,
    alive: t.alive, kills: t.roundKills, shots: t.shotsFired, items: t.itemsPicked,
    survivalTime: t.alive ? gameState.roundTime : t.survivalTime,
    deathReason: t.alive ? '存活获胜' : (t.deathReason || '阵亡')
  })).sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    if (Math.abs(b.survivalTime - a.survivalTime) > 0.01) return b.survivalTime - a.survivalTime;
    return b.kills - a.kills;
  });

  gameState.roundSummary = {
    roundNumber: gameState.roundNumber,
    duration: gameState.roundTime,
    winner,
    rows
  };

  document.getElementById('dockBtnReplay').disabled = !replayState.hasRecording;
  document.getElementById('shieldToast').classList.add('hidden');
  updateDockPlayButton();
  updateUI();
  openSummaryModal();
}

// ==================== 12. 30fps 回放系统 ====================
const REPLAY_MAX_FRAMES = 27000; // 30fps × 900s：足以覆盖 100 局长赛季
let replayOverflowWarned = false;

function recordReplayFrame() {
  if (replayState.frames.length >= REPLAY_MAX_FRAMES) {
    // 超上限后停录（保留开头完整片段），并在控制台给出一次提示
    if (!replayOverflowWarned) {
      replayOverflowWarned = true;
      console.warn('[replay] 回放帧已达上限，后续片段不再录制');
    }
    return;
  }
  replayState.frames.push({
    t: gameState.roundTime,
    tanks: gameState.tanks.map(t => ({
      id: t.id, name: t.name, color: t.color, darkColor: t.darkColor,
      x: Math.round(t.x * 10) / 10,
      y: Math.round(t.y * 10) / 10,
      angle: Math.round(t.angle * 100) / 100,
      alive: t.alive,
      shieldTimer: t.shieldTimer,
      weapon: t.weapon
    })),
    bullets: gameState.bullets.map(b => ({
      dodgeId: b.dodgeId,
      x: Math.round(b.x * 10) / 10,
      y: Math.round(b.y * 10) / 10,
      angle: b.angle || 0,
      radius: b.radius,
      type: b.type,
      color: b.color
    })),
    powerups: gameState.powerups.map(p => ({
      x: p.x, y: p.y, type: p.type, rot: p.rot, pulse: p.pulse
    })),
    lasers: gameState.lasers.map(l => ({
      points: l.points, life: l.life, maxLife: l.maxLife
    })),
    particles: gameState.particles.map(pt => ({
      x: Math.round(pt.x * 10) / 10,
      y: Math.round(pt.y * 10) / 10,
      life: pt.life, maxLife: pt.maxLife, size: pt.size, color: pt.color
    })),
    // 聚焦特效快照：回放时据此还原镜头推近与轨迹
    focus: snapshotDodgeFocus()
  });
}

function enterReplayMode() {
  // 对战中/暂停中都能直接进入回放：先把当前已录制的片段定格为可回放内容
  if ((gameState.phase === 'playing' || gameState.phase === 'ending') && replayState.frames.length > 1) {
    replayState.hasRecording = true;
    document.getElementById('dockBtnReplay').disabled = false;
  }
  if (!replayState.hasRecording || replayState.frames.length === 0) return;
  closeAllModals(false);

  replayState.returnPhase = gameState.phase === 'replay' ? replayState.returnPhase : gameState.phase;
  gameState.phase = 'replay';
  replayState.index = 0;
  replayState.playing = true;
  // 回放期间强制隐藏实时 HUD 提示（护盾/接管等属于实时态，避免残留）
  document.getElementById('shieldToast').classList.add('hidden');

  const scrubber = document.getElementById('replayScrubber');
  scrubber.max = String(replayState.frames.length - 1);
  scrubber.value = '0';

  document.getElementById('replayBadge').classList.remove('hidden');
  document.getElementById('replayControlBar').classList.remove('hidden');
  document.getElementById('floatingDock').classList.add('hidden');
  document.getElementById('waitingOverlay').classList.add('hidden');
  setReplayBtn('pause');
  syncReplayExportHint();

  resizeCanvas();
  updateReplayTimeUI();
  updateStatusBadge();
}

function exitReplayMode(reopenSummary = true) {
  const leavingFromReplay = gameState.phase === 'replay';
  gameState.phase = replayState.returnPhase || 'finished';
  replayState.playing = false;
  replayState.returnPhase = null;
  if (leavingFromReplay) {
    // 复位回放 UI，避免下次进入时沿用上次的播放态/进度
    setReplayBtn('pause');
    document.getElementById('replayScrubber').value = '0';
  }
  lastFrameTime = 0; // 丢弃回放期间累积的时间差，避免退出后物理大跳步

  document.getElementById('replayBadge').classList.add('hidden');
  document.getElementById('replayControlBar').classList.add('hidden');
  document.getElementById('floatingDock').classList.remove('hidden');

  resizeCanvas();

  if (gameState.phase === 'finished') {
    document.getElementById('timerDisplay').textContent = formatTime(gameState.roundTime);
    if (reopenSummary && gameState.roundSummary) openSummaryModal();
  } else if (gameState.phase === 'waiting') {
    document.getElementById('waitingOverlay').classList.remove('hidden');
  }

  updateDockPlayButton();
  updateStatusBadge();
}

function updateReplayTimeUI() {
  if (!replayState.frames.length) return;
  const idx = Math.max(0, Math.min(replayState.frames.length - 1, Math.floor(replayState.index)));
  const currT = replayState.frames[idx].t;
  const totalT = replayState.frames[replayState.frames.length - 1].t;
  document.getElementById('replayTimeText').textContent = `${formatTimePadded(currT)} / ${formatTimePadded(totalT)}`;
  document.getElementById('timerDisplay').textContent = formatTime(currT);
  document.getElementById('replayScrubber').value = String(idx);
  // 护盾角标跟随回放帧（拖动进度条时也能正确反映当时状态）
  const anyShield = replayState.frames[idx].tanks.some(t => t.alive && t.shieldTimer > 0);
  document.getElementById('shieldToast').classList.toggle('hidden', !anyShield);
}

// ==================== 13. Canvas 2D 渲染引擎 ====================
/**
 * 把一帧画面画到指定 2D 上下文的指定矩形内。
 * 实时渲染与视频导出共用同一套绘制代码，保证导出的画面与回放所见完全一致。
 */
function drawScene(c, frame, dim, walls, w, h, opts = {}) {
  const isReplay = !!opts.isReplay;
  const scaleX = w / dim.virtualW;
  const scaleY = h / dim.virtualH;

  // 聚焦镜头：以目标坦克为中心推近，世界层整体做缩放+平移
  const cam = opts.camera || null;

  c.save();
  c.scale(scaleX, scaleY);

  // 镜头变换（只作用于世界层，HUD 标注随后单独画，不跟着缩放）
  if (cam && cam.k > 0.001) {
    const z = cam.zoom;
    const { fx, fy } = computeFocusAnchor(cam.tank, dim, z);
    c.translate(dim.virtualW / 2, dim.virtualH / 2);
    c.scale(z, z);
    c.translate(-fx, -fy);
  }

  // 1) 浅灰地面
  c.fillStyle = '#e6e6e6';
  c.fillRect(0, 0, dim.virtualW, dim.virtualH);

  // 2) 武器道具箱
  for (const p of frame.powerups) drawPowerup(c, p);

  // 3) 激光束
  for (const l of frame.lasers) {
    const alpha = Math.max(0, l.life / l.maxLife);
    c.save();
    c.beginPath();
    c.moveTo(l.points[0].x, l.points[0].y);
    for (let i = 1; i < l.points.length; i++) c.lineTo(l.points[i].x, l.points[i].y);
    c.strokeStyle = `rgba(239, 68, 68, ${alpha})`;
    c.lineWidth = 6 * alpha + 1.5;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.stroke();
    c.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.9})`;
    c.lineWidth = 2 * alpha;
    c.stroke();
    c.restore();
  }

  // 3.5) 聚焦特效：近弹来袭方向与坦克走位轨迹
  if (cam && cam.k > 0.001) {
    drawDodgeThreats(c, cam);
    drawDodgeTrail(c, cam);
  }

  // 4) 坦克主体
  for (const tank of frame.tanks) {
    if (!tank.alive) continue;
    const isFocusTarget = cam && cam.k > 0.001 && tank.id === cam.focus.tankId;
    drawTank(c, tank, isReplay, opts.playerTankId, isFocusTarget ? cam.k : 0);
  }

  // 5) 炮弹
  for (const b of frame.bullets) {
    c.save();
    if (cam && b.dodgeId !== undefined && cam.focus.threats.some(threat => threat.id === b.dodgeId)) {
      c.strokeStyle = '#dc2626';
      c.globalAlpha = cam.k * 0.85;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(b.x, b.y, b.radius + 4, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }
    if (b.type === 'missile') {
      c.translate(b.x, b.y);
      c.rotate(b.angle);
      c.fillStyle = '#dc2626';
      c.beginPath();
      c.moveTo(7, 0);
      c.lineTo(-5, -4);
      c.lineTo(-3, 0);
      c.lineTo(-5, 4);
      c.closePath();
      c.fill();
      c.strokeStyle = '#111';
      c.lineWidth = 1;
      c.stroke();
    } else {
      c.fillStyle = b.color;
      c.beginPath();
      c.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  // 6) 粒子特效
  for (const pt of frame.particles) {
    const alpha = Math.max(0, pt.life / pt.maxLife);
    c.fillStyle = pt.color;
    c.globalAlpha = alpha;
    c.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
  }
  c.globalAlpha = 1;

  // 7) 粗黑迷宫墙体
  c.strokeStyle = '#1a1a1a';
  c.lineWidth = WALL_THICK;
  c.lineCap = 'square';
  c.beginPath();
  for (const w2 of walls) {
    c.moveTo(w2.x1, w2.y1);
    c.lineTo(w2.x2, w2.y2);
  }
  c.stroke();

  // 8) 坦克名称标签
  for (const tank of frame.tanks) {
    if (!tank.alive) continue;
    drawTankLabel(c, tank);
  }

  c.restore();

  // 9) 聚焦特效的屏幕层标注（不随镜头缩放，始终清晰可读）
  if (cam && cam.k > 0.001) drawDodgeFocusHUD(c, cam, w, h, dim, isReplay);
}

/** The red guides show only the next short segment of an incoming projectile. */
function drawDodgeThreats(c, cam) {
  c.save();
  c.setLineDash([6, 5]);
  c.strokeStyle = '#dc2626';
  c.globalAlpha = 0.62 * cam.k;
  c.lineWidth = 2;
  for (const path of cam.focus.threats) {
    c.beginPath();
    c.moveTo(path.x1, path.y1);
    c.lineTo(path.x2, path.y2);
    c.stroke();
  }
  c.restore();
}

/** 躲避轨迹：把坦克这段的走位画成一条发光残影线 */
function drawDodgeTrail(c, cam) {
  const f = cam.focus;
  const k = cam.k;
  const pts = [...f.trail, ...f.live];
  if (pts.length < 2) return;

  // 只取最近一段，避免线拉得太长
  const recent = pts.slice(-DODGE_TRAIL_MAX);

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';

  // 1) 白色底衬：在任何背景上都能看清轨迹走向
  c.beginPath();
  c.moveTo(recent[0].x, recent[0].y);
  for (let i = 1; i < recent.length; i++) c.lineTo(recent[i].x, recent[i].y);
  c.strokeStyle = '#ffffff';
  c.globalAlpha = 0.9 * k;
  c.lineWidth = 20;
  c.stroke();

  // 2) 深色描边
  c.beginPath();
  c.moveTo(recent[0].x, recent[0].y);
  for (let i = 1; i < recent.length; i++) c.lineTo(recent[i].x, recent[i].y);
  c.strokeStyle = 'rgba(24,24,27,0.92)';
  c.globalAlpha = 0.6 * k;
  c.lineWidth = 14;
  c.stroke();

  // 3) 坦克配色的主线：整段一次描出，避免逐段叠加导致发黑
  const grad = c.createLinearGradient(recent[0].x, recent[0].y,
                                       recent[recent.length - 1].x, recent[recent.length - 1].y);
  grad.addColorStop(0, f.color + '22');
  grad.addColorStop(0.55, f.color + 'aa');
  grad.addColorStop(1, f.color);
  c.beginPath();
  c.moveTo(recent[0].x, recent[0].y);
  for (let i = 1; i < recent.length; i++) c.lineTo(recent[i].x, recent[i].y);
  c.strokeStyle = grad;
  c.globalAlpha = k;
  c.lineWidth = 8;
  c.stroke();

  // 4) 躲避瞬间的标记：白心圆点 + 配色外圈，带轻微脉冲
  //    躲避点常常挤在一起，太密会连成"珍珠链"，这里做最小间距过滤
  const marks = f.marks || f.trail;
  const shown = [];
  for (const m of marks) {
    if (shown.every(s => Math.hypot(s.x - m.x, s.y - m.y) > 26)) shown.push(m);
  }
  const pulse = 1 + 0.18 * Math.sin(performance.now() / 110);
  for (let i = 0; i < shown.length; i++) {
    const p = shown[i];
    const age = (i + 1) / shown.length;
    const r = (8 + 3 * age) * pulse;
    c.globalAlpha = (0.55 + 0.45 * age) * k;
    c.beginPath();
    c.arc(p.x, p.y, r, 0, Math.PI * 2);
    c.fillStyle = '#ffffff';
    c.fill();
    c.strokeStyle = '#18181b';
    c.lineWidth = 2;
    c.stroke();
    c.strokeStyle = f.color;
    c.lineWidth = 3.5;
    c.stroke();
  }

  c.globalAlpha = 1;
  c.restore();
}

/** 聚焦特效的屏幕标注：暗角、瞄准框、"极限闪避"标题、躲避次数 */
function drawDodgeFocusHUD(c, cam, w, h, dim, isReplay = false) {
  const f = cam.focus;
  const k = cam.k;
  const t = f.t;

  c.save();
  // 暗角：把注意力压到画面中心
  const vg = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.18,
                                     w / 2, h / 2, Math.max(w, h) * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, `rgba(0,0,0,${0.55 * k})`);
  c.fillStyle = vg;
  c.fillRect(0, 0, w, h);

  // 目标处的锁定框：跟随镜头变换后的实际屏幕位置
  const scaleX = w / dim.virtualW;
  const scaleY = h / dim.virtualH;
  const z = cam.zoom;
  const { fx, fy } = computeFocusAnchor(cam.tank, dim, z);
  const sx = (dim.virtualW / 2 + (cam.tank.x - fx) * z) * scaleX;
  const sy = (dim.virtualH / 2 + (cam.tank.y - fy) * z) * scaleY;
  const R = (TANK_RADIUS + 16) * z * Math.min(scaleX, scaleY);

  c.globalAlpha = k;
  c.strokeStyle = f.color;
  c.lineWidth = 2.5;
  // 四角括号
  const arm = R * 0.55;
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  for (const [dx, dy] of corners) {
    c.beginPath();
    c.moveTo(sx + dx * R, sy + dy * R - dy * arm);
    c.lineTo(sx + dx * R, sy + dy * R);
    c.lineTo(sx + dx * R - dx * arm, sy + dy * R);
    c.stroke();
  }

  // 旋转的扫描环
  c.beginPath();
  c.arc(sx, sy, R * 1.28, t * 2.2, t * 2.2 + Math.PI * 1.25);
  c.strokeStyle = f.color;
  c.globalAlpha = 0.5 * k;
  c.lineWidth = 2;
  c.stroke();

  // 标题条（按画布尺寸自适应，窄屏下等比缩小）
  c.globalAlpha = k;
  const ui = Math.max(0.62, Math.min(1, w / 900));   // UI 缩放系数
  const pad = 14 * ui;
  const barH = 34 * ui;
  const label = '极限闪避';
  const sub = f.count ? `${f.threatCount} 次来袭，${f.count} 次关键走位` : '近弹逼近';

  c.font = `900 ${Math.round(19 * ui)}px Inter, "PingFang SC", sans-serif`;
  const lw = c.measureText(label).width;
  c.font = `700 ${Math.round(12 * ui)}px Inter, "PingFang SC", sans-serif`;
  const sw = c.measureText(sub).width;
  const boxW = Math.max(lw, sw) + pad * 2;
  const boxX = 16 * ui;
  // 回放时左上角有「回放中」角标，标题条下移避让
  const boxY = (isReplay ? 46 : 16) * ui;

  // 背板
  c.fillStyle = 'rgba(24,24,27,0.88)';
  c.beginPath();
  if (c.roundRect) c.roundRect(boxX, boxY, boxW, barH + 20 * ui, 10 * ui);
  else c.rect(boxX, boxY, boxW, barH + 20 * ui);
  c.fill();

  // 左侧色条
  c.fillStyle = f.color;
  c.fillRect(boxX, boxY, 4 * ui, barH + 20 * ui);

  // 文字
  c.textAlign = 'left';
  c.textBaseline = 'top';
  c.font = `900 ${Math.round(19 * ui)}px Inter, "PingFang SC", sans-serif`;
  c.fillStyle = '#ffffff';
  c.fillText(label, boxX + pad, boxY + 7 * ui);
  c.font = `700 ${Math.round(12 * ui)}px Inter, "PingFang SC", sans-serif`;
  c.fillStyle = f.color;
  c.fillText(sub, boxX + pad, boxY + 30 * ui);

  // 右上角慢镜头提示
  c.font = `800 ${Math.round(11 * ui)}px Inter, "PingFang SC", sans-serif`;
  c.textAlign = 'right';
  c.fillStyle = 'rgba(255,255,255,0.9)';
  const slowLabel = f.slowmo >= 0.999
    ? '原速播放'
    : `慢镜头 ${f.slowmo.toFixed(2)}x`;
  c.fillText(slowLabel, w - 16 * ui, 20 * ui);

  // 底部进度条
  const prog = Math.min(1, t / f.duration);
  c.fillStyle = 'rgba(255,255,255,0.18)';
  c.fillRect(0, h - 4, w, 4);
  c.fillStyle = f.color;
  c.fillRect(0, h - 4, w * (1 - prog), 4);

  c.globalAlpha = 1;
  c.restore();
}

function render() {
  const isReplay = gameState.phase === 'replay' && replayState.frames.length > 0;
  const frame = isReplay
    ? replayState.frames[Math.max(0, Math.min(replayState.frames.length - 1, Math.floor(replayState.index)))]
    : gameState;
  const dim = isReplay ? replayState.mazeSnapshot : mazeDim;
  const walls = isReplay ? replayState.mazeSnapshot.walls : gameState.walls;

  // 回放：从录制帧里还原聚焦镜头；实时：读取当前特效状态
  const cam = isReplay ? replayFocusCamera(frame.focus, frame) : getDodgeFocusCamera();

  drawScene(ctx, frame, dim, walls, canvas.width, canvas.height, {
    isReplay,
    playerTankId: gameState.playerTankId,
    camera: cam
  });
}

function drawTank(c, tank, isReplay, playerTankId = null, focusGlow = 0) {
  c.save();
  c.translate(tank.x, tank.y);

  // 聚焦特效：目标坦克的高亮光晕（呼吸脉动）
  if (focusGlow > 0) {
    c.save();
    const pulse = 0.75 + 0.25 * Math.sin(performance.now() / 130);
    const g = c.createRadialGradient(0, 0, TANK_RADIUS * 0.4, 0, 0, TANK_RADIUS * 3.2);
    g.addColorStop(0, tank.color + 'cc');
    g.addColorStop(0.45, tank.color + '44');
    g.addColorStop(1, tank.color + '00');
    c.globalAlpha = focusGlow * pulse;
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, TANK_RADIUS * 3.2, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  // 开局护盾半透明光环
  if (tank.shieldTimer > 0) {
    c.save();
    c.strokeStyle = 'rgba(14, 165, 233, 0.85)';
    c.fillStyle = 'rgba(14, 165, 233, 0.14)';
    c.lineWidth = 2;
    c.setLineDash([4, 3]);
    c.beginPath();
    c.arc(0, 0, TANK_RADIUS + 6, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.restore();
  }

  // 玩家接管标识光圈
  if (!isReplay && playerTankId === tank.id) {
    c.save();
    c.strokeStyle = tank.color;
    c.lineWidth = 2;
    c.setLineDash([3, 3]);
    c.beginPath();
    c.arc(0, 0, TANK_RADIUS + 4, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  }

  c.rotate(tank.angle);

  // 履带
  c.fillStyle = '#27272a';
  c.fillRect(-12.5, -12, 25, 4.8);
  c.fillRect(-12.5, 7.2, 25, 4.8);

  // 车身
  c.fillStyle = tank.color;
  c.strokeStyle = '#111111';
  c.lineWidth = 1.6;
  c.fillRect(-10.5, -8.2, 21, 16.4);
  c.strokeRect(-10.5, -8.2, 21, 16.4);

  // 炮管
  c.fillStyle = tank.weapon ? '#f59e0b' : tank.darkColor;
  c.fillRect(2, -2.4, 15.5, 4.8);
  c.strokeRect(2, -2.4, 15.5, 4.8);

  // 炮塔
  c.fillStyle = tank.color;
  c.beginPath();
  c.arc(-1, 0, 6, 0, Math.PI * 2);
  c.fill();
  c.stroke();

  c.restore();
}

function drawTankLabel(c, tank) {
  c.save();
  c.font = '700 11px Inter, sans-serif';
  c.textAlign = 'center';
  const weaponTag = tank.weapon ? ` [${getWeaponLabel(tank.weapon)}]` : '';
  const text = `${tank.name}${weaponTag}`;
  const lx = tank.x;
  const ly = tank.y - TANK_RADIUS - 8;

  c.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  c.lineWidth = 3;
  c.strokeText(text, lx, ly);
  c.fillStyle = tank.color;
  c.fillText(text, lx, ly);
  c.restore();
}

function drawPowerup(c, p) {
  c.save();
  c.translate(p.x, p.y);
  c.rotate(p.rot);
  const scale = 1 + Math.sin(p.pulse) * 0.05;
  c.scale(scale, scale);

  c.fillStyle = '#a1a1aa';
  c.strokeStyle = '#27272a';
  c.lineWidth = 1.8;
  c.fillRect(-10.5, -10.5, 21, 21);
  c.strokeRect(-10.5, -10.5, 21, 21);

  c.fillStyle = '#18181b';
  c.strokeStyle = '#18181b';
  c.lineWidth = 1.8;

  if (p.type === 'shotgun') {
    c.beginPath();
    c.arc(-4, -4, 2, 0, Math.PI * 2);
    c.arc(4, 0, 2, 0, Math.PI * 2);
    c.arc(-4, 4, 2, 0, Math.PI * 2);
    c.fill();
  } else if (p.type === 'laser') {
    c.beginPath();
    c.moveTo(2, -6.5);
    c.lineTo(-4, 0);
    c.lineTo(1, 0);
    c.lineTo(-2, 6.5);
    c.stroke();
  } else if (p.type === 'missile') {
    c.beginPath();
    c.moveTo(0, -6);
    c.lineTo(5, 5);
    c.lineTo(0, 2);
    c.lineTo(-5, 5);
    c.closePath();
    c.fill();
  } else if (p.type === 'gatling') {
    c.fillRect(-5.5, -4.8, 11, 2.2);
    c.fillRect(-5.5, -1.1, 11, 2.2);
    c.fillRect(-5.5, 2.6, 11, 2.2);
  }
  c.restore();
}

// ==================== 13.5 回放导出为视频 ====================
// 思路：把回放帧按 30fps 重绘到离屏 canvas，用 canvas.captureStream(0) +
// track.requestFrame() 精确推帧，交给 MediaRecorder 编码，最后拼成 Blob 下载。
// 编码按真实时间推进（每帧等 1/30s），这样 MediaRecorder 记录的时长才和回放一致。
const EXPORT_FPS = 30;

const EXPORT_FORMATS = [
  { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4', label: 'MP4' },
  { mime: 'video/mp4',                    ext: 'mp4', label: 'MP4' },
  { mime: 'video/webm;codecs=vp9',        ext: 'webm', label: 'WebM' },
  { mime: 'video/webm;codecs=vp8',        ext: 'webm', label: 'WebM' },
  { mime: 'video/webm',                   ext: 'webm', label: 'WebM' }
];

let replayExportJob = null;

function pickExportFormat() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const f of EXPORT_FORMATS) {
    try { if (MediaRecorder.isTypeSupported(f.mime)) return f; } catch (_) { /* 忽略不支持的类型 */ }
  }
  return null;
}

function setReplayExportUI(busy, text) {
  const btn = document.getElementById('btnReplayDownload');
  const label = document.getElementById('replayExportText');
  if (btn) {
    btn.classList.toggle('busy', busy);
    btn.innerHTML = busy
      ? `${ic('x')}<span>取消导出</span>`
      : `${ic('download')}<span>下载视频</span>`;
  }
  if (label) {
    label.textContent = text || '';
    label.classList.toggle('hidden', !text);
  }
}

// 把右侧提示改成"实际会用的封装格式 · 30fps"，避免写死
function syncReplayExportHint() {
  const hint = document.getElementById('replayExportHint');
  if (!hint) return;
  const fmt = pickExportFormat();
  hint.textContent = fmt ? `${fmt.label} · 30fps` : '不支持导出';
}

function sleepUntil(targetMs) {
  const delay = targetMs - performance.now();
  return new Promise(resolve => setTimeout(resolve, delay > 0 ? delay : 0));
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 立刻 revoke 会让部分浏览器（Safari）拿不到数据，延后释放
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// --- WebM 时长补丁 ---
// MediaRecorder 产出的是"直播流"式 WebM：Segment/Cluster 长度未知、Info 里没有 Duration，
// 播放器因此不显示时长、也拖不动进度条。这里往 Info 里补一个 Duration 元素。
function readEbmlVint(d, o) {
  const first = d[o];
  if (!first) return null;
  let zeros = 0;
  let mask = 0x80;
  while (!(first & mask)) { zeros++; mask >>= 1; }
  const len = zeros + 1;
  if (o + len > d.length) return null;
  let val = first & (mask - 1);
  let allOnes = val === mask - 1;
  for (let i = 1; i < len; i++) {
    const byte = d[o + i];
    if (byte !== 0xff) allOnes = false;
    val = val * 256 + byte;
  }
  return { val, len, unknown: allOnes };
}

function writeEbmlSize(size) {
  // 固定用 8 字节长度描述，省去按需选择位宽的麻烦（多几个字节无妨）
  const out = new Uint8Array(8);
  out[0] = 0x01;
  let v = size;
  for (let i = 7; i >= 1; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
  return out;
}

function patchWebmDuration(bytes, durationMs) {
  try {
    const d = bytes;
    // 1) 跳过 EBML 头，定位 Segment
    let o = 0;
    const head = readEbmlVint(d, 4);
    if (!head) return null;
    o = 4 + head.len + head.val;            // EBML 头之后
    if (d[o] !== 0x18 || d[o + 1] !== 0x53 || d[o + 2] !== 0x80 || d[o + 3] !== 0x67) return null;
    const segSize = readEbmlVint(d, o + 4);
    if (!segSize) return null;
    let p = o + 4 + segSize.len;

    // 2) 在 Segment 顶层找 Info(0x1549A966)
    const limit = segSize.unknown ? Math.min(d.length, p + 4096) : p + segSize.val;
    while (p < limit) {
      const id = (d[p] << 24 | d[p + 1] << 16 | d[p + 2] << 8 | d[p + 3]) >>> 0;
      const idLen = d[p] === 0x15 ? 4 : (d[p] === 0x16 || d[p] === 0x1f || d[p] === 0x18 ? 4 : 2);
      if (id === 0x1549A966) {
        const sz = readEbmlVint(d, p + idLen);
        if (!sz || sz.unknown) return null;
        const bodyStart = p + idLen + sz.len;
        const bodyEnd = bodyStart + sz.val;
        if (bodyEnd > d.length) return null;

        // 3) Info 体里若已有 Duration(0x4489) 就不重复插入
        let q = bodyStart;
        while (q < bodyEnd) {
          const cid = (d[q] << 8 | d[q + 1]);
          if (cid === 0x4489) return null;
          const csz = readEbmlVint(d, q + 2);
          if (!csz) break;
          q = q + 2 + csz.len + csz.val;
        }

        // 4) 拼 Duration：0x4489 + 长度 8 + float64（单位跟随 TimecodeScale，默认 1ms）
        const durEl = new Uint8Array(11);
        durEl[0] = 0x44; durEl[1] = 0x89; durEl[2] = 0x88;
        new DataView(durEl.buffer).setFloat64(3, durationMs, false);

        const newBodyLen = sz.val + durEl.length;
        const newSize = writeEbmlSize(newBodyLen);
        const delta = newSize.length - sz.len + durEl.length;

        const out = new Uint8Array(d.length + delta);
        let w = 0;
        out.set(d.subarray(0, p + idLen), 0);
        w = p + idLen;
        out.set(newSize, w); w += newSize.length;
        out.set(d.subarray(bodyStart, bodyEnd), w); w += sz.val;
        out.set(durEl, w); w += durEl.length;
        out.set(d.subarray(bodyEnd), w);

        // 5) Segment 长度已知时同步加长
        if (!segSize.unknown) {
          const segPos = o + 4;
          const oldSegLen = segSize.len;
          const newSeg = writeEbmlSize(segSize.val + delta);
          const finalOut = new Uint8Array(out.length + (newSeg.length - oldSegLen));
          finalOut.set(out.subarray(0, segPos), 0);
          finalOut.set(newSeg, segPos);
          finalOut.set(out.subarray(segPos + oldSegLen), segPos + newSeg.length);
          return finalOut;
        }
        return out;
      }
      const sz2 = readEbmlVint(d, p + idLen);
      if (!sz2 || sz2.unknown) break;
      p = p + idLen + sz2.len + sz2.val;
    }
    return null;
  } catch (err) {
    console.warn('[export] WebM 时长补丁跳过', err);
    return null;
  }
}

async function exportReplayVideo() {
  // 导出中再次点击 = 取消
  if (replayExportJob) {
    replayExportJob.cancelled = true;
    return;
  }

  const frames = replayState.frames;
  const snapshot = replayState.mazeSnapshot;
  if (!frames || frames.length < 2 || !snapshot) {
    alert('暂无可导出的回放内容，请先打完一局或等录制满 1 秒。');
    return;
  }
  const fmt = pickExportFormat();
  if (!fmt || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    alert('当前浏览器不支持视频导出（需要 MediaRecorder + canvas.captureStream）。\n请改用 Chrome / Edge / Safari 最新版打开。');
    return;
  }

  const quality = parseInt(document.getElementById('replayExportQuality').value, 10) || 1080;
  const dim = snapshot;
  const outH = quality === 720 ? 720 : 1080;
  // 宽高取偶数，避免部分编码器对奇数尺寸报错
  const outW = Math.max(2, Math.round((outH * dim.virtualW) / dim.virtualH / 2) * 2);

  const off = document.createElement('canvas');
  off.width = outW;
  off.height = outH;
  const octx = off.getContext('2d', { alpha: false });
  if (!octx) {
    alert('无法创建离屏画布，导出失败。');
    return;
  }

  const stream = off.captureStream(0);
  const track = stream.getVideoTracks()[0];
  if (!track) {
    alert('无法从画布创建视频轨，导出失败。');
    return;
  }

  const job = { cancelled: false };
  replayExportJob = job;

  // 导出期间冻结回放播放，避免主循环抢进度；结束后恢复原状态
  const wasPlaying = replayState.playing;
  replayState.playing = false;
  setReplayBtn('play');

  let recorder = null;
  const chunks = [];
  const total = frames.length;
  const totalSec = total / EXPORT_FPS;

  try {
    recorder = new MediaRecorder(stream, {
      mimeType: fmt.mime,
      videoBitsPerSecond: quality === 720 ? 4000000 : 8000000
    });
    recorder.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start(250);

    setReplayExportUI(true, `0% · 共 ${formatTime(totalSec)}`);

    const frameDur = 1000 / EXPORT_FPS;
    const t0 = performance.now();

    for (let i = 0; i < total; i++) {
      if (job.cancelled) break;

      // 和回放播放保持一致：带上聚焦特效的镜头，导出的视频里也能看到
      const exportCam = replayFocusCamera(frames[i].focus, frames[i]);
      drawScene(octx, frames[i], dim, dim.walls, outW, outH, { isReplay: true, camera: exportCam });
      track.requestFrame();

      if (i % 15 === 0) {
        const pct = Math.round((i / total) * 100);
        setReplayExportUI(true, `${pct}% · ${formatTime(i / EXPORT_FPS)} / ${formatTime(totalSec)}`);
      }
      await sleepUntil(t0 + (i + 1) * frameDur);
    }

    recorder.stop();
    await stopped;

    if (job.cancelled) {
      setReplayExportUI(false, '');
      return;
    }

    const blob = new Blob(chunks, { type: fmt.mime });
    if (!blob.size) throw new Error('录制结果为空');

    // WebM 补时长，否则播放器拖不动进度条
    let finalBlob = blob;
    if (fmt.ext === 'webm') {
      const raw = new Uint8Array(await blob.arrayBuffer());
      const patched = patchWebmDuration(raw, (total / EXPORT_FPS) * 1000);
      if (patched) finalBlob = new Blob([patched], { type: fmt.mime });
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `tank-trouble-2_第${gameState.roundNumber}局_迷宫${gameState.mazeId}_${stamp}.${fmt.ext}`;
    saveBlob(finalBlob, name);

    const mb = (finalBlob.size / 1048576).toFixed(1);
    setReplayExportUI(false, `已导出 ${fmt.label} · ${mb}MB`);
    setTimeout(() => setReplayExportUI(false, ''), 6000);
  } catch (err) {
    console.error('[export] 视频导出失败', err);
    setReplayExportUI(false, '');
    alert(`视频导出失败：${err && err.message ? err.message : err}`);
  } finally {
    try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (_) {}
    stream.getTracks().forEach(t => t.stop());
    replayExportJob = null;
    replayState.playing = wasPlaying;
    setReplayBtn(replayState.playing ? 'pause' : 'play');
  }
}

// ==================== 14. 界面与模态框管理 ====================
function ic(name) {
  return `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function escapeHTML(text) {
  return text.replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char]);
}

// 统一设置带图标的按钮；keep=true 表示窄屏下仍显示文字
function setBtn(el, icon, text, keep = false) {
  el.innerHTML = `${ic(icon)}<span class="lbl${keep ? ' keep' : ''}">${escapeHTML(text)}</span>`;
}

function setReplayBtn(kind) {
  const map = { pause: ['pause', '暂停'], play: ['play', '继续'], replay: ['undo', '重播'] };
  const [icon, text] = map[kind];
  document.getElementById('btnReplayPlayPause').innerHTML = `${ic(icon)}<span>${text}</span>`;
}

function updateStatusBadge() {
  const badge = document.getElementById('statusBadge');
  badge.className = 'badge';
  if (gameState.phase === 'replay') {
    badge.textContent = '回放中';
    badge.classList.add('rec');
  } else if (gameState.paused) {
    badge.textContent = '已暂停';
    badge.classList.add('warn');
  } else if (gameState.phase === 'playing' || gameState.phase === 'ending') {
    badge.textContent = '战斗中';
    badge.classList.add('ok');
  } else {
    badge.textContent = '待开始';
  }
}

function syncSpeedButton() {
  const btn = document.getElementById('dockBtnSpeed');
  const opt = SPEED_OPTIONS[gameState.speedIndex] || SPEED_OPTIONS[0];
  gameState.speedMultiplier = opt.value;
  setBtn(btn, 'ff', opt.label, true);
  btn.classList.toggle('active', gameState.speedIndex !== 0);
}

function updateDockPlayButton() {
  const btn = document.getElementById('dockBtnPlayPause');
  // 回放按钮：录到 1 秒以上内容即可回看
  const rb = document.getElementById('dockBtnReplay');
  if (rb && gameState.phase !== 'replay') rb.disabled = replayState.frames.length <= 30;
  if (gameState.phase === 'waiting') {
    setBtn(btn, 'play', '开始', true);
    btn.classList.add('active');
  } else if (gameState.phase === 'finished') {
    if (gameState.roundNumber < activeRules.maxRounds) setBtn(btn, 'play', '下一局', true);
    else setBtn(btn, 'refresh', '新赛季', true);
    btn.classList.add('active');
  } else if (gameState.paused) {
    setBtn(btn, 'play', '继续', true);
    btn.classList.add('active');
  } else {
    setBtn(btn, 'pause', '暂停', true);
    btn.classList.remove('active');
  }
}

function nextRoundLabel() {
  return gameState.roundNumber < activeRules.maxRounds
    ? `${ic('play')}下一局`
    : `${ic('refresh')}新赛季`;
}

function updateUI() {
  const max = activeRules.maxRounds;
  const sizeCfg = MAZE_SIZES[activeRules.mazeSize] || MAZE_SIZES['11x7'];
  document.getElementById('roundLabel').textContent = `第 ${gameState.roundNumber} / ${max} 局`;
  document.getElementById('mazeInfoLabel').textContent = `迷宫 #${gameState.mazeId} · ${sizeCfg.label}`;
  document.getElementById('gamesLabel').textContent = `已完赛 ${gameState.completedRounds}/${max} · K = 击杀`;

  updateStatusBadge();

  // 接管提示与触控按键
  const playerTank = getRoundTank(gameState.playerTankId);
  const hasPlayer = Boolean(playerTank);
  const takeBtn = document.getElementById('dockBtnTakeover');
  takeBtn.classList.toggle('active', hasPlayer);
  if (hasPlayer) setBtn(takeBtn, 'gamepad', playerTank.name.split(' ')[0], true);
  else setBtn(takeBtn, 'gamepad', '接管');
  takeBtn.classList.toggle('keep-btn', hasPlayer);
  document.getElementById('touchControlBar').classList.toggle('hidden', !hasPlayer || gameState.phase === 'replay');
  const hint = document.getElementById('takeoverHint');
  if (hasPlayer) {
    hint.innerHTML = `${ic('gamepad')}<span>接管 ${escapeHTML(playerTank.name)} · WASD / 方向键 + 空格</span>`;
    hint.classList.remove('hidden');
  } else {
    hint.classList.add('hidden');
  }

  // 积分榜
  const sorted = [...gameState.seasonStats.values()].sort((a, b) => b.wins - a.wins || b.kills - a.kills || a.id - b.id);
  document.getElementById('scoreboardList').innerHTML = sorted.map((s, idx) => {
    const tank = getRoundTank(s.id);
    const isDead = tank?.alive === false;
    const tag = !tank ? '本局休战' : playerTank === tank ? '玩家' :
      tank.strategy.preset === 'plugin' && (!tank.strategy.pluginReady || tank.aiState.pluginFault)
        ? '内置 AI' : getStrategyLabel(tank.strategy.preset);
    return `
      <li class="row">
        <span class="rank${idx === 0 ? ' first' : ''}">${idx + 1}</span>
        ${getTankSVG(s.color, s.darkColor, isDead, 'tk')}
        <div style="min-width:0">
          <div class="nm" style="color:${isDead ? '#a1a1aa' : s.color}">${escapeHTML(s.name)}</div>
          <span class="tag">${tag}</span>
        </div>
        <span class="dm">${isDead ? ic('x') : ''}</span>
        <span class="k mono">K${s.kills}</span>
        <span class="w mono">${s.wins}</span>
      </li>`;
  }).join('');
}

// --- 弹窗统一开关（对战中打开自动暂停，关闭自动恢复） ---
function openModalWithAutoPause(modalId) {
  if ((gameState.phase === 'playing' || gameState.phase === 'ending') && !gameState.paused) {
    gameState.paused = true;
    gameState.autoPausedByModal = true;
    updateDockPlayButton();
    updateStatusBadge();
  }
  document.getElementById(modalId).classList.remove('hidden');
}

function resumeIfAutoPaused() {
  if (!gameState.autoPausedByModal) return;
  gameState.paused = false;
  gameState.autoPausedByModal = false;
  updateDockPlayButton();
  updateStatusBadge();
}

function closeModal(modalId, allowResume = true) {
  document.getElementById(modalId).classList.add('hidden');
  const anyOpen = document.querySelectorAll('.modal-backdrop:not(.hidden)').length > 0;
  if (modalId === 'strategyModal') rosterTrigger?.focus();
  if (!anyOpen && allowResume) resumeIfAutoPaused();
}

function closeAllModals(allowResume = true) {
  document.querySelectorAll('.modal-backdrop').forEach(m => m.classList.add('hidden'));
  if (allowResume) resumeIfAutoPaused();
}

function openSummaryModal() {
  const data = gameState.roundSummary;
  if (!data) return;

  document.getElementById('summaryRoundTag').textContent = `第 ${data.roundNumber}/${activeRules.maxRounds} 局 战绩结算`;
  document.getElementById('summaryDuration').textContent = formatTime(data.duration);

  const champTitle = document.getElementById('summaryChampTitle');
  const champIcon = document.getElementById('summaryChampIcon');
  if (data.winner) {
    champTitle.innerHTML = `${ic('trophy')}<span>${escapeHTML(data.winner.name)} 获胜</span>`;
    champTitle.style.color = data.winner.color;
    champIcon.innerHTML = getTankSVG(data.winner.color, data.winner.darkColor, false, 'tk-lg');
  } else {
    champTitle.innerHTML = `${ic('draw')}<span>同归于尽 · 本局平局</span>`;
    champTitle.style.color = '#3f3f46';
    champIcon.innerHTML = '';
  }

  document.getElementById('summaryTableBody').innerHTML = data.rows.map((r, i) => `
    <tr class="${r.alive ? 'win' : ''}">
      <td style="font-weight:800;color:${r.alive ? '#d97706' : '#a1a1aa'}">
        <span style="display:inline-flex;align-items:center;gap:4px">#${i + 1}${r.alive ? ic('trophy') : ''}</span>
      </td>
      <td>
        <span style="display:inline-flex;align-items:center;gap:8px;font-weight:700;color:${r.color}">
          ${getTankSVG(r.color, r.darkColor, !r.alive, 'tk-sm')}${escapeHTML(r.name)}
        </span>
      </td>
      <td class="c mono" style="font-weight:700">${r.kills}</td>
      <td class="c mono opt">${r.shots}</td>
      <td class="c mono opt">${r.items}</td>
      <td class="r mono">${r.survivalTime.toFixed(1)}s</td>
      <td style="font-weight:600;color:${r.alive ? '#b45309' : '#71717a'}">${escapeHTML(r.deathReason)}</td>
    </tr>
  `).join('');

  document.getElementById('btnSummaryReplay').disabled = !replayState.hasRecording;
  document.getElementById('btnSummaryNext').innerHTML = nextRoundLabel();
  openModalWithAutoPause('summaryModal');
}

// --- 坦克名单、出战选择与策略 ---
const STRATEGY_FIELDS = [
  {field: 'fireDesire', label: '开火欲望', icon: 'flame'},
  {field: 'dodgeWeight', label: '躲避权重', icon: 'wind'},
  {field: 'itemPriority', label: '道具优先', icon: 'gift'}
];

let draftRoster = [];
let draftNextTankId;
let rosterTrigger;

function strategyValues(preset, values = {}) {
  const defaults = STRATEGY_PRESETS[preset] ?? STRATEGY_PRESETS.evasive;
  const config = {preset};
  for (const {field} of STRATEGY_FIELDS) {
    const value = values[field];
    config[field] = Number.isInteger(value) && value >= 0 && value <= 100 ? value : defaults[field];
  }
  return config;
}

function makeRosterTank(id, name, enabled = true) {
  const palette = INITIAL_TANKS[id % INITIAL_TANKS.length];
  return {id, name, enabled, color: palette.color, darkColor: palette.darkColor};
}

function loadTankRoster() {
  tankRoster = INITIAL_TANKS.map(tank => ({
    ...tank, enabled: true, preset: tank.id === ASTRA_TANK_ID ? 'plugin' : tank.preset
  }));

  try {
    const saved = JSON.parse(localStorage.getItem(TANK_ROSTER_KEY));
    if (!Array.isArray(saved?.tanks)) return;

    const ids = new Set();
    const loaded = [];
    for (const tank of saved.tanks) {
      if (!Number.isSafeInteger(tank?.id) || tank.id < 0 || tank.id >= Number.MAX_SAFE_INTEGER ||
          ids.has(tank.id) || typeof tank.name !== 'string' || !tank.name.trim()) continue;
      ids.add(tank.id);
      const preset = tank.preset === 'plugin' || (tank.id === ASTRA_TANK_ID && tank.preset === 'astra')
        ? 'plugin' : Object.hasOwn(STRATEGY_PRESETS, tank.preset) ? tank.preset : 'balanced';
      loaded.push({...makeRosterTank(tank.id, tank.name.trim(), tank.enabled !== false),
        ...strategyValues(preset, tank)});
    }
    const count = loaded.filter(tank => tank.enabled).length;
    if (count < 2 || count > MAX_ROUND_TANKS) return;

    tankRoster = loaded;
    if (Number.isSafeInteger(saved.nextId) && saved.nextId >= nextTankId) nextTankId = saved.nextId;
    for (const id of ids) nextTankId = Math.max(nextTankId, id + 1);
  } catch {
    // The included roster also works when the browser blocks local storage.
  }
}

function openStrategyModal(event) {
  rosterTrigger = event?.currentTarget ?? document.activeElement;
  draftRoster = tankRoster.map(tank => ({...tank}));
  draftNextTankId = nextTankId;
  document.getElementById('rosterTiming').textContent = gameState.phase === 'waiting'
    ? '勾选本局出战的坦克，至少选择 2 辆。'
    : '名单与出战选择从下一局生效。';
  setRosterError('');
  renderStrategyCards();
  openModalWithAutoPause('strategyModal');
  document.getElementById('strategyHeading').focus();
}

function setRosterError(message) {
  const error = document.getElementById('rosterError');
  error.textContent = message;
  error.classList.toggle('hidden', !message);
}

function updateRosterCount() {
  const selected = draftRoster.filter(tank => tank.enabled).length;
  document.getElementById('rosterCount').textContent = `已选 ${selected} 辆出战，共 ${draftRoster.length} 辆`;
  return selected;
}

function renderStrategyCards() {
  const grid = document.getElementById('strategyGrid');
  grid.innerHTML = draftRoster.map(tank => {
    const {id} = tank;
    const name = escapeHTML(tank.name);
    const presets = Object.entries(STRATEGY_PRESETS);
    const plugin = tankAIPlugins.get(id);
    return `
      <div class="strat" data-tank-id="${id}">
        <div class="nm">
          ${getTankSVG(tank.color, tank.darkColor, false, 'tk')}
          <label class="roster-field" for="tankName-${id}">坦克名称
            <input type="text" class="roster-name" id="tankName-${id}" name="tankName-${id}" value="${name}" required>
          </label>
        </div>
        <div class="roster-options">
          <label class="roster-pick">
            <input type="checkbox" class="roster-enabled" name="enabled-${id}" ${tank.enabled ? 'checked' : ''}>
            <span>出战</span>
          </label>
          <button type="button" class="btn danger roster-remove" aria-label="删除 ${name}">删除</button>
        </div>
        <label class="roster-field">策略预设
          <select class="strat-preset-select" name="preset-${id}">
            <option value="plugin" ${tank.preset === 'plugin' ? 'selected' : ''} ${plugin || tank.preset === 'plugin' ? '' : 'disabled'}>超级 AI 插件</option>
            ${presets.map(([key, value]) => `<option value="${key}" ${tank.preset === key ? 'selected' : ''}>${value.name}</option>`).join('')}
          </select>
        </label>
        <div class="roster-plugin">
          <div>
            <code>${tankAIFile(id)}</code>
            <small class="roster-plugin-status" role="status">${escapeHTML(tankAIStatus(tank))}</small>
          </div>
          <button type="button" class="btn roster-load-plugin" ${tankAILoading.has(id) ? 'disabled' : ''}>${plugin ? '选用插件' : '加载插件'}</button>
        </div>
        ${STRATEGY_FIELDS.map(({field, label, icon}) => `
          <label class="roster-weight${tank.preset === 'plugin' ? ' hidden' : ''}" for="${field}-${id}">
            <span class="lb"><span>${ic(icon)}${label}</span><output class="mono" for="${field}-${id}">${tank[field]}</output></span>
            <input type="range" min="0" max="100" value="${tank[field]}" id="${field}-${id}" name="${field}-${id}" data-field="${field}" class="strat-slider">
          </label>`).join('')}
      </div>`;
  }).join('');
  updateRosterCount();
}

function tankAIStatus(tank) {
  if (tankAILoading.has(tank.id)) return '加载中';
  if (getRoundTank(tank.id)?.aiState.pluginFault) return '本局插件出错，已切换内置 AI。';
  const plugin = tankAIPlugins.get(tank.id);
  if (plugin) return `已加载 ${plugin.name}`;
  const error = tankAILoadErrors.get(tank.id);
  return error ? error + (tank.preset === 'plugin' ? ' 使用内置 AI。' : '') : '与游戏页面放在同一目录。';
}

async function chooseTankPlugin(grid, tank) {
  const findCard = () => grid.querySelector(`[data-tank-id="${tank.id}"]`);
  const firstCard = findCard();
  const button = firstCard.querySelector('.roster-load-plugin');
  const pending = loadTankAI(tank.id);
  button.disabled = true;
  firstCard.querySelector('.roster-plugin-status').textContent = tankAIStatus(tank);
  const loaded = await pending;
  if (document.getElementById('strategyModal').classList.contains('hidden')) return;

  const current = draftRoster.find(entry => entry.id === tank.id);
  const card = findCard();
  if (!current || !card) return;
  if (document.getElementById('rosterError').textContent === '插件加载中，完成后可以保存。') setRosterError('');
  const select = card.querySelector('select');
  const option = select.querySelector('option[value="plugin"]');
  option.disabled = !loaded && current.preset !== 'plugin';
  const control = card.querySelector('.roster-load-plugin');
  control.disabled = false;
  control.textContent = loaded ? '选用插件' : '加载插件';
  card.querySelector('.roster-plugin-status').textContent = tankAIStatus(current);
  if (loaded && current === tank) {
    tank.preset = 'plugin';
    select.value = 'plugin';
    card.querySelectorAll('.roster-weight').forEach(label => label.classList.add('hidden'));
  }
  if (document.activeElement === document.body) control.focus();
}

function bindRosterForm() {
  const form = document.getElementById('strategyForm');
  const grid = document.getElementById('strategyGrid');
  const addTank = document.getElementById('btnAddTank');

  addTank.addEventListener('click', () => {
    const id = draftNextTankId++;
    const enabled = draftRoster.filter(tank => tank.enabled).length < MAX_ROUND_TANKS;
    draftRoster.push({...makeRosterTank(id, `坦克 ${id + 1}`, enabled), ...strategyValues('balanced')});
    setRosterError('');
    renderStrategyCards();
    const name = document.getElementById(`tankName-${id}`);
    name.focus();
    name.select();
  });
  document.getElementById('btnResetStrategies').addEventListener('click', () => {
    for (const tank of draftRoster) Object.assign(tank, strategyValues('balanced'));
    renderStrategyCards();
  });

  grid.addEventListener('click', event => {
    const button = event.target.closest('.roster-remove, .roster-load-plugin');
    if (!button) return;
    const id = Number(button.closest('[data-tank-id]').dataset.tankId);
    const index = draftRoster.findIndex(tank => tank.id === id);
    if (button.classList.contains('roster-load-plugin')) {
      chooseTankPlugin(grid, draftRoster[index]);
      return;
    }
    draftRoster.splice(index, 1);
    setRosterError('');
    renderStrategyCards();
    const next = draftRoster[Math.min(index, draftRoster.length - 1)];
    (next ? document.getElementById(`tankName-${next.id}`) : addTank).focus();
  });

  grid.addEventListener('input', event => {
    const input = event.target;
    const card = input.closest('[data-tank-id]');
    const tank = draftRoster.find(tank => tank.id === Number(card.dataset.tankId));
    if (input.classList.contains('roster-name')) {
      tank.name = input.value;
      input.setCustomValidity('');
      card.querySelector('.roster-remove').setAttribute('aria-label', `删除 ${input.value}`);
    } else if (input.classList.contains('roster-enabled')) {
      tank.enabled = input.checked;
      setRosterError('');
      updateRosterCount();
    } else if (input.classList.contains('strat-slider')) {
      tank[input.dataset.field] = Number(input.value);
      tank.preset = 'custom';
      input.closest('label').querySelector('output').value = input.value;
      card.querySelector('select').value = 'custom';
    }
  });

  grid.addEventListener('change', event => {
    if (!event.target.classList.contains('strat-preset-select')) return;
    const id = Number(event.target.closest('[data-tank-id]').dataset.tankId);
    const tank = draftRoster.find(tank => tank.id === id);
    const preset = event.target.value;
    Object.assign(tank, strategyValues(preset, preset === 'custom' || preset === 'plugin' ? tank : undefined));
    renderStrategyCards();
    grid.querySelector(`[data-tank-id="${id}"] select`).focus();
  });

  form.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeModal('strategyModal');
    } else if (event.key === 'Tab') {
      const controls = [...form.querySelectorAll('button, input, select')];
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && (event.target === first || event.target === document.getElementById('strategyHeading'))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && event.target === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (draftRoster.some(tank => tankAILoading.has(tank.id))) {
      setRosterError('插件加载中，完成后可以保存。');
      return;
    }
    const blank = draftRoster.find(tank => !tank.name.trim());
    if (blank) {
      const input = document.getElementById(`tankName-${blank.id}`);
      input.setCustomValidity('请输入坦克名称。');
      input.reportValidity();
      return;
    }
    const count = updateRosterCount();
    if (count < 2 || count > MAX_ROUND_TANKS) {
      setRosterError(count < 2 ? '请至少选择 2 辆坦克出战。' : `每局最多可选 ${MAX_ROUND_TANKS} 辆坦克。`);
      document.getElementById('rosterCount').focus();
      return;
    }

    tankRoster = draftRoster.map(tank => ({...tank, name: tank.name.trim()}));
    nextTankId = draftNextTankId;
    let stored = true;
    try {
      localStorage.setItem(TANK_ROSTER_KEY, JSON.stringify({tanks: tankRoster, nextId: nextTankId}));
    } catch {
      stored = false;
    }
    if (gameState.phase === 'waiting') {
      prepareRound(true);
    } else if (gameState.phase === 'playing' || gameState.phase === 'ending') {
      for (const tank of gameState.tanks) {
        const updated = tankRoster.find(cfg => cfg.id === tank.id);
        if (!updated) continue;
        const strategy = roundTankStrategy(updated);
        if (tank.strategy.pluginReady !== strategy.pluginReady) {
          delete tank.aiState.pluginState;
          delete tank.aiState.pluginFault;
        }
        tank.strategy = strategy;
      }
      strategyRevision++;
      updateUI();
    }
    if (stored) closeModal('strategyModal');
    else setRosterError('阵容已应用。浏览器无法保存名单，刷新后会丢失本次修改。');
  });
}

// --- 全局规则弹窗 ---
function syncRulesModalInputs(r) {
  document.getElementById('ruleMazeSize').value = r.mazeSize;
  document.getElementById('ruleTankSpeed').value = r.tankSpeed;
  document.getElementById('valTankSpeed').textContent = `${r.tankSpeed} px/s`;
  document.getElementById('ruleBulletSpeed').value = r.bulletSpeed;
  document.getElementById('valBulletSpeed').textContent = `${r.bulletSpeed} px/s`;
  document.getElementById('ruleFireCooldown').value = r.fireCooldown;
  document.getElementById('valFireCooldown').textContent = `${Number(r.fireCooldown).toFixed(1)}s`;
  document.getElementById('ruleSpawnShield').value = r.spawnShield;
  document.getElementById('valSpawnShield').textContent = `${Number(r.spawnShield).toFixed(1)}s`;
  document.getElementById('ruleBulletLife').value = r.bulletLife;
  document.getElementById('valBulletLife').textContent = `${Number(r.bulletLife).toFixed(1)}s`;
  document.getElementById('ruleMaxBullets').value = r.maxBullets;
  document.getElementById('valMaxBullets').textContent = `${r.maxBullets} 发`;
  document.getElementById('rulePowerupInterval').value = r.powerupInterval;
  document.getElementById('valPowerupInterval').textContent = `${Number(r.powerupInterval).toFixed(1)}s`;
  document.getElementById('ruleMaxRounds').value = r.maxRounds;
  document.getElementById('valMaxRounds').textContent = `${r.maxRounds} 局`;
  document.getElementById('ruleSelfDamage').checked = r.allowSelfDamage;

  // 极限闪避聚焦参数
  const fw = r.focusWindow ?? DODGE_FOCUS_DEFAULTS.focusWindow;
  const fc = r.focusCount ?? DODGE_FOCUS_DEFAULTS.focusCount;
  const fcd = r.focusCooldown ?? DODGE_FOCUS_DEFAULTS.focusCooldown;
  const fgg = r.focusGlobalGap ?? DODGE_FOCUS_DEFAULTS.focusGlobalGap;
  const fd = r.focusDuration ?? DODGE_FOCUS_DEFAULTS.focusDuration;
  const fs = r.focusSlowmo ?? DODGE_FOCUS_DEFAULTS.focusSlowmo;
  document.getElementById('ruleFocusWindow').value = fw;
  document.getElementById('valFocusWindow').textContent = `${Number(fw).toFixed(1)}s`;
  document.getElementById('ruleFocusCount').value = fc;
  document.getElementById('valFocusCount').textContent = `${fc} 次`;
  document.getElementById('ruleFocusCooldown').value = fcd;
  document.getElementById('valFocusCooldown').textContent = `${Number(fcd).toFixed(1)}s`;
  document.getElementById('ruleFocusGlobalGap').value = fgg;
  document.getElementById('valFocusGlobalGap').textContent = `${Number(fgg).toFixed(1)}s`;
  document.getElementById('ruleFocusDuration').value = fd;
  document.getElementById('valFocusDuration').textContent = `${Number(fd).toFixed(1)}s`;
  document.getElementById('ruleFocusSlowmo').value = fs;
  document.getElementById('valFocusSlowmo').textContent = `${Number(fs).toFixed(2)}x`;
}

/** 把规则里的聚焦参数同步到运行期（改规则后立即生效） */
function applyFocusCfgFromRules() {
  focusCfg = {
    focusWindow: Number(activeRules.focusWindow ?? DODGE_FOCUS_DEFAULTS.focusWindow),
    focusCount: Number(activeRules.focusCount ?? DODGE_FOCUS_DEFAULTS.focusCount),
    focusCooldown: Number(activeRules.focusCooldown ?? DODGE_FOCUS_DEFAULTS.focusCooldown),
    focusGlobalGap: Number(activeRules.focusGlobalGap ?? DODGE_FOCUS_DEFAULTS.focusGlobalGap),
    focusDuration: Number(activeRules.focusDuration ?? DODGE_FOCUS_DEFAULTS.focusDuration),
    focusSlowmo: Number(activeRules.focusSlowmo ?? DODGE_FOCUS_DEFAULTS.focusSlowmo)
  };
}

function openRulesModal() {
  syncRulesModalInputs(pendingRules);
  openModalWithAutoPause('rulesModal');
}

// --- 玩家接管弹窗 ---
function openTakeoverModal() {
  renderTakeoverList();
  openModalWithAutoPause('takeoverModal');
}

function renderTakeoverList() {
  const list = document.getElementById('takeoverList');
  list.innerHTML = gameState.tanks.filter(t => t.alive).map(t => {
    const selected = gameState.playerTankId === t.id;
    return `
      <button class="takeover-pick-btn pick${selected ? ' sel' : ''}" data-tid="${t.id}">
        ${getTankSVG(t.color, t.darkColor, false, 'tk')}
        <div style="min-width:0">
          <div class="n" style="color:${t.color}">${escapeHTML(t.name)}</div>
          <div class="s">${selected ? ic('check') + '玩家控制中' : '点击接管'}</div>
        </div>
      </button>`;
  }).join('');

  list.querySelectorAll('.takeover-pick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tid = parseInt(btn.dataset.tid, 10);
      setPlayerTank(gameState.playerTankId === tid ? null : tid);
      renderTakeoverList();
      updateUI();
    });
  });
}

// ==================== 15. 主循环 ====================
let lastFrameTime = 0;
let accumulator = 0;

function gameLoop(timestamp) {
  if (!lastFrameTime) lastFrameTime = timestamp;
  const frameDt = Math.min((timestamp - lastFrameTime) / 1000, 0.1);
  lastFrameTime = timestamp;

  if (gameState.phase === 'replay') {
    if (replayState.playing && replayState.frames.length > 1) {
      replayState.index += frameDt * 30 * replayState.speed;
      if (replayState.index >= replayState.frames.length - 1) {
        replayState.index = replayState.frames.length - 1;
        replayState.playing = false;
        setReplayBtn('replay');
      } else {
        setReplayBtn('pause');
      }
      updateReplayTimeUI();
    }
  } else if ((gameState.phase === 'playing' || gameState.phase === 'ending') && !gameState.paused) {
    // 极限闪避聚焦：慢镜头。用真实时间推进特效本身，物理按缩放后的时间走
    updateDodgeFocus(frameDt);
    syncDodgePreview();
    tryPreviewFocus();
    const rate = gameState.dodgeFocus?.slowmo ?? gameState.speedMultiplier;
    accumulator += frameDt * rate;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < 12) {
      stepPhysics(FIXED_DT);
      accumulator -= FIXED_DT;
      steps++;
      if (tryPreviewFocus() || (gameState.dodgeFocus && rate !== gameState.dodgeFocus.slowmo)) {
        accumulator = Math.min(accumulator, FIXED_DT);
        break;
      }
    }
    document.getElementById('timerDisplay').textContent = formatTime(gameState.roundTime);
  }

  render();
  requestAnimationFrame(gameLoop);
}

// ==================== 16. 事件绑定 ====================
function bindEvents() {
  // 待开始遮罩按钮
  document.getElementById('btnOverlayStart').addEventListener('click', beginBattle);

  // 悬浮工具栏：开始 / 暂停 / 下一局
  document.getElementById('dockBtnPlayPause').addEventListener('click', () => {
    if (gameState.phase === 'waiting') {
      beginBattle();
    } else if (gameState.phase === 'finished') {
      prepareNextRound();
    } else if (gameState.phase === 'replay') {
      // 回放中：开始/暂停按钮控制回放播放
      replayState.playing = !replayState.playing;
      setReplayBtn(replayState.playing ? 'pause' : 'play');
      updateDockPlayButton();
      updateStatusBadge();
    } else if (gameState.phase === 'playing' || gameState.phase === 'ending') {
      gameState.paused = !gameState.paused;
      gameState.autoPausedByModal = false;
      updateDockPlayButton();
      updateStatusBadge();
    }
  });

  // 悬浮工具栏：规则、策略、倍速、接管、回放、全屏、重开
  document.getElementById('dockBtnRules').addEventListener('click', openRulesModal);
  document.getElementById('dockBtnStrategy').addEventListener('click', openStrategyModal);
  document.getElementById('dockBtnTakeover').addEventListener('click', openTakeoverModal);
  document.getElementById('dockBtnReplay').addEventListener('click', enterReplayMode);
  document.getElementById('dockBtnFullscreen').addEventListener('click', toggleFullscreen);
  document.getElementById('dockBtnReset').addEventListener('click', resetSeason);

  document.getElementById('dockBtnSpeed').addEventListener('click', () => {
    gameState.speedIndex = (gameState.speedIndex + 1) % SPEED_OPTIONS.length;
    syncSpeedButton();
  });

  // 弹窗通用关闭（点击遮罩或 ×）
  document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
    backdrop.addEventListener('click', e => {
      if (e.target === backdrop) closeModal(backdrop.id, true);
    });
  });
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal, true));
  });

  // 战绩弹窗按钮
  document.getElementById('btnSummaryReplay').addEventListener('click', enterReplayMode);
  document.getElementById('btnSummaryNext').addEventListener('click', prepareNextRound);
  document.getElementById('btnSummaryRoster').addEventListener('click', openStrategyModal);

  // 回放控制栏
  document.getElementById('btnExitReplay').addEventListener('click', () => exitReplayMode(true));
  document.getElementById('btnReplayPlayPause').addEventListener('click', () => {
    if (replayState.index >= replayState.frames.length - 1) {
      replayState.index = 0;
      replayState.playing = true;
    } else {
      replayState.playing = !replayState.playing;
    }
    setReplayBtn(replayState.playing ? 'pause' : 'play');
  });

  document.getElementById('replayScrubber').addEventListener('input', e => {
    replayState.index = parseFloat(e.target.value);
    updateReplayTimeUI();
  });

  document.querySelectorAll('.replay-speed-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.replay-speed-btn').forEach(b => b.classList.remove('on'));
      btn.classList.add('on');
      replayState.speed = parseFloat(btn.dataset.rspeed);
    });
  });

  // 回放视频下载
  document.getElementById('btnReplayDownload').addEventListener('click', exportReplayVideo);

  bindRosterForm();

  // 全局规则弹窗预设与滑块联动
  document.querySelectorAll('.rule-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const preset = RULE_PRESETS[btn.dataset.preset];
      if (preset) syncRulesModalInputs(preset);
    });
  });

  const bindRuleSlider = (id, lblId, suffix, decimals = 0) => {
    document.getElementById(id).addEventListener('input', e => {
      const v = parseFloat(e.target.value);
      document.getElementById(lblId).textContent = `${decimals ? v.toFixed(decimals) : v}${suffix}`;
    });
  };
  bindRuleSlider('ruleTankSpeed', 'valTankSpeed', ' px/s', 0);
  bindRuleSlider('ruleBulletSpeed', 'valBulletSpeed', ' px/s', 0);
  bindRuleSlider('ruleFireCooldown', 'valFireCooldown', 's', 1);
  bindRuleSlider('ruleSpawnShield', 'valSpawnShield', 's', 1);
  bindRuleSlider('ruleBulletLife', 'valBulletLife', 's', 1);
  bindRuleSlider('ruleMaxBullets', 'valMaxBullets', ' 发', 0);
  bindRuleSlider('rulePowerupInterval', 'valPowerupInterval', 's', 1);
  bindRuleSlider('ruleMaxRounds', 'valMaxRounds', ' 局', 0);
  bindRuleSlider('ruleFocusWindow', 'valFocusWindow', 's', 1);
  bindRuleSlider('ruleFocusCount', 'valFocusCount', ' 次', 0);
  bindRuleSlider('ruleFocusCooldown', 'valFocusCooldown', 's', 1);
  bindRuleSlider('ruleFocusGlobalGap', 'valFocusGlobalGap', 's', 1);
  bindRuleSlider('ruleFocusDuration', 'valFocusDuration', 's', 1);
  bindRuleSlider('ruleFocusSlowmo', 'valFocusSlowmo', 'x', 2);

  document.getElementById('btnApplyRules').addEventListener('click', () => {
    pendingRules = {
      mazeSize: document.getElementById('ruleMazeSize').value,
      tankSpeed: parseInt(document.getElementById('ruleTankSpeed').value, 10),
      bulletSpeed: parseInt(document.getElementById('ruleBulletSpeed').value, 10),
      fireCooldown: parseFloat(document.getElementById('ruleFireCooldown').value),
      spawnShield: parseFloat(document.getElementById('ruleSpawnShield').value),
      bulletLife: parseFloat(document.getElementById('ruleBulletLife').value),
      maxBullets: parseInt(document.getElementById('ruleMaxBullets').value, 10),
      powerupInterval: parseFloat(document.getElementById('rulePowerupInterval').value),
      maxRounds: parseInt(document.getElementById('ruleMaxRounds').value, 10),
      allowSelfDamage: document.getElementById('ruleSelfDamage').checked,
      focusWindow: parseFloat(document.getElementById('ruleFocusWindow').value),
      focusCount: parseInt(document.getElementById('ruleFocusCount').value, 10),
      focusCooldown: parseFloat(document.getElementById('ruleFocusCooldown').value),
      focusGlobalGap: parseFloat(document.getElementById('ruleFocusGlobalGap').value),
      focusDuration: parseFloat(document.getElementById('ruleFocusDuration').value),
      focusSlowmo: parseFloat(document.getElementById('ruleFocusSlowmo').value)
    };
    // 聚焦参数任何时候都立即生效（包括对局进行中、回放中）
    Object.assign(activeRules, {
      focusWindow: pendingRules.focusWindow,
      focusCount: pendingRules.focusCount,
      focusCooldown: pendingRules.focusCooldown,
      focusGlobalGap: pendingRules.focusGlobalGap,
      focusDuration: pendingRules.focusDuration,
      focusSlowmo: pendingRules.focusSlowmo
    });
    applyFocusCfgFromRules();

    closeModal('rulesModal', true);
    if (gameState.phase === 'waiting') {
      prepareRound();
    } else {
      activeRules.maxRounds = pendingRules.maxRounds;
      updateUI();
    }
  });

  // 接管弹窗全部交由 AI
  document.getElementById('btnDisableTakeover').addEventListener('click', () => {
    setPlayerTank(null);
    renderTakeoverList();
    updateUI();
  });

  // 键盘控制
  window.addEventListener('keydown', e => {
    if (gameState.playerTankId === null || gameState.paused || gameState.phase !== 'playing') return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', ' '].includes(e.key)) {
      e.preventDefault();
    }
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') keys.up = true;
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') keys.down = true;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = true;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = true;
    if (e.key === ' ' || e.code === 'Space') {
      if (!keys.fire) keys.fireJustPressed = true;
      keys.fire = true;
    }
  });

  window.addEventListener('keyup', e => {
    if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') keys.up = false;
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') keys.down = false;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
    if (e.key === ' ' || e.code === 'Space') keys.fire = false;
  });

  // 移动端虚拟按钮
  document.querySelectorAll('.touch-btn').forEach(btn => {
    const k = btn.dataset.key;
    const press = e => {
      e.preventDefault();
      if (k === 'fire') keys.fireJustPressed = true;
      keys[k] = true;
    };
    const release = e => {
      e.preventDefault();
      keys[k] = false;
    };
    btn.addEventListener('touchstart', press, { passive: false });
    btn.addEventListener('touchend', release, { passive: false });
    btn.addEventListener('touchcancel', release, { passive: false });
    btn.addEventListener('mousedown', press);
    btn.addEventListener('mouseup', release);
    btn.addEventListener('mouseleave', release);
  });

  // 布局与全屏：监听舞台尺寸，窗口/方向变化时重算画布
  const canFs = document.fullscreenEnabled || document.webkitFullscreenEnabled;
  if (!canFs) document.getElementById('dockBtnFullscreen').classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFullscreenUI);
  document.addEventListener('webkitfullscreenchange', syncFullscreenUI);
  const relayout = () => { applyLayoutMode(); resizeCanvas(); };
  window.addEventListener('resize', relayout);
  window.addEventListener('orientationchange', () => setTimeout(relayout, 200));
  if (window.ResizeObserver) new ResizeObserver(relayout).observe(stageContainer);

  document.getElementById('brandTank').innerHTML = getTankSVG('#b85d3b', '#7a3a22', false, 'tk');
  applyLayoutMode();
}

// ==================== 17. 启动入口 ====================
