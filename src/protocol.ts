// Wire format shared with the hub (github.com/AgenticHuddle/hub, ClientFrame.kt and ServerFrame.kt):
// one JSON object per WebSocket text frame, discriminated by `type`.

/** With `acks`, the hub keeps each message until the client confirms it with a ConfirmFrame. */
export type HelloFrame = { type: "hello"; name: string; token?: string; acks?: boolean };
export type SendFrame = { type: "send"; to: string; text: string; replyTo?: string; ref: string };
export type WhoFrame = { type: "who"; ref: string };
/** Confirms that the client has message `id`. The hub does not answer it. */
export type ConfirmFrame = { type: "ack"; id: string };
export type ClientFrame = HelloFrame | SendFrame | WhoFrame | ConfirmFrame;

/** A request the client sends; the link adds the `ref`. */
export type Request = Omit<SendFrame, "ref"> | Omit<WhoFrame, "ref">;

export type HuddleMessage = {
  type: "message";
  id: string;
  from: string;
  to: string;
  text: string;
  sentAt: string;
  hops: number;
  replyTo?: string;
};

export type WelcomeFrame = { type: "welcome"; name: string; online: string[] };
export type AckFrame = { type: "ack"; id: string; status: "delivered" | "queued"; ref?: string };
export type RosterFrame = { type: "roster"; online: string[]; ref?: string };
export type ErrorFrame = { type: "error"; code: string; message: string; ref?: string };
export type Reply = AckFrame | RosterFrame | ErrorFrame;
export type ServerFrame = WelcomeFrame | HuddleMessage | Reply;
