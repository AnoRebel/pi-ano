import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_UI_CONFIG } from "../src/config.js";

test("the README's ui.json example is valid JSON and matches the defaults", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const example = /## Configuration[\s\S]*?```json\n([\s\S]*?)\n```/.exec(readme)?.[1];
  expect(JSON.parse(example ?? "")).toEqual({ ...DEFAULT_UI_CONFIG });
});
