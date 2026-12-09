# Companion — QLab Cues user guide

This module reads the cue lists, folders and cues out of a [QLab](https://qlab.app) workspace
and gives you four ready-made buttons for every one of them: **Select**, **Load**, **Arm** and
**Play**. You drag them onto a Stream Deck (or any other Bitfocus Companion surface) from the
Presets tab, and they light up for what is running, loaded, armed and selected.

The [README](../README.md) covers installing the module. This guide is about connecting it and
knowing what the buttons mean.

> **Before you rely on this:** released at v0.1.1, and **not yet run against a real QLab**. It
> was written during a live event with no QLab free to test on, and has only been checked
> against an emulated one. Try it on a rehearsal machine first, following "First run" below.
>
> This module was built with AI assistance, directed and reviewed by a human author. QLab is a
> product of Figure 53; this module is not affiliated with them.

---

## What it is for, and what it is not

It is for one job: a button per cue without typing a cue number into each button.

It has no GO, no panic and no transport. The stock QLab module does those well, and the two run
side by side on the same Companion. This module makes its own connection to QLab and listens on
no port, so they do not get in each other's way.

---

## Connecting

In QLab, open **Workspace Settings → Network → OSC Access**. Then either:

- allow access with **no passcode**, with View and Control ticked, or
- add a passcode with **View** and **Control** ticked, and type it into the module's
  *OSC passcode* field.

In Companion, add the connection and set:

| Field | Value |
| --- | --- |
| QLab host | The QLab machine's address. `127.0.0.1` if Companion is on the same Mac |
| QLab OSC port (TCP) | `53000` unless you changed it in QLab |
| Workspace name or unique ID | Blank uses the first workspace QLab has open |
| OSC passcode | Blank if the workspace needs none |

The connection is **TCP**. If there is a firewall between the two machines it has to allow TCP
to port 53000, which is a different rule from the UDP one the stock module may be using.

**A passcode with View but not Control half works.** The cue list is read and the buttons
light, and QLab ignores every press. The module logs a warning that says so.

**Connecting changes nothing in QLab.** Until you press a button the module only asks
questions: which workspaces are open, what cues are in this one, what is running and what is
selected.

---

## First run

Do this on a rehearsal machine, or on a copy of the show, before trusting it:

1. The connection goes green. The Companion log says `Read N cue(s) in M list(s)`.
2. The Presets tab has a section for each cue list, and a group for each folder.
3. Drag the four buttons for a harmless cue onto a page.
4. Press **SELECT**. The cue is selected in QLab and the button goes amber.
5. Press **LOAD**. The button goes blue.
6. Press **ARM** twice. The cue disarms and re-arms, and the button follows.
7. Press **PLAY**. The cue starts and the button goes green, then clears when the cue ends.

If one of those does not happen, please
[open an issue](https://github.com/stoatworks-labs/companion-module-qlab-cues/issues) with the
Companion log. Step 5 is the one most likely to be wrong.

---

## Finding the presets

Open the **Presets** tab for the connection. There is one section per cue list and per cart.
Inside a section:

- **Top level** holds the cues that are not in a folder.
- **Folder: Name** holds that folder's own four buttons, then the cues inside it. A folder
  inside a folder is named by its path, *Folder: Act One › Storm*.

A folder is a Group cue, and its buttons act on the group: PLAY starts the group, ARM arms or
disarms it.

The presets rebuild themselves when cues are added, removed, renamed, renumbered or moved.
The **RE-READ** button in the *Workspace* section does it on demand.

**A button on a page is a copy.** Renaming the cue in QLab afterwards does not rename a button
you have already placed. It still controls the same cue.

---

## What each button does and shows

| Button | Press | Lights |
| --- | --- | --- |
| **SELECT** | Selects the cue and moves the playhead to it | Amber while selected |
| **LOAD** | Loads the cue | Blue while loaded |
| **ARM** | Toggles armed / disarmed | Green armed, dark red disarmed |
| **PLAY** | Starts the cue directly | Green running, amber paused, red broken |

**PLAY is not GO.** It starts that one cue or folder and leaves the playhead where it is. Whoever
is running the show from QLab's own GO does not lose their place.

The button's base colour follows the cue's colour in QLab where it is one of red, orange,
yellow, green, blue or purple.

**ARM** asks QLab whether the cue is armed and sends the opposite. If QLab does not answer, it
sends nothing rather than guess.

---

## Unique ID or cue number

*Presets address cues by* decides what a preset stores.

- **Unique ID** (the default). The button follows the cue when it is renumbered. It stops
  working if the cue is deleted and made again, or the show is rebuilt in a new workspace.
- **Cue number**. The button fires whichever cue has that number. It survives a rebuilt
  workspace and breaks on a renumber.

Pick ID for a show that is still being renumbered. Pick number for a show that tours and gets
rebuilt.

A cue with no number, or a number containing a space or one of `# * , / ? [ ] { }`, is always
addressed by unique ID, because OSC cannot carry those characters in a cue number.

---

## Building buttons by hand

The actions are **Cue: select**, **Cue: load**, **Cue: play**, **Cue: stop**,
**Cue: arm / disarm** and **Re-read the cue list**. The *Cue* field is a dropdown of everything
read from the workspace; you can also type a cue number or a unique ID into it.

The feedbacks are running, paused, loaded, selected, at the playhead, broken,
armed / disarmed, and *Cue list is live*. Put that last one on any page whose colours you
depend on: when the connection drops, the buttons hold their last colour.

---

## How current the colours are

The module asks QLab what is running and selected once a second (*State poll interval*). So a
cue started from QLab's own GO shows green within about a second.

Loaded, paused, broken and armed are asked for per cue: when QLab reports a change to that cue,
after one of this module's buttons is pressed, and while the cue is active. A cue loaded from
the QLab keyboard may take a moment to show, or may not show until something else touches it.

Setting the interval to 0 stops the polling. Colours then follow only presses made from
Companion and the changes QLab announces itself.

---

## When it will not connect

| Status says | Look at |
| --- | --- |
| Connection to QLab closed, or refused | Host, port, firewall (TCP). QLab must be running |
| QLab has no workspace open | Open the workspace. The module retries every 5 seconds |
| Workspace "…" is not open | The *Workspace* field. The log lists the ones that are open |
| QLab wants, or refused, a passcode | Workspace Settings → Network → OSC Access |
