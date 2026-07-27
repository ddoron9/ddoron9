// Shared contribution-calendar plumbing for the profile banner generators.

const ROWS = 7;

export function mulberry32(seed) {
  return function () {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function fetchCalendar(login, token) {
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
      'User-Agent': 'profile-banner-generator',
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

// Stands in for the API so the banners can be previewed without a token.
// `quiet` trails off the last N days, for previewing the broken-streak states.
export function mockCalendar({ quiet = 0 } = {}) {
  const rand = mulberry32(20260727);
  const weeks = [];
  let total = 0;
  const start = new Date(Date.UTC(2025, 6, 27));
  const lastIndex = 53 * 7 - 1;
  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const index = w * 7 + d;
      const date = new Date(start.getTime() + index * 86400000);
      const weekend = d === 0 || d === 6;
      const roll = rand();
      const size = rand();
      const inQuietTail = index > lastIndex - quiet;
      const busy = roll < (weekend ? 0.32 : 0.78) && !inQuietTail;
      const count = busy ? 1 + Math.floor(size ** 2 * 18) : 0;
      total += count;
      days.push({ date: date.toISOString().slice(0, 10), weekday: d, contributionCount: count });
    }
    weeks.push({ contributionDays: days });
  }
  return { totalContributions: total, weeks };
}

// Flattens the calendar into a [week][weekday] grid of contribution levels,
// where -1 marks a day outside the calendar's range.
export function toGrid(cal) {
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
      if (c < 0) continue;
      level[x][y] = c === 0 ? 0 : Math.max(1, Math.min(4, Math.ceil((c / max) * 4)));
    }
  }
  return { width, level, counts };
}

export function stats(cal) {
  const days = cal.weeks.flatMap((w) => w.contributionDays);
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

  let quiet = 0;
  while (quiet < days.length && days[days.length - 1 - quiet].contributionCount === 0) quiet++;

  let current = 0;
  for (let i = days.length - 1 - quiet; i >= 0; i--) {
    if (days[i].contributionCount > 0) current++;
    else break;
  }

  return {
    total: cal.totalContributions,
    active,
    longest,
    // Days since the last contribution. 0 means there is one today.
    quiet,
    // A single quiet day hasn't broken the streak yet — the day isn't over.
    current: quiet <= 1 ? current : 0,
  };
}
