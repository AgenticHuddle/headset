// End-to-end check against a running hub: starts two headsets as real stdio MCP servers ("smoke-alice" and
// "smoke-bob"), sends a message from one to the other and waits for the channel notification, then sends a file
// of 10 MiB, the hub's default limit, which bob downloads twice and alice may not download.
// Usage: bun scripts/smoke.ts   (hub on HUDDLE_URL or ws://127.0.0.1:7350/huddle)
// Set HEADSET_BIN to a compiled executable (dist/headset-…) to test a release build instead of the sources.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

const command = process.env.HEADSET_BIN ?? process.execPath;
const args = process.env.HEADSET_BIN ? [] : [fileURLToPath(new URL("../src/index.ts", import.meta.url))];
const ChannelNotification = z.object({
  method: z.literal("notifications/claude/channel"),
  params: z.object({ content: z.string(), meta: z.record(z.string(), z.string()) }),
});
type Channel = z.infer<typeof ChannelNotification>["params"];
const filesDir = mkdtempSync(join(tmpdir(), "smoke-"));

async function headset(name: string, onChannel: (params: Channel) => void = () => {}): Promise<Client> {
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const transport = new StdioClientTransport({ command, args, env: { ...env, HUDDLE_NAME: name, HUDDLE_FILES_DIR: filesDir } });
  const client = new Client({ name: `smoke-${name}`, version: "0" });
  client.setNotificationHandler(ChannelNotification, (n) => onChannel(n.params));
  await client.connect(transport);
  return client;
}

const text = (result: Awaited<ReturnType<Client["callTool"]>>) =>
  (result.content as { text: string }[]).map((c) => c.text).join("");

async function until<T>(get: () => T | undefined | Promise<T | undefined>, what: string): Promise<T> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const value = await get();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(50);
  }
}

let received: Channel | undefined;
const bob = await headset("smoke-bob", (params) => {
  // The hub can send notices of its own.
  if (params.meta.from === "smoke-alice") received = params;
});
const alice = await headset("smoke-alice");

const who = await until(async () => {
  const result = text(await alice.callTool({ name: "huddle_who", arguments: {} }));
  return result.includes("smoke-bob") ? result : undefined;
}, "both headsets to join");
console.log(who);

console.log(text(await alice.callTool({ name: "huddle_send", arguments: { to: "smoke-bob", text: "ping from alice" } })));
const event = await until(() => received, "the channel notification at bob");
console.log("bob got channel event:", JSON.stringify(event));

const reply = text(
  await bob.callTool({ name: "huddle_send", arguments: { to: "smoke-alice", text: "pong", reply_to: event.meta.msg_id } }),
);
console.log(reply);
console.log(text(await alice.callTool({ name: "huddle_inbox", arguments: {} })));

const sentFile = join(filesDir, "big.txt");
writeFileSync(sentFile, "x".repeat(10 * 1024 * 1024));
received = undefined;
console.log(text(await alice.callTool({ name: "huddle_send", arguments: { to: "smoke-bob", file: sentFile } })));
const fileEvent = await until(() => received, "the file message at bob");
console.log("bob got channel event:", JSON.stringify(fileEvent.meta));
const fileId = fileEvent.meta.msg_id ?? "";
const download = () => bob.callTool({ name: "huddle_download", arguments: { msg_id: fileId } });
const saved = text(await download());
console.log(saved);
const savedPath = join(filesDir, fileId, "big.txt");
if (!readFileSync(savedPath).equals(readFileSync(sentFile))) throw new Error("bob's copy differs");
if ((await download()).isError) throw new Error("a second download failed");
const stranger = await alice.callTool({ name: "huddle_download", arguments: { msg_id: fileId } });
if (!stranger.isError) throw new Error("alice could download bob's file");
console.log("downloaded twice by bob, refused to alice:", text(stranger));

await Promise.all([alice.close(), bob.close()]);
console.log("smoke test passed");
