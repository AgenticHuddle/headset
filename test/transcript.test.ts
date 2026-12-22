import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Inbox } from "../src/inbox.ts";
import { callTool } from "../src/tools.ts";
import { Transcript, transcriptDir } from "../src/transcript.ts";
import { message } from "./fixtures.ts";

const at = new Date("2026-11-29T12:00:00Z");
const lines = (file: string) =>
  readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

test("writes join, in, out and end lines to <pid>.jsonl and prunes week-old files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "transcript-"));
  const stale = join(dir, "1.jsonl");
  writeFileSync(stale, "{}\n");
  utimesSync(stale, new Date("2026-11-01"), new Date("2026-11-01"));

  const transcript = new Transcript(dir, () => {}, () => at, 42);
  transcript.joined("bob", "ws://hub", ["alice", "bob"]);
  transcript.received(message("m1", { replyTo: "m0", file: { name: "a.md", size: 12 } }));
  const link = { joinedName: "bob", request: async () => ({ type: "error", code: "too_many_hops", message: "no" }) as const };
  await callTool("huddle_send", { to: "alice", text: "hi" }, { link, inbox: new Inbox(), transcript });
  transcript.ended();

  expect(existsSync(stale)).toBe(false);
  const written = lines(join(dir, "42.jsonl"));
  expect(written.map((line) => line.kind)).toEqual(["join", "in", "out", "end"]);
  expect(written[0]).toMatchObject({ name: "bob", url: "ws://hub", online: ["alice", "bob"], at: at.toISOString() });
  expect(written[1]).toMatchObject({ id: "m1", from: "alice", text: "text m1", replyTo: "m0", file: "a.md", fileSize: 12 });
  expect(written[2]).toEqual({ kind: "out", to: "alice", text: "hi", status: "too_many_hops", error: "no", at: at.toISOString() });
});

test("transcriptDir defaults to the home folder and can be turned off", () => {
  expect(transcriptDir({})).toEndWith(join(".agentichuddle", "transcripts"));
  expect(transcriptDir({ HUDDLE_TRANSCRIPT_DIR: " /x " })).toBe("/x");
  expect(transcriptDir({ HUDDLE_TRANSCRIPT_DIR: "off" })).toBeUndefined();
});
