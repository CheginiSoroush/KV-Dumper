# Deploying KV-Dumper

The complete, ordered deployment procedure: Cloudflare Worker + D1,
secrets, first deploy, Telegram webhook registration (secret **in a
header**), GitHub Actions continuous deployment, and the verification
checklist.

> 🔎 **Deployment status — reviewed 2026-12-31** (follow-up to the 2026-12-27 security audit):
>
> | Stage | Status |
> |---|---|
> | Code on `main` (PR #2: header-only webhook secret, lossless restore) | ✅ merged, `npm test` green |
> | CI workflow run on latest `main` (`ef3ead4`) | ✅ success |
> | Automatic deploy via CI | ⏸ **skipped** — repository secrets `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` are not configured yet |
> | Worker running on Cloudflare | ❓ operator step — not confirmed |
> | Telegram webhook registered | ❓ operator step — not confirmed |
>
> No secret value is printed or stored anywhere in this guide: values are
> always entered interactively (`wrangler secret put`) or referenced as
> `<placeholders>`.

## 0. Prerequisites

- Node.js 18+ and npm
- A Cloudflare account (the free Workers plan is enough)
- A Telegram bot token from [@BotFather](https://t.me/BotFather)
- Your numeric Telegram id (ask [@userinfobot](https://t.me/userinfobot))
- A channel where you are an admin (e.g. `@mychannel`)

## 1. Cloudflare: D1 database and wrangler.toml

```bash
git clone https://github.com/CheginiSoroush/KV-Dumper.git
cd KV-Dumper
npm install

# Create the D1 database — copy the printed database_id
npx wrangler d1 create kv-dumper-db

# Create your config and paste the database id into it
cp wrangler.toml.example wrangler.toml
```

`wrangler.toml` is deliberately git-ignored (it holds
deployment-specific identifiers). Keep `[triggers] crons = ["* * * * *"]`
as-is — the per-minute cron drives the queue processor.

Initialize the schema for a **fresh** install:

```bash
npm run db:init      # applies schema.sql to the remote D1 database
```

Upgrading an existing **v1** deployment instead (in place, no data loss):

```bash
npm run db:upgrade   # applies migrations/v1-to-v2.sql
```

## 2. Secrets

Set each secret interactively — wrangler prompts for the value and stores
it in the Worker's encrypted secret store. Values are never echoed,
logged or committed:

```bash
npx wrangler secret put BOT_TOKEN       # token from @BotFather
npx wrangler secret put ADMIN_ID        # your numeric id (@userinfobot)
npx wrangler secret put CHANNEL_ID      # e.g. @mychannel
npx wrangler secret put WEBHOOK_SECRET  # generate with: openssl rand -hex 32
```

| Secret | Purpose |
|---|---|
| `BOT_TOKEN` | Authenticates the bot against the Telegram Bot API |
| `ADMIN_ID` | The only chat allowed to control the bot |
| `CHANNEL_ID` | Delivery target for the queued content |
| `WEBHOOK_SECRET` | Shared secret for `/webhook` + `/setwebhook` — see §4 |

## 3. First deploy and liveness check

```bash
npm run deploy
```

Verify the Worker answers:

```bash
curl https://kv-dumper.<your-subdomain>.workers.dev/
# → KV-Dumper bot is running.
```

## 4. Register the Telegram webhook — secret in a **header**

The Worker exposes a protected helper that performs the registration
correctly. Authenticate with the shared secret sent **in a header** —
never in the URL, where it would leak into logs, browser history and
proxies:

```bash
curl -X POST https://kv-dumper.<your-subdomain>.workers.dev/setwebhook \
  -H "x-webhook-secret: <WEBHOOK_SECRET>"
```

(`Authorization: Bearer <WEBHOOK_SECRET>` is also accepted.)

What happens internally:

1. The secret is compared in constant time; a mismatch gets `403`.
2. The Worker calls Telegram's `setWebhook` with `secret_token` set, so
   Telegram signs **every update** it delivers with the
   `X-Telegram-Bot-Api-Secret-Token` header.
3. `/webhook` rejects any update whose header does not match (`403`),
   before the payload is even parsed.

Expected response: JSON with `"ok": true` and the webhook description.

The URL form `GET /setwebhook?secret=…` is **rejected on purpose**. If
you ever used it, rotate the secret (§6) — it may sit in logs or browser
history.

## 5. Verify end-to-end

| # | Check | Expected |
|---|---|---|
| 1 | `curl https://…workers.dev/` | `KV-Dumper bot is running.` |
| 2 | `curl -X POST …/setwebhook -H "x-webhook-secret: <secret>"` | JSON `"ok": true` |
| 3 | Send `/start` to the bot in Telegram | Admin panel with its buttons |
| 4 | Send a photo to the bot | Enqueued confirmation |
| 5 | Wait ≤ 1 minute (cron drain) or press 🚀 | Content published to the channel |
| 6 | *(optional)* `getWebhookInfo` via the Bot API | URL matches, no pending errors |

The *optional* check in row 6 runs Telegram's Bot API directly
(`https://api.telegram.org/bot<BOT_TOKEN>/getWebhookInfo`). Telegram's
API puts the bot token in the URL by design, so run it only from your
own machine and never paste the URL into a shared log or document.

The live deployment can also be tailed in real time:

```bash
npm run tail
```

## 6. Rotating WEBHOOK_SECRET

1. Generate a new value: `openssl rand -hex 32`
2. `npx wrangler secret put WEBHOOK_SECRET`
3. Re-register the webhook — §4 with the new value.
4. The old value stops being accepted as soon as the new secret is live;
   if the old one was ever exposed in a URL or log, treat it as
   compromised and rotate immediately.

## 7. Continuous deployment via GitHub Actions

`.github/workflows/deploy.yml` deploys every push to `main`
(`workflow_dispatch` allows manual runs). It needs two **repository**
secrets — *Settings → Secrets and variables → Actions*:

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with **Workers Scripts: Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | Account id from the Cloudflare dashboard |

Until both are configured the workflow still runs green but **skips**
the deploy step with a notice — that is the current state (see the
status table above).

After the first CI deploy, §3–§4 stay one-time operations: later pushes to
`main` redeploy the Worker automatically. D1 schema upgrades
(`npm run db:upgrade`) remain manual.

## 8. Security invariants (keep these true)

- Secrets travel only **in headers** — `x-webhook-secret`,
  `Authorization: Bearer` or `X-Telegram-Bot-Api-Secret-Token` — never in
  URLs.
- Secret values are never printed, pasted into files or committed;
  `wrangler.toml` stays git-ignored.
- CI keeps `permissions: contents: read` and SHA-pinned actions (see
  `.github/workflows/deploy.yml` and `.github/dependabot.yml`).
- Only `ADMIN_ID` may control the bot; `/webhook` is the only public
  ingress for Telegram updates.
