// Meta コンバージョンAPI（サーバーから Meta に「申込みがあった」と伝える）
// ブラウザのピクセルが広告ブロック等で動かなかった場合も、CV を取りこぼしにくくなります。
// ピクセルと同じ event_id を付けるので、Meta 側で二重に数えられません。
//
// 必要な設定
//   秘密の値 META_CAPI_TOKEN   … イベントマネージャで発行するアクセストークン（未登録なら何もしない）
//   vars    META_PIXEL_ID      … ピクセルID
//   vars    META_GRAPH_VERSION … Graph API の版
//   vars    META_TEST_EVENT_CODE（テスト時のみ）… イベントマネージャの「テストイベント」のコード

async function sha256(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 全角数字を半角に
function toHalf(s) {
  return s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

// 日本の電話番号を「国番号つき・数字だけ」にする（090-1234-5678 → 819012345678）
export function normalizePhone(tel) {
  const raw = toHalf(String(tel || "")).trim();
  let d = raw.replace(/\D/g, "");
  if (!d) return "";
  if (raw.startsWith("+")) return d;
  if (d.startsWith("0")) return "81" + d.slice(1);
  return d;
}

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function cookie(request, name) {
  const c = request.headers.get("Cookie") || "";
  const m = c.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : "";
}

export function isValidEventId(id) {
  return typeof id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(id);
}

export async function sendMetaLead({ env, request, campaign, data, eventId }) {
  if (!env.META_CAPI_TOKEN || !env.META_PIXEL_ID || !env.META_GRAPH_VERSION) return;

  const userData = {
    client_user_agent: request.headers.get("User-Agent") || undefined,
    client_ip_address: request.headers.get("CF-Connecting-IP") || undefined,
  };
  if (data.email) userData.em = [await sha256(normalizeEmail(data.email))];
  const ph = normalizePhone(data.tel);
  if (ph) userData.ph = [await sha256(ph)];
  const fbp = cookie(request, "_fbp");
  const fbc = cookie(request, "_fbc");
  if (fbp) userData.fbp = fbp;
  if (fbc) userData.fbc = fbc;

  const event = {
    event_name: "Lead",
    event_time: Math.floor(Date.now() / 1000),
    action_source: "website",
    event_source_url: request.headers.get("Referer") || undefined,
    user_data: userData,
    custom_data: {
      content_name: campaign.id,
      ...(campaign.leadValue ? { value: campaign.leadValue, currency: "JPY" } : {}),
    },
  };
  if (isValidEventId(eventId)) event.event_id = eventId;

  const body = { data: [event] };
  if (env.META_TEST_EVENT_CODE) body.test_event_code = env.META_TEST_EVENT_CODE;

  const url = `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${env.META_PIXEL_ID}/events?access_token=${encodeURIComponent(env.META_CAPI_TOKEN)}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      // 個人情報やトークンは記録しない
      const t = await res.text().catch(() => "");
      console.error(`Meta コンバージョンAPI 失敗: status=${res.status} ${t.slice(0, 300)}`);
    } else {
      console.log("Meta コンバージョンAPI 送信成功");
    }
  } catch {
    console.error("Meta コンバージョンAPI 通信エラー");
  }
}
