# mygol-campaign-lp（キャンペーンLP）

`campaign.mygol.golf` で公開するキャンペーンLPと、申込みフォームの受付プログラムです。
予約システム（mygol-fitting-lp）とは**別の Worker** です。予約システムには一切関係しません。

## しくみ

```
お客さま → campaign.mygol.golf/newyear-2027/（ページ）
         → 送信 → /api/entry/newyear-2027（受付プログラム）
                    1. 別サイトからの送信を断る
                    2. 同じ接続元から 1分に3回まで
                    3. 締切（2027/1/29 23:59）を過ぎていないか
                    4. Turnstile（いたずら送信よけ）
                    5. 入力内容のチェック
                    6. Slack に送る
                    7. Meta コンバージョンAPI に Lead を送る（トークン登録時のみ）
         → 成功したらページに完了画面 ＋ 計測イベント（GA4: generate_lead / Meta: Lead）
```

Meta の Lead は、ブラウザ（ピクセル）とサーバー（コンバージョンAPI）の両方から、同じ event_id を付けて送ります。
Meta 側で1件にまとめられるので二重には数えられず、広告ブロック等でピクセルが動かない場合も CV を取りこぼしにくくなります。
サーバーから送るメールアドレス・電話番号は、Meta の決まりどおり暗号のような形（SHA-256）に変えてから送ります。

申込み内容は Slack に送るだけで、どこにも保存しません。

## フォルダ

| 場所 | 中身 |
|---|---|
| `public/newyear-2027/index.html` | 新春お年玉キャンペーンのページ |
| `public/404.html` | ページが無いときの表示 |
| `src/index.js` | 受付プログラム |
| `src/validate.js` | 入力チェック |
| `src/campaigns/newyear-2027.js` | このキャンペーンの選択肢・期間・締切 |
| `wrangler.toml` | Cloudflare の設定（本番・テスト） |

## 秘密の値（チャットに貼らない）

本番・テストそれぞれに登録します。

| 名前 | 中身 |
|---|---|
| `SLACK_WEBHOOK_URL` | Slack の Incoming Webhook のURL |
| `TURNSTILE_SECRET_KEY` | Turnstile のシークレットキー |
| `META_CAPI_TOKEN` | Meta コンバージョンAPI のアクセストークン（イベントマネージャで発行） |

```bash
npx wrangler secret put SLACK_WEBHOOK_URL --env test
npx wrangler secret put TURNSTILE_SECRET_KEY --env test
```

本番は `--env test` を付けずに実行します。

確認するときは、名前の一覧だけ出します（値は出ません）。

```bash
npx wrangler secret list --env test
```

テスト環境では `https://<テストURL>/api/health` で、登録されているか・長さ・Slack の URL の形かどうかが分かります（値そのものは出ません。本番では無効）。

## キャンペーンを増やすとき（例：newyear-2028）

1. `public/newyear-2028/index.html` を作る（フォームの送信先を `/api/entry/newyear-2028` に）
2. `src/campaigns/newyear-2027.js` をまねて `src/campaigns/newyear-2028.js` を作る
3. `src/index.js` の `CAMPAIGNS` に足す
4. ページの選択肢を変えたら `node scripts/sync-options.mjs newyear-2028` で設定に写す

## デプロイ（公開）

テスト環境は Cloudflare の Workers Builds で GitHub とつながっています。
ブランチ `claude/sweet-brahmagupta-7kh118` にプッシュすると、自動で `npx wrangler deploy --env test` が実行されます（手で実行する必要はありません）。
反映されたかは `https://<テストURL>/api/health` の `version.deployed_at`（デプロイ日時）で分かります。

本番（`mygol-campaign-lp`）は `main` ブランチとつなぎます。`main` にプッシュすると、自動で `npx wrangler deploy` が実行され、https://campaign.mygol.golf/ に反映されます。
本番の秘密の値は、wrangler.toml のないフォルダからでも `npx wrangler secret put <名前> --name mygol-campaign-lp` で登録できます。
本番の Builds は「Preview builds」をオフにしています（作業ブランチのプッシュで本番側のビルドが動かないように）。

プッシュしても反映されないときは、Cloudflare の Worker の Settings → Builds に「disconnected from your Git account」と出ていないか見てください。
出ていたら、GitHub の「Cloudflare Workers and Pages」アプリに、このリポジトリへのアクセスを許可します。

## テスト

```bash
npm install
npm test
```
