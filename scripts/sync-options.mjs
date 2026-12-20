// ページ（public/<id>/index.html）の選択肢を読み取り、
// src/campaigns/<id>.js の options 部分を作り直します。
// 使い方: node scripts/sync-options.mjs newyear-2027
import { readFileSync, writeFileSync } from "node:fs";

const id = process.argv[2];
if (!id) {
  console.error("キャンペーン名を指定してください（例: newyear-2027）");
  process.exit(1);
}
const html = readFileSync(`public/${id}/index.html`, "utf8");
const unescape = (v) =>
  v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const values = (re) => [...html.matchAll(re)].map((m) => unescape(m[1]));

const stores = values(/name="store" value="([^"]*)"/g);
const worries = values(/name="worry" value="([^"]*)"/g);
const proChoices = values(/name="pro_choice" value="([^"]*)"/g);
const members = values(/name="member" value="([^"]*)"/g);
const memberOnlyStores = values(/name="store" value="([^"]*)" data-member-only/g);
const timeSelect = html.match(/<select name="time1"[^>]*>([\s\S]*?)<\/select>/);
const timeValues = timeSelect ? [...timeSelect[1].matchAll(/value="([^"]+)"/g)].map((m) => m[1]) : [];
const storeProsMatch = html.match(/var STORE_PROS = (\{.*?\});/);
const storePros = storeProsMatch ? JSON.parse(storeProsMatch[1]) : {};

for (const s of Object.keys(storePros)) {
  if (!stores.includes(s)) throw new Error(`STORE_PROS にある店舗がフォームにありません: ${s}`);
}

const options = { stores, worries, times: timeValues, proChoices, members, memberOnlyStores, storePros };
const path = `src/campaigns/${id}.js`;
const src = readFileSync(path, "utf8");
const start = src.indexOf("  options: ");
if (start < 0) throw new Error(`${path} に options が見つかりません`);
const next = src.slice(0, start) +
  "  options: " + JSON.stringify(options, null, 2).replace(/\n/g, "\n  ") + ",\n};\n";
writeFileSync(path, next);
console.log(`${path} を更新しました（店舗 ${stores.length} / お悩み ${worries.length} / 時間帯 ${timeValues.length}）`);
