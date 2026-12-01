import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** This machine user's key pair, as the hub sees it. */
export type Identity = {
  /** `ed25519:<base64 of the raw 32 byte key>`, the form the hub's registry holds. */
  publicKey: string;
  sign: (nonce: string, name: string, url: string) => string;
};

/** HUDDLE_KEY_FILE, or `~/.config/huddle/id_ed25519`. */
export function keyFile(env: Record<string, string | undefined>): string {
  return env.HUDDLE_KEY_FILE?.trim() || join(homedir(), ".config", "huddle", "id_ed25519");
}

/** Reads the private key at [path], creating it on first use. Throws rather than replace a file it cannot read. */
export function loadIdentity(path: string, link: typeof linkSync = linkSync): Identity {
  if (!existsSync(path)) createKey(path, link);
  const privateKey = createPrivateKey(readFileSync(path));
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error(`${path} is not an Ed25519 key`);
  // The raw key is the last 32 bytes of the SPKI encoding.
  const raw = createPublicKey(privateKey).export({ type: "spki", format: "der" }).subarray(-32);
  return {
    publicKey: `ed25519:${raw.toString("base64")}`,
    sign: (nonce, name, url) =>
      sign(null, Buffer.from(`huddle-hello-v1\n${nonce}\n${name}\n${url}`), privateKey).toString("base64"),
  };
}

// Sessions can start at the same time. The key is written aside and linked into place, which fails if another
// session got there first, so every session ends up reading the same complete file.
function createKey(path: string, link: typeof linkSync): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.tmp`;
  const pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
  writeFileSync(temp, pem, { mode: 0o600 });
  try {
    link(temp, path);
  } catch {
    // ponytail: without hard links (exFAT, some network drives) an exclusive create still never replaces a key,
    // but a session starting in the same instant can read it half written and joins unsigned that once.
    if (!existsSync(path)) writeFileSync(path, pem, { flag: "wx", mode: 0o600 });
  } finally {
    rmSync(temp, { force: true });
  }
}
