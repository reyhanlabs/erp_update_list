/**
 * Update an issue's status without opening Redmine (v5.9.0)
 *
 * A status button on every issue row opens a popup with the issue's details,
 * the statuses Redmine offers, a note and tester evidence (v5.10.0). Saved through
 * /api/redmine-issue, which reads the issue again to confirm the change.
 */
import { apiFetch } from '../api.js';
import { escapeHtml, toast } from '../core/helpers.js';
import { RedmineCache } from '../redmine/client.js';
import { MAX_FILE, fileToBase64, fmtSize, shrinkImage } from '../core/files.js';

const REDMINE = 'https://pjm.zahironline.com/issues/';
const changed = new Map();   // issue id → { from, to } saved in this session
let box = null, state = null;
const MAX_FILES = 5;

/* one colour per kind of status; the order matters ("Ready for Testing" before the rest) */
const TONES = [['rework', /rework|reopen|re-open|reject|fail/i], ['feedback', /feedback|pending|hold|wait/i], ['testing', /test|\bqa\b|review|verif/i],
  ['resolved', /resolv|done|pass|complete|fixed/i], ['deploy', /deploy|release/i], ['progress', /progress|develop|doing|assigned/i],
  ['closed', /close|cancel/i], ['new', /new|open/i]];
const statusTone = (name) => (TONES.find(([, re]) => re.test(String(name || ''))) || ['other'])[0];
const priorityTone = (name) => /immediate|urgent|critical/i.test(name) ? 'rework' : /high/i.test(name) ? 'progress' : /low/i.test(name) ? 'closed' : 'new';
const trackerTone = (name) => /bug|defect|error/i.test(name) ? 'rework' : /feature|enhance|improve/i.test(name) ? 'resolved' : 'deploy';

/** The button shown on an issue row. */
function statusChipButton(id, name){
  const key = String(id || '');
  if(!/^\d+$/.test(key)) return '';
  // use the saved status only while a list still holds the old one (or has none)
  const c = changed.get(key);
  const label = (c && (!name || name === c.from) ? c.to : name) || 'Status';
  return `<button type="button" class="issue-status-btn" data-tone="${statusTone(label)}" data-status-id="${key}" title="Change the status of #${key}" aria-label="Change the status of #${key}"><i aria-hidden="true"></i><span>${escapeHtml(label)}</span><b aria-hidden="true">▾</b></button>`;
}

const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

/* something typed or attached that would be lost by closing */
const hasEvidence = () => !!(state && state.draft && (state.draft.note.trim() || state.draft.files.length));
const dropFiles = (draft) => { draft.files.forEach(f => f.url && URL.revokeObjectURL(f.url)); draft.files = []; };

function close(){
  if(!box || (state && state.saving)) return;
  if(state) dropFiles(state.draft);
  box.remove(); box = null; state = null;
  document.body.style.overflow = '';
  document.removeEventListener('keydown', onKey, true);
}
function onKey(e){
  // a stray Esc or click outside must not throw away evidence: Cancel / ✕ still close
  if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); if(!hasEvidence()) close(); }
}

function shell(id){
  box = document.createElement('div');
  box.className = 'modal-overlay show st-overlay';
  box.innerHTML = `<div class="modal st-modal" role="dialog" aria-modal="true" aria-label="Update #${id}">
      <div class="modal-head"><h3>Update issue · #${id}</h3>
        <div class="st-head-acts">
          <a class="st-link" href="${REDMINE}${id}" target="_blank" rel="noopener">Open in Redmine ↗</a>
          <button type="button" class="btn-icon" data-act="close" aria-label="Close">✕</button>
        </div></div>
      <div class="modal-body" data-part="body"><p class="st-muted">Loading from Redmine…</p></div>
      <div class="modal-foot"><div class="modal-foot-right">
        <button type="button" class="btn btn-secondary btn-sm" data-act="close">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" data-act="save" disabled>Save</button>
      </div></div></div>`;
  box.addEventListener('click', (e) => {
    e.stopPropagation();
    if(e.target === box){ if(!hasEvidence()) close(); return; }
    const del = e.target.closest('[data-del-file]');
    if(del) return removeFile(del.dataset.delFile);
    if(e.target.closest('[data-part="drop"]')) return box.querySelector('#stFiles').click();
    const act = e.target.closest('[data-act]')?.dataset.act;
    if(act === 'close') close();
    if(act === 'save') save();
    if(act === 'reload') load(state.id);
  });
  box.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if(!files.length || !box.querySelector('#stFiles')) return;   // plain text pastes as usual
    e.preventDefault(); e.stopPropagation();
    addFiles(files);
  });
  box.addEventListener('dragover', (e) => { if(e.dataTransfer?.types?.includes('Files')){ e.preventDefault(); part('drop')?.classList.add('is-over'); } });
  box.addEventListener('dragleave', (e) => { if(!box.contains(e.relatedTarget)) part('drop')?.classList.remove('is-over'); });
  box.addEventListener('drop', (e) => {
    if(!e.dataTransfer?.files?.length) return;
    e.preventDefault();   // never let the browser open the dropped file
    part('drop')?.classList.remove('is-over');
    if(box.querySelector('#stFiles')) addFiles([...e.dataTransfer.files]);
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

/* ---------------- evidence files ---------------- */
async function addFiles(list){
  const mine = state;
  if(!mine || mine.saving) return;
  mine.adding = (mine.adding || 0) + 1;
  syncSave();
  for(const raw of list){
    let file = raw;
    if(!file.name || /^image\.(png|jpe?g)$/i.test(file.name)){
      const stamp = new Date().toLocaleString('sv-SE').replace(/\D/g, '');
      const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      file = new File([raw], `evidence-${mine.id}-${stamp}-${++mine.seq}.${ext}`, { type: raw.type || 'image/png' });
    }
    file = await shrinkImage(file);
    if(state !== mine) return;
    if(file.size > MAX_FILE){ toast(`${file.name} is larger than 3 MB`, 'error'); continue; }
    if(mine.draft.files.length >= MAX_FILES){ toast(`Up to ${MAX_FILES} files`, 'error'); break; }
    mine.draft.files.push({ key: Math.random().toString(36).slice(2), file, url: /^image\//.test(file.type) ? URL.createObjectURL(file) : '' });
  }
  mine.adding--;
  renderFiles();
  syncSave();
}
function removeFile(key){
  if(!state || state.saving) return;
  const f = state.draft.files.find(x => x.key === key);
  if(f && f.url) URL.revokeObjectURL(f.url);
  state.draft.files = state.draft.files.filter(x => x.key !== key);
  renderFiles();
  syncSave();
}
function renderFiles(){
  const el = part('files');
  if(!el) return;
  el.innerHTML = state.draft.files.map(({ key, file, url }) => `<li>
      ${url ? `<a href="${url}" target="_blank" rel="noopener" title="View"><img src="${url}" alt=""></a>` : '<span class="st-file-ic" aria-hidden="true">📄</span>'}
      <span><b title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</b><small>${escapeHtml(fmtSize(file.size))}</small></span>
      <button type="button" class="btn-icon" data-del-file="${key}" aria-label="Remove ${escapeHtml(file.name)}">✕</button>
    </li>`).join('');
}
/* Save works once there is something to send: a new status, a note or a file */
function syncSave(){
  const btn = saveBtn(), sel = box.querySelector('#stSelect');
  if(!state || state.saving) return;
  btn.disabled = !sel || !!state.adding || !(sel.value || hasEvidence());
}

async function load(id){
  // reloading the same issue keeps what was typed and attached
  const draft = state && state.id === String(id) ? state.draft : { status: '', note: '', files: [] };
  const mine = state = { id: String(id), data: null, saving: false, adding: 0, seq: 0, draft };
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
  const meta = [[i.project, 'new'], [i.tracker, trackerTone(i.tracker)], [i.priority, priorityTone(i.priority)], [i.assigned_to || 'Unassigned', 'closed']].filter(([text]) => text);
  part('body').innerHTML = `
    <div class="st-subject">${escapeHtml(i.subject)}</div>
    <div class="st-meta">${meta.map(([text, tone]) => `<span class="st-pill" data-tone="${tone}">${escapeHtml(text)}</span>`).join('')}</div>
    ${i.description ? `<details class="st-details"><summary>Description</summary><div class="st-text">${escapeHtml(i.description)}</div></details>` : ''}
    ${notes.length ? `<details class="st-details" open><summary>Notes &amp; files in Redmine (${notes.length})</summary>${notes.map(n => `<div class="st-note"><small>${escapeHtml(n.by)} · ${escapeHtml(when(n.at))}</small>${n.text ? `<div class="st-text">${escapeHtml(n.text)}</div>` : ''}${(n.files || []).length ? `<div class="st-nfiles">${n.files.map(f => `<span>📎 ${escapeHtml(f)}</span>`).join('')}</div>` : ''}</div>`).join('')}</details>` : ''}
    <div class="st-now">Current status <strong class="st-pill st-pill-status" data-tone="${statusTone(current.name)}">${escapeHtml(current.name || '—')}</strong></div>
    ${!canUpdate ? '<p class="st-muted">Your role can view issues but not change them.</p>'
      : `<label class="st-label" for="stSelect">New status</label>
    <select class="select" id="stSelect"><option value="">— Keep “${escapeHtml(current.name || '')}” —</option>${options.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}</select>
    ${byWorkflow ? '' : '<p class="st-muted">All statuses are listed. Redmine may refuse a change its workflow does not allow.</p>'}
    <label class="st-label" for="stNote">Test note (optional)</label>
    <textarea class="input" id="stNote" rows="4" maxlength="5000" placeholder="e.g. Tested on dev: total is correct with discount + 2 taxes"></textarea>
    <span class="st-label">Evidence (optional)</span>
    <button type="button" class="st-drop" data-part="drop"><b>Paste a screenshot (Ctrl+V)</b><span>or drag files here, or click to choose · up to ${MAX_FILES} files, 3 MB each</span></button>
    <input type="file" id="stFiles" multiple hidden>
    <ul class="st-files" data-part="files"></ul>
    <p class="st-muted">The note and files are added to the issue in Redmine, so others can see them (Client Report shows the latest notes).</p>`}
    <div class="st-error" data-part="error" role="alert" hidden></div>`;
  const sel = box.querySelector('#stSelect');
  if(!sel) return;
  const { draft } = state;
  const note = box.querySelector('#stNote'), input = box.querySelector('#stFiles');
  sel.value = options.some(s => String(s.id) === draft.status) ? draft.status : '';
  draft.status = sel.value;
  // the dropdown takes the colour of the status that will be saved
  const paint = () => { sel.dataset.tone = statusTone(sel.value ? sel.options[sel.selectedIndex].text : current.name); };
  paint();
  note.value = draft.note;
  sel.addEventListener('change', () => { draft.status = sel.value; paint(); syncSave(); });
  note.addEventListener('input', () => { draft.note = note.value; syncSave(); });
  input.addEventListener('change', () => { addFiles([...input.files]); input.value = ''; });
  renderFiles();
  syncSave();
  sel.focus();
}

async function uploadEvidence(files, onStep){
  const uploads = [];
  for(let n = 0; n < files.length; n++){
    const f = files[n].file;
    onStep(n + 1, files.length);
    const r = await apiFetch('/api/redmine-issue', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'upload', filename: f.name, content_type: f.type || 'application/octet-stream', data: await fileToBase64(f) }) });
    const d = await r.json().catch(() => ({}));
    if(!r.ok || !d.token) throw new Error(`${f.name}: ${d.error || 'upload failed'}${d.hint ? ' — ' + d.hint : ''}`);
    uploads.push({ token: d.token, filename: d.filename || f.name, content_type: d.content_type || f.type });
  }
  return uploads;
}

/* drop what Redmine already has, so a second Save can't add it twice */
function forgetSaved(draft, d){
  if(d.noteSaved) draft.note = '';
  if(d.filesSaved) dropFiles(draft);
  const note = box.querySelector('#stNote');
  if(note) note.value = draft.note;
  renderFiles();
}

async function save(){
  const mine = state;
  const sel = box.querySelector('#stSelect');
  if(!mine || !mine.data || mine.saving || mine.adding || !sel || !(sel.value || hasEvidence())) return;
  mine.saving = true;
  const btn = saveBtn();
  const lock = (on) => box.querySelectorAll('#stSelect, #stNote, [data-part="drop"], [data-del-file]').forEach(el => { el.disabled = on; });
  const done = () => { mine.saving = false; btn.textContent = 'Save'; lock(false); };
  btn.disabled = true; btn.textContent = 'Saving…';
  lock(true);
  part('error').hidden = true;

  let uploads;
  try { uploads = await uploadEvidence(mine.draft.files, (n, all) => { btn.textContent = `Uploading ${n}/${all}…`; }); }
  catch(err){
    done(); btn.disabled = false;
    return showError('Upload failed — the issue was not changed', [err.message], false);
  }

  btn.textContent = 'Saving…';
  let r, d;
  try {
    r = await apiFetch('/api/redmine-issue', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status', issue_id: mine.id, status_id: sel.value || undefined,
        expected_status_id: mine.data.issue.status.id, notes: mine.draft.note, uploads }) });
    d = await r.json().catch(() => ({}));
  } catch(_){
    done();
    // the request may have reached Redmine: reload before trying again
    return showError('Connection lost while saving', ['Reload the issue to see what was saved before sending again.'], true);
  }
  done();
  if(!r.ok){
    forgetSaved(mine.draft, d);
    const reload = ['STATUS_CHANGED', 'NOT_CHANGED', 'UNVERIFIED', 'EVIDENCE_MISSING'].includes(d.code);
    if(!reload) btn.disabled = false;
    return showError(d.error || `HTTP ${r.status}`, [...(d.errors || []), d.hint], reload);
  }
  if(d.statusChanged){
    changed.set(mine.id, { from: mine.data.issue.status.name, to: d.status.name });
    document.querySelectorAll(`.issue-status-btn[data-status-id="${mine.id}"]`).forEach(el => { el.dataset.tone = statusTone(d.status.name); el.querySelector('span').textContent = d.status.name; });
    refreshLists();
  }
  if(d.warning){
    forgetSaved(mine.draft, d);
    return showError(d.warning, ['Check the issue in Redmine before sending again.'], true);
  }
  toast(d.statusChanged ? `#${mine.id} → ${d.status.name}` : `Added to #${mine.id}`, 'success');
  close();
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
