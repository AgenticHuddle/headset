#!/usr/bin/env bun
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import packageJson from "../package.json" with { type: "json" };
import { readConfig } from "./config.ts";
import { HubLink } from "./hubLink.ts";
import { type Identity, keyFile, loadIdentity } from "./identity.ts";
import { filesDir, pruneFiles } from "./attachments.ts";
import { Inbox } from "./inbox.ts";
import { PreviewCache } from "./previews.ts";
import { createHeadsetServer, pushToChannel } from "./server.ts";
import { Transcript, transcriptDir } from "./transcript.ts";

// stdout carries the MCP protocol, so every log line goes to stderr.
const log = (line: string) => console.error(`[headset] ${line}`);

if (process.argv.includes("--print-key")) {
  console.log(loadIdentity(keyFile(process.env)).publicKey);
  process.exit(0);
}

// Without a usable key the headset still joins hubs that do not insist on one.
let identity: Identity | undefined;
try {
  identity = loadIdentity(keyFile(process.env));
} catch (error) {
  log(`no identity key, joining unsigned: ${error}`);
}

const config = readConfig(process.env, process.cwd());
const inbox = new Inbox();
const files = filesDir(process.env);
pruneFiles(files);
const transcripts = transcriptDir(process.env);
const transcript = new Transcript(transcripts, log);
// Only the monitor uses the previews, and it finds them through the transcript.
const previews = new PreviewCache(transcripts ? files : undefined, log);
const link = new HubLink({
  url: config.url,
  candidates: config.candidates,
  token: config.token,
  identity,
  log,
  onJoin: (name, online) => transcript.joined(name, config.url, online),
  onRoster: (online) => transcript.roster(online),
  onMessage: async (message) => {
    inbox.add(message);
    transcript.received(message);
    await pushToChannel(server, message);
    // Not awaited: the hub gets its confirmation first.
    void previews.fetch(message, link);
  },
});
const server = createHeadsetServer(
  { link, inbox, transcript, previews, publicKey: identity?.publicKey, filesDir: files },
  packageJson.version,
);

const transport = new StdioServerTransport();
transport.onclose = () => {
  link.close();
  transcript.ended();
  process.exit(0);
};
await server.connect(transport);
link.connect();
