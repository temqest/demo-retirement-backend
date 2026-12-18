import crypto from "crypto";
import { env } from "../config/env";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

export interface EncryptedEnvelope {
  v: number;
  alg: "AES-256-GCM";
  iv: string;
  tag: string;
  ciphertext: string;
}

let activeKeyVersion = 3;

export function setActiveEncryptionKeyVersion(version: number) {
  if (Number.isInteger(version) && version >= 1) {
    activeKeyVersion = version;
  }
}

export function getActiveEncryptionKeyVersion(): number {
  return activeKeyVersion;
}

/**
 * Derives a deterministic 32-byte AES-256 key for a given KMS key version
 * using HKDF-SHA256 from MASTER_ENCRYPTION_KEY.
 */
function deriveKeyForVersion(version: number): Buffer {
  const derived = crypto.hkdfSync(
    "sha256",
    Buffer.from(env.MASTER_ENCRYPTION_KEY, "utf8"),
    Buffer.from("project-retire-kms-salt-v1", "utf8"),
    Buffer.from(`kms-rds-cmk-v${version}`, "utf8"),
    32
  );
  return Buffer.from(derived);
}

export function encryptJson(
  payload: unknown,
  keyVersion: number = activeKeyVersion
): string {
  const key = deriveKeyForVersion(keyVersion);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  const envelope: EncryptedEnvelope = {
    v: keyVersion,
    alg: "AES-256-GCM",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: encrypted.toString("base64"),
  };

  return JSON.stringify(envelope);
}

export function decryptJson<T>(serializedEnvelope: string): T {
  const envelope = JSON.parse(serializedEnvelope) as EncryptedEnvelope;
  if (
    !envelope ||
    envelope.alg !== "AES-256-GCM" ||
    typeof envelope.v !== "number"
  ) {
    throw new Error("Invalid encrypted envelope format");
  }

  const key = deriveKeyForVersion(envelope.v);
  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);

  return JSON.parse(decrypted.toString("utf8")) as T;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}
