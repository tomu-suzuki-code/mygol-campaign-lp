import { test } from "node:test";
import assert from "node:assert/strict";
import { validateEntry } from "../src/validate.js";
import c from "../src/campaigns/newyear-2027.js";

const now = new Date("2026-12-20T03:00:00Z");
const base = () => ({
  name: "山田 太郎", tel: "090-1234-5678", email: "taro@example.com",
  member: "会員（月額プランに登録している）",
  stores: ["マイゴル浅草店"], date1: "2027-01-10", time1: "9:00〜11:00",
  date2: "", time2: "", date3: "", time3: "",
  worries: ["スイングフォームを改善したい"], worry_other: "", detail: "",
  pro_choice: "自分でレッスンプロを選びたい", pro: "山口 琢馬", agree: true, privacy: true,
});

test("正しい入力は通る", () => {
  const r = validateEntry(base(), c, now);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.data.pro, "山口 琢馬");
});
test("必須が空なら止まる", () => {
  const r = validateEntry({}, c, now);
  assert.equal(r.ok, false);
  assert.ok(r.errors.length >= 7);
});
test("プライバシー同意がないと止まる", () => {
  const r = validateEntry({ ...base(), privacy: false }, c, now);
  assert.deepEqual(r.errors, ["プライバシーポリシーへの同意にチェックしてください。"]);
});
test("リストにない店舗・時間帯は止まる", () => {
  assert.equal(validateEntry({ ...base(), stores: ["存在しない店"] }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), time1: "23:00〜24:00" }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), time1: "8:00〜10:00" }, c, now).ok, false);
});
test("担当外のプロは止まる", () => {
  assert.equal(validateEntry({ ...base(), pro: "大沼 裕介" }, c, now).ok, false);
});
test("お悩みは3つまで・その他は記入必須", () => {
  const w = c.options.worries;
  assert.equal(validateEntry({ ...base(), worries: w.slice(0, 4) }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), worries: ["その他"] }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), worries: ["その他"], worry_other: "パター" }, c, now).ok, true);
});
test("受講期間外・2日後より前の日付は止まる", () => {
  assert.equal(validateEntry({ ...base(), date1: "2027-01-02" }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), date1: "2027-02-01" }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), date1: "2027-01-02" }, c, new Date("2027-01-05T00:00:00Z")).ok, false);
  assert.equal(validateEntry({ ...base(), date1: "2027-01-06" }, c, new Date("2027-01-05T00:00:00Z")).ok, false);
  assert.equal(validateEntry({ ...base(), date1: "2027-01-07" }, c, new Date("2027-01-05T00:00:00Z")).ok, true);
  assert.equal(validateEntry({ ...base(), date1: "2027-02-30" }, c, now).ok, false);
});
test("第2希望は日付と時間の両方が必要", () => {
  assert.equal(validateEntry({ ...base(), date2: "2027-01-11" }, c, now).ok, false);
});
test("長すぎる入力は止まる", () => {
  assert.equal(validateEntry({ ...base(), name: "あ".repeat(51) }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), detail: "あ".repeat(1001) }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), tel: "123" }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), email: "abc" }, c, now).ok, false);
});
test("おまかせの場合はプロ名を無視", () => {
  const r = validateEntry({ ...base(), pro_choice: "マイゴルにお任せしたい", pro: "適当" }, c, now);
  assert.equal(r.ok, true); assert.equal(r.data.pro, "");
});

import { normalizePhone, normalizeEmail, isValidEventId } from "../src/meta.js";
test("Meta 用の電話番号・メールの整え方", () => {
  assert.equal(normalizePhone("090-1234-5678"), "819012345678");
  assert.equal(normalizePhone("０３（１２３４）５６７８"), "81312345678");
  assert.equal(normalizePhone("+81 90 1234 5678"), "819012345678");
  assert.equal(normalizeEmail(" Taro@Example.COM "), "taro@example.com");
  assert.equal(isValidEventId("123e4567-e89b-12d3-a456-426614174000"), true);
  assert.equal(isValidEventId("<script>"), false);
});

test("会員かどうかは必須", () => {
  assert.equal(validateEntry({ ...base(), member: "" }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), member: "たぶん会員" }, c, now).ok, false);
  const r = validateEntry({ ...base(), member: "会員ではない（アプリだけ登録、はじめて）" }, c, now);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.data.member, "会員ではない（アプリだけ登録、はじめて）");
});
test("会員ではない方は会員専用の店舗を選べない", () => {
  const non = "会員ではない（アプリだけ登録、はじめて）";
  assert.equal(c.options.memberOnlyStores.length, 7);
  assert.equal(validateEntry({ ...base(), member: non, stores: ["マイゴルフレンジ表参道店"], pro_choice: "マイゴルにお任せしたい" }, c, now).ok, false);
  assert.equal(validateEntry({ ...base(), stores: ["マイゴルフレンジ表参道店"], pro_choice: "マイゴルにお任せしたい" }, c, now).ok, true);
});

import { slackMentions } from "../src/index.js";
test("Slack のメンションの形", () => {
  assert.equal(slackMentions(""), "");
  assert.equal(slackMentions("U012AB3CD, S0614TZR7"), "<@U012AB3CD> <!subteam^S0614TZR7>");
  assert.equal(slackMentions("here"), "<!here>");
  assert.equal(slackMentions("<!channel>, 山田"), "");
});
test("全角数字の電話番号も通る", () => {
  const r = validateEntry({ ...base(), tel: "０９０ー１２３４ー５６７８" }, c, now);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});
