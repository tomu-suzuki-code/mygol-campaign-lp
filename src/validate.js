// 申込みフォームの入力チェック（サーバー側）
// どのキャンペーンでも使えるように、選択肢や期間は campaign の設定から読みます。

const LIMITS = {
  name: 50,
  tel: 20,
  email: 254,
  detail: 1000,
  worry_other: 200,
  pro: 50,
};

function str(v) {
  if (typeof v !== "string") return "";
  // 制御文字を取り除き、前後の空白を落とす（改行は自由記入欄のみ残す）
  return v.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "").trim();
}

function oneLine(v) {
  return str(v).replace(/[\r\n]+/g, " ");
}

// 流入元の目印（utm_source など）。英数字と - _ . だけ、各50文字まで
function utmPart(v) {
  return typeof v === "string" ? v.trim().slice(0, 50).replace(/[^A-Za-z0-9_.\-]/g, "") : "";
}
export function cleanUtm(v) {
  const u = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  const out = {};
  for (const k of ["source", "medium", "campaign", "content", "term"]) {
    const x = utmPart(u[k]);
    if (x) out[k] = x;
  }
  return out;
}

function arr(v) {
  return Array.isArray(v) ? v.filter((x) => typeof x === "string").map(oneLine) : [];
}

// 日本時間の今日を "YYYY-MM-DD" で返す
function todayJst(now) {
  const d = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function addDays(ymd, n) {
  const d = new Date(ymd + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isRealDate(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const d = new Date(ymd + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

/**
 * @returns {{ ok: true, data: object } | { ok: false, errors: string[] }}
 */
export function validateEntry(input, campaign, now = new Date()) {
  const o = campaign.options;
  const errors = [];

  const name = oneLine(input.name);
  const tel = oneLine(input.tel);
  const email = oneLine(input.email);
  const member = oneLine(input.member);
  const stores = [...new Set(arr(input.stores))];
  const areas = [...new Set(arr(input.areas))];
  // かんたん版（広告から来た人向け）は areas を送ってくる。メール・会員・教わりたいことは任意
  const lite = Array.isArray(input.areas) && Array.isArray(o.areas) && o.areas.length > 0;
  const worries = [...new Set(arr(input.worries))];
  const worryOther = oneLine(input.worry_other);
  const detail = str(input.detail);
  const proChoice = oneLine(input.pro_choice);
  const pro = oneLine(input.pro);

  // 必須・長さ
  if (!name) errors.push("氏名をご入力ください。");
  else if (name.length > LIMITS.name) errors.push(`氏名は${LIMITS.name}文字以内でご入力ください。`);

  const telDigits = tel.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, "");
  if (!tel) errors.push("電話番号をご入力ください。");
  else if (tel.length > LIMITS.tel || !/^[0-9０-９+()\-‐－ー\s]+$/.test(tel) || telDigits.length < 10 || telDigits.length > 15)
    errors.push("電話番号の形式が正しくありません。");

  // メールアドレス（かんたん版は任意。入力されたときだけ形式を確かめる）
  if (!email && !lite) errors.push("メールアドレスをご入力ください。");
  else if (email && (email.length > LIMITS.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
    errors.push("メールアドレスの形式が正しくありません。");

  // 会員かどうか（選択肢の1つ目が会員、2つ目が会員ではない）
  const members = o.members || [];
  if (members.length && !lite) {
    if (!member) errors.push("マイゴルの会員かどうかをお選びください。");
    else if (!members.includes(member)) errors.push("会員かどうかの選択に誤りがあります。");
  }
  const isNonMember = members.length > 1 && member === members[1];

  // 希望エリア（エリア方式のとき）。プロの確認には、そのエリアの店舗を使う
  const useAreas = lite;
  let proStores = stores;
  if (useAreas) {
    if (areas.length === 0) errors.push("希望エリアを1つ以上お選びください。");
    else if (areas.some((a) => !o.areas.includes(a))) errors.push("希望エリアの選択に誤りがあります。");
    else {
      // 店舗は、選んだエリアの中から1つ以上
      const inAreas = new Set(areas.flatMap((a) => o.areaStores[a] || []));
      if (stores.length === 0) errors.push("希望店舗を1つ以上お選びください。");
      else if (stores.some((s) => !inAreas.has(s))) errors.push("希望店舗の選択に誤りがあります（選んだエリアの店舗をお選びください）。");
    }
  }
  // 店舗（店舗方式のとき）
  else if (stores.length === 0) errors.push("希望店舗を1つ以上お選びください。");
  else if (stores.some((s) => !o.stores.includes(s))) errors.push("希望店舗の選択に誤りがあります。");
  else if (isNonMember) {
    const ng = stores.filter((s) => (o.memberOnlyStores || []).includes(s));
    if (ng.length) errors.push(`${ng.join("、")}は会員の方のみご利用いただけます。会員ではない方は、ほかの店舗をお選びください。`);
  }

  // 希望日時
  const minDate = (() => {
    const m = addDays(todayJst(now), campaign.minDaysAhead);
    return m > campaign.lessonFrom ? m : campaign.lessonFrom;
  })();
  const slots = [];
  for (let i = 1; i <= 3; i++) {
    const d = oneLine(input["date" + i]);
    const t = oneLine(input["time" + i]);
    if (!d && !t) {
      if (i === 1) errors.push("第1希望の日付と時間帯をお選びください。");
      continue;
    }
    if (!d || !t) {
      errors.push(`第${i}希望は、日付と時間の両方をお選びください。`);
      continue;
    }
    if (!isRealDate(d) || d < minDate || d > campaign.lessonTo) {
      errors.push(`第${i}希望の日付は、受講期間内かつお申し込み日の${campaign.minDaysAhead}日後以降でお選びください。`);
      continue;
    }
    if (!o.times.includes(t)) {
      errors.push(`第${i}希望の時間帯の選択に誤りがあります。`);
      continue;
    }
    slots.push({ rank: i, date: d, time: t });
  }

  // 教わりたいこと（かんたん版は任意）・3つまで
  if (worries.length === 0 && !lite) errors.push("教わりたいことを1つ以上お選びください。");
  else if (worries.length > 3) errors.push("教わりたいことは3つまでお選びください。");
  else if (worries.some((w) => !o.worries.includes(w))) errors.push("教わりたいことの選択に誤りがあります。");
  if (worries.includes("その他")) {
    if (!worryOther) errors.push("「その他」の内容をご記入ください。");
    else if (worryOther.length > LIMITS.worry_other) errors.push(`「その他」の内容は${LIMITS.worry_other}文字以内でご記入ください。`);
  }

  if (detail.length > LIMITS.detail) errors.push(`ご希望・お悩みは${LIMITS.detail}文字以内でご記入ください。`);

  // レッスンプロ
  if (!proChoice) errors.push("レッスンプロの選択方法をお選びください。");
  else if (!o.proChoices.includes(proChoice)) errors.push("レッスンプロの選択方法に誤りがあります。");
  let proName = "";
  if (proChoice === o.proChoices[0]) {
    // 「自分でレッスンプロを選びたい」→ 選んだ店舗にいるプロであること
    const allowed = new Set(proStores.flatMap((s) => o.storePros[s] || []));
    if (!pro) errors.push("レッスンプロをお選びください。");
    else if (pro.length > LIMITS.pro || !allowed.has(pro))
      errors.push(useAreas ? "選択されたレッスンプロは、希望エリアの担当ではありません。" : "選択されたレッスンプロは、希望店舗の担当ではありません。");
    else proName = pro;
  }

  // 同意
  if (input.agree !== true) errors.push("注意事項への同意にチェックしてください。");
  if (input.privacy !== true) errors.push("プライバシーポリシーへの同意にチェックしてください。");

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    data: {
      name,
      tel,
      email,
      member: !lite && members.includes(member) ? member : "",
      formVersion: lite ? "lite" : "full",
      stores,
      areas: useAreas ? areas : [],
      slots,
      worries,
      worryOther: worries.includes("その他") ? worryOther : "",
      detail,
      proChoice,
      pro: proName,
      utm: cleanUtm(input.utm),
    },
  };
}
