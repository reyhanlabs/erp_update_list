/**
 * Shared "already sent to Telegram" list for Ready for Testing alerts (v5.11.2).
 *
 * Before this, every open browser kept its own list in localStorage and the
 * daily cron kept another one, so the same issue could be announced by each of
 * them. Now they all claim ids here first; whoever claims an id sends it, the
 * others skip it. The list only grows (last 2000 ids): an issue that leaves
 * Ready for Testing and comes back is not announced a second time.
 *
 * Stored in Firestore doc system/rftTelegramState (same document the cron
 * already used): { notifiedIds: '<json array>', seeded: bool, updatedAt }
 */
import { adminDb } from './firebase-admin.js';

export const STATE_DOC = 'system/rftTelegramState';
const KEEP = 2000;

function parse(snap) {
  if (!snap || !snap.exists) return { ids: [], seeded: false };
  const d = snap.data() || {};
  let ids = [];
  try { ids = Array.isArray(d.notifiedIds) ? d.notifiedIds : JSON.parse(d.notifiedIds || '[]'); } catch (_) { ids = []; }
  if (!Array.isArray(ids)) ids = [];
  return { ids: ids.map(String), seeded: d.seeded === true };
}

function write(tx, ref, ids, seeded) {
  tx.set(ref, {
    notifiedIds: JSON.stringify(ids.slice(-KEEP)),
    seeded: !!seeded,
    updatedAt: new Date().toISOString()
  });
}

/**
 * Claim ids for sending. Returns { fresh, seeded }:
 *   fresh  — ids nobody has announced yet (the caller sends these)
 *   seeded — true when this call only stored a baseline (first run, `seed: true`):
 *            nothing is fresh then, so the whole queue is not announced at once.
 * Throws when the state cannot be read or written; callers decide what to do.
 */
export async function claimRft(ids, { seed = false } = {}) {
  const want = [...new Set((ids || []).map(String))];
  const db = adminDb();
  const ref = db.doc(STATE_DOC);
  return db.runTransaction(async (tx) => {
    const { ids: have, seeded } = parse(await tx.get(ref));
    if (seed && (!seeded || !have.length)) {
      write(tx, ref, [...new Set([...have, ...want])], true);
      return { fresh: [], seeded: true };
    }
    const known = new Set(have);
    const fresh = want.filter((id) => !known.has(id));
    if (fresh.length) write(tx, ref, [...have, ...fresh], seeded);
    return { fresh, seeded: false };
  });
}

/** Give ids back (the Telegram send failed), so the next check tries again. */
export async function releaseRft(ids) {
  const drop = new Set((ids || []).map(String));
  if (!drop.size) return;
  const db = adminDb();
  const ref = db.doc(STATE_DOC);
  await db.runTransaction(async (tx) => {
    const { ids: have, seeded } = parse(await tx.get(ref));
    write(tx, ref, have.filter((id) => !drop.has(id)), seeded);
  });
}

/** One message for a list of issues: { id, priority, category, project, subject } */
export function rftMessage(items) {
  let text = `🆕 Ready for Testing — ${items.length} new\n\n`;
  items.slice(0, 15).forEach((i) => {
    text += `#${i.id}`;
    if (i.priority) text += ` [${i.priority}]`;
    if (i.category) text += ` · ${i.category}`;
    if (i.project) text += ` · ${i.project}`;
    text += `\n${String(i.subject || '').slice(0, 120)}\nhttps://pjm.zahironline.com/issues/${i.id}\n\n`;
  });
  if (items.length > 15) text += `…and ${items.length - 15} more\n`;
  return text.trim();
}
