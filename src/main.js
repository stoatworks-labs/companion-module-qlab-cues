import { InstanceBase, InstanceStatus } from "@companion-module/base";
import { UpgradeScripts } from "./upgrades.js";
import UpdateActions from "./actions.js";
import UpdateFeedbacks from "./feedbacks.js";
import UpdateVariableDefinitions, { variableValues } from "./variables.js";
import UpdatePresets from "./presets.js";
import { QLabLink } from "./qlab.js";
import { aboutField } from "./about-field.js";

export default class ModuleInstance extends InstanceBase {
  constructor(internal) {
    super(internal);
    this.link = new QLabLink(this);
  }

  async init(config) {
    this.config = config;
    this.updateStatus(InstanceStatus.Connecting);
    this.updateVariableDefinitions();
    this.onCuesChanged();
    this.onStateChanged();
    this.link.connect();
  }

  async destroy() {
    await this.link.close();
  }

  async configUpdated(config) {
    this.config = config;
    await this.link.close();
    this.link = new QLabLink(this);
    this.onCuesChanged();
    this.onStateChanged();
    this.link.connect();
  }

  getConfigFields() {
    return [
      {
        type: "static-text",
        id: "info",
        width: 12,
        label: "Connection",
        value:
          "QLab: <b>Workspace Settings &rarr; Network &rarr; OSC Access</b>. Either allow access with no passcode, or create a passcode with <b>View</b> and <b>Control</b> ticked and enter it below. This module connects over TCP and only reads until a button is pressed.",
      },
      {
        type: "textinput",
        id: "host",
        label: "QLab host",
        tooltip: "IPv4 address or hostname of the QLab machine",
        width: 6,
        minLength: 1,
        default: "127.0.0.1",
      },
      {
        type: "number",
        id: "port",
        label: "QLab OSC port (TCP)",
        width: 6,
        min: 1,
        max: 65535,
        asInteger: true,
        default: 53000,
      },
      {
        type: "textinput",
        id: "workspace",
        label: "Workspace name or unique ID",
        tooltip: "Leave blank to use the first workspace QLab has open.",
        width: 6,
        default: "",
      },
      {
        type: "textinput",
        id: "passcode",
        label: "OSC passcode",
        tooltip: "Leave blank if the workspace allows access with no passcode.",
        width: 6,
        default: "",
      },
      {
        type: "number",
        id: "pollMs",
        label: "State poll interval (ms, 0 = off)",
        tooltip:
          "How often to ask QLab what is running and selected. With 0, running/selected colours only follow presses made from Companion and QLab's own update pushes.",
        width: 6,
        min: 0,
        max: 10000,
        asInteger: true,
        default: 1000,
      },
      {
        type: "dropdown",
        id: "presetRef",
        label: "Presets address cues by",
        width: 6,
        default: "id",
        choices: [
          { id: "id", label: "Unique ID (survives renumbering)" },
          { id: "number", label: "Cue number (survives a rebuilt workspace)" },
        ],
      },

      // Vendored from stoatworks-backend/about. A Companion module has no
      // UI of its own, so this config panel is the only surface it has.
      aboutField(),
    ];
  }

  /** The cue list itself changed: everything that lists cues is rebuilt. */
  onCuesChanged() {
    UpdateActions(this);
    UpdateFeedbacks(this);
    UpdatePresets(this);
  }

  /** Only live state changed. */
  onStateChanged() {
    this.setVariableValues(variableValues(this));
    this.checkAllFeedbacks();
  }

  updateVariableDefinitions() {
    UpdateVariableDefinitions(this);
  }
}

export { UpgradeScripts };
