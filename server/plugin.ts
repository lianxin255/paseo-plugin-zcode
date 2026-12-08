import type { PluginServerContext } from "@getpaseo/plugin/server";

import { resolveLaunch } from "./provider/bridge.js";
import { zcodeProviderRegistration } from "./provider/zcode.js";
import { zcodeUsageRegistration } from "./usage/index.js";

export default function contribute(server: PluginServerContext) {
  const launch = resolveLaunch();
  server.registerProvider(zcodeProviderRegistration(launch));
  server.registerUsageSource(zcodeUsageRegistration(launch?.bridgeCli, launch?.zcodeBin));
  return () => {};
}
