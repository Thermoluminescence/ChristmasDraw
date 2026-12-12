import { strings } from './i18n.js';

const main = document.querySelector('#main');
const storage = {
  read(key, fallback) {
    try { return JSON.parse(localStorage.getItem('christmasdraw.' + key)) ?? fallback; }
    catch { return fallback; }
  },
  write(key, value) {
    try {
      localStorage.setItem('christmasdraw.' + key, JSON.stringify(value));
      return true;
    } catch { return false; }
  }
};
let language = storage.read('language', null);
let configPromise;
let timer;
let dueRefresh = 0;
const route = /^\/e\/([0-9a-f-]{36})\/(invite|participant|organizer)\/?$/.exec(location.pathname);
const eventId = route?.[1];
const role = route?.[2];
const fragment = new URLSearchParams(location.hash.slice(1)).get('k');
let access = /^[\w-]{43}$/.test(fragment ?? '') ? fragment : null;
if (role && role !== 'invite' && location.hash) history.replaceState(null, '', location.pathname);
if (!access && role && role !== 'invite') access = remembered().find(item => item.id === eventId && item.role === role)?.token;

function t(key, vars = {}) {
  const values = strings[key] || strings.invalid;
  const index = language === 'pl' ? 1 : 0;
  return values[index].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));
}
function formatDate(ms, zone) {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(ms);
}
function formatBudget(value, currency) {
  const format = new Intl.NumberFormat(language, { style: 'currency', currency });
  return format.format(value / 10 ** format.resolvedOptions().maximumFractionDigits);
}
function el(tag, attrs = {}, ...children) {
  const item = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key.startsWith('on')) item.addEventListener(key.slice(2), value);
    else item.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) item.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return item;
}
const p = (key, classes = '', vars) => el('p', { class: classes }, t(key, vars));
const heading = (level, key) => el('h' + level, {}, t(key));
const anchor = (label, href, classes = '') => el('a', { href, class: classes }, label);
const button = (label, click, classes = 'secondary') =>
  el('button', { type: 'button', class: classes, onclick: click }, label);
const actions = (...items) => el('div', { class: 'actions' }, items);
const card = (...items) => el('section', { class: 'card' }, items);
const notice = () => el('p', { class: 'notice', role: 'status', tabindex: '-1' });
const envelope = (classes = '') => el('img', { class: classes, src: '/envelope.svg', alt: '', width: 580, height: 440 });
const toEvent = (id, kind, value) => '/e/' + id + '/' + kind + (value ? '#k=' + value : '');
const fullLink = (id, kind, value) => location.origin + toEvent(id, kind, value);

function remembered() {
  const data = storage.read('events', []);
  return Array.isArray(data) ? data.filter(item => item && /^[0-9a-f-]{36}$/.test(item.id) &&
    ['organizer', 'participant'].includes(item.role) && /^[\w-]{43}$/.test(item.token) &&
    typeof item.title === 'string') : [];
}
function remember(id, kind, value, title) {
  return storage.write('events', [{ id, role: kind, token: value, title },
    ...remembered().filter(item => item.id !== id || item.role !== kind)]);
}
function forget(id, kind) {
  return storage.write('events', remembered().filter(item => item.id !== id || item.role !== kind));
}
function errorText(error) {
  return t(error?.message && Object.hasOwn(strings, error.message) ? error.message : 'unavailable');
}
function tell(area, error) {
  area.textContent = errorText(error);
  area.focus();
}
async function request(path, { method = 'GET', body, kind, key } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (kind && key) headers.Authorization = kind[0].toUpperCase() + kind.slice(1) + ' ' + key;
  const response = await fetch('/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit', cache: 'no-store', redirect: 'error' });
  if (!response.ok) {
    let code;
    try { code = (await response.json()).error; } catch { /* Edge error pages can be HTML. */ }
    throw new Error(code || (response.status === 429 ? 'rateLimited' : 'unavailable'));
  }
  return response.json();
}
const getConfig = () => configPromise ??= request('/config').catch(error => {
  configPromise = null;
  throw error;
});
function eventRequest(suffix = '', method = 'GET', body) {
  return request('/events/' + eventId + suffix, { method, body, kind: role, key: access });
}

function scaffold() {
  if (!['pl', 'en'].includes(language)) language = navigator.languages?.[0]?.toLowerCase().startsWith('pl') ? 'pl' : 'en';
  document.documentElement.lang = language;
  const languageControl = el('select', { 'aria-label': t('language'), onchange: event => {
    language = event.target.value;
    storage.write('language', language);
    render();
  } }, el('option', { value: 'en', lang: 'en', selected: language === 'en' }, 'English'),
  el('option', { value: 'pl', lang: 'pl', selected: language === 'pl' }, 'Polski'));
  document.querySelector('#header').replaceChildren(
    anchor(t('skip'), '#main', 'skip'),
    el('div', { class: 'shell masthead' },
      el('a', { class: 'brand', href: '/', 'aria-label': 'ChristmasDraw · ' + t('home') },
        el('img', { src: '/mark.svg', alt: '', width: 36, height: 36 }), 'ChristmasDraw'),
      el('nav', { 'aria-label': t('home') }, anchor(t('saved'), '/saved'), languageControl)));
  document.querySelector('#footer').replaceChildren(el('div', { class: 'shell footer' },
    el('span', {}, 'ChristmasDraw'), anchor(t('privacy'), '/privacy')));
}
function layout(...items) {
  main.replaceChildren(el('div', { class: 'shell page' }, items));
}
function landing() {
  layout(el('section', { class: 'hero' },
    el('div', { class: 'hero-copy' }, p('season', 'eyebrow'), heading(1, 'headline'), p('intro', 'lede'),
      actions(anchor(t('create'), '/create', 'button primary')), p('free', 'free')),
    envelope('hero-art')),
  el('section', { class: 'how' }, heading(2, 'how'), el('div', { class: 'steps' },
    [['plan', 'planText'], ['inviteStep', 'inviteText'], ['openStep', 'openText']]
      .map(([title, detail]) => card(heading(3, title), p(detail))))));
}

function field(title, control, hint) {
  const note = hint ? el('span', { class: 'hint', id: 'help-' + control.name }, t(hint)) : null;
  if (note) control.setAttribute('aria-describedby', note.id);
  return el('label', { class: 'field' }, el('span', {}, t(title)), control, note);
}
const input = (name, value, options = {}) => el('input', { name, value, ...options });
function option(value, text, selected) { return el('option', { value, selected }, text); }
function formData(form) { return Object.fromEntries(new FormData(form)); }

function wallParts(ms, zone) {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const parts = Object.fromEntries(format.formatToParts(ms).map(part => [part.type, part.value]));
  return { date: [parts.year, parts.month, parts.day].join('-'), time: parts.hour + ':' + parts.minute };
}
function eventFields(config, state) {
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const zone = state?.zone || browserZone;
  const { date, time } = wallParts(state?.drawAt ?? Date.now() + 24 * 60 * 60 * 1000, zone);
  const supported = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') :
    ['Europe/Warsaw', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney'];
  const zones = [...new Set([zone, browserZone, 'UTC', ...supported])];
  const currency = state?.currency || (language === 'pl' ? 'PLN' : 'EUR');
  const scale = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  const amount = state ? (state.budget / 10 ** scale).toFixed(scale) : '';
  return [
    field('title', input('title', state?.title ?? '', { required: true, maxlength: 100, placeholder: t('titlePlaceholder') })),
    el('div', { class: 'form-grid' },
      field('budget', input('amount', amount, { required: true, maxlength: 16, inputmode: 'decimal', placeholder: '100' })),
      field('currency', el('select', { name: 'currency' }, config.currencies.map(code => option(code, code, code === currency)))),
      field('date', input('date', date, { type: 'date', required: true })),
      field('time', input('time', time, { type: 'time', required: true }))),
    field('zone', input('zone', zone, { required: true, maxlength: 80, list: 'zones', spellcheck: 'false' }), 'zoneHint'),
    el('datalist', { id: 'zones' }, zones.map(name => option(name, name)))
  ];
}
function slipFields(state, withName) {
  return [
    withName ? field('name', input('name', state?.name ?? '', { required: true, maxlength: 80, autocomplete: 'nickname' }), 'nameHint') : null,
    field('wishes', el('textarea', { name: 'wishes', maxlength: 3000, rows: 4 }, state?.wishes ?? '')),
    field('links', el('textarea', { name: 'links', maxlength: 10244, rows: 3, spellcheck: 'false' }, state?.links?.join('\n') ?? ''), 'linksHint')
  ];
}
const eventBody = data => ({ title: data.title, amount: data.amount, currency: data.currency,
  zone: data.zone, local: data.date + 'T' + data.time });
const slipBody = data => ({ ...(data.name === undefined ? {} : { name: data.name }), wishes: data.wishes,
  links: data.links.split(/\r?\n/).map(line => line.trim()).filter(Boolean) });

let turnstileScript;
function challenge(config, name) {
  if (config.local) return { node: p('localMode', 'hint'), get: () => undefined, reset() {} };
  const error = notice();
  const slot = el('div', { class: 'challenge' });
  let response;
  let widget;
  if (!config.siteKey) error.textContent = t('unavailable');
  else {
    turnstileScript ??= new Promise((resolve, reject) => {
      const script = el('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
        async: true, onload: resolve, onerror: reject });
      document.head.append(script);
    }).catch(error => { turnstileScript = null; throw error; });
    turnstileScript.then(() => {
      if (!slot.isConnected) return;
      widget = window.turnstile.render(slot, { sitekey: config.siteKey, action: name, language,
        size: 'flexible', callback: value => { response = value; error.textContent = ''; },
        'expired-callback': () => { response = undefined; },
        'error-callback': () => { response = undefined; error.textContent = t('challengeFailed'); } });
    }).catch(() => { error.textContent = t('unavailable'); });
  }
  return {
    node: el('div', { 'aria-label': t('captcha') }, slot, error),
    get() {
      if (!config.siteKey) throw new Error('unavailable');
      if (!response) throw new Error('challengeFailed');
      return response;
    },
    reset() { if (widget !== undefined) { response = undefined; window.turnstile.reset(widget); } }
  };
}
function replacePage(content) {
  layout(el('div', { class: 'narrow' }, content));
}
function makeForm(fields, label, submit, verification) {
  const error = notice();
  const send = el('button', { type: 'submit', class: 'primary' }, t(label));
  return el('form', { class: 'form', onsubmit: async event => {
    event.preventDefault();
    if (send.disabled) return;
    send.disabled = true;
    error.textContent = '';
    try {
      const data = formData(event.currentTarget);
      const proof = verification?.get();
      await submit(data, proof);
    } catch (problem) {
      verification?.reset();
      tell(error, problem);
    } finally { send.disabled = false; }
  } }, fields, verification?.node, error, actions(send));
}

function linkBox(label, link, hint, shared = false) {
  const text = el('input', { type: 'url', value: link, readonly: true, onclick: event => event.currentTarget.select() });
  const area = notice();
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); area.textContent = t('copied'); }
    catch { text.focus(); text.select(); area.textContent = t('copyManually'); }
  };
  return el('div', { class: 'linkbox' }, field(label, text), p(hint, 'hint'),
    actions(button(t('copy'), copy), shared && navigator.share ? button(t('share'), async () => {
      try { await navigator.share({ title: 'ChristmasDraw', url: link }); }
      catch (error) { if (error.name !== 'AbortError') await copy(); }
    }) : null), area);
}

async function createPage() {
  const config = await getConfig();
  const verification = challenge(config, 'create');
  replacePage([heading(1, 'create'), p('createIntro', 'lede'), card(makeForm(eventFields(config), 'create',
    async (data, proof) => {
      const result = await request('/events', { method: 'POST', body: { ...eventBody(data), challenge: proof } });
      confirmation = { result, kind: 'organizer' };
      showConfirmation(result, 'organizer');
    }, verification))]);
}
let confirmation;
function showConfirmation(result, kind) {
  const organizer = kind === 'organizer';
  const keep = remember(result.id, kind, result.token, result.title);
  replacePage([
    heading(1, organizer ? 'created' : 'joined'), el('p', { class: 'lede' }, result.title),
    card(linkBox(organizer ? 'organizerLink' : 'participantLink', fullLink(result.id, kind, result.token),
      organizer ? 'organizerWarning' : 'participantWarning'),
    p(keep ? 'savedHint' : 'storageUnavailable', 'hint'),
    actions(anchor(t('openDashboard'), toEvent(result.id, kind, result.token), 'button primary'))),
    organizer ? card(linkBox('invite', fullLink(result.id, 'invite', result.invite), 'inviteHint', true),
      actions(anchor(t('joinSelf'), toEvent(result.id, 'invite', result.invite), 'button secondary'))) : null
  ]);
  main.focus();
}

function confirmAction(label, message, vars) {
  return new Promise(resolve => {
    const dialog = el('dialog', { 'aria-labelledby': 'dialog-heading' },
      el('h2', { id: 'dialog-heading' }, t(label)), p(message, '', vars),
      el('form', { method: 'dialog', class: 'actions' },
        el('button', { value: 'cancel', class: 'secondary', autofocus: true }, t('cancel')),
        el('button', { value: 'confirm', class: 'primary' }, t(label))));
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'confirm');
      dialog.remove();
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}

function displayState(event) {
  return event.status === 'open' && event.drawAt <= event.now ? 'due' : event.status;
}
function eventHeader(event) {
  const state = displayState(event);
  return el('section', { class: 'event-intro' }, el('span', { class: 'eyebrow' }, t(role)),
    el('h1', {}, event.title),
    el('div', { class: 'facts' },
      el('span', { class: 'status ' + state, id: 'event-status' }, t(state)),
      el('span', {}, t('count', { count: event.count }))),
    el('dl', { class: 'metadata' }, [
      ['budget', formatBudget(event.budget, event.currency)],
      ['drawDate', formatDate(event.drawAt, event.zone) + ' · ' + event.zone],
      ['expiresLabel', formatDate(event.expiresAt, event.zone)]
    ].map(([label, value]) => el('div', {}, el('dt', {}, t(label)), el('dd', {}, value)))),
    state === 'blocked' ? p('blockedText', 'callout') : null,
    state === 'due' ? p('dueText', 'callout') : null,
    state === 'open' ? countdown(event) : null,
    actions(button(t('refresh'), () => { dueRefresh = 0; render(); })));
}

function countdown(event) {
  const start = performance.now();
  const value = el('p', { class: 'countdown', 'aria-hidden': 'true' });
  const wrap = el('div', { class: 'countdown-box' }, p('remaining', 'hint'), value);
  function tick() {
    const seconds = Math.max(0, Math.ceil((event.drawAt - event.now - (performance.now() - start)) / 1000));
    value.textContent = t('duration', { d: Math.floor(seconds / 86400), h: Math.floor(seconds / 3600) % 24,
      m: Math.floor(seconds / 60) % 60, s: seconds % 60 });
    if (seconds === 0) { clearInterval(timer); render(); }
  }
  timer = setInterval(tick, 1000);
  tick();
  return wrap;
}

async function invitation(event) {
  const state = displayState(event);
  if (state !== 'open' || event.count >= 50) {
    replacePage([eventHeader(event), state === 'drawn' ? p('drawnText') : event.count >= 50 ? p('fullText') : null]);
    return;
  }
  const config = await getConfig();
  const verification = challenge(config, 'join');
  replacePage([eventHeader(event), card(heading(2, 'join'), makeForm(slipFields(null, true), 'join',
    async (data, proof) => {
      const result = await eventRequest('/join', 'POST', { ...slipBody(data), challenge: proof });
      confirmation = { result, kind: 'participant' };
      showConfirmation(result, 'participant');
    }, verification))]);
}

function resultCard(result, giver) {
  return el('section', { class: 'result-content', tabindex: '-1' }, p(giver ? 'recipientFor' : 'recipient', 'eyebrow', { name: giver }),
    el('h2', {}, result.name), el('p', { class: 'result-budget' }, t('budget') + ' · ' + formatBudget(result.budget, result.currency)),
    heading(3, 'recipientWishes'), result.wishes ? el('p', { class: 'wishes' }, result.wishes) : p('noWishes'),
    result.links.length ? el('ul', { class: 'products' }, result.links.map((link, index) => {
      const url = new URL(link);
      return el('li', {}, el('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer external' },
        t('productLink', { n: index + 1 }), ' · ', url.hostname));
    })) : null);
}
function envelopeCard(event) {
  const area = notice();
  const art = envelope('mini-envelope');
  const section = card(heading(2, 'revealStep'), art);
  if (event.status !== 'drawn') {
    section.append(p('envelopeWaiting', 'hint'));
    return section;
  }
  const reveal = button(t(event.self.openedAt ? 'revisitEnvelope' : 'openEnvelope'), async () => {
    reveal.disabled = true;
    area.textContent = '';
    try {
      const result = await eventRequest('/reveal', 'POST');
      if (!event.self.openedAt && !matchMedia('(prefers-reduced-motion: reduce)').matches && art.animate) {
        try {
          await art.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-9px) rotate(-2deg)' },
            { transform: 'translateY(9px)', opacity: 0.25 }], { duration: 360, easing: 'ease-out' }).finished;
        } catch { /* Continue if the browser cancels animation. */ }
      }
      const slip = resultCard(result);
      section.replaceChildren(slip, actions(button(t('revisitEnvelope'), () => render())));
      slip.focus();
    } catch (error) { tell(area, error); }
    finally { reveal.disabled = false; }
  }, 'primary');
  section.append(p('envelopeHint', 'hint'), actions(reveal), area);
  return section;
}
function membersCard(event) {
  return card(heading(2, 'members'),
    event.members.length ? el('ul', { class: 'member-list simple' }, event.members.map(member => el('li', {}, member.name))) : p('none'));
}
function accessCard(event, keep) {
  const label = role === 'organizer' ? 'organizerLink' : 'participantLink';
  return card(el('details', {}, el('summary', {}, t(label)),
    linkBox(label, fullLink(event.id, role, access), role === 'organizer' ? 'organizerWarning' : 'participantWarning'),
    p(keep ? 'savedHint' : 'storageUnavailable', 'hint')));
}
function participantPage(event, keep) {
  const nameEditable = ['open', 'blocked'].includes(displayState(event));
  replacePage([eventHeader(event), envelopeCard(event), membersCard(event),
    card(el('details', {}, el('summary', {}, t('editSlip')),
      makeForm(slipFields(event.self, nameEditable), 'save', async data => {
        await eventRequest('/slip', 'PATCH', slipBody(data));
        await render('updated');
      }))),
    accessCard(event, keep)]);
}
function showModal(content, title) {
  const dialog = el('dialog', { 'aria-label': title }, content,
    el('form', { method: 'dialog', class: 'actions' }, el('button', { class: 'secondary' }, t('close'))));
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
function memberControls(event, member) {
  const area = notice();
  const editable = ['open', 'blocked'].includes(displayState(event));
  function run(label, confirmationKey, suffix, success, classes) {
    return button(t(label), async click => {
      const control = click.currentTarget;
      control.disabled = true;
      try {
        if (!await confirmAction(label, confirmationKey, { name: member.name })) return;
        area.textContent = '';
        const data = await eventRequest('/members/' + member.id + '/' + suffix, 'POST');
        await success(data);
      } catch (error) { tell(area, error); }
      finally { control.disabled = false; }
    }, classes);
  }
  return el('li', {},
    el('strong', {}, member.name),
    event.status === 'drawn' ? el('div', { class: 'reveal-meta' },
      member.revealedAt ? p('revealedBy', 'hint', { actor: t(member.revealActor), date: formatDate(member.revealedAt, event.zone) }) : p('unopened', 'hint'),
      member.openedAt ? p('openedAt', 'hint', { date: formatDate(member.openedAt, event.zone) }) : null,
      member.organizerRevealAt ? p('organizerRevealAt', 'hint', { date: formatDate(member.organizerRevealAt, event.zone) }) : null) : null,
    actions(
      run('replace', 'confirmReplace', 'replace', data => showModal(
        linkBox('participantLink', fullLink(data.id, 'participant', data.token), 'replacementWarning'), t('participantLink'))),
      editable ? run('remove', 'confirmRemove', 'remove', () => render('updated'), 'secondary danger') : null,
      event.status === 'drawn' ? run('emergency', 'confirmEmergency', 'reveal', async data => {
        await render();
        showModal(resultCard(data, member.name), t('emergency'));
      }) : null), area);
}

async function organizerPage(event, keep) {
  const editable = ['open', 'blocked'].includes(displayState(event));
  const config = editable ? await getConfig() : null;
  const sectionNotice = notice();
  function eventAction(label, message, suffix, method, classes) {
    return button(t(label), async click => {
      const control = click.currentTarget;
      control.disabled = true;
      try {
        if (!await confirmAction(label, message)) return;
        await eventRequest(suffix, method, suffix === '/redraw' ? { revision: event.revision } : undefined);
        if (method === 'DELETE') {
          forget(event.id, 'organizer');
          forget(event.id, 'participant');
          location.assign('/saved');
        } else await render('updated');
      } catch (error) { tell(sectionNotice, error); }
      finally { control.disabled = false; }
    }, classes);
  }
  replacePage([eventHeader(event),
    card(linkBox('invite', fullLink(event.id, 'invite', event.invite), 'inviteHint', true),
      event.status === 'open' ? actions(anchor(t('joinSelf'), toEvent(event.id, 'invite', event.invite), 'button secondary')) : null),
    card(heading(2, 'members'), event.members.length ?
      el('ul', { class: 'member-list' }, event.members.map(member => memberControls(event, member))) : p('none')),
    card(heading(2, 'settings'),
      editable ? el('details', {}, el('summary', {}, t('editEvent')),
        makeForm(eventFields(config, event), 'save', async data => {
          await eventRequest('', 'PATCH', eventBody(data));
          await render('updated');
        })) : null,
      event.status === 'drawn' && !event.canRedraw ? p('redrawLocked', 'hint') : null,
      actions(event.canRedraw ? eventAction('redraw', 'confirmRedraw', '/redraw', 'POST') : null,
        eventAction('delete', 'confirmDelete', '', 'DELETE', 'secondary danger')),
      sectionNotice),
    accessCard(event, keep)]);
}

function savedPage() {
  const list = remembered();
  replacePage([heading(1, 'saved'), p('savedHint', 'lede'), list.length ?
    el('ul', { class: 'saved-list' }, list.map(item => el('li', { class: 'card' },
      el('div', {}, el('span', { class: 'eyebrow' }, t(item.role)),
        el('h2', {}, anchor(item.title, toEvent(item.id, item.role, item.token)))),
      button(t('forget'), async () => {
        if (await confirmAction('forget', 'forgetConfirm') && forget(item.id, item.role)) savedPage();
      })))) : card(p('savedEmpty'), actions(anchor(t('create'), '/create', 'button primary')))]);
}
async function privacyPage() {
  let config;
  try { config = await getConfig(); } catch { /* Privacy information remains available. */ }
  replacePage([heading(1, 'privacy'),
    ...[['privacyData', 'privacyDataText'], ['privacyRetention', 'privacyRetentionText'], ['privacyInfra', 'privacyInfraText'],
      ['project', 'projectText']].map(([title, detail]) => card(heading(2, title), p(detail))),
    card(heading(2, 'operator'), config?.operatorName && config.operatorContact ?
      el('p', {}, config.operatorName, el('br'), config.operatorContact) : p('operatorMissing'))]);
}

let renderVersion = 0;
async function render(message) {
  const version = ++renderVersion;
  clearTimeout(timer);
  scaffold();
  try {
    if (confirmation) return showConfirmation(confirmation.result, confirmation.kind);
    if (location.pathname === '/') return landing();
    if (location.pathname === '/saved') return savedPage();
    if (location.pathname === '/privacy') return await privacyPage();
    layout(p('loading', 'lede'));
    if (location.pathname === '/create') return await createPage();
    if (!role) throw new Error('missingEvent');
    if (!access) throw new Error('accessRequired');
    const event = await eventRequest();
    if (version !== renderVersion) return;
    const keep = role === 'invite' || remember(eventId, role, access, event.title);
    if (role === 'invite') await invitation(event);
    else if (role === 'participant') participantPage(event, keep);
    else await organizerPage(event, keep);
    if (version !== renderVersion) return;
    if (message) {
      const status = el('p', { class: 'flash', role: 'status' }, t(message));
      main.querySelector('.page').prepend(status);
    }
    if (displayState(event) === 'due' && dueRefresh < 2) {
      dueRefresh++;
      timer = setTimeout(() => render(), 30_000);
    }
  } catch (error) {
    if (version !== renderVersion) return;
    replacePage([heading(1, error.message === 'expired' ? 'expiredTitle' : 'errorTitle'),
      card(el('p', { role: 'alert' }, errorText(error)), actions(
        button(t('retry'), () => render()), anchor(t('back'), '/', 'button secondary')))]);
  }
}
render();
