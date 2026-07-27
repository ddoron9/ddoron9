#!/usr/bin/env node
// Renders the live status banner from whatever the local agent last reported.
// The agent sends a state label and nothing else, so everything shown here is
// derived from that label plus how stale it is.
//
//   node scripts/generate-status.mjs --in profile/status.json --out profile/status.svg
//   node scripts/generate-status.mjs --state office_focus --out /tmp/preview.svg

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const PX = 5;
const PAD = 18;
const WIDTH = 628;

const BG = '#0d1117';
const PANEL = '#161b22';
const RULE = '#21262d';
const TEXT = '#e6edf3';
const DIM = '#7d8590';
const ACCENT = '#39d353';

// A sitting squirrel in an oversized tee, jeans and slides.
//   F fur  D tail shade  C cheek  E eye  N nose  T tee  J jeans  P slide
const SQUIRREL = [
  '..F.....F.............',
  '..FF...FF......DDDD...',
  '..FFFFFFFF...DDFFFFDD.',
  '.FFFFFFFFFF.DDFFFFFFDD',
  '.FFCCFFCCFF.DFFFFFFFFD',
  '.FFCECFCECF.DFFDD..FFD',
  '.FFCCFFCCFF.DFFD...FFD',
  '.FFFFNNFFFF.DFF....FFD',
  '..FFFFFFFF..DFFD...FFD',
  '...FFFFFF...DFFFD.DFFD',
  '..TTTTTTTT...DFFFDFFD.',
  '.TTTTTTTTTT...DFFFFD..',
  '.TTTTTTTTTT...DFFFD...',
  '.TTTTTTTTTT..DFFFD....',
  '.TTTTTTTTTT.DFFFD.....',
  '..JJJJJJJJ..DFFD......',
  '..JJJJ.JJJJ..D........',
  '..JJJ...JJJ...........',
  '.PPPP...PPP...........',
  '.PPPP...PPP...........',
];

const COLORS = {
  F: '#a9673a',
  D: '#8a5230',
  C: '#e8d0b0',
  E: '#1b1f24',
  N: '#5a3a28',
  T: '#f2f4f7',
  J: '#4a6fa5',
  P: '#2f3640',
};

const SCENES = {
  office_focus: { label: 'Locked in', note: 'at the office, deep in it', prop: 'laptop', mood: 'focused' },
  office_light: { label: 'At the office', note: 'around, not buried', prop: 'mug', mood: 'open' },
  meeting: { label: 'In a meeting', note: 'camera on, brain elsewhere', prop: 'headset', mood: 'open' },
  home_focus: { label: 'Shipping from home', note: 'personal projects, late', prop: 'laptop', mood: 'focused' },
  home_light: { label: 'Home', note: 'winding down', prop: 'phone', mood: 'open' },
  away: { label: 'Away', note: 'not at the keyboard', prop: null, mood: 'open' },
  sleeping: { label: 'Asleep', note: 'probably', prop: 'zzz', mood: 'closed' },
  unknown: { label: 'No signal', note: 'the agent has not checked in', prop: null, mood: 'closed' },
};

function parseArgs(argv) {
  const args = { in: 'profile/status.json', out: 'profile/status.svg', state: null, scenes: 'profile/scenes' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--in') args.in = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--state') args.state = argv[++i];
    else if (argv[i] === '--scenes') args.scenes = argv[++i];
  }
  return args;
}

const MIME = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' };

// Artwork has to be inlined: an SVG served through GitHub's camo proxy cannot
// pull in a second file, so a referenced image would render as a blank box.
async function loadArt(dir, state) {
  for (const ext of ['png', 'webp', 'gif', 'jpg', 'jpeg']) {
    try {
      const bytes = await readFile(join(dir, `${state}.${ext}`));
      return `data:${MIME[ext]};base64,${bytes.toString('base64')}`;
    } catch {
      // try the next extension
    }
  }
  return null;
}

const esc = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

function ago(iso) {
  if (!iso) return null;
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function render({ state, z, at, stale, art }) {
  const scene = SCENES[state] ?? SCENES.unknown;
  const ART_BOX = 148;
  const artW = art ? ART_BOX : SQUIRREL[0].length * PX;
  const artH = art ? ART_BOX : SQUIRREL.length * PX;
  const artX = PAD + 10;
  const artY = PAD + 6;
  const svgH = artY + artH + PAD;
  const panelX = artX + artW + 30;

  const body = SQUIRREL.flatMap((row, y) =>
    [...row].map((ch, x) =>
      ch === '.'
        ? ''
        : `<rect x="${artX + x * PX}" y="${artY + y * PX}" width="${PX}" height="${PX}" fill="${COLORS[ch]}"/>`,
    ),
  ).join('');

  // Eyes sit at row 5, columns 3 and 7. Closing them is a lid drawn over.
  const lid = (col) =>
    `<rect x="${artX + col * PX}" y="${artY + 5 * PX}" width="${PX}" height="${PX}" fill="${COLORS.C}"/>` +
    `<rect x="${artX + (col - 1) * PX}" y="${artY + 5 * PX + 2}" width="${PX * 3}" height="2" fill="${COLORS.N}"/>`;
  const eyes =
    scene.mood === 'closed'
      ? `<g>${lid(3)}${lid(7)}</g>`
      : scene.mood === 'focused'
        ? `<g class="glow"><rect x="${artX + 3 * PX}" y="${artY + 5 * PX}" width="${PX}" height="${PX}" fill="${ACCENT}"/>` +
          `<rect x="${artX + 7 * PX}" y="${artY + 5 * PX}" width="${PX}" height="${PX}" fill="${ACCENT}"/></g>`
        : '';

  const props = {
    laptop:
      `<g class="tap"><rect x="${artX + 0.5 * PX}" y="${artY + 15 * PX}" width="${PX * 10}" height="${PX * 3}" rx="2" fill="#2f3640"/>` +
      `<rect x="${artX + 1.5 * PX}" y="${artY + 15.6 * PX}" width="${PX * 8}" height="${PX * 1.6}" fill="#4b5563"/></g>`,
    mug: `<g class="steam"><rect x="${artX + 12 * PX}" y="${artY + 13 * PX}" width="${PX * 3}" height="${PX * 3}" rx="2" fill="#e5e7eb"/>` +
      `<rect x="${artX + 13 * PX}" y="${artY + 11.5 * PX}" width="2" height="${PX * 1.2}" fill="${DIM}"/></g>`,
    headset:
      `<path d="M${artX + 1.5 * PX} ${artY + 4 * PX} Q${artX + 6 * PX} ${artY - 0.5 * PX} ${artX + 10.5 * PX} ${artY + 4 * PX}" fill="none" stroke="#2f3640" stroke-width="${PX * 0.7}"/>` +
      `<rect x="${artX + 0.6 * PX}" y="${artY + 4 * PX}" width="${PX * 1.4}" height="${PX * 2}" rx="2" fill="#2f3640"/>` +
      `<rect x="${artX + 10 * PX}" y="${artY + 4 * PX}" width="${PX * 1.4}" height="${PX * 2}" rx="2" fill="#2f3640"/>`,
    phone: `<rect x="${artX + 4 * PX}" y="${artY + 12.5 * PX}" width="${PX * 2}" height="${PX * 3}" rx="2" fill="#2f3640"/>`,
    zzz: `<text x="${artX + 13 * PX}" y="${artY + 3 * PX}" class="zzz">z z z</text>`,
  };
  const prop = scene.prop ? props[scene.prop] ?? '' : '';

  // Keeps the text block centred against whichever art size is in use.
  const textY = artY + Math.max(0, (artH - 96) / 2);
  const seen = ago(at);
  const zLine =
    typeof z === 'number'
      ? `<text x="${panelX}" y="${textY + 88}" class="meta">${z >= 0 ? '+' : ''}${z.toFixed(1)}σ vs a usual ${new Date(at ?? Date.now()).getHours()}:00</text>`
      : `<text x="${panelX}" y="${textY + 88}" class="meta">baseline still filling in</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${svgH}" viewBox="0 0 ${WIDTH} ${svgH}" role="img" aria-label="Current status: ${esc(scene.label)}">
<style><![CDATA[
.label{font:700 22px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${TEXT}}
.note{font:13px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM}}
.meta{font:600 10px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM};letter-spacing:.1em}
.zzz{font:700 13px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM}}
.art{animation:bob 3s ease-in-out infinite alternate}
.blink{opacity:0;animation:blink 5s infinite steps(1,end)}
.glow{animation:glow 1.6s ease-in-out infinite alternate}
.tap{animation:tap .5s ease-in-out infinite alternate}
.steam{animation:bob 2s ease-in-out infinite alternate}
.dot{animation:pulse 2s ease-in-out infinite}
@keyframes bob{from{transform:translateY(0)}to{transform:translateY(-3px)}}
@keyframes blink{0%,95%{opacity:0}96%,98%{opacity:1}100%{opacity:0}}
@keyframes glow{from{opacity:.55}to{opacity:1}}
@keyframes tap{from{transform:translateY(0)}to{transform:translateY(1px)}}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){
  .art,.blink,.glow,.tap,.steam,.dot{animation:none!important;transform:none!important}
  .blink{opacity:0!important}
}
]]></style>
<title>Current status: ${esc(scene.label)}</title>
<rect width="${WIDTH}" height="${svgH}" rx="6" fill="${BG}"/>
<rect x="${panelX - 16}" y="${PAD - 2}" width="1" height="${svgH - PAD * 2 + 4}" fill="${RULE}"/>
${
    art
      ? `<clipPath id="art"><rect x="${artX}" y="${artY}" width="${artW}" height="${artH}" rx="10"/></clipPath>` +
        `<g class="art"><image href="${art}" x="${artX}" y="${artY}" width="${artW}" height="${artH}" preserveAspectRatio="xMidYMid slice" clip-path="url(#art)"/></g>`
      : `<g class="art">${body}${eyes}${prop}<g class="blink">${lid(3)}${lid(7)}</g></g>`
  }
<circle cx="${panelX + 4}" cy="${textY + 14}" r="4" class="${stale ? '' : 'dot'}" fill="${stale ? DIM : ACCENT}"/>
<text x="${panelX + 16}" y="${textY + 18}" class="meta">${stale ? 'STALE' : 'LIVE'}${seen ? ` · ${esc(seen)}` : ''}</text>
<text x="${panelX}" y="${textY + 54}" class="label">${esc(scene.label)}</text>
<text x="${panelX}" y="${textY + 74}" class="note">${esc(scene.note)}</text>
${zLine}
</svg>
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  let status = { state: 'unknown', z: null, at: null };
  if (args.state) {
    status = { state: args.state, z: 1.4, at: new Date().toISOString() };
  } else {
    try {
      status = { ...status, ...JSON.parse(await readFile(args.in, 'utf8')) };
    } catch {
      // No report yet — the unknown scene covers it.
    }
  }

  // Anything older than three hours is no longer a live status.
  const age = status.at ? Date.now() - new Date(status.at).getTime() : Infinity;
  const stale = !(age < 3 * 3600_000);

  const state = stale ? 'unknown' : status.state;
  const art = await loadArt(args.scenes, state);

  await mkdir(dirname(args.out), { recursive: true });
  await writeFile(args.out, render({ ...status, state, stale, art }));
  console.log(`${args.out} — ${state}${art ? ' (generated art)' : ' (pixel fallback)'}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
