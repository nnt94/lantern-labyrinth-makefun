// Lantern Labyrinth — maze generation and pathfinding.
//
// Every level is a fresh procedural maze: a recursive-backtracker perfect
// maze, then a few walls are knocked down ("braiding") so there are loops
// to escape a wraith through instead of only dead ends. The same seed
// always builds the same maze, which is what makes the screenshot scenes
// and the play-test reproducible.

export const DIRS = [
  { name: 'north', dx: 0, dy: -1, wall: 'n', opposite: 's' },
  { name: 'east', dx: 1, dy: 0, wall: 'e', opposite: 'w' },
  { name: 'south', dx: 0, dy: 1, wall: 's', opposite: 'n' },
  { name: 'west', dx: -1, dy: 0, wall: 'w', opposite: 'e' },
];

/** Small seeded PRNG (mulberry32): same seed, same maze, every run. */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function cellIndex(cols, x, y) { return y * cols + x; }
export function inBounds(cols, rows, x, y) { return x >= 0 && y >= 0 && x < cols && y < rows; }

/**
 * Build a maze of cols x rows cells. Each cell is {x, y, walls:{n,e,s,w},
 * deco} where deco is a stable 0..1 decoration roll (floor cracks, moss,
 * pebbles) so the render never flickers between frames.
 */
export function generateMaze(cols, rows, seed, braidChance = 0.12) {
  const rng = makeRng(seed);
  const cells = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      cells.push({ x, y, walls: { n: true, e: true, s: true, w: true }, deco: rng() });
    }
  }
  const at = (x, y) => cells[cellIndex(cols, x, y)];

  // Recursive backtracker, iterative so big mazes cannot blow the stack.
  const visited = new Set([cellIndex(cols, 0, 0)]);
  const stack = [{ x: 0, y: 0 }];
  while (stack.length > 0) {
    const cur = stack[stack.length - 1];
    const options = DIRS.filter((d) => {
      const nx = cur.x + d.dx, ny = cur.y + d.dy;
      return inBounds(cols, rows, nx, ny) && !visited.has(cellIndex(cols, nx, ny));
    });
    if (options.length === 0) { stack.pop(); continue; }
    const dir = options[Math.floor(rng() * options.length)];
    const nx = cur.x + dir.dx, ny = cur.y + dir.dy;
    at(cur.x, cur.y).walls[dir.wall] = false;
    at(nx, ny).walls[dir.opposite] = false;
    visited.add(cellIndex(cols, nx, ny));
    stack.push({ x: nx, y: ny });
  }

  // Braid: remove some dead-end walls to create loops and shortcuts.
  for (const cell of cells) {
    const open = DIRS.filter((d) => !cell.walls[d.wall]);
    if (open.length !== 1 || rng() > braidChance) continue;
    const closed = DIRS.filter((d) => {
      const nx = cell.x + d.dx, ny = cell.y + d.dy;
      return cell.walls[d.wall] && inBounds(cols, rows, nx, ny);
    });
    if (closed.length === 0) continue;
    const dir = closed[Math.floor(rng() * closed.length)];
    cell.walls[dir.wall] = false;
    at(cell.x + dir.dx, cell.y + dir.dy).walls[dir.opposite] = false;
  }

  return { cols, rows, cells, seed };
}

/** Neighbours of a cell that can actually be walked to (no wall between). */
export function openNeighbours(maze, x, y) {
  const cell = maze.cells[cellIndex(maze.cols, x, y)];
  const out = [];
  for (const dir of DIRS) {
    if (cell.walls[dir.wall]) continue;
    const nx = x + dir.dx, ny = y + dir.dy;
    if (inBounds(maze.cols, maze.rows, nx, ny)) out.push({ x: nx, y: ny, dir });
  }
  return out;
}

/** Breadth-first distances from (sx, sy) to every reachable cell. */
export function distancesFrom(maze, sx, sy) {
  const dist = new Array(maze.cols * maze.rows).fill(Infinity);
  dist[cellIndex(maze.cols, sx, sy)] = 0;
  const queue = [{ x: sx, y: sy }];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const d = dist[cellIndex(maze.cols, cur.x, cur.y)];
    for (const next of openNeighbours(maze, cur.x, cur.y)) {
      const i = cellIndex(maze.cols, next.x, next.y);
      if (dist[i] === Infinity) { dist[i] = d + 1; queue.push(next); }
    }
  }
  return dist;
}

/** Shortest path (list of cells, start excluded, goal included) or null. */
export function findPath(maze, sx, sy, gx, gy) {
  if (sx === gx && sy === gy) return [];
  const prev = new Map();
  const seen = new Set([cellIndex(maze.cols, sx, sy)]);
  const queue = [{ x: sx, y: sy }];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    for (const next of openNeighbours(maze, cur.x, cur.y)) {
      const i = cellIndex(maze.cols, next.x, next.y);
      if (seen.has(i)) continue;
      seen.add(i);
      prev.set(i, cur);
      if (next.x === gx && next.y === gy) {
        const path = [{ x: gx, y: gy }];
        let p = cur;
        while (!(p.x === sx && p.y === sy)) {
          path.unshift({ x: p.x, y: p.y });
          p = prev.get(cellIndex(maze.cols, p.x, p.y));
        }
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

/** The reachable cell farthest (by walking) from a start cell. */
export function farthestCell(maze, sx, sy, exclude = new Set()) {
  const dist = distancesFrom(maze, sx, sy);
  let best = { x: sx, y: sy }, bestDist = -1;
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const i = cellIndex(maze.cols, x, y);
      if (exclude.has(i)) continue;
      if (dist[i] > bestDist && dist[i] !== Infinity) { bestDist = dist[i]; best = { x, y }; }
    }
  }
  return { ...best, dist: bestDist };
}

/** Dead ends (exactly one way out), best hiding places for gems. */
export function deadEnds(maze) {
  return maze.cells.filter((c) => DIRS.filter((d) => !c.walls[d.wall]).length === 1);
}
