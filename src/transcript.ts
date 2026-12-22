import { appendFileSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HuddleMessage } from "./protocol.ts";

/** Transcripts older than this are deleted when a headset starts. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One line of a transcript file, read by the monitor app (github.com/AgenticHuddle/monitor, Transcript.kt).
 * `join`: the hub accepted [name]. `roster`: who is online changed. `in`: a message arrived. `out`: this agent sent one; [status] is the hub's answer
 * (delivered, queued, or an error code with [error]). [file] is the name of an attached file and [fileSize] its size in bytes. `end`: the session closed.
 */
export type TranscriptLine =
  | { kind: "join"; at: string; pid: number; name: string; url: string; online: string[] }
  | { kind: "roster"; at: string; online: string[] }
  | { kind: "in"; at: string; id: string; from: string; to: string; text: string; hops: number; replyTo?: string; file?: string; fileSize?: number }
  | { kind: "out"; at: string; id?: string; to: string; text: string; replyTo?: string; file?: string; fileSize?: number; status: string; error?: string }
  | { kind: "end"; at: string };

/** A line before it gets its timestamp; distributes Omit over the union so `kind` keeps narrowing. */
type Draft = DropAt<TranscriptLine>;
type DropAt<T> = T extends unknown ? Omit<T, "at"> : never;

/** HUDDLE_TRANSCRIPT_DIR, or `~/.agentichuddle/transcripts`; `off` turns the transcript off. */
export function transcriptDir(env: Record<string, string | undefined>): string | undefined {
  const value = env.HUDDLE_TRANSCRIPT_DIR?.trim();
  if (value === "off") return undefined;
  return value || join(homedir(), ".agentichuddle", "transcripts");
}

/**
 * Appends what this session sends and receives to `<dir>/<pid>.jsonl`, one JSON object per line, so a local viewer
 * can follow it live. Write failures are logged and never get in the way of messaging.
 */
export class Transcript {
  private readonly file?: string;

  constructor(
    dir: string | undefined,
    private readonly log: (line: string) => void,
    private readonly now: () => Date = () => new Date(),
    pid = process.pid,
  ) {
    if (!dir) return;
    try {
      mkdirSync(dir, { recursive: true });
      prune(dir, this.now().getTime());
      this.file = join(dir, `${pid}.jsonl`);
    } catch (error) {
      log(`transcript off: ${error}`);
    }
  }

  joined(name: string, url: string, online: string[]): void {
    this.write({ kind: "join", pid: process.pid, name, url, online });
  }

  roster(online: string[]): void {
    this.write({ kind: "roster", online });
  }

  received(message: HuddleMessage): void {
    const { id, from, to, text, hops, replyTo, file } = message;
    this.write({ kind: "in", id, from, to, text, hops, ...(replyTo ? { replyTo } : {}), ...(file ? { file: file.name, fileSize: file.size } : {}) });
  }

  sent(line: Omit<Extract<TranscriptLine, { kind: "out" }>, "kind" | "at">): void {
    this.write({ kind: "out", ...line });
  }

  ended(): void {
    this.write({ kind: "end" });
  }

  private write(line: Draft): void {
    if (!this.file) return;
    try {
      appendFileSync(this.file, `${JSON.stringify({ ...line, at: this.now().toISOString() })}\n`);
    } catch (error) {
      this.log(`could not write the transcript: ${error}`);
    }
  }
}

function prune(dir: string, now: number): void {
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    const path = join(dir, name);
    if (now - statSync(path).mtimeMs > KEEP_MS) rmSync(path, { force: true });
  }
}
