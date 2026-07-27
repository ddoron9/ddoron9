# Squirrel banner — scene catalogue

Every scene is generated once, up front. The scheduled workflow only picks
which one the README points at, so nothing is generated at runtime.

Generate at **16:9**, save as `profile/scenes/<id>.webp`, then add a line to
`profile/scenes/manifest.json`. Scenes whose file is missing are skipped, so
the catalogue can be filled in a few at a time.

---

## Character lock

Prepend this to **every** prompt, unchanged. Consistency across scenes comes
from repeating it verbatim — changing even the fur colour wording between
prompts is enough to produce a different-looking squirrel.

> A cute young squirrel character. Chestnut-brown fur with a cream belly and
> cheeks, big round dark eyes with a soft highlight, small rounded ears, one
> large fluffy curled tail. Slightly chubby, short limbs, friendly face.
> Wearing an oversized plain white t-shirt (loose, softly wrinkled),
> straight-leg blue jeans lightly cuffed at the ankle, black rubber slides
> over white socks. Soft flat 2D illustration, gentle pastel palette, thin
> clean linework, light cel shading, no text, no watermark, no logos, simple
> uncluttered background, cozy mood. Full body visible, three-quarter view,
> centered composition, 16:9.

When a scene calls for different clothes, replace **only** the clothing
sentence and leave the rest untouched.

Wardrobe swaps:

| key | replaces the clothing sentence with |
|---|---|
| `pajama` | Wearing a soft mint-green pajama set with tiny star print, bare feet. |
| `raincoat` | Wearing a translucent yellow raincoat over the white t-shirt, rolled jeans, orange rain boots. |
| `padding` | Wearing a puffy oversized navy padded coat, thick cream scarf, blue jeans, white sneakers. |
| `hoodie` | Wearing an oversized grey hoodie, blue jeans, white sneakers. |
| `summer` | Wearing a loose white t-shirt with the sleeves pushed up, denim shorts, black rubber slides. |

---

## Morning commute — `morning_*`

| id | wardrobe | scene |
|---|---|---|
| `morning_clear` | default | Walking slowly down a quiet city sidewalk in soft early sunlight, holding a tall iced americano in one paw, shoulder bag slipping down, sleepy half-lidded eyes, small yawn. |
| `morning_rain` | `raincoat` | Trudging along a wet sidewalk under grey drizzle, iced americano in one paw, clear umbrella in the other, puddles reflecting the sky, droplets on the coat. |
| `morning_cold` | `padding` | Walking through cold blue morning air, breath visible as a small white puff, iced americano still in one paw, scarf pulled up over the muzzle, shoulders hunched. |
| `morning_hot` | `summer` | Dragging along a sun-bleached sidewalk in harsh summer light, iced americano pressed against the forehead, shirt slightly damp, heat shimmer in the background. |

## Lunch — `lunch_*`

| id | wardrobe | scene |
|---|---|---|
| `lunch_tray` | default | Sitting at a long cafeteria table with a stainless steel tray of rice, soup and side dishes, cheeks full, chopsticks in one paw, content expression. |
| `lunch_desk` | default | Eating convenience-store kimbap at a desk, one roll half-lifted, laptop pushed aside, plastic wrapper open, slightly guilty expression. |
| `lunch_outside` | default | Sitting on an outdoor bench under a tree with a lunchbox on the lap, sunlight dappling through leaves, relaxed and squinting happily. |

## Evening at the office — `evening_*`

| id | wardrobe | scene |
|---|---|---|
| `evening_ramen` | default | Hunched at a dim office desk at night, slurping instant cup noodles, steam rising across the face, two monitors glowing bright on the fur, intense focused stare, empty coffee cups around. |
| `evening_grind` | default | Leaning close to a glowing monitor in a dark office, paws blurred over the keyboard, reflected code in the eyes, tail rigid and straight, deeply locked in. |
| `evening_slack` | default | Slumped sideways in an office chair, spinning slowly, staring at the ceiling, one slide dangling off a foot, monitor idle behind, bored expression. |

## Late night at home — `night_*`

| id | wardrobe | scene |
|---|---|---|
| `night_bed_laptop` | `pajama` | Lying on their back in bed under a thick duvet, laptop balanced on the belly, screen glow lighting the face in the dark room, small lamp in the corner, absorbed and cozy. |
| `night_bed_scroll` | `pajama` | Curled sideways in bed hugging a pillow, phone held above the face, blanket half fallen off, tail flopped over the edge of the mattress. |
| `night_deep` | `pajama` | Sitting cross-legged on the bed at 3am with the laptop on a pillow, eyes half closed and slightly reddened, mug of tea beside, very dark room, only screen light. |
| `night_out` | `pajama` | Fast asleep face-down on the bed with the laptop still open beside, blanket tangled, tail draped over the keyboard, tiny "z z z" floating above. |

## Weekend — `weekend_*`

| id | wardrobe | scene |
|---|---|---|
| `weekend_walk` | default | Strolling through a sunny park with hands in pockets, leaves overhead, relaxed happy expression, no bag. |
| `weekend_cafe` | `hoodie` | Sitting at a bright cafe window seat with a laptop and a latte, one leg tucked up on the chair, warm afternoon light. |
| `weekend_rain_in` | `pajama` | Lying on a sofa under a blanket watching rain streak down a big window, mug on the floor, laptop closed on the table. |

## Weather extremes — `extra_*`

| id | wardrobe | scene |
|---|---|---|
| `extra_snow` | `padding` | Walking carefully through falling snow on a white sidewalk, scarf and shoulders dusted, tail curled up for warmth, breath visible. |
| `extra_storm` | `raincoat` | Fighting sideways rain with an umbrella turned inside out, soaked and comically annoyed, dark stormy street. |

---

## Manifest

`profile/scenes/manifest.json` drives selection. Adding a scene means adding a
file and a row — no code change.

```json
{
  "scenes": [
    { "id": "morning_rain",
      "require": { "slot": "morning" },
      "prefer":  { "weather": "rain", "weight": 6 } },

    { "id": "evening_ramen",
      "require": { "slot": "evening", "weekday": true },
      "prefer":  { "heat": [2, 3], "weight": 4 } },

    { "id": "night_out",
      "require": { "slot": "night" },
      "prefer":  { "act": "idle", "weight": 3 } }
  ]
}
```

Selection, per run:

```
slot     ← which of the four cron slots fired
weather  ← Open-Meteo for Seoul, or "unknown" if the call fails
act/heat ← recent GitHub pushes, or "idle" if the call fails
weekday  ← calendar, holidays treated as weekend

score(s) = weight
         + Σ prefer weights that match the context
         - 5 if s was one of the last 3 scenes used
         + deterministic jitter from hash(date, slot, s.id)

pick argmax; skip any scene whose file is missing; fall back to the
slot's first available scene, then to the previous banner.
```

The jitter keeps the same conditions from always producing the same picture,
while a re-run of the same slot on the same day still resolves identically —
a retried workflow never flips the banner.
