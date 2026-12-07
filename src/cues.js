// Pure functions over QLab's /cueLists reply. No sockets, so the smoke test and
// the module share them.
//
// QLab answers /cueLists with every cue list (and cart) in the workspace, each
// carrying its cues nested under `cues`; a Group cue nests its children the same
// way. Each entry has only the cheap fields: uniqueID, number, name, listName,
// type, colorName, flagged, armed. Run state (running, loaded, broken) is NOT in
// here and has to be asked for per cue — see qlab.js.

/** Types that hold other cues. A cart is a cue list for this module's purposes. */
const LIST_TYPES = new Set(["cue list", "cuelist", "cart"]);

export function isListType(type) {
  return LIST_TYPES.has(String(type ?? "").toLowerCase());
}

export function isGroupType(type) {
  return String(type ?? "").toLowerCase() === "group";
}

/** What QLab shows in the cue's name column: `listName` is the display name
 *  (it falls back to the target's name for an unnamed cue), `name` the typed one. */
export function displayName(raw) {
  return String(raw?.listName || raw?.name || "").trim();
}

function makeCue(raw, extra) {
  return {
    id: String(raw.uniqueID),
    number: String(raw.number ?? "").trim(),
    name: displayName(raw),
    type: String(raw.type ?? ""),
    colorName: String(raw.colorName ?? "none").toLowerCase(),
    armed: raw.armed !== false,
    flagged: raw.flagged === true,
    isGroup: isGroupType(raw.type),
    // Live state. Unknown until QLab is asked; see qlab.js refreshCue().
    isRunning: false,
    isPaused: false,
    isLoaded: false,
    isBroken: false,
    ...extra,
  };
}

/**
 * Flatten the /cueLists reply.
 *
 * @returns {{
 *   lists: Array<{id:string, number:string, name:string, type:string}>,
 *   cues: Map<string, object>,   every cue AND group, in workspace order
 * }}
 * Each cue carries `listId`, `parentId` (a group's id, or null at the top of a
 * list), `path` (the names of the groups above it) and `children` (ids, for a
 * group).
 */
export function flattenCueLists(data) {
  const lists = [];
  const cues = new Map();
  if (!Array.isArray(data)) return { lists, cues };

  const walk = (rawCues, listId, parent, path) => {
    for (const raw of rawCues ?? []) {
      if (!raw || raw.uniqueID === undefined || raw.uniqueID === null) continue;
      const cue = makeCue(raw, {
        listId,
        parentId: parent ? parent.id : null,
        path,
        children: [],
      });
      // A cue id seen twice would be a QLab bug; first one wins rather than
      // silently re-pointing a placed button at a different cue.
      if (cues.has(cue.id)) continue;
      cues.set(cue.id, cue);
      if (parent) parent.children.push(cue.id);
      if (Array.isArray(raw.cues) && raw.cues.length > 0) {
        walk(raw.cues, listId, cue, [
          ...path,
          cue.name || cue.number || "Group",
        ]);
      }
    }
  };

  for (const rawList of data) {
    if (!rawList || rawList.uniqueID === undefined) continue;
    const list = {
      id: String(rawList.uniqueID),
      number: String(rawList.number ?? "").trim(),
      name: displayName(rawList) || "Cue list",
      type: String(rawList.type ?? "Cue List"),
    };
    lists.push(list);
    walk(rawList.cues, list.id, null, []);
  }
  return { lists, cues };
}

/** number → cue. A number used twice (QLab forbids it, carts aside) keeps the first. */
export function indexByNumber(cues) {
  const byNumber = new Map();
  for (const cue of cues.values()) {
    if (cue.number && !byNumber.has(cue.number)) byNumber.set(cue.number, cue);
  }
  return byNumber;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Characters the OSC spec reserves in an address, plus whitespace. A cue number
 *  containing one cannot be addressed as /cue/{number}; such a cue is reachable
 *  only by its unique ID. */
const UNSAFE_IN_ADDRESS = /[\s#*,/?[\]{}]/;

export function looksLikeId(ref) {
  return UUID.test(String(ref ?? "").trim());
}

export function numberIsAddressable(number) {
  const n = String(number ?? "");
  return n.length > 0 && !UNSAFE_IN_ADDRESS.test(n);
}

/**
 * Turn what an operator typed (a unique ID or a cue number) into the address
 * fragments QLab wants. Returns null when it cannot be addressed at all.
 *
 * A known unique ID wins, then a known number, then the shape of the text: a
 * UUID is sent as an ID and anything else as a number, so a button still works
 * for a cue added after the last read of the cue list.
 */
export function resolveRef(ref, cues, byNumber) {
  const text = String(ref ?? "").trim();
  if (!text) return null;
  const known = cues?.get(text) ?? byNumber?.get(text) ?? null;
  if (cues?.has(text) || looksLikeId(text)) {
    return {
      cue: known,
      by: "id",
      cuePath: `/cue_id/${text}`,
      selectPath: `/select_id/${text}`,
    };
  }
  if (!numberIsAddressable(text)) return null;
  return {
    cue: known,
    by: "number",
    cuePath: `/cue/${text}`,
    selectPath: `/select/${text}`,
  };
}
