import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkUpstream, loadLedger, normalizeTag, upstreamUrl } from "../scripts/check-upstream";

let dir: string;
let ledgerPath: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "pi-ano-upstream-"));
  ledgerPath = join(dir, "ledger.yaml");
  writeFileSync(
    ledgerPath,
    `version: 1
entries:
  - name: toolkit
    repo: GaganSD/coding-agent-toolkit
    pinned: v0.5.0
    license: MIT
    packages: [pi-slate, pi-web-search]
  - name: pi-atelier
    repo: michaelmjhhhh/pi-atelier
    pinned: v0.22.0
    license: MIT
`,
  );
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("ledger", () => {
  test("loads entries from YAML", () => {
    const entries = loadLedger(ledgerPath);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.repo).toBe("GaganSD/coding-agent-toolkit");
    expect(entries[0]?.packages).toEqual(["pi-slate", "pi-web-search"]);
    expect(entries[1]?.pinned).toBe("v0.22.0");
  });

  test("rejects an entry without a repo or pinned revision", () => {
    const bad = join(dir, "bad.yaml");
    writeFileSync(bad, "entries:\n  - name: broken\n    license: MIT\n");
    expect(() => loadLedger(bad)).toThrow(/repo|pinned/);
  });

  test("normalizes a leading v so v0.5.0 and 0.5.0 compare equal", () => {
    expect(normalizeTag("v0.5.0")).toBe("0.5.0");
    expect(normalizeTag("0.5.0")).toBe("0.5.0");
  });

  test("builds the releases URL", () => {
    expect(upstreamUrl("GaganSD/coding-agent-toolkit")).toBe(
      "https://api.github.com/repos/GaganSD/coding-agent-toolkit/releases?per_page=5",
    );
  });
});

describe("checkUpstream", () => {
  test("offline mode reports every entry without calling the network", async () => {
    let calls = 0;
    const report = await checkUpstream(loadLedger(ledgerPath), {
      offline: true,
      fetcher: async () => {
        calls += 1;
        return new Response("{}");
      },
    });
    expect(calls).toBe(0);
    expect(report.every((row) => row.status === "offline")).toBe(true);
  });

  test("reports a newer release as an update", async () => {
    const report = await checkUpstream(loadLedger(ledgerPath), {
      fetcher: async (url) =>
        String(url).includes("atelier")
          ? new Response(JSON.stringify([{ tag_name: "v0.22.0" }]))
          : new Response(JSON.stringify([{ tag_name: "v0.6.0" }])),
    });
    expect(report[0]?.status).toBe("update");
    expect(report[0]?.latest).toBe("v0.6.0");
    expect(report[1]?.status).toBe("current");
  });

  test("an identical release is current", async () => {
    const report = await checkUpstream(loadLedger(ledgerPath), {
      fetcher: async (url) =>
        String(url).includes("atelier")
          ? new Response(JSON.stringify([{ tag_name: "v0.22.0" }]))
          : new Response(JSON.stringify([{ tag_name: "0.5.0" }])),
    });
    expect(report.every((row) => row.status === "current")).toBe(true);
  });

  test("a failed request is reported, not thrown", async () => {
    const report = await checkUpstream(loadLedger(ledgerPath), {
      fetcher: async () => {
        throw new Error("offline");
      },
    });
    expect(report.every((row) => row.status === "error")).toBe(true);
    expect(report[0]?.detail).toContain("offline");
  });
});
