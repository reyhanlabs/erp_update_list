/**
 * Cron: poll Redmine RFT → Telegram (no browser tab needed)
 *
 * Auth: Authorization: Bearer <CRON_SECRET>  OR  ?secret=<CRON_SECRET>
 * Env:
 *   CRON_SECRET          — required
 *   TELEGRAM_BOT_TOKEN   — required
 *   TELEGRAM_CHAT_ID     — required (group/user chat id)
 *   REDMINE_API_KEY      — required
 *   FIREBASE_SERVICE_ACCOUNT — required (service-account JSON; state is written
 *                              with firebase-admin, so Firestore rules can keep
 *                              /system locked to clients)
 *
 * Prefer the Authorization header — query-string secrets end up in access logs.
 *
 * Vercel → Settings → Cron Jobs, or vercel.json "crons"
 * Hobby plan may limit frequency; external cron (cron-job.org) also works.
 */

import { safeEqual } from './_lib/auth.js';
import { claimRft, releaseRft, rftMessage } from './_lib/rft-state.js';

const REDMINE_BASE = 'https://pjm.zahironline.com';

const RFT_PROJECTS = [
  { id: 75, label: 'Zahir ERP' },
  { id: 119, label: 'Zahir ERP One' },
  { id: 113, label: 'Zahir ERP Manufacturing' }
];

function unauthorized(res) {
  return res.status(401).json({ error: 'Unauthorized', hint: 'Pass CRON_SECRET via Bearer token or ?secret=' });
}

function getSecret(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  if (req.query && req.query.secret) return String(req.query.secret);
  return '';
}

async function resolveRftStatusId(apiKey) {
  const r = await fetch(`${REDMINE_BASE}/issue_statuses.json`, {
    headers: { 'X-Redmine-API-Key': apiKey, Accept: 'application/json' }
  });
  if (!r.ok) throw new Error(`statuses ${r.status}`);
  const data = await r.json();
  const list = data.issue_statuses || [];
  const found =
    list.find((s) => (s.name || '').toLowerCase() === 'ready for testing') ||
    list.find((s) => /ready\s*for\s*testing/i.test(s.name || ''));
  if (!found) throw new Error('RFT status not found in Redmine');
  return found.id;
}

async function fetchRftForProject(apiKey, statusId, projectId) {
  const all = [];
  let offset = 0;
  const limit = 100;
  for (let page = 0; page < 5; page++) {
    const url = new URL(`${REDMINE_BASE}/issues.json`);
    url.searchParams.set('status_id', String(statusId));
    url.searchParams.set('project_id', String(projectId));
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('sort', 'updated_on:desc');
    const r = await fetch(url.toString(), {
      headers: { 'X-Redmine-API-Key': apiKey, Accept: 'application/json' }
    });
    if (!r.ok) throw new Error(`issues project ${projectId}: ${r.status}`);
    const data = await r.json();
    const batch = data.issues || [];
    all.push(...batch);
    const total = data.total_count;
    if (batch.length < limit) break;
    if (typeof total === 'number' && all.length >= total) break;
    offset += limit;
  }
  return all;
}

async function sendTelegram(token, chatId, text) {
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: String(text).slice(0, 4000),
      disable_web_page_preview: true
    })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.ok) {
    throw new Error(data.description || `Telegram ${r.status}`);
  }
  return data;
}

export default async function handler(req, res) {
  // Vercel Cron sends GET; allow GET + POST
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'GET or POST only' });
  }

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return res.status(500).json({
      error: 'CRON_SECRET not configured',
      hint: 'Vercel → Env → add CRON_SECRET (random string) → Redeploy'
    });
  }
  if (!safeEqual(getSecret(req), cronSecret)) return unauthorized(res);

  const redmineKey = process.env.REDMINE_API_KEY;
  const tgToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!redmineKey) return res.status(500).json({ error: 'REDMINE_API_KEY missing' });
  if (!tgToken) return res.status(500).json({ error: 'TELEGRAM_BOT_TOKEN missing' });
  if (!chatId) {
    return res.status(500).json({
      error: 'TELEGRAM_CHAT_ID missing',
      hint: 'Add TELEGRAM_CHAT_ID (same chat id as in app Settings) for server-side alerts'
    });
  }

  try {
    const statusId = await resolveRftStatusId(redmineKey);
    const merged = [];
    let failed = 0;
    for (const p of RFT_PROJECTS) {
      try {
        const issues = await fetchRftForProject(redmineKey, statusId, p.id);
        issues.forEach((iss) => {
          merged.push({
            id: iss.id,
            subject: iss.subject || '',
            priority: iss.priority?.name || '',
            category: iss.category?.name || '',
            project: p.label
          });
        });
      } catch (err) {
        failed++;
        console.warn('project fetch', p.id, err.message);
      }
    }
    if (failed === RFT_PROJECTS.length) {
      return res.status(502).json({ error: 'Could not read any project from Redmine', hint: 'Redmine may be down; the next run will try again.' });
    }

    // Deduplicate
    const byId = new Map();
    merged.forEach((i) => { if (!byId.has(i.id)) byId.set(i.id, i); });
    const issues = Array.from(byId.values());

    // Claim the ids in the shared list (browsers use the same one), so an issue
    // that a browser tab already announced is not announced again here.
    let claim;
    try {
      claim = await claimRft(issues.map((i) => i.id), { seed: true });
    } catch (err) {
      return res.status(500).json({
        error: 'Could not read cron state from Firestore',
        detail: err.message,
        hint: 'Check FIREBASE_SERVICE_ACCOUNT in Vercel → Environment Variables.'
      });
    }

    // First successful run: seed only (no spam of entire queue)
    if (claim.seeded) {
      return res.status(200).json({
        ok: true,
        action: 'seeded',
        count: issues.length,
        stateSaved: true,
        hint: 'Baseline saved. Next new RFT will notify Telegram.'
      });
    }

    const freshIds = new Set(claim.fresh);
    const fresh = issues.filter((i) => freshIds.has(String(i.id)));
    if (!fresh.length) {
      return res.status(200).json({ ok: true, action: 'none', rftTotal: issues.length, newCount: 0, partial: failed > 0 });
    }

    try {
      await sendTelegram(tgToken, chatId, rftMessage(fresh));
    } catch (err) {
      // not sent: give the ids back so the next run tries again
      await releaseRft(fresh.map((i) => i.id)).catch((e) => console.warn('release', e.message));
      throw err;
    }

    return res.status(200).json({
      ok: true,
      action: 'notified',
      newCount: fresh.length,
      ids: fresh.map((i) => i.id),
      stateSaved: true,
      partial: failed > 0
    });
  } catch (err) {
    console.error('cron-rft-telegram', err);
    return res.status(500).json({ error: err.message || 'Cron failed' });
  }
}
