import { afterEach, expect, test } from "bun:test";
import type { Server } from "bun";
import { HubLink } from "../src/hubLink.ts";
import type { Identity } from "../src/identity.ts";
import type { HelloFrame, ServerFrame } from "../src/protocol.ts";

const identity: Identity = { publicKey: "ed25519:me", sign: (nonce, name, url) => `${nonce}|${name}|${url}` };

let server: Server<undefined> | undefined;
let link: HubLink | undefined;

/**
 * A stand-in hub that challenges after [challengeAfterMs] (never if undefined) and answers each hello. A hello
 * that overtakes the challenge still gets the challenge first, as on a slow network to a real hub.
 */
function hub(options: { challengeAfterMs?: number; answer?: (hello: HelloFrame, count: number) => ServerFrame }) {
  // Like the real hub, drops a connection that sends no hello.
  const waiting = new Map<object, ReturnType<typeof setTimeout>>();
  const hellos: HelloFrame[] = [];
  const challenge = JSON.stringify({ type: "challenge", nonce: "n1" });
  server = Bun.serve({
    port: 0,
    fetch: (request, srv) => (srv.upgrade(request, { data: undefined }) ? undefined : new Response("no")),
    websocket: {
      open: (ws) => {
        waiting.set(ws, setTimeout(() => ws.close(), 150));
        if (options.challengeAfterMs === 0) ws.send(challenge);
        else if (options.challengeAfterMs !== undefined) {
          setTimeout(() => ws.send(challenge), options.challengeAfterMs);
        }
      },
      message: (ws, raw) => {
        clearTimeout(waiting.get(ws));
        const hello = JSON.parse(String(raw)) as HelloFrame;
        hellos.push(hello);
        if (!hello.sig && options.challengeAfterMs) ws.send(challenge);
        const reply = options.answer?.(hello, hellos.length) ?? { type: "welcome", name: hello.name, online: [] };
        ws.send(JSON.stringify(reply));
        if (reply.type === "error") ws.close();
      },
    },
  });
  return { url: `ws://127.0.0.1:${server.port}/huddle`, hellos };
}

function connect(url: string, challengeTimeoutMs = 1_000, candidates = ["bob"]) {
  link = new HubLink({
    url,
    candidates,
    token: "t",
    identity,
    challengeTimeoutMs,
    initialRetryMs: 10,
    onMessage: () => {},
    log: () => {},
  });
  link.connect();
  return link;
}

async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for condition");
    await Bun.sleep(5);
  }
}

afterEach(() => {
  link?.close();
  server?.stop(true);
});

test("answers a challenge with one signed hello that still carries the token", async () => {
  const { url, hellos } = hub({ challengeAfterMs: 0 });

  const l = connect(url, 20);
  await until(() => l.joinedName === "bob");
  await Bun.sleep(40);

  expect(hellos).toEqual([
    { type: "hello", name: "bob", token: "t", acks: true, key: "ed25519:me", sig: `n1|bob|${url}` },
  ]);
});

test("sends a plain hello to a hub that does not challenge", async () => {
  const { url, hellos } = hub({});

  const l = connect(url, 20);
  await until(() => l.joinedName === "bob");

  expect(hellos).toEqual([{ type: "hello", name: "bob", token: "t", acks: true }]);
});

test("retries signed when a hub that challenges refuses a hello sent before the challenge", async () => {
  const { url, hellos } = hub({
    challengeAfterMs: 60,
    answer: (hello) =>
      hello.sig
        ? { type: "welcome", name: hello.name, online: [] }
        : { type: "error", code: "unauthorized", message: "sign" },
  });

  const l = connect(url, 20);
  await until(() => l.joinedName === "bob");

  expect(hellos.map((hello) => hello.sig !== undefined)).toEqual([false, true]);
});

test("signs on a new connection when the challenge arrives after an accepted plain hello", async () => {
  const { url, hellos } = hub({ challengeAfterMs: 60 });

  const l = connect(url, 20);
  await until(() => hellos.some((hello) => hello.sig !== undefined) && l.joinedName === "bob");

  expect(hellos.map((hello) => hello.sig !== undefined)).toEqual([false, true]);
});

test("falls back to a plain hello again when the awaited challenge never comes", async () => {
  const options: { challengeAfterMs?: number; answer: (hello: HelloFrame) => ServerFrame } = {
    challengeAfterMs: 60,
    answer: (hello) => {
      // From now on the hub is an old one that never challenges.
      options.challengeAfterMs = undefined;
      return { type: "welcome", name: hello.name, online: [] };
    },
  };
  const { url, hellos } = hub(options);

  const l = connect(url, 20);
  await until(() => hellos.length === 2 && l.joinedName === "bob");

  expect(hellos.map((hello) => hello.sig !== undefined)).toEqual([false, false]);
});

test("returns to its first name when the key may not use the fallback", async () => {
  const codes = ["name_taken", "name_not_allowed"];
  const { url, hellos } = hub({
    challengeAfterMs: 0,
    answer: (hello, count) => {
      const code = codes[count - 1];
      return code ? { type: "error", code, message: "no" } : { type: "welcome", name: hello.name, online: [] };
    },
  });

  const l = connect(url, 1_000, ["bob", "bob-2"]);
  await until(() => l.joinedName === "bob");

  expect(hellos.map((hello) => hello.name)).toEqual(["bob", "bob-2", "bob"]);
  expect(l.fatalError).toBeUndefined();
});

test("gives up when the hub refuses a signed hello", async () => {
  const { url, hellos } = hub({
    challengeAfterMs: 0,
    answer: () => ({ type: "error", code: "unauthorized", message: "no" }),
  });

  const l = connect(url);
  await until(() => l.fatalError !== undefined);
  await Bun.sleep(40);

  expect(hellos).toHaveLength(1);
});

test("gives up when the hub does not allow the name for this key", async () => {
  const { url, hellos } = hub({
    challengeAfterMs: 0,
    answer: () => ({ type: "error", code: "name_not_allowed", message: "no" }),
  });

  const l = connect(url);
  await until(() => l.fatalError !== undefined);
  await Bun.sleep(40);

  expect(hellos).toHaveLength(1);
});
