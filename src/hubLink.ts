import type { ClientFrame, HuddleMessage, Reply, Request, ServerFrame } from "./protocol.ts";

export type HubLinkOptions = {
  url: string;
  candidates: string[];
  token?: string;
  onMessage: (message: HuddleMessage) => void;
  log: (line: string) => void;
  requestTimeoutMs?: number;
  initialRetryMs?: number;
};

type Pending = { resolve: (reply: Reply) => void; reject: (error: Error) => void };

const MAX_RETRY_MS = 10_000;
/** Hello rejections that a retry cannot fix. */
const FATAL_CODES = new Set(["unauthorized", "bad_name"]);

/** The WebSocket to the hub: joins, reconnects with backoff and matches replies to requests by `ref`. */
export class HubLink {
  private socket?: WebSocket;
  private candidateIndex = 0;
  private nextRef = 0;
  private retryMs: number;
  private stopped = false;
  private readonly pending = new Map<string, Pending>();

  /** The name the hub accepted; undefined while not joined. */
  joinedName?: string;
  /** Why the link gave up, if it did. */
  fatalError?: string;

  constructor(private readonly options: HubLinkOptions) {
    this.retryMs = options.initialRetryMs ?? 500;
  }

  connect(): void {
    if (this.stopped) return;
    const socket = new WebSocket(this.options.url);
    this.socket = socket;
    socket.onopen = () => {
      const hello: ClientFrame = { type: "hello", name: this.currentName(), token: this.options.token };
      socket.send(JSON.stringify(hello));
    };
    socket.onmessage = (event) => this.handle(JSON.parse(String(event.data)) as ServerFrame);
    socket.onclose = () => this.handleClose();
  }

  close(): void {
    this.stopped = true;
    this.socket?.close();
  }

  /** Sends [request] and resolves with the hub's reply (an ack, a roster or an error). */
  request(request: Request): Promise<Reply> {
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
      }, this.options.requestTimeoutMs ?? 10_000);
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

  private handle(frame: ServerFrame): void {
    switch (frame.type) {
      case "welcome":
        this.joinedName = frame.name;
        this.retryMs = this.options.initialRetryMs ?? 500;
        this.options.log(`joined the huddle as ${frame.name}; online: ${frame.online.join(", ")}`);
        return;
      case "message":
        this.options.onMessage(frame);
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

  private handleHelloRejected(code: string, message: string): void {
    if (FATAL_CODES.has(code)) {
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
    for (const pending of this.pending.values()) pending.reject(new Error("Disconnected from the huddle hub."));
    this.pending.clear();
    if (this.stopped) return;
    setTimeout(() => this.connect(), this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }
}
