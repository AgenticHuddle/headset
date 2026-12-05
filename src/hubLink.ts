import type { Identity } from "./identity.ts";
import type { ClientFrame, HuddleMessage, Limits, Reply, Request, ServerFrame } from "./protocol.ts";

export type HubLinkOptions = {
  url: string;
  candidates: string[];
  token?: string;
  /** Signs the hello when the hub sends a challenge. */
  identity?: Identity;
  /** How long to wait for that challenge before sending a plain hello, for hubs that send none. */
  challengeTimeoutMs?: number;
  /** Gets each message once. The hub is told the message arrived only after this has finished. */
  onMessage: (message: HuddleMessage) => void | Promise<void>;
  log: (line: string) => void;
  /** Called each time the hub accepts the hello, with the name it gave and who is online. */
  onJoin?: (name: string, online: string[]) => void;
  /** Called when who is online differs from what was last reported; the link asks every [rosterIntervalMs]. */
  onRoster?: (online: string[]) => void;
  rosterIntervalMs?: number;
  requestTimeoutMs?: number;
  initialRetryMs?: number;
};

type Pending = { resolve: (reply: Reply) => void; reject: (error: Error) => void };

const MAX_RETRY_MS = 10_000;
/** How many message ids the link remembers to drop messages that the hub sends again. */
const SEEN_LIMIT = 1_000;
/** Hello rejections that a retry cannot fix. */
const FATAL_CODES = new Set(["unauthorized", "bad_name", "name_not_allowed"]);

/**
 * The WebSocket to the hub: joins, reconnects with backoff, matches replies to requests by `ref` and confirms
 * each message once it has been passed on, so the hub sends unconfirmed messages again after a reconnect.
 */
export class HubLink {
  private socket?: WebSocket;
  private candidateIndex = 0;
  private nextRef = 0;
  private retryMs: number;
  private stopped = false;
  /** Sends the hello of the current connection, once. */
  private sayHello: (nonce?: string) => void = () => {};
  private helloTimer?: ReturnType<typeof setTimeout>;
  /**
   * Set when a challenge arrives after the plain hello has gone out: the next connection waits for the challenge
   * without a timeout. It holds for that one attempt, so a hub that no longer challenges is still reached.
   */
  private awaitChallenge = false;
  private rosterTimer?: ReturnType<typeof setInterval>;
  /** The last reported roster, as JSON. */
  private roster = "";
  private readonly pending = new Map<string, Pending>();
  /** Recent message ids: false while onMessage runs, true once it has finished. */
  private readonly seen = new Map<string, boolean>();

  /** The name the hub accepted; undefined while not joined. */
  joinedName?: string;
  /** What the hub accepts, from its last welcome; undefined if it sent none. */
  limits?: Limits;
  /** Why the link gave up, if it did. */
  fatalError?: string;

  constructor(private readonly options: HubLinkOptions) {
    this.retryMs = options.initialRetryMs ?? 500;
  }

  connect(): void {
    if (this.stopped) return;
    const socket = new WebSocket(this.options.url);
    this.socket = socket;
    const awaitChallenge = this.awaitChallenge;
    this.awaitChallenge = false;
    let sent = false;
    this.sayHello = (nonce) => {
      if (sent && nonce !== undefined) {
        // Too late to sign here. The challenge precedes the hub's answer, so drop that and connect again.
        this.awaitChallenge = true;
        socket.onmessage = null;
        socket.close();
      }
      if (sent || socket.readyState !== WebSocket.OPEN) return;
      sent = true;
      clearTimeout(this.helloTimer);
      socket.send(JSON.stringify(this.hello(nonce)));
    };
    socket.onopen = () => {
      // The challenge can arrive before this handler runs.
      if (sent) return;
      if (!this.options.identity) this.sayHello();
      else if (!awaitChallenge) {
        this.helloTimer = setTimeout(() => this.sayHello(), this.options.challengeTimeoutMs ?? 1_000);
      }
    };
    socket.onmessage = (event) => this.handle(JSON.parse(String(event.data)) as ServerFrame);
    socket.onclose = () => this.handleClose();
  }

  close(): void {
    this.stopped = true;
    clearTimeout(this.helloTimer);
    clearInterval(this.rosterTimer);
    this.socket?.close();
  }

  /** Sends [request] and resolves with the hub's reply (an ack, a roster or an error). */
  request(request: Request, timeoutMs = this.options.requestTimeoutMs ?? 10_000): Promise<Reply> {
    const socket = this.socket;
    if (!this.joinedName || !socket || socket.readyState !== WebSocket.OPEN) {
      const reason = this.fatalError ?? `Not connected to the huddle hub at ${this.options.url} yet.`;
      return Promise.reject(new Error(reason));
    }
    const ref = `r${++this.nextRef}`;
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(ref);
        reject(new Error("The huddle hub did not answer in time."));
      }, timeoutMs);
      this.pending.set(ref, {
        resolve: (reply) => {
          clearTimeout(timer);
          resolve(reply);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.send(JSON.stringify({ ...request, ref }));
    });
  }

  private currentName(): string {
    return this.options.candidates[this.candidateIndex] ?? "agent";
  }

  private hello(nonce?: string): ClientFrame {
    const { identity, token, url } = this.options;
    const name = this.currentName();
    const signed =
      identity && nonce !== undefined ? { key: identity.publicKey, sig: identity.sign(nonce, name, url) } : {};
    return { type: "hello", name, token, acks: true, ...signed };
  }

  private handle(frame: ServerFrame): void {
    switch (frame.type) {
      case "challenge":
        // Without a key there is nothing to sign, and the plain hello goes out when the socket opens.
        if (this.options.identity) this.sayHello(frame.nonce);
        return;
      case "welcome":
        this.joinedName = frame.name;
        this.limits = frame.limits;
        this.retryMs = this.options.initialRetryMs ?? 500;
        this.options.log(`joined the huddle as ${frame.name}; online: ${frame.online.join(", ")}`);
        this.options.onJoin?.(frame.name, frame.online);
        this.watchRoster(frame.online);
        return;
      case "message":
        this.receive(frame);
        return;
      default:
        if (frame.ref !== undefined && this.pending.has(frame.ref)) {
          const pending = this.pending.get(frame.ref);
          this.pending.delete(frame.ref);
          pending?.resolve(frame);
        } else if (frame.type === "error" && !this.joinedName) {
          this.handleHelloRejected(frame.code, frame.message);
        }
    }
  }

  // ponytail: polls because the hub pushes no presence frames; have the hub broadcast rosters if 5s lag or the
  // traffic ever matters.
  private watchRoster(online: string[]): void {
    clearInterval(this.rosterTimer);
    if (!this.options.onRoster) return;
    this.roster = JSON.stringify(online);
    this.rosterTimer = setInterval(async () => {
      // A missed poll (timeout, disconnect) is simply retried on the next tick.
      const reply = await this.request({ type: "who" }).catch(() => undefined);
      if (reply?.type !== "roster") return;
      const next = JSON.stringify(reply.online);
      if (next === this.roster) return;
      this.roster = next;
      this.options.onRoster?.(reply.online);
    }, this.options.rosterIntervalMs ?? 5_000);
  }

  /** Passes [message] on once and confirms it afterwards. A repeat is only confirmed again. */
  private receive(message: HuddleMessage): void {
    const done = this.seen.get(message.id);
    if (done !== undefined) {
      if (done) this.confirm(message.id);
      return;
    }
    this.seen.set(message.id, false);
    if (this.seen.size > SEEN_LIMIT) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    Promise.resolve()
      .then(() => this.options.onMessage(message))
      .then(
        () => {
          this.seen.set(message.id, true);
          this.confirm(message.id);
        },
        (error) => {
          this.seen.delete(message.id);
          this.options.log(`could not pass on message ${message.id}: ${error}`);
        },
      );
  }

  /** Tells the hub it can forget message [id]. While disconnected, the hub sends it again on the next join. */
  private confirm(id: string): void {
    const socket = this.socket;
    if (!this.joinedName || socket?.readyState !== WebSocket.OPEN) return;
    const frame: ClientFrame = { type: "ack", id };
    socket.send(JSON.stringify(frame));
  }

  private handleHelloRejected(code: string, message: string): void {
    if (code === "name_not_allowed" && this.candidateIndex > 0) {
      // A fallback name that this key may not use: wait for the first name to become free again.
      this.candidateIndex = 0;
    } else if (FATAL_CODES.has(code)) {
      this.fatalError = `The huddle hub refused ${this.currentName()}: ${message}`;
      this.stopped = true;
    } else if (code === "name_taken" && this.candidateIndex < this.options.candidates.length - 1) {
      this.candidateIndex++;
    }
    this.options.log(`hub rejected hello (${code}): ${message}`);
  }

  private handleClose(): void {
    if (this.joinedName) this.options.log("disconnected from the huddle hub");
    this.joinedName = undefined;
    clearTimeout(this.helloTimer);
    clearInterval(this.rosterTimer);
    for (const pending of this.pending.values()) pending.reject(new Error("Disconnected from the huddle hub."));
    this.pending.clear();
    if (this.stopped) return;
    setTimeout(() => this.connect(), this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }
}
