// macOS signal collectors.
//
// Every collector is independent and returns null rather than throwing — a
// denied permission or a changed system command should cost one signal, not
// the whole sample. Nothing here needs a credential, and nothing leaves the
// machine: the caller reduces all of it to a single state label.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const run = promisify(execFile);

async function sh(cmd, args, { timeout = 4000 } = {}) {
  try {
    const { stdout } = await run(cmd, args, { timeout, encoding: 'utf8' });
    return stdout;
  } catch {
    return null;
  }
}

// Seconds since the last keyboard or mouse event. The clearest "is someone
// actually here" signal on macOS, and it needs no permission at all.
export async function idleSeconds() {
  const out = await sh('ioreg', ['-c', 'IOHIDSystem', '-d', '1']);
  if (!out) return null;
  const match = out.match(/"HIDIdleTime"\s*=\s*(\d+)/);
  if (!match) return null;
  return Math.round(Number(match[1]) / 1e9);
}

// Requires Automation permission for System Events, prompted on first run.
export async function frontApp() {
  const out = await sh('osascript', [
    '-e',
    'tell application "System Events" to get name of first application process whose frontmost is true',
  ]);
  return out ? out.trim() || null : null;
}

export async function screenLocked() {
  const out = await sh('ioreg', ['-n', 'Root', '-d', '1', '-a']);
  if (!out) return null;
  return /CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
}

export async function power() {
  const out = await sh('pmset', ['-g', 'batt']);
  if (!out) return null;
  const percent = out.match(/(\d+)%/);
  return {
    charging: /AC Power/.test(out),
    percent: percent ? Number(percent[1]) : null,
  };
}

// A stable per-network id derived from the default gateway's MAC address.
// Reading the Wi-Fi SSID needs Location permission on recent macOS; the
// gateway MAC identifies "which network am I on" just as well without it,
// and hashing it keeps the raw address out of the sample log.
export async function networkId() {
  const route = await sh('route', ['-n', 'get', 'default']);
  const gateway = route?.match(/gateway:\s*([\d.]+)/)?.[1];
  if (!gateway) return null;
  const arp = await sh('arp', ['-n', gateway]);
  const mac = arp?.match(/([0-9a-f]{1,2}(:[0-9a-f]{1,2}){5})/i)?.[1];
  if (!mac) return null;
  return createHash('sha256').update(mac.toLowerCase()).digest('hex').slice(0, 12);
}

const MEETING_APPS = [
  'zoom.us',
  'Microsoft Teams',
  'Webex',
  'Slack',
  'Google Meet',
  'Discord',
  'FaceTime',
];

// Camera-in-use detection is unreliable across macOS versions and Apple
// Silicon revisions, so this only reports that a conferencing app is running
// and frontmost. Treat it as a hint, not proof of a meeting.
export async function meetingHint(front) {
  if (!front) return false;
  return MEETING_APPS.some((app) => front.toLowerCase().includes(app.toLowerCase()));
}

const EDITORS = ['Code', 'Cursor', 'Xcode', 'IntelliJ', 'PyCharm', 'WebStorm', 'Terminal', 'iTerm', 'Ghostty', 'Warp', 'Vim', 'Emacs', 'Zed'];

export function isEditor(front) {
  if (!front) return false;
  return EDITORS.some((app) => front.toLowerCase().includes(app.toLowerCase()));
}

async function isRepo(dir) {
  try {
    const info = await stat(join(dir, '.git'));
    return info.isDirectory() || info.isFile();
  } catch {
    return false;
  }
}

// Walks the configured roots one level deep looking for checkouts. Reading
// local git history is how work activity gets measured without touching any
// hosting provider's API — a company Bitbucket checkout counts the same as a
// personal one, and no credential is involved.
async function findRepos(roots, depth = 2) {
  const found = [];
  const seen = new Set();

  async function walk(dir, left) {
    if (left < 0 || seen.has(dir)) return;
    seen.add(dir);
    if (await isRepo(dir)) {
      found.push(dir);
      return; // don't descend into a checkout
    }
    if (left === 0) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      await walk(join(dir, entry.name), left - 1);
    }
  }

  for (const root of roots) await walk(root.replace(/^~/, process.env.HOME ?? '~'), depth);
  return found;
}

export async function gitActivity({ roots = [], email = null, hours = 24 } = {}) {
  if (!roots.length || !email) return null;
  const repos = await findRepos(roots);
  if (!repos.length) return { repos: 0, lastHour: 0, today: 0 };

  let lastHour = 0;
  let today = 0;
  for (const repo of repos) {
    const out = await sh(
      'git',
      ['-C', repo, 'log', '--all', `--author=${email}`, `--since=${hours} hours ago`, '--format=%ct'],
      { timeout: 6000 },
    );
    if (!out) continue;
    const now = Date.now() / 1000;
    for (const line of out.split('\n')) {
      const at = Number(line.trim());
      if (!at) continue;
      today++;
      if (now - at <= 3600) lastHour++;
    }
  }
  // Repo paths and names are deliberately not returned — only counts.
  return { repos: repos.length, lastHour, today };
}

export async function collect(config) {
  const front = await frontApp();
  const [idle, locked, batt, net, git] = await Promise.all([
    idleSeconds(),
    screenLocked(),
    power(),
    networkId(),
    gitActivity({ roots: config.gitRoots, email: config.gitAuthorEmail }),
  ]);

  return {
    at: new Date().toISOString(),
    idle,
    locked,
    charging: batt?.charging ?? null,
    battery: batt?.percent ?? null,
    net,
    editor: isEditor(front),
    meeting: await meetingHint(front),
    git,
  };
}
