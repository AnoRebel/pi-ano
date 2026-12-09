import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { checkManifest, checkRepo, publishPlan, scanImports, undeclaredImports } from "../scripts/check-packages";

const publishable = {
  name: "@anorebel/pi-ano-ui",
  version: "0.0.0",
  license: "MIT",
  files: ["dist"],
  keywords: ["pi-package"],
  pi: { extensions: ["./dist/index.js"] },
  peerDependencies: { "@earendil-works/pi-tui": "*" },
};

const ROOT = resolve(import.meta.dir, "..");

describe("checkManifest", () => {
  test("accepts a well-formed publishable package", () => {
    expect(checkManifest("ui", publishable, { hasDist: true })).toEqual([]);
  });

  test("rejects a host module in dependencies", () => {
    const issues = checkManifest(
      "ui",
      { ...publishable, dependencies: { "@earendil-works/pi-tui": "1.8.0" } },
      { hasDist: true },
    );
    expect(issues.join(" ")).toContain("peer");
  });

  test("rejects a non-wildcard peer range", () => {
    const issues = checkManifest(
      "ui",
      { ...publishable, peerDependencies: { "@earendil-works/pi-tui": "1.8.0" } },
      { hasDist: true },
    );
    expect(issues.join(" ")).toContain("wildcard");
  });

  test("rejects missing publish metadata", () => {
    const issues = checkManifest("ui", { name: "x", version: "0.0.0" }, { hasDist: true });
    expect(issues.join(" ")).toContain("license");
    expect(issues.join(" ")).toContain("pi manifest");
  });

  test("rejects a missing dist entry", () => {
    expect(checkManifest("ui", publishable, { hasDist: false }).join(" ")).toContain("dist");
  });

  test("accepts a public library with an entry point instead of a pi manifest", () => {
    const lib = { name: "@anorebel/pi-ano-shared", version: "0.0.0", license: "MIT", files: ["dist"], main: "./dist/index.js" };
    expect(checkManifest("shared", lib, { hasDist: true })).toEqual([]);
    expect(checkManifest("shared", { ...lib, main: undefined }, { hasDist: true }).join(" ")).toContain("entry point");
  });

  test("allows a private library without publish metadata", () => {
    expect(checkManifest("shared", { name: "@anorebel/pi-ano-shared", version: "0.0.0", private: true }, { hasDist: true })).toEqual([]);
  });
});

describe("scanImports", () => {
  test("accepts static imports and literal dynamic imports", () => {
    const source = [
      'import { x } from "./x.js";',
      'const a = await import("./providers/exa.js");',
      'const b = require("./literal.cjs");',
    ].join("\n");
    expect(scanImports(source)).toEqual([]);
  });

  test("rejects computed dynamic imports and requires", () => {
    const source = [
      "const a = await import(`./providers/${name}.js`);",
      "const b = require(path);",
    ].join("\n");
    expect(scanImports(source)).toHaveLength(2);
  });

  test("a computed import marked as loading user code at runtime is allowed, on that line only", () => {
    const source = [
      "const a = await import(url); // packaging: user code, loaded at runtime",
      "const b = await import(other);",
    ].join("\n");
    expect(scanImports(source)).toEqual(["import(other) must use a literal specifier"]);
  });
});

describe("repo and publish plan", () => {
  test("the repository passes its own packaging checks", () => {
    expect(checkRepo(ROOT)).toEqual([]);
  });

  test("every package is published", () => {
    const plan = publishPlan(ROOT);
    expect(plan.skipped).toEqual([]);
    expect(plan.ran).toHaveLength(14);
  });

  test("a public package may not depend on a private workspace package", () => {
    const issues = checkRepo(ROOT, { "@anorebel/pi-ano-shared": true });
    expect(issues.map((i) => i.issue).join(" ")).toContain("private");
  });
});

test("built imports must be declared, host modules included (JSR resolves only declared ones)", () => {
  const source = [
    'import { Type } from "typebox";',
    'import { visibleWidth } from "@earendil-works/pi-tui/dist/utils.js";',
    'import { join } from "node:path";',
    'import fs from "fs";',
    'import { helper } from "./helper.js";',
    'export { x } from "@anorebel/pi-ano-shared";',
    'const lazy = await import("chalk");',
  ].join("\n");
  expect(undeclaredImports(source, new Set(["@earendil-works/pi-tui"]))).toEqual(["typebox", "@anorebel/pi-ano-shared", "chalk"]);
  expect(undeclaredImports(source, new Set(["typebox", "@earendil-works/pi-tui", "@anorebel/pi-ano-shared", "chalk"]))).toEqual([]);
});
