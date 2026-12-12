// Lantern Labyrinth — a maze of embers.
//
// You are a lantern-bearer lost in a living labyrinth. Each level is a
// fresh procedural maze wrapped in fog: your lantern lights the corridors
// around you, the map in the corner fills in as you explore, and somewhere
// in the dark are a golden key, ember gems worth gathering, and wraiths
// that would rather you stayed lost. Find the key, unlock the glowing
// door, and get out before the clock runs down — six levels deep, then
// the labyrinth keeps growing for as long as you dare.
//
// Controls: WASD / arrow keys to walk (hold to keep going), click any
// corridor to pathfind there, on-screen pad for mouse-only play,
// H for a hint path, P pause, R restart level, M mute.

import { DIRS, cellIndex, deadEnds, distancesFrom, farthestCell, findPath, generateMaze, makeRng, openNeighbours } from './maze.js';
import { isMuted, setMuted, sfx } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // staged screenshot scenes: ?shot=1..4

const DIFFICULTIES = {
  cozy:   { label: 'Cozy',   fog: 6.5, timeScale: 1.5, wraiths: 0, wraithSpeed: 1.6, scoreScale: 1 },
  normal: { label: 'Normal', fog: 4.6, timeScale: 1.0, wraiths: 1, wraithSpeed: 1.7, scoreScale: 1.5 },
  brave:  { label: 'Brave',  fog: 3.4, timeScale: 0.8, wraiths: 2, wraithSpeed: 2.6, scoreScale: 2 },
};

// One palette per depth: the deeper you go, the stranger the stone.
const THEMES = [
  { name: 'The Ember Gate',   floor: '#2a2438', floorAlt: '#322a42', wall: '#57497a', wallTop: '#7d6aa8', glow: '#ffb454' },
  { name: 'Mosslight Halls',  floor: '#1e2e2a', floorAlt: '#243832', wall: '#3d6355', wallTop: '#5d8f7a', glow: '#8fe3b0' },
  { name: 'The Sunken Vault', floor: '#1c2738', floorAlt: '#223046', wall: '#3d5878', wallTop: '#5d82a8', glow: '#6fd3ff' },
  { name: 'Cinderdeep',       floor: '#33201e', floorAlt: '#3d2723', wall: '#7a463d', wallTop: '#a8685d', glow: '#ff8a5c' },
  { name: 'The Violet Dark',  floor: '#281c38', floorAlt: '#302244', wall: '#5d3d7a', wallTop: '#8660a8', glow: '#d38fff' },
  { name: 'Heart of the Maze', floor: '#2e2a1c', floorAlt: '#38331f', wall: '#7a6a3d', wallTop: '#a8925d', glow: '#ffe36f' },
];

const state = {
  mode: 'title', // title | playing | paused | clear | over | victory
  difficulty: 'normal',
  level: 1,
  score: 0,
  best: Number(localStorage.getItem('lantern-labyrinth-best') || 0),
  totalTime: 0,
  totalSteps: 0,
  totalGems: 0,
  maze: null,
  theme: THEMES[0],
  player: null, // {x, y, px, py, fromX, fromY, moveT, facing, hearts, invuln}
  key: null, exit: null, hasKey: false,
  gems: new Map(), // cellIndex -> {x, y, taken}
  wraiths: [],
  explored: new Set(),
  timeLeft: 0, levelTime: 0, steps: 0, gemsGot: 0, gemsTotal: 0,
  hintPath: null, hintUntil: 0,
  walkPath: [], // click-to-walk queue of cells
  held: new Set(), // currently held direction names, in press order
  particles: [],
  banner: null, // {text, sub, until}
  lastClear: null,
  buttons: [], // clickable canvas regions, rebuilt every frame
  mouse: { x: 0, y: 0 },
  seedBase: (Date.now() % 100000) * 7919,
  clock: 0,
};

function levelSize(level) {
  return { cols: 13 + level * 2, rows: 9 + level * 2 };
}

function announce(text) { if (statusEl) statusEl.textContent = text; }

function startRun() {
  state.score = 0;
  state.totalTime = 0;
  state.totalSteps = 0;
  state.totalGems = 0;
  state.level = 1;
  loadLevel(1, { hearts: 3 });
  state.mode = 'playing';
  announce('Level 1. Find the golden key, then escape through the glowing door.');
}

function loadLevel(level, { hearts = null, seed = null } = {}) {
  const { cols, rows } = levelSize(level);
  const mazeSeed = seed ?? (state.seedBase + level * 104729);
  const maze = generateMaze(cols, rows, mazeSeed, 0.1 + Math.min(0.12, level * 0.015));
  const rng = makeRng(mazeSeed ^ 0x9e3779b9);
  state.maze = maze;
  state.level = level;
  state.theme = THEMES[(level - 1) % THEMES.length];

  const start = { x: 0, y: rows - 1 };
  const exit = farthestCell(maze, start.x, start.y);
  // The key hides far from both the start and the door, so the run always
  // crosses the maze twice: once hunting, once escaping.
  const distStart = distancesFrom(maze, start.x, start.y);
  const distExit = distancesFrom(maze, exit.x, exit.y);
  let key = start, keyScore = -1;
  for (const cell of maze.cells) {
    const i = cellIndex(cols, cell.x, cell.y);
    const s = Math.min(distStart[i], distExit[i]) + rng() * 4;
    if (s > keyScore && i !== cellIndex(cols, exit.x, exit.y)) { keyScore = s; key = cell; }
  }
  state.exit = { x: exit.x, y: exit.y };
  state.key = { x: key.x, y: key.y };
  state.hasKey = false;

  // Ember gems favour dead ends — the detour is the reward.
  state.gems = new Map();
  const gemCount = 6 + level * 2;
  const spots = deadEnds(maze)
    .filter((c) => !(c.x === start.x && c.y === start.y) && !(c.x === exit.x && c.y === exit.y) && !(c.x === key.x && c.y === key.y))
    .sort(() => rng() - 0.5);
  for (const cell of maze.cells) if (spots.length < gemCount && rng() < 0.08) spots.push(cell);
  for (const spot of spots.slice(0, gemCount)) {
    state.gems.set(cellIndex(cols, spot.x, spot.y), { x: spot.x, y: spot.y, taken: false });
  }
  state.gemsTotal = state.gems.size;
  state.gemsGot = 0;

  const diff = DIFFICULTIES[state.difficulty];
  const wraithCount = Math.min(4, diff.wraiths + Math.floor((level - 1) / 2));
  state.wraiths = [];
  const farCells = maze.cells
    .filter((c) => distStart[cellIndex(cols, c.x, c.y)] > (cols + rows) / 2)
    .sort(() => rng() - 0.5);
  for (let i = 0; i < wraithCount && i < farCells.length; i++) {
    const c = farCells[i * 7 % farCells.length];
    state.wraiths.push({
      x: c.x, y: c.y, px: c.x, py: c.y, fromX: c.x, fromY: c.y, moveT: 1,
      speed: diff.wraithSpeed * (0.9 + rng() * 0.25), phase: rng() * Math.PI * 2, repath: 0, stun: 0,
    });
  }

  const keepHearts = hearts ?? state.player?.hearts ?? 3;
  state.player = {
    x: start.x, y: start.y, px: start.x, py: start.y,
    fromX: start.x, fromY: start.y, moveT: 1, facing: 'east',
    hearts: keepHearts, invuln: 0, trail: [],
  };
  state.explored = new Set();
  revealAround(start.x, start.y);
  state.steps = 0;
  state.levelTime = 0;
  // Time budget: the key run plus the escape run, with slack to explore.
  const route = distStart[cellIndex(cols, key.x, key.y)] + distExit[cellIndex(cols, key.x, key.y)];
  state.timeLeft = Math.round((route / 2.6 + 35) * diff.timeScale);
  state.hintPath = null;
  state.walkPath = [];
  state.particles = [];
  state.banner = { text: `Level ${level} — ${state.theme.name}`, sub: 'Find the golden key, then reach the glowing door', until: state.clock + 3.2 };
}

function revealAround(cx, cy) {
  const radius = DIFFICULTIES[state.difficulty].fog * 0.72;
  const { cols, rows } = state.maze;
  for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(rows - 1, Math.ceil(cy + radius)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(cols - 1, Math.ceil(cx + radius)); x++) {
      if (Math.hypot(x - cx, y - cy) <= radius) state.explored.add(cellIndex(cols, x, y));
    }
  }
}

function exploredPercent() {
  return Math.round((state.explored.size / (state.maze.cols * state.maze.rows)) * 100);
}

function addScore(points, x, y, label) {
  const gained = Math.round(points * DIFFICULTIES[state.difficulty].scoreScale);
  state.score += gained;
  if (label) spawnFloater(x, y, `+${gained} ${label}`, '#ffd97a');
  return gained;
}

function spawnFloater(x, y, text, color) {
  state.particles.push({ kind: 'text', x, y, text, color, born: state.clock, life: 1.4 });
}

function spawnBurst(x, y, color, count = 16) {
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
    const speed = 0.8 + Math.random() * 1.8;
    state.particles.push({
      kind: 'spark', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.6,
      color, born: state.clock, life: 0.7 + Math.random() * 0.5,
    });
  }
}

// ---------------------------------------------------------------- update

const PLAYER_SPEED = 5.6; // cells per second

function tryStepPlayer() {
  const p = state.player;
  if (p.moveT < 1) return;
  let next = null;
  // A click-to-walk path takes priority until a key interrupts it.
  if (state.walkPath.length > 0) {
    next = state.walkPath[0];
    const dx = next.x - p.x, dy = next.y - p.y;
    if (Math.abs(dx) + Math.abs(dy) !== 1) { state.walkPath = []; next = null; }
    else p.facing = DIRS.find((d) => d.dx === dx && d.dy === dy).name;
  }
  if (!next) {
    for (const name of [...state.held].reverse()) {
      const dir = DIRS.find((d) => d.name === name);
      const cell = state.maze.cells[cellIndex(state.maze.cols, p.x, p.y)];
      if (!cell.walls[dir.wall]) { next = { x: p.x + dir.dx, y: p.y + dir.dy }; p.facing = name; break; }
    }
  }
  if (!next) return;
  p.fromX = p.x; p.fromY = p.y;
  p.x = next.x; p.y = next.y;
  p.moveT = 0;
  if (state.walkPath.length > 0 && state.walkPath[0].x === next.x && state.walkPath[0].y === next.y) state.walkPath.shift();
  state.steps++; state.totalSteps++;
  revealAround(p.x, p.y);
  sfx.step();
}

function onPlayerArrive() {
  const p = state.player;
  const i = cellIndex(state.maze.cols, p.x, p.y);
  const gem = state.gems.get(i);
  if (gem && !gem.taken) {
    gem.taken = true;
    state.gemsGot++; state.totalGems++;
    addScore(50, p.x, p.y - 0.4, 'gem');
    spawnBurst(p.x, p.y, '#ffb454', 12);
    sfx.gem();
  }
  if (!state.hasKey && p.x === state.key.x && p.y === state.key.y) {
    state.hasKey = true;
    addScore(150, p.x, p.y - 0.4, 'key');
    spawnBurst(p.x, p.y, '#ffe36f', 26);
    state.banner = { text: 'Golden key found!', sub: 'The door is unlocked — follow the arrow out', until: state.clock + 2.6 };
    sfx.key();
    announce('Golden key found. Reach the glowing door.');
  }
  if (p.x === state.exit.x && p.y === state.exit.y) {
    if (state.hasKey) clearLevel();
    else if (!state.banner || state.clock > state.banner.until) {
      state.banner = { text: 'Locked.', sub: 'The door needs the golden key — follow the arrow', until: state.clock + 2.2 };
      sfx.bump();
    }
  }
}

function clearLevel() {
  const timeBonus = Math.round(state.timeLeft) * 5;
  const gemBonus = state.gemsGot === state.gemsTotal ? 250 : 0;
  const gained = addScore(500 + timeBonus + gemBonus, state.player.x, state.player.y - 0.6, null);
  state.lastClear = {
    level: state.level, time: state.levelTime, steps: state.steps,
    gems: state.gemsGot, gemsTotal: state.gemsTotal,
    explored: exploredPercent(), timeBonus, gemBonus, gained,
  };
  spawnBurst(state.exit.x, state.exit.y, state.theme.glow, 42);
  sfx.door(); sfx.clear();
  state.mode = state.level >= 6 ? 'victory' : 'clear';
  if (state.score > state.best) {
    state.best = state.score;
    localStorage.setItem('lantern-labyrinth-best', String(state.best));
  }
  announce(`Level ${state.level} clear. Score ${state.score}.`);
}

function hurtPlayer() {
  const p = state.player;
  if (p.invuln > 0 || state.mode !== 'playing') return;
  p.hearts--;
  p.invuln = 2.2;
  state.walkPath = [];
  spawnBurst(p.x, p.y, '#ff6b6b', 22);
  sfx.hurt();
  if (p.hearts <= 0) {
    state.mode = 'over';
    sfx.over();
    announce('The lantern goes out. Game over.');
    return;
  }
  state.banner = {
    text: 'A wraith caught you!',
    sub: `${p.hearts} ${p.hearts === 1 ? 'heart' : 'hearts'} left — it dissolves in your lantern light, for now`,
    until: state.clock + 2.4,
  };
  // The catch costs a heart and scatters every wraith stunned to the far
  // side of the maze: progress is kept, the danger resets, play flows on.
  const dist = distancesFrom(state.maze, p.x, p.y);
  const far = state.maze.cells
    .filter((c) => dist[cellIndex(state.maze.cols, c.x, c.y)] > (state.maze.cols + state.maze.rows) / 2)
    .sort(() => Math.random() - 0.5);
  state.wraiths.forEach((w, i) => {
    const spot = far[(i * 11) % Math.max(1, far.length)] ?? { x: w.x, y: w.y };
    spawnBurst(w.px, w.py, '#b79aff', 18);
    w.x = spot.x; w.y = spot.y; w.px = spot.x; w.py = spot.y;
    w.fromX = spot.x; w.fromY = spot.y; w.moveT = 1; w.stun = 3.5;
  });
}

function updateWraith(w, dt) {
  if (w.stun > 0) { w.stun -= dt; return; }
  if (w.moveT < 1) {
    w.moveT = Math.min(1, w.moveT + dt * w.speed);
    const t = w.moveT;
    w.px = w.fromX + (w.x - w.fromX) * t;
    w.py = w.fromY + (w.y - w.fromY) * t;
    return;
  }
  w.repath -= dt;
  let next = null;
  const p = state.player;
  const distToPlayer = Math.abs(w.x - p.x) + Math.abs(w.y - p.y);
  // Wraiths hunt when close, wander when far: readable, dodgeable danger.
  if (distToPlayer <= 6 && w.repath <= 0) {
    const path = findPath(state.maze, w.x, w.y, p.x, p.y);
    if (path && path.length > 0) next = path[0];
    w.repath = 0.6;
    if (distToPlayer === 4) sfx.wraith();
  }
  if (!next) {
    const options = openNeighbours(state.maze, w.x, w.y);
    if (options.length === 0) return;
    next = options[Math.floor(Math.random() * options.length)];
  }
  w.fromX = w.x; w.fromY = w.y;
  w.x = next.x; w.y = next.y;
  w.moveT = 0;
}

function update(dt) {
  state.clock += dt;
  state.particles = state.particles.filter((pt) => state.clock - pt.born < pt.life);
  for (const pt of state.particles) {
    if (pt.kind === 'spark') { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 2.2 * dt; }
  }
  if (state.mode !== 'playing') return;

  state.levelTime += dt;
  state.totalTime += dt;
  state.timeLeft -= dt;
  if (state.timeLeft <= 0) {
    state.timeLeft = 0;
    state.mode = 'over';
    sfx.over();
    announce('Time ran out. Game over.');
    return;
  }

  const p = state.player;
  p.invuln = Math.max(0, p.invuln - dt);
  if (p.moveT < 1) {
    p.moveT = Math.min(1, p.moveT + dt * PLAYER_SPEED);
    const t = p.moveT;
    const ease = t * t * (3 - 2 * t);
    p.px = p.fromX + (p.x - p.fromX) * ease;
    p.py = p.fromY + (p.y - p.fromY) * ease;
    if (p.moveT >= 1) onPlayerArrive();
  }
  if (state.mode === 'playing') tryStepPlayer();
  p.trail.push({ x: p.px, y: p.py, born: state.clock });
  p.trail = p.trail.filter((t) => state.clock - t.born < 0.45);

  for (const w of state.wraiths) updateWraith(w, dt);
  for (const w of state.wraiths) {
    if (Math.hypot(w.px - p.px, w.py - p.py) < 0.55) hurtPlayer();
  }
  if (state.hintPath && state.clock > state.hintUntil) state.hintPath = null;
}

function useHint() {
  if (state.mode !== 'playing') return;
  const target = state.hasKey ? state.exit : state.key;
  const path = findPath(state.maze, state.player.x, state.player.y, target.x, target.y);
  if (!path) return;
  state.hintPath = path;
  state.hintUntil = state.clock + 3.5;
  state.score = Math.max(0, state.score - 75);
  spawnFloater(state.player.x, state.player.y - 0.5, '-75 hint', '#9fd8ff');
  sfx.hint();
}

function formatTime(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- render

let view = { w: 1280, h: 800, mazeX: 24, mazeY: 24, cell: 40, sideX: 980, sideW: 276 };

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  canvas.width = Math.round(view.w * dpr);
  canvas.height = Math.round(view.h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  layout();
}

function layout() {
  const sideW = Math.min(300, Math.max(230, view.w * 0.24));
  const mazeW = view.w - sideW - 48;
  const mazeH = view.h - 48;
  const { cols, rows } = state.maze ?? { cols: 15, rows: 11 };
  view.cell = Math.floor(Math.min(mazeW / cols, mazeH / rows));
  view.mazeX = Math.round((mazeW - view.cell * cols) / 2) + 16;
  view.mazeY = Math.round((view.h - view.cell * rows) / 2);
  view.sideX = view.w - sideW - 16;
  view.sideW = sideW;
}

function cellCenter(x, y) {
  return { cx: view.mazeX + (x + 0.5) * view.cell, cy: view.mazeY + (y + 0.5) * view.cell };
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackground() {
  const g = ctx.createRadialGradient(view.w * 0.38, view.h * 0.45, 80, view.w * 0.5, view.h * 0.5, view.w * 0.85);
  g.addColorStop(0, '#171c33');
  g.addColorStop(0.55, '#101426');
  g.addColorStop(1, '#080a16');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, view.w, view.h);
  // Distant ember motes drifting up, seeded so they never jump.
  const rng = makeRng(4242);
  ctx.fillStyle = 'rgba(255,180,84,0.5)';
  for (let i = 0; i < 46; i++) {
    const x = rng() * view.w;
    const y = (rng() * view.h - state.clock * (6 + rng() * 10)) % view.h;
    const r = 0.8 + rng() * 1.6;
    ctx.globalAlpha = 0.12 + rng() * 0.3;
    ctx.beginPath(); ctx.arc(x, y < 0 ? y + view.h : y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function visibilityAt(x, y) {
  // 1 = in lantern light, 0.45 = explored memory, 0.06 = unknown dark.
  if (state.mode === 'title') return 0.85;
  const p = state.player;
  const d = Math.hypot(x - p.px, y - p.py);
  const fog = DIFFICULTIES[state.difficulty].fog;
  if (d <= fog) return 1 - (d / fog) * 0.35;
  if (state.explored.has(cellIndex(state.maze.cols, x, y))) return 0.36;
  return 0.05;
}

function shade(hex, factor) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * factor));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * factor));
  const b = Math.min(255, Math.round((n & 255) * factor));
  return `rgb(${r},${g},${b})`;
}

function drawMaze() {
  const { cols, rows, cells } = state.maze;
  const cell = view.cell;
  const theme = state.theme;
  // Stone frame around the whole labyrinth.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 34;
  ctx.fillStyle = '#0d0f1e';
  roundRect(view.mazeX - 10, view.mazeY - 10, cols * cell + 20, rows * cell + 20, 14);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,210,140,0.22)';
  ctx.lineWidth = 1.5;
  roundRect(view.mazeX - 10, view.mazeY - 10, cols * cell + 20, rows * cell + 20, 14);
  ctx.stroke();

  for (const c of cells) {
    const x = view.mazeX + c.x * cell;
    const y = view.mazeY + c.y * cell;
    const vis = visibilityAt(c.x, c.y);
    const base = (c.x + c.y) % 2 === 0 ? theme.floor : theme.floorAlt;
    ctx.fillStyle = shade(base, 0.25 + vis * 1.05);
    ctx.fillRect(x, y, cell, cell);
    // Floor detail: cracks and pebbles from the cell's stable deco roll.
    if (vis > 0.3) {
      ctx.fillStyle = `rgba(0,0,0,${0.16 * vis})`;
      const px = x + cell * (0.2 + c.deco * 0.6);
      const py = y + cell * (0.25 + ((c.deco * 7) % 1) * 0.55);
      ctx.beginPath(); ctx.ellipse(px, py, cell * 0.09, cell * 0.045, c.deco * 3, 0, Math.PI * 2); ctx.fill();
      if (c.deco > 0.82) {
        ctx.fillStyle = `rgba(255,220,160,${0.10 * vis})`;
        ctx.beginPath(); ctx.arc(x + cell * 0.78, y + cell * 0.22, cell * 0.035, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  // Hint path: a ribbon of pale light along the true route.
  if (state.hintPath && state.mode === 'playing') {
    ctx.save();
    ctx.strokeStyle = 'rgba(140,220,255,0.85)';
    ctx.lineWidth = Math.max(3, cell * 0.14);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.setLineDash([cell * 0.28, cell * 0.2]);
    ctx.lineDashOffset = -state.clock * cell * 1.4;
    ctx.shadowColor = 'rgba(110,200,255,0.9)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    const startC = cellCenter(state.player.px, state.player.py);
    ctx.moveTo(startC.cx, startC.cy);
    for (const step of state.hintPath) {
      const c = cellCenter(step.x, step.y);
      ctx.lineTo(c.cx, c.cy);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Walls as raised stone: dark body, lit top edge.
  const wallW = Math.max(3, cell * 0.16);
  for (const c of cells) {
    const x = view.mazeX + c.x * cell;
    const y = view.mazeY + c.y * cell;
    const vis = Math.max(visibilityAt(c.x, c.y),
      c.x + 1 < cols ? visibilityAt(c.x + 1, c.y) : 0,
      c.y + 1 < rows ? visibilityAt(c.x, c.y + 1) : 0);
    if (vis <= 0.06) continue;
    const body = shade(theme.wall, 0.3 + vis * 0.95);
    const top = shade(theme.wallTop, 0.3 + vis * 1.0);
    const drawWall = (x1, y1, x2, y2) => {
      ctx.strokeStyle = body;
      ctx.lineWidth = wallW;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = top;
      ctx.lineWidth = Math.max(1.2, wallW * 0.38);
      ctx.beginPath(); ctx.moveTo(x1, y1 - wallW * 0.22); ctx.lineTo(x2, y2 - wallW * 0.22); ctx.stroke();
    };
    if (c.walls.n) drawWall(x, y, x + cell, y);
    if (c.walls.w) drawWall(x, y, x, y + cell);
    if (c.x === cols - 1 && c.walls.e) drawWall(x + cell, y, x + cell, y + cell);
    if (c.y === rows - 1 && c.walls.s) drawWall(x, y + cell, x + cell, y + cell);
  }

  // Lantern light pool around the player.
  if (state.mode !== 'title') {
    const p = cellCenter(state.player.px, state.player.py);
    const radius = DIFFICULTIES[state.difficulty].fog * cell * 1.25;
    const flicker = 1 + Math.sin(state.clock * 9) * 0.015 + Math.sin(state.clock * 23) * 0.01;
    const g = ctx.createRadialGradient(p.cx, p.cy, cell * 0.4, p.cx, p.cy, radius * flicker);
    g.addColorStop(0, 'rgba(255,190,100,0.20)');
    g.addColorStop(0.55, 'rgba(255,160,70,0.07)');
    g.addColorStop(1, 'rgba(255,140,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(view.mazeX, view.mazeY, cols * cell, rows * cell);
  }
}

function drawGem(x, y, pulse) {
  const { cx, cy } = cellCenter(x, y);
  const r = view.cell * (0.20 + pulse * 0.03);
  ctx.save();
  ctx.shadowColor = 'rgba(255,170,60,0.95)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#ffb454';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 1.25);
  ctx.lineTo(cx + r * 0.85, cy);
  ctx.lineTo(cx, cy + r * 1.25);
  ctx.lineTo(cx - r * 0.85, cy);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffe6b8';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 1.25);
  ctx.lineTo(cx + r * 0.42, cy - r * 0.1);
  ctx.lineTo(cx - r * 0.42, cy - r * 0.1);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawKey(x, y) {
  const { cx, cy } = cellCenter(x, y);
  const bob = Math.sin(state.clock * 3.2) * view.cell * 0.06;
  const s = view.cell;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.rotate(-0.6 + Math.sin(state.clock * 2) * 0.08);
  ctx.shadowColor = 'rgba(255,220,90,1)';
  ctx.shadowBlur = 18;
  ctx.strokeStyle = '#ffd94d';
  ctx.lineWidth = Math.max(3, s * 0.1);
  ctx.beginPath(); ctx.arc(-s * 0.16, 0, s * 0.17, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(s * 0.34, 0); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * 0.24, 0); ctx.lineTo(s * 0.24, s * 0.16); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * 0.34, 0); ctx.lineTo(s * 0.34, s * 0.2); ctx.stroke();
  ctx.restore();
}

function drawExit() {
  const { cx, cy } = cellCenter(state.exit.x, state.exit.y);
  const s = view.cell;
  const open = state.hasKey;
  const pulse = 0.5 + Math.sin(state.clock * 3) * 0.5;
  ctx.save();
  // Glowing archway: the way out, readable from across the maze.
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, s * 0.95);
  g.addColorStop(0, open ? 'rgba(140,255,190,0.55)' : 'rgba(255,190,90,0.4)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, s * 0.95, 0, Math.PI * 2); ctx.fill();
  ctx.shadowColor = open ? '#5cff9d' : '#ffb454';
  ctx.shadowBlur = 16 + pulse * 10;
  ctx.fillStyle = open ? '#173d2a' : '#3d2c17';
  roundRect(cx - s * 0.3, cy - s * 0.42, s * 0.6, s * 0.84, s * 0.28);
  ctx.fill();
  ctx.strokeStyle = open ? '#5cff9d' : '#ffb454';
  ctx.lineWidth = Math.max(2.5, s * 0.07);
  ctx.stroke();
  ctx.shadowBlur = 0;
  if (open) {
    ctx.fillStyle = `rgba(190,255,215,${0.55 + pulse * 0.35})`;
    roundRect(cx - s * 0.2, cy - s * 0.32, s * 0.4, s * 0.64, s * 0.18);
    ctx.fill();
  } else {
    // Padlock on the sealed door.
    ctx.strokeStyle = '#ffd94d';
    ctx.lineWidth = Math.max(2, s * 0.06);
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.08, s * 0.13, Math.PI, 0); ctx.stroke();
    ctx.fillStyle = '#ffd94d';
    roundRect(cx - s * 0.16, cy - s * 0.08, s * 0.32, s * 0.28, 3);
    ctx.fill();
    ctx.fillStyle = '#5a4300';
    ctx.beginPath(); ctx.arc(cx, cy + s * 0.05, s * 0.045, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawWraith(w) {
  const { cx, cy } = cellCenter(w.px, w.py);
  const s = view.cell;
  const bob = Math.sin(state.clock * 4 + w.phase) * s * 0.07;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.shadowColor = 'rgba(150,110,255,0.9)';
  ctx.shadowBlur = 18;
  const g = ctx.createRadialGradient(0, -s * 0.12, 2, 0, 0, s * 0.46);
  g.addColorStop(0, 'rgba(205,180,255,0.95)');
  g.addColorStop(0.6, 'rgba(125,90,220,0.75)');
  g.addColorStop(1, 'rgba(70,45,150,0.15)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-s * 0.3, s * 0.34);
  ctx.quadraticCurveTo(-s * 0.38, -s * 0.3, 0, -s * 0.42);
  ctx.quadraticCurveTo(s * 0.38, -s * 0.3, s * 0.3, s * 0.34);
  // Tattered hem.
  for (let i = 0; i < 4; i++) {
    const hx = s * 0.3 - (i + 0.5) * s * 0.15;
    ctx.lineTo(hx, s * (0.2 + ((i + Math.floor(state.clock * 6 + w.phase)) % 2) * 0.12));
    ctx.lineTo(hx - s * 0.075, s * 0.34);
  }
  ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#140b2e';
  ctx.beginPath(); ctx.ellipse(-s * 0.12, -s * 0.14, s * 0.055, s * 0.1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(s * 0.12, -s * 0.14, s * 0.055, s * 0.1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0, s * 0.06, s * 0.07, s * 0.11, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawPlayer() {
  const p = state.player;
  const s = view.cell;
  // Ember trail.
  for (const t of p.trail) {
    const age = (state.clock - t.born) / 0.45;
    const { cx, cy } = cellCenter(t.x, t.y);
    ctx.fillStyle = `rgba(255,170,80,${0.20 * (1 - age)})`;
    ctx.beginPath(); ctx.arc(cx, cy + s * 0.18, Math.max(0.1, s * 0.16 * (1 - age * 0.5)), 0, Math.PI * 2); ctx.fill();
  }
  const { cx, cy } = cellCenter(p.px, p.py);
  const moving = p.moveT < 1;
  const bob = moving ? Math.abs(Math.sin(state.clock * 16)) * s * 0.05 : Math.sin(state.clock * 2.4) * s * 0.02;
  const blink = p.invuln > 0 && Math.floor(state.clock * 10) % 2 === 0;
  ctx.save();
  ctx.translate(cx, cy - bob);
  if (blink) ctx.globalAlpha = 0.35;
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath(); ctx.ellipse(0, s * 0.36 + bob, s * 0.26, s * 0.09, 0, 0, Math.PI * 2); ctx.fill();
  // Cloak.
  const cloak = ctx.createLinearGradient(0, -s * 0.4, 0, s * 0.38);
  cloak.addColorStop(0, '#e4572e');
  cloak.addColorStop(1, '#93350f');
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(-s * 0.27, s * 0.36);
  ctx.quadraticCurveTo(-s * 0.32, -s * 0.18, 0, -s * 0.4);
  ctx.quadraticCurveTo(s * 0.32, -s * 0.18, s * 0.27, s * 0.36);
  ctx.quadraticCurveTo(0, s * 0.26, -s * 0.27, s * 0.36);
  ctx.fill();
  // Hood and face.
  ctx.fillStyle = '#f2c79b';
  ctx.beginPath(); ctx.arc(0, -s * 0.16, s * 0.16, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#7a2c0c';
  ctx.lineWidth = Math.max(2, s * 0.07);
  ctx.beginPath(); ctx.arc(0, -s * 0.18, s * 0.2, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
  ctx.fillStyle = '#33231a';
  const look = { east: [0.05, 0], west: [-0.05, 0], north: [0, -0.04], south: [0, 0.03] }[p.facing];
  ctx.beginPath(); ctx.arc(-s * 0.06 + look[0] * s, -s * 0.16 + look[1] * s, s * 0.028, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(s * 0.06 + look[0] * s, -s * 0.16 + look[1] * s, s * 0.028, 0, Math.PI * 2); ctx.fill();
  // Lantern, held toward the facing side.
  const side = p.facing === 'west' ? -1 : 1;
  const lx = side * s * 0.34, ly = s * 0.08 + Math.sin(state.clock * 5) * s * 0.02;
  ctx.strokeStyle = '#5a3a1a';
  ctx.lineWidth = Math.max(2, s * 0.045);
  ctx.beginPath(); ctx.moveTo(side * s * 0.18, -s * 0.02); ctx.lineTo(lx, ly - s * 0.14); ctx.stroke();
  ctx.save();
  ctx.shadowColor = 'rgba(255,200,90,1)';
  ctx.shadowBlur = 22;
  ctx.fillStyle = '#ffd97a';
  roundRect(lx - s * 0.09, ly - s * 0.13, s * 0.18, s * 0.26, 3);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#8a5a1e';
  ctx.lineWidth = Math.max(1.5, s * 0.035);
  roundRect(lx - s * 0.09, ly - s * 0.13, s * 0.18, s * 0.26, 3);
  ctx.stroke();
  if (state.hasKey) drawKeyBadge(s);
  ctx.restore();

  // Objective arrow: always points at the key, then at the door.
  if (state.mode === 'playing') {
    const target = state.hasKey ? state.exit : state.key;
    const angle = Math.atan2(target.y - p.py, target.x - p.px);
    const ax = cx + Math.cos(angle) * s * 0.72;
    const ay = cy - bob + Math.sin(angle) * s * 0.72;
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(angle);
    ctx.fillStyle = state.hasKey ? 'rgba(92,255,157,0.9)' : 'rgba(255,217,77,0.9)';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(s * 0.16, 0); ctx.lineTo(-s * 0.1, -s * 0.11); ctx.lineTo(-s * 0.04, 0); ctx.lineTo(-s * 0.1, s * 0.11);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}

function drawKeyBadge(s) {
  ctx.save();
  ctx.translate(-s * 0.3, -s * 0.42);
  ctx.fillStyle = 'rgba(20,16,40,0.85)';
  ctx.beginPath(); ctx.arc(0, 0, s * 0.17, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ffd94d';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.rotate(-0.6);
  ctx.lineWidth = Math.max(2, s * 0.05);
  ctx.beginPath(); ctx.arc(-s * 0.05, 0, s * 0.06, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(s * 0.12, 0); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(s * 0.09, 0); ctx.lineTo(s * 0.09, s * 0.06); ctx.stroke();
  ctx.restore();
}

function drawEntities() {
  const pulse = 0.5 + Math.sin(state.clock * 4) * 0.5;
  for (const gem of state.gems.values()) {
    if (!gem.taken && visibilityAt(gem.x, gem.y) > 0.2) drawGem(gem.x, gem.y, pulse);
  }
  if (!state.hasKey && visibilityAt(state.key.x, state.key.y) > 0.15) drawKey(state.key.x, state.key.y);
  if (visibilityAt(state.exit.x, state.exit.y) > 0.12 || state.mode === 'title') drawExit();
  for (const w of state.wraiths) {
    if (visibilityAt(Math.round(w.px), Math.round(w.py)) > 0.18) drawWraith(w);
  }
  drawPlayer();
  for (const pt of state.particles) {
    const age = (state.clock - pt.born) / pt.life;
    if (age >= 1) continue;
    const { cx, cy } = cellCenter(pt.x, pt.y);
    if (pt.kind === 'spark') {
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = 1 - age;
      ctx.beginPath(); ctx.arc(cx, cy, Math.max(1.5, view.cell * 0.05 * (1 - age)), 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    } else {
      ctx.font = `700 ${Math.max(13, view.cell * 0.42)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.globalAlpha = 1 - age * age;
      ctx.fillStyle = pt.color;
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = 6;
      ctx.fillText(pt.text, cx, cy - age * view.cell * 0.9);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }
  }
}

function button(x, y, w, h, label, action, { primary = false, small = false } = {}) {
  const hover = state.mouse.x >= x && state.mouse.x <= x + w && state.mouse.y >= y && state.mouse.y <= y + h;
  ctx.save();
  ctx.fillStyle = primary ? (hover ? '#ffb454' : '#f59a3c') : (hover ? 'rgba(90,80,140,0.9)' : 'rgba(52,46,84,0.85)');
  ctx.strokeStyle = primary ? '#ffd97a' : 'rgba(180,170,230,0.45)';
  ctx.lineWidth = 1.5;
  if (primary) { ctx.shadowColor = 'rgba(255,170,70,0.55)'; ctx.shadowBlur = hover ? 18 : 10; }
  roundRect(x, y, w, h, 10);
  ctx.fill(); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.fillStyle = primary ? '#3a2200' : '#e8e2ff';
  ctx.font = `${primary ? 800 : 650} ${small ? 13 : 16}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.restore();
  state.buttons.push({ x, y, w, h, action });
}

function drawMinimap(x, y, w) {
  const { cols, rows, cells } = state.maze;
  const mh = Math.round(w * rows / cols);
  ctx.save();
  ctx.fillStyle = 'rgba(10,12,26,0.9)';
  roundRect(x - 6, y - 6, w + 12, mh + 12, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(180,170,230,0.3)';
  ctx.stroke();
  const cw = w / cols, ch = mh / rows;
  for (const c of cells) {
    const i = cellIndex(cols, c.x, c.y);
    const seen = state.explored.has(i) || state.mode === 'title';
    if (!seen) continue;
    ctx.fillStyle = 'rgba(125,106,168,0.5)';
    ctx.fillRect(x + c.x * cw, y + c.y * ch, cw, ch);
    ctx.strokeStyle = 'rgba(220,210,255,0.75)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (c.walls.n) { ctx.moveTo(x + c.x * cw, y + c.y * ch); ctx.lineTo(x + (c.x + 1) * cw, y + c.y * ch); }
    if (c.walls.w) { ctx.moveTo(x + c.x * cw, y + c.y * ch); ctx.lineTo(x + c.x * cw, y + (c.y + 1) * ch); }
    if (c.x === cols - 1 && c.walls.e) { ctx.moveTo(x + (c.x + 1) * cw, y + c.y * ch); ctx.lineTo(x + (c.x + 1) * cw, y + (c.y + 1) * ch); }
    if (c.y === rows - 1 && c.walls.s) { ctx.moveTo(x + c.x * cw, y + (c.y + 1) * ch); ctx.lineTo(x + (c.x + 1) * cw, y + (c.y + 1) * ch); }
    ctx.stroke();
  }
  const dot = (cx, cy, color, r) => {
    ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 7;
    ctx.beginPath(); ctx.arc(x + (cx + 0.5) * cw, y + (cy + 0.5) * ch, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
  };
  for (const gem of state.gems.values()) {
    if (!gem.taken && state.explored.has(cellIndex(cols, gem.x, gem.y))) dot(gem.x, gem.y, '#ffb454', 2.2);
  }
  if (!state.hasKey) dot(state.key.x, state.key.y, '#ffd94d', 3.6);
  dot(state.exit.x, state.exit.y, state.hasKey ? '#5cff9d' : '#ff9a3c', 4);
  dot(state.player.px, state.player.py, '#ffffff', 3.8);
  ctx.restore();
  return mh;
}

function statRow(x, y, w, label, value, color = '#e8e2ff') {
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(200,192,235,0.75)';
  ctx.fillText(label, x, y);
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = color;
  ctx.fillText(value, x + w, y);
}

function drawSidebar() {
  const x = view.sideX, w = view.sideW;
  let y = 22;
  ctx.save();
  ctx.fillStyle = 'rgba(18,20,40,0.78)';
  roundRect(x - 8, 14, w + 16, view.h - 28, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(180,170,230,0.22)';
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffd97a';
  ctx.font = '800 21px Georgia, serif';
  ctx.fillText('Lantern Labyrinth', x, y + 8);
  ctx.fillStyle = 'rgba(210,200,240,0.8)';
  ctx.font = '600 12.5px system-ui, sans-serif';
  ctx.fillText(`Level ${state.level} · ${state.theme.name} · ${DIFFICULTIES[state.difficulty].label}`, x, y + 28);
  y += 44;

  // Objective line: the one thing to do next, always on screen.
  const objective = state.mode === 'title'
    ? 'Find the key. Escape the maze.'
    : state.hasKey ? 'Door unlocked — escape!' : 'Find the golden key';
  ctx.fillStyle = state.hasKey ? 'rgba(60,140,90,0.35)' : 'rgba(140,100,40,0.35)';
  roundRect(x, y, w, 34, 9); ctx.fill();
  ctx.fillStyle = state.hasKey ? '#9dffc4' : '#ffe1a0';
  ctx.font = '750 14.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(objective, x + w / 2, y + 22);
  y += 46;

  const mapH = drawMinimap(x, y, w);
  ctx.fillStyle = 'rgba(200,192,235,0.75)';
  ctx.font = '600 11.5px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`MAP ${exploredPercent()}% EXPLORED`, x, y + mapH + 24);
  ctx.textAlign = 'right';
  ctx.fillText('● you  ● key  ● door', x + w, y + mapH + 24);
  y += mapH + 40;

  const timeColor = state.timeLeft < 20 && state.mode === 'playing' ? '#ff7a6b' : '#e8e2ff';
  statRow(x, y, w, 'TIME LEFT', formatTime(state.timeLeft), timeColor); y += 24;
  statRow(x, y, w, 'SCORE', state.score.toLocaleString('en-US'), '#ffd97a'); y += 24;
  statRow(x, y, w, 'EMBER GEMS', `${state.gemsGot} / ${state.gemsTotal}`, '#ffb454'); y += 24;
  statRow(x, y, w, 'STEPS', String(state.steps)); y += 24;
  statRow(x, y, w, 'KEY', state.hasKey ? 'in hand ✓' : 'hidden in the dark', state.hasKey ? '#9dffc4' : '#ffd94d'); y += 24;
  // Hearts.
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(200,192,235,0.75)';
  ctx.fillText('HEARTS', x, y);
  ctx.textAlign = 'right';
  ctx.font = '17px system-ui, sans-serif';
  ctx.fillStyle = '#ff6b81';
  ctx.fillText('♥'.repeat(Math.max(0, state.player.hearts)) + '♡'.repeat(Math.max(0, 3 - state.player.hearts)), x + w, y);
  y += 30;

  if (state.mode === 'playing' || state.mode === 'paused') {
    const bw = (w - 8) / 2;
    button(x, y, bw, 32, state.mode === 'paused' ? '▶ Resume' : '❚❚ Pause', togglePause, { small: true });
    button(x + bw + 8, y, bw, 32, '✦ Hint −75', useHint, { small: true });
    y += 40;
    button(x, y, bw, 32, '↻ Restart', restartLevel, { small: true });
    button(x + bw + 8, y, bw, 32, isMuted() ? '♪ Sound on' : '♪ Mute', toggleMute, { small: true });
    y += 42;
    // On-screen direction pad for mouse-only play.
    const pad = 38, gap = 6;
    const padX = x + w / 2 - pad * 1.5 - gap;
    const padButton = (col, row, label, dir) => {
      const bx = padX + col * (pad + gap), by = y + row * (pad + gap);
      const hover = state.mouse.x >= bx && state.mouse.x <= bx + pad && state.mouse.y >= by && state.mouse.y <= by + pad;
      ctx.fillStyle = hover ? 'rgba(110,95,170,0.95)' : 'rgba(52,46,84,0.9)';
      roundRect(bx, by, pad, pad, 10); ctx.fill();
      ctx.strokeStyle = 'rgba(180,170,230,0.45)'; ctx.stroke();
      ctx.fillStyle = '#e8e2ff';
      ctx.font = '800 19px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + pad / 2, by + pad / 2 + 1);
      state.buttons.push({ x: bx, y: by, w: pad, h: pad, action: () => nudge(dir) });
    };
    padButton(1, 0, '▲', 'north');
    padButton(0, 1, '◀', 'west');
    padButton(2, 1, '▶', 'east');
    padButton(1, 2, '▼', 'south');
    y += (pad + gap) * 3 + 4;
  }

  ctx.fillStyle = 'rgba(190,180,225,0.66)';
  ctx.font = '550 12px system-ui, sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const help = state.mode === 'playing' || state.mode === 'paused'
    ? ['WASD / arrows / click — walk · H hint']
    : ['WASD / arrows — walk', 'Click a corridor — walk there', 'H hint · P pause · R restart · M mute'];
  for (const line of help) { ctx.fillText(line, x, y); y += 17; }
  if (state.best > 0) {
    ctx.fillStyle = 'rgba(255,217,122,0.8)';
    ctx.fillText(`Best score: ${state.best.toLocaleString('en-US')}`, x, y + 2);
  }
}

function panel(w, h) {
  const mazeW = view.sideX - 24;
  const x = Math.max(20, (mazeW - w) / 2);
  const y = Math.max(20, (view.h - h) / 2);
  ctx.save();
  ctx.fillStyle = 'rgba(8,10,24,0.45)';
  ctx.fillRect(0, 0, view.sideX - 16, view.h);
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 40;
  ctx.fillStyle = 'rgba(22,24,48,0.94)';
  roundRect(x, y, w, h, 20);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,210,140,0.4)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
  return { x, y };
}

function centerText(text, cx, y, font, color) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, cx, y);
}

function drawTitle() {
  const w = Math.min(560, view.sideX - 80), h = 520;
  const { x, y } = panel(w, h);
  const cx = x + w / 2;
  centerText('🏮', cx, y + 62, '44px system-ui, sans-serif', '#ffd97a');
  centerText('Lantern Labyrinth', cx, y + 112, '800 42px Georgia, serif', '#ffe9bd');
  centerText('a maze of embers — six levels deep', cx, y + 140, 'italic 600 15px Georgia, serif', 'rgba(210,200,240,0.85)');

  const lines = [
    ['🗝', 'Find the golden key hidden in the fog'],
    ['◆', 'Gather ember gems from the dead ends'],
    ['👻', 'Dodge the wraiths — they hunt when close'],
    ['🚪', 'Unlock the glowing door and escape in time'],
  ];
  let ly = y + 182;
  ctx.textBaseline = 'middle';
  for (const [icon, text] of lines) {
    ctx.font = '18px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(icon, x + 56, ly);
    ctx.font = '600 15.5px system-ui, sans-serif';
    ctx.fillStyle = '#e8e2ff';
    ctx.fillText(text, x + 92, ly);
    ly += 34;
  }
  centerText('WASD / arrows to walk · click a corridor to pathfind · H for a hint', cx, ly + 8, '550 13px system-ui, sans-serif', 'rgba(200,192,235,0.8)');

  // Difficulty picker.
  const diffs = Object.keys(DIFFICULTIES);
  const bw = (w - 112) / 3;
  diffs.forEach((key, i) => {
    const bx = x + 40 + i * (bw + 16);
    const by = ly + 34;
    const selected = state.difficulty === key;
    ctx.fillStyle = selected ? 'rgba(245,154,60,0.28)' : 'rgba(52,46,84,0.8)';
    roundRect(bx, by, bw, 52, 11); ctx.fill();
    ctx.strokeStyle = selected ? '#ffb454' : 'rgba(180,170,230,0.4)';
    ctx.lineWidth = selected ? 2 : 1.2;
    ctx.stroke();
    centerText(DIFFICULTIES[key].label, bx + bw / 2, by + 24, '800 15px system-ui, sans-serif', selected ? '#ffd97a' : '#e8e2ff');
    const sub = { cozy: 'wide light, no wraiths', normal: 'the true maze', brave: 'dark, fast, ×2 score' }[key];
    centerText(sub, bx + bw / 2, by + 42, '550 10.5px system-ui, sans-serif', 'rgba(200,192,235,0.8)');
    state.buttons.push({ x: bx, y: by, w: bw, h: 52, action: () => { state.difficulty = key; loadLevel(1, { hearts: 3 }); sfx.click(); } });
  });

  button(cx - 130, y + h - 84, 260, 54, '▶  Enter the maze', () => { sfx.click(); startRun(); }, { primary: true });
  if (state.best > 0) centerText(`Best score: ${state.best.toLocaleString('en-US')}`, cx, y + h - 14, '600 12.5px system-ui, sans-serif', 'rgba(255,217,122,0.85)');
}

function drawClear(victory) {
  const c = state.lastClear;
  const w = Math.min(520, view.sideX - 80), h = 470;
  const { x, y } = panel(w, h);
  const cx = x + w / 2;
  centerText(victory ? '🏆' : '✨', cx, y + 66, '46px system-ui, sans-serif', '#ffd97a');
  centerText(victory ? 'You escaped the Labyrinth!' : `Level ${c.level} clear!`, cx, y + 118, '800 34px Georgia, serif', '#ffe9bd');
  centerText(victory ? 'Six levels deep and out the other side.' : `${state.theme.name} is behind you.`, cx, y + 146, 'italic 600 14.5px Georgia, serif', 'rgba(210,200,240,0.85)');
  const rows = [
    ['Time', formatTime(c.time)],
    ['Steps', String(c.steps)],
    ['Ember gems', `${c.gems} / ${c.gemsTotal}${c.gemBonus ? '  (all of them! +250)' : ''}`],
    ['Map explored', `${c.explored}%`],
    ['Time bonus', `+${c.timeBonus}`],
    ['Level score', `+${c.gained.toLocaleString('en-US')}`],
    ['Total score', state.score.toLocaleString('en-US')],
  ];
  let ry = y + 188;
  for (const [label, value] of rows) {
    statRow(x + 56, ry, w - 112, label.toUpperCase(), value, label === 'Total score' ? '#ffd97a' : '#e8e2ff');
    ry += 30;
  }
  if (victory) {
    button(cx - 150, y + h - 76, 300, 50, `▶  Keep going — level ${state.level + 1}`, nextLevel, { primary: true });
  } else {
    button(cx - 130, y + h - 76, 260, 50, `▶  Level ${state.level + 1}`, nextLevel, { primary: true });
  }
}

function drawOver() {
  const w = Math.min(500, view.sideX - 80), h = 420;
  const { x, y } = panel(w, h);
  const cx = x + w / 2;
  centerText('🌑', cx, y + 70, '46px system-ui, sans-serif', '#e8e2ff');
  centerText('The lantern goes out', cx, y + 122, '800 34px Georgia, serif', '#ffe9bd');
  centerText(state.timeLeft <= 0 ? 'Time ran out in the dark.' : 'The wraiths keep this maze.', cx, y + 150, 'italic 600 14.5px Georgia, serif', 'rgba(210,200,240,0.85)');
  const rows = [
    ['Reached', `Level ${state.level} — ${state.theme.name}`],
    ['Score', state.score.toLocaleString('en-US')],
    ['Best score', state.best.toLocaleString('en-US')],
    ['Gems gathered', String(state.totalGems)],
    ['Steps walked', String(state.totalSteps)],
    ['Time in the maze', formatTime(state.totalTime)],
  ];
  let ry = y + 192;
  for (const [label, value] of rows) {
    statRow(x + 52, ry, w - 104, label.toUpperCase(), value);
    ry += 30;
  }
  button(cx - 130, y + h - 72, 260, 50, '▶  Light it again', () => { sfx.click(); startRun(); }, { primary: true });
}

function drawBanner() {
  if (!state.banner || state.clock > state.banner.until || state.mode !== 'playing') return;
  const remain = state.banner.until - state.clock;
  const alpha = Math.min(1, remain / 0.5);
  const mazeW = view.sideX - 24;
  const w = Math.min(560, mazeW - 60);
  const x = (mazeW - w) / 2, y = 26;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.fillStyle = 'rgba(16,18,38,0.88)';
  roundRect(x, y, w, 62, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,210,140,0.45)';
  ctx.stroke();
  centerText(state.banner.text, x + w / 2, y + 28, '800 20px Georgia, serif', '#ffe9bd');
  centerText(state.banner.sub, x + w / 2, y + 50, '600 13px system-ui, sans-serif', 'rgba(210,200,240,0.9)');
  ctx.restore();
}

function render() {
  state.buttons = [];
  drawBackground();
  drawMaze();
  drawEntities();
  drawSidebar();
  drawBanner();
  if (state.mode === 'title') drawTitle();
  else if (state.mode === 'clear') drawClear(false);
  else if (state.mode === 'victory') drawClear(true);
  else if (state.mode === 'over') drawOver();
  else if (state.mode === 'paused') {
    const { x, y } = panel(360, 210);
    centerText('Paused', x + 180, y + 74, '800 34px Georgia, serif', '#ffe9bd');
    centerText('The maze waits. So do the wraiths.', x + 180, y + 104, '600 13.5px system-ui, sans-serif', 'rgba(210,200,240,0.85)');
    button(x + 70, y + 130, 220, 48, '▶  Resume', togglePause, { primary: true });
  }
}

// ---------------------------------------------------------------- input

function togglePause() {
  if (state.mode === 'playing') state.mode = 'paused';
  else if (state.mode === 'paused') state.mode = 'playing';
  sfx.click();
}

function toggleMute() {
  setMuted(!isMuted());
  if (!isMuted()) sfx.click();
}

function restartLevel() {
  if (state.mode !== 'playing' && state.mode !== 'paused') return;
  loadLevel(state.level, { hearts: Math.max(1, state.player.hearts) });
  state.mode = 'playing';
  sfx.click();
}

function nextLevel() {
  state.level++;
  // A heart back every other level keeps deep runs fair.
  const hearts = Math.min(3, state.player.hearts + (state.level % 2 === 0 ? 1 : 0));
  loadLevel(state.level, { hearts });
  state.mode = 'playing';
  sfx.click();
  announce(`Level ${state.level}. Find the golden key.`);
}

function nudge(dirName) {
  // One tap of the on-screen pad: walk one cell, or keep walking that way
  // until the next tap (click-to-walk along the corridor).
  if (state.mode !== 'playing') return;
  const dir = DIRS.find((d) => d.name === dirName);
  const p = state.player;
  const cell = state.maze.cells[cellIndex(state.maze.cols, p.x, p.y)];
  if (cell.walls[dir.wall]) { sfx.bump(); return; }
  let cx = p.x, cy = p.y;
  const path = [];
  for (let i = 0; i < 24; i++) {
    const c = state.maze.cells[cellIndex(state.maze.cols, cx, cy)];
    if (c.walls[dir.wall]) break;
    cx += dir.dx; cy += dir.dy;
    path.push({ x: cx, y: cy });
    const here = state.maze.cells[cellIndex(state.maze.cols, cx, cy)];
    const turns = DIRS.filter((d) => d.name !== dirName && !here.walls[d.wall]);
    if (turns.length > 1) break; // stop at junctions so the player chooses
  }
  state.walkPath = path;
  sfx.click();
}

const KEY_DIRS = {
  ArrowUp: 'north', KeyW: 'north',
  ArrowRight: 'east', KeyD: 'east',
  ArrowDown: 'south', KeyS: 'south',
  ArrowLeft: 'west', KeyA: 'west',
};

window.addEventListener('keydown', (event) => {
  const dir = KEY_DIRS[event.code];
  if (dir) {
    event.preventDefault();
    if (state.mode === 'playing') {
      state.walkPath = [];
      state.held.delete(dir);
      state.held.add(dir);
    }
    return;
  }
  if (event.code === 'Space' || event.code === 'Enter') {
    event.preventDefault();
    if (state.mode === 'title' || state.mode === 'over') startRun();
    else if (state.mode === 'clear' || state.mode === 'victory') nextLevel();
    else if (state.mode === 'paused') togglePause();
  } else if (event.code === 'KeyP' || event.code === 'Escape') togglePause();
  else if (event.code === 'KeyH') useHint();
  else if (event.code === 'KeyR') restartLevel();
  else if (event.code === 'KeyM') toggleMute();
  else if (event.code === 'Digit1' && state.mode === 'title') { state.difficulty = 'cozy'; loadLevel(1, { hearts: 3 }); }
  else if (event.code === 'Digit2' && state.mode === 'title') { state.difficulty = 'normal'; loadLevel(1, { hearts: 3 }); }
  else if (event.code === 'Digit3' && state.mode === 'title') { state.difficulty = 'brave'; loadLevel(1, { hearts: 3 }); }
});

window.addEventListener('keyup', (event) => {
  const dir = KEY_DIRS[event.code];
  if (dir) state.held.delete(dir);
});

canvas.addEventListener('pointermove', (event) => {
  state.mouse.x = event.clientX;
  state.mouse.y = event.clientY;
});

canvas.addEventListener('pointerdown', (event) => {
  const mx = event.clientX, my = event.clientY;
  for (const b of [...state.buttons].reverse()) {
    if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) { b.action(); return; }
  }
  if (state.mode !== 'playing') return;
  // Click a corridor cell: pathfind and walk there.
  const gx = Math.floor((mx - view.mazeX) / view.cell);
  const gy = Math.floor((my - view.mazeY) / view.cell);
  if (gx < 0 || gy < 0 || gx >= state.maze.cols || gy >= state.maze.rows) return;
  const path = findPath(state.maze, state.player.x, state.player.y, gx, gy);
  if (path && path.length > 0) {
    state.walkPath = path;
    spawnBurst(gx, gy, '#9fd8ff', 6);
    sfx.click();
  }
});

// ------------------------------------------------------- screenshot scenes
// ?shot=1..4 stages deterministic scenes with the real rules and renderer,
// so the entry screenshots are honest renders of this exact code.

function stageShot(n) {
  state.difficulty = 'normal';
  if (n === 1) {
    loadLevel(1, { hearts: 3, seed: 12012026 });
    state.mode = 'title';
    state.clock = 2.0;
  } else if (n === 2) {
    loadLevel(2, { hearts: 3, seed: 777001 });
    state.mode = 'playing';
    // Walk the true route toward the key, collecting what lies on it.
    const path = findPath(state.maze, state.player.x, state.player.y, state.key.x, state.key.y);
    // Stage the bearer near the middle of the maze, lantern lit, mid-hunt.
    let cut = Math.floor(path.length * 0.6), bestDist = Infinity;
    path.forEach((step, i) => {
      if (i < path.length * 0.35 || i > path.length * 0.8) return;
      const d = Math.hypot(step.x - state.maze.cols / 2, step.y - state.maze.rows / 2);
      if (d < bestDist) { bestDist = d; cut = i + 1; }
    });
    const walk = path.slice(0, cut);
    for (const step of walk) {
      state.player.x = step.x; state.player.y = step.y;
      revealAround(step.x, step.y);
      const gem = state.gems.get(cellIndex(state.maze.cols, step.x, step.y));
      if (gem && !gem.taken) { gem.taken = true; state.gemsGot++; }
    }
    const p = state.player;
    p.px = p.x; p.py = p.y; p.fromX = p.x; p.fromY = p.y; p.facing = 'east';
    for (const gem of [...state.gems.values()].slice(0, 4)) { gem.taken = true; state.gemsGot++; }
    state.steps = walk.length + 14;
    state.score = 850;
    state.timeLeft = 96;
    state.clock = 41.3;
    state.banner = null;
  } else if (n === 3) {
    loadLevel(4, { hearts: 2, seed: 31337 });
    state.mode = 'playing';
    state.hasKey = true;
    const path = findPath(state.maze, state.player.x, state.player.y, state.exit.x, state.exit.y);
    const walk = path.slice(0, Math.max(1, path.length - 9));
    for (const step of walk) {
      state.player.x = step.x; state.player.y = step.y;
      revealAround(step.x, step.y);
      const gem = state.gems.get(cellIndex(state.maze.cols, step.x, step.y));
      if (gem && !gem.taken) { gem.taken = true; state.gemsGot++; }
    }
    const p = state.player;
    p.px = p.x; p.py = p.y; p.fromX = p.x; p.fromY = p.y; p.facing = 'north';
    state.hintPath = findPath(state.maze, p.x, p.y, state.exit.x, state.exit.y);
    state.hintUntil = 9999;
    for (const gem of [...state.gems.values()].slice(0, 9)) { gem.taken = true; state.gemsGot++; }
    state.steps = walk.length + 38;
    state.score = 3420;
    state.timeLeft = 74;
    state.clock = 88.6;
    state.banner = { text: 'Golden key found!', sub: 'The door is unlocked — follow the arrow out', until: 9999 };
  } else {
    loadLevel(3, { hearts: 3, seed: 20261212 });
    state.mode = 'playing';
    const path = findPath(state.maze, state.player.x, state.player.y, state.key.x, state.key.y);
    for (const step of path) revealAround(step.x, step.y);
    state.hasKey = true;
    state.gemsGot = state.gemsTotal;
    for (const gem of state.gems.values()) gem.taken = true;
    state.steps = 121;
    state.levelTime = 83;
    state.timeLeft = 57;
    state.score = 2910;
    state.clock = 120.4;
    state.banner = null;
    clearLevel();
    state.mode = 'clear';
  }
  layout();
}

// ------------------------------------------------------------------ boot

loadLevel(1, { hearts: 3, seed: SHOT ? undefined : state.seedBase + 104729 });
state.mode = 'title';
state.banner = null;
if (SHOT) stageShot(Number(SHOT));
resize();
window.addEventListener('resize', resize);

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!SHOT) update(dt);
  else state.clock += 0; // staged scenes stay frozen at their moment
  render();
  if (SHOT) window.__shotReady = true;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Exposed for the play-test harness (read-only state snapshot).
window.__lantern = {
  state: () => ({
    mode: state.mode, level: state.level, score: state.score,
    player: { x: state.player.x, y: state.player.y, hearts: state.player.hearts },
    key: state.key, exit: state.exit, hasKey: state.hasKey,
    gemsGot: state.gemsGot, gemsTotal: state.gemsTotal,
    steps: state.steps, timeLeft: state.timeLeft,
    explored: exploredPercent(),
    cols: state.maze.cols, rows: state.maze.rows,
  }),
  start: startRun,
  hint: useHint,
};
