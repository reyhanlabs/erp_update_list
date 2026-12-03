/**
 * Orchestrator: window exposure + startApp()
 * (split from the former monolithic src/app.js — v4.40.0)
 */
import { auth } from './firebase.js';
import { $, toast, todayISO } from './core/helpers.js';
import { CloudSync } from './core/cloud-sync.js';
import { copyUID, setSyncStatus } from './ui/sync-status.js';
import { ThemeManager } from './ui/theme.js';
import { _closeConfirm } from './ui/confirm.js';
import {
  applyRouteFromUrl,
  currentView,
  initRouter,
  initSidebarCollapse,
  openPlansWithSync,
  switchView,
  syncUrlToRoute,
  toggleSidebar,
  toggleSyncPanel
} from './ui/navigation.js';
import { closeModal, openAddModal } from './ui/modal.js';
import { closeAllCopyMenus, copyPlan, toggleCopyMenu, togglePlanCard } from './features/plans/copy-menu.js';
import { addIssueRow, removeIssueRow, setIssueLines } from './features/plans/issue-editor.js';
import {
  deletePlan,
  editPlan,
  renderPlans,
  resetPlanForm,
  savePlan,
  setPlanFilter
} from './features/plans/plans.js';
import {
  autoGenerate,
  copySummary,
  deleteSummary,
  editSummary,
  onPlanRefChange,
  quickSummary,
  renderSummaries,
  resetSummaryForm,
  saveSummary
} from './features/summaries.js';
import {
  clearIssueSelection,
  copySelectedIssueLinks,
  copySelectedTelegram,
  toggleIssueSelect,
  toggleSelectAllIssues,
  updateBatchBar
} from './ui/batch-selection.js';
import {
  applyDensityOnBoot,
  matchesQuickFilter,
  setListDensity,
  setNavCount,
  setQuickFilter
} from './ui/list-controls.js';
import { openTesterCategory } from './features/tester/categories.js';
import {
  checkTesterNotifications,
  closeNotifPanel,
  markAllRftSeen,
  isTelegramRftEnabled,
  markNotifSeen,
  positionNotifPanel,
  pushNotifRecent,
  renderNotifRecent,
  setTelegramRftEnabled,
  startTesterNotifPoll,
  testTelegramRftAlert,
  toggleNotifPanel,
  toggleTesterNotifications,
  updateNotifToggleUI
} from './features/tester/notifications.js';
import {
  clearTesterFilters,
  copyTesterList,
  genericLoadingSkeleton,
  loadTesterReminder,
  renderTesterList,
  showMoreTester
} from './features/tester/queue.js';
import { onDatePresetChange, onRedmineProjectChange } from './redmine/projects.js';
import {
  finishSyncAndShowPlans,
  previewRedmineSync,
  syncFromRedmine,
  testRedmineConnection
} from './features/redmine-sync.js';
import { exportAll, importAll, wipeAll } from './features/backup.js';
import {
  isAnonymousUser,
  isGoogleUser,
  renderAll,
  showAuthGate,
  signInWithGoogle,
  signOutAccount,
  startAppForUser,
  updateAccountUI
} from './features/account.js';
import { applyAppVersion } from './features/settings.js';
import { addMember, setMemberRole, removeMember, makeTeamOwner, retryAccess, renderTeam, installPermissionToast, toggleRolePicker, pickRole } from './core/team.js';
import {
  applyIssueStatusBadgesFromCache,
  openIssueStatusView,
  persistIssueStatusCache,
  prefetchAllIssueStatusBadges,
  restoreIssueStatusCache
} from './features/issue-status.js';
import {
  clearNewIssuesFilters,
  collectNewIssuesFlat,
  copyAllNewIssueLinks,
  copyGroupIssueLinks,
  copyNewIssueLinks,
  loadNewIssues,
  openNewIssuesView,
  prefetchActiveWorkCounts,
  prefetchNewIssueCounts,
  refreshDashNewIssueCounts,
  renderNewIssues
} from './features/new-issues.js';
import { loadDevSummary, openDevSummaryView, renderDevSummary, toggleDevSummaryRow } from './features/dev-summary.js';
import {
  copyActiveWorkLinks,
  loadActiveWork,
  openActiveWorkView,
  renderActiveWork
} from './features/active-work.js';
import {
  copyWhatNextList,
  createPlanFromWhatNext,
  loadWhatNext,
  openWhatNextView,
  refreshDashAttention,
  renderWhatNext
} from './features/what-next.js';
import { startBackgroundAutoRefresh } from './features/auto-refresh.js';
import {
  loadTelegramChatId,
  saveTelegramChatId,
  sendTelegramBriefing
} from './features/telegram-briefing.js';
import {
  generateIssueDescription,
  openGptPanel,
  closeGptPanel,
  importGptText,
  onCreateIssueProjectChange,
  openCreateIssueView,
  resetCreateIssueForm,
  submitCreateIssue
} from './features/create-issue.js';
import {
  bootShareMode,
  copyPlanShareLink,
  copySharedIssueLinks,
  copySharedTelegram,
  loadSharedPlanFromUrl,
  makeShareId
} from './features/share.js';
import { installPwaApp } from './features/pwa.js';
import { deleteNote, openNoteEditor, openNotesView, renderNotes } from './features/notes.js';
import { closeGlobalSearch, onGlobalSearchInput, openGlobalSearch } from './features/global-search.js';
import {
  backToClientOverview,
  getIssueClientName,
  loadClientIssues,
  loadClientOverview,
  onClientSearchInput,
  onClientSearchKey,
  openClientIssues,
  openClientsView,
  renderClientIssues,
  resolveClientNameFieldId,
  searchClientFromGlobal,
  setClientOv,
  setClientTab
} from './features/clients.js';
import { onSitesShown, checkLoginSite, toggleSiteHistory, openSiteForm, closeSiteForm, openSitesBulk, saveSitesBulk, checkAllSites, checkOneSite, deleteSite, exportSites, setSitesFilter, setSitesSort, toggleSiteDetails, siteRowClick, setSitesRecentOpen, showAllSiteChanges, setTelegramVersionsEnabled, testTelegramVersions, initSitesSettings, openSitesCompare, closeSitesCompare, setCompareSite, addCompareColumn, removeCompareColumn, moveCompareFirst, checkComparedSites, copyCompare, openSiteClientIssues } from './features/sites.js';
import { openRequestForm, closeRequestForm, R_setForm, R_setFiles, R_readExcel, saveRequestForm, toggleRequestList, linkRequestIssue, unlinkRequestIssue, setRequestMode, setRequestNote, removeRequestItem, autoLinkRequests, openAddRequestPoints, cancelAddRequestPoints, saveAddRequestPoints, attachRequestFiles, renameRequestList, deleteRequestList, cancelEditRequestList, saveEditRequestList, editRequestItem, cancelEditRequestItem, saveEditRequestItem, moveRequestItem, removeRequestFile } from './features/client-requests.js';
import { copyClientReport, exportClientReport, toggleClientReportDone, setClientReportGroup, downloadClientReportPng, copyClientReportImage, toggleClientReportMore, toggleClientReportAll } from './features/client-report.js';
import { openReportShare, closeReportShare, createReportShare, copyReportShare, revokeReportShare } from './features/report-share.js';
import { openUpdatesShare, closeUpdatesShare, createUpdatesShare, copyUpdatesShare, revokeUpdatesShare } from './features/updates-share.js';
import { openMeetingForm, editMeeting, closeMeetingForm, saveMeetingForm, setMeetingAction, addMeetingActionRow, removeMeetingActionRow, toggleMeetingAction, deleteMeeting, copyMeeting, toggleMeeting, setMeetingSearch, setMeetingClient, openMeetingClient, selectMeeting, meetingBackToList, setMeetingQuick, clearMeetingFilters, editMeetingInline, cancelMeetingInline, saveMeetingInline, deleteMeetingAction, addMeetingQuickAction, addMeetingUpdate, deleteMeetingUpdate, addMeetingImages, pasteMeetingImages, removeMeetingImage, openMeetingImage, stepMeetingImage, closeMeetingImage } from './features/meetings.js';
import { openDocsView } from './features/docs.js';
import { initV5, loadOlderChangelog } from './ui/v5.js';
import { openShareLinksView, copyShareLink, stopShareLink, createUpdatesLink, createClientsLink, createKbLink, reloadHistoryView } from './features/share-links.js';
import { openClientUpdatesView, cuSearch, cuStatus, cuClient, cuShowAll, cuToggle, cuCopy } from './features/client-updates.js';
import { openKbArticle, openKbView } from './features/kb.js';

function exposeAppGlobals(){
  const map = {
    openTesterCategory, switchView, toggleSidebar, openAddModal, closeModal,
    setPlanFilter, renderPlans, renderSummaries, renderTesterList, clearTesterFilters,
    loadTesterReminder, copyTesterList, openPlansWithSync, toggleSyncPanel,
    previewRedmineSync, syncFromRedmine, testRedmineConnection, onRedmineProjectChange,
    onDatePresetChange, onPlanRefChange, addIssueRow, autoGenerate, removeIssueRow,
    exportAll, importAll, wipeAll, copyUID,
    signInWithGoogle, signOutAccount,
    addMember, setMemberRole, removeMember, makeTeamOwner, retryAccess, renderTeam, toggleRolePicker, pickRole,
    toggleTesterNotifications, pushNotifRecent, markNotifSeen, renderNotifRecent, toggleNotifPanel, closeNotifPanel, positionNotifPanel, markAllRftSeen,
    // Plan cards
    togglePlanCard, toggleCopyMenu, closeAllCopyMenus, copyPlan, copyPlanShareLink, makeShareId, bootShareMode, installPwaApp, loadSharedPlanFromUrl, copySharedIssueLinks, copySharedTelegram, editPlan, deletePlan, savePlan,
    // Summaries
    editSummary, deleteSummary, copySummary, quickSummary, saveSummary, resetSummaryForm, resetPlanForm,
    finishSyncAndShowPlans,
    openNewIssuesView, openIssueStatusView, applyIssueStatusBadgesFromCache, prefetchAllIssueStatusBadges, persistIssueStatusCache, restoreIssueStatusCache, loadNewIssues, renderNewIssues, clearNewIssuesFilters, copyGroupIssueLinks, collectNewIssuesFlat, copyNewIssueLinks, copyAllNewIssueLinks, refreshDashNewIssueCounts,
    loadDevSummary, openDevSummaryView, renderDevSummary, toggleDevSummaryRow,
    openActiveWorkView, openCreateIssueView, onCreateIssueProjectChange, generateIssueDescription, openGptPanel, closeGptPanel, importGptText, submitCreateIssue, resetCreateIssueForm, loadActiveWork, renderActiveWork, copyActiveWorkLinks,
    openWhatNextView, resolveClientNameFieldId, getIssueClientName, renderClientIssues, loadClientIssues, openClientsView, searchClientFromGlobal, backToClientOverview, setClientOv, checkLoginSite, toggleSiteHistory, openSiteForm, closeSiteForm, openSitesBulk, saveSitesBulk, checkAllSites, checkOneSite, deleteSite, exportSites, setSitesFilter, setSitesSort, toggleSiteDetails, siteRowClick, setSitesRecentOpen, showAllSiteChanges, setTelegramVersionsEnabled, testTelegramVersions, openSitesCompare, closeSitesCompare, setCompareSite, addCompareColumn, removeCompareColumn, moveCompareFirst, checkComparedSites, copyCompare, openSiteClientIssues, setClientTab, openRequestForm, closeRequestForm, R_setForm, R_setFiles, R_readExcel, saveRequestForm, toggleRequestList, linkRequestIssue, unlinkRequestIssue, setRequestMode, setRequestNote, removeRequestItem, autoLinkRequests, openAddRequestPoints, cancelAddRequestPoints, saveAddRequestPoints, attachRequestFiles, renameRequestList, deleteRequestList, cancelEditRequestList, saveEditRequestList, editRequestItem, cancelEditRequestItem, saveEditRequestItem, moveRequestItem, removeRequestFile, copyClientReport, exportClientReport, toggleClientReportDone, setClientReportGroup, downloadClientReportPng, copyClientReportImage, toggleClientReportMore, toggleClientReportAll, openReportShare, closeReportShare, createReportShare, copyReportShare, revokeReportShare, openUpdatesShare, closeUpdatesShare, createUpdatesShare, copyUpdatesShare, revokeUpdatesShare, openShareLinksView, copyShareLink, stopShareLink, createUpdatesLink, createClientsLink, createKbLink, reloadHistoryView, loadOlderChangelog, openClientUpdatesView, cuSearch, cuStatus, cuClient, cuShowAll, cuToggle, cuCopy, openMeetingForm, editMeeting, closeMeetingForm, saveMeetingForm, setMeetingAction, addMeetingActionRow, removeMeetingActionRow, toggleMeetingAction, deleteMeeting, copyMeeting, toggleMeeting, setMeetingSearch, setMeetingClient, openMeetingClient, selectMeeting, meetingBackToList, setMeetingQuick, clearMeetingFilters, editMeetingInline, cancelMeetingInline, saveMeetingInline, deleteMeetingAction, addMeetingQuickAction, addMeetingUpdate, deleteMeetingUpdate, addMeetingImages, pasteMeetingImages, removeMeetingImage, openMeetingImage, stepMeetingImage, closeMeetingImage, loadClientOverview, onClientSearchInput, onClientSearchKey, openClientIssues, showMoreTester, openNotesView, renderNotes, openNoteEditor, deleteNote, openGlobalSearch, setNavCount, applyDensityOnBoot, matchesQuickFilter, setListDensity, setQuickFilter, updateBatchBar, copySelectedTelegram, copySelectedIssueLinks, clearIssueSelection, toggleSelectAllIssues, toggleIssueSelect, closeGlobalSearch, onGlobalSearchInput, genericLoadingSkeleton, loadWhatNext, renderWhatNext, copyWhatNextList, createPlanFromWhatNext,
    applyRouteFromUrl, syncUrlToRoute, openDocsView, openKbView, openKbArticle,
    refreshDashAttention, saveTelegramChatId, sendTelegramBriefing, loadTelegramChatId, setTelegramRftEnabled, isTelegramRftEnabled, testTelegramRftAlert, checkTesterNotifications,
    CloudSync
  };
  Object.keys(map).forEach(k => {
    try {
      if(typeof map[k] === 'function' || (map[k] && typeof map[k] === 'object')) {
        window[k] = map[k];
      }
    } catch(e){ console.warn('expose failed', k, e); }
  });
}

export async function startApp(){
  exposeAppGlobals();
  installPermissionToast();
  try { initSidebarCollapse(); } catch(_){}
  try { startBackgroundAutoRefresh(); } catch(_){}
  try { loadTelegramChatId(); } catch(_){}
  try { initSitesSettings(); } catch(_){}

  // Restore notification preference
  try {
    updateNotifToggleUI();
    try {
      const tgOn = document.getElementById('telegramRftToggle');
      if(tgOn) tgOn.checked = isTelegramRftEnabled();
    } catch(_){}
    // Always poll RFT for accurate sidebar counts + Telegram alerts
    startTesterNotifPoll();
    // Lightweight sidebar counts (limit=1 per project)
    setTimeout(() => {
      prefetchNewIssueCounts().catch(()=>{});
      prefetchAllIssueStatusBadges().catch(()=>{});
      prefetchActiveWorkCounts().catch(()=>{});
    }, 1800);
    document.addEventListener('click', (e) => {
      const wrap = $('notifBellWrap');
      const panel = $('notifPanel');
      if(!panel || panel.classList.contains('hidden')) return;
      if(window.__notifOpenedAt && (Date.now() - window.__notifOpenedAt) < 300) return;
      const t = e.target;
      if(wrap && wrap.contains(t)) return;
      if(panel.contains(t)) return;
      closeNotifPanel();
    });
    document.addEventListener('keydown', (e) => {
      if(e.key === 'Escape'){
        const panel = $('notifPanel');
        if(panel && !panel.classList.contains('hidden')) closeNotifPanel();
      }
    });
    window.addEventListener('resize', () => { try { positionNotifPanel(); } catch(_){} });
  } catch(_){}

  // Formerly DOMContentLoaded handler
  // Show version immediately
  try { initV5(); } catch(err){ console.warn('initV5', err); }
  applyAppVersion();

  const okBtn = $('confirmOkBtn');
  const cancelBtn = $('confirmCancelBtn');
  const confirmOverlay = $('confirmModal');
  if(okBtn) okBtn.addEventListener('click', ()=> _closeConfirm(true));
  if(cancelBtn) cancelBtn.addEventListener('click', ()=> _closeConfirm(false));
  if(confirmOverlay) confirmOverlay.addEventListener('click', (e)=> {
    if(e.target === confirmOverlay) _closeConfirm(false);
  });

  document.addEventListener('keydown', (e)=>{
    const tag = (e.target && e.target.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;

    if(e.key === 'Escape'){
      if(confirmOverlay && confirmOverlay.classList.contains('show')){
        _closeConfirm(false);
      }
      closeAllCopyMenus();
      document.querySelectorAll('.modal-overlay.show').forEach(m => closeModal(m.id));
      return;
    }

    // Don't trigger shortcuts while typing
    if(typing || e.metaKey || e.ctrlKey || e.altKey) return;

    // / → focus search on current list view
    if(e.key === '/'){
      e.preventDefault();
      const input = currentView === 'summaries' ? $('summarySearch') : $('planSearch');
      if(currentView !== 'plans' && currentView !== 'summaries'){
        switchView('plans');
      }
      setTimeout(()=> (currentView === 'summaries' ? $('summarySearch') : $('planSearch'))?.focus(), 50);
      return;
    }

    // N → new item
    if(e.key === 'n' || e.key === 'N'){
      e.preventDefault();
      if(currentView === 'summaries'){
        openAddModal();
      } else if(currentView === 'plans' || currentView === 'dashboard'){
        if(currentView !== 'plans') switchView('plans');
        openAddModal();
      }
    }
  });

  document.querySelectorAll('.modal-overlay').forEach(ov => {
    ov.addEventListener('click', e => { if(e.target === ov) closeModal(ov.id); });
  });

  ThemeManager.init();
  $('planDate').value = todayISO();
  $('summaryDate').value = todayISO();

  // Init Redmine date filter — default: Today
  if ($('syncDatePreset')) $('syncDatePreset').value = 'today';
  if ($('syncFrom')) $('syncFrom').value = todayISO();
  if ($('syncTo'))   $('syncTo').value   = todayISO();
  onDatePresetChange();

  setIssueLines([]);
  renderAll();
  try { initRouter(); } catch(_){}
  try { applyRouteFromUrl({ replaceUrl: true }); } catch(_){ switchView('dashboard'); }

    // Public share link — skip login gate
  try {
    const q = new URLSearchParams(location.search);
    if(q.get('view') === 'share'){
      bootShareMode();
      return;
    }
  } catch(_){}

  $('loadingText').textContent = 'Connecting to Firebase...';

  // Restore session (Google) or fall back to anonymous guest
  // Complete Google redirect sign-in (mobile)
  try {
    const wasRedirect = sessionStorage.getItem('erp_auth_redirect') === '1';
    const redirectResult = await auth.getRedirectResult();
    if(redirectResult && redirectResult.user){
      sessionStorage.removeItem('erp_auth_redirect');
      console.log('✅ Google redirect sign-in:', redirectResult.user.email || redirectResult.user.uid);
      const back = sessionStorage.getItem('erp_post_auth_path');
      sessionStorage.removeItem('erp_post_auth_path');
      if(back && back !== (location.pathname + location.search + location.hash)){
        try { history.replaceState(null, '', back); } catch(_){}
      }
      updateAccountUI(redirectResult.user);
      toast('Signed in with Google', 'success');
    } else if(wasRedirect){
      // Came back from Google without a user — show gate + hint
      sessionStorage.removeItem('erp_auth_redirect');
      console.warn('Redirect returned without user');
      const errEl = $('authError');
      if(errEl) errEl.textContent = 'Google sign-in did not come back to the app (the browser may block cross-site sign-in). Press Sign in with Google again: it now opens in a popup.';
    }
  } catch(redirErr){
    console.warn('Redirect sign-in error:', redirErr);
    sessionStorage.removeItem('erp_auth_redirect');
    const errEl = $('authError');
    const map = {
      'auth/unauthorized-domain': `Domain "${location.hostname}" not authorized in Firebase Console → Authentication → Authorized domains.`,
      'auth/operation-not-allowed': 'Enable Google sign-in in Firebase Console.',
      'auth/account-exists-with-different-credential': 'Account exists with a different method.'
    };
    const msg = map[redirErr.code] || redirErr.message || 'Google sign-in failed';
    if(errEl) errEl.textContent = msg;
    toast(msg, 'error');
  }

  let __authBootstrapped = false;
  auth.onAuthStateChanged(async (user) => {
    try {
      if(!user){
        // No Firebase session → show login
        showAuthGate();
        return;
      }

      // Guest mode was removed in v4.64.0: an old anonymous session is signed out
      if(isAnonymousUser(user) || !isGoogleUser(user)){
        try { await auth.signOut(); } catch(_){}
        showAuthGate();
        return;
      }

      // Already loaded same user
      if(__authBootstrapped && CloudSync.uid === user.uid){
        updateAccountUI(user);
        return;
      }

      console.log('✅ Auth session:', user.email || user.uid);
      __authBootstrapped = true;
      await startAppForUser(user);
    } catch(err) {
      console.error('❌ Auth failed:', err);
      setSyncStatus('error', 'Auth failed');
      const msgMap = {
        'auth/unauthorized-domain': `Domain <b>${location.hostname}</b> is not authorized in Firebase Console.<br>Go to: Authentication → Settings → Authorized domains → Add domain.`,
        'auth/operation-not-allowed': 'Sign-in method not enabled.<br>Enable Anonymous and/or Google in Firebase Console → Authentication → Sign-in method.',
        'auth/network-request-failed': 'Could not reach Firebase. Check your internet or disable adblock.',
        'auth/invalid-api-key': 'Firebase API key is invalid.'
      };
      const friendly = msgMap[err.code] || `Error: ${err.code || err.message}`;
      $('loadingText').innerHTML = `
        <div style="max-width:420px;text-align:center;color:#ef4444;font-weight:600;margin-bottom:8px">
          Failed to connect to Firebase
        </div>
        <div style="max-width:420px;text-align:center;color:var(--text-secondary);font-size:12.5px;line-height:1.6">
          ${friendly}
        </div>`;
    }
  });

  applyAppVersion();

  // PWA service worker
  
  // PWA service worker
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((reg)=>{
      console.log('SW registered', reg.scope);
    }).catch((err)=>{
      console.warn('SW registration failed', err);
    });
  }
}
