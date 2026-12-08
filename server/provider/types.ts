export interface BridgeLaunch {
  command: readonly [string, ...string[]];
  bridgeCli: string;
  zcodeBin?: string;
}

export interface GlobalInstall {
  nodeBin: string;
  globalRoot: string;
  major: number;
}
