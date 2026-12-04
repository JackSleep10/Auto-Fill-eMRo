// Shared state & adaptive polling across Work Orders and Inventory tabs
let queueItems = [];
let cmQueueItems = [];
let completedResults = [];
let allMasterList = [];
let activeCategoryFilter = '';
let activeStatusFilter = '';
let activeBatchTab = 'batch';
let queueViewMode = (window.innerWidth < 768) ? 'card' : 'table';
let cmQueueViewMode = (window.innerWidth < 768) ? 'card' : 'table';
let resultsViewMode = (window.innerWidth < 768) ? 'card' : 'table';
let masterViewMode = (window.innerWidth < 768) ? 'card' : 'table';
let historyViewMode = (window.innerWidth < 768) ? 'card' : 'table';
let invStockViewMode = (window.innerWidth < 768) ? 'card' : 'table';
let invTxViewMode = (window.innerWidth < 768) ? 'card' : 'table';
let isEmroConnected = false;

let _batchPollTimer = null;
let _invPollTimer = null;

function scheduleBatchPoll(isActive) {
  clearTimeout(_batchPollTimer);
  if (document.hidden) return;
  const delay = isActive ? 2500 : 15000;
  _batchPollTimer = setTimeout(async () => {
    const running = await checkBatchStatus();
    scheduleBatchPoll(running);
  }, delay);
}

function scheduleInvPoll(isActive) {
  clearTimeout(_invPollTimer);
  if (document.hidden) return;
  const delay = isActive ? 3000 : 20000;
  _invPollTimer = setTimeout(async () => {
    const running = await pollInvStatus();
    scheduleInvPoll(running);
  }, delay);
}

document.addEventListener('visibilitychange', async () => {
  if (document.hidden) {
    clearTimeout(_batchPollTimer);
    clearTimeout(_invPollTimer);
    return;
  }
  const [batchRunning, invRunning] = await Promise.all([
    checkBatchStatus(),
    pollInvStatus()
  ]);
  scheduleBatchPoll(batchRunning);
  scheduleInvPoll(invRunning);
});

window.addEventListener('DOMContentLoaded', async () => {
  fetchCurrentUser();
  fetchEmroUrls();
  fetchMasterList();
  fetchHistoryLogs();
  runInvSearch();

  if (typeof setQueueViewMode === 'function') setQueueViewMode(queueViewMode);
  if (typeof setCmQueueViewMode === 'function') setCmQueueViewMode(cmQueueViewMode);
  if (typeof setResultsViewMode === 'function') setResultsViewMode(resultsViewMode);
  if (typeof setMasterViewMode === 'function') setMasterViewMode(masterViewMode);
  if (typeof setHistoryViewMode === 'function') setHistoryViewMode(historyViewMode);
  if (typeof setInvStockViewMode === 'function') setInvStockViewMode(invStockViewMode);
  if (typeof setInvTxViewMode === 'function') setInvTxViewMode(invTxViewMode);

  const [batchRunning, invRunning] = await Promise.all([
    checkBatchStatus(),
    pollInvStatus()
  ]);
  scheduleBatchPoll(batchRunning);
  scheduleInvPoll(invRunning);
});

async function fetchCurrentUser() {
  try {
    const res = await fetch('/api/me');
    const data = await res.json();
    if (data.user) {
      const el = document.getElementById('currentUserLabel');
      if (el) el.innerText = data.user;
      isEmroConnected = !!(data.emro_connected ?? data.has_emro_account);
      const badge = document.getElementById('emroBadge');
      if (badge) {
        badge.classList.remove('hidden');
        if (isEmroConnected) {
          badge.className = "text-[10px] px-1.5 py-0.5 rounded font-sans font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 inline-flex items-center gap-1";
          badge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>eMRO`;
        } else {
          badge.className = "text-[10px] px-1.5 py-0.5 rounded font-sans font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20 inline-flex items-center gap-1";
          badge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span>ยังไม่ผูก`;
        }
      }
    }
    if (data.lan_ip) {
      window.serverLanIp = data.lan_ip;
      const ipEl = document.getElementById('ipBadgeText');
      if (ipEl) ipEl.innerText = `${data.lan_ip}:8000`;
    }
  } catch (e) {
    console.error("Failed to load user info:", e);
  }
}

function copyIpLink() {
  const ip = window.serverLanIp || window.location.hostname || '127.0.0.1';
  const port = window.location.port || '8000';
  const link = `http://${ip}:${port}`;
  copyText(link, document.getElementById('ipBadge'));
}

async function fetchEmroUrls() {
  const sel = document.getElementById('emroServerSelect');
  if (!sel) return;
  try {
    const res = await fetch('/api/emro-url');
    if (!res.ok) return;
    const data = await res.json();
    const opts = Array.isArray(data.options) ? data.options : [];
    if (!opts.length) return;
    sel.innerHTML = opts.map(o =>
      `<option value="${escapeHtml(o.url)}" class="bg-[#111113] text-zinc-200">${escapeHtml(o.host)}</option>`
    ).join('');
    if (data.active_url) sel.value = data.active_url;
  } catch (e) {
    console.error("Failed to load eMRO URLs:", e);
  }
}

async function switchEmroServer(url) {
  if (!url) return;
  const sel = document.getElementById('emroServerSelect');
  if (sel) sel.disabled = true;
  try {
    const res = await fetch('/api/emro-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      if (sel && data.active_url) sel.value = data.active_url;
      showCopyToast(data.message || `เปลี่ยนเว็บ eMRO เป็น ${data.active_url}`);
    } else {
      alert('ไม่สามารถเปลี่ยนเว็บ eMRO ได้: ' + (data.error || 'Unknown error'));
      await fetchEmroUrls();
    }
  } catch (e) {
    alert('Network Error: ' + e);
    await fetchEmroUrls();
  } finally {
    if (sel) sel.disabled = false;
  }
}

async function resetWorkerBrowser() {
  const btn = document.getElementById('resetBrowserBtn');
  const icon = document.getElementById('resetBrowserIcon');
  if (btn) btn.disabled = true;
  if (icon) icon.classList.add('fa-spin');
  try {
    const res = await fetch('/api/reset-worker', { method: 'POST' });
    const data = await res.json();
    if (res.ok && data.success) {
      showCopyToast('รีเซ็ต Browser Session แล้ว');
      await checkBatchStatus();
    } else {
      alert('ไม่สามารถรีเซ็ต Browser ได้: ' + (data.error || data.message || 'Unknown error'));
    }
  } catch (e) {
    alert('Network Error: ' + e);
  } finally {
    if (btn) btn.disabled = false;
    if (icon) icon.classList.remove('fa-spin');
  }
}

function switchTab(tab) {
  ['batch', 'single', 'results', 'history', 'master', 'inventory'].forEach(t => {
    const el = document.getElementById(`tab-${t}`);
    if (el) {
      el.classList.add('hidden');
      el.classList.remove('tab-panel-active');
    }
    const btn = document.getElementById(`tabBtn-${t}`);
    if (btn) {
      btn.className = "tab-btn px-3 py-2.5 border-b-2 border-transparent text-zinc-400 hover:text-zinc-200 hover:border-zinc-700 text-xs sm:text-[13px] font-medium flex items-center gap-2 whitespace-nowrap flex-shrink-0 transition cursor-pointer";
    }
  });
  const activeEl = document.getElementById(`tab-${tab}`);
  if (activeEl) {
    activeEl.classList.remove('hidden');
    activeEl.classList.add('tab-panel-active');
  }
  const activeBtn = document.getElementById(`tabBtn-${tab}`);
  if (activeBtn) {
    activeBtn.className = "tab-btn px-3 py-2.5 border-b-2 border-rose-500 text-white text-xs sm:text-[13px] font-medium flex items-center gap-2 whitespace-nowrap flex-shrink-0 transition cursor-pointer";
  }

  if (tab === 'history') {
    fetchHistoryLogs();
  } else if (tab === 'inventory') {
    pollInvStatus();
    if (typeof invCurrentSubTab !== 'undefined' && invCurrentSubTab === 'tx') {
      loadInvTransactions(invCurrentDays);
      loadInvChanges(invCurrentDays || 7);
    } else {
      runInvSearch();
    }
  }
}

function updateSegmentedButtons(btnCard, btnTable, mode) {
  const activeCls = "px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition bg-zinc-800 text-white cursor-pointer";
  const inactiveCls = "px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition text-zinc-400 hover:text-zinc-200 cursor-pointer";
  if (btnCard) btnCard.className = (mode === 'card') ? activeCls : inactiveCls;
  if (btnTable) btnTable.className = (mode === 'table') ? activeCls : inactiveCls;
}

async function copyText(text, btnElement = null) {
  if (!text || text === '-' || text === 'None') return;
  text = String(text).trim();

  let target = btnElement;
  if (!target && typeof window !== 'undefined' && window.event) {
    target = window.event.currentTarget || window.event.target;
    if (target && target.closest) {
      target = target.closest('button') || target.closest('span') || target;
    }
  }

  let copied = false;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (e) {
      console.warn('navigator.clipboard failed:', e);
    }
  }

  if (!copied) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '-9999px';
      ta.style.opacity = '0';
      ta.setAttribute('readonly', '');
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, 99999);
      copied = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (err) {
      console.warn('execCommand copy failed:', err);
    }
  }

  if (!copied) {
    window.prompt('กด Ctrl+C เพื่อคัดลอก:', text);
    copied = true;
  }

  if (target) {
    if (!target.dataset.origHtml) {
      target.dataset.origHtml = target.innerHTML;
      target.dataset.origClass = target.className;
    }
    const origHtml = target.dataset.origHtml;
    const origClasses = target.dataset.origClass;
    const hasLabel = target.textContent && target.textContent.trim().length > 1;
    target.innerHTML = hasLabel
      ? `<i class="fa-solid fa-check text-emerald-400"></i> คัดลอกแล้ว`
      : `<i class="fa-solid fa-check text-emerald-400"></i>`;

    clearTimeout(target._copyResetTimer);
    target._copyResetTimer = setTimeout(() => {
      target.innerHTML = origHtml;
      target.className = origClasses;
    }, 1600);
  }

  showCopyToast(text);
}

function showCopyToast(text) {
  let toast = document.getElementById('globalCopyToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'globalCopyToast';
    toast.className = 'fixed bottom-5 right-5 z-50 bg-[#141416]/95 border border-zinc-700/80 text-zinc-100 text-xs px-3.5 py-2.5 rounded-xl shadow-[0_16px_40px_rgba(0,0,0,0.65)] backdrop-blur-md flex items-center gap-2 transition-all duration-200 opacity-0 translate-y-2 pointer-events-none';
    document.body.appendChild(toast);
  }

  const display = text.length > 40 ? text.substring(0, 37) + '...' : text;
  toast.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-400 text-xs"></i> <span class="font-mono text-white">${escapeHtml(display)}</span>`;

  toast.classList.remove('opacity-0', 'translate-y-2', 'pointer-events-none');
  toast.classList.add('opacity-100', 'translate-y-0');

  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    toast.classList.remove('opacity-100', 'translate-y-0');
    toast.classList.add('opacity-0', 'translate-y-2', 'pointer-events-none');
  }, 2000);
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegex(string) {
  return String(string || '').replace(/[/\-\\^$*+?.()|[\]{}]/g, '\\$&');
}

function highlightMatch(text, query) {
  if (!query || !text) return escapeHtml(text || '');
  const escaped = escapeHtml(text);
  const qEsc = escapeRegex(query);
  const regex = new RegExp(`(${qEsc})`, 'gi');
  return escaped.replace(regex, '<span class="text-white underline decoration-rose-400 underline-offset-2 font-semibold bg-rose-500/20 px-0.5 rounded">$1</span>');
}
