/**
 * Login + open-data check for Dev / Prod test servers (v4.68.0)
 *
 * Does what the Zahir ERP web app does when someone signs in and opens a data:
 *   1. login      GET  /api/v2/me                        Authorization: Basic email:password, client: <web client>, slug
 *   2. open data  POST /api/v2/migration                 Authorization: Bearer <token>, slug: <company>
 *   3. read data  GET  /api/v2/company_setting?is_skip_pagination=true   (same headers)
 * and reports which step failed, the HTTP status and the server's own message.
 *
 * Accounts live ONLY in the Vercel env var LOGIN_CHECKS (never in Firestore or the
 * browser), bound to a host, so a password is only ever sent to its own server:
 *   LOGIN_CHECKS = [{"host":"erp.zahir.dev","email":"monitor@…","password":"…","slug":"<company slug>"}, …]
 *   ("client" is optional: the header is computed for the current month; a pasted "client" is only a fallback)
 */
const STEP_TIMEOUT = 15000;

/* The `client` header is not a fixed value: the Zahir Online web app builds it at every sign-in as
 *     base64( clientId + ':' + MMYY(UTC) + clientSecret )
 * where MMYY is the current month and year (e.g. 1226 in December 2026). A value copied once from the
 * browser therefore stops working at the next month change. clientId / clientSecret are the web app's
 * own built-in defaults (also overridable per account with client_id / client_secret for on-premise). */
const WEB_CLIENT_ID = 'e56954b4f6347e897f954495eab16a88';
const WEB_CLIENT_SECRET = 'bf74cbe372';
export function webClientHeader(acc = {}, now = new Date()){
  const mmyy = String(now.getUTCMonth() + 1).padStart(2, '0') + String(now.getUTCFullYear()).slice(-2);
  return Buffer.from(`${acc.client_id || WEB_CLIENT_ID}:${mmyy}${acc.client_secret || WEB_CLIENT_SECRET}`).toString('base64');
}
const UA = 'Mozilla/5.0 (compatible; ZahirERPUpdateManager-LoginCheck/1.0)';

/* Each Zahir site ships its own client id / secret in its JavaScript (demo.zahirerp.com differs from erp.zahir.dev),
 * so they are read from the site being checked: login page → main.js → the chunks it loads first → the chunk that
 * holds localStorage 'onpremise-client-id' … || '<default>'. Remembered per site for 6 hours. */
const siteCreds = new Map();
async function textOf(url, ms){
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try { const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': UA } }); return r.ok ? await r.text() : ''; }
  catch(_) { return ''; } finally { clearTimeout(t); }
}
export async function discoverClientCreds(origin, budgetMs = 9000){
  const hit = siteCreds.get(origin);
  if(hit && Date.now() - hit.at < 6 * 3600 * 1000) return hit.v;
  const started = Date.now();
  let v = null;
  try {
    const html = await textOf(`${origin}/auth`, 6000);
    const srcs = [...html.matchAll(/<script[^>]+src=["']([^"']+\.js)["']/gi)].map(m => new URL(m[1], origin + '/').href).filter(u => u.startsWith(origin));
    const rtUrl = srcs.find(u => /\/runtime\./.test(u)), mainUrl = srcs.find(u => /\/main\./.test(u));
    if(rtUrl && mainUrl){
      const [rt, main] = await Promise.all([textOf(rtUrl, 6000), textOf(mainUrl, 6000)]);
      const mp = rt.match(/\(?\{((?:\s*"?[\w$-]+"?\s*:\s*"[0-9a-f]{8,}"\s*,?)+)\}\)?\[\w+\]/);
      const files = {};
      if(mp) for(const m of mp[1].matchAll(/"?([\w$-]+)"?\s*:\s*"([0-9a-f]{8,})"/g)) files[m[1]] = m[2];
      const suffix = (rt.match(/\+"((?:\.chunk)?\.js)"/) || [, '.chunk.js'])[1];
      const dir = rtUrl.slice(0, rtUrl.lastIndexOf('/') + 1);
      const ids = [...new Set([...main.matchAll(/\.e\((\d+)\)/g)].map(m => m[1]))].filter(id => files[id]);
      for(let i = 0; i < ids.length && !v && Date.now() - started < budgetMs; i += 10){
        const texts = await Promise.all(ids.slice(i, i + 10).map(id => textOf(`${dir}${id}.${files[id]}${suffix}`, 6000)));
        for(const t of texts){
          const a = t.match(/onpremise-client-id["']\)\s*\|\|\s*["']([^"']+)["']/), b = t.match(/onpremise-client-secret["']\)\s*\|\|\s*["']([^"']+)["']/);
          if(a && b){ v = { client_id: a[1], client_secret: b[1] }; break; }
        }
      }
    }
  } catch(_) { v = null; }
  siteCreds.set(origin, { at: Date.now(), v });
  return v;
}

/* Reads LOGIN_CHECKS and says what is wrong with it (never the values). */
export function loginConfig(){
  let raw = String(process.env.LOGIN_CHECKS || '').trim();
  if(!raw) return { set: false, accounts: [], problems: ['LOGIN_CHECKS is not set in Vercel (or the app was not redeployed after adding it)'] };
  if(/^'.*'$/s.test(raw) || /^".*"$/s.test(raw) && !/^"\s*[[{]/.test(raw)) raw = raw.slice(1, -1).trim();   // pasted with quotes around it
  let list;
  try { list = JSON.parse(raw); }
  catch(err){ return { set: true, accounts: [], problems: [`LOGIN_CHECKS is not valid JSON (${String(err.message).replace(/ in JSON.*$/, '')}) — check quotes, commas and brackets`] }; }
  if(!Array.isArray(list)) list = [list];
  const problems = [], accounts = [];
  list.forEach((a, n) => {
    const miss = ['host', 'email', 'password'].filter(k => !a || !String(a[k] || '').trim());
    if(miss.length){ problems.push(`entry ${n + 1}${a && a.host ? ` (${a.host})` : ''} is missing: ${miss.join(', ')}`); return; }
    if(!a.slug) problems.push(`entry ${n + 1} (${a.host}) has no slug: only the login is checked, not opening a data`);
    accounts.push({ ...a, host: String(a.host).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') });
  });
  return { set: true, accounts, problems };
}
export function loginAccounts(){ return loginConfig().accounts; }
export function loginHosts(){ return loginAccounts().map(a => a.host); }
const hostOf = (url) => { try { return new URL(url).host.toLowerCase(); } catch(_) { return ''; } };
export function accountFor(url){ const h = hostOf(url); return loginAccounts().find(a => a.host === h) || null; }

/* the server's own words: message / error / errors[…] / detail, or the start of the body */
function serverMessage(text){
  const t = String(text || '').trim();
  if(!t) return '';
  try {
    const d = JSON.parse(t);
    const pick = (o) => o && (o.message || o.error_description || o.error?.message || (typeof o.error === 'string' ? o.error : '') || o.detail || o.title
      || (Array.isArray(o.errors) ? o.errors.map(e => e.message || e.detail || e).join('; ') : (o.errors && typeof o.errors === 'object' ? Object.values(o.errors).flat().join('; ') : '')));
    const m = pick(d) || pick(d.data) || '';
    if(m) return String(m).slice(0, 300);
  } catch(_) { /* not JSON */ }
  if(/^\s*</.test(t)){
    const title = t.match(/<title>([^<]{1,160})<\/title>/i);
    return title ? `HTML page: ${title[1].trim()}` : 'HTML page instead of JSON (proxy / maintenance page?)';
  }
  return t.replace(/\s+/g, ' ').slice(0, 300);
}

function netError(err){
  const code = (err && err.cause && (err.cause.code || err.cause.name)) || (err && (err.code || err.name)) || '';
  const map = {
    AbortError: 'no answer within 15 s', TimeoutError: 'no answer within 15 s',
    ENOTFOUND: 'address not found (DNS)', ECONNREFUSED: 'the server refused the connection',
    ECONNRESET: 'the server cut the connection', ETIMEDOUT: 'no answer in time',
    UND_ERR_CONNECT_TIMEOUT: 'no answer in time', EHOSTUNREACH: 'server unreachable'
  };
  return map[code] ? `${map[code]} [${code}]` : (err && err.message) || String(err);
}

async function call(url, opts){
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), STEP_TIMEOUT);
  const started = Date.now();
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', 'content-language': 'id', ...(opts.headers || {}) } });
    const text = await r.text();
    return { status: r.status, ok: r.ok, text, ms: Date.now() - started };
  } catch(err){
    return { status: 0, ok: false, text: '', error: netError(err), ms: Date.now() - started };
  } finally { clearTimeout(t); }
}

const reasonFor = (step, r) => {
  if(r.error) return r.error;
  const msg = serverMessage(r.text);
  const base = {
    401: step === 'login' ? 'login rejected: wrong e-mail/password, or the account is locked/inactive' : 'session not accepted (token rejected)',
    403: step === 'login' ? 'login forbidden for this account' : 'no access to this data (company) for this account',
    404: step === 'login' ? 'login endpoint not found (wrong address?)' : 'data (company slug) not found',
    419: 'session expired', 422: 'request rejected (validation)', 429: 'too many requests (rate limited)',
    500: 'server error', 502: 'bad gateway (backend down?)', 503: 'service unavailable (maintenance / backend down)', 504: 'gateway timeout (backend too slow)'
  }[r.status] || `HTTP ${r.status}`;
  return msg ? `${base} — ${msg}` : base;
};

/**
 * Runs the 3 steps for the site's address.
 * Returns { ok, step, message, status, ms, steps:[{step,status,ms,ok}], user, company, db } — never throws.
 */
export async function checkLogin(siteUrl, account){
  const acc = account || accountFor(siteUrl);
  if(!acc) return { ok: false, configured: false, step: 'config', message: 'No monitoring account for this server (LOGIN_CHECKS)' };
  let origin;
  try { origin = new URL(siteUrl).origin; } catch(_) { return { ok: false, step: 'config', message: 'Invalid address' }; }
  const steps = [];
  let clientUsed = '';
  const done = (extra) => ({ configured: true, email: acc.email, slug: acc.slug || '', steps, clientUsed, ms: steps.reduce((n, s) => n + s.ms, 0), ...extra });

  // 1) login — header computed for this month first; a configured "client" is tried only if that is refused
  const basic = Buffer.from(`${acc.email}:${acc.password}`).toString('base64');
  // header candidates (at most 2 attempts, so a wrong password cannot lock the account): this site's own id/secret read from its
  // JavaScript (or the built-in defaults if that fails) → the configured "client"
  const own = (acc.client_id && acc.client_secret) ? null : await discoverClientCreds(origin);
  const clients = [];
  const add = (v, how) => { if(v && !clients.some(c => c.v === v)) clients.push({ v, how }); };
  add(webClientHeader(own ? { ...acc, ...own } : acc), own ? 'auto (site)' : 'auto');
  if(!own) add(webClientHeader(acc), 'auto');
  add(acc.client && String(acc.client).trim(), 'configured');
  let r1;
  for(const c of clients){
    // the web app sends the data's slug with the login too
    r1 = await call(`${origin}/api/v2/me`, { method: 'GET', headers: { authorization: `Basic ${basic}`, client: c.v, ...(acc.slug ? { slug: acc.slug } : {}) } });
    clientUsed = c.how;
    if(r1.ok || ![401, 403].includes(r1.status)) break;     // only a refusal is worth a second try
  }
  steps.push({ step: 'login', status: r1.status, ms: r1.ms, ok: r1.ok });
  let me = null;
  try { me = JSON.parse(r1.text); } catch(_) {}
  if(!r1.ok || !me || !me.access_token){
    return done({ ok: false, step: 'login', status: r1.status, message: r1.ok ? `login answered without a token — ${serverMessage(r1.text) || 'unexpected answer'}` : reasonFor('login', r1) });
  }
  const user = [me.first_name, me.last_name].filter(Boolean).join(' ') || me.email || acc.email;
  if(!acc.slug) return done({ ok: true, step: 'login', status: r1.status, message: 'Login OK (no data configured to open)', user });

  // 2) open data (what the app calls when a company is chosen)
  const auth = { authorization: `Bearer ${me.access_token}`, slug: acc.slug };
  const r2 = await call(`${origin}/api/v2/migration`, { method: 'POST', headers: { ...auth, 'content-type': 'application/x-www-form-urlencoded' } });
  steps.push({ step: 'open', status: r2.status, ms: r2.ms, ok: r2.ok });
  if(!r2.ok) return done({ ok: false, step: 'open', status: r2.status, message: `opening the data failed — ${reasonFor('open', r2)}`, user });
  let db = null, company = acc.slug;
  try { const d = JSON.parse(r2.text); db = d.version || null; company = d.company?.slug || company; } catch(_) {}

  // 3) read data: company settings come from the data's own database
  const r3 = await call(`${origin}/api/v2/company_setting?is_skip_pagination=true`, { method: 'GET', headers: auth });
  steps.push({ step: 'read', status: r3.status, ms: r3.ms, ok: r3.ok });
  if(!r3.ok) return done({ ok: false, step: 'read', status: r3.status, message: `data opened but could not be read — ${reasonFor('read', r3)}`, user, company, db });

  const pending = db && db.current != null && db.last != null && Number(db.current) < Number(db.last);
  return done({ ok: true, step: 'read', status: r3.status, user, company, db,
    message: `Login and open data OK${pending ? ` · database migration pending (${db.current} of ${db.last})` : ''}` });
}

/* fields stored on the site (same names in the app and the cron) */
export function loginPatch(site, result, now){
  const patch = { login: { ok: !!result.ok, step: result.step || '', message: String(result.message || '').slice(0, 500), status: result.status || 0,
    ms: result.ms || 0, at: now, email: result.email || '', slug: result.slug || '', db: result.db || null, steps: result.steps || [] } };
  let event = null;
  if(result.ok){
    patch.loginFailCount = 0; patch.loginDownSince = null;
    if(site.loginNotifiedAt){ patch.loginNotifiedAt = null; event = 'up'; }
  } else {
    patch.loginFailCount = (site.loginFailCount || 0) + 1;
    patch.loginDownSince = site.loginDownSince || now;
    if(patch.loginFailCount >= 2 && !site.loginNotifiedAt){ patch.loginNotifiedAt = now; event = 'down'; }
  }
  return { patch, event };
}
