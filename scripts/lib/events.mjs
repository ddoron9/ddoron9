// The public events feed. Reaches back ~90 days or 300 events, whichever
// comes first, and only covers public activity.

export async function fetchEvents(login, token, pages = 3) {
  const events = [];
  for (let page = 1; page <= pages; page++) {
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
  return events;
}

export function pushes(events) {
  return events
    .filter((e) => e.type === 'PushEvent')
    .map((e) => ({
      at: e.created_at,
      repo: e.repo?.name ?? '',
      commits: e.payload?.size ?? 1,
      messages: (e.payload?.commits ?? []).map((c) => c.message ?? ''),
    }));
}

export async function fetchRepo(fullName, token) {
  const res = await fetch(`https://api.github.com/repos/${fullName}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'profile-banner-generator',
    },
  });
  if (!res.ok) return null;
  const repo = await res.json();
  return {
    name: repo.name,
    language: repo.language ?? '',
    description: repo.description ?? '',
    topics: repo.topics ?? [],
  };
}
