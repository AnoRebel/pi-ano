import { describe, expect, test } from "bun:test";
import { parseOutput, runSleep, splitBlocks, type Engine } from "../../src/memory/consolidate";
import { BUFFER_WINDOW } from "../../src/memory/store";
import { tempStore } from "./helpers";

const GATES = { minRecords: 3, minIntervalHours: 6, minUrgency: 2 };
const BODY = "The e2e suite needs PLAYWRIGHT_BROWSERS_PATH set or it downloads browsers again";

describe("parsing engine output", () => {
  test("JSON, fenced JSON and an explicit empty answer", () => {
    expect(parseOutput(`{"proposals":[{"kind":"warning","tags":["e2e"],"text":"${BODY}"}]}`)).toEqual({
      mode: "json", proposals: [{ kind: "warning", tags: ["e2e"], event_at: "", evidence: [], text: BODY }],
    });
    const fenced = parseOutput(`Here you go:\n\`\`\`json\n{"proposals":[{"text":"${BODY}","evidence":"a.ts, b.ts"}]}\n\`\`\`\n`);
    expect(fenced.proposals[0]!.evidence).toEqual(["a.ts", "b.ts"]);
    expect(parseOutput('{"proposals": []}')).toEqual({ mode: "json", proposals: [] });
    expect(parseOutput(`{"proposals":[{"text":"too short"}]}`).proposals).toEqual([]);
  });

  test("upstream's marker and header block formats", () => {
    const marker = `preamble\n===PROPOSAL===\nkind: procedure\ntags: build|ci\n\n${BODY}\n===PROPOSAL===\n`;
    expect(parseOutput(marker)).toEqual({ mode: "marker", proposals: [{ kind: "procedure", tags: ["build", "ci"], event_at: "", evidence: [], text: BODY }] });
    const header = `kind: fact\nevent_at: 2026-10-01\n\n${BODY}\n\ntrailing commentary`;
    const parsed = parseOutput(header);
    expect(parsed.mode).toBe("header");
    expect(parsed.proposals[0]!.event_at).toBe("2026-10-01");
    expect(parsed.proposals[0]!.text).toBe(BODY);
    expect(splitBlocks("no proposals tonight").mode).toBe("none");
  });
});

function fill(t: ReturnType<typeof tempStore>, n: number, kind: "fact" | "preference" = "fact") {
  for (let i = 0; i < n; i++) t.store.capture({ text: `observation ${i} ${"x".repeat(i)}`, kind, source: kind === "preference" ? "user" : "agent", session: "s1", cwd: t.project });
}

describe("the gated pass", () => {
  test("the record floor skips and stamps the attempt; force runs", async () => {
    const t = tempStore();
    fill(t, 2);
    const calls: string[] = [];
    const engine: Engine = async (_s, user) => { calls.push(user); return `{"proposals":[{"kind":"fact","text":"${BODY}"}]}`; };
    const skipped = await runSleep(t.store, { ...GATES, engine });
    expect(skipped.action).toBe("skipped");
    expect(skipped.reason).toContain("needs 3");
    expect(t.store.read().state.sleep_skip_count).toBe(1);
    expect(calls).toHaveLength(0);
    const dry = await runSleep(t.store, { ...GATES, engine, force: true, dryRun: true });
    expect(dry.action).toBe("would-run");
    const ran = await runSleep(t.store, { ...GATES, engine, force: true });
    expect(ran.action).toBe("ran");
    expect(ran.accepted).toBe(1);
    expect(calls[0]).toContain("observation 0");
    const state = t.store.read().state;
    expect(state.last_sleep).toBeDefined();
    expect(state.sleep_skip_count).toBe(0);
    expect(t.store.readBuffer()).toHaveLength(0);
  });

  test("model text cannot claim the user's provenance or trust", async () => {
    const t = tempStore();
    fill(t, 3);
    const engine: Engine = async () => `{"proposals":[{"kind":"fact","source":"user","trust":"verified","text":"${BODY}"}]}`;
    await runSleep(t.store, { ...GATES, engine });
    const c = t.store.read().candidates[0]!;
    expect([c.source, c.trust, c.project]).toEqual(["agent", "observed", t.project]);
  });

  test("the interval holds unless doctor urgency waives it", async () => {
    const t = tempStore();
    fill(t, 3);
    const engine: Engine = async () => '{"proposals":[]}';
    expect((await runSleep(t.store, { ...GATES, engine })).action).toBe("ran");
    fill(t, 3);
    t.store.capture({ text: "more captures after the pass", session: "s2", cwd: t.project });
    const held = await runSleep(t.store, { ...GATES, engine });
    expect(held.reason).toContain("minimum interval");
    // A backlog past the window is worth 3 points and waives the interval.
    fill(t, BUFFER_WINDOW + 5);
    const waived = await runSleep(t.store, { ...GATES, engine });
    expect(waived.action).toBe("ran");
    expect(waived.reason).toContain("ran early");
    expect(waived.outside_window).toBeGreaterThan(0);
    const flat = await runSleep(t.store, { ...GATES, minUrgency: 0, engine });
    expect(flat.action).toBe("skipped");
  });

  test("an engine failure is an attempt, not a sleep, and consumes nothing", async () => {
    const t = tempStore();
    fill(t, 4);
    const report = await runSleep(t.store, { ...GATES, engine: async () => { throw new Error("401 token=abcdefgh12345678"); } });
    expect(report.errors![0]).toContain("token=<redacted>");
    expect(t.store.read().state.last_sleep).toBeUndefined();
    expect(t.store.readBuffer()).toHaveLength(4);
    const swallowed = await runSleep(t.store, { ...GATES, engine: async () => "I found nothing interesting." });
    expect(swallowed.warn).toContain("no proposal");
    expect(t.store.readBuffer()).toHaveLength(4);
  });

  test("records outside the read window: expensive kinds stay, facts are archived", async () => {
    const t = tempStore();
    fill(t, 5, "preference");
    fill(t, BUFFER_WINDOW, "fact");
    const seen: string[] = [];
    await runSleep(t.store, { ...GATES, force: true, engine: async (_s, user) => { seen.push(user); return '{"proposals":[]}'; } });
    expect(seen[0]!.split("\n").filter((l) => l.startsWith("- [")).length).toBe(BUFFER_WINDOW);
    const left = t.store.readBuffer();
    expect(left).toHaveLength(5);
    expect(left.every((r) => r.kind === "preference")).toBe(true);
  });

  test("records without a project are never filed nor pruned", async () => {
    const t = tempStore();
    for (let i = 0; i < 3; i++) t.store.capture({ text: `orphan ${i}`, session: "s9", cwd: "" });
    const report = await runSleep(t.store, { ...GATES, engine: async () => '{"proposals":[]}' });
    expect(report.unaddressed).toBe(3);
    expect(t.store.readBuffer()).toHaveLength(3);
  });

  test("an abort stops between projects", async () => {
    const t = tempStore();
    fill(t, 3);
    const controller = new AbortController();
    controller.abort();
    const report = await runSleep(t.store, { ...GATES, signal: controller.signal, engine: async () => '{"proposals":[]}' });
    expect(report.proposals).toBe(0);
    expect(t.store.readBuffer()).toHaveLength(3);
  });
});
