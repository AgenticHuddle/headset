import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DEFAULT_URL, readConfig, toAgentName } from "../src/config.ts";

describe("readConfig", () => {
  test("names the agent after its folder with numbered fallbacks", () => {
    const config = readConfig({}, join("code", "Web Shop"));

    expect(config.url).toBe(DEFAULT_URL);
    expect(config.token).toBeUndefined();
    expect(config.candidates[0]).toBe("web-shop");
    expect(config.candidates[1]).toBe("web-shop-2");
    expect(config.candidates).toHaveLength(9);
  });

  test("HUDDLE_NAME, HUDDLE_URL and HUDDLE_TOKEN win over the defaults", () => {
    const config = readConfig(
      { HUDDLE_NAME: "reviewer", HUDDLE_URL: "ws://hub:1/huddle", HUDDLE_TOKEN: " secret " },
      "/tmp/x",
    );

    expect(config).toEqual({ url: "ws://hub:1/huddle", token: "secret", candidates: ["reviewer"] });
  });

  test("a folder name with nothing usable falls back to agent", () => {
    expect(readConfig({}, "/tmp/___").candidates[0]).toBe("agent");
  });
});

describe("toAgentName", () => {
  test("lower-cases, replaces invalid characters and trims separators", () => {
    expect(toAgentName("_Mission Control!")).toBe("mission-control");
    expect(toAgentName("a".repeat(40))).toHaveLength(32);
  });
});
