import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const file = 'wrangler.production.jsonc';
function stop(message) {
  console.error(message);
  process.exit(1);
}
let config;
try { config = JSON.parse(readFileSync(join(root, file), 'utf8')); }
catch { stop('Create a strict JSON wrangler.production.jsonc from wrangler.jsonc. See docs/deployment.md.'); }
const db = config.d1_databases?.find(binding => binding.binding === 'DB');
const site = config.vars?.TURNSTILE_SITE_KEY?.trim();
const hosts = config.vars?.PUBLIC_HOSTS?.split(',').map(host => host.trim());
const configured = value => typeof value === 'string' && !!value.trim() && !/^REPLACE_/i.test(value.trim());
if (!db || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(db.database_id) || /^0+$/.test(db.database_id.replaceAll('-', ''))) {
  stop('Set the real D1 database ID in the production configuration.');
}
if (!configured(site) || /^\dx0{10}/.test(site) || !hosts?.length ||
  !hosts.every(host => /^(?:[a-z\d][a-z\d-]*\.)+[a-z\d][a-z\d-]+$/i.test(host)) ||
  !configured(config.vars?.OPERATOR_NAME) || !configured(config.vars?.OPERATOR_CONTACT) ||
  Object.hasOwn(config.vars, 'APP_MODE') || Object.hasOwn(config.vars, 'TURNSTILE_SECRET_KEY') ||
  !config.secrets?.required?.includes('TURNSTILE_SECRET_KEY')) {
  stop('Set the public hostnames, real Turnstile site key and operator details, and declare the Turnstile secret. See docs/deployment.md.');
}
const args = process.argv.slice(2);
if (args.length && !(args.length === 1 && args[0] === '--dry-run') && !(args.length === 2 && args[0] === '--secrets-file')) {
  stop('Usage: npm run deploy [-- --dry-run | --secrets-file PATH]');
}
if (args[0] === '--secrets-file') {
  let key;
  try { key = JSON.parse(readFileSync(args[1], 'utf8')).TURNSTILE_SECRET_KEY; }
  catch { stop('The secrets file must be a readable JSON object.'); }
  if (!configured(key) || /^\dx0{10}/.test(key)) stop('Use a real Turnstile secret key.');
}
const result = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--config', file,
  '--experimental-auto-create=false', ...args], { cwd: root, stdio: 'inherit' });
if (result.error) stop(result.error.message);
process.exit(result.status ?? 1);
