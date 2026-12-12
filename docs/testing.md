# Testing

## Automated checks

| Command | Coverage |
| --- | --- |
| `npm run typecheck` | Worker types |
| `npm test` | Secure derangements for sizes 2 through 50, bounded sampling, DST and exact money, Workerd and D1 integration, authorization, deadlines, redrawing, disclosure, quota protection, cleanup and production Turnstile response checks |
| `npm run test:browser` | Wrangler Static Assets and production routing shape, bilingual UI, responsive mobile and desktop sizes, organizer and participant flows in isolated browser contexts, scheduled handler, recipient privacy, safe rendering, access persistence, expiry and keyboard focus |
| `npx wrangler deploy --dry-run` | Worker compilation, asset discovery and bindings, without uploading |

Workerd integration tests use real local D1. The test harness calls the scheduled export against that database. The browser test drives Wrangler's local scheduled endpoint. Turnstile Siteverify replies are controlled in API tests. Use the public deployment smoke test to verify real keys, hostnames, the widget and Cron propagation.

Install more browser engines with `npx playwright install firefox webkit` and run the same suite with the desired engine. On Linux, Playwright browsers may require distribution packages. Follow the [Playwright browser instructions](https://playwright.dev/docs/browsers).

| Shell | Firefox example |
| --- | --- |
| Bash or Zsh | `BROWSER_ENGINE=firefox npm run test:browser` |
| PowerShell | `$env:BROWSER_ENGINE='firefox'; npm run test:browser` |
| Command Prompt | `set "BROWSER_ENGINE=firefox" && npm run test:browser` |

An existing compatible executable can be selected with `BROWSER_EXECUTABLE`. The full browser flow uses reduced motion to verify that the envelope opens with animations disabled.

For manual Cron tests on a locally running Worker, visit [the scheduled test endpoint](http://localhost:8787/cdn-cgi/local/scheduled?cron=*+*+*+*+*&format=json). Set a drawing time in the near future, wait until registration closes and invoke the endpoint. Use `cron=*/5 * * * *` for the cleanup handler, URL-encoding the query as needed.

The local suite does not measure Cloudflare's deployed CPU limits or validate behavior at production traffic volumes. See the [deployment smoke test](deployment.md#4-smoke-test-on-the-public-hostname).
