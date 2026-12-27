// 流入元（utm_source）の名前。Slack の通知に日本語で出すため
// 配信を増やすときはここに足してください
export const SOURCE_LABELS = {
  line_mygol: "マイゴル公式LINE",
  line_support: "上達サポートLINE",
  meta: "Meta広告",
  mygol_app: "マイゴルアプリ内配信",
  flyer: "チラシ",
  pro: "レッスンプロからのご案内",
};

export function sourceText(utm) {
  if (!utm || !utm.source) return "不明（目印なしのURLから）";
  const name = SOURCE_LABELS[utm.source] || utm.source;
  const detail = ["source", "medium", "campaign", "content"].filter((k) => utm[k]).map((k) => `${k}=${utm[k]}`).join(" / ");
  return `${name}（${detail}）`;
}
