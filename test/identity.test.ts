import { expect, test } from "bun:test";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { keyFile, loadIdentity } from "../src/identity.ts";

const tempKey = () => join(mkdtempSync(join(tmpdir(), "identity-")), "nested", "id_ed25519");

/** Checks a signature the way the hub does: raw key behind the Ed25519 SPKI prefix. */
function verifies(publicKey: string, data: string, signature: string): boolean {
  const raw = Buffer.from(publicKey.replace("ed25519:", ""), "base64");
  const der = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]);
  const key = createPublicKey({ key: der, format: "der", type: "spki" });
  return verify(null, Buffer.from(data), key, Buffer.from(signature, "base64"));
}

test("creates a private key on first use and keeps it afterwards", () => {
  const path = tempKey();

  const first = loadIdentity(path);
  const second = loadIdentity(path);

  expect(first.publicKey).toMatch(/^ed25519:[A-Za-z0-9+/]{43}=$/);
  expect(second.publicKey).toBe(first.publicKey);
  expect(readFileSync(path, "utf8")).toContain("PRIVATE KEY");
  expect(readdirSync(join(path, ".."))).toEqual(["id_ed25519"]);
  if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("signs the nonce, the name and the hub url", () => {
  const identity = loadIdentity(tempKey());

  const signature = identity.sign("n1", "bob", "ws://hub/huddle");

  expect(verifies(identity.publicKey, "huddle-hello-v1\nn1\nbob\nws://hub/huddle", signature)).toBe(true);
});

test("does not replace a key file it cannot read", () => {
  const path = join(mkdtempSync(join(tmpdir(), "identity-")), "id_ed25519");
  writeFileSync(path, "not a key");

  expect(() => loadIdentity(path)).toThrow();
  expect(readFileSync(path, "utf8")).toBe("not a key");
});

test("creates the key on a filesystem without hard links", () => {
  const path = tempKey();
  let tried = 0;
  const noLinks = () => {
    tried++;
    throw Object.assign(new Error("not supported"), { code: "ENOTSUP" });
  };

  const first = loadIdentity(path, noLinks);

  expect(loadIdentity(path, noLinks).publicKey).toBe(first.publicKey);
  expect(tried).toBe(1);
  expect(readdirSync(join(path, ".."))).toEqual(["id_ed25519"]);
});

test("refuses a key that is not Ed25519", () => {
  const path = join(mkdtempSync(join(tmpdir(), "identity-")), "id_ed25519");
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  writeFileSync(path, rsa.export({ type: "pkcs8", format: "pem" }));

  expect(() => loadIdentity(path)).toThrow("not an Ed25519 key");
});

test("keyFile defaults to ~/.config/huddle and HUDDLE_KEY_FILE overrides it", () => {
  expect(keyFile({})).toBe(join(homedir(), ".config", "huddle", "id_ed25519"));
  expect(keyFile({ HUDDLE_KEY_FILE: " /k " })).toBe("/k");
});
