// Drives the module's real source against a fake QLab on a real TCP socket
// (SLIP-framed OSC, as QLab speaks it). Verifies: the cue list is read and
// flattened, presets are generated for every cue and folder, actions emit the
// addresses QLab accepts, and replies/updates drive the feedbacks.
//
// The fake is written from QLab's published OSC dictionary. It is an emulation,
// not proof that QLab agrees.
import osc from "osc";
import net from "node:net";
import assert from "node:assert/strict";

const watchdog = setTimeout(() => {
  console.error("\nTIMED OUT — no completion within 30s.");
  process.exit(2);
}, 30000);
watchdog.unref?.();

const MOD = new URL("../src/", import.meta.url).pathname;
const UpdateActions = (await import(`${MOD}actions.js`)).default;
const UpdateFeedbacks = (await import(`${MOD}feedbacks.js`)).default;
const UpdateVariables = (await import(`${MOD}variables.js`)).default;
const { variableValues: readVariables } = await import(`${MOD}variables.js`);
const UpdatePresets = (await import(`${MOD}presets.js`)).default;
const { QLabLink } = await import(`${MOD}qlab.js`);
const { flattenCueLists, resolveRef, indexByNumber } = await import(
  `${MOD}cues.js`
);

const PORT = 53920;
const WS = "WS-1111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// --- the fake workspace ---------------------------------------------------
const cue = (n, number, name, type = "Audio", extra = {}) => ({
  uniqueID: ID(n),
  number,
  name,
  listName: name,
  type,
  colorName: "none",
  flagged: false,
  armed: true,
  ...extra,
});
const workspace = [
  {
    ...cue(100, "L1", "Main Cue List", "Cue List"),
    cues: [
      cue(1, "1", "Preshow music", "Audio", { colorName: "green" }),
      {
        ...cue(2, "10", "Act One", "Group"),
        cues: [
          cue(3, "11", "Thunder"),
          cue(4, "", "Unnumbered fade", "Fade"),
          {
            ...cue(5, "12", "Storm", "Group"),
            cues: [cue(6, "12.5", "Rain loop", "Audio", { armed: false })],
          },
        ],
      },
      cue(7, "bad number", "Has a space in its number"),
    ],
  },
  { ...cue(200, "", "Stings", "Cart"), cues: [cue(8, "S1", "Sting one")] },
];
const live = new Map(); // id -> { isRunning, isPaused, isLoaded, isBroken, armed }
const liveOf = (id) => {
  if (!live.has(id))
    live.set(id, {
      isRunning: false,
      isPaused: false,
      isLoaded: false,
      isBroken: false,
      armed: id !== ID(6),
    });
  return live.get(id);
};
const flatRaw = new Map();
(function index(list) {
  for (const c of list) {
    flatRaw.set(c.uniqueID, c);
    if (c.cues) index(c.cues);
  }
})(workspace);
const rawByNumber = (n) => [...flatRaw.values()].find((c) => c.number === n);

let passcodeRequired = "";
let selected = [];
const received = [];
let client = null;

const server = net.createServer((socket) => {
  const port = new osc.TCPSocketPort({ socket, metadata: true });
  client = port;
  const reply = (address, data, status = "ok") =>
    port.send({
      address: `/reply${address}`,
      args: [
        {
          type: "s",
          value: JSON.stringify({ workspace_id: WS, address, status, data }),
        },
      ],
    });
  port.on("message", (m) => {
    received.push(m);
    const a = m.address;
    const arg = m.args?.[0]?.value;
    if (a === "/workspaces") {
      return reply(a, [
        {
          uniqueID: WS,
          displayName: "Show.qlab5",
          hasPasscode: !!passcodeRequired,
          version: "5.4.8",
        },
      ]);
    }
    const prefix = `/workspace/${WS}`;
    if (!a.startsWith(prefix)) return;
    const path = a.slice(prefix.length);
    if (path === "/connect") {
      if (passcodeRequired && String(arg ?? "") !== passcodeRequired)
        return reply(a, "badpass");
      return reply(a, "ok:view|control");
    }
    if (path === "/cueLists") return reply(a, workspace);
    if (path === "/runningOrPausedCues") {
      return reply(
        a,
        [...live]
          .filter(([, s]) => s.isRunning || s.isPaused)
          .map(([id]) => ({ uniqueID: id })),
      );
    }
    if (path === "/selectedCues")
      return reply(
        a,
        selected.map((id) => ({ uniqueID: id })),
      );
    let m2;
    if ((m2 = path.match(/^\/select_id\/(.+)$/)))
      return void (selected = [m2[1]]);
    if ((m2 = path.match(/^\/select\/(.+)$/)))
      return void (selected = [rawByNumber(m2[1])?.uniqueID].filter(Boolean));
    if ((m2 = path.match(/^\/(cue_id|cue)\/([^/]+)\/(\w+)$/))) {
      const raw = m2[1] === "cue_id" ? flatRaw.get(m2[2]) : rawByNumber(m2[2]);
      if (!raw) return;
      const s = liveOf(raw.uniqueID);
      switch (m2[3]) {
        case "valuesForKeys":
          return reply(a, { ...raw, cues: undefined, ...s });
        case "armed":
          if (m.args.length === 0) return reply(a, s.armed);
          s.armed = Number(arg) !== 0;
          return;
        case "start":
          s.isRunning = true;
          s.isLoaded = false;
          return;
        case "load":
          s.isLoaded = true;
          return;
        case "stop":
          s.isRunning = false;
          return;
      }
    }
  });
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

// --- the fake instance --------------------------------------------------
let actions = {};
let feedbacks = {};
let variables = {};
let presetStructure = [];
let presetDefs = {};
let variableValues = {};
let status = null;
let cuesChanged = 0;
const logs = [];

const self = {
  label: "qlab",
  config: {
    host: "127.0.0.1",
    port: PORT,
    workspace: "",
    passcode: "",
    pollMs: 250,
    presetRef: "id",
  },
  log: (level, msg) => logs.push(`${level}: ${msg}`),
  updateStatus: (s, m) => (status = { s, m }),
  checkFeedbacks: () => {},
  checkAllFeedbacks: () => {},
  setActionDefinitions: (d) => (actions = d),
  setFeedbackDefinitions: (d) => (feedbacks = d),
  setVariableDefinitions: (d) => (variables = d),
  setPresetDefinitions: (s, p) => {
    presetStructure = s;
    presetDefs = p;
  },
  setVariableValues: (v) => Object.assign(variableValues, v),
  onCuesChanged() {
    cuesChanged++;
    UpdateActions(self);
    UpdateFeedbacks(self);
    UpdatePresets(self);
  },
  onStateChanged() {
    self.setVariableValues(readVariables(self));
  },
};
self.link = new QLabLink(self);
UpdateVariables(self);
self.onCuesChanged();

const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await wait(25);
  }
  return false;
};
const fb = (id, options = {}) => feedbacks[id].callback({ options }, {});
const fire = (id, options = {}) => actions[id].callback({ options });
const sent = async (id, options) => {
  received.length = 0;
  await fire(id, options);
  await wait(80);
  const noise = /(runningOrPausedCues|selectedCues|valuesForKeys|thump)$/;
  return received
    .filter((m) => !noise.test(m.address))
    .map((m) => m.address.replace(`/workspace/${WS}`, ""));
};

let failures = 0;
const check = async (label, fn) => {
  try {
    await fn();
    console.log(`  ok   ${label}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL ${label}\n       ${e.message}`);
  }
};

console.log("\n== before connecting ==");
await check(
  "presets exist with no workspace (just the Workspace section)",
  () => {
    assert.equal(presetStructure.length, 1);
    assert.ok(presetDefs.reload);
  },
);
await check(
  "an action pressed while disconnected sends nothing and does not throw",
  async () => {
    await fire("cueStart", { cue: "1" });
    await fire("cueArm", { cue: "1", mode: "toggle" });
  },
);

console.log("\n== pure: flattening ==");
await check("flattenCueLists keeps order, parents and paths", () => {
  const { lists, cues } = flattenCueLists(workspace);
  assert.deepEqual(
    lists.map((l) => l.name),
    ["Main Cue List", "Stings"],
  );
  assert.deepEqual([...cues.keys()], [1, 2, 3, 4, 5, 6, 7, 8].map(ID));
  assert.equal(cues.get(ID(6)).parentId, ID(5));
  assert.deepEqual(cues.get(ID(6)).path, ["Act One", "Storm"]);
  assert.equal(cues.get(ID(6)).armed, false);
  assert.equal(cues.get(ID(2)).isGroup, true);
  assert.deepEqual(cues.get(ID(2)).children, [ID(3), ID(4), ID(5)]);
  assert.equal(cues.get(ID(8)).listId, ID(200));
});
await check("flattenCueLists survives junk", () => {
  assert.equal(flattenCueLists(null).cues.size, 0);
  assert.equal(
    flattenCueLists([null, {}, { uniqueID: "x", cues: [null, {}] }]).cues.size,
    0,
  );
});
await check(
  "resolveRef: id, number, unknown number, unsafe number, blank",
  () => {
    const { cues } = flattenCueLists(workspace);
    const byNumber = indexByNumber(cues);
    assert.equal(resolveRef(ID(3), cues, byNumber).cuePath, `/cue_id/${ID(3)}`);
    assert.equal(resolveRef("12.5", cues, byNumber).cuePath, "/cue/12.5");
    assert.equal(resolveRef("12.5", cues, byNumber).cue.id, ID(6));
    assert.equal(resolveRef("999", cues, byNumber).cuePath, "/cue/999");
    assert.equal(resolveRef("999", cues, byNumber).cue, null);
    assert.equal(resolveRef("bad number", cues, byNumber), null);
    assert.equal(resolveRef("  ", cues, byNumber), null);
    assert.equal(resolveRef("a/b", cues, byNumber), null);
  },
);

console.log("\n== connecting and reading ==");
self.link.connect();
await check("joins the workspace and reads the cue list", async () => {
  assert.ok(
    await until(() => self.link.state.ready),
    `never became ready: ${JSON.stringify(status)} ${logs.join(" | ")}`,
  );
  assert.equal(self.link.state.cues.size, 8);
  assert.equal(self.link.state.lists.length, 2);
  assert.equal(self.link.state.workspace.name, "Show.qlab5");
  assert.equal(self.link.state.access, "view|control");
  assert.equal(status.s, "ok");
});
await check("subscribed to updates", () => {
  const m = received.find((x) => x.address === `/workspace/${WS}/updates`);
  assert.ok(m, "no /updates sent");
  assert.equal(m.args[0].value, 1);
});
await check("sent nothing that changes the workspace while connecting", () => {
  const readOnly =
    /^\/workspaces$|\/(connect|updates|cueLists|runningOrPausedCues|selectedCues|valuesForKeys|thump)$/;
  const writes = received
    .filter((m) => !readOnly.test(m.address))
    .map((m) => m.address);
  assert.deepEqual(writes, []);
});
await check("variables reflect the workspace", () => {
  assert.equal(variableValues.status, "Connected");
  assert.equal(variableValues.cue_count, 8);
  assert.equal(variableValues.list_count, 2);
  assert.equal(variableValues.qlab_version, "5.4.8");
});

console.log("\n== definitions ==");
await check("6 actions, 8 feedbacks, 10 variables", () => {
  assert.equal(Object.keys(actions).length, 6);
  assert.equal(Object.keys(feedbacks).length, 8);
  assert.equal(Object.keys(variables).length, 10);
});
await check("every action has a callback + options array", () => {
  for (const [id, a] of Object.entries(actions)) {
    assert.equal(typeof a.callback, "function", `${id} callback`);
    assert.ok(Array.isArray(a.options), `${id} options`);
  }
});
await check("every feedback is boolean with a defaultStyle", () => {
  for (const [id, f] of Object.entries(feedbacks)) {
    assert.equal(f.type, "boolean", `${id} type`);
    assert.ok(f.defaultStyle, `${id} defaultStyle`);
  }
});
await check("the cue dropdown lists all 8 cues and accepts typed text", () => {
  const opt = actions.cueStart.options[0];
  assert.equal(opt.choices.length, 8);
  assert.equal(opt.allowCustom, true);
});

console.log("\n== presets ==");
await check("four presets per cue and folder, plus the re-read button", () => {
  assert.equal(Object.keys(presetDefs).length, 8 * 4 + 1);
  for (const kind of ["select", "load", "arm", "play"]) {
    for (let n = 1; n <= 8; n++)
      assert.ok(presetDefs[`${kind}_${ID(n)}`], `${kind} ${n}`);
  }
});
await check("a section per cue list, a group per folder", () => {
  assert.deepEqual(
    presetStructure.map((s) => s.name),
    ["Workspace", "Main Cue List", "Stings"],
  );
  const main = presetStructure[1].definitions.map((g) => g.name);
  assert.deepEqual(main, [
    "Top level",
    "Folder: Act One",
    "Folder: Act One › Storm",
  ]);
  assert.equal(presetStructure[1].definitions[0].presets.length, 2 * 4); // cues 1 and 7
  assert.equal(presetStructure[1].definitions[1].presets.length, 3 * 4); // folder + 2 cues
  assert.equal(presetStructure[1].definitions[2].presets.length, 2 * 4); // folder + 1 cue
  assert.deepEqual(
    presetStructure[1].definitions[1].presets.slice(0, 4),
    ["select", "load", "arm", "play"].map((k) => `${k}_${ID(2)}`),
  );
});
await check("structure and definitions reference each other exactly", () => {
  const referenced = presetStructure.flatMap((s) =>
    s.definitions.flatMap((g) => g.presets),
  );
  assert.equal(
    new Set(referenced).size,
    referenced.length,
    "a preset is listed twice",
  );
  for (const ref of referenced) assert.ok(presetDefs[ref], `missing ${ref}`);
  for (const id of Object.keys(presetDefs))
    assert.ok(referenced.includes(id), `${id} in no section`);
  const groupIds = presetStructure.flatMap((s) =>
    s.definitions.map((g) => g.id),
  );
  assert.equal(new Set(groupIds).size, groupIds.length, "duplicate group id");
});
await check(
  "every preset is 'simple' and uses real action/feedback ids",
  () => {
    for (const [id, p] of Object.entries(presetDefs)) {
      assert.equal(p.type, "simple", `${id} type`);
      assert.ok(p.style.text.length > 0, `${id} text`);
      for (const step of p.steps) {
        for (const a of [...step.down, ...step.up])
          assert.ok(actions[a.actionId], `${id} -> ${a.actionId}`);
      }
      for (const f of p.feedbacks)
        assert.ok(feedbacks[f.feedbackId], `${id} -> ${f.feedbackId}`);
    }
  },
);
await check("preset text carries number and name on separate lines", () => {
  assert.equal(presetDefs[`play_${ID(3)}`].style.text, "PLAY\n11\nThunder");
  assert.equal(
    presetDefs[`select_${ID(4)}`].style.text,
    "SELECT\nUnnumbered fade",
  );
});
await check("presets address cues by unique ID by default", () => {
  assert.equal(presetDefs[`play_${ID(3)}`].steps[0].down[0].options.cue, ID(3));
});
await check(
  "presetRef=number uses numbers, falling back to ID where unusable",
  () => {
    self.config.presetRef = "number";
    UpdatePresets(self);
    assert.equal(
      presetDefs[`play_${ID(3)}`].steps[0].down[0].options.cue,
      "11",
    );
    assert.equal(
      presetDefs[`play_${ID(4)}`].steps[0].down[0].options.cue,
      ID(4),
    ); // no number
    assert.equal(
      presetDefs[`play_${ID(7)}`].steps[0].down[0].options.cue,
      ID(7),
    ); // space in number
    self.config.presetRef = "id";
    UpdatePresets(self);
  },
);

console.log("\n== outbound addresses ==");
await check("select by id -> /select_id/{id}", async () =>
  assert.deepEqual(await sent("cueSelect", { cue: ID(3) }), [
    `/select_id/${ID(3)}`,
  ]),
);
await check("select by number -> /select/11", async () =>
  assert.deepEqual(await sent("cueSelect", { cue: "11" }), ["/select/11"]),
);
await check("load -> /cue_id/{id}/load", async () =>
  assert.deepEqual(await sent("cueLoad", { cue: ID(3) }), [
    `/cue_id/${ID(3)}/load`,
  ]),
);
await check("play -> /cue_id/{id}/start", async () =>
  assert.deepEqual(await sent("cueStart", { cue: ID(3) }), [
    `/cue_id/${ID(3)}/start`,
  ]),
);
await check("play a folder by number -> /cue/10/start", async () =>
  assert.deepEqual(await sent("cueStart", { cue: "10" }), ["/cue/10/start"]),
);
await check("stop -> /cue_id/{id}/stop", async () =>
  assert.deepEqual(await sent("cueStop", { cue: ID(2) }), [
    `/cue_id/${ID(2)}/stop`,
  ]),
);
await check("arm on sends integer 1", async () => {
  await sent("cueArm", { cue: ID(6), mode: "on" });
  const m = received.find(
    (x) => x.address.endsWith("/armed") && x.args.length === 1,
  );
  assert.equal(m.args[0].type, "i");
  assert.equal(m.args[0].value, 1);
});
await check("arm toggle asks QLab first, then sends the opposite", async () => {
  liveOf(ID(3)).armed = true;
  received.length = 0;
  await fire("cueArm", { cue: ID(3), mode: "toggle" });
  await wait(80);
  const armed = received.filter((x) =>
    x.address.endsWith(`/cue_id/${ID(3)}/armed`),
  );
  assert.equal(armed.length, 2);
  assert.equal(armed[0].args.length, 0, "first is the query");
  assert.equal(armed[1].args[0].value, 0, "then disarm");
  assert.equal(liveOf(ID(3)).armed, false);
});
await check("a blank cue sends NOTHING", async () =>
  assert.deepEqual(await sent("cueStart", { cue: "  " }), []),
);
await check("a cue number with a space sends NOTHING", async () =>
  assert.deepEqual(await sent("cueStart", { cue: "bad number" }), []),
);

console.log("\n== feedbacks ==");
await check("running lights after play (via the poll)", async () => {
  assert.ok(
    await until(() => fb("cueRunning", { cue: ID(3) }) === true),
    "never lit",
  );
  assert.equal(fb("cueRunning", { cue: "11" }), true, "by number too");
  assert.equal(fb("cueRunning", { cue: ID(1) }), false);
});
await check("running clears after stop", async () => {
  liveOf(ID(3)).isRunning = false;
  liveOf(ID(2)).isRunning = false;
  liveOf(rawByNumber("10").uniqueID).isRunning = false;
  assert.ok(
    await until(() => fb("cueRunning", { cue: ID(3) }) === false),
    "never cleared",
  );
});
await check("loaded lights after load", async () => {
  await fire("cueLoad", { cue: ID(1) });
  assert.ok(
    await until(() => fb("cueLoaded", { cue: ID(1) }) === true),
    "never lit",
  );
});
await check("selected follows QLab's selection", async () => {
  await fire("cueSelect", { cue: ID(8) });
  assert.ok(
    await until(() => fb("cueSelected", { cue: ID(8) }) === true),
    "never lit",
  );
  assert.equal(fb("cueSelected", { cue: ID(1) }), false);
  assert.equal(variableValues.selected_number, "S1");
});
await check("armed / disarmed", () => {
  assert.equal(fb("cueArmed", { cue: ID(3), state: "disarmed" }), true);
  assert.equal(fb("cueArmed", { cue: ID(3), state: "armed" }), false);
  assert.equal(fb("cueArmed", { cue: ID(1), state: "armed" }), true);
});
await check("an unknown or blank cue is dark, not an error", () => {
  assert.equal(fb("cueRunning", { cue: "" }), false);
  assert.equal(fb("cueRunning", { cue: "nope" }), false);
  assert.equal(fb("cueArmed", { cue: "nope", state: "disarmed" }), false);
});
await check("connected is lit", () => assert.equal(fb("connected"), true));

console.log("\n== updates pushed by QLab ==");
await check(
  "a paused cue is reported paused after its update push",
  async () => {
    Object.assign(liveOf(ID(8)), { isRunning: false, isPaused: true });
    client.send({
      address: `/update/workspace/${WS}/cue_id/${ID(8)}`,
      args: [],
    });
    assert.ok(
      await until(() => fb("cuePaused", { cue: ID(8) }) === true),
      "never lit",
    );
    assert.equal(fb("cueRunning", { cue: ID(8) }), false);
    liveOf(ID(8)).isPaused = false;
  },
);
await check("playbackPosition update sets the playhead", async () => {
  client.send({
    address: `/update/workspace/${WS}/cueList/${ID(100)}/playbackPosition`,
    args: [{ type: "s", value: ID(3) }],
  });
  assert.ok(
    await until(() => fb("cuePlayhead", { cue: ID(3) }) === true),
    "never lit",
  );
});
await check(
  "a new cue appears after a workspace update, with its presets",
  async () => {
    const before = cuesChanged;
    workspace[1].cues.push(cue(9, "S2", "Sting two"));
    flatRaw.set(ID(9), workspace[1].cues[1]);
    client.send({ address: `/update/workspace/${WS}`, args: [] });
    assert.ok(await until(() => self.link.state.cues.has(ID(9))), "never read");
    assert.equal(cuesChanged, before + 1);
    assert.ok(presetDefs[`play_${ID(9)}`]);
    assert.equal(actions.cueStart.options[0].choices.length, 9);
  },
);
await check(
  "a rename rebuilds presets; an unchanged reload does not",
  async () => {
    const before = cuesChanged;
    await fire("reloadCues");
    assert.equal(cuesChanged, before, "rebuilt with nothing changed");
    flatRaw.get(ID(3)).listName = "Big thunder";
    client.send({
      address: `/update/workspace/${WS}/cue_id/${ID(3)}`,
      args: [],
    });
    assert.ok(
      await until(
        () =>
          presetDefs[`play_${ID(3)}`].style.text === "PLAY\n11\nBig thunder",
      ),
      "not renamed",
    );
  },
);
await check("live state survives a reload", async () => {
  assert.equal(fb("cueLoaded", { cue: ID(1) }), true);
});

console.log("\n== passcode ==");
await check(
  "a refused passcode is reported, and nothing else is asked",
  async () => {
    await self.link.close();
    passcodeRequired = "4242";
    received.length = 0;
    self.link = new QLabLink(self);
    self.link.connect();
    assert.ok(
      await until(() => status?.s === "connection_failure"),
      JSON.stringify(status),
    );
    assert.match(status.m, /passcode/i);
    assert.equal(
      received.some((m) => m.address.endsWith("/cueLists")),
      false,
    );
    assert.equal(fb("connected"), false);
  },
);
await check("the right passcode connects", async () => {
  await self.link.close();
  self.config.passcode = "4242";
  self.link = new QLabLink(self);
  self.link.connect();
  assert.ok(await until(() => self.link.state.ready), JSON.stringify(status));
  const m = received.find(
    (x) => x.address.endsWith("/connect") && x.args.length === 1,
  );
  assert.equal(m.args[0].value, "4242");
});

console.log("\n== losing QLab ==");
await check("a dropped connection goes dark and reports failure", async () => {
  client.socket.destroy();
  assert.ok(
    await until(() => self.link.state.connected === false),
    "never noticed",
  );
  assert.equal(status.s, "connection_failure");
  assert.equal(fb("connected"), false);
  assert.equal(variableValues.status, "Not connected");
});
await check("close() settles and is safe twice", async () => {
  const closed = await Promise.race([
    self.link
      .close()
      .then(() => self.link.close())
      .then(() => "closed"),
    new Promise((r) => setTimeout(() => r("hung"), 3000)),
  ]);
  assert.equal(closed, "closed");
});
server.close();

console.log("\n== source traps ==");
const { readdirSync, readFileSync } = await import("node:fs");
const { fileURLToPath } = await import("node:url");
// fileURLToPath, not .pathname: a checkout path with a space in it is %20 in a URL.
const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const sources = readdirSync(SRC)
  .filter((f) => f.endsWith(".js"))
  .map((f) => [f, readFileSync(SRC + f, "utf8")]);
await check("no bare checkFeedbacks() in src/", () =>
  assert.deepEqual(
    sources
      .filter(([, b]) => /[^A-Za-z]checkFeedbacks\(\s*\)/.test(b))
      .map(([f]) => f),
    [],
  ),
);
await check("no parseVariablesInString/Field call in src/", () =>
  assert.deepEqual(
    sources
      .filter(([, b]) => /parseVariablesIn(String|Field)\s*\(/.test(b))
      .map(([f]) => f),
    [],
  ),
);
await check("companion/manifest.json version matches package.json", () => {
  const read = (p) =>
    JSON.parse(
      readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8"),
    );
  assert.equal(
    read("../companion/manifest.json").version,
    read("../package.json").version,
  );
});
await check(
  "config fields: plain host text, number port, no regex",
  async () => {
    const ModuleInstance = (await import(`${MOD}main.js`)).default;
    const fields = ModuleInstance.prototype.getConfigFields.call({});
    const byId = Object.fromEntries(fields.map((f) => [f.id, f]));
    assert.equal(byId.host.type, "textinput");
    assert.equal(byId.port.type, "number");
    assert.deepEqual(
      fields.filter((f) => "regex" in f).map((f) => f.id),
      [],
    );
  },
);

console.log(
  failures === 0
    ? "\nAll checks passed.\n"
    : `\n${failures} CHECK(S) FAILED.\n`,
);
process.exit(failures === 0 ? 0 : 1);
