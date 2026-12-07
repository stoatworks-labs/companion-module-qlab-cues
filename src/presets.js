import { numberIsAddressable } from "./cues.js";

// One section per cue list (or cart). Inside it, one group for the cues at the
// top of the list and one for each folder (Group cue), named by its path. Every
// cue and every folder gets four buttons, in this order:
//
//   SELECT   LOAD   ARM   PLAY
//
// A folder's own four buttons open its group, followed by the cues inside it.
//
// Preset ids are built from the cue's unique ID, so they stay stable when the
// cue list is re-read. A preset is a starting point: once dragged onto a button
// it is a copy, and renaming the cue in QLab later does not rename the button.
//
// @companion-module/base 2.x takes presets as (structure, definitions). There is
// no `category` on a definition — that was the 1.x shape, and using it produces
// presets that load but appear nowhere.

const WHITE = 0xffffff;
const BLACK = 0x000000;
const GREY = 0x333333;
const GREEN = 0x009900;
const AMBER = 0xcc7a00;
const BLUE = 0x0066cc;
const RED = 0xcc0000;
const DARKRED = 0x660000;

/** QLab's cue colours, dimmed so white text stays readable and so a feedback
 *  colour still stands out against them. Unknown names (QLab 5 has many) fall
 *  back to grey. */
const CUE_COLOURS = {
  none: GREY,
  red: 0x5c1a1a,
  orange: 0x5c3a12,
  yellow: 0x55500f,
  green: 0x1f4d1f,
  blue: 0x1a3357,
  purple: 0x3d1f57,
};

const KINDS = ["select", "load", "arm", "play"];

function label(cue) {
  const name = cue.name.length > 28 ? `${cue.name.slice(0, 27)}…` : cue.name;
  return [cue.number, name].filter(Boolean).join("\n") || cue.type || "Cue";
}

function buildCuePresets(cue, ref) {
  const bgcolor = CUE_COLOURS[cue.colorName] ?? GREY;
  const what = `${cue.isGroup ? "folder" : "cue"} ${[cue.number, cue.name].filter(Boolean).join(" ") || cue.id}`;
  const make = (verb, title, actionId, options, feedbacks) => ({
    type: "simple",
    name: `${title} ${what}`,
    style: {
      text: `${verb}\n${label(cue)}`,
      size: "auto",
      color: WHITE,
      bgcolor,
      show_topbar: false,
    },
    steps: [
      { down: [{ actionId, options: { cue: ref, ...options } }], up: [] },
    ],
    feedbacks: feedbacks.map(([feedbackId, style, extra]) => ({
      feedbackId,
      options: { cue: ref, ...extra },
      style,
    })),
  });

  return {
    select: make("SELECT", "Select", "cueSelect", {}, [
      ["cueSelected", { bgcolor: AMBER, color: BLACK }],
    ]),
    load: make("LOAD", "Load", "cueLoad", {}, [
      ["cueLoaded", { bgcolor: BLUE, color: WHITE }],
    ]),
    arm: make("ARM", "Arm / disarm", "cueArm", { mode: "toggle" }, [
      ["cueArmed", { bgcolor: GREEN, color: WHITE }, { state: "armed" }],
      ["cueArmed", { bgcolor: DARKRED, color: WHITE }, { state: "disarmed" }],
    ]),
    play: make("PLAY", "Play", "cueStart", {}, [
      ["cueRunning", { bgcolor: GREEN, color: WHITE }],
      ["cuePaused", { bgcolor: AMBER, color: BLACK }],
      ["cueBroken", { bgcolor: RED, color: WHITE }],
    ]),
  };
}

export default function UpdatePresets(self) {
  const state = self.link.state;
  const byNumber = self.config?.presetRef === "number";
  const presets = {};
  const structure = [];

  // --- Workspace --------------------------------------------------------------
  presets.reload = {
    type: "simple",
    name: "Re-read the cue list",
    style: {
      text: `RE-READ\n$(${self.label}:cue_count) cues`,
      size: "14",
      color: WHITE,
      bgcolor: GREY,
      show_topbar: false,
    },
    steps: [{ down: [{ actionId: "reloadCues", options: {} }], up: [] }],
    feedbacks: [
      {
        feedbackId: "connected",
        options: {},
        style: { bgcolor: GREEN, color: WHITE },
      },
    ],
  };
  structure.push({
    id: "workspace",
    name: "Workspace",
    description: state.ready
      ? `${state.cues.size} cues and folders read from "${state.workspace.name}". Presets below rebuild when the workspace changes.`
      : "Not connected to a QLab workspace yet — the cue presets appear here once its cue list has been read.",
    definitions: [
      {
        id: "workspace-main",
        type: "simple",
        name: "Workspace",
        presets: ["reload"],
      },
    ],
  });

  // --- One section per cue list ---------------------------------------------------
  for (const list of state.lists) {
    const groups = new Map(); // parent id ("" = top of list) -> preset ids
    const titles = new Map();
    const add = (groupId, title, ids) => {
      if (!groups.has(groupId)) {
        groups.set(groupId, []);
        titles.set(groupId, title);
      }
      groups.get(groupId).push(...ids);
    };

    for (const cue of state.cues.values()) {
      if (cue.listId !== list.id) continue;
      // By unique ID unless asked for numbers; a cue with no usable number can
      // only be reached by ID, whatever the setting.
      const ref =
        byNumber && numberIsAddressable(cue.number) ? cue.number : cue.id;
      const built = buildCuePresets(cue, ref);
      const ids = KINDS.map((kind) => {
        const id = `${kind}_${cue.id}`;
        presets[id] = built[kind];
        return id;
      });
      if (cue.isGroup) {
        // The folder's own buttons lead its own group.
        add(
          cue.id,
          `Folder: ${[...cue.path, cue.name || cue.number || "Group"].join(" › ")}`,
          ids,
        );
      } else {
        add(cue.parentId ?? "", "Top level", ids);
      }
    }

    if (groups.size === 0) continue;
    structure.push({
      id: `list-${list.id}`,
      name: list.name,
      description:
        "Four buttons per cue and per folder: select, load, arm, play.",
      definitions: [...groups.entries()].map(([groupId, ids]) => ({
        id: `list-${list.id}-${groupId || "top"}`,
        type: "simple",
        name: titles.get(groupId),
        presets: ids,
      })),
      keywords: ["cue", "select", "load", "arm", "play"],
    });
  }

  self.setPresetDefinitions(structure, presets);
}
