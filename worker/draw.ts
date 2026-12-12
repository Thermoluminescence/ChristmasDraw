import { derangement } from './random';
import { DAY, NOW, Problem } from './validation';

export interface EventRow {
  id: string;
  title: string;
  budget: number;
  currency: string;
  zone: string;
  draw_at: number;
  status: 'open' | 'blocked' | 'drawn';
  expires_at: number;
  original_draw_at: number | null;
  revision: number;
}

export async function draw(db: D1Database, event: EventRow, organizerHash?: string) {
  const { id, revision } = event;
  const redraw = organizerHash !== undefined;
  const { results } = await db.prepare(
    'SELECT id FROM participants WHERE event_id = ? ORDER BY id LIMIT 51'
  ).bind(id).all<{ id: string }>();
  const members = results.map(row => row.id);
  if (members.length > 50 || (redraw && members.length < 2)) throw new Problem(503, 'unavailable');
  const due = `status = 'open' AND draw_at <= ${NOW}`;
  if (members.length < 2) {
    await db.prepare(`UPDATE events SET status = 'blocked', revision = revision + 1
      WHERE id = ? AND revision = ? AND expires_at > ${NOW} AND ${due}`).bind(id, revision).run();
    return;
  }
  const drawId = crypto.randomUUID();
  const recipients = derangement(members);
  const pairs = JSON.stringify(members.map((giver, i) => [giver, recipients[i]]));
  const guard = redraw ? `status = 'drawn' AND organizer_hash = ?
    AND NOT EXISTS (SELECT 1 FROM assignments WHERE event_id = events.id AND first_reveal_at IS NOT NULL)` : due;
  const update = db.prepare(`UPDATE events SET status = 'drawn', draw_id = ?, revision = revision + 1,
    original_draw_at = COALESCE(original_draw_at, ${NOW}),
    expires_at = MIN(expires_at, COALESCE(original_draw_at, ${NOW}) + ?)
    WHERE id = ? AND revision = ? AND expires_at > ${NOW} AND ${guard}`)
    .bind(drawId, 60 * DAY, id, revision, ...(redraw ? [organizerHash] : []));
  // A fresh draw ID ties both statements to this invocation's successful transition.
  const statements = [update];
  if (redraw) {
    statements.push(db.prepare(`DELETE FROM assignments WHERE event_id =
      (SELECT id FROM events WHERE id = ? AND draw_id = ?)`).bind(id, drawId));
  }
  statements.push(db.prepare(`INSERT INTO assignments (event_id, giver_id, recipient_id, draw_id)
    SELECT e.id, json_extract(pair.value, '$[0]'), json_extract(pair.value, '$[1]'), e.draw_id
    FROM events e CROSS JOIN json_each(?) pair WHERE e.id = ? AND e.draw_id = ?`).bind(pairs, id, drawId));
  const [result] = await db.batch(statements);
  if (redraw && !result.meta.changes) throw new Problem(409, 'redrawUnavailable');
}

export async function scheduled(db: D1Database, cron: string) {
  if (cron === '*/5 * * * *') {
    await db.prepare(`DELETE FROM events WHERE id IN
      (SELECT id FROM events WHERE expires_at <= ${NOW} ORDER BY expires_at, id LIMIT 20)`).run();
    return;
  }
  const { results } = await db.prepare(`SELECT * FROM events
    WHERE status = 'open' AND draw_at <= ${NOW} AND expires_at > ${NOW}
    ORDER BY draw_at, id LIMIT 12`).all<EventRow>();
  const attempts = await Promise.allSettled(results.map(event => draw(db, event)));
  if (attempts.some(result => result.status === 'rejected')) throw new Error('Scheduled drawing failed');
}
