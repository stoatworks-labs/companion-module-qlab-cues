// Every per-cue action takes one field: the cue's unique ID or its cue number.
// The dropdown lists what was read from the workspace, and accepts typed text
// (or an expression) so a button can also target a cue by number that was added
// after the last read.
//
// Nothing here can report failure to the button: QLab does not acknowledge a
// start or a load. What comes back is state, through the feedbacks.

export function cueChoices(self) {
  const choices = [];
  for (const cue of self.link.state.cues.values()) {
    const label =
      [cue.number, cue.name].filter(Boolean).join(" · ") || cue.type || cue.id;
    choices.push({
      id: cue.id,
      label: `${"  ".repeat(Math.min(cue.path.length, 4))}${cue.isGroup ? "▸ " : ""}${label}`,
    });
  }
  return choices;
}

export function cueOption(self) {
  const choices = cueChoices(self);
  return {
    id: "cue",
    type: "dropdown",
    label: "Cue",
    choices,
    default: choices[0]?.id ?? "",
    // Typed text passes through as a string; allowInvalidValues does the same for
    // a value computed by an expression, which would otherwise skip the action.
    allowCustom: true,
    allowInvalidValues: true,
    tooltip:
      "Pick a cue or folder read from the workspace, or type a cue number or unique ID. A unique ID keeps working if the cue is renumbered.",
  };
}

export default function UpdateActions(self) {
  const cue = cueOption(self);
  const ref = (event) => String(event.options.cue ?? "").trim();
  const verb = (name, description, v) => ({
    name,
    description,
    options: [cue],
    callback: async (event) => {
      self.link.cueCommand(ref(event), v);
    },
  });

  self.setActionDefinitions({
    cueSelect: {
      name: "Cue: select",
      description:
        "Move QLab's selection (and the playhead) to this cue or folder. Nothing plays.",
      options: [cue],
      callback: async (event) => {
        self.link.select(ref(event));
      },
    },
    cueLoad: verb(
      "Cue: load",
      "Load this cue or folder so it starts instantly.",
      "load",
    ),
    cueStart: verb(
      "Cue: play",
      "Start this cue or folder directly. The playhead does not move — this is not GO.",
      "start",
    ),
    cueStop: verb("Cue: stop", "Stop this cue or folder.", "stop"),
    cueArm: {
      name: "Cue: arm / disarm",
      description:
        "Arm, disarm or toggle this cue or folder. A disarmed cue does nothing when started.",
      options: [
        cue,
        {
          id: "mode",
          type: "dropdown",
          label: "Set",
          default: "toggle",
          choices: [
            { id: "toggle", label: "Toggle" },
            { id: "on", label: "Armed" },
            { id: "off", label: "Disarmed" },
          ],
        },
      ],
      callback: async (event) => {
        await self.link.arm(ref(event), String(event.options.mode ?? "toggle"));
      },
    },
    reloadCues: {
      name: "Re-read the cue list",
      description:
        "Read every cue list, folder and cue from QLab again and rebuild the presets. Happens by itself when the workspace changes; this is the manual version.",
      options: [],
      callback: async () => {
        const ok = await self.link.loadCues();
        if (!ok)
          self.log("warn", "Re-read failed: QLab did not send its cue lists.");
      },
    },
  });
}
