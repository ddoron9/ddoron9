#!/usr/bin/env node
// Builds an animated SVG of a pixel owl that gets progressively less friendly
// the longer you go without committing. The lines it types are picked from the
// contribution calendar, so the banner nags with real numbers.
//
//   node scripts/generate-duo.mjs --login ddoron9 --out profile/duo.svg
//   node scripts/generate-duo.mjs --mock --quiet 5 --out profile/duo.svg

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fetchCalendar, mockCalendar, stats } from './lib/contributions.mjs';

const PX = 5; // owl pixel size
const PAD = 18;
const BUBBLE_W = 470;
const BUBBLE_H = 62;
const CHAR_W = 9; // ui-monospace at 15px
const FONT = '15px ui-monospace,SFMono-Regular,Consolas,monospace';

const BG = '#0d1117';
const BUBBLE = '#161b22';
const BORDER = '#30363d';
const TEXT = '#e6edf3';
const DIM = '#7d8590';
const GREEN = '#58cc02';

// Animation timing, in seconds.
const TYPE = 0.05;
const HOLD = 2.0;
const GAP = 0.35;

// An original owl, drawn on an 18x18 grid.
//   G body  D shade  W eye white  B pupil  O beak  T foot
const OWL = [
  '....GGGGGGGGGG....',
  '..GGGGGGGGGGGGGG..',
  '.GGGGGGGGGGGGGGGG.',
  'GGGGGGGGGGGGGGGGGG',
  'GGGWWWWGGGGWWWWGGG',
  'GGWWWWWWGGWWWWWWGG',
  'GGWWBBWWGGWWBBWWGG',
  'GGWWBBWWGGWWBBWWGG',
  'GGWWWWWWGGWWWWWWGG',
  'GGGWWWWGGGGWWWWGGG',
  'GGGGGGGOOOOGGGGGGG',
  'GGGGGGGOOOOGGGGGGG',
  'DGGGGGGGOOGGGGGGGD',
  'DDGGGGGGGGGGGGGGDD',
  '.DDGGGGGGGGGGGGDD.',
  '..DDDGGGGGGGGDDD..',
  '....TTT....TTT....',
  '....TTT....TTT....',
];
const OWL_COLORS = {
  G: GREEN,
  D: '#43a302',
  W: '#ffffff',
  B: '#1b1f24',
  O: '#ff9600',
  T: '#ff9600',
};

function parseArgs(argv) {
  const args = { login: 'ddoron9', out: 'profile/duo.svg', mock: false, quiet: 0 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mock') args.mock = true;
    else if (argv[i] === '--login') args.login = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--quiet') args.quiet = Number(argv[++i]);
  }
  return args;
}

// The owl's mood is a function of how long the repos have been quiet.
function script(s) {
  if (s.quiet === 0) {
    return {
      mood: 'watching',
      lines: [
        'You committed today. Good.',
        `That is ${s.current} days in a row.`,
        'I will be here tomorrow.',
      ],
    };
  }
  if (s.quiet === 1) {
    return {
      mood: 'watching',
      lines: [
        'No commits yesterday.',
        'I am not mad. Just watching.',
        `Your ${s.current} day streak is fragile.`,
      ],
    };
  }
  return {
    mood: 'angry',
    lines: [
      `It has been ${s.quiet} days.`,
      'I know where your repos live.',
      'git commit. Now.',
    ],
  };
}

const esc = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const num = (n) => Number(n.toFixed(3));

function render(s) {
  const { mood, lines } = script(s);

  const owlW = OWL[0].length * PX;
  const owlH = OWL.length * PX;
  const owlX = PAD + 6;
  const owlY = PAD + 6;
  const bubbleX = owlX + owlW + 26;
  const bubbleY = PAD + 6;
  const svgW = bubbleX + BUBBLE_W + PAD;
  const svgH = owlY + owlH + PAD;

  // Each line types out, holds, then clears before the next one starts.
  const windows = [];
  let clock = 0;
  for (const line of lines) {
    const type = line.length * TYPE;
    windows.push({ line, start: clock, typed: clock + type, end: clock + type + HOLD });
    clock += type + HOLD + GAP;
  }
  const total = clock;
  const pct = (t) => num((t / total) * 100);

  const keyframes = [];
  const rules = [];
  const groups = [];

  windows.forEach((w, i) => {
    keyframes.push(
      `@keyframes m${i}{0%,${pct(w.start)}%{opacity:0}` +
        `${pct(w.start + 0.01)}%,${pct(w.end)}%{opacity:1}` +
        `${pct(w.end + 0.15)}%,100%{opacity:0}}`,
    );
    rules.push(`.m${i}{opacity:0;animation:m${i} ${num(total)}s infinite steps(1,end)}`);

    const spans = [...w.line]
      .map((ch, c) => {
        const at = w.start + c * TYPE;
        keyframes.push(
          `@keyframes c${i}_${c}{0%,${pct(at)}%{opacity:0}${pct(at + 0.01)}%,100%{opacity:1}}`,
        );
        rules.push(`.c${i}_${c}{opacity:0;animation:c${i}_${c} ${num(total)}s infinite steps(1,end)}`);
        return `<tspan class="c${i}_${c}">${esc(ch === ' ' ? ' ' : ch)}</tspan>`;
      })
      .join('');

    // The caret rides the end of the typed text, one character step at a time.
    keyframes.push(
      `@keyframes k${i}{0%,${pct(w.start)}%{transform:translateX(0)}` +
        `${pct(w.typed)}%,100%{transform:translateX(${w.line.length * CHAR_W}px)}}`,
    );
    rules.push(
      `.k${i}{animation:k${i} ${num(total)}s infinite steps(${w.line.length},end)}`,
    );

    groups.push(
      `<g class="m${i}">` +
        `<text x="${bubbleX + 22}" y="${bubbleY + 38}" class="say">${spans}</text>` +
        `<g class="k${i}"><rect class="caret" x="${bubbleX + 22}" y="${bubbleY + 25}" width="8" height="17"/></g>` +
        `</g>`,
    );
  });

  const owl = OWL.flatMap((row, y) =>
    [...row].map((ch, x) =>
      ch === '.'
        ? ''
        : `<rect x="${owlX + x * PX}" y="${owlY + y * PX}" width="${PX}" height="${PX}" fill="${OWL_COLORS[ch]}"/>`,
    ),
  ).join('');

  // Lids drop over the eye block for the blink; brows only show when angry.
  const eye = (x0) =>
    `<rect x="${owlX + x0 * PX}" y="${owlY + 4 * PX}" width="${6 * PX}" height="${6 * PX}" fill="${GREEN}"/>`;
  const lids = `<g class="blink">${eye(2)}${eye(10)}</g>`;
  const brow = (x0, dir) =>
    `<path d="M${owlX + x0 * PX} ${owlY + (dir > 0 ? 3 : 5) * PX} L${owlX + (x0 + 6) * PX} ${
      owlY + (dir > 0 ? 5 : 3) * PX
    }" stroke="#1b1f24" stroke-width="${PX}" stroke-linecap="square"/>`;
  const brows = mood === 'angry' ? `<g>${brow(2, 1)}${brow(10, -1)}</g>` : '';

  const footer =
    `<text x="${bubbleX + 2}" y="${bubbleY + BUBBLE_H + 26}" class="meta">` +
    `STREAK ${s.current}  ·  LONGEST ${s.longest}  ·  TOTAL ${s.total.toLocaleString('en-US')}</text>`;

  const bubble =
    `<rect x="${bubbleX}" y="${bubbleY}" width="${BUBBLE_W}" height="${BUBBLE_H}" rx="10" fill="${BUBBLE}" stroke="${BORDER}"/>` +
    `<path d="M${bubbleX} ${bubbleY + 22} L${bubbleX - 11} ${bubbleY + 31} L${bubbleX} ${
      bubbleY + 40
    }Z" fill="${BUBBLE}" stroke="${BORDER}" stroke-linejoin="round"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="A pixel owl nagging about ${
    s.quiet === 0 ? 'keeping the commit streak alive' : `${s.quiet} days without a commit`
  }">
<style><![CDATA[
.say{font:${FONT};fill:${TEXT}}
.caret{fill:${GREEN}}
.meta{font:600 11px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM};letter-spacing:.1em}
.owl{animation:bob 2.6s ease-in-out infinite alternate}
.blink{opacity:0;animation:blink 4.2s infinite steps(1,end)}
@keyframes bob{from{transform:translateY(0)}to{transform:translateY(-3px)}}
@keyframes blink{0%,96%{opacity:0}97%,99%{opacity:1}100%{opacity:0}}
${rules.join('\n')}
${keyframes.join('\n')}
@media (prefers-reduced-motion:reduce){
  .owl,.blink,[class^="k"]{animation:none!important;transform:none!important}
  .blink{opacity:0!important}
  .m0{opacity:1!important;animation:none!important}
  .m1,.m2,.caret{opacity:0!important;animation:none!important}
  [class^="c0_"]{opacity:1!important;animation:none!important}
}
]]></style>
<title>A pixel owl with opinions about your commit streak</title>
<rect width="${svgW}" height="${svgH}" rx="6" fill="${BG}"/>
<g class="owl">${owl}${lids}${brows}</g>
${bubble}
${groups.join('')}
${footer}
</svg>
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;

  let cal;
  if (args.mock) {
    cal = mockCalendar({ quiet: args.quiet });
  } else {
    if (!token) throw new Error('Set GH_TOKEN (or GITHUB_TOKEN) to fetch contributions.');
    cal = await fetchCalendar(args.login, token);
  }

  const s = stats(cal);
  await mkdir(dirname(args.out), { recursive: true });
  await writeFile(args.out, render(s));
  console.log(`${args.out} — ${s.quiet} quiet days, ${s.current} day streak, ${s.total} contributions`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
