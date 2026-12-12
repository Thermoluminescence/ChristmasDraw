export class Problem extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const DAY = 86_400_000;
export const NOW = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
export const TOKEN = /^[\w-]{43}$/;
export const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const scales: Record<string, number> = Object.freeze({
  PLN: 2, EUR: 2, USD: 2, GBP: 2, CHF: 2, CZK: 2, DKK: 2, NOK: 2, SEK: 2,
  CAD: 2, AUD: 2, NZD: 2, HUF: 2, RON: 2, UAH: 2, JPY: 0, KRW: 0,
  CNY: 2, INR: 2, BRL: 2, MXN: 2, SGD: 2, ZAR: 2, AED: 2, BHD: 3
});
export const currencies = Object.keys(scales);

export function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export async function hash(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
}

type Data = Record<string, unknown>;
export async function readBody(request: Request): Promise<Data> {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new Problem(415, 'jsonRequired');
  }
  const max = 24 * 1024;
  if (Number(request.headers.get('Content-Length')) > max) throw new Problem(413, 'bodyTooLarge');
  const bytes = new Uint8Array(max);
  const reader = request.body?.getReader();
  if (!reader) throw new Problem(400, 'invalid');
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > max) {
      void reader.cancel().catch(() => undefined);
      throw new Problem(413, 'bodyTooLarge');
    }
    bytes.set(value, size);
    size += value.length;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed as Data;
  } catch { throw new Problem(400, 'invalid'); }
}

function clean(value: unknown, min: number, max: number, code: string) {
  if (typeof value !== 'string') throw new Problem(400, code);
  const text = value.normalize('NFC').trim();
  if (text.length < min || text.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/u.test(text)) {
    throw new Problem(400, code);
  }
  return text;
}

export function localToUtc(local: string, zone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ||
      !/^(?:UTC|[A-Za-z][A-Za-z_+\-0-9]*(?:\/[A-Za-z_+\-0-9]+)+)$/.test(zone)) {
    throw new Problem(400, 'invalidDate');
  }
  const wall = Date.parse(local + ':00Z');
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0, 16) !== local) throw new Problem(400, 'invalidDate');
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
  } catch { throw new Problem(400, 'invalidZone'); }
  function wallAt(ms: number) {
    const parts = Object.fromEntries(format.formatToParts(ms).map(part => [part.type, part.value]));
    return Date.parse(parts.year + '-' + parts.month + '-' + parts.day + 'T' +
      parts.hour + ':' + parts.minute + ':' + parts.second + 'Z');
  }
  const offsets = new Set([wall - DAY, wall, wall + DAY].map(ms => wallAt(ms) - ms));
  const candidates = Array.from(offsets, offset => wall - offset).filter(ms => wallAt(ms) === wall);
  if (!candidates.length) throw new Problem(400, 'nonexistentTime');
  if (candidates.length > 1) throw new Problem(400, 'ambiguousTime');
  return candidates[0];
}

export function eventInput(body: Data, expires: number, now: number) {
  const title = clean(body.title, 1, 100, 'invalidTitle').replace(/\s+/gu, ' ');
  const currency = body.currency;
  if (typeof currency !== 'string' || !Object.hasOwn(scales, currency)) throw new Problem(400, 'invalidCurrency');
  const scale = scales[currency];
  const amount = clean(body.amount, 1, 16, 'invalidBudget').replace(',', '.');
  if (!/^\d{1,8}(?:\.\d{1,3})?$/.test(amount)) throw new Problem(400, 'invalidBudget');
  const [whole, fraction = ''] = amount.split('.');
  if (fraction.length > scale) throw new Problem(400, 'invalidBudget');
  const budget = Number(whole) * 10 ** scale + Number(fraction.padEnd(scale, '0'));
  if (!budget) throw new Problem(400, 'invalidBudget');
  const zone = clean(body.zone, 1, 80, 'invalidZone');
  const drawAt = localToUtc(clean(body.local, 16, 16, 'invalidDate'), zone);
  if (drawAt <= now || drawAt >= expires) throw new Problem(400, 'dateRange');
  return { title, currency, budget, zone, drawAt };
}

export function slipInput(body: Data, needsName: boolean) {
  const name = needsName ? clean(body.name, 1, 80, 'invalidName').replace(/\s+/gu, ' ') : '';
  const nameKey = name.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase().replace(/ł/g, 'l').normalize('NFC');
  if (needsName && (!nameKey.trim() || /\p{Cf}/u.test(name))) throw new Problem(400, 'invalidName');
  const wishes = clean(body.wishes, 0, 3000, 'invalidWishes');
  if (!Array.isArray(body.links) || body.links.length > 5) throw new Problem(400, 'invalidLinks');
  const links = body.links.map(value => {
    const text = clean(value, 1, 2048, 'invalidLinks');
    if (!/^https?:\/\//i.test(text) || /[\s\\]/u.test(text)) throw new Problem(400, 'invalidLinks');
    try {
      const url = new URL(text);
      if (!url.hostname || url.username || url.password || url.href.length > 2048) throw new Error();
      return url.href;
    } catch { throw new Problem(400, 'invalidLinks'); }
  });
  return { name, nameKey, wishes, links: JSON.stringify(links) };
}
