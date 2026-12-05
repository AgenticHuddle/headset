import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filesDir, pruneFiles, saveFile } from "../src/attachments.ts";

const data = Buffer.from("hello").toString("base64");

test("a file is saved under its message id", () => {
  const dir = mkdtempSync(join(tmpdir(), "files-"));

  const path = saveFile(dir, "m1", "notes.md", data);

  expect(path).toBe(join(dir, "m1", "notes.md"));
  expect(readFileSync(path, "utf8")).toBe("hello");
});

test("a name that could leave the folder, a device name or an odd id writes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "files-"));

  expect(() => saveFile(dir, "m2", "../evil.txt", data)).toThrow();
  expect(() => saveFile(dir, "m3", "con.txt", data)).toThrow();
  expect(() => saveFile(dir, "../m4", "a.txt", data)).toThrow();
  expect(existsSync(join(dir, "m2"))).toBe(false);
});

test("folders older than a week are pruned, and a missing folder is fine", () => {
  const dir = mkdtempSync(join(tmpdir(), "files-"));
  mkdirSync(join(dir, "old"));
  mkdirSync(join(dir, "new"));
  utimesSync(join(dir, "old"), new Date("2026-11-01"), new Date("2026-11-01"));

  pruneFiles(dir, new Date("2026-11-29").getTime());
  pruneFiles(join(dir, "missing"));

  expect([existsSync(join(dir, "old")), existsSync(join(dir, "new"))]).toEqual([false, true]);
  expect(filesDir({ HUDDLE_FILES_DIR: " /x " })).toBe("/x");
  expect(filesDir({})).toContain(".agentichuddle");
});
