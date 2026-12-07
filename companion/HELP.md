# QLab Cues

Reads every cue list, folder (Group cue) and cue from a QLab workspace and builds
four preset buttons for each one: **Select**, **Load**, **Arm** and **Play**.

It can run beside the stock QLab module: it uses its own TCP connection and
listens on no port.

## Connection

In QLab, open **Workspace Settings → Network → OSC Access**, and either

- allow access with **no passcode**, with View and Control ticked, or
- add a passcode with **View** and **Control** ticked, and enter it in this
  module's _OSC passcode_ field.

Then set _QLab host_ to the QLab machine's address. The port is **53000** unless
you changed it in QLab. The connection is **TCP**, so a firewall has to allow it.

_Workspace name or unique ID_ can stay blank: the module then uses the first
workspace QLab has open. Fill it in when QLab has more than one open.

A passcode with View but not Control still reads the cue list and still lights
the buttons, but QLab ignores every press. The module logs a warning saying so.

## Presets

Open the **Presets** tab for this connection. There is one section per cue list
(and per cart). Inside it:

- **Top level** holds the cues that are not in a folder.
- **Folder: Name** holds a folder's own four buttons, then the cues inside it.
  A folder inside a folder is named by its path, _Folder: Act One › Storm_.

The presets rebuild by themselves when cues are added, removed, renamed,
renumbered or moved. The **Re-read** button in the _Workspace_ section does the
same on demand.

A preset dragged onto a button is a copy. Renaming the cue in QLab afterwards
does not rename a button already placed; it still controls the same cue.

### What each button does and shows

| Button     | Press                                           | Lights                                     |
| ---------- | ----------------------------------------------- | ------------------------------------------ |
| **SELECT** | Selects the cue and moves the playhead to it    | Amber while it is selected                 |
| **LOAD**   | Loads the cue                                   | Blue while it is loaded                    |
| **ARM**    | Toggles armed / disarmed                        | Green while armed, dark red while disarmed |
| **PLAY**   | Starts the cue directly. The playhead stays put | Green running, amber paused, red if broken |

**PLAY is not GO.** It starts that one cue (or folder) wherever the playhead is.

The button's base colour follows the cue's colour in QLab where it is one of the
basic ones (red, orange, yellow, green, blue, purple).

### Unique ID or cue number

_Presets address cues by_ chooses what a preset stores:

- **Unique ID** (default): the button follows the cue when it is renumbered.
  It stops working if the cue is deleted and recreated, or the show is rebuilt
  in a new workspace.
- **Cue number**: the button fires whatever cue has that number. It survives a
  rebuilt workspace, and breaks on a renumber.

A cue with no number, or with a number containing a space or one of
`# * , / ? [ ] { }`, is always addressed by unique ID: OSC cannot carry those
characters in a cue number.

## Actions

| Action               | Does                                               |
| -------------------- | -------------------------------------------------- |
| Cue: select          | Selects the cue or folder                          |
| Cue: load            | Loads it                                           |
| Cue: play            | Starts it                                          |
| Cue: stop            | Stops it                                           |
| Cue: arm / disarm    | Toggle, armed or disarmed                          |
| Re-read the cue list | Reads the workspace again and rebuilds the presets |

The _Cue_ field is a dropdown of everything read from the workspace. You can
also type a cue number or a unique ID into it.

**Arm toggle** asks QLab whether the cue is armed and then sends the opposite.
If QLab does not answer, it sends nothing.

## Feedbacks

Running, paused, loaded, selected, at the playhead, broken, armed / disarmed, and
_Cue list is live_ (connected with the cue list read).

The module asks QLab what is running and selected once a second (_State poll
interval_). Set it to 0 to stop asking: colours then follow only presses made
from Companion and the updates QLab pushes by itself.

## Variables

`status`, `workspace_name`, `workspace_id`, `qlab_version`, `list_count`,
`cue_count`, `running_count`, `running_cues`, `selected_number`,
`selected_name`.

## If it does not connect

| Status says                         | Look at                                                     |
| ----------------------------------- | ----------------------------------------------------------- |
| Connection to QLab closed / refused | Host, port, firewall. QLab must be running                  |
| QLab has no workspace open          | Open the workspace; the module retries every 5 seconds      |
| Workspace "…" is not open           | The _Workspace_ field; the log lists the ones that are open |
| QLab wants / refused a passcode     | Workspace Settings → Network → OSC Access                   |
