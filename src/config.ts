import { basename } from "node:path";

export const DEFAULT_URL = "ws://127.0.0.1:7350/huddle";
const MAX_NAME = 32;
const SUFFIXES = 9;

export type HeadsetConfig = {
  url: string;
  /** Names to try in order. A later one is used only when the hub says the earlier one is taken. */
  candidates: string[];
  token?: string;
};

/** Lower-cases [raw] and turns it into a valid hub name (see Router.NAME_PATTERN), or "" if nothing is left. */
export function toAgentName(raw: string, maxLength = MAX_NAME): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+/, "")
    .slice(0, maxLength)
    .replace(/[-_]+$/, "");
}

/**
 * HUDDLE_NAME wins and is used as is. Without it the agent is named after its working folder
 * (`~/code/billing-api` → `billing-api`), with `-2` … `-9` as fallbacks for a second session there.
 */
export function readConfig(env: Record<string, string | undefined>, cwd: string): HeadsetConfig {
  const url = env.HUDDLE_URL?.trim() || DEFAULT_URL;
  const token = env.HUDDLE_TOKEN?.trim() || undefined;
  const explicit = env.HUDDLE_NAME?.trim();
  if (explicit) return { url, token, candidates: [explicit] };

  const base = toAgentName(basename(cwd), MAX_NAME - 2) || "agent";
  const candidates = [base, ...Array.from({ length: SUFFIXES - 1 }, (_, i) => `${base}-${i + 2}`)];
  return { url, token, candidates };
}
