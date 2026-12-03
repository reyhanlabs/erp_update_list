/* Telegram send helper — Vercel serverless
 * Auth: Google sign-in (see api/_lib/auth.js)
 * Env:
 *   TELEGRAM_BOT_TOKEN          — required
 *   TELEGRAM_CHAT_ID            — default chat (used when body.chatId is empty)
 *   TELEGRAM_ALLOWED_CHAT_IDS   — optional comma list of extra allowed chats
 * Body: { chatId?, text }  or  { chatId?, rft: [{ id, priority, category, project, subject }] }
 * With `rft` the server builds the text and sends only the issues nobody announced yet
 * (list shared with the daily cron), so several browsers do not repeat each other.
 * The bot can only post to chats on the server-side allowlist.
 */
import { requireUser } from './_lib/auth.js';
import { claimRft, releaseRft, rftMessage } from './_lib/rft-state.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const user = await requireUser(req, res);
  if (!user) return;

  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return res.status(500).json({
      error: 'TELEGRAM_BOT_TOKEN not configured',
      hint: 'Vercel → Settings → Environment Variables → add TELEGRAM_BOT_TOKEN → Redeploy'
    });
  }

  let claimed = [];   // rft ids this call claimed; given back if the send fails
  try {
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (_) { body = {}; }
    }
    const defaultChat = String(process.env.TELEGRAM_CHAT_ID || '').trim();
    const allowedChats = new Set(
      [defaultChat, ...String(process.env.TELEGRAM_ALLOWED_CHAT_IDS || '').split(',')]
        .map((s) => s.trim())
        .filter(Boolean)
    );
    if (!allowedChats.size) {
      return res.status(500).json({
        error: 'TELEGRAM_CHAT_ID not configured',
        hint: 'Add TELEGRAM_CHAT_ID (and optionally TELEGRAM_ALLOWED_CHAT_IDS) in Vercel → Environment Variables → Redeploy'
      });
    }

    const chatId = String(body?.chatId || '').trim() || defaultChat;
    let text = body?.text;
    const rft = Array.isArray(body?.rft) ? body.rft.filter(i => i && /^\d{1,9}$/.test(String(i.id))).slice(0, 100) : null;
    if (rft) {
      if (!rft.length) return res.status(400).json({ error: 'rft list is empty' });
      let items = rft;
      try {
        const { fresh } = await claimRft(rft.map(i => i.id));
        const ok = new Set(fresh);
        items = rft.filter(i => ok.has(String(i.id)));
        claimed = items.map(i => i.id);
      } catch (err) {
        // shared list unavailable: send as before rather than lose the alert
        console.warn('rft claim failed', err.message);
      }
      if (!items.length) return res.status(200).json({ ok: true, skipped: rft.length, sent: 0 });
      text = rftMessage(items.map(i => ({
        id: i.id, priority: String(i.priority || ''), category: String(i.category || ''),
        project: String(i.project || ''), subject: String(i.subject || '')
      })));
    }
    if (!text) {
      return res.status(400).json({ error: 'text required' });
    }
    if (!allowedChats.has(chatId)) {
      return res.status(403).json({
        error: 'Chat ID not allowed',
        code: 'TELEGRAM_CHAT_FORBIDDEN',
        hint: `Chat ${chatId} is not in TELEGRAM_CHAT_ID / TELEGRAM_ALLOWED_CHAT_IDS on the server.`
      });
    }

    const msg = String(text).slice(0, 4000);
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: msg,
        disable_web_page_preview: true
      })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.ok) {
      if (claimed.length) await releaseRft(claimed).catch(() => {});
      const desc = data.description || 'Telegram API error';
      let hint = desc;
      if (/unauthorized/i.test(desc)) hint = 'Bot token invalid — check TELEGRAM_BOT_TOKEN';
      if (/chat not found/i.test(desc)) hint = 'Chat ID wrong, or bot not added to the group / not started with /start';
      if (/blocked/i.test(desc)) hint = 'Bot was blocked by the user';
      if (/parse/i.test(desc)) hint = 'Message format error';
      return res.status(502).json({ error: desc, hint });
    }
    return res.status(200).json({ ok: true, sent: rft ? (claimed.length || rft.length) : undefined });
  } catch (err) {
    if (claimed.length) await releaseRft(claimed).catch(() => {});
    return res.status(500).json({ error: err.message || 'Send failed' });
  }
}
