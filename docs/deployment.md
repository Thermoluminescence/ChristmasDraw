# Deploy on Cloudflare

These steps create one Worker and one D1 database on the Cloudflare Workers Free plan, with a free Turnstile widget. You need a Cloudflare account with permission to create Workers, D1 databases and Turnstile widgets. Enable a `workers.dev` subdomain in Workers & Pages and keep the account on Workers Free. The deployment script uses the explicitly configured database and disables Wrangler's automatic resource creation.

## 1. Create the database and widget

From the repository root, using Node.js 22.18 or newer:

```sh
npm ci
npx wrangler login
npx wrangler d1 create christmasdraw
```

Copy the returned D1 database ID. In the Cloudflare dashboard, create a **Managed** widget under Turnstile. Add `christmasdraw.<account-subdomain>.workers.dev` to its allowed hostnames and copy the site key and secret key. Use separate widgets and databases for staging if you set up a staging deployment. A custom domain can be added later via Workers & Pages or Wrangler routes. Register it with Turnstile and add it to `PUBLIC_HOSTS` before using it.

## 2. Configure the Worker

| Shell | Command |
| --- | --- |
| Bash or Zsh | `cp wrangler.jsonc wrangler.production.jsonc` |
| PowerShell | `Copy-Item wrangler.jsonc wrangler.production.jsonc` |
| Command Prompt | `copy wrangler.jsonc wrangler.production.jsonc` |

In the copy, replace the all-zero `database_id`. Add the following top-level properties to the JSON object. Keep the file valid JSON. Replace each placeholder before deploying.

```json
"vars": {
  "PUBLIC_HOSTS": "christmasdraw.<account-subdomain>.workers.dev",
  "TURNSTILE_SITE_KEY": "REPLACE_WITH_REAL_SITE_KEY",
  "OPERATOR_NAME": "REPLACE_WITH_GENUINE_OPERATOR_NAME",
  "OPERATOR_CONTACT": "REPLACE_WITH_GENUINE_OPERATOR_CONTACT"
},
"secrets": {
  "required": ["TURNSTILE_SECRET_KEY"]
}
```

Use a comma-separated hostname list for multiple hosts. Enter hostnames without a scheme, port or path. The operation gates check both the configured hostname and the hostname and action returned by Siteverify. The name and contact are displayed in both privacy views. Review the privacy notice for the actual operator and jurisdiction before opening the app to the public.

For the first deployment, create an ignored `.env.production-secrets.json` containing only the real secret. Use your editor and keep the file private.

```json
{"TURNSTILE_SECRET_KEY":"REPLACE_WITH_REAL_SECRET_KEY"}
```

The site key is public. The secret key belongs in Cloudflare's Worker secret store. Keep `APP_MODE=local` in the local development setup only. Cloudflare's documented dummy keys are rejected on the public host.

## 3. Migrate and deploy

Verify the project locally using [the README](../README.md), then run:

```sh
npm run deploy -- --dry-run
npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc
npm run deploy -- --secrets-file .env.production-secrets.json
```

The Worker configuration installs a due-event Cron Trigger every minute and an expiration cleanup trigger every five minutes. Cloudflare may take up to 15 minutes to propagate changes to Cron Triggers. The drawing time is the signup deadline. Scheduled processing takes place at or after that time, and accessing a due event can finalize the draw sooner. [Cron Triggers documentation](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

Delete the ignored secrets file when the initial deployment is confirmed. Use `npm run deploy` for subsequent deployments. To rotate the secret interactively:

```sh
npx wrangler secret put TURNSTILE_SECRET_KEY --config wrangler.production.jsonc
```

Plan widget key rotations so the new site key and new secret become active together. Review Worker logs in Cloudflare if enabling observability temporarily. Avoid logging authorization headers, form contents or private links.

## 4. Smoke test on the public hostname

1. Open the public site over HTTPS. Check both languages and the genuine operator details on the privacy page.
2. Create a draw with two to five minutes of lead time and complete Turnstile. Copy the invitation. In separate browser profiles, join twice with distinct names and private links.
3. Check that the invitation gives only event facts and participant count. Open both private dashboards and verify that neither exposes the other person's wishes.
4. After the deadline, use the Cloudflare dashboard to check the scheduled run before refreshing an event page, then open both envelopes. Each person should see the other. Check the organizer's disclosure status and confirm redraw is unavailable.
5. Rotate one participant link and check access from a fresh browser with the old and new links. Delete the test event and check that all links stop granting access.

## 5. Redeploy or roll back

Check database compatibility before applying new migrations and review the current deployment ID.

```sh
npx wrangler deployments list --config wrangler.production.jsonc
npx wrangler d1 migrations list DB --remote --config wrangler.production.jsonc
npm run deploy
```

For a code-only rollback to a previously compatible Worker version:

```sh
npx wrangler rollback VERSION_ID --config wrangler.production.jsonc
```

A Worker rollback does not roll back D1 changes. Prefer forward-compatible migrations. A D1 Time Travel restore affects the whole database and may restore removed credentials and event records. Restrict public access before restoring and assess what records must be removed or credentials invalidated before reopening.

## Limits and failure behavior

Workers Free currently documents 100,000 Worker requests per day, 10 ms CPU per invocation including Cron, and 50 D1 queries per invocation. D1 Free documents account limits of five million rows read and 100,000 rows written per day, and a 500 MB limit per database. Index updates can contribute to write usage. Check account usage after busy periods. Rate-limit counters are approximate and local to Cloudflare locations. Edge quota failures can arrive as Cloudflare error pages. ChristmasDraw converts unexpected API failures to a localized unavailable state and retries a due drawing on a later cron invocation or event access.

Cleanup runs in small batches. An expired event is inaccessible even during a backlog. Heavy traffic, Cloudflare outages or usage beyond Free plan quotas can delay scheduled work. This repository contains no subscription or plan-upgrade workflow.

[Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) · [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [D1 recovery](https://developers.cloudflare.com/d1/reference/time-travel/) · [Turnstile verification](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
