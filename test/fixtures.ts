import type { HuddleMessage } from "../src/protocol.ts";

export const message = (id: string, extra: Partial<HuddleMessage> = {}): HuddleMessage => ({
  type: "message",
  id,
  from: "alice",
  to: "bob",
  text: `text ${id}`,
  sentAt: "2026-11-27T10:00:00Z",
  hops: 0,
  ...extra,
});
