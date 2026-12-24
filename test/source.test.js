import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanUtm } from "../src/validate.js";
import { sourceText } from "../src/sources.js";

test("流入元の目印：英数字と - _ . だけ残す", () => {
  assert.deepEqual(cleanUtm({ source: "line_mygol", medium: "line", campaign: "newyear2027", x: "y" }), {
    source: "line_mygol",
    medium: "line",
    campaign: "newyear2027",
  });
  assert.deepEqual(cleanUtm({ source: "<@channel>" }), { source: "channel" });
  assert.deepEqual(cleanUtm("abc"), {});
  assert.deepEqual(cleanUtm(null), {});
});

test("流入元の表示：知っている名前は日本語、知らないものはそのまま、なしは不明", () => {
  assert.equal(sourceText({ source: "line_support", medium: "line" }), "上達サポートLINE（source=line_support / medium=line）");
  assert.equal(sourceText({ source: "newsletter" }), "newsletter（source=newsletter）");
  assert.equal(sourceText({ source: "flyer", medium: "print" }), "チラシ（source=flyer / medium=print）");
  assert.equal(sourceText({}), "不明（目印なしのURLから）");
});
