import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { PROMPTS } from "../src/index.ts";

test("prompt shortcuts parse with Pi's frontmatter parser and each has a description", () => {
  const files = readdirSync(PROMPTS).filter(name => name.endsWith(".md"));
  assert.ok(files.length >= 5);
  for (const name of files) {
    const { frontmatter } = parseFrontmatter<{ description?: unknown }>(readFileSync(path.join(PROMPTS, name), "utf8"));
    assert.equal(typeof frontmatter.description, "string", name);
  }
});

test("the shortcuts folder is not named prompts/, which Pi itself loads for packages listed as objects", () => {
  assert.notEqual(path.basename(PROMPTS), "prompts");
});
