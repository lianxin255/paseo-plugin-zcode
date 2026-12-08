import type { z } from "zod";

import type { families, familySettingsSchema, locationSchema } from "./constants.js";

export type Family = (typeof families)[number];
export type FamilySettings = z.infer<typeof familySettingsSchema>;
type Location = z.infer<typeof locationSchema>;

export type AccountSeed = { providerId: string } & (
  | { kind: "legacy" | "manual"; apiKey: string; quotaHost?: string }
  | { kind: "oauth"; family: Family; quotaHost: string; loginToken: string; location?: Location }
);
export type Account = AccountSeed & { key: string; binding: string; bridgeCli?: string };
