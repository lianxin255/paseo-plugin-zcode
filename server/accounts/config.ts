import fs from "node:fs";

export function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

export function valueText(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

export function readRecord(file: string): Record<string, unknown> | undefined {
  try {
    const value = record(JSON.parse(fs.readFileSync(file, "utf8")));
    if (!value) throw new Error("zcode_invalid_config");
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
