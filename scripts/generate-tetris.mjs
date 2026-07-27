#!/usr/bin/env node
// Builds an animated Tetris SVG out of a GitHub contribution calendar.
// The filled cells of the graph get tiled with tetrominoes, and each piece
// drops into place in its classic block color before settling into the
// contribution color underneath it.
//
//   node scripts/generate-tetris.mjs --login ddoron9 --out profile/tetris.svg
//   node scripts/generate-tetris.mjs --mock --out profile/tetris.svg

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const CELL = 12;
const GAP = 2;
const PITCH = CELL + GAP;
const ROWS = 7;
const PAD = 16;
const PANEL_W = 118;

const BG = '#0d1117';
const WELL = '#30363d';
const EMPTY = '#161b22';
const LEVEL_COLORS = ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'];
const TEXT_DIM = '#7d8590';
const TEXT = '#e6edf3';

// Classic tetromino palette, plus a neutral one for leftover fragments.
const PIECE_COLORS = {
  I: '#2ee6e6',
  O: '#e8d44d',
  T: '#b45cf0',
  S: '#4ade80',
  Z: '#f0554d',
  J: '#5b7cfa',
  L: '#f0a13c',
  '-': '#8b949e',
};

// Animation timing, in seconds.
const FALL = 0.55;
const STEP = 0.075;
const HOLD = 2.4;
const SWEEP = 1.0;
const CLEAR = 0.35;
const REST = 0.6;

function parseArgs(argv) {
  const args = { login: 'ddoron9', out: 'profile/tetris.svg', mock: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mock') args.mock = true;
    else if (argv[i] === '--login') args.login = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
  }
  return args;
}

function mulberry32(seed) {
  return function () {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function fetchCalendar(login, token) {
  const query = `query($login:String!){
    user(login:$login){
      contributionsCollection{
        contributionCalendar{
          totalContributions
          weeks{ contributionDays{ date weekday contributionCount } }
        }
      }
    }
  }`;
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'generate-tetris',
    },
    body: JSON.stringify({ query, variables: { login } }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.errors) throw new Error(`GitHub API: ${JSON.stringify(body.errors)}`);
  const cal = body.data?.user?.contributionsCollection?.contributionCalendar;
  if (!cal) throw new Error(`No contribution calendar for "${login}"`);
  return cal;
}

function mockCalendar() {
  const rand = mulberry32(20260727);
  const weeks = [];
  let total = 0;
  const start = new Date(Date.UTC(2025, 6, 27));
  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getTime() + (w * 7 + d) * 86400000);
      const weekend = d === 0 || d === 6;
      const busy = rand() < (weekend ? 0.32 : 0.78);
      const count = busy ? 1 + Math.floor(rand() ** 2 * 18) : 0;
      total += count;
      days.push({ date: date.toISOString().slice(0, 10), weekday: d, contributionCount: count });
    }
    weeks.push({ contributionDays: days });
  }
  return { totalContributions: total, weeks };
}

// Flattens the calendar into a [week][weekday] grid of contribution levels.
function toGrid(cal) {
  const weeks = cal.weeks;
  const width = weeks.length;
  const counts = Array.from({ length: width }, () => new Array(ROWS).fill(-1));
  let max = 0;
  for (const day of weeks.flatMap((w) => w.contributionDays)) {
    if (day.contributionCount > max) max = day.contributionCount;
  }
  weeks.forEach((week, x) => {
    for (const day of week.contributionDays) counts[x][day.weekday] = day.contributionCount;
  });

  const level = Array.from({ length: width }, () => new Array(ROWS).fill(-1));
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < ROWS; y++) {
      const c = counts[x][y];
      if (c < 0) continue; // day outside the calendar range
      level[x][y] = c === 0 ? 0 : Math.max(1, Math.min(4, Math.ceil((c / max) * 4)));
    }
  }
  return { width, level, counts };
}

function streaks(cal) {
  const days = cal.weeks.flatMap((w) => w.contributionDays);
  let current = 0;
  let longest = 0;
  let run = 0;
  let active = 0;
  for (const day of days) {
    if (day.contributionCount > 0) {
      run++;
      active++;
      if (run > longest) longest = run;
    } else {
      run = 0;
    }
  }
  // The final day may not have landed yet, so a trailing zero doesn't break the streak.
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].contributionCount > 0) current++;
    else if (i !== days.length - 1) break;
  }
  return { current, longest, active };
}

// --- tetromino shapes -------------------------------------------------------

const BASE_SHAPES = {
  I: [[0, 0], [0, 1], [0, 2], [0, 3]],
  O: [[0, 0], [1, 0], [0, 1], [1, 1]],
  T: [[0, 0], [1, 0], [2, 0], [1, 1]],
  S: [[1, 0], [2, 0], [0, 1], [1, 1]],
  Z: [[0, 0], [1, 0], [1, 1], [2, 1]],
  J: [[0, 0], [0, 1], [1, 1], [2, 1]],
  L: [[2, 0], [0, 1], [1, 1], [2, 1]],
};

const TROMINOES = [
  [[0, 0], [0, 1], [0, 2]],
  [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [1, 1]],
  [[0, 0], [1, 0], [0, 1]],
  [[1, 0], [0, 1], [1, 1]],
];
const DOMINOES = [[[0, 0], [1, 0]], [[0, 0], [0, 1]]];

// Anchors a shape on the cell a top-left scan would reach first, so every
// other cell of the shape sits below it or to its right on the same row.
function anchor(cells) {
  const minX = Math.min(...cells.map((c) => c[0]));
  const minY = Math.min(...cells.map((c) => c[1]));
  const moved = cells
    .map(([x, y]) => [x - minX, y - minY])
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const [ax, ay] = moved[0];
  return moved.map(([x, y]) => [x - ax, y - ay]);
}

function rotate(cells) {
  return anchor(cells.map(([x, y]) => [-y, x]));
}

function orientations(cells) {
  const seen = new Map();
  let cur = anchor(cells);
  for (let i = 0; i < 4; i++) {
    seen.set(JSON.stringify(cur), cur);
    cur = rotate(cur);
  }
  return [...seen.values()];
}

const TETROMINOES = Object.entries(BASE_SHAPES).flatMap(([type, cells]) =>
  orientations(cells).map((offsets) => ({ type, offsets })),
);
const FRAGMENTS = [...TROMINOES, ...DOMINOES]
  .flatMap((cells) => orientations(cells))
  .concat([[[0, 0]]])
  .map((offsets) => ({ type: '-', offsets }));

// Greedily tiles the filled cells with tetrominoes, falling back to smaller
// fragments where no tetromino fits (the graph has holes, so some always remain).
function tile(width, level) {
  const rand = mulberry32(width * 7919 + level.flat().filter((v) => v > 0).length);
  const taken = Array.from({ length: width }, () => new Array(ROWS).fill(false));
  const filled = (x, y) => x >= 0 && x < width && y >= 0 && y < ROWS && level[x][y] > 0;
  const free = (x, y) => filled(x, y) && !taken[x][y];
  const pieces = [];

  const shuffled = (list) =>
    list
      .map((item) => ({ item, k: rand() }))
      .sort((a, b) => a.k - b.k)
      .map(({ item }) => item);

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < width; x++) {
      if (!free(x, y)) continue;
      let placed = null;
      for (const shape of [...shuffled(TETROMINOES), ...FRAGMENTS]) {
        const cells = shape.offsets.map(([dx, dy]) => [x + dx, y + dy]);
        if (cells.every(([cx, cy]) => free(cx, cy))) {
          placed = { type: shape.type, cells };
          break;
        }
      }
      // The single cell is always in FRAGMENTS, so placed is never null here.
      for (const [cx, cy] of placed.cells) taken[cx][cy] = true;
      pieces.push({
        type: placed.type,
        cells: placed.cells,
        minX: Math.min(...placed.cells.map((c) => c[0])),
        maxY: Math.max(...placed.cells.map((c) => c[1])),
      });
    }
  }

  // Left to right so the year replays in order, bottom rows first within a column.
  pieces.sort((a, b) => a.minX - b.minX || b.maxY - a.maxY);
  return pieces;
}

// --- rendering --------------------------------------------------------------

const esc = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const num = (n) => Number(n.toFixed(3));
const pct = (t, total) => num((t / total) * 100);

function render(cal, grid, stats) {
  const { width, level } = grid;
  const pieces = tile(width, level);

  const gridW = width * PITCH - GAP;
  const gridH = ROWS * PITCH - GAP;
  const boardX = PAD + 6;
  const boardY = PAD + 12;
  const panelX = boardX + gridW + 22;
  const svgW = panelX + PANEL_W + PAD;
  const svgH = boardY + gridH + PAD + 8;

  const buildEnd = pieces.length * STEP + FALL;
  const clearStart = buildEnd + HOLD;
  const total = clearStart + SWEEP + CLEAR + REST;

  const cx = (x) => boardX + x * PITCH;
  const cy = (y) => boardY + y * PITCH;

  const cells = [];
  const overlays = [];
  const keyframes = [];
  const rules = [];

  pieces.forEach((piece, i) => {
    const land = i * STEP + FALL;
    const start = land - FALL;
    const drop = -(boardY + (piece.maxY + 1) * PITCH + 12);
    const wipe = clearStart + (piece.minX / Math.max(1, width - 1)) * SWEEP;

    keyframes.push(
      `@keyframes p${i}{` +
        `0%,${pct(start, total)}%{transform:translateY(${num(drop)}px)}` +
        `${pct(land, total)}%,${pct(wipe, total)}%{transform:translateY(0);opacity:1}` +
        `${pct(wipe + CLEAR, total)}%,100%{transform:translateY(0);opacity:0}}`,
    );
    keyframes.push(
      `@keyframes f${i}{` +
        `0%,${pct(land, total)}%{opacity:1}` +
        `${pct(land + 0.18, total)}%,100%{opacity:0}}`,
    );
    rules.push(`.p${i}{animation:p${i} ${num(total)}s infinite cubic-bezier(.4,0,.9,.4)}`);
    rules.push(`.f${i}{animation:f${i} ${num(total)}s infinite steps(1,end)}`);

    const rects = piece.cells
      .map(([x, y]) => `<rect x="${cx(x)}" y="${cy(y)}" width="${CELL}" height="${CELL}" rx="2"/>`)
      .join('');
    const filledRects = piece.cells
      .map(
        ([x, y]) =>
          `<rect x="${cx(x)}" y="${cy(y)}" width="${CELL}" height="${CELL}" rx="2" fill="${
            LEVEL_COLORS[level[x][y]]
          }"/>`,
      )
      .join('');

    cells.push(
      `<g class="p${i}">${filledRects}<g class="f${i}" fill="${PIECE_COLORS[piece.type]}">${rects}</g></g>`,
    );
  });

  // The empty well underneath, so the board reads as a board before anything lands.
  const wellCells = [];
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < ROWS; y++) {
      if (level[x][y] < 0) continue;
      wellCells.push(
        `<rect x="${cx(x)}" y="${cy(y)}" width="${CELL}" height="${CELL}" rx="2" fill="${EMPTY}"/>`,
      );
    }
  }

  const label = (y, text) =>
    `<text x="${panelX}" y="${y}" class="lbl">${esc(text)}</text>`;
  const value = (y, text) =>
    `<text x="${panelX + PANEL_W}" y="${y}" class="val" text-anchor="end">${esc(text)}</text>`;

  const fmt = (n) => n.toLocaleString('en-US');
  const panel = [
    label(boardY + 12, 'SCORE'),
    value(boardY + 12, fmt(cal.totalContributions)),
    label(boardY + 44, 'LINES'),
    value(boardY + 44, fmt(stats.active)),
    label(boardY + 76, 'LEVEL'),
    value(boardY + 76, String(stats.current).padStart(2, '0')),
  ].join('');

  const wellFrame =
    `<path d="M${boardX - 5} ${boardY - 5} L${boardX - 5} ${boardY + gridH + 5} L${
      boardX + gridW + 5
    } ${boardY + gridH + 5} L${boardX + gridW + 5} ${boardY - 5}" fill="none" stroke="${WELL}" stroke-width="2"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="GitHub contribution graph rendered as a game of Tetris">
<style><![CDATA[
.lbl{font:600 10px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${TEXT_DIM};letter-spacing:.12em}
.val{font:700 17px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${TEXT}}
${rules.join('\n')}
${keyframes.join('\n')}
@media (prefers-reduced-motion:reduce){
  g[class^="p"]{animation:none!important;transform:none!important;opacity:1!important}
  g[class^="f"]{animation:none!important;opacity:0!important}
}
]]></style>
<title>GitHub contribution graph rendered as a game of Tetris</title>
<clipPath id="card"><rect width="${svgW}" height="${svgH}" rx="6"/></clipPath>
<rect width="${svgW}" height="${svgH}" rx="6" fill="${BG}"/>
<g clip-path="url(#card)">
<g>${wellCells.join('')}</g>
${wellFrame}
<g>${cells.join('')}</g>
</g>
${panel}
</svg>
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;

  let cal;
  if (args.mock) {
    cal = mockCalendar();
  } else {
    if (!token) throw new Error('Set GH_TOKEN (or GITHUB_TOKEN) to fetch contributions.');
    cal = await fetchCalendar(args.login, token);
  }

  const grid = toGrid(cal);
  const svg = render(cal, grid, streaks(cal));
  await mkdir(dirname(args.out), { recursive: true });
  await writeFile(args.out, svg);
  console.log(`${args.out} — ${grid.width} weeks, ${cal.totalContributions} contributions`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
