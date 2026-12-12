import { draw, scheduled, type EventRow } from './draw';
import { currencies, DAY, eventInput, hash, ID, NOW, Problem, readBody, slipInput, token, } from './validation';

interface Limiter { limit(input: { key: string }): Promise<{ success: boolean }> }
interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  READ_LIMIT: Limiter;
  WRITE_LIMIT: Limiter;
  CREATE_LIMIT: Limiter;
  APP_MODE?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  PUBLIC_HOSTS?: string;
  OPERATOR_NAME?: string;
  OPERATOR_CONTACT?: string;
}

type Role = 'invite' | 'participant' | 'organizer';
type Auth = { role: Role; digest: string; member?: Member; raw: string; event: EventRow };
type Member = { id: string; name: string; wishes: string; links: string };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  ...(status === 429 || status === 503 ? { 'Retry-After': '60' } : {})
}});
const unavailable = () => new Problem(503, 'unavailable');
const conflict = (code = 'changed') => new Problem(409, code);

function configuration(env: Env, url: URL) {
  const local = env.APP_MODE === 'local' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const hostAllowed = url.protocol === 'https:' && (env.PUBLIC_HOSTS ?? '').split(',').map(host => host.trim()).includes(url.hostname);
  const siteKey = env.TURNSTILE_SITE_KEY;
  const secret = env.TURNSTILE_SECRET_KEY;
  const usable = !!(hostAllowed && siteKey && secret && !/^\dx0{10}/.test(siteKey) && !/^\dx0{10}/.test(secret) &&
    env.OPERATOR_NAME?.trim() && env.OPERATOR_CONTACT?.trim());
  return { local, usable, siteKey: usable ? siteKey : null };
}

async function verifyHuman(env: Env, request: Request, body: Record<string, unknown>, action: string) {
  const mode = configuration(env, new URL(request.url));
  if (mode.local) return;
  if (!mode.usable) throw unavailable();
  const value = body.challenge;
  if (typeof value !== 'string' || !value || value.length > 2048) throw new Problem(400, 'challengeFailed');
  const remoteip = request.headers.get('CF-Connecting-IP');
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', redirect: 'manual',
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY!, response: value, ...(remoteip ? { remoteip } : {}) }),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw unavailable();
  const result = await response.json<{ success: boolean; action?: string; hostname?: string; 'error-codes'?: string[] }>();
  if (result['error-codes']?.some(code => code === 'internal-error' || code === 'invalid-input-secret' || code === 'missing-input-secret')) throw unavailable();
  if (!result.success || result.action !== action || result.hostname !== new URL(request.url).hostname) {
    throw new Problem(400, 'challengeFailed');
  }
}

async function eventById(db: D1Database, id: string) {
  return db.prepare('SELECT * FROM events WHERE id = ?').bind(id).first<EventRow & { organizer_hash: string; invite_hash: string }>();
}

async function authenticate(db: D1Database, request: Request, id: string): Promise<Auth> {
  const match = /^(Invite|Participant|Organizer) ([\w-]{43})$/.exec(request.headers.get('Authorization') ?? '');
  if (!match) throw new Problem(401, 'accessRequired');
  const role = match[1].toLowerCase() as Role;
  const raw = match[2];
  const digest = await hash(raw);
  const event = await eventById(db, id);
  if (!event) throw new Problem(404, 'missingEvent');
  const member = role === 'participant' ? await db.prepare(
    'SELECT id, name, wishes, links FROM participants WHERE event_id = ? AND token_hash = ?'
  ).bind(id, digest).first<Member>() : null;
  if (role === 'participant' ? !member : digest !== (role === 'invite' ? event.invite_hash : event.organizer_hash)) {
    throw new Problem(404, 'missingEvent');
  }
  if (event.expires_at <= Date.now()) throw new Problem(410, 'expired');
  return { role, digest, member: member ?? undefined, raw, event };
}

async function inviteFor(raw: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ChristmasDraw invitation v1:' + raw));
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function requireRole(auth: Auth, role: Role) {
  if (auth.role !== role) throw new Problem(403, 'accessDenied');
}

async function create(request: Request, env: Env) {
  const body = await readBody(request);
  await verifyHuman(env, request, body, 'create');
  const now = Date.now();
  const expiry = now + 90 * DAY;
  const input = eventInput(body, expiry, now);
  const id = crypto.randomUUID();
  const organizer = token();
  const invite = await inviteFor(organizer);
  await env.DB.prepare(`INSERT INTO events
    (id, title, organizer_hash, invite_hash, budget, currency, draw_at, zone, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, input.title, await hash(organizer), await hash(invite), input.budget,
      input.currency, input.drawAt, input.zone, now, expiry).run();
  return json({ id, token: organizer, invite, title: input.title }, 201);
}

async function view(db: D1Database, request: Request, auth: Auth) {
  let { event } = auth;
  const now = Date.now();
  if (event.status === 'open' && event.draw_at <= now) {
    await draw(db, event);
    auth = await authenticate(db, request, event.id);
    event = auth.event;
  }
  const info = {
    id: event.id, title: event.title, budget: event.budget, currency: event.currency,
    zone: event.zone, drawAt: event.draw_at, expiresAt: event.expires_at,
    originalDrawAt: event.original_draw_at, status: event.status, now
  };
  if (auth.role === 'invite') {
    const row = await db.prepare('SELECT COUNT(*) AS count FROM participants WHERE event_id = ?').bind(event.id).first<{count: number}>();
    return json({ ...info, count: row?.count ?? 0 });
  }
  if (auth.role === 'organizer') {
    const { results: members } = await db.prepare(`SELECT p.id, p.name,
      a.first_reveal_at AS revealedAt, a.first_reveal_actor AS revealActor, a.opened_at AS openedAt,
      a.organizer_reveal_at AS organizerRevealAt
      FROM participants p LEFT JOIN assignments a ON a.event_id = p.event_id AND a.giver_id = p.id
      WHERE p.event_id = ? ORDER BY p.created_at, p.id`).bind(event.id).all<{revealedAt: number | null}>();
    return json({ ...info, members, count: members.length, invite: await inviteFor(auth.raw),
      revision: event.revision, canRedraw: event.status === 'drawn' && members.every(member => member.revealedAt === null) });
  }
  const [names, assignment] = await db.batch([
    db.prepare(`SELECT p.name FROM participants p WHERE p.event_id = ?
      AND EXISTS(SELECT 1 FROM participants WHERE event_id = p.event_id AND id = ? AND token_hash = ?)
      ORDER BY p.created_at, p.id`).bind(event.id, auth.member!.id, auth.digest),
    db.prepare(`SELECT p.id, p.name, p.wishes, p.links, a.opened_at AS openedAt
      FROM participants p LEFT JOIN assignments a ON a.event_id = p.event_id AND a.giver_id = p.id
      WHERE p.event_id = ? AND p.id = ? AND p.token_hash = ?`).bind(event.id, auth.member!.id, auth.digest)
  ]);
  const self = assignment.results[0] as unknown as (Member & { openedAt: number | null }) | undefined;
  if (!self) throw new Problem(403, 'accessDenied');
  return json({ ...info, members: names.results, count: names.results.length,
    self: { name: self.name, wishes: self.wishes, links: JSON.parse(self.links), openedAt: self.openedAt } });
}

async function join(db: D1Database, env: Env, request: Request, auth: Auth) {
  requireRole(auth, 'invite');
  if (auth.event.status !== 'open' || auth.event.draw_at <= Date.now()) throw conflict('registrationClosed');
  const body = await readBody(request);
  const input = slipInput(body, true);
  await verifyHuman(env, request, body, 'join');
  const privateToken = token();
  const result = await db.prepare(`INSERT INTO participants
    (event_id, id, token_hash, name, name_key, wishes, links, created_at, updated_at)
    SELECT e.id, ?, ?, ?, ?, ?, ?, ${NOW}, ${NOW} FROM events e
    WHERE e.id = ? AND e.invite_hash = ? AND e.status = 'open' AND e.draw_at > ${NOW} AND e.expires_at > ${NOW}
    AND (SELECT COUNT(*) FROM participants WHERE event_id = e.id) < 50
    AND NOT EXISTS (SELECT 1 FROM participants WHERE event_id = e.id AND name_key = ?)`)
    .bind(crypto.randomUUID(), await hash(privateToken), input.name, input.nameKey, input.wishes,
      input.links, auth.event.id, auth.digest, input.nameKey).run();
  if (!result.meta.changes) {
    const state = await db.prepare(`SELECT status, draw_at, expires_at,
      (SELECT COUNT(*) FROM participants WHERE event_id = e.id) AS count FROM events e WHERE id = ?`)
      .bind(auth.event.id).first<{status: string; draw_at: number; expires_at: number; count: number}>();
    const now = Date.now();
    if (!state || state.status !== 'open' || state.draw_at <= now || state.expires_at <= now) throw conflict('registrationClosed');
    throw conflict(state.count >= 50 ? 'eventFull' : 'duplicateName');
  }
  return json({ id: auth.event.id, token: privateToken, title: auth.event.title }, 201);
}

const editable = `(status = 'blocked' OR (status = 'open' AND draw_at > ${NOW}))`;
async function editEvent(db: D1Database, request: Request, auth: Auth) {
  requireRole(auth, 'organizer');
  const input = eventInput(await readBody(request), auth.event.expires_at, Date.now());
  const result = await db.prepare(`UPDATE events SET title = ?, budget = ?, currency = ?, zone = ?,
    draw_at = ?, status = 'open', revision = revision + 1
    WHERE id = ? AND organizer_hash = ? AND revision = ? AND expires_at > ${NOW} AND ${editable}
    AND ? > ${NOW} AND ? < expires_at`)
    .bind(input.title, input.budget, input.currency, input.zone, input.drawAt,
      auth.event.id, auth.digest, auth.event.revision, input.drawAt, input.drawAt).run();
  if (!result.meta.changes) throw conflict();
  return json({ ok: true });
}

async function editSlip(db: D1Database, request: Request, auth: Auth) {
  requireRole(auth, 'participant');
  const body = await readBody(request);
  const member = auth.member!;
  const rename = Object.hasOwn(body, 'name') && body.name !== member.name;
  const input = slipInput(body, rename);
  const result = await db.prepare(`UPDATE participants AS p SET
    wishes = ?, links = ?, updated_at = ${NOW},
    name = CASE WHEN ? THEN ? ELSE name END, name_key = CASE WHEN ? THEN ? ELSE name_key END
    WHERE event_id = ? AND id = ? AND token_hash = ?
    AND EXISTS (SELECT 1 FROM events WHERE id = p.event_id AND expires_at > ${NOW}
      AND (? = 0 OR ${editable}))
    AND (? = 0 OR NOT EXISTS (SELECT 1 FROM participants other
      WHERE other.event_id = p.event_id AND other.id <> p.id AND other.name_key = ?))`)
    .bind(input.wishes, input.links, +rename, input.name, +rename, input.nameKey, auth.event.id, member.id,
      auth.digest, +rename, +rename, input.nameKey).run();
  if (!result.meta.changes) {
    if (rename) {
      const duplicate = await db.prepare('SELECT 1 FROM participants WHERE event_id = ? AND id <> ? AND name_key = ?')
        .bind(auth.event.id, member.id, input.nameKey).first();
      if (duplicate) throw conflict('duplicateName');
    }
    throw conflict();
  }
  return json({ ok: true });
}

async function manageMember(db: D1Database, auth: Auth, id: string, operation: string) {
  requireRole(auth, 'organizer');
  const remove = operation === 'remove';
  const replacement = token();
  const action = remove ? 'DELETE FROM participants' : 'UPDATE participants SET token_hash = ?, updated_at = ' + NOW;
  const result = await db.prepare(`${action} WHERE event_id = ? AND id = ?
    AND EXISTS (SELECT 1 FROM events WHERE id = participants.event_id AND organizer_hash = ?
      AND expires_at > ${NOW} ${remove ? 'AND ' + editable : ''})`)
    .bind(...(remove ? [] : [await hash(replacement)]), auth.event.id, id, auth.digest).run();
  if (!result.meta.changes) throw conflict();
  return json(remove ? { ok: true } : { id: auth.event.id, token: replacement, title: auth.event.title });
}

async function disclose(db: D1Database, auth: Auth, giverId: string, actor: 'participant' | 'organizer') {
  requireRole(auth, actor);
  const eventId = auth.event.id;
  const authorization = actor === 'organizer' ? 'e.organizer_hash = ?' :
    'EXISTS (SELECT 1 FROM participants g WHERE g.event_id = e.id AND g.id = a.giver_id AND g.token_hash = ?)';
  const target = `a.event_id = ? AND a.giver_id = ? AND a.draw_id = e.draw_id
    AND e.status = 'drawn' AND e.expires_at > ${NOW} AND ${authorization}`;
  const field = actor === 'organizer' ? 'organizer_reveal_at' : 'opened_at';
  const [, result] = await db.batch([
    db.prepare(`UPDATE assignments AS a SET first_reveal_at = COALESCE(first_reveal_at, ${NOW}),
      first_reveal_actor = COALESCE(first_reveal_actor, ?), ${field} = COALESCE(${field}, ${NOW})
      FROM events e WHERE e.id = a.event_id AND ${target}`).bind(actor, eventId, giverId, auth.digest),
    db.prepare(`SELECT p.name, p.wishes, p.links, e.budget, e.currency FROM assignments a
      JOIN events e ON e.id = a.event_id
      JOIN participants p ON p.event_id = a.event_id AND p.id = a.recipient_id
      WHERE ${target} AND a.${field} IS NOT NULL`).bind(eventId, giverId, auth.digest)
  ]);
  const row = result.results[0] as { name: string; wishes: string; links: string; budget: number; currency: string } | undefined;
  if (!row) throw conflict('resultUnavailable');
  return json({ ...row, links: JSON.parse(row.links) });
}

async function api(request: Request, env: Env) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) throw new Problem(405, 'method');
  const origin = request.headers.get('Origin');
  if ((origin !== null && origin !== url.origin) ||
      (method !== 'GET' && request.headers.get('Sec-Fetch-Site') === 'cross-site')) throw new Problem(403, 'accessDenied');
  const key = request.headers.get('CF-Connecting-IP') || 'unknown';
  const limiter = method === 'GET' ? env.READ_LIMIT : pathname === '/api/events' ? env.CREATE_LIMIT : env.WRITE_LIMIT;
  if (!limiter || !(await limiter.limit({ key })).success) throw new Problem(429, 'rateLimited');
  if (pathname === '/api/config' && method === 'GET') {
    const mode = configuration(env, url);
    return json({ currencies, local: mode.local, siteKey: mode.siteKey,
      operatorName: env.OPERATOR_NAME ?? '', operatorContact: env.OPERATOR_CONTACT ?? '' });
  }
  if (pathname === '/api/events' && method === 'POST') return create(request, env);
  const [, , root, id, action, member, extra, ...rest] = pathname.split('/');
  if (root !== 'events' || !ID.test(id ?? '') || rest.length || (member && !ID.test(member))) throw new Problem(404, 'missingEvent');
  const auth = await authenticate(env.DB, request, id);
  const db = env.DB;
  if (!action && method === 'GET') return view(db, request, auth);
  if (!action && method === 'PATCH') return editEvent(db, request, auth);
  if (!action && method === 'DELETE') {
    requireRole(auth, 'organizer');
    await db.prepare('DELETE FROM events WHERE id = ? AND organizer_hash = ?').bind(id, auth.digest).run();
    return json({ ok: true });
  }
  if (!member && action === 'join' && method === 'POST') return join(db, env, request, auth);
  if (!member && action === 'slip' && method === 'PATCH') return editSlip(db, request, auth);
  if (!member && action === 'redraw' && method === 'POST') {
    requireRole(auth, 'organizer');
    const input = await readBody(request);
    if (auth.event.status !== 'drawn' || input.revision !== auth.event.revision) throw conflict('redrawUnavailable');
    await draw(db, auth.event, auth.digest);
    return json({ ok: true });
  }
  if (!member && action === 'reveal' && method === 'POST') return disclose(db, auth, auth.member?.id ?? '', 'participant');
  if (action === 'members' && member && method === 'POST') {
    if (extra === 'reveal') return disclose(db, auth, member, 'organizer');
    if (extra === 'replace' || extra === 'remove') return manageMember(db, auth, member, extra);
  }
  throw new Problem(404, 'missingEvent');
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== '/api' && !path.startsWith('/api/')) return env.ASSETS.fetch(request);
    try { return await api(request, env); }
    catch (error) {
      if (error instanceof Problem) return json({ error: error.code }, error.status);
      // Avoid recording request contents, credentials, or SQL parameters.
      console.error('ChristmasDraw API operation failed');
      return json({ error: 'unavailable' }, 503);
    }
  },
  async scheduled(controller, env) { await scheduled(env.DB, controller.cron); }
} satisfies ExportedHandler<Env>;
