# ChristmasDraw

ChristmasDraw is a bilingual web app for Christmas gift exchanges. Create a draw without an account, send a common invitation to your group and keep your private organizer link. Each participant gets a private link to their gift slip and a sealed envelope that they can open after the draw.

The app uses one Cloudflare Worker with Static Assets, D1, Cron Triggers and Turnstile. It is designed for the Free plan. The browser interface uses plain HTML, CSS and JavaScript. The Worker uses TypeScript.

## Run locally

Install Node.js 22.18 or newer, including npm.

```sh
npm ci
npx wrangler d1 migrations apply DB --local
```

Copy the local configuration.

| Shell | Command |
| --- | --- |
| Bash or Zsh | `cp .dev.vars.example .dev.vars` |
| PowerShell | `Copy-Item .dev.vars.example .dev.vars` |
| Command Prompt | `copy .dev.vars.example .dev.vars` |

```sh
npm run dev
```

Open [localhost:8787](http://localhost:8787). The local mode permits creating and joining events on loopback without contacting Turnstile. A public deployment requires real Turnstile verification. For a quick local draw, set the draw time one or two minutes ahead, add two people and refresh after the deadline. Accessing a due event runs the same drawing logic as the production Cron Trigger.

## Test

```sh
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

The API suite runs on Workerd with a fresh local D1 database, Worker rate-limit bindings and a controlled Turnstile Siteverify response. The browser suite launches Wrangler, migrates an isolated database, and opens separate browser contexts for the organizer and participants. See [testing notes](docs/testing.md) for additional browsers and coverage.

## Operate

- [Cloudflare deployment and rollback](docs/deployment.md)
- [Architecture, security and retention](docs/architecture.md)
- [Release notes](CHANGELOG.md)
- [Implementation checkpoint](DEV-001-CHECKPOINT.md)

License [MIT](LICENSE). ChristmasDraw is a non-commercial hobby project without guaranteed availability or support.
