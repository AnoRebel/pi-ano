import { expect, test } from "bun:test";
import { DEFAULT_ASK_CONFIG, notifyWaiting, parseAskConfig } from "../../src/ask/config";

test("the ask config defaults to no legacy tool and a bell", () => {
  expect(parseAskConfig(undefined)).toEqual(DEFAULT_ASK_CONFIG);
  expect(DEFAULT_ASK_CONFIG).toEqual({ legacyTool: false, notify: "bell" });
  expect(parseAskConfig({ legacyTool: true, notify: "osc777" })).toEqual({ legacyTool: true, notify: "osc777" });
  expect(() => parseAskConfig({ notify: "siren" })).toThrow(/notify/);
  expect(() => parseAskConfig([])).toThrow(/object/);
});

test("notifications write one terminal sequence and keep control characters out", () => {
  const out: string[] = [];
  const write = (text: string) => out.push(text);
  notifyWaiting("bell", "x", write);
  notifyWaiting("osc9", "Pick\x1b]0;evil\x07 one", write);
  notifyWaiting("osc777", "a;b", write);
  notifyWaiting("off", "x", write);
  expect(out).toEqual(["\x07", "\x1b]9;Pick ]0;evil  one\x07", "\x1b]777;notify;pi ask;a:b\x07"]);
});
