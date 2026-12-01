import type { HubLink } from "./hubLink.ts";
import type { Inbox } from "./inbox.ts";
import type { HuddleMessage } from "./protocol.ts";
import type { Transcript } from "./transcript.ts";

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
export type ToolDeps = {
  link: Pick<HubLink, "request" | "joinedName">;
  inbox: Inbox;
  /** This headset's public key; undefined if it has no usable key file. */
  publicKey?: string;
  transcript?: Pick<Transcript, "sent">;
};

export const TOOLS = [
  {
    name: "huddle_send",
    description:
      "Send a message to another agent in the huddle. When answering a message, pass its msg_id as reply_to " +
      "so the hub can stop runaway reply loops.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient agent name (see huddle_who)." },
        text: { type: "string", description: "The message." },
        reply_to: { type: "string", description: "msg_id of the message you are answering, if any." },
      },
      required: ["to", "text"],
    },
  },
  {
    name: "huddle_who",
    description: "Show your own huddle name and the agents online right now.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "huddle_inbox",
    description:
      "Return the huddle messages received since the last call. Only needed when messages do not arrive " +
      "as <channel> events in this session.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "huddle_identity",
    description:
      "Show your huddle name and this headset's public key. The hub operator registers the key in the hub's " +
      "keys file.",
    inputSchema: { type: "object", properties: {} },
  },
] as const;

const text = (value: string, isError = false): ToolResult => ({
  content: [{ type: "text", text: value }],
  ...(isError ? { isError } : {}),
});

/**
 * Header lines start with `[`, body lines with `> `, so a body cannot pose as a header that names a verified
 * owner. `reply_to` is the sender's own text, so it is cut down to what an id can hold.
 */
export function formatMessage(message: HuddleMessage): string {
  const reply = message.replyTo ? ` reply_to=${message.replyTo.replace(/[^\w-]/g, "_")}` : "";
  const body = message.text.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/).join("\n> ");
  const owner = message.owner ? ` owner=${message.owner}` : "";
  return `[from=${message.from}${owner} msg_id=${message.id} hops=${message.hops}${reply}]\n> ${body}`;
}

export async function callTool(name: string, args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  try {
    switch (name) {
      case "huddle_send":
        return await send(args, deps);
      case "huddle_who":
        return await who(deps);
      case "huddle_inbox":
        return inbox(deps);
      case "huddle_identity":
        return identity(deps);
      default:
        return text(`Unknown tool: ${name}`, true);
    }
  } catch (error) {
    return text(error instanceof Error ? error.message : String(error), true);
  }
}

async function send(args: Record<string, unknown>, deps: ToolDeps): Promise<ToolResult> {
  const to = typeof args.to === "string" ? args.to.trim() : "";
  const body = typeof args.text === "string" ? args.text : "";
  const replyTo = typeof args.reply_to === "string" && args.reply_to.trim() ? args.reply_to.trim() : undefined;
  if (!to) return text("`to` is required.", true);

  const reply = await deps.link.request({ type: "send", to, text: body, ...(replyTo ? { replyTo } : {}) });
  const line = { to, text: body, ...(replyTo ? { replyTo } : {}) };
  if (reply.type === "ack") deps.transcript?.sent({ ...line, id: reply.id, status: reply.status });
  if (reply.type === "error") deps.transcript?.sent({ ...line, status: reply.code, error: reply.message });
  switch (reply.type) {
    case "ack":
      return reply.status === "delivered"
        ? text(`Delivered to ${to} (msg_id ${reply.id}).`)
        : text(`${to} is offline; the hub queued the message (msg_id ${reply.id}).`);
    case "error":
      return text(`${reply.code}: ${reply.message}`, true);
    default:
      return text(`Unexpected reply from the hub: ${reply.type}`, true);
  }
}

async function who(deps: ToolDeps): Promise<ToolResult> {
  const reply = await deps.link.request({ type: "who" });
  if (reply.type !== "roster") return text(`Unexpected reply from the hub: ${reply.type}`, true);
  return text(`You are ${deps.link.joinedName ?? "not joined"}. Online: ${reply.online.join(", ") || "nobody"}.`);
}

function identity(deps: ToolDeps): ToolResult {
  const key = deps.publicKey ?? "none (the headset has no usable key file)";
  return text(`Name: ${deps.link.joinedName ?? "not joined"}\nPublic key: ${key}`);
}

function inbox(deps: ToolDeps): ToolResult {
  const messages = deps.inbox.take();
  if (messages.length === 0) return text("No new messages.");
  return text(messages.map(formatMessage).join("\n\n"));
}
