/**
 * Update an issue's status without opening Redmine (v5.9.0)
 *
 * A status button on every issue row opens a popup with the issue's details,
 * the statuses Redmine offers and an optional note. Saved through
 * /api/redmine-issue, which reads the issue again to confirm the change.
 */
import { apiFetch } from '../api.js';
import { escapeHtml, toast } from '../core/helpers.js';
import { RedmineCache } from '../redmine/client.js';

const REDMINE = 'https://pjm.zahironline.com/issues/';
const changed = new Map();   // issue id → { from, to } saved in this session
let box = null, state = null;

/** The button shown on an issue row. */
function statusChipButton(id, name){
  const key = String(id || '');
  if(!/^\d+$/.test(key)) return '';
  // use the saved status only while a list still holds the old one (or has none)
  const c = changed.get(key);
  const label = (c && (!name || name === c.from) ? c.to : name) || 'Status';
  return `<button type="button" class="issue-status-btn" data-perm="edit" data-status-id="${key}" title="Change the status of #${key}" aria-label="Change the status of #${key}"><i aria-hidden="true"></i><span>${escapeHtml(label)}</span><b aria-hidden="true">▾</b></button>`;
}

const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

function close(){
  if(!box || (state && state.saving)) return;
  box.remove(); box = null; state = null;
  document.body.style.overflow = '';
  document.removeEventListener('keydown', onKey, true);
}
function onKey(e){
  if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); close(); }
}

function shell(id){
  box = document.createElement('div');
  box.className = 'modal-overlay show st-overlay';
  box.innerHTML = `<div class="modal st-modal" role="dialog" aria-modal="true" aria-label="Update status of #${id}">
      <div class="modal-head"><h3>Update status · #${id}</h3>
        <div class="st-head-acts">
          <a class="st-link" href="${REDMINE}${id}" target="_blank" rel="noopener">Open in Redmine ↗</a>
          <button type="button" class="btn-icon" data-act="close" aria-label="Close">✕</button>
        </div></div>
      <div class="modal-body" data-part="body"><p class="st-muted">Loading from Redmine…</p></div>
      <div class="modal-foot"><div class="modal-foot-right">
        <button type="button" class="btn btn-secondary btn-sm" data-act="close">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" data-act="save" disabled>Save status</button>
      </div></div></div>`;
  box.addEventListener('click', (e) => {
    e.stopPropagation();
    if(e.target === box) return close();
    const act = e.target.closest('[data-act]')?.dataset.act;
    if(act === 'close') close();
    if(act === 'save') save();
    if(act === 'reload') load(state.id);
  });
  document.body.appendChild(box);
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', onKey, true);
}

const part = (n) => box.querySelector(`[data-part="${n}"]`);
const saveBtn = () => box.querySelector('[data-act="save"]');

function showError(title, lines, reload){
  const el = part('error');
  const html = `<b>${escapeHtml(title)}</b>${lines.filter(Boolean).map(l => `<p>${escapeHtml(l)}</p>`).join('')}${reload ? '<button type="button" class="btn btn-secondary btn-sm" data-act="reload">Reload issue</button>' : ''}`;
  if(el){ el.innerHTML = html; el.hidden = false; el.scrollIntoView({ block: 'nearest' }); }
  else part('body').innerHTML = `<div class="st-error">${html}</div>`;
}

async function load(id){
  const mine = state = { id: String(id), data: null, saving: false };
  part('body').innerHTML = '<p class="st-muted">Loading from Redmine…</p>';
  saveBtn().disabled = true;
  let r, d;
  try { r = await apiFetch(`/api/redmine-issue?issue_id=${mine.id}`, { cache: 'no-store' }); d = await r.json().catch(() => ({})); }
  catch(_){ if(state === mine) showError('Could not reach the server', ['Check your connection and try again.'], true); return; }
  if(state !== mine) return;   // closed, or another issue was opened
  if(!r.ok || !d.issue) return showError(d.error || `HTTP ${r.status}`, [d.hint], true);
  mine.data = d;
  render();
}

function render(){
  const { issue: i, statuses, notes, byWorkflow, canUpdate } = state.data;
  const current = i.status || {};
  const options = statuses.filter(s => s.id !== current.id);
  const meta = [i.project, i.tracker, i.priority, i.assigned_to || 'Unassigned'].filter(Boolean);
  part('body').innerHTML = `
    <div class="st-subject">${escapeHtml(i.subject)}</div>
    <div class="st-meta">${meta.map(m => `<span class="meta-chip">${escapeHtml(m)}</span>`).join('')}</div>
    ${i.description ? `<details class="st-details"><summary>Description</summary><div class="st-text">${escapeHtml(i.description)}</div></details>` : ''}
    ${notes.length ? `<details class="st-details"><summary>Latest notes (${notes.length})</summary>${notes.map(n => `<div class="st-note"><small>${escapeHtml(n.by)} · ${escapeHtml(when(n.at))}</small><div class="st-text">${escapeHtml(n.text)}</div></div>`).join('')}</details>` : ''}
    <div class="st-now">Current status <strong>${escapeHtml(current.name || '—')}</strong></div>
    ${!canUpdate ? '<p class="st-muted">Your role can view issues but not change them.</p>'
      : !options.length ? '<p class="st-muted">Redmine offers no other status for this issue.</p>'
      : `<label class="st-label" for="stSelect">New status</label>
    <select class="select" id="stSelect"><option value="">— Choose —</option>${options.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}</select>
    ${byWorkflow ? '' : '<p class="st-muted">All statuses are listed. Redmine may refuse a change its workflow does not allow.</p>'}
    <label class="st-label" for="stNote">Note (optional)</label>
    <textarea class="input" id="stNote" rows="3" maxlength="5000" placeholder="e.g. Test result, or why it goes back to rework"></textarea>
    <p class="st-muted">The note is added to the issue in Redmine, so others can read it (Client Report shows the latest notes).</p>`}
    <div class="st-error" data-part="error" role="alert" hidden></div>`;
  const sel = box.querySelector('#stSelect');
  if(sel){ sel.addEventListener('change', () => { saveBtn().disabled = !sel.value; }); sel.focus(); }
}

async function save(){
  const mine = state;
  const sel = box.querySelector('#stSelect');
  if(!mine || !mine.data || mine.saving || !sel || !sel.value) return;
  mine.saving = true;
  const btn = saveBtn();
  btn.disabled = true; btn.textContent = 'Saving…';
  part('error').hidden = true;
  let r, d;
  try {
    r = await apiFetch('/api/redmine-issue', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status', issue_id: mine.id, status_id: sel.value,
        expected_status_id: mine.data.issue.status.id, notes: box.querySelector('#stNote').value }) });
    d = await r.json().catch(() => ({}));
  } catch(_){
    mine.saving = false; btn.textContent = 'Save status';
    // the request may have reached Redmine: reload before trying again
    return showError('Connection lost while saving', ['Reload the issue to see whether the status changed.'], true);
  }
  mine.saving = false; btn.textContent = 'Save status';
  if(!r.ok){
    const reload = ['STATUS_CHANGED', 'NOT_CHANGED', 'UNVERIFIED'].includes(d.code);
    if(!reload) btn.disabled = false;
    return showError(d.error || `HTTP ${r.status}`, [...(d.errors || []), d.hint], reload);
  }
  changed.set(mine.id, { from: mine.data.issue.status.name, to: d.status.name });
  toast(`#${mine.id} → ${d.status.name}`, 'success');
  close();
  document.querySelectorAll(`.issue-status-btn[data-status-id="${mine.id}"] span`).forEach(el => { el.textContent = d.status.name; });
  refreshLists();
}

/* the issue may now belong in another list: drop cached lists and reload what's on screen */
function refreshLists(){
  RedmineCache.clear();
  Object.values(window.__issueStatusCache || {}).forEach(c => { c.byProject = null; c.badgesOnly = true; c.at = 0; });
  try { window.persistIssueStatusCache(); } catch(_){}
  // other lists reload the next time they are opened
  [window.__activeWorkMeta, window.__whatNextMeta].forEach(m => { if(m) m.at = 0; });
  const view = (document.querySelector('.view.active')?.id || '').replace('view-', '');
  const reload = {
    newissues: () => window.loadNewIssues(true),
    tester: () => window.loadTesterReminder(true),
    activework: () => window.loadActiveWork(true),
    whatnext: () => window.loadWhatNext(true),
    clients: () => window.__clientQuery && window.loadClientIssues(window.__clientQuery, true),
    dashboard: () => window.refreshDashAttention(true)
  }[view];
  const run = (fn) => { try { Promise.resolve(fn()).catch(e => console.warn('refresh after status change', e)); } catch(e){ console.warn('refresh after status change', e); } };
  if(reload) run(reload);
  run(() => window.prefetchAllIssueStatusBadges());
}

function openStatusDialog(id){
  close();
  if(box) return;   // still saving
  shell(String(id));
  load(id);
}

/* one delegated listener: the buttons sit inside rows and cards that open Redmine on click */
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.issue-status-btn[data-status-id]');
  if(!btn) return;
  e.preventDefault();
  e.stopPropagation();
  openStatusDialog(btn.dataset.statusId);
}, true);

export { openStatusDialog, statusChipButton };
