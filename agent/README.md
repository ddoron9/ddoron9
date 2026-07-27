# Squirrel agent

Runs on the Mac, hourly, under launchd. Collects local signals, keeps a
private history, infers a state, and — once calibrated — publishes only the
state label to GitHub.

Nothing here needs a credential to *collect*. Repository paths, app names,
network addresses and commit messages never leave the machine; the only thing
that can ever be sent is `{ state, confidence, z }`.

## Signals

| signal | source | permission |
|---|---|---|
| idle seconds | `ioreg -c IOHIDSystem` | none |
| frontmost app | `osascript` / System Events | Automation, prompted once |
| screen locked | `ioreg -n Root` | none |
| power / battery | `pmset -g batt` | none |
| network id | hash of the default gateway's MAC | none |
| commit activity | `git log` over local checkouts | none |

The network id is a hash of the gateway MAC rather than the Wi-Fi SSID: SSID
reads need Location permission on recent macOS, while the gateway identifies
the network just as well. Only the hash is stored.

Commit activity is read from local checkouts, so a company Bitbucket clone
counts exactly like a personal one — no hosting provider API, no company
credential anywhere. Only counts are recorded, never repo names or messages.

## Setup

```sh
node agent/squirrel.mjs --dry-run     # writes a starter config, prints a sample
```

Then fill in `~/.squirrel/config.json`:

```json
{
  "gitRoots": ["~/work", "~/projects"],
  "gitAuthorEmail": "you@example.com",
  "officeNetworks": [],
  "homeNetworks": [],
  "repo": "ddoron9/ddoron9",
  "tokenEnv": "SQUIRREL_GITHUB_TOKEN"
}
```

`gitAuthorEmail` must match what `git config user.email` is set to in those
checkouts, otherwise nothing matches and commit counts stay at zero.

To fill in the network lists, run `--dry-run` once at the office and once at
home and copy the `net` value each time. Until they are set, place falls back
to a weekday-daytime guess.

Install the timer:

```sh
cp agent/com.ddoron9.squirrel.plist ~/Library/LaunchAgents/
# edit the two CHANGEME paths and the node path first
launchctl load ~/Library/LaunchAgents/com.ddoron9.squirrel.plist
tail -f ~/.squirrel/agent.log
```

## Calibration comes first

The agent publishes nothing unless `--publish` is passed, and the plist does
not pass it. Leave it collecting for a few days.

```sh
node agent/squirrel.mjs --report
```

Baselines need 8 samples per weekday/hour slot before a z-score appears, so
the first couple of days run on absolute rules only. Once `--report` shows
the state distribution matching reality, add `--publish` to the plist.

If the states look wrong, the thresholds in `lib/state.mjs` are the place to
adjust: `presence` tiers, the `focus`/`light` gates, and `stickiness`.

## Known limits

- **The sample is an instant, not an hour.** Idle time is read at one moment
  per run, so a coffee break that happens to overlap the run reads as away.
  Lowering `StartInterval` to 900 samples four times as often and makes both
  presence and the baselines markedly better, at the cost of a larger log.
- **Meetings are a guess.** Camera-in-use detection is unreliable across
  macOS versions, so a meeting is inferred from a conferencing app being
  frontmost. Screen-shared-but-backgrounded meetings are missed.
- **Commuting is not detected.** Without location there is no signal that
  separates "moving between places" from "laptop shut"; both read as away.
- Hours are local to the Mac. There is no timezone handling — travelling
  will skew the baselines until the new pattern dominates.
