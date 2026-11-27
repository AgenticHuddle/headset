import type { HuddleMessage } from "./protocol.ts";

/** Unread messages for sessions that do not get channel events. Drops the oldest beyond [limit]. */
export class Inbox {
  private unread: HuddleMessage[] = [];

  constructor(private readonly limit = 200) {}

  add(message: HuddleMessage): void {
    this.unread.push(message);
    if (this.unread.length > this.limit) this.unread.shift();
  }

  /** Returns every unread message and marks them read. */
  take(): HuddleMessage[] {
    const messages = this.unread;
    this.unread = [];
    return messages;
  }
}
