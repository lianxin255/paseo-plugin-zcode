import path from "node:path";

export const BRIDGE_NAME = "zcode-acp-server";
export const BRIDGE_ENTRY = path.join(BRIDGE_NAME, "dist", "cli.js");
export const BRIDGE_VERSION = "0.109.0";
export const PLUGIN_ID = "paseo-plugin-zcode";
export const MIN_NODE_MAJOR = 22;
export const MIN_NODE_VERSION = "22.19.0";
