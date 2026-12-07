# AGENTS.md — bringing an LLM up to speed on this Companion module

Orientation for an AI assistant (or a new human) picking this project up cold. There is no
`CLAUDE.md` here; this is the entry point.

---

## 1. What this is

A **Bitfocus Companion connection module** that reads the cue lists, folders (Group cues) and
cues out of a **QLab** workspace and generates four preset buttons for each: Select, Load, Arm,
Play. It is a companion to the stock QLab module, not a replacement: it has no GO and no
transport on purpose.

JavaScript, Node 22 runtime, `nodejs-ipc` API. `@companion-module/base` 2.x.

## 2. Nothing here has met a real QLab

Written on 2026-12-07 during a live event, when there was no QLab to test against. Everything
in `test/smoke.mjs` runs against a fake QLab written from the published OSC dictionary. **The
fake agreeing with the module proves they share an author, not that QLab agrees.** The README's
"Status" section lists what to confirm on first contact; when that has been done, update it,
the user guide's status block and the website's `statusNote` together.

The least certain parts:

- **`isLoaded`** from `valuesForKeys`. The key exists in QLab's dictionary; whether it reads true
  for a cue loaded by `/load` (rather than loaded to a time) is unconfirmed.
- **Whether QLab pushes `/update/.../cue_id/{id}` on a run-state change** or only on an edit.
  The module does not depend on it: the poll finds what is running. With polling off it matters.
- **The `connect` reply on QLab 4** (`ok`) versus QLab 5 (`ok:view|edit|control`). Both are
  handled; only the QLab 5 shape is exercised by the fake.

## 3. It talks OSC over TCP, and that is not optional

```
Companion surface  ──▶  this module  ◀──TCP 53000, SLIP-framed OSC──▶  QLab
```

`/cueLists` answers with the whole workspace as one JSON string. For a real show that is far
larger than a UDP datagram, so over UDP it arrives truncated or not at all. Do not add a UDP
mode. TCP also puts replies on the same connection, so nothing listens on 53001 and this
module can run beside the stock QLab module.

## 4. It only reads until a button is pressed

Connecting sends `/workspaces`, `connect`, `updates 1`, `cueLists`, then polls
`runningOrPausedCues` and `selectedCues`, with a `valuesForKeys` per active cue. None of those
change the workspace. `test/smoke.mjs` asserts it ("sent nothing that changes the workspace
while connecting"). Keep it true: this module gets added to a Companion that is already running
a show.

## 5. Layout

| File               | Role                                                                  |
| ------------------ | --------------------------------------------------------------------- |
| `src/main.js`      | `InstanceBase` lifecycle, config fields, the two change hooks         |
| `src/qlab.js`      | `QLabLink`: the socket, join sequence, polling, updates, commands     |
| `src/cues.js`      | Pure: flattening `/cueLists`, resolving a cue reference to an address |
| `src/actions.js`   | Actions, and the cue dropdown the feedbacks share                     |
| `src/feedbacks.js` | Feedbacks                                                             |
| `src/variables.js` | A fixed set of variables                                              |
| `src/presets.js`   | The generator: section per list, group per folder, four per cue       |
| `src/upgrades.js`  | Companion config migrations (none yet)                                |
| `test/smoke.mjs`   | Drives the real source against a fake QLab on a real TCP socket       |

`QLabLink` takes the instance and calls two hooks on it: `onCuesChanged()` when the cue list
itself changed (rebuild actions, feedbacks, presets) and `onStateChanged()` when only live
state did. The test supplies a stand-in with the same two hooks, which is why the logic is not
in `main.js`.

## 6. Traps already paid for

- **`osc`'s `TCPSocketPort.close()` is `socket.end()`**, which waits on the far end. Against a
  QLab that has gone it leaves a half-open socket. `#teardown()` calls `socket.destroy()`.
- **`request()` never rejects.** It resolves `null` on timeout or disconnect, so a slow QLab
  cannot throw out of a button press. Check for `null`.
- **Replies are matched by address, first in first out.** Two requests to the same address in
  flight are answered in order. Do not key on anything else: the reply carries no request id.
- **A dropdown has no `useVariables`** in base 2.x. The cue field uses `allowCustom` (typed text)
  and `allowInvalidValues` (an expression's result); without the second, an expression that
  yields a cue not in the list skips the action entirely.
- **Presets are `setPresetDefinitions(structure, definitions)`** with `type: 'simple'`. A 1.x
  `category` field still loads and the presets never appear.
- **`new URL(..., import.meta.url).pathname` is URL-encoded.** A checkout path with a space in
  it breaks `fs` calls; the test uses `fileURLToPath`.

## 7. Deliberate choices — do not "fix" these

- **Play is `/start`, not `/go`.** A per-cue button that moved the playhead would fight the
  operator running the show from QLab's own GO.
- **Arm toggle asks QLab first** and sends nothing if there is no answer. A cached value could
  arm a cue the operator meant to disarm.
- **Preset text is static.** A placed button is a copy; it does not rename itself when the cue
  is renamed. Per-cue variables would fix that at the cost of thousands of variables.
- **Live state is carried across a reload.** `/cueLists` has no run state, and without the
  carry every edit in QLab would flick every button dark and back.
- **A cue number with a space or an OSC-reserved character is addressed by unique ID**, always.
  `/cue/{number}` cannot carry it.

## 8. Context that matters

This drives live event production. A button press here starts sound or video in front of an
audience. Prefer failing safe: send nothing when a cue reference cannot be resolved, never
invent state, and keep reconnection resilient.

## 9. Conventions

- British spelling in prose. Prettier for formatting (`npm run format`).
- `package.json` and `companion/manifest.json` carry the same version; the test checks it.
- `src/about-field.js` and `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/` and
  `ATTRIBUTIONS.md` are generated by `stoatworks-backend`. Edit them there.
- The README's Download block is written by `stoatworks-backend/release/gen-downloads.py`.
