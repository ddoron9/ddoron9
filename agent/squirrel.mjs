#!/usr/bin/env node
// Local state agent. Runs hourly under launchd, collects macOS signals,
// appends one sample to a local log, infers a state, and — once calibration
// is over — publishes only the state label to GitHub.
//
//   node agent/squirrel.mjs --dry-run     collect and print, write nothing
//   node agent/squirrel.mjs               collect, append, infer, no publish
//   node agent/squirrel.mjs --publish     also send a repository_dispatch
//   node agent/squirrel.mjs --report      summarise what the log has learned
//   node agent/squirrel.mjs --simulate    exercise inference on fake samples

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { collect } from './lib/collect.mjs';
import { baseline, features, infer, zScore } from './lib/state.mjs';

const DIR = join(homedir(), '.squirrel');
const SAMPLES = join(DIR, 'samples.jsonl');
const STATE = join(DIR, 'state.json');
const CONFIG = join(DIR, 'config.json');
const KEEP = 2000; // ~3 months of hourly samples

const DEFAULT_CONFIG = {
  gitRoots: ['~/work', '~/projects'],
  gitAuthorEmail: '',
  officeNetworks: [],
  homeNetworks: [],
  repo: 'ddoron9/ddoron9',
  // A token is only needed once publishing is switched on.
  tokenEnv: 'SQUIRREL_GITHUB_TOKEN',
};

async function loadConfig() {
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(await readFile(CONFIG, 'utf8')) };
  } catch {
    await mkdir(DIR, { recursive: true });
    await writeFile(CONFIG, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
    console.error(`wrote a starter config to ${CONFIG} — fill it in and run again`);
    return DEFAULT_CONFIG;
  }
}

async function loadHistory() {
  try {
    const text = await readFile(SAMPLES, 'utf8');
    return text
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function loadPrev() {
  try {
    return JSON.parse(await readFile(STATE, 'utf8'));
  } catch {
    return null;
  }
}

// Keeps the log from growing without bound. Rewrites only when it has to.
async function trim(history) {
  if (history.length <= KEEP) return;
  const kept = history.slice(-KEEP);
  await writeFile(SAMPLES, `${kept.map((s) => JSON.stringify(s)).join('\n')}\n`);
}

async function publish(config, payload) {
  const token = process.env[config.tokenEnv];
  if (!token) throw new Error(`${config.tokenEnv} is not set`);
  const res = await fetch(`https://api.github.com/repos/${config.repo}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'squirrel-agent',
    },
    body: JSON.stringify({ event_type: 'squirrel-state', client_payload: payload }),
  });
  if (!res.ok) throw new Error(`dispatch ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

const SIMULATED_CONFIG = {
  ...DEFAULT_CONFIG,
  officeNetworks: ['office000000'],
  homeNetworks: ['home00000000'],
};

function simulated() {
  // Two weeks of plausible hourly samples, so inference and baselines can be
  // exercised anywhere — the collectors themselves only work on macOS.
  const out = [];
  const start = new Date('2026-07-13T00:00:00+09:00').getTime();
  for (let h = 0; h < 24 * 14; h++) {
    const at = new Date(start + h * 3600_000);
    const hour = at.getHours();
    const weekday = at.getDay() >= 1 && at.getDay() <= 5;
    const asleep = hour >= 1 && hour < 7;
    const working = weekday && hour >= 10 && hour < 19;
    const evening = hour >= 20 && hour < 24;
    out.push({
      at: at.toISOString(),
      idle: asleep ? 7200 : working ? 60 : evening ? 200 : 1500,
      locked: asleep,
      charging: true,
      battery: 80,
      net: working ? 'office000000' : 'home00000000',
      editor: working || evening,
      meeting: weekday && hour === 14,
      git: { repos: 6, lastHour: working ? 2 : evening ? 1 : 0, today: 9 },
    });
  }
  return out;
}

function report(history) {
  const byState = new Map();
  for (const s of history) if (s.state) byState.set(s.state, (byState.get(s.state) ?? 0) + 1);
  console.log(`samples: ${history.length}`);
  console.log(`span:    ${history[0]?.at ?? '—'} → ${history.at(-1)?.at ?? '—'}`);
  if (byState.size) {
    console.log('states:');
    for (const [state, n] of [...byState].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${state.padEnd(14)} ${n}`);
    }
  }
  const withActivity = history.filter((s) => typeof s.activity === 'number');
  console.log(`activity samples: ${withActivity.length} (baseline needs 8 per slot)`);
}

// Replays the synthetic history through the real inference path, so the
// scoring and hysteresis can be checked without a Mac.
function simulate() {
  const config = SIMULATED_CONFIG;
  const samples = simulated();
  const history = [];
  let prev = null;
  const rows = [];

  for (const sample of samples) {
    const f = features(sample, config);
    const base = baseline(history, f);
    const z = zScore(f, base);
    const { state, confidence } = infer(f, prev);
    history.push({ ...sample, activity: f.activity });
    prev = { state };
    rows.push({ at: sample.at, hour: f.hour, place: f.place, state, confidence, z, base });
  }

  const flips = rows.filter((r, i) => i > 0 && r.state !== rows[i - 1].state).length;
  console.log(`${rows.length} samples, ${flips} state changes`);
  const withBase = rows.filter((r) => r.base).length;
  console.log(`baseline available for ${withBase}/${rows.length} samples`);
  const from = Number(process.argv.find((a) => a.startsWith('--from='))?.slice(7) ?? rows.length - 36);
  console.log(`\nsamples ${from}..${from + 36}:`);
  for (const r of rows.slice(from, from + 36)) {
    const z = r.z == null ? '   —' : r.z.toFixed(2).padStart(5);
    console.log(`  ${r.at.slice(5, 16)}  ${String(r.hour).padStart(2, '0')}h  ${r.place.padEnd(8)} ${r.state.padEnd(13)} conf ${String(r.confidence).padEnd(5)} z ${z}`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const doPublish = argv.includes('--publish');
  const config = await loadConfig();

  if (argv.includes('--report')) {
    report(await loadHistory());
    return;
  }

  if (argv.includes('--simulate')) {
    simulate();
    return;
  }

  const history = await loadHistory();
  const sample = await collect(config);

  const f = features(sample, config);
  const base = baseline(history, f);
  const z = zScore(f, base);
  const prev = await loadPrev();
  const { state, confidence, scores } = infer(f, prev);

  const record = { ...sample, activity: f.activity, place: f.place, state, confidence, z };

  if (dryRun) {
    console.log(JSON.stringify({ features: f, baseline: base, z, state, confidence, scores }, null, 2));
    return;
  }

  await mkdir(DIR, { recursive: true });
  await appendFile(SAMPLES, `${JSON.stringify(record)}\n`);
  await trim([...history, record]);
  await writeFile(STATE, `${JSON.stringify({ state, confidence, z, at: sample.at }, null, 2)}\n`);

  const changed = prev?.state !== state;
  console.log(`${sample.at} ${state} (conf ${confidence}${z == null ? '' : `, z ${z.toFixed(2)}`})${changed ? ' *' : ''}`);

  // Calibration mode is the default: collect and infer, publish nothing.
  if (!doPublish) return;
  if (!changed) return;
  try {
    await publish(config, { state, confidence, z: z == null ? null : Number(z.toFixed(2)) });
  } catch (err) {
    console.error(`publish failed: ${err.message}`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
