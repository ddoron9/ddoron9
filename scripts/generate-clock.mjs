#!/usr/bin/env node
// Builds a 24-hour histogram of when pushes actually land, and passes
// judgement on the result. Reads the public events feed rather than the
// contribution calendar, so this is about *when* you commit, not how much.
//
//   node scripts/generate-clock.mjs --login ddoron9 --out profile/clock.svg
//   node scripts/generate-clock.mjs --mock --out profile/clock.svg

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { mulberry32 } from './lib/contributions.mjs';

const PAD = 18;
const BAR_W = 14;
const BAR_GAP = 6;
const BAR_H = 48;
const STATS_W = 86; // sized so the card matches the duo banner's width

const BG = '#0d1117';
const TRACK = '#161b22';
const DAY = '#26a641';
const DAY_PEAK = '#39d353';
const NIGHT = '#6e5bd8';
const NIGHT_PEAK = '#8b7bf0';
const TEXT = '#e6edf3';
const DIM = '#7d8590';

// Animation timing, in seconds.
const GROW = 0.5;
const STAGGER = 0.035;
const HOLD = 3.2;
const FADE = 0.6;

const NIGHT_HOURS = new Set([0, 1, 2, 3, 4, 5]);

function parseArgs(argv) {
  const args = { login: 'ddoron9', out: 'profile/clock.svg', tz: 'Asia/Seoul', mock: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mock') args.mock = true;
    else if (argv[i] === '--login') args.login = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--tz') args.tz = argv[++i];
  }
  return args;
}

// The events feed reaches back ~90 days / 300 events, whichever comes first.
async function fetchPushes(login, token) {
  const events = [];
  for (let page = 1; page <= 3; page++) {
    const res = await fetch(
      `https://api.github.com/users/${encodeURIComponent(login)}/events/public?per_page=100&page=${page}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'profile-banner-generator',
        },
      },
    );
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
    const batch = await res.json();
    events.push(...batch);
    if (batch.length < 100) break;
  }
  return events
    .filter((e) => e.type === 'PushEvent')
    .map((e) => ({ at: e.created_at, commits: e.payload?.size ?? 1 }));
}

function mockPushes() {
  const rand = mulberry32(4242);
  // Weighted toward late night, with a working-hours bump.
  const weights = [9, 11, 12, 7, 3, 1, 0, 1, 2, 4, 6, 5, 4, 5, 6, 6, 5, 4, 3, 4, 6, 8, 9, 10];
  const pushes = [];
  for (let h = 0; h < 24; h++) {
    for (let i = 0; i < weights[h]; i++) {
      const day = 1 + Math.floor(rand() * 27);
      // Stamped at +09:00 so the preview reads as night-skewed in KST.
      const at = `2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:30:00+09:00`;
      pushes.push({ at, commits: 1 + Math.floor(rand() * 3) });
    }
  }
  return pushes;
}

function histogram(pushes, tz) {
  const fmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: tz });
  const hours = new Array(24).fill(0);
  let commits = 0;
  for (const push of pushes) {
    const hour = Number(fmt.format(new Date(push.at))) % 24;
    hours[hour] += push.commits;
    commits += push.commits;
  }
  const peak = hours.reduce((best, v, i) => (v > hours[best] ? i : best), 0);
  const night = hours.reduce((sum, v, i) => (NIGHT_HOURS.has(i) ? sum + v : sum), 0);
  return { hours, commits, peak, nightShare: commits ? night / commits : 0 };
}

function verdict({ commits, peak, nightShare }) {
  if (!commits) return 'No pushes on record. Suspicious.';
  if (nightShare >= 0.3) return 'Nocturnal. The owl approves.';
  if (peak <= 4) return 'Certified night owl.';
  if (peak <= 7) return 'Painfully early riser.';
  if (peak <= 11) return 'Suspiciously well adjusted.';
  if (peak <= 17) return 'Daylight developer.';
  if (peak <= 21) return 'Evening shift.';
  return 'One more commit before bed.';
}

const esc = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const num = (n) => Number(n.toFixed(3));
const hh = (h) => `${String(h).padStart(2, '0')}:00`;

function render(data, tz) {
  const { hours, commits, peak, nightShare } = data;
  const max = Math.max(1, ...hours);

  const barsX = PAD + 6;
  const barsW = 24 * (BAR_W + BAR_GAP) - BAR_GAP;
  const titleY = PAD + 14;
  const baseY = titleY + 12 + BAR_H;
  const svgW = barsX + barsW + 26 + STATS_W + PAD;
  const svgH = baseY + 40;

  const total = 24 * STAGGER + GROW + HOLD + FADE;
  const pct = (t) => num((t / total) * 100);

  const keyframes = [];
  const rules = [];

  const bars = hours
    .map((v, h) => {
      const x = barsX + h * (BAR_W + BAR_GAP);
      const height = Math.max(2, Math.round((v / max) * BAR_H));
      const isPeak = h === peak && commits > 0;
      const fill = NIGHT_HOURS.has(h) ? (isPeak ? NIGHT_PEAK : NIGHT) : isPeak ? DAY_PEAK : DAY;
      const at = h * STAGGER;

      keyframes.push(
        `@keyframes b${h}{0%,${pct(at)}%{transform:scaleY(0)}` +
          `${pct(at + GROW)}%,100%{transform:scaleY(1)}}`,
      );
      rules.push(`.b${h}{transform:scaleY(0);animation:b${h} ${num(total)}s infinite cubic-bezier(.2,.8,.3,1)}`);

      return (
        `<rect x="${x}" y="${baseY - BAR_H}" width="${BAR_W}" height="${BAR_H}" rx="3" fill="${TRACK}"/>` +
        `<rect class="bar b${h}" x="${x}" y="${baseY - height}" width="${BAR_W}" height="${height}" rx="3" fill="${fill}"/>`
      );
    })
    .join('');

  const ticks = [0, 6, 12, 18]
    .map((h) => {
      const x = barsX + h * (BAR_W + BAR_GAP) + BAR_W / 2;
      return `<text x="${x}" y="${baseY + 16}" class="tick" text-anchor="middle">${hh(h)}</text>`;
    })
    .join('');

  const statsX = barsX + barsW + 26;
  const stats =
    `<text x="${statsX}" y="${titleY + 14}" class="lbl">PEAK</text>` +
    `<text x="${statsX + STATS_W}" y="${titleY + 14}" class="val" text-anchor="end">${hh(peak)}</text>` +
    `<text x="${statsX}" y="${titleY + 44}" class="lbl">AFTER MIDNIGHT</text>` +
    `<text x="${statsX + STATS_W}" y="${titleY + 62}" class="val" text-anchor="end">${Math.round(
      nightShare * 100,
    )}%</text>`;

  keyframes.push(
    `@keyframes say{0%,${pct(24 * STAGGER + GROW)}%{opacity:0}` +
      `${pct(24 * STAGGER + GROW + FADE)}%,100%{opacity:1}}`,
  );
  rules.push(`.say{opacity:0;animation:say ${num(total)}s infinite ease-out}`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="Commits by hour of day, peaking at ${hh(
    peak,
  )}">
<style><![CDATA[
.ttl{font:600 10px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM};letter-spacing:.14em}
.tick{font:10px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM}}
.lbl{font:600 9px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM};letter-spacing:.12em}
.val{font:700 17px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${TEXT}}
.say{font:600 13px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${TEXT}}
.bar{transform-box:fill-box;transform-origin:bottom}
${rules.join('\n')}
${keyframes.join('\n')}
@media (prefers-reduced-motion:reduce){
  .bar{animation:none!important;transform:none!important}
  .say{animation:none!important;opacity:1!important}
}
]]></style>
<title>When the commits actually happen</title>
<rect width="${svgW}" height="${svgH}" rx="6" fill="${BG}"/>
<text x="${barsX}" y="${titleY}" class="ttl">COMMIT CLOCK · ${esc(tz.toUpperCase())} · ${commits} PUSHED</text>
${bars}
${ticks}
${stats}
<text x="${barsX}" y="${svgH - 12}" class="say">${esc(verdict(data))}</text>
</svg>
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;

  let pushes;
  if (args.mock) {
    pushes = mockPushes();
  } else {
    if (!token) throw new Error('Set GH_TOKEN (or GITHUB_TOKEN) to fetch events.');
    pushes = await fetchPushes(args.login, token);
  }

  const data = histogram(pushes, args.tz);
  await mkdir(dirname(args.out), { recursive: true });
  await writeFile(args.out, render(data, args.tz));
  console.log(`${args.out} — ${data.commits} commits, peak ${hh(data.peak)}, ${Math.round(data.nightShare * 100)}% after midnight`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
