// キャンペーンLP用の Worker
// - ページ（public/ 以下）は Cloudflare がそのまま配信します
// - このプログラムが受け持つのは /api/* と トップ（/）だけです
//
// 必要な秘密の値（wrangler secret put で登録）
//   SLACK_WEBHOOK_URL     … Slack の Incoming Webhook のURL
//   TURNSTILE_SECRET_KEY  … Turnstile のシークレットキー
//   META_CAPI_TOKEN       … Meta コンバージョンAPI のアクセストークン（任意）

import { validateEntry } from "./validate.js";
import { sendMetaLead } from "./meta.js";
import { sourceText } from "./sources.js";
import newyear2027 from "./campaigns/newyear-2027.js";

// キャンペーンを増やすときは、ここに足します
const CAMPAIGNS = {
  [newyear2027.id]: newyear2027,
};

const MAX_BODY_BYTES = 20 * 1024;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function allowedHosts(env) {
  return String(env.ALLOWED_HOSTNAMES || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      // アドレスのトップだけを開いた人は、開催中のキャンペーンページへ（次のキャンペーンのときに書き換える）
      // ?utm_source=… などの目印は、移動先にそのまま引き継ぐ
      return Response.redirect(new URL("/newyear-2027/" + url.search, url).toString(), 302);
    }

    if (url.pathname === "/api/health" && env.ENABLE_HEALTH === "1") {
      return health(env);
    }

    const m = url.pathname.match(/^\/api\/entry\/([a-z0-9-]+)$/);
    if (m) {
      if (request.method !== "POST") return json({ ok: false, errors: ["送信方法が正しくありません。"] }, 405);
      const campaign = CAMPAIGNS[m[1]];
      if (!campaign) return json({ ok: false, errors: ["このキャンペーンは見つかりません。"] }, 404);
      return handleEntry(request, env, ctx, campaign);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ ok: false }, 404);
    }

    // それ以外はページの配信に任せる
    return env.ASSETS.fetch(request);
  },
};

async function handleEntry(request, env, ctx, campaign) {
  // 1) 別のサイトからの送信を断る
  const hosts = allowedHosts(env);
  const origin = request.headers.get("Origin");
  if (hosts.length) {
    let originHost = "";
    try {
      originHost = new URL(origin || "").hostname.toLowerCase();
    } catch {}
    if (!hosts.includes(originHost)) {
      return json({ ok: false, errors: ["このページからは送信できません。"] }, 403);
    }
  }
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) {
    return json({ ok: false, errors: ["送信形式が正しくありません。"] }, 415);
  }

  // 2) 送りすぎを止める（同じ接続元から 1分あたりの回数を制限）
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (env.ENTRY_RATE_LIMITER) {
    const { success } = await env.ENTRY_RATE_LIMITER.limit({ key: `${campaign.id}:${ip}` });
    if (!success) {
      return json({ ok: false, errors: ["短時間に送信が続いたため、受付を一時的に止めています。"] }, 429);
    }
  }

  // 3) 締切
  if (campaign.deadline && Date.now() > Date.parse(campaign.deadline)) {
    return json({ ok: false, errors: ["お申し込みの受付は終了しました。"] }, 410);
  }

  // 4) 中身を読む（大きすぎるものは断る）
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return json({ ok: false, errors: ["送信内容が大きすぎます。"] }, 413);
  }
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return json({ ok: false, errors: ["送信内容を読み取れませんでした。"] }, 400);
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return json({ ok: false, errors: ["送信内容を読み取れませんでした。"] }, 400);
  }

  // 5) いたずら送信よけ（人には見えない欄に入力があれば、受け付けたふりをして捨てる）
  if (typeof input.website === "string" && input.website.trim() !== "") {
    return json({ ok: true });
  }

  // 6) Turnstile の確認
  const ts = await verifyTurnstile(env, input.turnstile_token, ip, hosts);
  if (!ts.ok) {
    return json({ ok: false, errors: ["送信前の確認に失敗しました。ページを再読み込みして、もう一度お試しください。"] }, 403);
  }

  // 7) 入力内容のチェック
  const result = validateEntry(input, campaign);
  if (!result.ok) {
    return json({ ok: false, errors: result.errors }, 422);
  }

  // 8) Slack に送る
  if (!env.SLACK_WEBHOOK_URL) {
    console.error("SLACK_WEBHOOK_URL が登録されていません");
    return json({ ok: false, errors: ["ただいま受付できません。公式LINEからご連絡ください。"] }, 500);
  }
  const text = buildSlackText(campaign, result.data, env);
  let res;
  try {
    res = await fetch(env.SLACK_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
    });
  } catch (e) {
    console.error("Slack への送信で通信エラー");
    return json({ ok: false, errors: ["ただいま受付できません。時間をおいてお試しいただくか、公式LINEからご連絡ください。"] }, 502);
  }
  if (!res.ok) {
    // 個人情報は記録しない。状態の番号だけ残す
    console.error(`Slack への送信に失敗: status=${res.status}`);
    return json({ ok: false, errors: ["ただいま受付できません。時間をおいてお試しいただくか、公式LINEからご連絡ください。"] }, 502);
  }

  // 9) Meta 広告の CV（サーバーから送る分）。お客さまを待たせないよう、返事のあとで送る
  ctx.waitUntil(sendMetaLead({ env, request, campaign, data: result.data, eventId: input.event_id }));

  return json({ ok: true });
}

async function verifyTurnstile(env, token, ip, hosts) {
  if (!env.TURNSTILE_SECRET_KEY) {
    console.error("TURNSTILE_SECRET_KEY が登録されていません");
    return { ok: false };
  }
  if (typeof token !== "string" || !token || token.length > 2048) return { ok: false };
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET_KEY);
  form.append("response", token);
  if (ip && ip !== "unknown") form.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const out = await r.json();
    if (!out.success) {
      console.warn(`Turnstile 不合格: ${JSON.stringify(out["error-codes"] || [])}`);
      return { ok: false };
    }
    // テスト用の鍵（TURNSTILE_SKIP_HOSTNAME_CHECK=1）のとき以外は、どのサイトで解かれたかも確かめる
    if (hosts.length && env.TURNSTILE_SKIP_HOSTNAME_CHECK !== "1" && !hosts.includes(String(out.hostname || "").toLowerCase())) {
      console.warn("Turnstile のホスト名が一致しません");
      return { ok: false };
    }
    return { ok: true };
  } catch {
    console.error("Turnstile の確認で通信エラー");
    return { ok: false };
  }
}

// Slack の特殊記号（< > &）を無害にする。@channel などの呼び出しも起きなくなる
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function weekday(ymd) {
  const w = ["日", "月", "火", "水", "木", "金", "土"][new Date(ymd + "T00:00:00Z").getUTCDay()];
  const [, mo, d] = ymd.split("-");
  return `${Number(mo)}/${Number(d)}（${w}）`;
}

// SLACK_MENTION（カンマ区切り）を Slack のメンションの形にする
//   U… / W…（人のメンバーID）→ <@U…>　S…（ユーザーグループID）→ <!subteam^S…>　here / channel → <!here> / <!channel>
export function slackMentions(value) {
  return String(value || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      if (/^[UW][A-Z0-9]{2,}$/.test(x)) return `<@${x}>`;
      if (/^S[A-Z0-9]{2,}$/.test(x)) return `<!subteam^${x}>`;
      if (x === "here" || x === "channel") return `<!${x}>`;
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

export function buildSlackText(campaign, d, env) {
  const received = new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 16);
  const label = env.SLACK_LABEL ? `${env.SLACK_LABEL} ` : "";
  const mention = slackMentions(env.SLACK_MENTION);
  const lines = [
    `${mention ? mention + " " : ""}:tada: ${esc(label)}*${esc(campaign.title)}* に新しいお申し込みがありました`,
    `受付日時：${received}（日本時間）`,
    `*流入元*：${esc(sourceText(d.utm))}`,
    "",
    ...(d.formVersion === "lite" ? ["*フォーム*：かんたん版（広告から来た方。会員かどうか・メールは未確認）"] : []),
    `*氏名*：${esc(d.name)}`,
    `*電話番号*：${esc(d.tel)}`,
    ...(d.email ? [`*メール*：${esc(d.email)}`] : []),
    ...(d.member ? [`*会員*：${esc(d.member)}`] : []),
    ...(d.areas && d.areas.length ? [`*希望エリア*：${d.areas.map(esc).join("、")}`] : []),
    ...(d.stores.length ? [`*希望店舗*：${d.stores.map(esc).join("、")}`] : []),
    `*希望日時*：`,
    ...d.slots.map((s) => `　第${s.rank}希望　${weekday(s.date)} ${esc(s.time)}`),
    `*教わりたいこと*：${d.worries.length ? d.worries.map(esc).join("／") : "（未記入）"}`,
  ];
  if (d.worryOther) lines.push(`　その他：${esc(d.worryOther)}`);
  lines.push(`*プロの選び方*：${esc(d.proChoice)}${d.pro ? `（希望：${esc(d.pro)}）` : ""}`);
  if (d.detail) {
    lines.push("*ご希望・お悩み*：");
    lines.push(...esc(d.detail).split(/\r?\n/).map((l) => `> ${l}`));
  }
  lines.push("", "注意事項・プライバシーポリシー：同意済み");
  return lines.join("\n");
}

function health(env) {
  const info = (v) => ({ set: typeof v === "string" && v.length > 0, length: typeof v === "string" ? v.length : 0 });
  return json({
    worker: env.WORKER_LABEL || "",
    // いつデプロイされた版か（Cloudflare が付ける番号と日時）
    version: env.CF_VERSION_METADATA ? { id: env.CF_VERSION_METADATA.id, deployed_at: env.CF_VERSION_METADATA.timestamp } : null,
    secrets: {
      SLACK_WEBHOOK_URL: {
        ...info(env.SLACK_WEBHOOK_URL),
        looks_like_slack_webhook: typeof env.SLACK_WEBHOOK_URL === "string" && env.SLACK_WEBHOOK_URL.startsWith("https://hooks.slack.com/"),
      },
      TURNSTILE_SECRET_KEY: info(env.TURNSTILE_SECRET_KEY),
      META_CAPI_TOKEN: info(env.META_CAPI_TOKEN),
    },
    rate_limiter: !!env.ENTRY_RATE_LIMITER,
    meta: { pixel_id: env.META_PIXEL_ID || "", graph_version: env.META_GRAPH_VERSION || "", test_event_code_set: !!env.META_TEST_EVENT_CODE },
    allowed_hostnames: allowedHosts(env),
    slack_mention: slackMentions(env.SLACK_MENTION),
  });
}
