import { runAcpProvider } from "@getpaseo/plugin/server/acp";
import type { ProviderRegistration } from "@getpaseo/plugin/server/provider";

import { bridgeVersion } from "./bridge.js";
import { catalogCacheKey } from "./catalog.js";
import { MIN_NODE_VERSION } from "./constants.js";
import { nodeVersion, supportsNodeVersion } from "./node-runtime.js";
import type { BridgeLaunch } from "./types.js";

const NOT_FOUND =
  "Reinstall the Paseo ZCode plugin to update its local zcode-acp-server bridge and model guard.";

export function zcodeProviderRegistration(launch: BridgeLaunch | undefined): ProviderRegistration {
  const registration = runAcpProvider({
    id: "zcode",
    label: "ZCode",
    icon: "icon.svg",
    description:
      "ZCode agent backend (Z.ai GLM) via the npm zcode-acp-server bridge",
    // Report resolution failures through status so the plugin can still load.
    command: launch?.command ?? [
      "node",
      "-e",
      `process.stderr.write(${JSON.stringify(`${NOT_FOUND}\n`)}); process.exit(1)`,
    ],
    // Bridge startup can take 30s+; the model picker needs global discovery.
    acpOptions: { startupTimeoutMs: 180_000 },
  });
  return {
    ...registration,
    async getCatalogCacheKey(options) {
      return catalogCacheKey(launch, options);
    },
    async status(request) {
      // The daemon resolves command overrides into launch before calling status.
      const nodeBin = request?.launch ? request.launch.command : launch?.command[0];
      if (!nodeBin) return { available: false, diagnostic: NOT_FOUND };
      const version = await nodeVersion(nodeBin);
      if (version !== undefined && !supportsNodeVersion(version)) {
        return {
          available: false,
          diagnostic: `zcode-acp-server needs Node >= ${MIN_NODE_VERSION}, but ${nodeBin} is ${version}`,
        };
      }
      // An override runs the daemon's argv, so local bridge discovery no longer applies.
      if (request?.launch !== undefined) {
        return { available: true, diagnostic: `command override via ${nodeBin}` };
      }
      if (!launch) return { available: false, diagnostic: NOT_FOUND };
      const bridge = bridgeVersion(launch.bridgeCli);
      if (!launch.zcodeBin && process.platform !== "linux") {
        // Linux native CLIs resolve ZCODE_BIN themselves.
        return {
          available: true,
          diagnostic:
            `zcode-acp-server ${bridge ?? "?"} via ${nodeBin}; ZCode CLI not detected — ` +
            "if sessions die at boot, set agents.providers.zcode.env.ZCODE_BIN to zcode.cjs",
        };
      }
      return { available: true, diagnostic: `zcode-acp-server ${bridge ?? "?"} via ${nodeBin}` };
    },
  };
}
