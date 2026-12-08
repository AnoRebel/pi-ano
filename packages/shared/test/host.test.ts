import { describe, expect, test } from "bun:test";
import { probeHost } from "../src/host";
import { host17 } from "../../../tests/harness/host-1.7";
import { host18 } from "../../../tests/harness/host-1.8";

describe("probeHost on a full host", () => {
  const caps = probeHost(host18);

  test("reports host, version and mode", () => {
    expect(caps.host).toBe("pi");
    expect(caps.version).toBe("1.8.0");
    expect(caps.mode).toBe("tui");
    expect(caps.headless).toBe(false);
  });

  test("detects widgets, overlays and surface factories", () => {
    expect(caps.widgets).toBe(true);
    expect(caps.overlays).toBe(true);
    expect(caps.surfaces).toEqual({ header: true, footer: true, editor: true });
    expect(caps.mouse).toBe(true);
    expect(caps.fallbacks).toEqual([]);
  });

  test("sees the event bus and leaves the subagent RPC unknown until pinged", () => {
    expect(caps.events).toBe(true);
    expect(caps.subagents).toBe("unknown");
  });
});

describe("probeHost on a limited host", () => {
  const caps = probeHost(host17);

  test("keeps overlays but reports the missing capabilities as fallbacks", () => {
    expect(caps.overlays).toBe(true);
    expect(caps.widgets).toBe(false);
    expect(caps.surfaces).toEqual({ header: false, footer: false, editor: false });
    expect(caps.fallbacks).toContain("widgets");
    expect(caps.fallbacks).toContain("surfaces");
  });

  test("marks subagents unavailable without an event bus", () => {
    expect(caps.events).toBe(false);
    expect(caps.subagents).toBe("unavailable");
  });
});

describe("probeHost without a UI", () => {
  const caps = probeHost({ mode: "print", hasUI: false });

  test("is headless and lists every fallback", () => {
    expect(caps.headless).toBe(true);
    expect(caps.overlays).toBe(false);
    expect(caps.widgets).toBe(false);
    expect(caps.mouse).toBe(false);
    expect(caps.fallbacks).toContain("no-ui");
  });

  test("does not invent a version", () => {
    expect(caps.version).toBe("unknown");
    expect(caps.host).toBe("unknown");
  });
});

describe("probeHost detection details", () => {
  test("recognises Pi-Bolt from its environment", () => {
    const caps = probeHost({ ...host18, env: { PIBOLT_HOME: "/home/user/.pi-bolt" } });
    expect(caps.host).toBe("pi-bolt");
  });

  test("treats rpc mode with a UI as non-headless", () => {
    const caps = probeHost({ ...host18, mode: "rpc" });
    expect(caps.headless).toBe(false);
  });

  test("ignores properties that are not functions", () => {
    const caps = probeHost({ ...host18, ui: { ...host18.ui, setWidget: true } });
    expect(caps.widgets).toBe(false);
  });
});
