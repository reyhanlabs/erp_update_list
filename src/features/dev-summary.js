/**
 * Developer Summary (v5.11.0)
 * One row per developer: how many issues they hold in each status, and how
 * long their issues took from In Progress to Ready for Testing (average and
 * median, in days). Durations come from the Redmine journals, read in small
 * batches through /api/redmine?resource=status_history and remembered in the
 * browser, so only issues that changed since the last visit are read again.
 */
import { $, escapeHtml } from '../core/helpers.js';
import { RedmineState } from '../core/state.js';
import { fetchRedmine } from '../redmine/client.js';
import { loadRedmineProjects } from '../redmine/projects.js';
import { switchView } from '../ui/navigation.js';
import { fetchRedmineAllIssues, formatAssignee, genericLoadingSkeleton } from './tester/queue.js';
import { resolveNewIssueProjectIds } from './new-issues.js';

const BUCKETS = [
  { key: 'new',      label: 'New',         re: /^new$/i },
  { key: 'progress', label: 'In Progress', re: /^(in\s*progress|on\s*progress|progress)$/i },
  { key: 'deploy',   label: 'On Deploy',   re: /deploy/i },
  { key: 'rework',   label: 'Rework',      re: /rework/i },
  { key: 'feedback', label: 'Feedback',    re: /feedback/i },
  { key: 'rft',      label: 'RFT',         re: /ready.*test/i },
  { key: 'resolved', label: 'Resolved',    re: /resolved/i },
  { key: 'closed',   label: 'Closed',      re: /^(closed|rejected|cancel)/i }
];

const CACHE_KEY = 'erpDevHistory.v1';
const CACHE_MAX = 4000;
const BATCH = 30;
const DAY = 86400000;

const S = window.__devSum = window.__devSum || {
  issues: [], hist: {}, people: {}, at: 0, running: false, runId: 0, missing: 0, open: '', loadedDays: 0, error: null
};

function bucketOf(name){
  const n = String(name || '').trim();
  const b = BUCKETS.find(x => x.re.test(n));
  return b ? b.key : 'other';
}

/* ---- remembered history (per issue, valid while its updated_on is unchanged) ---- */
function readCache(){
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {}; } catch(_){ return {}; }
}
function writeCache(c){
  try {
    const ids = Object.keys(c);
    if(ids.length > CACHE_MAX){
      ids.sort((a, b) => String(c[a].u || '').localeCompare(String(c[b].u || '')));
      ids.slice(0, ids.length - CACHE_MAX).forEach(id => delete c[id]);
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(c));
  } catch(_){ /* storage full or blocked: just recompute next time */ }
}

function sinceDate(days){
  const d = new Date(Date.now() - days * DAY);
  return d.toISOString().slice(0, 10);
}

function personName(id){
  const n = S.people[String(id)];
  return n ? formatAssignee({ name: n }) : `User #${id}`;
}

function fmtDays(d){
  if(d == null || !isFinite(d)) return '—';
  return (Math.round(d * 10) / 10).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
}
function fmtDay(iso){
  const t = Date.parse(iso || '');
  if(!t) return '—';
  return new Date(t).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
}
function median(arr){
  if(!arr.length) return null;
  const a = arr.slice().sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/* ---- load ---- */
async function loadDevSummary(force){
  const days = parseInt($('devSumPeriod')?.value || '90', 10) || 90;
  const el = $('devSumBody');
  const have = S.issues.length && S.loadedDays === days;
  if(!force && have && Date.now() - S.at < 8 * 60 * 1000){
    renderDevSummary();
    return;
  }
  const runId = ++S.runId;
  S.running = true; S.error = null; S.missing = 0;
  const btn = $('btnRefreshDevSum');
  if(btn) btn.disabled = true;
  if(el && !have) el.innerHTML = genericLoadingSkeleton('Loading developers…');
  setNote('Loading issues from Redmine…');

  try {
    if(!RedmineState.loaded) await loadRedmineProjects();
    const targets = resolveNewIssueProjectIds().filter(t => t.projectId);
    const byId = new Map();
    const since = sinceDate(days);
    await Promise.all(targets.flatMap(t => ([
      // everything still open, whatever its age (who holds what right now)
      { status_id: 'open' },
      // everything touched in the period, including Resolved / Closed
      { status_id: '*', updated_on: '>=' + since }
    ]).map(async extra => {
      const params = new URLSearchParams({ project_id: String(t.projectId), sort: 'updated_on:desc', ...extra });
      const r = await fetchRedmineAllIssues(params, { force: !!force, pageSize: 100, maxPages: 15 });
      (r.issues || []).forEach(i => { if(i && i.id != null && !byId.has(i.id)) byId.set(i.id, { ...i, _projectKey: t.key, _projectLabel: t.projectName || t.label }); });
    })));
    if(runId !== S.runId) return;
    S.issues = [...byId.values()];
    S.loadedDays = days;
    S.at = Date.now();
    S.people = S.people || {};
    S.issues.forEach(i => { if(i.assigned_to && i.assigned_to.id != null && i.assigned_to.name) S.people[i.assigned_to.id] = i.assigned_to.name; });
    S.hist = readCache();
    renderDevSummary();
    await loadHistory(runId);
  } catch(err){
    if(runId !== S.runId) return;
    console.error('Developer summary', err);
    S.error = (err.friendly && err.friendly.message) || err.message || 'Failed to load';
    renderDevSummary();
  } finally {
    if(runId === S.runId){
      S.running = false;
      if(btn) btn.disabled = false;
      renderDevSummary();
    }
  }
}

/* read the journals of issues whose remembered history is missing or out of date */
async function loadHistory(runId){
  const need = S.issues.filter(i => bucketOf(i.status?.name) !== 'new'
    && !(S.hist[i.id] && S.hist[i.id].u === (i.updated_on || '')));
  if(!need.length){ setNote(''); return; }
  let done = 0;
  const cache = readCache();
  for(let i = 0; i < need.length; i += BATCH){
    if(runId !== S.runId) return;
    const part = need.slice(i, i + BATCH);
    setNote(`Reading issue history… ${done}/${need.length}`);
    try {
      const { data } = await fetchRedmine(`/api/redmine?resource=status_history&ids=${part.map(x => x.id).join(',')}`, { force: true });
      Object.assign(S.people, data.people || {});
      part.forEach(is => {
        const h = data.history && data.history[is.id];
        if(!h || h.error) return;
        const rec = { u: is.updated_on || '', ip: h.ip || null, rft: h.rft || null, by: h.by || null };
        S.hist[is.id] = rec; cache[is.id] = rec;
      });
    } catch(err){
      console.warn('status_history batch', err);
    }
    done += part.length;
    writeCache(cache);
    if(runId === S.runId) renderDevSummary();
  }
  S.missing = need.filter(i => !(S.hist[i.id] && S.hist[i.id].u === (i.updated_on || ''))).length;
  setNote('');
}

function setNote(text){
  S.progress = text || '';
  const n = $('devSumProgress');
  if(n) n.textContent = S.progress;
}

/* ---- numbers ---- */
function projectFilter(){ return $('devSumProject')?.value || 'all'; }

function compute(){
  const days = S.loadedDays || 90;
  const since = Date.now() - days * DAY;
  const proj = projectFilter();
  const rows = new Map();
  const row = (name) => {
    if(!rows.has(name)) rows.set(name, { name, total: 0, by: {}, done: [], doing: [] });
    return rows.get(name);
  };
  const byId = new Map();
  S.issues.forEach(i => {
    if(proj !== 'all' && i._projectKey !== proj) return;
    byId.set(i.id, i);
    const r = row(formatAssignee(i.assigned_to));
    const b = bucketOf(i.status?.name);
    r.total++; r.by[b] = (r.by[b] || 0) + 1;
  });
  // durations: attributed to whoever held the issue when it moved to RFT
  byId.forEach(i => {
    const h = S.hist[i.id];
    if(!h || !h.ip) return;
    const who = h.by ? personName(h.by) : formatAssignee(i.assigned_to);
    if(h.rft){
      const t = Date.parse(h.rft);
      if(t < since) return;
      const d = Math.max(0, (t - Date.parse(h.ip)) / DAY);
      row(who).done.push({ issue: i, days: d, ip: h.ip, rft: h.rft });
    } else if(bucketOf(i.status?.name) === 'progress'){
      row(formatAssignee(i.assigned_to)).doing.push({ issue: i, days: (Date.now() - Date.parse(h.ip)) / DAY, ip: h.ip });
    }
  });
  const list = [...rows.values()].map(r => {
    const ds = r.done.map(x => x.days);
    return { ...r, n: ds.length, avg: ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : null, med: median(ds), max: ds.length ? Math.max(...ds) : null };
  });
  const allDays = list.flatMap(r => r.done.map(x => x.days));
  const team = { n: allDays.length, avg: allDays.length ? allDays.reduce((a, b) => a + b, 0) / allDays.length : null, med: median(allDays) };
  list.sort((a, b) => (a.name === 'Unassigned') - (b.name === 'Unassigned') || b.total - a.total || b.n - a.n || a.name.localeCompare(b.name));
  return { list, team, byId };
}

/* ---- view ---- */
function renderDevSummary(){
  const el = $('devSumBody');
  if(!el) return;
  const badge = $('devSumTotalBadge');
  const prog = $('devSumProgress'); if(prog) prog.textContent = S.progress || '';
  if(S.error && !S.issues.length){
    el.innerHTML = `<div class="empty" style="padding:20px"><p style="margin:0;color:#ef4444;font-size:13px">${escapeHtml(S.error)}</p>
      <button type="button" class="btn btn-primary btn-sm" style="margin-top:10px" onclick="loadDevSummary(true)">Try again</button></div>`;
    return;
  }
  if(!S.issues.length){
    if(!S.running) el.innerHTML = `<div class="empty" style="padding:20px"><p style="margin:0;color:var(--text-tertiary);font-size:13px">No issues found for this period.</p></div>`;
    return;
  }
  const all = compute();
  fillDevFilter(all.list);
  const pick = $('devSumDev')?.value || 'all';
  const list = pick === 'all' ? all.list : all.list.filter(r => r.name === pick);
  const team = pick === 'all' ? all.team : (() => {
    const ds = list.flatMap(r => r.done.map(x => x.days));
    return { n: ds.length, avg: ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : null, med: median(ds) };
  })();
  const maxAvg = Math.max(1, ...list.map(r => r.avg || 0));
  const used = BUCKETS.filter(b => list.some(r => r.by[b.key]));
  const hasOther = list.some(r => r.by.other);
  const cols = [...used, ...(hasOther ? [{ key: 'other', label: 'Other' }] : [])];
  if(badge) badge.textContent = `${list.filter(r => r.name !== 'Unassigned').length} dev`;

  const head = `<tr>
    <th class="ds-name">Developer</th>
    <th class="ds-num">Total</th>
    ${cols.map(c => `<th class="ds-num ds-st ds-${c.key}">${escapeHtml(c.label)}</th>`).join('')}
    <th class="ds-num ds-avg-h" title="Average days from In Progress to Ready for Testing">Avg days<br><small>In Progress → RFT</small></th>
    <th class="ds-num" title="Median days (less affected by one very slow issue)">Median</th>
    <th class="ds-num" title="Issues that reached Ready for Testing in this period">Reached RFT</th>
  </tr>`;
  const body = list.map((r, idx) => `
    <tr class="ds-row" data-name="${escapeHtml(r.name)}" onclick="toggleDevSummaryRow(${idx})" title="Click to see the issues">
      <td class="ds-name"><span class="ds-caret">▸</span>${escapeHtml(r.name)}</td>
      <td class="ds-num"><b>${r.total}</b></td>
      ${cols.map(c => `<td class="ds-num ds-st ds-${c.key}">${r.by[c.key] ? `<span class="ds-pill">${r.by[c.key]}</span>` : '<span class="ds-zero">·</span>'}</td>`).join('')}
      <td class="ds-num ds-avg">${r.avg == null ? '<span class="ds-zero">—</span>' : `<span class="ds-bar" style="width:${Math.max(6, Math.round(r.avg / maxAvg * 100))}%"></span><b>${fmtDays(r.avg)}</b>`}</td>
      <td class="ds-num">${fmtDays(r.med)}</td>
      <td class="ds-num">${r.n || '<span class="ds-zero">·</span>'}</td>
    </tr>
    <tr class="ds-detail" id="dsDetail${idx}" hidden><td colspan="${cols.length + 5}">${detailHtml(r)}</td></tr>`).join('');
  const foot = `<tr class="ds-team">
    <td class="ds-name">${pick === 'all' ? 'All developers' : 'Total'}</td>
    <td class="ds-num"><b>${list.reduce((n, r) => n + r.total, 0)}</b></td>
    ${cols.map(c => `<td class="ds-num ds-st ds-${c.key}">${list.reduce((n, r) => n + (r.by[c.key] || 0), 0) || '<span class="ds-zero">·</span>'}</td>`).join('')}
    <td class="ds-num ds-avg"><b>${fmtDays(team.avg)}</b></td>
    <td class="ds-num">${fmtDays(team.med)}</td>
    <td class="ds-num">${team.n || '<span class="ds-zero">·</span>'}</td>
  </tr>`;

  el.innerHTML = `
    <div class="tester-table-wrap"><table class="ds-table">
      <thead>${head}</thead><tbody>${body}</tbody><tfoot>${foot}</tfoot>
    </table></div>
    <p class="ds-foot">Status counts: every open issue, plus Resolved/Closed ones updated in the last ${S.loadedDays} days, by current assignee.
    Days: from the first time the issue went to <b>In Progress</b> to the first time it reached <b>Ready for Testing</b>, counted for the person who held it at that moment
    (calendar days, only issues that reached RFT in the last ${S.loadedDays} days).${S.missing ? ` <span class="ds-warn">${S.missing} issue${S.missing === 1 ? '' : 's'} could not be read yet — press Refresh.</span>` : ''}</p>`;
  if(pick !== 'all' && list.length === 1) S.open = list[0].name;
  if(S.open){
    const hit = [...el.querySelectorAll('.ds-row')].find(x => x.dataset.name === S.open);
    if(hit){ hit.classList.add('is-open'); hit.nextElementSibling.hidden = false; }
  }
}

/* keep the Developer dropdown in step with the names found (and keep the current pick) */
function fillDevFilter(list){
  const sel = $('devSumDev');
  if(!sel) return;
  const names = list.map(r => r.name);
  const cur = sel.value || 'all';
  const sig = names.join('|');
  if(sel.dataset.sig !== sig){
    sel.innerHTML = '<option value="all">Developer: All</option>' +
      list.map(r => `<option value="${escapeHtml(r.name)}">${escapeHtml(r.name)} (${r.total})</option>`).join('');
    sel.dataset.sig = sig;
  }
  sel.value = (cur === 'all' || names.includes(cur)) ? cur : 'all';
}

function detailHtml(r){
  const done = r.done.slice().sort((a, b) => b.days - a.days);
  const doing = r.doing.slice().sort((a, b) => b.days - a.days);
  if(!done.length && !doing.length) return `<p class="ds-empty">No In Progress → RFT history in this period.</p>`;
  const link = (i) => `<a href="https://pjm.zahironline.com/issues/${i.id}" target="_blank" rel="noopener" onclick="event.stopPropagation()">#${i.id}</a>`;
  const line = (i, text, days, cls = '') => `<li><span class="ds-d ${cls}">${fmtDays(days)}d</span>${link(i)} <span class="ds-sub">${escapeHtml(i.subject || '')}</span><span class="ds-when">${text}</span></li>`;
  return `${done.length ? `<h4>Reached Ready for Testing (${done.length})</h4><ul class="ds-list">${done.map(x => line(x.issue, `${fmtDay(x.ip)} → ${fmtDay(x.rft)}`, x.days)).join('')}</ul>` : ''}
    ${doing.length ? `<h4>Still In Progress (${doing.length})</h4><ul class="ds-list">${doing.map(x => line(x.issue, `since ${fmtDay(x.ip)}`, x.days, 'is-live')).join('')}</ul>` : ''}`;
}

function toggleDevSummaryRow(idx){
  const tr = $('dsDetail' + idx);
  if(!tr) return;
  const show = tr.hidden;
  document.querySelectorAll('#devSumBody .ds-detail').forEach(x => { x.hidden = true; x.previousElementSibling?.classList.remove('is-open'); });
  tr.hidden = !show;
  tr.previousElementSibling?.classList.toggle('is-open', show);
  S.open = show ? (tr.previousElementSibling?.dataset.name || '') : '';
}

function openDevSummaryView(){
  switchView('devsummary');
  loadDevSummary(false);
}

export { loadDevSummary, openDevSummaryView, renderDevSummary, toggleDevSummaryRow };
