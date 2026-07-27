// Feature extraction, personal baselines, and state inference.
//
// The point of keeping history is the baseline: "busy" only means something
// relative to how this person usually is at this hour. Until enough samples
// exist the baseline stays null and inference falls back to absolute rules.

const HOUR = 3600;

export const STATES = [
  'sleeping',
  'away',
  'meeting',
  'office_focus',
  'office_light',
  'home_focus',
  'home_light',
];

export function features(sample, config) {
  const at = new Date(sample.at);
  const hour = at.getHours();
  const weekday = at.getDay() >= 1 && at.getDay() <= 5;
  const idle = sample.idle ?? null;

  const place =
    sample.net && config.officeNetworks?.includes(sample.net)
      ? 'office'
      : sample.net && config.homeNetworks?.includes(sample.net)
        ? 'home'
        : sample.net
          ? 'unknown'
          : 'offline';

  // 0..1, how present the person is right now.
  const presence =
    idle == null ? null : idle < 300 ? 1 : idle < 900 ? 0.65 : idle < 2400 ? 0.25 : 0;

  const commits = sample.git?.lastHour ?? 0;

  // 0..1, blends being at the keyboard with actually producing commits.
  const activity =
    presence == null ? null : Math.min(1, presence * 0.7 + Math.min(commits, 4) / 4 * 0.3 + (sample.editor ? 0.15 : 0));

  return {
    hour,
    weekday,
    idle,
    locked: sample.locked,
    place,
    presence,
    activity,
    commits,
    editor: !!sample.editor,
    meeting: !!sample.meeting,
    charging: sample.charging,
  };
}

// Mean and standard deviation of the activity score for this slot, taken from
// history. Weekdays and weekends are kept apart because they are not the same
// person. Neighbouring hours are included so a slot fills up in days, not weeks.
export function baseline(history, f, { minSamples = 8 } = {}) {
  const values = [];
  for (const past of history) {
    const at = new Date(past.at);
    const weekday = at.getDay() >= 1 && at.getDay() <= 5;
    if (weekday !== f.weekday) continue;
    const gap = Math.abs(at.getHours() - f.hour);
    if (Math.min(gap, 24 - gap) > 1) continue;
    if (typeof past.activity === 'number') values.push(past.activity);
  }
  if (values.length < minSamples) return null;

  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return { mean, std: Math.sqrt(variance), n: values.length };
}

export function zScore(f, base) {
  if (!base || f.activity == null) return null;
  if (base.std < 0.05) return f.activity > base.mean ? 1 : 0; // slot is normally flat
  return (f.activity - base.mean) / base.std;
}

// Hard gates keep impossible states out; the rest is scored so that no single
// signal decides on its own.
function scores(f) {
  const s = Object.fromEntries(STATES.map((k) => [k, 0]));
  const night = f.hour >= 23 || f.hour < 7;
  const deepIdle = f.idle != null && f.idle > 1800;

  if (f.locked === true && deepIdle && night) s.sleeping += 6;
  else if (night && deepIdle) s.sleeping += 3;

  if (deepIdle && !night) s.away += 4;
  if (f.locked === true && !night) s.away += 2;

  // A conferencing app in the foreground outranks "focused" — you are in a
  // meeting even though the keyboard looks busy.
  if (f.meeting) s.meeting += 9;

  const atOffice = f.place === 'office';
  const atHome = f.place === 'home';
  // With no known network, weekday daytime is the better guess for office.
  const assumeOffice = f.place !== 'home' && f.weekday && f.hour >= 9 && f.hour < 19;

  const focus = (f.presence ?? 0) > 0.8 && (f.editor || f.commits > 0);
  const light = (f.presence ?? 0) > 0.2;

  if (atOffice || assumeOffice) {
    if (focus) s.office_focus += 5;
    if (light) s.office_light += 3;
  }
  if (atHome || (!f.weekday && !atOffice) || (f.weekday && (f.hour >= 19 || f.hour < 9))) {
    if (focus) s.home_focus += 5;
    if (light) s.home_light += 3;
  }

  if (f.commits >= 2) {
    s.office_focus += 1.5;
    s.home_focus += 1.5;
  }

  return s;
}

// Without hysteresis an hourly sample near a boundary flips back and forth and
// the banner twitches. Staying put has to be beaten, not merely tied.
export function infer(f, prev, { stickiness = 1.5 } = {}) {
  const s = scores(f);
  if (prev?.state && s[prev.state] != null) s[prev.state] += stickiness;

  const ranked = Object.entries(s).sort((a, b) => b[1] - a[1]);
  const [state, top] = ranked[0];
  const [, second] = ranked[1] ?? [null, 0];

  if (top === 0) return { state: prev?.state ?? 'away', confidence: 0, scores: s };
  return {
    state,
    confidence: Number(Math.min(1, (top - second) / 4).toFixed(2)),
    scores: s,
  };
}
