# companion-module-qlab-cues

> **AI-assisted project.** This module was created with [Claude](https://claude.com/claude-code)
> (Anthropic), directed and reviewed by a human author. Check it over before you rely on it for
> a show.

A [Bitfocus Companion](https://bitfocus.io/companion) module that reads the cue
lists, folders and cues out of a [QLab](https://qlab.app) workspace and builds
**Select / Load / Arm / Play** preset buttons for every one of them, with
feedback on what is running, loaded, armed and selected.

The [project page](https://stoatworks-labs.com/software/companion-qlab-cues/) has the downloads and the [user guide](https://stoatworks-labs.com/software/companion-qlab-cues/guide/).

It is not the stock QLab module and does not replace it. That one gives you GO,
panic and the transport. This one exists for a single job: a button per cue,
without typing a cue number into each one. The two run side by side.

QLab is a product of Figure 53. This module is not affiliated with or endorsed
by them.

<!-- downloads:start -->

## Download

**[v0.1.0](https://github.com/stoatworks-labs/companion-module-qlab-cues/releases/tag/v0.1.0)**

This release contains:

- [`companion-module-qlab-cues-pkg.tgz`](https://github.com/stoatworks-labs/companion-module-qlab-cues/releases/latest/download/companion-module-qlab-cues-pkg.tgz) — npm package, 58 KB
- [`qlab-cues-0.1.0.tgz`](https://github.com/stoatworks-labs/companion-module-qlab-cues/releases/download/v0.1.0/qlab-cues-0.1.0.tgz) — npm package, 58 KB

All builds, checksums and release notes: [github.com/stoatworks-labs/companion-module-qlab-cues/releases](https://github.com/stoatworks-labs/companion-module-qlab-cues/releases).

<!-- downloads:end -->

## Status: not yet run against a real QLab

**It has been tested against an emulated QLab only.** `test/smoke.mjs` runs the
real module source against a fake QLab written from QLab's published OSC
dictionary. Nobody has connected it to an actual workspace yet. Try it on a
rehearsal machine before a show, in this order:

1. It connects and the log says `Read N cue(s) in M list(s)`.
2. The Presets tab shows a section per cue list and a group per folder.
3. SELECT, then LOAD, then ARM, then PLAY on a harmless cue.
4. The PLAY button goes green while the cue runs, and clears when it ends.
5. LOAD goes blue. If it does not, QLab is not reporting `isLoaded` the way the
   module expects (`src/qlab.js`, `LIVE_KEYS`).

If any step fails, [open an issue](https://github.com/stoatworks-labs/companion-module-qlab-cues/issues)
with the Companion log.

## What it does

- **Reads the workspace:** every cue list, cart, Group cue (folder) and cue,
  and reads it again when cues are added, removed, renamed, renumbered or moved.
- **Presets:** one section per cue list, one group per folder, four buttons per
  cue and per folder: Select, Load, Arm (toggle), Play.
- **Actions:** select, load, play, stop, arm / disarm / toggle, re-read the cue
  list. The cue field is a dropdown of what was read; it also takes a typed cue
  number or unique ID.
- **Feedbacks:** running, paused, loaded, selected, at the playhead, broken,
  armed / disarmed, and whether the cue list is live.
- **Variables:** workspace name, QLab version, cue and list counts, what is
  running, what is selected.

## Setting it up

In QLab: **Workspace Settings → Network → OSC Access**. Either allow access with
no passcode, or add a passcode with **View** and **Control** ticked and put it in
the module's _OSC passcode_ field. Then give the module the QLab machine's
address. The port is 53000 and the connection is TCP.

Everything else is in [companion/HELP.md](companion/HELP.md) and the
[user guide](docs/USER-GUIDE.md).

## How it talks to QLab

OSC over **TCP** (SLIP framing), port 53000. TCP because the `/cueLists` reply
is the whole workspace as one JSON string and does not fit a UDP datagram.

Until a button is pressed the module only reads: `/workspaces`, `connect`,
`updates 1`, `cueLists`, then a poll of `runningOrPausedCues` and `selectedCues`
and a `valuesForKeys` for each active cue.

## Develop

```bash
npm install
npm test
npm run package
```

`npm run package` writes `qlab-cues-<version>.tgz`, which Companion imports from
**Modules → Import module package**. [AGENTS.md](AGENTS.md) has the layout and
the traps.

<!-- attributions:start -->
This project is built on other people's work — see [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
<!-- attributions:end -->
