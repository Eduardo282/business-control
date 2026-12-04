import { createCipheriv, createDecipheriv, createHmac, createHash, randomBytes } from "node:crypto";
import { env } from "../../config/env.js";
import { EmailDeliveryError } from "../../errors/emailErrors.js";

export function credentialDigest(hash) {
  return createHash("sha256").update(hash || "").digest("hex");
}

export function outboxKey(value = env.EMAIL_OUTBOX_KEY) {
  if (!/^[a-fA-F0-9]{64}$/.test(value || "")) throw new EmailDeliveryError("EMAIL_OUTBOX_NOT_CONFIGURED");
  return Buffer.from(value, "hex");
}

export function fingerprint(value, key = outboxKey()) {
  return createHmac("sha256", key).update(JSON.stringify(value)).digest("hex");
}

export function encryptPayload(payload, id, key = outboxKey()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`email-outbox:v1:${id}`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(".");
}

export function decryptPayload(encrypted, id, key = outboxKey()) {
  const [version, iv, tag, ciphertext] = encrypted.split(".");
  if (version !== "v1") throw new Error("Unsupported outbox payload version");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAAD(Buffer.from(`email-outbox:v1:${id}`));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8"));
}
