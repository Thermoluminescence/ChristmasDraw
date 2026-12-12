import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

export async function makeRuntime({ production = false, overrides = {}, outbound } = {}) {
  const bundle = resolve('.wrangler', 'test-bundle');
  await mkdir(bundle, { recursive: true });
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--dry-run', '--outdir', bundle], {
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: 'pipe'
  });
  const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
  const mf = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1',
    workers: [{ name: 'christmasdraw-test',
    compatibilityDate: config.compatibility_date,
    modulesRoot: bundle,
    modules: [
      { type: 'ESModule', path: resolve(bundle, 'harness.mjs'), contents: `
        import app from './index.js';
        export default {
          async fetch(request, env, ctx) {
            const url = new URL(request.url);
            if (url.pathname === '/_test/scheduled') {
              await app.scheduled({ cron: url.searchParams.get('cron') || '* * * * *' }, env, ctx);
              return new Response('ok');
            }
            return app.fetch(request, env, ctx);
          }
        };
      ` },
      { type: 'ESModule', path: resolve(bundle, 'index.js') }
    ],
    d1Databases: { DB: 'christmasdraw-test' },
    ratelimits: Object.fromEntries(config.ratelimits.map(({ name, ...item }) => [name, item])),
    bindings: {
      ...(production ? {
        PUBLIC_HOSTS: 'app.example.test', OPERATOR_NAME: 'Test operator', OPERATOR_CONTACT: 'test@example.test',
        TURNSTILE_SITE_KEY: 'sitekey-for-mock', TURNSTILE_SECRET_KEY: 'secret-for-mock'
      } : { APP_MODE: 'local' }), ...overrides
    },
    ...(outbound ? { outboundService: outbound } : {}) }]
  }));
  try {
    const db = await mf.getD1Database('DB');
    const migration = await readFile('migrations/0001_initial.sql', 'utf8');
    await db.batch(migration.trim().split(/;\s*\n\s*\n/).map(sql => db.prepare(sql)));
    const localUrl = (await mf.ready).origin;
    return { mf, db, localUrl, base: production ? 'https://app.example.test' : localUrl };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}
