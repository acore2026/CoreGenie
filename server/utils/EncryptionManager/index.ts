import crypto from "node:crypto";
import { dumpENV } from "../helpers/updateENV.ts";

// Class that is used to arbitrarily encrypt/decrypt string data via a persistent passphrase/salt that
// is either user defined or is created and saved to the ENV on creation.
class EncryptionManager {
  readonly key: Buffer;
  readonly xPayload: string;
  readonly algorithm: string;
  readonly separator: string;

  constructor({
    key = null,
    salt = null,
  }: { key?: string | null; salt?: string | null } = {}) {
    const pair = this.#loadOrCreateKeySalt(key, salt);
    this.key = crypto.scryptSync(pair.key, pair.salt, 32);
    this.algorithm = "aes-256-cbc";
    this.separator = ":";

    // Used to send key to collector process to be able to decrypt data since they do not share ENVs
    // this value should use the CommunicationKey.encrypt process before sending anywhere outside the
    // server process so it is never sent in its raw format.
    this.xPayload = this.key.toString("base64");
  }

  log(text: unknown, ...args: unknown[]) {
    console.log(`\x1b[36m[EncryptionManager]\x1b[0m ${text}`, ...args);
  }

  #loadOrCreateKeySalt(key: string | null, salt: string | null) {
    if (key && salt) {
      this.log(
        "Pre-assigned key & salt for encrypting arbitrary data was used."
      );
      return { key, salt };
    }

    if (!process.env.SIG_KEY || !process.env.SIG_SALT) {
      this.log("Self-assigning key & salt for encrypting arbitrary data.");
      process.env.SIG_KEY = crypto.randomBytes(32).toString("hex");
      process.env.SIG_SALT = crypto.randomBytes(32).toString("hex");
      dumpENV();
    } else
      this.log("Loaded existing key & salt for encrypting arbitrary data.");

    return { key: process.env.SIG_KEY, salt: process.env.SIG_SALT };
  }

  encrypt(plainTextString: string | null = null) {
    try {
      if (!plainTextString)
        throw new Error("Empty string is not valid for this method.");
      const iv = crypto.randomBytes(16);
      const cipher = crypto.createCipheriv(this.algorithm, this.key, iv);
      const encrypted = cipher.update(plainTextString, "utf8", "hex");
      return [
        encrypted + cipher.final("hex"),
        Buffer.from(iv).toString("hex"),
      ].join(this.separator);
    } catch (e) {
      this.log(e);
      return null;
    }
  }

  decrypt(encryptedString: string) {
    try {
      const [encrypted, iv] = encryptedString.split(this.separator);
      if (!iv) throw new Error("IV not found");
      const decipher = crypto.createDecipheriv(
        this.algorithm,
        this.key,
        Buffer.from(iv, "hex")
      );
      return decipher.update(encrypted, "hex", "utf8") + decipher.final("utf8");
    } catch (e) {
      this.log(e);
      return null;
    }
  }
}

export { EncryptionManager };
