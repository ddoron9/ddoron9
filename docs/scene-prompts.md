# Squirrel artwork — one image per state

The status banner looks for `profile/scenes/<state>.png` and falls back to the
built-in pixel squirrel when a file is missing, so these can be generated and
added one at a time without breaking anything.

Eight states, matching what the agent reports:

```
office_focus   office_light   meeting   home_focus
home_light     away           sleeping  unknown
```

Accepted extensions, in the order they are tried: `png`, `webp`, `gif`, `jpg`.
An animated GIF works — it keeps animating inside the banner.

## Technical requirements

- **Square, 1:1.** The art sits in a 148×148 rounded box and is centre-cropped,
  so anything important needs to be away from the edges.
- **512×512 or larger.** It gets downscaled; generating small looks mushy.
- **Transparent background** if the generator supports alpha. If not, ask for a
  *flat solid* background of `#0d1117` — that is the card colour, so it blends.
  Avoid gradients and vignettes, which will show as a visible square.
- Each file is base64-inlined into the SVG, so keep them **under ~80 KB each**.
  Eight states at that size lands around 600 KB of banner, which is already on
  the heavy side — compress before committing.

## Character lock

Prepend this to **every** prompt, unchanged. Consistency between separately
generated images comes from repeating it verbatim; rewording even the fur
colour is enough to produce a different-looking squirrel.

> A cute young squirrel character. Chestnut-brown fur with a cream belly and
> cheeks, big round dark eyes with a soft highlight, small rounded ears with
> light tufts, one large fluffy curled tail. Slightly chubby, short limbs,
> friendly expressive face. Wearing an oversized plain white t-shirt (loose,
> softly wrinkled), straight-leg blue jeans lightly cuffed at the ankle, black
> rubber slides over white socks. Soft flat 2D illustration, gentle pastel
> palette, thin clean linework, light cel shading, no text, no watermark, no
> logos, simple uncluttered background, cozy mood. Square 1:1 composition,
> character centred with margin around it.

Wardrobe swaps — replace **only** the clothing sentence, leave everything else:

| key | replaces the clothing sentence with |
|---|---|
| `pajama` | Wearing a soft mint-green pajama set with a tiny star print, bare feet. |
| `hoodie` | Wearing an oversized grey hoodie, blue jeans, white sneakers. |

## The eight prompts

| file | wardrobe | scene |
|---|---|---|
| `office_focus.png` | default | Hunched close to a glowing monitor at an office desk, paws blurred over the keyboard, screen light on the face, tail rigid and straight behind, deeply locked in, empty coffee cups pushed to the side. |
| `office_light.png` | default | Leaning back in an office chair holding a mug with both paws, one slide dangling off a foot, monitor idle in the background, relaxed and a little bored. |
| `meeting.png` | default | Wearing chunky headphones with a mic, sitting up straight in front of a laptop showing a grid of tiny blank video tiles, polite frozen smile, eyes slightly glazed. |
| `home_focus.png` | `pajama` | Lying on their back in bed under a thick duvet with a laptop balanced on the belly, screen glow lighting the face in a dark room, small warm lamp in the corner, absorbed and cozy. |
| `home_light.png` | `pajama` | Sprawled sideways on a sofa hugging a cushion, phone held above the face, blanket half fallen off, tail flopped over the armrest. |
| `away.png` | — | An empty office chair pushed back from a desk, a half-finished mug going cold, a single tuft of chestnut fur floating in the air. **No squirrel in frame.** |
| `sleeping.png` | `pajama` | Fast asleep face-down on a bed with a laptop still open beside them, blanket tangled, big tail draped over the keyboard, tiny floating sleep bubbles. |
| `unknown.png` | — | A dim empty room with an unplugged laptop closed on a desk, a small unlit lamp, dust in a shaft of light. **No squirrel in frame.** |

`away` and `unknown` deliberately have no character — the banner is saying the
squirrel is not there, and an empty frame reads that far better than a picture
of one standing around.

## After generating

```sh
mkdir -p profile/scenes
# drop the files in, then:
node scripts/generate-status.mjs --state office_focus --out /tmp/preview.svg
```

The console line reports `(generated art)` or `(pixel fallback)`, which is the
quickest way to confirm a filename matched.
