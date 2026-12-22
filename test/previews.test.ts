import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Inbox } from "../src/inbox.ts";
import { MAX_PREVIEW_BYTES, PreviewCache } from "../src/previews.ts";
import type { Reply, Request } from "../src/protocol.ts";
import { callTool } from "../src/tools.ts";
import { message } from "./fixtures.ts";

const data = Buffer.from("hello").toString("base64");
const tempDir = () => mkdtempSync(join(tmpdir(), "previews-"));

function hub(answer: () => Reply | Error) {
  const asked: Request[] = [];
  return {
    asked,
    request: async (request: Request) => {
      asked.push(request);
      const reply = answer();
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

test("a received text file is fetched and saved whole under its message id", async () => {
  const dir = tempDir();
  const link = hub(() => ({ type: "file", id: "m1", name: "a.md", data }));

  await new PreviewCache(dir, () => {}).fetch(message("m1", { file: { name: "a.md", size: 5 } }), link);

  expect(link.asked).toEqual([{ type: "fetch", id: "m1" }]);
  expect(readdirSync(join(dir, "m1"))).toEqual(["a.md"]);
  expect(readFileSync(join(dir, "m1", "a.md"), "utf8")).toBe("hello");
});

test("messages without a file, other types and large files are not fetched, and nothing is when it is off", async () => {
  const dir = tempDir();
  const link = hub(() => new Error("unreachable"));
  const cache = new PreviewCache(dir, () => {});

  await cache.fetch(message("m1"), link);
  await cache.fetch(message("m2", { file: { name: "a.png", size: 5 } }), link);
  await cache.fetch(message("m3", { file: { name: "a.txt", size: MAX_PREVIEW_BYTES + 1 } }), link);
  await new PreviewCache(undefined, () => {}).fetch(message("m4", { file: { name: "a.txt", size: 5 } }), link);

  expect(link.asked).toEqual([]);
  expect(readdirSync(dir)).toEqual([]);
});

test("a failed fetch, a hub error and a hostile name are logged and never thrown", async () => {
  const dir = tempDir();
  const logged: string[] = [];
  const cache = new PreviewCache(dir, (line) => logged.push(line));
  const file = { name: "a.md", size: 5 };

  await cache.fetch(message("m1", { file }), hub(() => new Error("Disconnected.")));
  await cache.fetch(message("m2", { file }), hub(() => ({ type: "error", code: "no_file", message: "Expired." })));
  await cache.fetch(message("m3", { file }), hub(() => ({ type: "file", id: "m3", name: "../x.md", data })));

  expect(logged).toHaveLength(3);
  expect(logged[0]).toContain("Disconnected.");
  expect(logged[1]).toContain("no_file");
  expect(readdirSync(dir)).toEqual([]);
});

test("huddle_send keeps a copy of a text file that the hub accepted, and none of a refused one", async () => {
  const dir = tempDir();
  const path = join(tempDir(), "notes.md");
  writeFileSync(path, "hello");
  const limits = { maxTextLength: 10, maxFileBytes: 100, fileExtensions: ["md"] };
  const sent: unknown[] = [];
  const send = (reply: Reply) =>
    callTool("huddle_send", { to: "alice", file: path }, {
      link: { ...hub(() => reply), joinedName: "bob", limits },
      inbox: new Inbox(),
      previews: new PreviewCache(dir, () => {}),
      transcript: { sent: (line) => sent.push(line) },
    });

  await send({ type: "error", code: "bad_file", message: "No." });
  expect(readdirSync(dir)).toEqual([]);

  await send({ type: "ack", id: "m9", status: "queued" });
  expect(existsSync(join(dir, "m9", "notes.md"))).toBe(true);
  expect(sent[1]).toMatchObject({ id: "m9", file: "notes.md", fileSize: 5 });
});
