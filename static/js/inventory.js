// Unified Inventory Search & Transaction History (/api/inv/*)

let invPinRequired = false;
let invCurrentStatus = 'all';
let invCurrentSubTab = 'search';
let invSearchTimer = null;
let invCurrentSortBy = 'pn';
let invCurrentSortDir = 'asc';
let invLastSearchItems = [];
let invCurrentDays = 0;
let invCurrentTxType = 'all';
let invCurrentTxSortBy = 'tx_datetime';
let invCurrentTxSortDir = 'desc';
let invTxSearchTimer = null;
let invLastTxItems = [];
let invWasRunning = false;

function showInvBanner(message, type = 'info') {
  const banner = document.getElementById('invStatusBanner');
  const icon = document.getElementById('invStatusBannerIcon');
  const text = document.getElementById('invStatusBannerText');
  if (!banner || !icon || !text) return;

  const styles = {
    info: 'rounded-xl border border-zinc-700/80 bg-zinc-900/90 text-zinc-200 px-4 py-3 text-xs flex items-start justify-between gap-3',
    success: 'rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 px-4 py-3 text-xs flex items-start justify-between gap-3',
    warning: 'rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300 px-4 py-3 text-xs flex items-start justify-between gap-3',
    error: 'rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 px-4 py-3 text-xs flex items-start justify-between gap-3',
  };
  const icons = {
    info: 'fa-solid fa-circle-info mt-0.5 flex-shrink-0 text-zinc-400',
    success: 'fa-solid fa-circle-check mt-0.5 flex-shrink-0 text-emerald-400',
    warning: 'fa-solid fa-triangle-exclamation mt-0.5 flex-shrink-0 text-amber-400',
    error: 'fa-solid fa-circle-exclamation mt-0.5 flex-shrink-0 text-rose-400',
  };

  banner.className = styles[type] || styles.info;
  icon.className = icons[type] || icons.info;
  text.innerText = message;
  banner.classList.remove('hidden');
}

function hideInvBanner() {
  const banner = document.getElementById('invStatusBanner');
  if (banner) banner.classList.add('hidden');
}

function fmtInvNum(v) {
  const n = Number(v || 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.00$/, '');
}

function switchInvSubTab(tab) {
  invCurrentSubTab = tab;
  const searchEl = document.getElementById('invSub-search');
  const txEl = document.getElementById('invSub-tx');
  const btnSearch = document.getElementById('invSubBtn-search');
  const btnTx = document.getElementById('invSubBtn-tx');

  if (searchEl) searchEl.classList.toggle('hidden', tab !== 'search');
  if (txEl) txEl.classList.toggle('hidden', tab !== 'tx');

  if (btnSearch) {
    btnSearch.className = tab === 'search'
      ? 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 text-zinc-950 transition flex items-center gap-1.5 cursor-pointer'
      : 'px-3 py-1.5 rounded-lg text-xs font-medium bg-[#111113] hover:bg-zinc-800 text-zinc-300 border border-zinc-800 transition flex items-center gap-1.5 cursor-pointer';
  }
  if (btnTx) {
    btnTx.className = tab === 'tx'
      ? 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 text-zinc-950 transition flex items-center gap-1.5 cursor-pointer'
      : 'px-3 py-1.5 rounded-lg text-xs font-medium bg-[#111113] hover:bg-zinc-800 text-zinc-300 border border-zinc-800 transition flex items-center gap-1.5 cursor-pointer';
  }

  if (tab === 'tx') {
    loadInvTransactions(invCurrentDays);
    loadInvChanges(invCurrentDays || 7);
  } else {
    runInvSearch();
  }
}

function setInvStockViewMode(mode) {
  invStockViewMode = mode;
  const cards = document.getElementById('invStockCardsView');
  const tableWrapper = document.getElementById('invStockTableWrapper');
  const btnCard = document.getElementById('btnInvStockViewCard');
  const btnTable = document.getElementById('btnInvStockViewTable');
  if (cards) cards.classList.toggle('hidden', mode !== 'card');
  if (tableWrapper) tableWrapper.classList.toggle('hidden', mode !== 'table');
  updateSegmentedButtons(btnCard, btnTable, mode);
}

function setInvTxViewMode(mode) {
  invTxViewMode = mode;
  const cards = document.getElementById('invTxCardsView');
  const tableWrapper = document.getElementById('invTxTableWrapper');
  const btnCard = document.getElementById('btnInvTxViewCard');
  const btnTable = document.getElementById('btnInvTxViewTable');
  if (cards) cards.classList.toggle('hidden', mode !== 'card');
  if (tableWrapper) tableWrapper.classList.toggle('hidden', mode !== 'table');
  updateSegmentedButtons(btnCard, btnTable, mode);
}

function setInvStatusFilter(st) {
  invCurrentStatus = st;
  ['all', 'in', 'out'].forEach(s => {
    const b = document.getElementById(`invFilter-${s}`);
    if (!b) return;
    b.className = s === st
      ? 'px-3 py-1 rounded-md text-xs font-semibold bg-zinc-100 text-zinc-950 transition flex items-center gap-1.5 cursor-pointer'
      : 'px-3 py-1 rounded-md text-xs font-medium text-zinc-400 hover:text-zinc-200 transition flex items-center gap-1.5 cursor-pointer';
  });
  if (invCurrentSubTab !== 'search') switchInvSubTab('search');
  runInvSearch();
}

function onInvSearchInput() {
  const inp = document.getElementById('invStockSearchInput');
  const clearBtn = document.getElementById('invClearStockSearchBtn');
  const val = inp ? inp.value : '';
  if (clearBtn) clearBtn.classList.toggle('hidden', !val);
  clearTimeout(invSearchTimer);
  invSearchTimer = setTimeout(runInvSearch, 180);
}

function clearInvSearch() {
  const inp = document.getElementById('invStockSearchInput');
  const clearBtn = document.getElementById('invClearStockSearchBtn');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  if (clearBtn) clearBtn.classList.add('hidden');
  runInvSearch();
}

function toggleInvSort(field) {
  if (invCurrentSortBy === field) {
    invCurrentSortDir = invCurrentSortDir === 'asc' ? 'desc' : 'asc';
  } else {
    invCurrentSortBy = field;
    invCurrentSortDir = (field === 'avbl') ? 'desc' : 'asc';
  }
  updateInvSortUI();
  sortAndRenderInvClient();
}

function setInvSort(field, dir) {
  invCurrentSortBy = field;
  invCurrentSortDir = dir;
  updateInvSortUI();
  sortAndRenderInvClient();
}

function updateInvSortUI() {
  const labels = {
    pn: { asc: 'A→Z ▲', desc: 'Z→A ▼' },
    description: { asc: 'A→Z ▲', desc: 'Z→A ▼' },
    bin: { asc: 'A→Z ▲', desc: 'Z→A ▼' },
    avbl: { asc: 'น้อย→มาก ▲', desc: 'มาก→น้อย ▼' },
    status: { asc: 'หมด→มี ▲', desc: 'มี→หมด ▼' },
  };
  ['pn', 'description', 'bin', 'avbl', 'status'].forEach(f => {
    const badge = document.getElementById(`invSortBadge-${f}`);
    if (!badge) return;
    if (f === invCurrentSortBy) {
      badge.innerText = labels[f][invCurrentSortDir];
      badge.className = 'px-1.5 py-0.5 rounded text-[10px] font-mono bg-rose-600 text-white';
    } else {
      badge.innerText = '⇅';
      badge.className = 'px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-800 text-zinc-400';
    }
  });

  document.querySelectorAll('.inv-qsort-btn').forEach(btn => {
    btn.className = 'inv-qsort-btn px-2.5 py-1 rounded-lg border border-zinc-800 bg-[#09090B] text-zinc-300 hover:border-zinc-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer transition';
  });
  const activeQuick = document.getElementById(`invQsort-${invCurrentSortBy}-${invCurrentSortDir}`);
  if (activeQuick) {
    activeQuick.className = 'inv-qsort-btn px-2.5 py-1 rounded-lg border border-rose-500/40 bg-rose-500/15 text-rose-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition';
  }
}

function invNatCompare(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
}

function sortAndRenderInvClient() {
  const dir = invCurrentSortDir === 'desc' ? -1 : 1;
  const sorted = [...invLastSearchItems].sort((a, b) => {
    let cmp = 0;
    if (invCurrentSortBy === 'avbl') {
      cmp = (Number(a.total_avbl || 0) - Number(b.total_avbl || 0)) * dir;
    } else if (invCurrentSortBy === 'bin') {
      const ab = (a.rows && a.rows[0] ? a.rows[0].bin : a.last_bin) || '';
      const bb = (b.rows && b.rows[0] ? b.rows[0].bin : b.last_bin) || '';
      cmp = invNatCompare(ab, bb) * dir;
    } else if (invCurrentSortBy === 'description') {
      cmp = invNatCompare(a.description, b.description) * dir;
    } else if (invCurrentSortBy === 'status') {
      const sa = a.status === 'IN_STOCK' ? 1 : 0;
      const sb = b.status === 'IN_STOCK' ? 1 : 0;
      cmp = (sa - sb) * dir;
    } else {
      cmp = invNatCompare(a.pn, b.pn) * dir;
    }
    return cmp !== 0 ? cmp : invNatCompare(a.pn, b.pn);
  });
  renderInvSearchResults(sorted);
}

async function runInvSearch() {
  const inp = document.getElementById('invStockSearchInput');
  const q = inp ? inp.value.trim() : '';
  try {
    const res = await fetch(`/api/inv/search?q=${encodeURIComponent(q)}&status=${invCurrentStatus}&sort_by=${invCurrentSortBy}&sort_dir=${invCurrentSortDir}&limit=2000`);
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (res.status === 404) {
      showInvBanner('ไม่พบ API /api/inv/search — กรุณาปิดและเปิด start_gse_app.bat ใหม่เพื่อโหลดระบบ Inventory', 'warning');
      return;
    }
    const data = await res.json();
    const cntEl = document.getElementById('invResultCount');
    if (cntEl) cntEl.innerText = data.total ?? 0;
    invLastSearchItems = data.items || [];
    updateInvSortUI();
    sortAndRenderInvClient();
  } catch (err) {
    console.error('runInvSearch error:', err);
  }
}

function renderInvSearchResults(items) {
  const tbody = document.getElementById('invStockTableBody');
  const cardsView = document.getElementById('invStockCardsView');

  if (!items.length) {
    const emptyMsg = 'ไม่พบรายการอะไหล่ที่ตรงกับเงื่อนไข (หากเพิ่งติดตั้งระบบ กด "Refresh ตอนนี้" เพื่อดึงข้อมูลจาก eMRO)';
    if (tbody) tbody.innerHTML = `<tr><td colspan="6" class="p-10 text-center text-zinc-500 text-xs">${emptyMsg}</td></tr>`;
    if (cardsView) cardsView.innerHTML = `<div class="col-span-full p-8 text-center text-zinc-500 bg-[#111113] rounded-xl border border-dashed border-zinc-800 text-xs">${emptyMsg}</div>`;
    return;
  }

  if (tbody) {
    tbody.innerHTML = items.map(g => {
      const isIn = g.status === 'IN_STOCK';
      const statusBadge = isIn
        ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> มีของ</span>`
        : `<div class="space-y-1 text-center"><span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20"><span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span> หมด (0)</span><div class="text-[10px] text-rose-400/80 font-mono">หมดตั้งแต่: ${escapeHtml(g.out_since || '-')}</div></div>`;

      const binHtml = isIn
        ? (g.rows || []).map(r => `
            <div class="flex flex-wrap items-center gap-1.5 py-0.5">
              <button type="button" data-copy="${escapeHtml(r.bin)}" onclick="copyText(this.dataset.copy, this)" title="คลิกเพื่อคัดลอก Bin"
                      class="px-2 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20 font-mono font-semibold text-[11px] cursor-pointer hover:bg-sky-500/20 transition">
                Bin: ${escapeHtml(r.bin || '-')}
              </button>
              ${r.batch ? `<span class="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-300 border border-zinc-800 font-mono text-[11px]">Batch: ${escapeHtml(r.batch)}</span>` : ''}
              ${r.sn ? `<button type="button" data-copy="${escapeHtml(r.sn)}" onclick="copyText(this.dataset.copy, this)" class="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono text-[11px] cursor-pointer">S/N: ${escapeHtml(r.sn)}</button>` : ''}
              ${(g.rows || []).length > 1 ? `<span class="text-emerald-400 font-mono font-semibold text-[11px]">(${fmtInvNum(r.avbl)} ${escapeHtml(r.uom || '')})</span>` : ''}
            </div>
          `).join('')
        : `<div class="font-mono text-xs"><span class="px-2 py-0.5 rounded bg-zinc-900 text-zinc-300 border border-zinc-800 text-[11px]">Bin ล่าสุด: ${escapeHtml(g.last_bin || '-')}</span></div>`;

      return `
        <tr class="hover:bg-zinc-900/60 transition align-top ${!isIn ? 'bg-rose-950/10' : ''}">
          <td class="p-3 whitespace-nowrap">
            <button type="button" data-copy="${escapeHtml(g.pn)}" onclick="copyText(this.dataset.copy, this)" title="คลิกเพื่อคัดลอก P/N"
                    class="font-mono font-semibold text-sm text-zinc-100 hover:text-rose-300 cursor-pointer transition inline-flex items-center gap-1.5 text-left">
              <span>${escapeHtml(g.pn)}</span>
              <i class="fa-regular fa-copy text-[10px] text-zinc-500"></i>
            </button>
            <div class="text-[10px] font-mono text-zinc-500 mt-0.5">${escapeHtml(g.location)}</div>
          </td>
          <td class="p-3 text-zinc-300 max-w-md whitespace-pre-line leading-relaxed text-xs">${escapeHtml(g.description || '-')}</td>
          <td class="p-3">${binHtml}</td>
          <td class="p-3 text-right whitespace-nowrap font-mono">
            <div class="text-sm font-bold ${isIn ? 'text-emerald-400' : 'text-rose-400'}">
              ${fmtInvNum(g.total_avbl)} <span class="text-xs font-normal text-zinc-500">${escapeHtml(g.uom || '')}</span>
            </div>
            ${g.total_rsvd > 0 ? `<div class="text-[11px] text-amber-400">Rsvd: ${fmtInvNum(g.total_rsvd)}</div>` : ''}
          </td>
          <td class="p-3 text-center whitespace-nowrap">${statusBadge}</td>
          <td class="p-3 text-center whitespace-nowrap">
            <button type="button" data-loc="${escapeHtml(g.location)}" data-pn="${escapeHtml(g.pn)}"
                    onclick="openInvItemHistoryModal(this.dataset.loc, this.dataset.pn)"
                    class="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 hover:text-white border border-zinc-800 hover:border-zinc-700 text-xs font-medium cursor-pointer transition">
              <i class="fa-solid fa-clock-rotate-left mr-1 text-rose-400"></i> ดูประวัติ
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  if (cardsView) {
    cardsView.innerHTML = items.map(g => {
      const isIn = g.status === 'IN_STOCK';
      const cardBorder = isIn ? 'border-zinc-800/80 bg-[#111113]' : 'border-rose-500/30 bg-rose-500/[0.06]';
      const statusBadge = isIn
        ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> มีของ</span>`
        : `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20"><span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span> หมด (0)</span>`;

      const bins = isIn
        ? (g.rows || []).map(r => `
            <div class="flex flex-wrap items-center gap-1">
              <button type="button" data-copy="${escapeHtml(r.bin)}" onclick="copyText(this.dataset.copy, this)"
                      class="px-2 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20 font-mono text-[11px] font-semibold cursor-pointer">
                Bin: ${escapeHtml(r.bin || '-')}
              </button>
              ${r.batch ? `<span class="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-300 border border-zinc-800 font-mono text-[10px]">Batch: ${escapeHtml(r.batch)}</span>` : ''}
              ${r.sn ? `<span class="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono text-[10px]">S/N: ${escapeHtml(r.sn)}</span>` : ''}
            </div>
          `).join('')
        : `<span class="px-2 py-0.5 rounded bg-zinc-900 text-zinc-300 border border-zinc-800 font-mono text-[11px]">Bin ล่าสุด: ${escapeHtml(g.last_bin || '-')}</span>`;

      return `
        <div class="rounded-xl border ${cardBorder} p-4 flex flex-col justify-between gap-3">
          <div class="space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <button type="button" data-copy="${escapeHtml(g.pn)}" onclick="copyText(this.dataset.copy, this)"
                        class="font-mono font-semibold text-sm text-zinc-100 hover:text-rose-300 cursor-pointer inline-flex items-center gap-1.5 text-left break-all">
                  <span>${escapeHtml(g.pn)}</span>
                  <i class="fa-regular fa-copy text-[10px] text-zinc-500 flex-shrink-0"></i>
                </button>
                <div class="text-[10px] font-mono text-zinc-500 mt-0.5">${escapeHtml(g.location)}</div>
              </div>
              <div class="text-right flex-shrink-0 space-y-1">
                ${statusBadge}
                <div class="font-mono text-sm font-bold ${isIn ? 'text-emerald-400' : 'text-rose-400'}">
                  ${fmtInvNum(g.total_avbl)} <span class="text-[11px] font-normal text-zinc-500">${escapeHtml(g.uom || '')}</span>
                </div>
              </div>
            </div>
            <p class="text-xs text-zinc-300 leading-relaxed line-clamp-2 border-t border-zinc-800/80 pt-2">${escapeHtml(g.description || '-')}</p>
            <div class="space-y-1">${bins}</div>
            ${!isIn && g.out_since ? `<div class="text-[10px] text-rose-400/80 font-mono">หมดตั้งแต่: ${escapeHtml(g.out_since)}</div>` : ''}
          </div>
          <button type="button" data-loc="${escapeHtml(g.location)}" data-pn="${escapeHtml(g.pn)}"
                  onclick="openInvItemHistoryModal(this.dataset.loc, this.dataset.pn)"
                  class="w-full py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 text-xs font-medium cursor-pointer transition flex items-center justify-center gap-1.5">
            <i class="fa-solid fa-clock-rotate-left text-rose-400 text-[11px]"></i> ดูประวัติ
          </button>
        </div>
      `;
    }).join('');
  }
}

// Transaction History (Sub-tab 2)
function onInvTxSearchInput() {
  const inp = document.getElementById('invTxSearchInput');
  const clearBtn = document.getElementById('invClearTxSearchBtn');
  const val = inp ? inp.value : '';
  if (clearBtn) clearBtn.classList.toggle('hidden', !val);
  clearTimeout(invTxSearchTimer);
  invTxSearchTimer = setTimeout(() => loadInvTransactions(invCurrentDays), 180);
}

function clearInvTxSearch() {
  const inp = document.getElementById('invTxSearchInput');
  const clearBtn = document.getElementById('invClearTxSearchBtn');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  if (clearBtn) clearBtn.classList.add('hidden');
  loadInvTransactions(invCurrentDays);
}

function setInvTxType(t) {
  invCurrentTxType = t;
  ['all', 'ISSUED', 'RECEIVING'].forEach(k => {
    const b = document.getElementById(`invTxType-${k}`);
    if (!b) return;
    b.className = k === t
      ? 'px-2.5 py-1 rounded-md text-xs font-semibold bg-zinc-100 text-zinc-950 cursor-pointer transition'
      : 'px-2.5 py-1 rounded-md text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer transition';
  });
  loadInvTransactions(invCurrentDays);
}

function toggleInvTxSort(field) {
  if (invCurrentTxSortBy === field) {
    invCurrentTxSortDir = invCurrentTxSortDir === 'desc' ? 'asc' : 'desc';
  } else {
    invCurrentTxSortBy = field;
    invCurrentTxSortDir = field === 'tx_datetime' || field === 'qty' ? 'desc' : 'asc';
  }
  ['tx_datetime', 'transaction_type', 'pn', 'qty', 'ac', 'issued_to'].forEach(f => {
    const el = document.getElementById(`invTxSort-${f}`);
    if (!el) return;
    if (f === invCurrentTxSortBy) {
      el.innerText = invCurrentTxSortDir === 'desc' ? '▼' : '▲';
      el.className = 'text-rose-400 font-mono';
    } else {
      el.innerText = '⇅';
      el.className = 'text-zinc-500 font-mono';
    }
  });
  loadInvTransactions(invCurrentDays);
}

function formatInvTxTypeBadge(txType) {
  const t = String(txType || '').toUpperCase();
  if (t.includes('ISSUED')) {
    return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20 whitespace-nowrap"><span class="w-1 h-1 rounded-full bg-rose-400"></span>${escapeHtml(txType)}</span>`;
  }
  if (t.includes('RECEIVING')) {
    return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 whitespace-nowrap"><span class="w-1 h-1 rounded-full bg-emerald-400"></span>${escapeHtml(txType)}</span>`;
  }
  if (t.includes('TRANSFER')) {
    return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-sky-500/10 text-sky-400 border border-sky-500/20 whitespace-nowrap"><span class="w-1 h-1 rounded-full bg-sky-400"></span>${escapeHtml(txType)}</span>`;
  }
  return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-zinc-800 text-zinc-300 border border-zinc-700 whitespace-nowrap">${escapeHtml(txType || '-')}</span>`;
}

async function loadInvTransactions(days = 0) {
  invCurrentDays = days;
  [0, 1, 3, 7, 30, 90].forEach(d => {
    const b = document.getElementById(`invChgDays-${d}`);
    if (!b) return;
    b.className = d === days
      ? 'px-2.5 py-1 rounded-md text-xs font-semibold bg-zinc-100 text-zinc-950 cursor-pointer transition'
      : 'px-2.5 py-1 rounded-md text-xs font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer transition';
  });
  const inp = document.getElementById('invTxSearchInput');
  const q = (inp ? inp.value : '').trim();
  const url = `/api/inv/transactions?q=${encodeURIComponent(q)}&tx_type=${encodeURIComponent(invCurrentTxType)}&days=${days}&sort_by=${invCurrentTxSortBy}&sort_dir=${invCurrentTxSortDir}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    const items = data.items || [];
    invLastTxItems = items;
    const cntEl = document.getElementById('invTxResultCount');
    if (cntEl) cntEl.innerText = data.total ?? items.length;
    renderInvTxResults(items);
  } catch (err) {
    console.error('loadInvTransactions error:', err);
  }
}

function renderInvTxResults(items) {
  const tbody = document.getElementById('invTxTableBody');
  const cardsView = document.getElementById('invTxCardsView');

  if (!items.length) {
    const emptyMsg = 'ยังไม่มีรายการประวัติการตัดของที่ตรงกับเงื่อนไข';
    if (tbody) tbody.innerHTML = `<tr><td colspan="8" class="p-10 text-center text-zinc-500 text-xs">${emptyMsg}</td></tr>`;
    if (cardsView) cardsView.innerHTML = `<div class="col-span-full p-8 text-center text-zinc-500 bg-[#111113] rounded-xl border border-dashed border-zinc-800 text-xs">${emptyMsg}</div>`;
    return;
  }

  if (tbody) {
    tbody.innerHTML = items.map(r => {
      const isIssue = String(r.transaction_type || '').toUpperCase().includes('ISSUED');
      const qtyColor = isIssue ? 'text-rose-400' : 'text-emerald-400';
      const qtyPrefix = isIssue ? '-' : '+';
      const issuedStr = (r.issued_to || r.issued_to_name)
        ? `<div class="font-medium text-zinc-200">${escapeHtml(r.issued_to_name || '-')}</div><div class="text-[11px] font-mono text-zinc-500">${escapeHtml(r.issued_to || '')}</div>`
        : `<span class="text-zinc-500">-</span>`;
      const createdStr = (r.created_by || r.created_name)
        ? `<div class="text-zinc-200">${escapeHtml(r.created_name || '-')}</div><div class="text-[11px] font-mono text-zinc-500">${escapeHtml(r.created_by || '')}</div>`
        : `<span class="text-zinc-500">-</span>`;

      return `
        <tr class="hover:bg-zinc-900/60 transition align-top">
          <td class="p-3 font-mono text-zinc-400 whitespace-nowrap">${escapeHtml(r.created_date || r.tx_datetime || '-')}</td>
          <td class="p-3 whitespace-nowrap">${formatInvTxTypeBadge(r.transaction_type)}</td>
          <td class="p-3">
            <button type="button" data-copy="${escapeHtml(r.pn)}" onclick="copyText(this.dataset.copy, this)"
                    class="font-mono font-semibold text-zinc-100 hover:text-rose-300 cursor-pointer inline-flex items-center gap-1.5 text-left">
              <span>${escapeHtml(r.pn)}</span>
              <i class="fa-regular fa-copy text-[10px] text-zinc-500"></i>
            </button>
            <div class="text-zinc-400 text-[11px] max-w-xs truncate mt-0.5">${escapeHtml(r.description || '-')}</div>
          </td>
          <td class="p-3 text-right font-mono whitespace-nowrap">
            <span class="text-sm font-bold ${qtyColor}">${qtyPrefix}${fmtInvNum(r.qty)}</span>
            <span class="text-[11px] text-zinc-500">${escapeHtml(r.uom || '')}</span>
          </td>
          <td class="p-3 whitespace-nowrap font-mono">
            ${r.ac && r.ac !== '-' ? `<div class="text-rose-300 font-semibold"><i class="fa-solid fa-truck-pickup mr-1 text-[10px]"></i>${escapeHtml(r.ac)}</div>` : '<div class="text-zinc-500">-</div>'}
            ${r.wo_so && r.wo_so !== '-' ? `<div class="text-[11px] text-sky-400">W/O: <button type="button" data-copy="${escapeHtml(r.wo_so)}" onclick="copyText(this.dataset.copy, this)" class="cursor-pointer hover:underline">${escapeHtml(r.wo_so)}</button></div>` : ''}
          </td>
          <td class="p-3 whitespace-nowrap">${issuedStr}</td>
          <td class="p-3 whitespace-nowrap">${createdStr}</td>
          <td class="p-3 font-mono text-[11px] text-zinc-400 whitespace-nowrap">
            <div>Bin: <span class="text-sky-400 font-semibold">${escapeHtml(r.bin || '-')}</span> ${r.batch && r.batch !== '-' ? `(Batch: ${escapeHtml(r.batch)})` : ''}</div>
            <div class="text-zinc-500">Tx#: <button type="button" data-copy="${escapeHtml(r.transaction_no)}" onclick="copyText(this.dataset.copy, this)" class="cursor-pointer hover:text-zinc-200">${escapeHtml(r.transaction_no)}</button></div>
          </td>
        </tr>
      `;
    }).join('');
  }

  if (cardsView) {
    cardsView.innerHTML = items.map(r => {
      const isIssue = String(r.transaction_type || '').toUpperCase().includes('ISSUED');
      const qtyColor = isIssue ? 'text-rose-400' : 'text-emerald-400';
      const qtyPrefix = isIssue ? '-' : '+';
      return `
        <div class="rounded-xl border border-zinc-800/80 bg-[#111113] p-4 space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div class="space-y-1 min-w-0">
              ${formatInvTxTypeBadge(r.transaction_type)}
              <div class="text-[11px] font-mono text-zinc-400">${escapeHtml(r.created_date || r.tx_datetime || '-')}</div>
            </div>
            <div class="font-mono text-right flex-shrink-0">
              <div class="text-base font-bold ${qtyColor}">${qtyPrefix}${fmtInvNum(r.qty)} <span class="text-xs font-normal text-zinc-500">${escapeHtml(r.uom || '')}</span></div>
              <div class="text-[10px] text-zinc-500">Tx#: ${escapeHtml(r.transaction_no || '-')}</div>
            </div>
          </div>
          <div class="border-t border-zinc-800/80 pt-2">
            <button type="button" data-copy="${escapeHtml(r.pn)}" onclick="copyText(this.dataset.copy, this)"
                    class="font-mono font-semibold text-sm text-zinc-100 hover:text-rose-300 cursor-pointer inline-flex items-center gap-1.5 text-left break-all">
              <span>${escapeHtml(r.pn)}</span>
              <i class="fa-regular fa-copy text-[10px] text-zinc-500"></i>
            </button>
            <div class="text-xs text-zinc-400 truncate mt-0.5">${escapeHtml(r.description || '-')}</div>
          </div>
          <div class="border-t border-zinc-800/80 pt-2 grid grid-cols-2 gap-1.5 text-[11px]">
            <div class="font-mono"><span class="text-zinc-500 font-sans">GSE: </span><span class="text-rose-300 font-semibold">${escapeHtml(r.ac || '-')}</span></div>
            <div class="font-mono text-right"><span class="text-zinc-500 font-sans">W/O: </span><span class="text-sky-400">${escapeHtml(r.wo_so || '-')}</span></div>
            <div class="truncate"><span class="text-zinc-500">เบิก: </span><span class="text-zinc-200">${escapeHtml(r.issued_to_name || r.issued_to || '-')}</span></div>
            <div class="truncate text-right font-mono"><span class="text-zinc-500 font-sans">Bin: </span><span class="text-sky-300">${escapeHtml(r.bin || '-')}</span></div>
          </div>
        </div>
      `;
    }).join('');
  }
}

function downloadInvTxExcel() {
  const q = (document.getElementById('invTxSearchInput')?.value || '').trim();
  window.location.href = `/api/inv/export-transactions.xlsx?q=${encodeURIComponent(q)}&tx_type=${encodeURIComponent(invCurrentTxType)}&days=${invCurrentDays}&sort_by=${invCurrentTxSortBy}&sort_dir=${invCurrentTxSortDir}`;
}

async function loadInvChanges(days = 7) {
  try {
    const res = await fetch(`/api/inv/changes?days=${days || 7}`);
    if (!res.ok) return;
    const data = await res.json();
    const tbody = document.getElementById('invChangesTableBody');
    if (!tbody) return;
    const items = data.items || [];
    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-zinc-500">ยังไม่มีการเปลี่ยนแปลงจำนวนอะไหล่จากการเปรียบเทียบ Snapshot</td></tr>`;
      return;
    }

    tbody.innerHTML = items.map(c => {
      let badge = '';
      if (c.event === 'OUT') {
        badge = `<span class="px-2 py-0.5 rounded text-[11px] font-medium bg-rose-500/10 text-rose-400 border border-rose-500/20">ของหมด</span>`;
      } else if (c.event === 'NEW') {
        badge = `<span class="px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">รายการเข้าใหม่</span>`;
      } else if (c.event === 'BACK') {
        badge = `<span class="px-2 py-0.5 rounded text-[11px] font-medium bg-sky-500/10 text-sky-400 border border-sky-500/20">ของเข้าสต็อก</span>`;
      } else {
        const diff = Number(c.new_value || 0) - Number(c.old_value || 0);
        badge = diff < 0
          ? `<span class="px-2 py-0.5 rounded text-[11px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">เบิกออก (${diff})</span>`
          : `<span class="px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">รับเพิ่ม (+${diff})</span>`;
      }
      return `
        <tr class="hover:bg-zinc-900/50 transition">
          <td class="p-3 font-mono text-zinc-400 whitespace-nowrap">${escapeHtml(c.changed_at)}</td>
          <td class="p-3 whitespace-nowrap">${badge}</td>
          <td class="p-3 font-mono font-semibold text-zinc-100 whitespace-nowrap">
            <button type="button" data-copy="${escapeHtml(c.pn)}" onclick="copyText(this.dataset.copy, this)" class="cursor-pointer hover:text-rose-300">${escapeHtml(c.pn)}</button>
          </td>
          <td class="p-3 text-zinc-300 max-w-md truncate">${escapeHtml(c.description || '-')}</td>
          <td class="p-3 font-mono text-zinc-400 whitespace-nowrap">Bin: ${escapeHtml(c.bin || '-')} ${c.batch ? `(Batch: ${escapeHtml(c.batch)})` : ''}</td>
          <td class="p-3 text-right font-mono whitespace-nowrap">
            <span class="text-zinc-500">${escapeHtml(c.old_value || '0')}</span>
            <i class="fa-solid fa-arrow-right mx-1.5 text-zinc-600 text-[10px]"></i>
            <span class="font-bold text-zinc-100">${escapeHtml(c.new_value || '0')}</span>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    console.error('loadInvChanges error:', err);
  }
}

async function openInvItemHistoryModal(location, pn) {
  const pnEl = document.getElementById('invHistModalPn');
  const modal = document.getElementById('invItemHistoryModal');
  const body = document.getElementById('invHistModalBody');
  if (pnEl) pnEl.innerText = pn;
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
  if (body) body.innerHTML = `<div class="p-6 text-center text-zinc-400"><i class="fa-solid fa-spinner fa-spin mr-1.5"></i> กำลังโหลดประวัติ...</div>`;

  try {
    const res = await fetch(`/api/inv/item-history?location=${encodeURIComponent(location)}&pn=${encodeURIComponent(pn)}`);
    const data = await res.json();
    const txs = data.transactions || [];
    const items = data.items || [];

    if (!txs.length && !items.length) {
      if (body) body.innerHTML = `<div class="p-6 text-center text-zinc-500">ยังไม่มีประวัติการตัดของหรือการเปลี่ยนแปลงของ P/N นี้</div>`;
      return;
    }

    let html = `
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-semibold text-rose-400 flex items-center gap-1.5">
            <i class="fa-solid fa-file-invoice"></i>
            <span>ประวัติการตัดของจาก eMRO (Inventory Transaction History)</span>
          </h3>
          <span class="font-mono text-[11px] text-zinc-500">${txs.length} รายการ</span>
        </div>
    `;
    if (!txs.length) {
      html += `<div class="py-6 text-center text-zinc-500 border-t border-zinc-800/70">ยังไม่มีรายการตัดเบิกใน eMRO</div>`;
    } else {
      html += `<div class="divide-y divide-zinc-800/70 border-t border-zinc-800/70">` + txs.map(r => {
        const isIssue = String(r.transaction_type || '').toUpperCase().includes('ISSUED');
        const qtyColor = isIssue ? 'text-rose-400' : 'text-emerald-400';
        const qtyPrefix = isIssue ? '-' : '+';
        return `
          <div class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                ${formatInvTxTypeBadge(r.transaction_type)}
                <span class="font-mono text-zinc-200 font-semibold text-xs">${escapeHtml(r.created_date || r.tx_datetime)}</span>
                <span class="font-mono text-[11px] text-zinc-500">Tx#: ${escapeHtml(r.transaction_no)}</span>
              </div>
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-400">
                <span>Bin: <b class="font-mono text-sky-400">${escapeHtml(r.bin || '-')}</b> ${r.batch && r.batch !== '-' ? `(Batch: ${escapeHtml(r.batch)})` : ''}</span>
                ${r.ac && r.ac !== '-' ? `<span>รถ GSE: <b class="font-mono text-rose-300">${escapeHtml(r.ac)}</b></span>` : ''}
                ${r.wo_so && r.wo_so !== '-' ? `<span>W/O: <b class="font-mono text-sky-400">${escapeHtml(r.wo_so)}</b></span>` : ''}
              </div>
              <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-500">
                ${(r.issued_to || r.issued_to_name) ? `<span>ผู้เบิก: <b class="text-zinc-200">${escapeHtml(r.issued_to_name || '')}</b> (${escapeHtml(r.issued_to || '-')})</span>` : ''}
                ${(r.created_by || r.created_name) ? `<span>ผู้ตัดจ่าย: <b class="text-zinc-200">${escapeHtml(r.created_name || '')}</b> (${escapeHtml(r.created_by || '-')})</span>` : ''}
              </div>
            </div>
            <div class="font-mono text-right whitespace-nowrap">
              <div class="text-base font-bold ${qtyColor}">${qtyPrefix}${fmtInvNum(r.qty)} <span class="text-xs font-normal text-zinc-500">${escapeHtml(r.uom || '')}</span></div>
            </div>
          </div>
        `;
      }).join('') + `</div>`;
    }
    html += `</div>`;

    if (items.length) {
      html += `
        <div class="space-y-2 pt-3 border-t border-zinc-800/80">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
              <i class="fa-solid fa-chart-simple text-sky-400"></i>
              <span>ประวัติการเปลี่ยนแปลงยอดคงเหลือ (Snapshot Diff)</span>
            </h3>
            <span class="font-mono text-[11px] text-zinc-500">${items.length} รายการ</span>
          </div>
          <div class="divide-y divide-zinc-800/70 border-t border-zinc-800/70">
            ${items.map(c => `
              <div class="py-3 flex items-center justify-between gap-2">
                <div>
                  <div class="font-mono text-zinc-500 text-[11px]">${escapeHtml(c.changed_at)} • Bin: ${escapeHtml(c.bin || '-')} ${c.batch ? `• Batch: ${escapeHtml(c.batch)}` : ''}</div>
                  <div class="text-zinc-200 mt-0.5 font-semibold">${escapeHtml(c.event)} (${escapeHtml(c.field || 'avbl')})</div>
                </div>
                <div class="font-mono text-sm">
                  <span class="text-zinc-500">${escapeHtml(c.old_value || '0')}</span>
                  <i class="fa-solid fa-arrow-right mx-1 text-zinc-600 text-xs"></i>
                  <span class="font-bold text-emerald-400">${escapeHtml(c.new_value || '0')}</span>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    if (body) body.innerHTML = html;
  } catch (err) {
    if (body) body.innerHTML = `<div class="p-6 text-center text-rose-400">เกิดข้อผิดพลาดในการโหลดประวัติ: ${escapeHtml(err)}</div>`;
  }
}

function closeInvHistoryModal() {
  const modal = document.getElementById('invItemHistoryModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

function openInvPinModal() {
  if (!invPinRequired) {
    triggerInvRefresh('');
    return;
  }
  const errEl = document.getElementById('invPinError');
  const inp = document.getElementById('invPinInput');
  const modal = document.getElementById('invPinModal');
  if (errEl) errEl.classList.add('hidden');
  if (inp) inp.value = '';
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
  setTimeout(() => { if (inp) inp.focus(); }, 50);
}

function closeInvPinModal() {
  const modal = document.getElementById('invPinModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

async function submitInvRefreshPin() {
  const inp = document.getElementById('invPinInput');
  const pin = inp ? inp.value.trim() : '';
  await triggerInvRefresh(pin);
}

async function triggerInvRefresh(pin) {
  try {
    const res = await fetch('/api/inv/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      if (invPinRequired) {
        const errEl = document.getElementById('invPinError');
        if (errEl) {
          errEl.innerText = data.error || 'เกิดข้อผิดพลาด';
          errEl.classList.remove('hidden');
        }
      } else {
        showInvBanner(data.error || 'ไม่สามารถเริ่มดึงข้อมูลได้', 'error');
      }
      return;
    }
    closeInvPinModal();
    hideInvBanner();
    const running = await pollInvStatus();
    if (typeof scheduleInvPoll === 'function') scheduleInvPoll(running);
  } catch (err) {
    showInvBanner(`เกิดข้อผิดพลาด: ${err}`, 'error');
  }
}

function downloadInvExcel() {
  if (invCurrentSubTab === 'tx') {
    downloadInvTxExcel();
    return;
  }
  const inp = document.getElementById('invStockSearchInput');
  const q = (inp ? inp.value : '').trim();
  window.location.href = `/api/inv/export.xlsx?q=${encodeURIComponent(q)}&status=${invCurrentStatus}&sort_by=${invCurrentSortBy}&sort_dir=${invCurrentSortDir}`;
}

async function pollInvStatus() {
  try {
    const res = await fetch('/api/inv/status');
    if (!res.ok) return false;
    const data = await res.json();
    invPinRequired = !!data.pin_required;

    if (Array.isArray(data.locations) && data.locations.length) {
      const locText = document.getElementById('invLocationBadgeText');
      if (locText) locText.innerText = data.locations.join(', ');
    }
    const metaEl = document.getElementById('invSyncMeta');
    if (metaEl && data.sync_interval) {
      metaEl.innerText = `ค้นหา Part No / Description / Bin / S/N และประวัติการตัดเบิก • ซิงก์อัตโนมัติทุก ${data.sync_interval} นาที (${data.sync_hours || '06:00–22:00'})`;
    }

    const counts = data.counts || {};
    const navBadge = document.getElementById('inventoryTotalBadge');
    if (navBadge) navBadge.innerText = counts.in_pns ?? counts.all_pns ?? 0;

    const inPnsEl = document.getElementById('invStatInPns');
    const inRowsEl = document.getElementById('invStatInRows');
    const outPnsEl = document.getElementById('invStatOutPns');
    const todayTxEl = document.getElementById('invStatTodayTx');
    const totalTxEl = document.getElementById('invStatTotalTx');
    if (inPnsEl) inPnsEl.innerText = counts.in_pns ?? 0;
    if (inRowsEl) inRowsEl.innerText = `${counts.in_rows ?? 0} แถว`;
    if (outPnsEl) outPnsEl.innerText = counts.out_pns ?? 0;
    if (todayTxEl) todayTxEl.innerText = counts.tx_today ?? counts.today_changes ?? 0;
    if (totalTxEl) totalTxEl.innerText = counts.tx_total ?? 0;

    const startLbl = document.getElementById('invTxStartDateLabel');
    if (startLbl && data.tx_start_date) startLbl.innerText = data.tx_start_date;

    const lastOk = data.last_ok;
    const lastSyncEl = document.getElementById('invStatLastSync');
    const lastSyncSubEl = document.getElementById('invStatLastSyncSub');
    if (lastOk) {
      if (lastSyncEl) lastSyncEl.innerText = lastOk.finished_at || lastOk.started_at || '-';
      if (lastSyncSubEl) lastSyncSubEl.innerText = `วิธี: ${lastOk.method || 'export'} • ${lastOk.row_count || 0} แถว`;
    } else {
      if (lastSyncEl) lastSyncEl.innerText = 'ยังไม่เคยซิงก์';
      if (lastSyncSubEl) lastSyncSubEl.innerText = 'กด "Refresh ตอนนี้" เพื่อดึงข้อมูล';
    }

    const sync = data.sync || {};
    const banner = document.getElementById('invSyncBanner');
    const icon = document.getElementById('invRefreshNowIcon');
    const btnText = document.getElementById('invRefreshNowText');
    const btn = document.getElementById('invRefreshNowBtn');

    if (sync.running) {
      invWasRunning = true;
      if (banner) banner.classList.remove('hidden');
      const prog = document.getElementById('invSyncProgressText');
      if (prog) prog.innerText = sync.progress || 'กำลังดึงข้อมูลจาก eMRO...';
      if (icon) icon.classList.add('fa-spin');
      if (btnText) btnText.innerText = 'กำลังซิงก์...';
      if (btn) btn.disabled = true;
    } else {
      if (banner) banner.classList.add('hidden');
      if (icon) icon.classList.remove('fa-spin');
      if (btnText) btnText.innerText = 'Refresh ตอนนี้';
      if (btn) btn.disabled = false;
      if (invWasRunning) {
        invWasRunning = false;
        if (sync.last_error) {
          showInvBanner(`ซิงก์ล่าสุดมีข้อผิดพลาด: ${sync.last_error}`, 'warning');
        } else {
          showInvBanner('อัปเดตข้อมูล Inventory จาก eMRO สำเร็จเรียบร้อยแล้ว', 'success');
        }
        runInvSearch();
        if (invCurrentSubTab === 'tx') {
          loadInvTransactions(invCurrentDays);
          loadInvChanges(invCurrentDays || 7);
        }
      }
    }
    return !!sync.running;
  } catch (e) {
    return false;
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeInvHistoryModal();
    closeInvPinModal();
  }
});
