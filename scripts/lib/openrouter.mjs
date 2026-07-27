// A thin OpenRouter client that picks its own free model at runtime.
//
// Free model IDs churn — hardcoding one means the banner quietly breaks in a
// few months. The catalogue endpoint is public and unauthenticated, so we ask
// it which models currently cost nothing and work down the list.

const CATALOGUE = 'https://openrouter.ai/api/v1/models';
const COMPLETIONS = 'https://openrouter.ai/api/v1/chat/completions';

const isFree = (m) =>
  Number(m?.pricing?.prompt ?? 1) === 0 && Number(m?.pricing?.completion ?? 1) === 0;

export async function freeModels({ limit = 4, prefer = [] } = {}) {
  const res = await fetch(CATALOGUE, { headers: { 'User-Agent': 'profile-banner-generator' } });
  if (!res.ok) throw new Error(`OpenRouter catalogue ${res.status}`);
  const { data = [] } = await res.json();

  const free = data.filter(isFree);
  // Bigger context first — these are one-shot calls, and the larger free tiers
  // tend to be the more capable models.
  free.sort((a, b) => (b.context_length ?? 0) - (a.context_length ?? 0));

  const ranked = [
    ...prefer.filter((id) => free.some((m) => m.id === id)),
    ...free.map((m) => m.id).filter((id) => !prefer.includes(id)),
  ];
  return ranked.slice(0, limit);
}

export async function complete({ key, models, messages, maxTokens = 400, temperature = 0.4 }) {
  let lastError = 'no models tried';
  for (const model of models) {
    try {
      const res = await fetch(COMPLETIONS, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'User-Agent': 'profile-banner-generator',
          'X-Title': 'github-profile-banner',
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: maxTokens,
          temperature,
          // Free tiers are the point here; never silently fall back to a paid route.
          provider: { allow_fallbacks: false },
        }),
      });
      if (!res.ok) {
        lastError = `${model}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`;
        continue;
      }
      const body = await res.json();
      const text = body?.choices?.[0]?.message?.content?.trim();
      if (text) return { model, text };
      lastError = `${model}: empty completion`;
    } catch (err) {
      lastError = `${model}: ${err.message}`;
    }
  }
  throw new Error(`All free models failed — ${lastError}`);
}
