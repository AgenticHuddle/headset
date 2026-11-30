import { afterEach, expect, test } from "bun:test";
import type { Server, ServerWebSocket } from "bun";
import { HubLink } from "../src/hubLink.ts";
import type { ClientFrame, HuddleMessage, ServerFrame } from "../src/protocol.ts";

type FakeHub = {
  server: Server<undefined>;
  url: string;
  hellos: string[];
  acks: (boolean | undefined)[];
  sockets: ServerWebSocket<undefined>[];
};

let hub: FakeHub | undefined;
const links: HubLink[] = [];

/** A stand-in hub: [onFrame] answers each frame; a hello for a name in [taken] or [refused] is rejected. */
function fakeHub(
  options: { taken?: string[]; refused?: string; onFrame?: (frame: ClientFrame) => ServerFrame | undefined } = {},
): FakeHub {
  const hellos: string[] = [];
  const acks: (boolean | undefined)[] = [];
  const sockets: ServerWebSocket<undefined>[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: (request, srv) => (srv.upgrade(request, { data: undefined }) ? undefined : new Response("no")),
    websocket: {
      open: (ws) => {
        sockets.push(ws);
      },
      message: (ws, raw) => {
        const frame = JSON.parse(String(raw)) as ClientFrame;
        const reply = (value: ServerFrame) => ws.send(JSON.stringify(value));
        if (frame.type === "hello") {
          hellos.push(frame.name);
          acks.push(frame.acks);
          if (options.refused) {
            reply({ type: "error", code: options.refused, message: "nope" });
            ws.close();
          } else if (options.taken?.includes(frame.name)) {
            reply({ type: "error", code: "name_taken", message: "taken" });
            ws.close();
          } else {
            reply({ type: "welcome", name: frame.name, online: [frame.name] });
          }
          return;
        }
        const answer = options.onFrame?.(frame);
        if (answer) reply(answer);
      },
    },
  });
  hub = { server, url: `ws://127.0.0.1:${server.port}/huddle`, hellos, acks, sockets };
  return hub;
}

function link(url: string, candidates: string[], onMessage: (m: HuddleMessage) => void = () => {}) {
  const created = new HubLink({ url, candidates, onMessage, log: () => {}, initialRetryMs: 10, requestTimeoutMs: 200 });
  links.push(created);
  return created;
}

async function until(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for condition");
    await Bun.sleep(5);
  }
}

afterEach(() => {
  for (const l of links.splice(0)) l.close();
  hub?.server.stop(true);
  hub = undefined;
});

test("joins, matches replies to requests by ref and passes messages on", async () => {
  const { url, sockets } = fakeHub({
    onFrame: (frame) =>
      frame.type === "send" ? { type: "ack", id: "m1", status: "delivered", ref: frame.ref } : undefined,
  });
  const received: HuddleMessage[] = [];
  const l = link(url, ["bob"], (m) => received.push(m));

  l.connect();
  await until(() => l.joinedName === "bob");
  const reply = await l.request({ type: "send", to: "alice", text: "hi" });
  sockets[0]?.send(JSON.stringify({ type: "message", id: "m2", from: "alice", to: "bob", text: "yo", sentAt: "t", hops: 0 }));
  await until(() => received.length === 1);

  expect(reply).toEqual({ type: "ack", id: "m1", status: "delivered", ref: "r1" });
  expect(received[0]?.text).toBe("yo");
});

test("asks for acks and confirms a message only after it was passed on, and only passes it on once", async () => {
  const frames: ClientFrame[] = [];
  const { url, sockets, acks } = fakeHub({
    onFrame: (frame) => {
      frames.push(frame);
      return undefined;
    },
  });
  const received: HuddleMessage[] = [];
  let finish = () => {};
  const l = link(url, ["bob"], (m) => {
    received.push(m);
    return new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  const deliver = () =>
    sockets[0]?.send(JSON.stringify({ type: "message", id: "m1", from: "alice", to: "bob", text: "yo", sentAt: "t", hops: 0 }));

  l.connect();
  await until(() => l.joinedName === "bob");
  deliver();
  await until(() => received.length === 1);
  deliver();
  await Bun.sleep(30);
  const beforeFinish = frames.length;
  finish();
  await until(() => frames.length === 1);
  deliver();
  await until(() => frames.length === 2);

  expect(acks).toEqual([true]);
  expect(beforeFinish).toBe(0);
  expect(received).toHaveLength(1);
  expect(frames).toEqual([
    { type: "ack", id: "m1" },
    { type: "ack", id: "m1" },
  ]);
});

test("does not confirm a message it could not pass on and passes it on when it comes again", async () => {
  const frames: ClientFrame[] = [];
  const { url, sockets } = fakeHub({
    onFrame: (frame) => {
      frames.push(frame);
      return undefined;
    },
  });
  let attempts = 0;
  const l = link(url, ["bob"], () => {
    attempts++;
    if (attempts === 1) throw new Error("stdio closed");
  });
  const deliver = () =>
    sockets[0]?.send(JSON.stringify({ type: "message", id: "m1", from: "alice", to: "bob", text: "yo", sentAt: "t", hops: 0 }));

  l.connect();
  await until(() => l.joinedName === "bob");
  deliver();
  await until(() => attempts === 1);
  await Bun.sleep(30);
  const afterFailure = frames.length;
  deliver();
  await until(() => frames.length === 1);

  expect(afterFailure).toBe(0);
  expect(attempts).toBe(2);
});

test("reports who is online only when it changes after joining", async () => {
  let online = ["bob"];
  let asked = 0;
  const { url } = fakeHub({
    onFrame: (frame) => {
      if (frame.type !== "who") return undefined;
      asked++;
      return { type: "roster", online, ref: frame.ref };
    },
  });
  const rosters: string[][] = [];
  const l = new HubLink({
    url,
    candidates: ["bob"],
    onMessage: () => {},
    onRoster: (names) => rosters.push(names),
    rosterIntervalMs: 10,
    log: () => {},
  });
  links.push(l);

  l.connect();
  await until(() => asked >= 2);
  const unchanged = rosters.length;
  online = ["alice", "bob"];
  await until(() => rosters.length === 1);
  online = ["bob"];
  await until(() => rosters.length === 2);

  expect(unchanged).toBe(0);
  expect(rosters).toEqual([["alice", "bob"], ["bob"]]);
});

test("moves to the next candidate name when the hub says the name is taken", async () => {
  const { url, hellos } = fakeHub({ taken: ["billing-api"] });
  const l = link(url, ["billing-api", "billing-api-2"]);

  l.connect();
  await until(() => l.joinedName === "billing-api-2");

  expect(hellos).toEqual(["billing-api", "billing-api-2"]);
});

test("gives up on a refused token and reports why on every request", async () => {
  const { url, hellos } = fakeHub({ refused: "unauthorized" });
  const l = link(url, ["bob"]);

  l.connect();
  await until(() => l.fatalError !== undefined);
  await Bun.sleep(50);

  expect(hellos).toEqual(["bob"]);
  expect(l.request({ type: "who" })).rejects.toThrow("refused bob");
});

test("rejects requests while disconnected, on timeout and when the connection drops", async () => {
  const { url, sockets } = fakeHub();
  const l = link(url, ["bob"]);

  expect(l.request({ type: "who" })).rejects.toThrow("Not connected");
  l.connect();
  await until(() => l.joinedName === "bob");
  const timedOut = l.request({ type: "who" });
  expect(timedOut).rejects.toThrow("did not answer");
  await timedOut.catch(() => {});

  const dropped = l.request({ type: "who" });
  sockets[0]?.close();
  expect(dropped).rejects.toThrow("Disconnected");
  await dropped.catch(() => {});

  await until(() => sockets.length === 2 && l.joinedName === "bob");
});
