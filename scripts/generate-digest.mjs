#!/usr/bin/env node
// Builds a "what shipped lately" card from real push activity. A free
// OpenRouter model turns each repo's commit messages into one technical
// line; if the model is unavailable or answers with junk, the line falls
// back to the most recent commit subject, so the banner never breaks.
//
//   node scripts/generate-digest.mjs --login ddoron9 --out profile/digest.svg
//   node scripts/generate-digest.mjs --mock --out profile/digest.svg

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fetchEvents, fetchRepo, pushes } from './lib/events.mjs';
import { complete, freeModels } from './lib/openrouter.mjs';

const PAD = 22;
const WIDTH = 628;
const ROW_H = 42;
const MAX_LINE = 68;

const BG = '#0d1117';
const RULE = '#21262d';
const ACCENT = '#39d353';
const TEXT = '#e6edf3';
const DIM = '#7d8590';


// Animation timing, in seconds.
const ROW_IN = 0.45;
const ROW_STAGGER = 0.18;
const HOLD = 4.0;

function parseArgs(argv) {
  const args = { login: 'ddoron9', out: 'profile/digest.svg', days: 7, max: 3, mock: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mock') args.mock = true;
    else if (argv[i] === '--login') args.login = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--days') args.days = Number(argv[++i]);
    else if (argv[i] === '--max') args.max = Number(argv[++i]);
  }
  return args;
}

// Groups recent pushes by repo, newest activity first.
function recentWork(events, { days, max, login }) {
  const cutoff = Date.now() - days * 86400000;
  const byRepo = new Map();

  for (const push of pushes(events)) {
    if (new Date(push.at).getTime() < cutoff) continue;
    const short = push.repo.split('/').pop();
    if (!short || short === login) continue; // skip the profile repo itself
    const entry = byRepo.get(push.repo) ?? {
      full: push.repo,
      name: short,
      commits: 0,
      messages: [],
      last: push.at,
    };
    entry.commits += push.commits;
    entry.messages.push(...push.messages);
    if (push.at > entry.last) entry.last = push.at;
    byRepo.set(push.repo, entry);
  }

  return [...byRepo.values()]
    .sort((a, b) => (a.last < b.last ? 1 : -1))
    .slice(0, max);
}

// Commit subjects, deduped, without the conventional-commit prefix.
function subjects(messages) {
  const seen = new Set();
  const out = [];
  for (const message of messages) {
    const subject = String(message).split('\n')[0].trim();
    if (!subject) continue;
    const key = subject.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(subject);
  }
  return out;
}

function fallbackLine(entry) {
  const [first] = subjects(entry.messages);
  if (!first) return `${entry.commits} commits pushed`;
  const stripped = first.replace(/^(\w+)(\([^)]*\))?!?:\s*/, '');
  const text = stripped.charAt(0).toUpperCase() + stripped.slice(1);
  return clamp(text);
}

// Everything here lands in a public SVG, so keep it to characters we can
// render and escape, and cap the length before it overflows the card.
function clamp(text) {
  const cleaned = String(text)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[^\p{L}\p{N}\p{Zs}\-_.,:;'"/()[\]+#&*=<>?!@%]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > MAX_LINE ? `${cleaned.slice(0, MAX_LINE - 1).trimEnd()}…` : cleaned;
}

const PROMPT = `You write one-line technical changelog entries for a developer's GitHub profile.

For each repository you are given, write ONE line describing what the recent commits actually changed, in concrete technical terms.

Rules:
- At most ${MAX_LINE} characters per line. Shorter is better.
- Describe the change, not the repo. "Cached embeddings per session" not "an AI agent project".
- Plain technical English. No emoji, no marketing words, no exclamation marks.
- If the commits are trivial or unclear, say so plainly ("Dependency bumps and CI fixes").
- Reply with JSON only: [{"repo":"<name>","line":"<text>"}]`;

function buildUserMessage(entries) {
  return entries
    .map((entry) => {
      const list = subjects(entry.messages).slice(0, 12).map((s) => `  - ${s}`).join('\n');
      const meta = [entry.language, entry.description].filter(Boolean).join(' — ');
      return `repo: ${entry.name}\n${meta ? `about: ${meta}\n` : ''}commits (${entry.commits}):\n${list}`;
    })
    .join('\n\n');
}

function parseLines(text, entries) {
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return new Map();
  let parsed;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return new Map();
  }
  const known = new Set(entries.map((e) => e.name));
  const out = new Map();
  for (const item of Array.isArray(parsed) ? parsed : []) {
    const repo = String(item?.repo ?? '');
    const line = clamp(item?.line ?? '');
    if (known.has(repo) && line) out.set(repo, line);
  }
  return out;
}

async function describe(entries, key) {
  if (!key || !entries.length) return { lines: new Map(), model: null };
  try {
    const models = await freeModels({ limit: 4 });
    const { model, text } = await complete({
      key,
      models,
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: buildUserMessage(entries) },
      ],
    });
    return { lines: parseLines(text, entries), model };
  } catch (err) {
    // A missing line is survivable; a failed build is not.
    console.warn(`openrouter: ${err.message}`);
    return { lines: new Map(), model: null };
  }
}

const esc = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const num = (n) => Number(n.toFixed(3));

function render(entries, { date, source }) {
  const headerY = PAD + 12;
  const firstRowY = headerY + 26;
  const svgH = firstRowY + (entries.length - 1) * ROW_H + 32;

  const total = entries.length * ROW_STAGGER + ROW_IN + HOLD;
  const pct = (t) => num((t / total) * 100);

  const keyframes = [];
  const rules = [];

  const rows = entries
    .map((entry, i) => {
      const y = firstRowY + i * ROW_H;
      const at = i * ROW_STAGGER;

      keyframes.push(
        `@keyframes r${i}{0%,${pct(at)}%{opacity:0;transform:translateX(-6px)}` +
          `${pct(at + ROW_IN)}%,100%{opacity:1;transform:translateX(0)}}`,
      );
      rules.push(`.r${i}{opacity:0;animation:r${i} ${num(total)}s infinite cubic-bezier(.2,.7,.3,1)}`);

      const chip = entry.language
        ? `<text x="${WIDTH - PAD}" y="${y}" class="chip" text-anchor="end">${esc(entry.language)} · ${
            entry.commits
          } commits</text>`
        : `<text x="${WIDTH - PAD}" y="${y}" class="chip" text-anchor="end">${entry.commits} commits</text>`;

      return (
        `<g class="r${i}">` +
        `<rect x="${PAD}" y="${y - 11}" width="3" height="13" rx="1.5" fill="${ACCENT}"/>` +
        `<text x="${PAD + 12}" y="${y}" class="repo">${esc(entry.name)}</text>` +
        chip +
        `<text x="${PAD + 12}" y="${y + 18}" class="line">${esc(entry.line)}</text>` +
        (i < entries.length - 1
          ? `<rect x="${PAD}" y="${y + 28}" width="${WIDTH - PAD * 2}" height="1" fill="${RULE}"/>`
          : '') +
        `</g>`
      );
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${svgH}" viewBox="0 0 ${WIDTH} ${svgH}" role="img" aria-label="Recent work: ${esc(
    entries.map((e) => e.name).join(', '),
  )}">
<style><![CDATA[
.hdr{font:600 10px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM};letter-spacing:.14em}
.repo{font:700 13px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${TEXT}}
.chip{font:10px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM}}
.line{font:12px ui-monospace,SFMono-Regular,Consolas,monospace;fill:${DIM}}
${rules.join('\n')}
${keyframes.join('\n')}
@media (prefers-reduced-motion:reduce){
  g[class^="r"]{animation:none!important;opacity:1!important;transform:none!important}
}
]]></style>
<title>What shipped lately</title>
<rect width="${WIDTH}" height="${svgH}" rx="6" fill="${BG}"/>
<rect x="${PAD}" y="${headerY + 8}" width="${WIDTH - PAD * 2}" height="1" fill="${RULE}"/>
<text x="${PAD}" y="${headerY}" class="hdr">SHIPPED · ${esc(date)}</text>
<text x="${WIDTH - PAD}" y="${headerY}" class="hdr" text-anchor="end">${esc(source)}</text>
${rows}
</svg>
`;
}

function mockEntries() {
  return [
    {
      name: 'mai_agent',
      language: 'Python',
      commits: 9,
      line: 'Cached session embeddings so retrieval skips a round trip',
    },
    {
      name: 'local-free-character-video-m1',
      language: 'Python',
      commits: 4,
      line: 'Split the sampler loop to keep MPS memory under 8 GB',
    },
    {
      name: 'libre-everywhere',
      language: 'Python',
      commits: 3,
      line: 'Dependency bumps and CI fixes',
    },
  ];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const key = process.env.OPENROUTER_API_KEY;
  const date = new Date().toISOString().slice(0, 10);

  let entries;
  let source = 'no model';

  if (args.mock) {
    entries = mockEntries();
    source = 'mock';
  } else {
    if (!token) throw new Error('Set GH_TOKEN (or GITHUB_TOKEN) to fetch events.');
    const events = await fetchEvents(args.login, token);
    entries = recentWork(events, { days: args.days, max: args.max, login: args.login });

    for (const entry of entries) {
      const repo = await fetchRepo(entry.full, token);
      entry.language = repo?.language ?? '';
      entry.description = repo?.description ?? '';
    }

    const { lines, model } = await describe(entries, key);
    for (const entry of entries) entry.line = lines.get(entry.name) ?? fallbackLine(entry);
    if (model) source = model.split('/').pop().replace(/:free$/, '');
  }

  if (!entries.length) {
    entries = [{ name: 'nothing pushed', language: '', commits: 0, line: `No public pushes in ${args.days} days` }];
  }

  await mkdir(dirname(args.out), { recursive: true });
  await writeFile(args.out, render(entries, { date, source }));
  console.log(`${args.out} — ${entries.length} repos, via ${source}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
