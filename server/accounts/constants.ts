import { z } from "zod";

export const families = ["zai", "bigmodel"] as const;
export const hosts = {
  zai: { origin: "https://api.z.ai", quotaHost: "https://api.z.ai" },
  bigmodel: { origin: "https://bigmodel.cn", quotaHost: "https://open.bigmodel.cn" },
};
export const timeoutMs = 8000;
export const text = z.string().trim().min(1);
export const locationSchema = z.object({ organizationId: text, projectId: text, apiKeyId: text });

const connectionSelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("individual-coding-plan") }).strict(),
  z.object({ kind: z.literal("start-plan") }).strict(),
  z.object({ kind: z.literal("team-coding-plan"), productId: text, organizationId: text, projectId: text }).strict(),
]);
const familyModeSchema = z.enum(["oauth", "apiKey"]);
export const familySettingsSchema = z.object({
  providerFamilyDomain: z.enum(families).optional(),
  providerFamilyConnectionSelections: z.object({ zai: connectionSelectionSchema.optional(), bigmodel: connectionSelectionSchema.optional() }).optional(),
  modelProviderFamilyModes: z.object({ zai: familyModeSchema.optional(), bigmodel: familyModeSchema.optional() }).optional(),
});
