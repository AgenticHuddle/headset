#!/usr/bin/env bun
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import packageJson from "../package.json" with { type: "json" };
import { readConfig } from "./config.ts";
import { HubLink } from "./hubLink.ts";
import { Inbox } from "./inbox.ts";
import { createHeadsetServer, pushToChannel } from "./server.ts";

// stdout carries the MCP protocol, so every log line goes to stderr.
const log = (line: string) => console.error(`[headset] ${line}`);

const config = readConfig(process.env, process.cwd());
const inbox = new Inbox();
const link = new HubLink({
  url: config.url,
  candidates: config.candidates,
  token: config.token,
  log,
  onMessage: (message) => {
    inbox.add(message);
    pushToChannel(server, message).catch((error) => log(`channel push failed: ${error}`));
  },
});
const server = createHeadsetServer({ link, inbox }, packageJson.version);

const transport = new StdioServerTransport();
transport.onclose = () => {
  link.close();
  process.exit(0);
};
await server.connect(transport);
link.connect();
