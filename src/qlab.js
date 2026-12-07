import osc from "osc";
import { InstanceStatus } from "@companion-module/base";
import {
  flattenCueLists,
  indexByNumber,
  isListType,
  resolveRef,
} from "./cues.js";

// QLab's OSC API, as this module uses it. TCP (SLIP-framed, port 53000) rather
// than UDP for one reason that is not optional: the /cueLists reply is one JSON
// string holding the whole workspace, and for a real show it is far larger than
// a UDP datagram. Over UDP it arrives truncated or not at all; over TCP it just
// arrives. TCP also puts replies on the same connection, so nothing has to
// listen on 53001 and this module can sit beside the stock QLab module.
//
//   /workspaces                              -> the open workspaces
//   /workspace/{id}/connect [passcode]       -> "ok" | "ok:view|edit|control" | "badpass"
//   /workspace/{id}/updates 1                -> subscribe to /update/... pushes
//   /workspace/{id}/cueLists                 -> every list, group and cue
//   /workspace/{id}/runningOrPausedCues      -> what is active now
//   /workspace/{id}/selectedCues             -> the selection
//   /workspace/{id}/cue_id/{id}/valuesForKeys '["isRunning", ...]'
//   /workspace/{id}/thump                    -> heartbeat
//
// Every reply is addressed /reply/{the address asked} with one string argument:
// {"status":"ok","data":...}. Nothing here changes the workspace until an
// operator presses a button: reading the cue list, subscribing to updates and
// polling state are all queries.

const RECONNECT_MS = 5000;
const REQUEST_TIMEOUT_MS = 4000;
const RELOAD_DEBOUNCE_MS = 750;
const IDLE_HEARTBEAT_MS = 20000;

const LIVE_KEYS = [
  "uniqueID",
  "number",
  "name",
  "listName",
  "type",
  "colorName",
  "armed",
  "flagged",
  "isRunning",
  "isPaused",
  "isLoaded",
  "isBroken",
];

export function emptyState() {
  return {
    connected: false, // TCP is up
    ready: false, // workspace joined and cue list read
    workspace: { id: "", name: "", version: "" },
    access: "", // QLab 5: "view|edit|control"; empty on QLab 4
    lists: [],
    cues: new Map(),
    byNumber: new Map(),
    active: new Set(), // ids running or paused, from the last poll
    selected: new Set(),
    playheads: new Map(), // list id -> cue id
    lastError: "",
  };
}

export class QLabLink {
  /**
   * @param {object} self  the module instance (or the test's stand-in). Needs
   *   config, log(), updateStatus(), and two hooks: onCuesChanged() when the
   *   cue list itself changed (rebuild presets) and onStateChanged() when only
   *   live state did (re-check feedbacks, refresh variables).
   */
  constructor(self) {
    this.self = self;
    this.state = emptyState();
    this.port = null;
    this.pending = new Map(); // reply address -> [{resolve, timer}]
    this.timers = {};
    this.closed = true;
    this.cueRefreshQueue = new Set();
  }

  // --- lifecycle ------------------------------------------------------------

  connect() {
    this.closed = false;
    this.#open();
  }

  #open() {
    if (this.closed) return;
    const { host, port } = this.self.config;
    if (!host) {
      this.self.updateStatus(InstanceStatus.BadConfig, "No QLab host set.");
      return;
    }
    this.self.updateStatus(
      InstanceStatus.Connecting,
      `Connecting to ${host}:${port}...`,
    );
    const tcp = new osc.TCPSocketPort({
      address: String(host),
      port: Number(port) || 53000,
      metadata: true,
    });
    this.port = tcp;
    tcp.on("ready", () => {
      if (this.port !== tcp) return;
      this.state.connected = true;
      this.#join().catch((e) => this.#fail(`Setup failed: ${e.message}`));
    });
    tcp.on("message", (msg) => {
      if (this.port === tcp) this.#onMessage(msg);
    });
    tcp.on("error", (err) => {
      if (this.port !== tcp) return;
      // ECONNREFUSED on every retry would fill the log during a show; say it
      // once per distinct error.
      const text = err?.code || err?.message || String(err);
      if (text !== this.state.lastError) {
        this.self.log("warn", `QLab connection: ${text}`);
        this.state.lastError = text;
      }
    });
    tcp.on("close", () => {
      if (this.port !== tcp) return;
      this.#dropped("Connection to QLab closed.");
    });
    try {
      tcp.open();
    } catch (e) {
      this.#dropped(`Could not open connection: ${e.message}`);
    }
  }

  #dropped(reason) {
    this.#teardown();
    this.state.connected = false;
    this.state.ready = false;
    this.state.active = new Set();
    this.state.selected = new Set();
    this.self.updateStatus(InstanceStatus.ConnectionFailure, reason);
    this.self.onStateChanged();
    if (!this.closed)
      this.timers.reconnect = setTimeout(() => this.#open(), RECONNECT_MS);
  }

  #fail(reason) {
    this.self.log("warn", reason);
    this.self.updateStatus(InstanceStatus.ConnectionFailure, reason);
    this.state.ready = false;
    this.self.onStateChanged();
    // Stay connected and try the whole join again: the usual causes (no
    // workspace open yet, passcode not entered yet) fix themselves.
    clearTimeout(this.timers.rejoin);
    if (!this.closed) {
      this.timers.rejoin = setTimeout(() => {
        if (this.state.connected)
          this.#join().catch((e) => this.#fail(`Setup failed: ${e.message}`));
      }, RECONNECT_MS);
    }
  }

  #teardown() {
    for (const t of Object.values(this.timers)) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.timers = {};
    for (const waiters of this.pending.values()) {
      for (const w of waiters) {
        clearTimeout(w.timer);
        w.resolve(null);
      }
    }
    this.pending.clear();
    this.cueRefreshQueue.clear();
    const tcp = this.port;
    this.port = null;
    try {
      // destroy(), not close(): osc's close() is socket.end(), which waits on
      // the far end and leaves a half-open socket against a QLab that has gone.
      tcp?.socket?.destroy();
    } catch {
      /* already gone */
    }
  }

  async close() {
    this.closed = true;
    this.#teardown();
    this.state.connected = false;
    this.state.ready = false;
  }

  // --- wire -----------------------------------------------------------------

  /** Send without waiting for anything. */
  send(address, args = []) {
    if (!this.port || !this.state.connected) return false;
    try {
      this.port.send({ address, args });
      return true;
    } catch (e) {
      this.self.log("error", `Failed to send ${address}: ${e.message}`);
      return false;
    }
  }

  /** Send and wait for the matching /reply. Resolves the parsed JSON body, or
   *  null on timeout / disconnect — never rejects, so a slow QLab cannot throw
   *  out of a button press. */
  request(address, args = [], timeoutMs = REQUEST_TIMEOUT_MS) {
    return new Promise((resolve) => {
      const key = `/reply${address}`;
      const waiter = { resolve, timer: null };
      waiter.timer = setTimeout(() => {
        const list = this.pending.get(key) ?? [];
        const i = list.indexOf(waiter);
        if (i >= 0) list.splice(i, 1);
        if (list.length === 0) this.pending.delete(key);
        resolve(null);
      }, timeoutMs);
      if (!this.pending.has(key)) this.pending.set(key, []);
      this.pending.get(key).push(waiter);
      if (!this.send(address, args)) {
        clearTimeout(waiter.timer);
        this.pending.get(key)?.pop();
        resolve(null);
      }
    });
  }

  /** Address inside the joined workspace. */
  ws(path) {
    return `/workspace/${this.state.workspace.id}${path}`;
  }

  #onMessage(msg) {
    const address = String(msg.address ?? "");
    if (address.startsWith("/reply/")) {
      const waiters = this.pending.get(address);
      if (!waiters || waiters.length === 0) return;
      const waiter = waiters.shift();
      if (waiters.length === 0) this.pending.delete(address);
      clearTimeout(waiter.timer);
      let body = null;
      try {
        body = JSON.parse(String(msg.args?.[0]?.value ?? ""));
      } catch {
        body = null;
      }
      waiter.resolve(body);
      return;
    }
    if (address.startsWith("/update/")) this.#onUpdate(address, msg.args ?? []);
  }

  // --- joining a workspace ----------------------------------------------------

  async #join() {
    const self = this.self;
    const reply = await this.request("/workspaces");
    if (!reply || reply.status !== "ok" || !Array.isArray(reply.data)) {
      return this.#fail("QLab did not answer /workspaces — is OSC access on?");
    }
    if (reply.data.length === 0)
      return this.#fail("QLab has no workspace open.");

    const wanted = String(self.config.workspace ?? "")
      .trim()
      .toLowerCase();
    const strip = (n) =>
      String(n ?? "")
        .replace(/\.qlab\d*$/i, "")
        .toLowerCase();
    const chosen = wanted
      ? reply.data.find(
          (w) =>
            String(w.uniqueID).toLowerCase() === wanted ||
            strip(w.displayName) === strip(wanted),
        )
      : reply.data[0];
    if (!chosen) {
      const names = reply.data.map((w) => w.displayName).join(", ");
      return this.#fail(
        `Workspace "${self.config.workspace}" is not open. Open: ${names}`,
      );
    }
    this.state.workspace = {
      id: String(chosen.uniqueID),
      name: String(chosen.displayName ?? ""),
      version: String(chosen.version ?? ""),
    };

    const passcode = String(self.config.passcode ?? "").trim();
    const joined = await this.request(
      this.ws("/connect"),
      passcode ? [{ type: "s", value: passcode }] : [],
    );
    const answer = String(joined?.data ?? joined?.status ?? "");
    if (!joined) return this.#fail("QLab did not answer the connect request.");
    if (
      answer === "badpass" ||
      joined.status === "denied" ||
      answer === "denied"
    ) {
      return this.#fail(
        passcode
          ? "QLab refused the passcode."
          : "QLab wants a passcode (Workspace Settings > Network > OSC Access).",
      );
    }
    if (!answer.startsWith("ok"))
      return this.#fail(`QLab refused the connection (${answer}).`);
    this.state.access = answer.includes(":") ? answer.split(":")[1] : "";
    if (this.state.access && !this.state.access.includes("control")) {
      // Reading still works, so carry on, but say why buttons will do nothing.
      self.log(
        "warn",
        `This passcode has "${this.state.access}" access only — reading cues works, but QLab will ignore select/load/arm/play until it has Control access.`,
      );
    }

    this.send(this.ws("/updates"), [{ type: "i", value: 1 }]);
    const loaded = await this.loadCues();
    if (!loaded) return this.#fail("QLab did not send its cue lists.");
    this.#startPolling();
  }

  // --- reading the cue list -----------------------------------------------------

  /** Read every list, group and cue. Returns false if QLab did not answer. */
  async loadCues() {
    const reply = await this.request(this.ws("/cueLists"), [], 10000);
    if (!reply || reply.status !== "ok" || !Array.isArray(reply.data))
      return false;
    const { lists, cues } = flattenCueLists(reply.data);

    // Live state is not in /cueLists. Carry what is already known across the
    // reload so a button does not flick dark and back on every edit.
    for (const [id, cue] of cues) {
      const old = this.state.cues.get(id);
      if (!old) continue;
      cue.isRunning = old.isRunning;
      cue.isPaused = old.isPaused;
      cue.isLoaded = old.isLoaded;
      cue.isBroken = old.isBroken;
    }
    const signature = (m, l) =>
      JSON.stringify([
        l.map((x) => [x.id, x.name]),
        [...m.values()].map((c) => [
          c.id,
          c.number,
          c.name,
          c.type,
          c.colorName,
          c.parentId,
        ]),
      ]);
    const changed =
      !this.state.ready ||
      signature(cues, lists) !== signature(this.state.cues, this.state.lists);

    this.state.lists = lists;
    this.state.cues = cues;
    this.state.byNumber = indexByNumber(cues);
    this.state.ready = true;
    this.state.lastError = "";
    const count = cues.size;
    this.self.updateStatus(InstanceStatus.Ok);
    if (changed) {
      this.self.log(
        "info",
        `Read ${count} cue(s) in ${lists.length} list(s) from "${this.state.workspace.name}".`,
      );
      this.self.onCuesChanged();
    }
    this.self.onStateChanged();
    return true;
  }

  scheduleReload() {
    clearTimeout(this.timers.reload);
    this.timers.reload = setTimeout(() => {
      if (this.state.connected && this.state.workspace.id) this.loadCues();
    }, RELOAD_DEBOUNCE_MS);
  }

  // --- live state -----------------------------------------------------------------

  #startPolling() {
    clearInterval(this.timers.poll);
    const ms = Number(this.self.config.pollMs);
    const every = Number.isFinite(ms) && ms > 0 ? Math.max(250, ms) : 0;
    if (every === 0) {
      // No polling asked for. Keep a slow heartbeat so a dead connection is
      // still noticed, and rely on /update pushes and on our own button presses.
      this.timers.poll = setInterval(
        () => this.send(this.ws("/thump")),
        IDLE_HEARTBEAT_MS,
      );
      return;
    }
    let busy = false;
    const tick = async () => {
      if (busy || !this.state.ready) return;
      busy = true;
      try {
        await this.pollOnce();
      } finally {
        busy = false;
      }
    };
    this.timers.poll = setInterval(tick, every);
    tick();
  }

  /** One round: what is active, what is selected, and detail for active cues. */
  async pollOnce() {
    const [active, selected] = await Promise.all([
      this.request(this.ws("/runningOrPausedCues")),
      this.request(this.ws("/selectedCues")),
    ]);
    let changed = false;

    if (active?.status === "ok" && Array.isArray(active.data)) {
      const now = new Set(active.data.map((c) => String(c.uniqueID)));
      const before = this.state.active;
      const left = [...before].filter((id) => !now.has(id));
      if (left.length > 0 || now.size !== before.size) changed = true;
      this.state.active = now;
      // A cue that just stopped: clear it now rather than waiting on a query,
      // then ask, because it may have stopped by breaking.
      for (const id of left) {
        const cue = this.state.cues.get(id);
        if (cue) {
          cue.isRunning = false;
          cue.isPaused = false;
        }
        this.queueCueRefresh(id);
      }
      // Running versus paused is not in this reply, so ask for each active cue.
      for (const id of now) this.queueCueRefresh(id);
    }

    if (selected?.status === "ok" && Array.isArray(selected.data)) {
      const now = new Set(selected.data.map((c) => String(c.uniqueID)));
      const same =
        now.size === this.state.selected.size &&
        [...now].every((id) => this.state.selected.has(id));
      if (!same) {
        this.state.selected = now;
        changed = true;
      }
    }
    if (changed) this.self.onStateChanged();
  }

  /** Ask QLab for one cue's live state shortly. Coalesces bursts. */
  queueCueRefresh(id, delayMs = 60) {
    if (!id || !this.state.ready) return;
    this.cueRefreshQueue.add(String(id));
    if (this.timers.cueRefresh) return;
    this.timers.cueRefresh = setTimeout(async () => {
      this.timers.cueRefresh = null;
      const ids = [...this.cueRefreshQueue];
      this.cueRefreshQueue.clear();
      const results = await Promise.all(
        ids.map((cueId) => this.#refreshCue(cueId)),
      );
      if (results.some(Boolean)) this.self.onStateChanged();
    }, delayMs);
  }

  /** @returns {Promise<boolean>} whether anything a button shows changed */
  async #refreshCue(id) {
    const reply = await this.request(this.ws(`/cue_id/${id}/valuesForKeys`), [
      { type: "s", value: JSON.stringify(LIVE_KEYS) },
    ]);
    const data = reply?.status === "ok" ? reply.data : null;
    if (!data || typeof data !== "object") return false;
    const cue = this.state.cues.get(id);
    if (!cue) {
      // QLab knows a cue this module does not: the list is out of date.
      this.scheduleReload();
      return false;
    }
    const next = {
      isRunning: data.isRunning === true,
      isPaused: data.isPaused === true,
      isLoaded: data.isLoaded === true,
      isBroken: data.isBroken === true,
      armed: data.armed !== false,
      flagged: data.flagged === true,
    };
    let changed = false;
    for (const [key, value] of Object.entries(next)) {
      if (cue[key] !== value) {
        cue[key] = value;
        changed = true;
      }
    }
    // A renamed, renumbered or recoloured cue needs its presets rebuilt.
    const name = String(data.listName || data.name || "").trim();
    const number = String(data.number ?? "").trim();
    const color = String(data.colorName ?? cue.colorName).toLowerCase();
    if (name !== cue.name || number !== cue.number || color !== cue.colorName)
      this.scheduleReload();
    return changed;
  }

  #onUpdate(address, args) {
    // /update/workspace/{ws}[/...]
    const parts = address.split("/").slice(1);
    if (parts[1] !== "workspace" || parts[2] !== this.state.workspace.id)
      return;
    const rest = parts.slice(3);

    if (rest.length === 0) {
      // "The workspace changed in a way you need to re-read."
      this.scheduleReload();
    } else if (rest[0] === "disconnect") {
      // The workspace closed. Go back to looking for one.
      this.#fail("QLab closed the workspace.");
    } else if (rest[0] === "cue_id" && rest[1]) {
      const cue = this.state.cues.get(rest[1]);
      // A group or list updating means its children changed; an unknown id is a
      // new cue. Either way the tree is stale.
      if (!cue || cue.isGroup) this.scheduleReload();
      if (cue) this.queueCueRefresh(rest[1]);
    } else if (
      rest[0] === "cueList" &&
      rest[1] &&
      rest[2] === "playbackPosition"
    ) {
      const cueId = args[0]?.value ? String(args[0].value) : "";
      if (cueId && cueId !== "none") this.state.playheads.set(rest[1], cueId);
      else this.state.playheads.delete(rest[1]);
      this.self.onStateChanged();
      // Moving the playhead usually moves the selection too.
      this.request(this.ws("/selectedCues")).then((selected) => {
        if (selected?.status === "ok" && Array.isArray(selected.data)) {
          this.state.selected = new Set(
            selected.data.map((c) => String(c.uniqueID)),
          );
          this.self.onStateChanged();
        }
      });
    }
  }

  // --- commands -------------------------------------------------------------------

  resolve(ref) {
    return resolveRef(ref, this.state.cues, this.state.byNumber);
  }

  #target(ref, what) {
    if (!this.state.workspace.id || !this.state.connected) {
      this.self.log("warn", `${what}: not connected to a QLab workspace.`);
      return null;
    }
    const target = this.resolve(ref);
    if (!target) {
      this.self.log(
        "warn",
        `${what}: "${ref}" is not a cue this module can address (blank, or a cue number with spaces or OSC-reserved characters — use the cue's unique ID).`,
      );
      return null;
    }
    return target;
  }

  #after(target) {
    if (target.cue) this.queueCueRefresh(target.cue.id, 200);
  }

  select(ref) {
    const target = this.#target(ref, "Select");
    if (!target) return false;
    return this.send(this.ws(target.selectPath));
  }

  /** verb: start | load | stop | pause | resume | hardStop */
  cueCommand(ref, verb) {
    const target = this.#target(ref, verb);
    if (!target) return false;
    const ok = this.send(this.ws(`${target.cuePath}/${verb}`));
    this.#after(target);
    return ok;
  }

  /** mode: "on" | "off" | "toggle". Toggle asks QLab for the current value
   *  first rather than trusting a cached one — a stale cache would arm a cue
   *  the operator meant to disarm. If QLab does not answer, nothing is sent. */
  async arm(ref, mode) {
    const target = this.#target(ref, "Arm");
    if (!target) return false;
    let value;
    if (mode === "toggle") {
      const reply = await this.request(
        this.ws(`${target.cuePath}/armed`),
        [],
        1500,
      );
      if (reply?.status !== "ok" || typeof reply.data !== "boolean") {
        this.self.log(
          "warn",
          `Arm toggle: QLab did not report whether "${ref}" is armed; nothing sent.`,
        );
        return false;
      }
      value = !reply.data;
    } else {
      value = mode === "on";
    }
    const ok = this.send(this.ws(`${target.cuePath}/armed`), [
      { type: "i", value: value ? 1 : 0 },
    ]);
    if (ok && target.cue) target.cue.armed = value;
    this.self.onStateChanged();
    this.#after(target);
    return ok;
  }
}

export { isListType };
