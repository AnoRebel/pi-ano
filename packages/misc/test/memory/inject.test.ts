import { expect, test } from "bun:test";
import { buildBlock, indexLine, rank, worldAge } from "../../src/memory/inject";
import { DAY, idOf, tempStore } from "./helpers";

const base = (project: string, now: number) => ({ project, scope: "project" as const, includeProvisional: true, budget: 3000, query: "", now });

test("ranking: query overlap first, newest as tie-break", () => {
  const records = [
    { text: "docker compose needs the env file", ts: "2026-01-01" },
    { text: "release tags are signed", ts: "2026-03-01" },
    { text: "the docker build cache is shared", ts: "2026-02-01" },
  ];
  expect(rank(records, "why does docker fail").map((r) => r.ts)).toEqual(["2026-02-01", "2026-01-01", "2026-03-01"]);
  expect(rank(records, "").map((r) => r.ts)).toEqual(["2026-03-01", "2026-02-01", "2026-01-01"]);
});

test("index lines keep the opening claim and point at the rest", () => {
  const long = `The staging deploy needs the blue route header. ${"It also needs a warm cache and a long story about why. ".repeat(6)}`;
  const line = indexLine(long, "c123");
  expect(line.startsWith("The staging deploy needs the blue route header.")).toBe(true);
  expect(line).toMatch(/\[\+\d+ chars: \/sleep show c123\]$/);
  expect(indexLine("short", "c1")).toBe("short");
  expect(worldAge("2026-12-01T00:00:00Z", "2026-06-01", Date.parse("2026-12-02T00:00:00Z"))).toBe(184);
});

test("approved before provisional, masking, project scope, global records and the budget cap", () => {
  const t = tempStore();
  const other = `${t.dir}/other`;
  const fact = idOf(t.store.addCandidate({ text: "Deploys go through https://deploy.example.com/hooks with the blue header set", project: t.project }));
  const approvedId = idOf(t.store.addCandidate({ text: "Database migrations run with make migrate from the repository root", project: t.project }));
  t.store.promote(approvedId);
  const globalId = idOf(t.store.addCandidate({ text: "The user writes commit subjects in the imperative mood every time", kind: "fact", project: other }));
  t.store.promote(globalId, { global: true });
  idOf(t.store.addCandidate({ text: "A completely different repository uses yarn workspaces for builds", project: other }));
  t.advance(3 * DAY);
  const block = buildBlock(t.store.read(), base(t.project, t.at()));
  const lines = block.text.split("\n");
  expect(lines[0]).toBe('<memory scope="project">');
  expect(block.text.indexOf("[approved")).toBeLessThan(block.text.indexOf("<provisional-memory"));
  expect(block.text).toContain("make migrate");
  expect(block.text).toContain("imperative mood");
  expect(block.text).not.toContain("yarn workspaces");
  expect(block.text).not.toContain("deploy.example.com");
  expect(block.text).toContain("(recorded 3d ago)");
  expect(block.served).toContain(fact);
  expect(buildBlock(t.store.read(), { ...base(t.project, t.at()), scope: "global" }).text).toContain("yarn workspaces");
  expect(buildBlock(t.store.read(), { ...base(t.project, t.at()), includeProvisional: false }).text).not.toContain("provisional-memory");
  expect(buildBlock(t.store.read(), { ...base(t.project, t.at()), budget: 0 }).text).toBe("");
  for (let i = 0; i < 40; i++) t.store.addCandidate({ text: `observation ${i} ${"lorem ipsum dolor ".repeat(4)} unique${i}${"z".repeat(i)}`, project: t.project });
  const capped = buildBlock(t.store.read(), { ...base(t.project, t.at()), budget: 1200 });
  expect(capped.text.length).toBeLessThanOrEqual(1200);
  expect(capped.text.endsWith("</memory>")).toBe(true);
  expect(capped.served.length).toBeGreaterThan(1);
});
