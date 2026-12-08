import { createDecipheriv, createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { valueText } from "./config.js";

export function readCredential(store: Record<string, unknown>, name: string, file: string, bridgeCli?: string): string | undefined {
  const value = valueText(Object.hasOwn(store, name) ? store[name] : undefined);
  if (!value?.startsWith("enc:")) return value;
  const match = /^enc:(v1:|v2:(?:os|env):)(.+)$/.exec(value);
  if (!match) throw new Error("credential_unreadable");
  const [, format, encoded] = match;
  const configured = process.env.ZCODE_CREDENTIAL_SECRET;
  const secretFile = process.env.ZCODE_CREDENTIAL_SECRET_FILE;
  let key: Buffer;
  if (format === "v1:") {
    const secret = configured?.trim() || `zcode-credential-fallback:${os.platform()}:${os.homedir()}:${os.userInfo().username}`;
    key = createHash("sha256").update(secret).digest();
  } else if (format === "v2:env:") {
    if (configured && secretFile) throw new Error("credential_unreadable");
    const managedFile = secretFile || path.join(path.dirname(file), "credential-secret");
    if (!configured) {
      const stat = fs.lstatSync(managedFile);
      if (!stat.isFile() || stat.size < 32 || stat.size > 4096 ||
          (!secretFile && process.platform !== "win32" && (stat.mode & 0o077) !== 0)) {
        throw new Error("credential_unreadable");
      }
    }
    key = createHash("sha256").update(configured || fs.readFileSync(managedFile)).digest();
  } else {
    const bridgeEntry = bridgeCli ?? createRequire(path.resolve(process.argv[1] || "index.server.js"))
      .resolve("zcode-acp-server/package.json");
    const bridgeRequire = createRequire(bridgeEntry);
    const { Entry } = bridgeRequire("@napi-rs/keyring");
    const account = createHash("sha256").update(path.resolve(file)).digest("hex");
    const password = new Entry("ZCode Credential Encryption", account, { linux: { store: "secret-service" } }).getPassword();
    if (typeof password !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(password)) throw new Error("credential_unreadable");
    key = Buffer.from(password, "base64url");
  }
  const fingerprint = createHash("sha256").update(key).digest("hex").slice(0, 24);
  const parts = format === "v1:" ? encoded : encoded.slice(fingerprint.length + 1);
  if (format !== "v1:" && !encoded.startsWith(`${fingerprint}:`)) throw new Error("credential_unreadable");
  const fields = parts.split(".");
  if (fields.length !== 3) throw new Error("credential_unreadable");
  const [iv, tag, ciphertext] = fields.map((field) => Buffer.from(field, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return valueText(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8"));
}
