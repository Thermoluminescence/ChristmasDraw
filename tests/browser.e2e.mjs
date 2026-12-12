import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { chromium, firefox, webkit } from 'playwright';

const exec = promisify(execFile);
const cli = 'node_modules/wrangler/bin/wrangler.js';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const engine = process.env.BROWSER_ENGINE || 'chromium';
const browserType = { chromium, firefox, webkit }[engine];
let browser, worker, state, origin, output = '';
const day = 86_400_000;

async function cliRun(args) {
  return exec(process.execPath, [cli, ...args], { env, timeout: 40_000 });
}
async function db(statement) {
  await cliRun(['d1', 'execute', 'DB', '--local', '--persist-to', state, '--command', statement]);
}
async function waitReady() {
  const end = Date.now() + 40_000;
  while (Date.now() < end && worker.exitCode === null) {
    try {
      const result = await fetch(origin + '/api/config');
      if (result.ok && (await result.json()).local) return;
    } catch { /* Wait for Wrangler to start. */ }
    await new Promise(resolve => setTimeout(resolve, 180));
  }
  throw new Error('Wrangler did not start. ' + output);
}

before(async () => {
  state = await mkdtemp(join(tmpdir(), 'christmasdraw-e2e-'));
  await cliRun(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state]);
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  origin = 'http://127.0.0.1:' + port;
  worker = spawn(process.execPath, [cli, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port),
    '--persist-to', state, '--var', 'APP_MODE:local'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [worker.stdout, worker.stderr]) stream.on('data', chunk => { output += chunk; });
  await waitReady();
  browser = await browserType.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE || undefined });
}, { timeout: 90_000 });

after(async () => {
  await browser?.close();
  if (worker?.exitCode === null && worker.kill()) await once(worker, 'exit');
  if (state) await rm(state, { recursive: true, force: true, maxRetries: 3 });
});

async function session(locale, viewport, errors) {
  const context = await browser.newContext({ locale, viewport, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  return page;
}
const visible = locator => locator.waitFor({ state: 'visible', timeout: 8000 });
async function joinGroup(page, invitation, name, wishes, locale) {
  await page.goto(invitation);
  const polish = locale === 'pl';
  const nameInput = page.getByLabel(polish ? /^Nazwa uczestnika/ : /^Display name/);
  await nameInput.fill(name);
  await page.getByLabel(polish ? 'Życzenia prezentowe (opcjonalnie)' : 'Gift wishes (optional)').fill(wishes);
  await page.getByLabel(polish ? /^Linki do produktów/ : /^Product links/).fill('https://example.com/gift');
  await page.getByRole('button', { name: polish ? 'Dołącz do losowania' : 'Join the draw' }).click();
  await visible(page.getByRole('heading', { name: polish ? 'Twoja karteczka jest zapisana' : 'Your gift slip is in' }));
  const privateLink = await page.getByLabel(polish ? 'Prywatny link uczestnika' : 'Private participant link').inputValue();
  await page.getByRole('link', { name: polish ? 'Otwórz panel' : 'Open dashboard' }).click();
  await visible(page.getByRole('heading', { name: 'Wigilia' }));
  return privateLink;
}

test('organizer, saved access, signup, envelope and expiry work through Wrangler Static Assets', { timeout: 95_000 }, async () => {
  const errors = [];
  const host = await session('pl-PL', { width: 1360, height: 900 }, errors);
  const a = await session('en-GB', { width: 360, height: 800 }, errors);
  const b = await session('pl-PL', { width: 390, height: 844 }, errors);
  try {
    const home = await host.goto(origin);
    assert.match(home.headers()['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(home.headers()['referrer-policy'], 'no-referrer');
    await visible(host.getByRole('heading', { name: 'Mała świąteczna tajemnica.' }));
    await host.getByRole('link', { name: 'Utwórz losowanie' }).click();
    await host.getByLabel('Nazwa wydarzenia').fill('Wigilia');
    await host.getByLabel('Budżet na prezent').fill('120,50');
    await host.getByLabel('Data losowania').fill(new Date(Date.now() + day).toISOString().slice(0, 10));
    await host.getByLabel('Godzina losowania').fill('18:30');
    await host.getByLabel(/^Strefa czasowa wydarzenia/).fill('Europe/Warsaw');
    await host.getByRole('button', { name: 'Utwórz losowanie' }).click();
    await visible(host.getByRole('heading', { name: 'Losowanie zostało utworzone' }));
    const invite = await host.getByLabel('Zaproszenie dla grupy').inputValue();
    const organizer = await host.getByLabel('Prywatny link organizatora').inputValue();
    await host.getByRole('link', { name: 'Otwórz panel' }).click();
    await visible(host.getByText('Nikt jeszcze nie dołączył.'));
    await host.getByRole('link', { name: 'Zapisane wydarzenia' }).click();
    await host.getByRole('link', { name: 'Wigilia' }).click();
    await visible(host.getByText('Nikt jeszcze nie dołączył.'));
    assert.equal(host.url().includes('#k='), false);
    assert.match(organizer, /\/organizer#k=/);

    const injection = '<img src=x onerror=alert(1)>';
    const aLink = await joinGroup(a, invite, 'Kris', 'A book', 'en');
    const bLink = await joinGroup(b, invite, 'Ola', injection, 'pl');
    assert.match(aLink, /\/participant#k=/);
    assert.match(bLink, /\/participant#k=/);
    assert.notEqual(aLink, bLink);
    assert.equal(a.url().includes('#k='), false);
    assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await host.getByRole('button', { name: 'Odśwież' }).click();
    await visible(host.getByText('Liczba uczestników: 2'));
    assert.equal(await host.getByText(injection, { exact: true }).count(), 0);
    const id = new URL(invite).pathname.split('/')[2];
    assert.match(id, /^[0-9a-f-]{36}$/);
    await db("UPDATE events SET draw_at = " + (Date.now() - 1500) + " WHERE id = '" + id + "'");
    const scheduled = await fetch(origin + '/cdn-cgi/local/scheduled?' +
      new URLSearchParams({ cron: '* * * * *', format: 'json' }));
    assert.equal(scheduled.status, 200);
    assert.equal((await scheduled.json()).outcome, 'ok');
    await a.getByRole('button', { name: 'Refresh' }).click();
    await visible(a.getByRole('button', { name: 'Open your envelope' }));
    assert.equal(await a.getByText(injection, { exact: true }).count(), 0);
    await a.getByRole('button', { name: 'Open your envelope' }).click();
    await visible(a.getByRole('heading', { name: 'Ola', exact: true }));
    await visible(a.getByText(injection, { exact: true }));
    assert.equal(await a.locator('img[src="x"]').count(), 0);
    assert.match(await a.getByRole('link', { name: /Product link 1/ }).getAttribute('rel'), /noopener noreferrer/);

    await host.getByRole('button', { name: 'Odśwież' }).click();
    await visible(host.getByText('Po ujawnieniu dowolnego przydziału nie można powtórzyć losowania.'));
    await a.getByLabel('Language').selectOption('pl');
    await visible(a.getByRole('button', { name: 'Zobacz swój przydział' }));
    await a.getByRole('link', { name: 'Zapisane wydarzenia' }).click();
    await visible(a.getByRole('link', { name: 'Wigilia' }));
    await a.reload();
    assert.equal(await a.locator('html').getAttribute('lang'), 'pl');

    await db("UPDATE events SET expires_at = " + (Date.now() - 1500) + " WHERE id = '" + id + "'");
    await a.getByRole('link', { name: 'Wigilia' }).click();
    await visible(a.getByRole('heading', { name: 'To wydarzenie wygasło' }));
    await a.getByRole('link', { name: 'Zapisane wydarzenia' }).click();
    await a.getByRole('button', { name: 'Zapomnij dostęp' }).click();
    await a.getByRole('dialog').getByRole('button', { name: 'Zapomnij dostęp' }).click();
    await visible(a.getByText('Na tym urządzeniu nie ma zapisanych wydarzeń.'));
    assert.deepEqual(errors, []);
  } finally { await Promise.all([host, a, b].map(page => page.context().close())); }
});

test('both language dictionaries are complete and privacy is accessible at a mobile width', async () => {
  const { strings } = await import('../public/i18n.js');
  const errors = [];
  for (const [key, values] of Object.entries(strings)) {
    assert.equal(values.length, 2, key);
    assert.ok(values.every(value => value.trim()), key);
    assert.deepEqual(Array.from(values[0].matchAll(/\{\w+\}/g), m => m[0]).sort(),
      Array.from(values[1].matchAll(/\{\w+\}/g), m => m[0]).sort(), key);
  }
  const page = await session('en-GB', { width: 320, height: 720 }, errors);
  try {
    await page.goto(origin + '/privacy');
    await visible(page.getByRole('heading', { name: 'Privacy & project' }));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Skip to content');
    await page.getByLabel('Language').selectOption('pl');
    await visible(page.getByRole('heading', { name: 'Prywatność i projekt' }));
    assert.deepEqual(errors, []);
  } finally { await page.context().close(); }
});
