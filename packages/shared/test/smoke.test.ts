import { expect, test } from "bun:test";
import { PACKAGE_NAME } from "../src/index";

test("shared package exposes its package name", () => {
  expect(PACKAGE_NAME).toBe("@anorebel/pi-ano-shared");
});
