import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Downloaded files older than this are deleted when a headset starts. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** The hub's rules (FileRules.kt). Checked again here: the file name becomes a path on this machine. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.[A-Za-z0-9]{1,10}$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** HUDDLE_FILES_DIR, or `~/.agentichuddle/files`. */
export function filesDir(env: Record<string, string | undefined>): string {
  return env.HUDDLE_FILES_DIR?.trim() || join(homedir(), ".agentichuddle", "files");
}

/**
 * Writes a file to `<dir>/<msg_id>/<name>` and returns its path. Throws for a name that is not safe. The file appears
 * there complete, because the monitor app may be waiting for it.
 */
export function saveFile(dir: string, id: string, name: string, base64: string): string {
  if (!FILE_NAME.test(name) || RESERVED.test(name) || !MESSAGE_ID.test(id)) {
    throw new Error("The hub sent a file name that this headset will not write.");
  }
  const folder = join(dir, id);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, name);
  const partial = `${path}.${process.pid}.part`;
  try {
    writeFileSync(partial, Buffer.from(base64, "base64"));
    renameSync(partial, path);
  } finally {
    rmSync(partial, { force: true });
  }
  return path;
}

/** Deletes the folders of downloaded files older than a week. */
export function pruneFiles(dir: string, now = Date.now()): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(dir, name);
    if (now - statSync(path).mtimeMs > KEEP_MS) rmSync(path, { recursive: true, force: true });
  }
}
