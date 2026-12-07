// A fixed set. Per-cue variables are deliberately absent: a workspace has
// hundreds of cues, and the names are already on the preset buttons.
export default function UpdateVariableDefinitions(self) {
  self.setVariableDefinitions({
    status: { name: "Status (Connected / Not connected)" },
    workspace_name: { name: "Workspace name" },
    workspace_id: { name: "Workspace unique ID" },
    qlab_version: { name: "QLab version" },
    list_count: { name: "Cue lists and carts read" },
    cue_count: { name: "Cues and folders read" },
    running_count: { name: "Cues running or paused" },
    running_cues: {
      name: "Numbers of the cues running or paused (space-separated)",
    },
    selected_number: { name: "Selected cue number" },
    selected_name: { name: "Selected cue name" },
  });
}

export function variableValues(self) {
  const s = self.link.state;
  const running = [...s.active].map((id) => s.cues.get(id)).filter(Boolean);
  const selected = s.cues.get([...s.selected][0]) ?? null;
  return {
    status: s.ready ? "Connected" : "Not connected",
    workspace_name: s.workspace.name,
    workspace_id: s.workspace.id,
    qlab_version: s.workspace.version,
    list_count: s.lists.length,
    cue_count: s.cues.size,
    running_count: s.active.size,
    running_cues: running
      .map((c) => c.number)
      .filter(Boolean)
      .join(" "),
    selected_number: selected?.number ?? "",
    selected_name: selected?.name ?? "",
  };
}
