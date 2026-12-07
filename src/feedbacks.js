import { cueOption } from "./actions.js";

// All of these read state that QLab reported. Three sources feed it: the
// /cueLists read (armed), the poll of what is running and selected, and a
// per-cue query after QLab pushes an update or after one of this module's own
// buttons is pressed. "Loaded" and "broken" come only from that per-cue query,
// so with polling switched off they can lag a change made at the QLab machine.

export default function UpdateFeedbacks(self) {
  const cue = cueOption(self);
  const find = (feedback) =>
    self.link.resolve(feedback.options.cue)?.cue ?? null;
  const flag = (name, description, bgcolor, test, color = 0xffffff) => ({
    type: "boolean",
    name,
    description,
    defaultStyle: { bgcolor, color },
    options: [cue],
    callback: (feedback) => {
      const c = find(feedback);
      return c ? test(c) === true : false;
    },
  });

  self.setFeedbackDefinitions({
    cueRunning: flag(
      "Cue is running",
      "Lights while this cue or folder is playing.",
      0x009900,
      (c) => c.isRunning || (self.link.state.active.has(c.id) && !c.isPaused),
    ),
    cuePaused: flag(
      "Cue is paused",
      "Lights while this cue is paused.",
      0xcc7a00,
      (c) => c.isPaused,
    ),
    cueLoaded: flag(
      "Cue is loaded",
      "Lights while this cue is loaded and waiting.",
      0x0066cc,
      (c) => c.isLoaded && !c.isRunning,
    ),
    cueSelected: flag(
      "Cue is selected",
      "Lights while this cue is selected in QLab.",
      0xcc7a00,
      (c) => self.link.state.selected.has(c.id),
    ),
    cuePlayhead: flag(
      "Cue is at the playhead",
      "Lights while the playhead of the cue's list is on it — the cue GO will fire.",
      0xcccc00,
      (c) => self.link.state.playheads.get(c.listId) === c.id,
      0x000000,
    ),
    cueBroken: flag(
      "Cue is broken",
      "Lights while QLab marks this cue broken.",
      0xcc0000,
      (c) => c.isBroken,
    ),
    cueArmed: {
      type: "boolean",
      name: "Cue is armed / disarmed",
      description: "Lights by whether this cue or folder is armed.",
      defaultStyle: { bgcolor: 0x660000, color: 0xffffff },
      options: [
        cue,
        {
          id: "state",
          type: "dropdown",
          label: "Lights when",
          default: "disarmed",
          choices: [
            { id: "disarmed", label: "Disarmed" },
            { id: "armed", label: "Armed" },
          ],
        },
      ],
      callback: (feedback) => {
        const c = find(feedback);
        if (!c) return false;
        return feedback.options.state === "armed" ? c.armed : !c.armed;
      },
    },
    connected: {
      type: "boolean",
      name: "Cue list is live",
      description:
        "Lights while the module is connected to the workspace and has read its cues.",
      defaultStyle: { bgcolor: 0x009900, color: 0xffffff },
      options: [],
      callback: () => self.link.state.ready,
    },
  });
}
