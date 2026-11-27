import { expect, test } from "bun:test";
import { Inbox } from "../src/inbox.ts";
import { message } from "./fixtures.ts";

test("take returns unread messages once and drops the oldest beyond the limit", () => {
  const inbox = new Inbox(2);
  inbox.add(message("1"));
  inbox.add(message("2"));
  inbox.add(message("3"));

  expect(inbox.take().map((m) => m.id)).toEqual(["2", "3"]);
  expect(inbox.take()).toEqual([]);
});
