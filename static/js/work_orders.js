// GSE Work Orders: Batch PM, Ad-Hoc CM, Results, History, and GSE Master List

function selectCycle(cycle) {
  const inp = document.getElementById('cycleInput');
  if (inp) inp.value = cycle;
  onCycleInput(cycle);
}

function onCycleInput(val) {
  const v = (val || '').trim().toUpperCase();
  document.querySelectorAll('.cycle-btn').forEach(btn => {
    if (btn.innerText.trim().toUpperCase() === v) {
      btn.className = "cycle-btn px-2 py-1.5 rounded-lg text-xs font-mono font-medium bg-rose-500/15 text-rose-300 border border-rose-500/40 transition cursor-pointer";
    } else {
      btn.className = "cycle-btn px-2 py-1.5 rounded-lg text-xs font-mono font-medium bg-zinc-950 text-zinc-400 border border-zinc-800 hover:border-zinc-700 hover:text-zinc-200 transition cursor-pointer";
    }
  });
}

async function fetchMasterList() {
  try {
    const res = await fetch('/api/gse-master');
    const raw = await res.json();
    allMasterList = Array.isArray(raw) ? raw : (raw.items || []);
    const badge = document.getElementById('masterTotalBadge');
    if (badge) badge.innerText = allMasterList.length;
    const header = document.getElementById('masterCountHeader');
    if (header) header.innerText = `ทั้งหมด ${allMasterList.length.toLocaleString()} รายการ พร้อมข้อมูล S/N และประเภทเครื่องยนต์`;
    renderMasterTable(allMasterList);
  } catch (e) {
    console.error("Failed to load master list:", e);
  }
}

async function syncMasterFromSheet() {
  const btn = document.getElementById('syncMasterBtn');
  const icon = document.getElementById('syncMasterIcon');
  if (btn) btn.disabled = true;
  if (icon) icon.classList.add('fa-spin');

  try {
    const res = await fetch('/api/sync-master-sheet', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      allMasterList = Array.isArray(data.items) ? data.items : allMasterList;
      const badge = document.getElementById('masterTotalBadge');
      if (badge) badge.innerText = allMasterList.length;
      const header = document.getElementById('masterCountHeader');
      if (header) header.innerText = `ทั้งหมด ${allMasterList.length.toLocaleString()} รายการ พร้อมข้อมูล S/N และประเภทเครื่องยนต์`;
      const searchEl = document.getElementById('masterSearchInput');
      filterMasterTable(searchEl ? searchEl.value : '');
      showCopyToast(`ซิงค์ฐานข้อมูลสำเร็จ ${data.count ?? data.total ?? allMasterList.length} รายการ`);
    } else {
      alert('ซิงค์ข้อมูลล้มเหลว: ' + (data.error || 'Unknown error'));
    }
  } catch (e) {
    alert('เกิดข้อผิดพลาดในการเชื่อมต่อ: ' + e);
  } finally {
    if (btn) btn.disabled = false;
    if (icon) icon.classList.remove('fa-spin');
  }
}

function findMasterGse(gseCode) {
  if (!gseCode) return null;
  const clean = gseCode.trim().toUpperCase().replace(/^["']|["']$/g, '');
  let match = allMasterList.find(m => m.gse.toUpperCase() === clean);
  if (match) return match;
  if (!clean.startsWith('TLM-')) {
    match = allMasterList.find(m => m.gse.toUpperCase() === 'TLM-' + clean);
    if (match) return match;
  }
  return null;
}

function formatPmDescription(desc, defaultCycle) {
  let d = (desc || '').trim().toUpperCase();
  if (!d) return (defaultCycle || 'PM').trim().toUpperCase();
  if (/^[A-Z]$/.test(d)) return `PM ${d}`;
  const pmm = d.match(/^PM[-_ ]?([A-Z])$/);
  if (pmm) return `PM ${pmm[1]}`;
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  if (months.includes(d)) return `PM ${d}`;
  const pmMonth = d.match(/^PM[-_ ]?([A-Z]{3,4})$/);
  if (pmMonth && months.includes(pmMonth[1])) return `PM ${pmMonth[1]}`;
  return d;
}

function parsePasteLines(text) {
  const results = [];
  if (!text) return results;
  text.split(/\r?\n/).forEach(line => {
    let raw = line.trim();
    if (!raw) return;
    raw = raw.replace(/^["']|["']$/g, '').trim();

    let parts = [];
    if (raw.includes('\t')) {
      parts = raw.split(/\t+/).map(p => p.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    } else if (raw.includes(',')) {
      parts = raw.split(/,+/).map(p => p.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    } else if (raw.includes(';')) {
      parts = raw.split(/;+/).map(p => p.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    } else if (raw.includes('|')) {
      parts = raw.split(/\|+/).map(p => p.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    } else {
      const tokens = raw.split(/\s+/).map(t => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      if (tokens.length >= 2 && (/^\d+$/.test(tokens[0]) || tokens[0] === '#')) {
        parts = [tokens[1], tokens.slice(2).join(' ')];
      } else if (tokens.length >= 2) {
        parts = [tokens[0], tokens.slice(1).join(' ')];
      } else {
        parts = [raw];
      }
    }

    if (!parts || parts.length === 0) return;

    let gseCandidate = parts[0].trim().toUpperCase();
    let descCandidate = '';

    if ((/^\d+$/.test(gseCandidate) || gseCandidate === '#') && parts.length > 1) {
      gseCandidate = parts[1].trim().toUpperCase();
      descCandidate = parts.slice(2).join(' ').trim().toUpperCase();
    } else {
      const matched = findMasterGse(gseCandidate);
      if (parts.length >= 3 && matched && matched.type && parts[1].toUpperCase() === matched.type.toUpperCase()) {
        descCandidate = parts.slice(2).join(' ').trim().toUpperCase();
      } else {
        descCandidate = parts.slice(1).join(' ').trim().toUpperCase();
      }
    }

    if (gseCandidate) {
      results.push({ gseCandidate, descCandidate });
    }
  });
  return results;
}

function parseAndAddPaste() {
  const box = document.getElementById('pasteBox');
  const text = (box ? box.value : '').trim();
  if (!text) return;

  const defaultCycle = (document.getElementById('cycleInput')?.value || '').trim().toUpperCase() || 'PM';
  parsePasteLines(text).forEach(({ gseCandidate, descCandidate }) => {
    const finalDesc = formatPmDescription(descCandidate, defaultCycle);
    addToQueue(gseCandidate, finalDesc, 'SCHED');
  });

  if (box) box.value = '';
  renderQueue();
}

function parseAndAddCmPaste() {
  const box = document.getElementById('cmPasteBox');
  const text = (box ? box.value : '').trim();
  if (!text) return;

  const fallbackDesc = (document.getElementById('adhocDesc')?.value || '').trim().toUpperCase() || 'CM';
  const parsed = parsePasteLines(text);
  parsed.forEach(({ gseCandidate, descCandidate }) => {
    addToCmQueue(gseCandidate, descCandidate || fallbackDesc);
  });

  if (box) box.value = '';
  renderCmQueue();
  if (parsed.length > 0) {
    showCopyToast(`เพิ่มเข้าคิว CM แล้ว ${parsed.length} รายการ`);
  }
}

function onSearchGse(val) {
  const dd = document.getElementById('searchDropdown');
  const q = val.trim().toLowerCase();
  if (!q) {
    dd.classList.add('hidden');
    return;
  }

  const matches = allMasterList.filter(item =>
    item.gse.toLowerCase().includes(q) || item.type.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)
  ).slice(0, 10);

  if (matches.length === 0) {
    dd.innerHTML = `<li class="p-3 text-xs text-zinc-500 text-center">ไม่พบอุปกรณ์ '${escapeHtml(val)}'</li>`;
  } else {
    dd.innerHTML = matches.map(m => `
      <li onclick="addSingleFromSearch('${escapeHtml(m.gse)}')" class="p-2.5 hover:bg-zinc-900 cursor-pointer flex items-center justify-between gap-3 transition">
        <div class="min-w-0">
          <div class="font-mono font-semibold text-zinc-100 text-xs flex items-center gap-2">
            <span>${escapeHtml(m.gse)}</span>
            <span class="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-sans font-medium ${m.emro_status === 'INACTIVE' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'}">
              <span class="w-1 h-1 rounded-full ${m.emro_status === 'INACTIVE' ? 'bg-rose-400' : 'bg-emerald-400'}"></span>
              ${m.emro_status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE'}
            </span>
          </div>
          <div class="text-[11px] text-zinc-400 truncate mt-0.5">${escapeHtml(m.description)} (${escapeHtml(m.engine)})</div>
        </div>
        <span class="text-[11px] px-2 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-300 font-mono flex-shrink-0">${escapeHtml(m.type)}</span>
      </li>
    `).join('');
  }
  dd.classList.remove('hidden');
}

function addSingleFromSearch(gse) {
  const cycle = document.getElementById('cycleInput').value.trim().toUpperCase() || 'PM';
  addToQueue(gse, cycle, 'SCHED');
  document.getElementById('quickSearchInput').value = '';
  document.getElementById('searchDropdown').classList.add('hidden');
  renderQueue();
}

function _buildQueueEntry(gse, description, priority = 'SCHED') {
  const match = findMasterGse(gse);
  const canonicalGse = match ? match.gse : gse.toUpperCase().trim();
  const info = match || {};
  const prioUp = String(priority || 'SCHED').toUpperCase();
  const finalDesc = (prioUp === 'SCHED' || prioUp === 'PM')
    ? formatPmDescription(description, 'PM')
    : ((description || '').trim().toUpperCase() || 'CM');

  return {
    gse: canonicalGse,
    description: finalDesc,
    priority: prioUp,
    type: info.type || '-',
    engine: info.engine || '-',
    emro_status: info.emro_status || 'ACTIVE'
  };
}

function addToQueue(gse, description, priority = 'SCHED') {
  queueItems.push(_buildQueueEntry(gse, description, priority));
}

function addToCmQueue(gse, description) {
  cmQueueItems.push(_buildQueueEntry(gse, description, 'UNSCHED'));
}

function addAdhocFormToCmQueue() {
  const gseEl = document.getElementById('adhocGse');
  const descEl = document.getElementById('adhocDesc');
  const gse = (gseEl ? gseEl.value : '').trim().toUpperCase();
  const desc = (descEl ? descEl.value : '').trim().toUpperCase();

  if (!gse) {
    alert('กรุณากรอกรหัสอุปกรณ์ (GSE NO.)');
    return;
  }
  if (!desc) {
    alert('กรุณากรอกคำอธิบายอาการ (Description)');
    return;
  }

  addToCmQueue(gse, desc);
  renderCmQueue();
  clearAdhocGse();
  if (descEl) descEl.value = '';
  showCopyToast(`เพิ่ม ${gse} เข้าคิว CM แล้ว`);
}

function _updateQueueListDesc(list, index, val) {
  if (list[index]) {
    const prio = list[index].priority || 'SCHED';
    const formatted = (prio === 'SCHED' || prio === 'PM')
      ? formatPmDescription(val, 'PM')
      : ((val || '').trim().toUpperCase() || 'CM');
    list[index].description = formatted;
    return formatted;
  }
  return val;
}

function updateQueueItemDesc(index, val) {
  return _updateQueueListDesc(queueItems, index, val);
}

function updateCmQueueItemDesc(index, val) {
  return _updateQueueListDesc(cmQueueItems, index, val);
}

function removeQueueItem(index) {
  queueItems.splice(index, 1);
  renderQueue();
}

function removeCmQueueItem(index) {
  cmQueueItems.splice(index, 1);
  renderCmQueue();
}

function clearQueue() {
  queueItems = [];
  renderQueue();
}

function clearCmQueue() {
  cmQueueItems = [];
  renderCmQueue();
}

function setQueueViewMode(mode) {
  queueViewMode = mode;
  const cardContainer = document.getElementById('queueCardsView');
  const tableWrapper = document.getElementById('queueTableWrapper');
  const btnCard = document.getElementById('btnQueueViewCard');
  const btnTable = document.getElementById('btnQueueViewTable');
  if (cardContainer) cardContainer.classList.toggle('hidden', mode !== 'card');
  if (tableWrapper) tableWrapper.classList.toggle('hidden', mode !== 'table');
  updateSegmentedButtons(btnCard, btnTable, mode);
}

function setCmQueueViewMode(mode) {
  cmQueueViewMode = mode;
  const cardContainer = document.getElementById('cmQueueCardsView');
  const tableWrapper = document.getElementById('cmQueueTableWrapper');
  const btnCard = document.getElementById('btnCmQueueViewCard');
  const btnTable = document.getElementById('btnCmQueueViewTable');
  if (cardContainer) cardContainer.classList.toggle('hidden', mode !== 'card');
  if (tableWrapper) tableWrapper.classList.toggle('hidden', mode !== 'table');
  updateSegmentedButtons(btnCard, btnTable, mode);
}

function _renderQueueWorkspace(cfg) {
  const { items, tbodyId, cardsViewId, badgeId, countInfoId, startBtnId, emptyText, updateFnName, removeFnName } = cfg;
  const tbody = document.getElementById(tbodyId);
  const cardsView = document.getElementById(cardsViewId);
  const badge = document.getElementById(badgeId);
  const countInfo = document.getElementById(countInfoId);
  const startBtn = document.getElementById(startBtnId);

  if (badge) badge.innerText = `${items.length} รายการ`;
  if (countInfo) countInfo.innerText = `ในคิว ${items.length} รายการ`;
  if (startBtn) startBtn.disabled = items.length === 0;

  if (items.length === 0) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="5" class="p-8 text-center text-zinc-500 font-sans text-xs">${emptyText}</td></tr>`;
    }
    if (cardsView) {
      cardsView.innerHTML = `<div class="p-8 text-center text-zinc-500 font-sans bg-[#111113] rounded-xl border border-dashed border-zinc-800 text-xs">${emptyText}</div>`;
    }
    return;
  }

  if (tbody) {
    tbody.innerHTML = items.map((item, idx) => {
      const isInactive = item.emro_status === 'INACTIVE';
      const rowClass = isInactive ? 'bg-rose-500/[0.06] hover:bg-rose-500/[0.1] text-rose-200' : 'hover:bg-zinc-900/60';
      return `
        <tr class="${rowClass} transition">
          <td class="px-3 py-2.5 text-zinc-500 whitespace-nowrap font-mono">${idx + 1}</td>
          <td class="px-3 py-2.5 font-semibold ${isInactive ? 'text-rose-300' : 'text-zinc-100'} whitespace-nowrap flex items-center gap-2 font-mono">
            <span>${escapeHtml(item.gse)}</span>
            ${isInactive ? '<span class="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-sans font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30"><span class="w-1 h-1 rounded-full bg-rose-400"></span>INACTIVE</span>' : ''}
          </td>
          <td class="px-3 py-2.5 whitespace-nowrap font-sans">
            <span class="px-2 py-0.5 rounded text-[11px] border ${item.engine && item.engine.includes('NON') ? 'bg-amber-500/10 text-amber-300 border-amber-500/20' : 'bg-zinc-900 text-zinc-300 border-zinc-800'}">
              ${escapeHtml(item.type)} · ${escapeHtml(item.engine)}
            </span>
          </td>
          <td class="p-2 whitespace-nowrap font-mono">
            <input type="text" value="${escapeHtml(item.description || '')}"
                   oninput="${updateFnName}(${idx}, this.value)"
                   onchange="this.value = ${updateFnName}(${idx}, this.value)"
                   placeholder="DESCRIPTION"
                   class="bg-[#09090B] border border-zinc-800 focus:border-zinc-500 rounded-md px-2.5 py-1 text-xs text-zinc-100 font-mono w-40 uppercase transition">
          </td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">
            <button type="button" onclick="${removeFnName}(${idx})" class="text-zinc-500 hover:text-rose-400 transition p-1 cursor-pointer" title="ลบ">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  if (cardsView) {
    cardsView.innerHTML = items.map((item, idx) => {
      const isInactive = item.emro_status === 'INACTIVE';
      const cardBorder = isInactive ? 'border-rose-500/30 bg-rose-500/[0.06]' : 'border-zinc-800/80 bg-[#111113] hover:border-zinc-700';
      return `
        <div class="rounded-xl border ${cardBorder} p-3 flex items-center justify-between gap-3 transition">
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs font-mono text-zinc-500">#${idx + 1}</span>
              <span class="font-mono font-semibold text-sm text-zinc-100">${escapeHtml(item.gse)}</span>
              ${isInactive ? '<span class="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30"><span class="w-1 h-1 rounded-full bg-rose-400"></span>INACTIVE</span>' : ''}
            </div>
            <div class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span class="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300">${escapeHtml(item.type)}</span>
              <span class="px-1.5 py-0.5 rounded border text-[10px] ${item.engine && item.engine.includes('NON') ? 'bg-amber-500/10 text-amber-300 border-amber-500/20' : 'bg-zinc-900 text-zinc-400 border-zinc-800'}">${escapeHtml(item.engine)}</span>
            </div>
            <div class="mt-2 flex items-center gap-2">
              <span class="text-[11px] text-zinc-500">Desc:</span>
              <input type="text" value="${escapeHtml(item.description || '')}"
                     oninput="${updateFnName}(${idx}, this.value)"
                     onchange="this.value = ${updateFnName}(${idx}, this.value)"
                     placeholder="DESCRIPTION"
                     class="bg-[#09090B] border border-zinc-800 focus:border-zinc-500 rounded-md px-2.5 py-1 text-xs text-zinc-100 font-mono flex-1 uppercase transition">
            </div>
          </div>
          <button type="button" onclick="${removeFnName}(${idx})" class="p-2 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-zinc-900 border border-transparent hover:border-zinc-800 transition flex-shrink-0 cursor-pointer" title="ลบรายการนี้">
            <i class="fa-regular fa-trash-can text-xs"></i>
          </button>
        </div>
      `;
    }).join('');
  }
}

function renderQueue() {
  _renderQueueWorkspace({
    items: queueItems,
    tbodyId: 'queueTableBody',
    cardsViewId: 'queueCardsView',
    badgeId: 'queueBadge',
    countInfoId: 'queueItemsCountInfo',
    startBtnId: 'startBatchBtn',
    emptyText: 'ยังไม่มีรายการในคิว วางรหัสอุปกรณ์จาก Excel หรือค้นหาจากด้านซ้าย',
    updateFnName: 'updateQueueItemDesc',
    removeFnName: 'removeQueueItem',
  });
}

function renderCmQueue() {
  _renderQueueWorkspace({
    items: cmQueueItems,
    tbodyId: 'cmQueueTableBody',
    cardsViewId: 'cmQueueCardsView',
    badgeId: 'cmQueueBadge',
    countInfoId: 'cmQueueItemsCountInfo',
    startBtnId: 'startCmBatchBtn',
    emptyText: 'ยังไม่มีรายการแจ้งซ่อมในคิว เพิ่มจากฟอร์มซ้ายหรือวางรายการจาก Excel',
    updateFnName: 'updateCmQueueItemDesc',
    removeFnName: 'removeCmQueueItem',
  });
}

async function _startBatchRequest(cfg) {
  const { items, startBtnId, defaultLabel, progressSectionId, tabKey, onCleared } = cfg;
  if (!items || items.length === 0) return;

  if (!isEmroConnected) {
    alert('บัญชีของคุณยังไม่ได้เชื่อมต่อกับระบบ eMRO (ไม่มีรหัสผ่าน/2FA)\nกรุณาติดต่อผู้ดูแลระบบเพื่อลงทะเบียนรหัสผ่าน eMRO และ 2FA Key ครับ');
    return;
  }

  activeBatchTab = tabKey;
  const btn = document.getElementById(startBtnId);
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin text-xs"></i> <span>กำลังส่งงาน...</span>`;
  }

  try {
    const res = await fetch('/api/start-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    });
    const data = await res.json();
    if (data.success) {
      const sec = document.getElementById(progressSectionId);
      if (sec) sec.classList.remove('hidden');
      onCleared();
      const running = await checkBatchStatus();
      if (typeof scheduleBatchPoll === 'function') scheduleBatchPoll(running);
    } else {
      alert('Error: ' + data.message);
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `<i class="fa-solid fa-paper-plane text-xs"></i> <span>${defaultLabel}</span>`;
      }
    }
  } catch (e) {
    alert('Network Error: ' + e);
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i class="fa-solid fa-paper-plane text-xs"></i> <span>${defaultLabel}</span>`;
    }
  }
}

async function startBatchCreation() {
  await _startBatchRequest({
    items: queueItems,
    startBtnId: 'startBatchBtn',
    defaultLabel: 'เริ่มเปิดใบงานทั้งหมด (Start Batch)',
    progressSectionId: 'progressSection',
    tabKey: 'batch',
    onCleared: () => {
      queueItems = [];
      renderQueue();
    },
  });
}

async function startCmBatchCreation() {
  await _startBatchRequest({
    items: cmQueueItems,
    startBtnId: 'startCmBatchBtn',
    defaultLabel: 'เริ่มเปิดใบงานแจ้งซ่อมทั้งหมด (Start Batch CM)',
    progressSectionId: 'cmProgressSection',
    tabKey: 'single',
    onCleared: () => {
      cmQueueItems = [];
      renderCmQueue();
    },
  });
}

async function stopBatchCreation() {
  ['stopBatchBtn', 'stopCmBatchBtn'].forEach(id => {
    const stopBtn = document.getElementById(id);
    if (stopBtn) {
      stopBtn.disabled = true;
      stopBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin text-xs"></i> <span>กำลังหยุด...</span>`;
    }
  });
  try {
    const res = await fetch('/api/stop-batch', { method: 'POST' });
    const data = await res.json();
    showCopyToast(data.message || 'ส่งคำสั่งหยุด Batch แล้ว');
    await checkBatchStatus();
  } catch (e) {
    alert('Stop Batch Error: ' + e);
  }
}

function _syncProgressSection(state, cfg) {
  const { sectionId, spinnerId, titleId, barId, pctId, logId, imgId, stopBtnId, startBtnId, defaultLabel, queueLen, isOwner } = cfg;
  const section = document.getElementById(sectionId);
  const title = document.getElementById(titleId);
  const spinner = document.getElementById(spinnerId);
  const stopBtn = document.getElementById(stopBtnId);
  const startBtn = document.getElementById(startBtnId);
  const bar = document.getElementById(barId);
  const pctEl = document.getElementById(pctId);

  if (state.is_running) {
    if (section && isOwner) section.classList.remove('hidden');
    if (spinner) spinner.className = 'fa-solid fa-circle-notch fa-spin text-rose-400 text-xs';
    if (stopBtn) {
      stopBtn.classList.remove('hidden');
      stopBtn.disabled = !!state.cancel_requested;
      stopBtn.innerHTML = state.cancel_requested
        ? `<i class="fa-solid fa-hourglass-half text-xs"></i> <span>กำลังหยุด...</span>`
        : `<i class="fa-solid fa-stop text-xs"></i> <span>หยุด Batch</span>`;
    }
    const pct = Math.round((state.current_index / (state.total || 1)) * 100);
    if (bar) bar.style.width = `${pct}%`;
    if (pctEl) pctEl.innerText = `${pct}%`;
    if (title) {
      title.className = 'text-sm font-medium text-zinc-100';
      title.innerText = state.current_index > 0
        ? `กำลังทำรายการที่ ${state.current_index}/${state.total}: ${state.current_gse || ''}`
        : 'กำลังเชื่อมต่อ eMRO...';
    }
    const liveImg = document.getElementById(imgId);
    if (liveImg && section && !section.classList.contains('hidden')) {
      liveImg.src = '/api/live-screenshot?t=' + Date.now();
    }
  } else {
    if (spinner) {
      spinner.className = state.error
        ? 'fa-solid fa-circle-exclamation text-rose-400 text-xs'
        : 'fa-solid fa-circle-check text-emerald-400 text-xs';
    }
    if (stopBtn) stopBtn.classList.add('hidden');
    if (startBtn && startBtn.innerHTML.includes('กำลังส่งงาน')) {
      startBtn.disabled = queueLen === 0;
      startBtn.innerHTML = `<i class="fa-solid fa-paper-plane text-xs"></i> <span>${defaultLabel}</span>`;
    }
    if (state.error) {
      if (section && isOwner) section.classList.remove('hidden');
      if (title) {
        title.className = 'text-sm font-medium text-rose-400';
        title.innerText = state.error;
      }
    } else if (state.total > 0 && title && section && !section.classList.contains('hidden')) {
      title.className = 'text-sm font-medium text-emerald-400';
      title.innerText = `ดำเนินการเสร็จสมบูรณ์ (${state.results?.length || state.total} รายการ)`;
      if (bar) bar.style.width = '100%';
      if (pctEl) pctEl.innerText = '100%';
    }
  }

  if (state.logs && state.logs.length > 0) {
    const consoleEl = document.getElementById(logId);
    if (consoleEl) {
      consoleEl.innerHTML = state.logs.map(l => `<div>${escapeHtml(l)}</div>`).join('');
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }
  }
}

async function checkBatchStatus() {
  try {
    const res = await fetch('/api/batch-status');
    const state = await res.json();

    const badge = document.getElementById('statusBadge');
    if (badge) {
      badge.innerHTML = state.is_running
        ? `<i class="fa-solid fa-circle-notch fa-spin text-rose-400 text-[10px]"></i><span class="text-rose-400 font-mono text-[11px]">Running (${state.current_index}/${state.total})</span>`
        : `<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span><span class="text-zinc-300 font-mono text-[11px]">Ready</span>`;
    }

    _syncProgressSection(state, {
      sectionId: 'progressSection',
      spinnerId: 'progressSpinner',
      titleId: 'progressTitle',
      barId: 'progressBar',
      pctId: 'progressPercent',
      logId: 'logConsole',
      imgId: 'liveScreenImg',
      stopBtnId: 'stopBatchBtn',
      startBtnId: 'startBatchBtn',
      defaultLabel: 'เริ่มเปิดใบงานทั้งหมด (Start Batch)',
      queueLen: queueItems.length,
      isOwner: activeBatchTab === 'batch',
    });

    _syncProgressSection(state, {
      sectionId: 'cmProgressSection',
      spinnerId: 'cmProgressSpinner',
      titleId: 'cmProgressTitle',
      barId: 'cmProgressBar',
      pctId: 'cmProgressPercent',
      logId: 'cmLogConsole',
      imgId: 'cmLiveScreenImg',
      stopBtnId: 'stopCmBatchBtn',
      startBtnId: 'startCmBatchBtn',
      defaultLabel: 'เริ่มเปิดใบงานแจ้งซ่อมทั้งหมด (Start Batch CM)',
      queueLen: cmQueueItems.length,
      isOwner: activeBatchTab === 'single',
    });

    if (state.results && state.results.length > 0) {
      completedResults = state.results;
      renderResultsTable(completedResults);
    }

    return !!state.is_running;
  } catch (e) {
    console.error("Status check failed:", e);
    return false;
  }
}

function setResultsViewMode(mode) {
  resultsViewMode = mode;
  const cardContainer = document.getElementById('resultsCardsView');
  const tableWrapper = document.getElementById('resultsTableWrapper');
  const btnCard = document.getElementById('btnResultsViewCard');
  const btnTable = document.getElementById('btnResultsViewTable');
  if (cardContainer) cardContainer.classList.toggle('hidden', mode !== 'card');
  if (tableWrapper) tableWrapper.classList.toggle('hidden', mode !== 'table');
  updateSegmentedButtons(btnCard, btnTable, mode);
}

function renderResultsTable(results) {
  const badge = document.getElementById('resultsCountBadge');
  const countInfo = document.getElementById('resultsCountInfo');
  const tbody = document.getElementById('resultsTableBody');
  const cardsView = document.getElementById('resultsCardsView');
  const list = results || [];

  const failedItems = list.filter(r => !r.success);
  const retryBtn = document.getElementById('retryFailedBtn');
  const failedBadge = document.getElementById('failedCountBadge');
  if (retryBtn) {
    retryBtn.classList.toggle('hidden', failedItems.length === 0);
    if (failedBadge) failedBadge.innerText = failedItems.length;
  }

  if (badge) badge.innerText = list.length;
  if (countInfo) countInfo.innerText = `ผลลัพธ์ทั้งหมด ${list.length} รายการ`;

  if (!list || list.length === 0) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-zinc-500 font-sans text-xs">ยังไม่มีผลลัพธ์ในเซสชั่นนี้ เริ่มเปิดใบงานในแท็บ Batch หรือ Ad-Hoc</td></tr>`;
    }
    if (cardsView) {
      cardsView.innerHTML = `<div class="col-span-full p-8 text-center text-zinc-500 font-sans bg-[#111113] rounded-xl border border-dashed border-zinc-800 text-xs">ยังไม่มีผลลัพธ์ในเซสชั่นนี้ เริ่มเปิดใบงานในแท็บ Batch หรือ Ad-Hoc</div>`;
    }
    return;
  }

  if (tbody) {
    tbody.innerHTML = list.map((r, idx) => `
      <tr class="hover:bg-zinc-900/60 transition">
        <td class="px-3.5 py-2.5 text-zinc-500 whitespace-nowrap font-mono">${idx + 1}</td>
        <td class="px-3.5 py-2.5 font-semibold text-emerald-400 text-sm whitespace-nowrap font-mono">${escapeHtml(r.wo_number || '-')}</td>
        <td class="px-3.5 py-2.5 font-medium text-zinc-100 whitespace-nowrap font-mono">${escapeHtml(r.gse)}</td>
        <td class="px-3.5 py-2.5 text-zinc-400 whitespace-nowrap font-mono">${escapeHtml(r.sn || '-')}</td>
        <td class="px-3.5 py-2.5 whitespace-nowrap font-sans"><span class="px-1.5 py-0.5 rounded text-[11px] bg-zinc-900 border border-zinc-800 text-zinc-300">${escapeHtml(r.priority)}</span></td>
        <td class="px-3.5 py-2.5 text-zinc-300 whitespace-nowrap font-mono">${escapeHtml(r.description)}</td>
        <td class="px-3.5 py-2.5 whitespace-nowrap font-sans">
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${r.success ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'}">
            <span class="w-1 h-1 rounded-full ${r.success ? 'bg-emerald-400' : 'bg-rose-400'}"></span>
            ${r.success ? 'SUCCESS' : 'FAILED'}
          </span>
        </td>
        <td class="px-3.5 py-2.5 text-center whitespace-nowrap">
          <button type="button" onclick="copyText('${escapeHtml(r.wo_number)}', this)" class="text-zinc-400 hover:text-white p-1 cursor-pointer transition" title="คัดลอกเลขใบงาน">
            <i class="fa-regular fa-copy"></i>
          </button>
        </td>
      </tr>
    `).join('');
  }

  if (cardsView) {
    cardsView.innerHTML = list.map((r, idx) => `
      <div class="rounded-xl border ${r.success ? 'border-zinc-800/80 bg-[#111113]' : 'border-rose-500/30 bg-rose-500/[0.06]'} p-4 flex flex-col justify-between gap-3">
        <div>
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-[11px] text-zinc-500 font-mono">W/O #${idx + 1}</div>
              <div class="text-base sm:text-lg font-mono font-semibold ${r.success ? 'text-emerald-400' : 'text-rose-400'} mt-0.5">
                ${escapeHtml(r.wo_number || '-')}
              </div>
            </div>
            <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium border ${r.success ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-rose-500/10 text-rose-400 border-rose-500/20'}">
              <span class="w-1 h-1 rounded-full ${r.success ? 'bg-emerald-400' : 'bg-rose-400'}"></span>
              ${r.success ? 'SUCCESS' : 'FAILED'}
            </span>
          </div>
          <div class="mt-2.5 pt-2.5 border-t border-zinc-800/80 space-y-1 text-xs font-mono">
            <div class="flex items-center justify-between"><span class="text-zinc-500 font-sans">GSE:</span> <span class="text-zinc-100 font-semibold">${escapeHtml(r.gse)}</span></div>
            <div class="flex items-center justify-between"><span class="text-zinc-500 font-sans">S/N:</span> <span class="text-zinc-300">${escapeHtml(r.sn || '-')}</span></div>
            <div class="flex items-center justify-between"><span class="text-zinc-500 font-sans">Priority:</span> <span class="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 text-[10px]">${escapeHtml(r.priority)}</span></div>
            <div class="flex items-center justify-between"><span class="text-zinc-500 font-sans">Desc:</span> <span class="text-zinc-200">${escapeHtml(r.description)}</span></div>
          </div>
        </div>
        ${r.wo_number ? `
        <button type="button" onclick="copyText('${escapeHtml(r.wo_number)}', this)" class="w-full py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer">
          <i class="fa-regular fa-copy text-[11px]"></i> คัดลอกเลข W/O
        </button>` : ''}
      </div>
    `).join('');
  }
}

function retryFailedItems() {
  const failedItems = completedResults.filter(r => !r.success);
  if (failedItems.length === 0) {
    alert('ไม่มีรายการที่ล้มเหลวให้ลองใหม่');
    return;
  }
  let pmCount = 0;
  let cmCount = 0;
  failedItems.forEach(item => {
    const prio = (item.priority || 'SCHED').toUpperCase();
    if (prio === 'SCHED' || prio === 'PM') {
      addToQueue(item.gse, item.description || 'PM', 'SCHED');
      pmCount++;
    } else {
      addToCmQueue(item.gse, item.description || 'CM');
      cmCount++;
    }
  });
  if (pmCount > 0) renderQueue();
  if (cmCount > 0) renderCmQueue();
  switchTab(cmCount > 0 && pmCount === 0 ? 'single' : 'batch');
  showCopyToast(`นำรายการที่ไม่สำเร็จ ${pmCount + cmCount} รายการกลับเข้าคิวแล้ว`);
}

async function exportResultsExcel() {
  const items = (completedResults && completedResults.length > 0)
    ? completedResults.filter(r => r.wo_number)
    : [];
  if (items.length === 0) {
    alert('ยังไม่มีรายการผลลัพธ์ W/O สำหรับส่งออก');
    return;
  }

  try {
    const res = await fetch('/api/export-results-excel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    });
    if (res.ok) {
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const d = new Date();
      const pad = n => String(n).padStart(2, '0');
      a.download = `GSE_WO_Results_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      return;
    }
  } catch (err) {
    console.warn('Backend excel export error, using browser fallback:', err);
  }

  let tsv = '\uFEFFGSE NO.\tDESCRIPTION\tGSE W/O NO.\tGSE S/N\tPRIORITY\n';
  items.forEach(r => {
    tsv += `${r.gse || ''}\t${r.description || 'PM'}\t${r.wo_number || ''}\t${r.sn || ''}\t${r.priority || 'SCHED'}\n`;
  });
  const blob = new Blob([tsv], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `GSE_WO_Results_${new Date().toISOString().slice(0, 10)}.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.URL.revokeObjectURL(url);
}

function copyGsePmWoResults() {
  const items = (completedResults && completedResults.length > 0)
    ? completedResults.filter(r => r.wo_number)
    : [];
  if (items.length === 0) {
    alert('ยังไม่มีรายการผลลัพธ์ W/O สำหรับคัดลอก');
    return;
  }
  const text = items.map(r => `${r.gse}\t${r.description || 'PM'}\t${r.wo_number}`).join('\n');
  copyText(text);
}

function copyAllWoNumbers() {
  const numbers = completedResults.filter(r => r.success && r.wo_number).map(r => r.wo_number).join('\n');
  if (!numbers) {
    alert('ไม่มีเลขใบงานให้คัดลอก');
    return;
  }
  copyText(numbers);
}

// Single Ad-Hoc W/O
function setAdhocDesc(desc) {
  const el = document.getElementById('adhocDesc');
  if (el) el.value = desc;
}

let adhocActiveIndex = -1;
let currentAdhocMatches = [];

function onAdhocGseInput(val) {
  const box = document.getElementById('adhocGseSuggestions');
  const clearBtn = document.getElementById('adhocClearGseBtn');
  const matchCountBadge = document.getElementById('adhocGseMatchCount');
  const query = (val || '').trim().toUpperCase();

  if (clearBtn) clearBtn.classList.toggle('hidden', query.length === 0);

  if (!allMasterList || allMasterList.length === 0) {
    fetchMasterList().then(() => onAdhocGseInput(val));
    return;
  }

  if (!query) {
    currentAdhocMatches = allMasterList.slice(0, 12);
  } else {
    const exactMatches = [];
    const startsWithMatches = [];
    const containsMatches = [];

    for (const item of allMasterList) {
      const gse = (item.gse || '').toUpperCase();
      const sn = (item.sn || '').toUpperCase();
      const desc = (item.description || '').toUpperCase();
      const type = (item.type || '').toUpperCase();

      if (gse === query) exactMatches.push(item);
      else if (gse.startsWith(query) || sn.startsWith(query)) startsWithMatches.push(item);
      else if (gse.includes(query) || sn.includes(query) || desc.includes(query) || type.includes(query)) containsMatches.push(item);
    }
    currentAdhocMatches = [...exactMatches, ...startsWithMatches, ...containsMatches].slice(0, 20);
  }

  adhocActiveIndex = -1;

  if (currentAdhocMatches.length === 0) {
    box.innerHTML = `<li class="p-3.5 text-center text-xs text-zinc-500">ไม่พบรหัสอุปกรณ์ที่ตรงกับ "${escapeHtml(query)}"</li>`;
    box.classList.remove('hidden');
    if (matchCountBadge) matchCountBadge.classList.add('hidden');
    return;
  }

  if (matchCountBadge) {
    matchCountBadge.innerText = `พบ ${currentAdhocMatches.length} รายการ`;
    matchCountBadge.classList.remove('hidden');
  }

  box.innerHTML = currentAdhocMatches.map((item, idx) => {
    const isMotor = (item.engine || '').toUpperCase().includes('MOTOR');
    const badgeColor = isMotor ? 'bg-amber-500/10 text-amber-300 border-amber-500/20' : 'bg-zinc-900 text-zinc-300 border-zinc-800';
    const snText = (item.sn && item.sn !== '-') ? `S/N: ${item.sn}` : '';
    const descText = item.description || item.type || '';
    return `
      <li id="adhocItem-${idx}" onclick="selectAdhocGse('${escapeHtml(item.gse)}', ${idx})"
          class="adhoc-sugg-item px-3.5 py-2.5 hover:bg-zinc-800/70 cursor-pointer flex items-center justify-between gap-3 transition">
        <span class="min-w-0 flex-1 block">
          <span class="flex items-center gap-2">
            <span class="font-mono font-semibold text-zinc-100 text-sm tracking-wide">${highlightMatch(item.gse, query)}</span>
            ${snText ? `<span class="text-[11px] font-mono text-zinc-400 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800">${highlightMatch(snText, query)}</span>` : ''}
          </span>
          <span class="block text-xs text-zinc-400 truncate mt-0.5">${highlightMatch(descText, query)}</span>
        </span>
        <span class="flex-shrink-0 text-right block">
          <span class="text-[10px] font-medium px-2 py-0.5 rounded border ${badgeColor}">${escapeHtml(item.engine || 'GSE')}</span>
          <span class="block text-[10px] text-zinc-500 font-mono mt-0.5">${escapeHtml(item.station || 'DMK')}</span>
        </span>
      </li>
    `;
  }).join('');
  box.classList.remove('hidden');
}

function selectAdhocGse(gse, index) {
  const input = document.getElementById('adhocGse');
  const box = document.getElementById('adhocGseSuggestions');
  const infoCard = document.getElementById('adhocGseInfo');
  const infoText = document.getElementById('adhocGseInfoText');
  const infoBadge = document.getElementById('adhocGseInfoBadge');
  const clearBtn = document.getElementById('adhocClearGseBtn');
  const matchCountBadge = document.getElementById('adhocGseMatchCount');

  input.value = gse;
  box.classList.add('hidden');
  if (clearBtn) clearBtn.classList.remove('hidden');
  if (matchCountBadge) matchCountBadge.classList.add('hidden');

  let item = (index !== undefined && currentAdhocMatches[index])
    ? currentAdhocMatches[index]
    : allMasterList.find(x => (x.gse || '').toUpperCase() === gse.toUpperCase());

  if (item && infoCard) {
    const isMotor = (item.engine || '').toUpperCase().includes('MOTOR');
    infoText.innerHTML = `<strong class="font-mono text-zinc-100">${escapeHtml(item.gse)}</strong> <span class="text-zinc-500">—</span> ${escapeHtml(item.description || item.type || '')} ${(item.sn && item.sn !== '-') ? `<span class="text-zinc-400 font-mono">(S/N: ${escapeHtml(item.sn)})</span>` : ''}`;
    infoBadge.innerText = item.engine || 'GSE';
    infoBadge.className = isMotor
      ? 'flex-shrink-0 px-2 py-0.5 rounded text-[10px] font-medium bg-amber-500/10 text-amber-300 border border-amber-500/20'
      : 'flex-shrink-0 px-2 py-0.5 rounded text-[10px] font-medium bg-zinc-900 text-zinc-300 border border-zinc-800';
    infoCard.classList.remove('hidden');
  } else if (infoCard) {
    infoCard.classList.add('hidden');
  }
}

function clearAdhocGse() {
  const input = document.getElementById('adhocGse');
  const box = document.getElementById('adhocGseSuggestions');
  const infoCard = document.getElementById('adhocGseInfo');
  const clearBtn = document.getElementById('adhocClearGseBtn');
  const matchCountBadge = document.getElementById('adhocGseMatchCount');
  if (input) input.value = '';
  if (box) box.classList.add('hidden');
  if (infoCard) infoCard.classList.add('hidden');
  if (clearBtn) clearBtn.classList.add('hidden');
  if (matchCountBadge) matchCountBadge.classList.add('hidden');
  if (input) input.focus();
}

function onAdhocGseKeydown(e) {
  const box = document.getElementById('adhocGseSuggestions');
  if (!box || box.classList.contains('hidden')) return;
  const items = box.querySelectorAll('.adhoc-sugg-item');
  if (items.length === 0) return;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    adhocActiveIndex = (adhocActiveIndex + 1) % items.length;
    updateAdhocActiveItem(items);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    adhocActiveIndex = (adhocActiveIndex - 1 + items.length) % items.length;
    updateAdhocActiveItem(items);
  } else if (e.key === 'Enter') {
    if (adhocActiveIndex >= 0 && currentAdhocMatches[adhocActiveIndex]) {
      e.preventDefault();
      selectAdhocGse(currentAdhocMatches[adhocActiveIndex].gse, adhocActiveIndex);
    }
  } else if (e.key === 'Escape') {
    box.classList.add('hidden');
  }
}

function updateAdhocActiveItem(items) {
  items.forEach((el, idx) => {
    if (idx === adhocActiveIndex) {
      el.classList.add('bg-zinc-800', 'ring-1', 'ring-inset', 'ring-zinc-600');
      el.scrollIntoView({ block: 'nearest' });
    } else {
      el.classList.remove('bg-zinc-800', 'ring-1', 'ring-inset', 'ring-zinc-600');
    }
  });
}

document.addEventListener('click', (e) => {
  const input = document.getElementById('adhocGse');
  const box = document.getElementById('adhocGseSuggestions');
  if (input && box && !input.contains(e.target) && !box.contains(e.target)) {
    box.classList.add('hidden');
  }
  const qInput = document.getElementById('quickSearchInput');
  const qBox = document.getElementById('searchDropdown');
  if (qInput && qBox && !qInput.contains(e.target) && !qBox.contains(e.target)) {
    qBox.classList.add('hidden');
  }
});

async function submitAdhocWo() {
  if (!isEmroConnected) {
    alert('บัญชีของคุณยังไม่ได้เชื่อมต่อกับระบบ eMRO (ไม่มีรหัสผ่าน/2FA)\nกรุณาติดต่อผู้ดูแลระบบเพื่อลงทะเบียนรหัสผ่าน eMRO และ 2FA Key ครับ');
    return;
  }

  const gse = document.getElementById('adhocGse').value.trim().toUpperCase();
  const desc = document.getElementById('adhocDesc').value.trim().toUpperCase();
  if (!gse) {
    alert('กรุณากรอกรหัสอุปกรณ์ (GSE NO.)');
    return;
  }
  if (!desc) {
    alert('กรุณากรอกคำอธิบายอาการ (Description)');
    return;
  }

  const btn = document.getElementById('adhocSubmitBtn');
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin text-xs"></i> <span>กำลังเปิดใบงาน...</span>`;

  const tStart = performance.now();
  try {
    const res = await fetch('/api/create-single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gse, description: desc, priority: 'UNSCHED' })
    });
    const result = await res.json();
    const elapsedSec = ((performance.now() - tStart) / 1000).toFixed(1);

    if (result.success) {
      document.getElementById('adhocResultCard').classList.remove('hidden');
      document.getElementById('adhocWoNumber').innerText = result.wo_number;
      document.getElementById('adhocWoDetails').innerHTML = `GSE: ${escapeHtml(result.gse)} · S/N: ${escapeHtml(result.sn || '-')} · UNSCHED <span class="ml-2 text-emerald-400">(${elapsedSec}s)</span>`;
      completedResults.push(result);
      renderResultsTable(completedResults);
      fetchHistoryLogs();
    } else {
      alert('Failed: ' + (result.error || 'Unknown error'));
    }
  } catch (e) {
    alert('Error: ' + e);
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i class="fa-solid fa-bolt text-amber-400 text-[11px]"></i> <span>เปิดทันที 1 ใบ</span>`;
  }
}

function setMasterViewMode(mode) {
  masterViewMode = mode;
  const cardContainer = document.getElementById('masterCardsView');
  const tableWrapper = document.getElementById('masterTableWrapper');
  const btnCard = document.getElementById('btnViewCard');
  const btnTable = document.getElementById('btnViewTable');
  if (cardContainer) cardContainer.classList.toggle('hidden', mode !== 'card');
  if (tableWrapper) tableWrapper.classList.toggle('hidden', mode !== 'table');
  updateSegmentedButtons(btnCard, btnTable, mode);
}

function renderMasterTable(list) {
  const tbody = document.getElementById('masterTableBody');
  const cardsView = document.getElementById('masterCardsView');
  const countInfo = document.getElementById('masterItemsCountInfo');
  const displayList = (list || []).slice(0, 1000);

  if (countInfo) {
    countInfo.innerText = `แสดง ${displayList.length.toLocaleString()} จาก ${allMasterList.length.toLocaleString()} รายการ`;
  }

  if (!displayList || displayList.length === 0) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-zinc-500 font-sans text-xs">ไม่พบอุปกรณ์ที่ตรงกับเงื่อนไขค้นหา</td></tr>`;
    }
    if (cardsView) {
      cardsView.innerHTML = `<div class="col-span-full p-8 text-center text-zinc-500 font-sans bg-[#111113] rounded-xl border border-dashed border-zinc-800 text-xs">ไม่พบอุปกรณ์ที่ตรงกับเงื่อนไขค้นหา</div>`;
    }
    return;
  }

  if (tbody) {
    tbody.innerHTML = displayList.map(item => {
      const isInactive = item.emro_status === 'INACTIVE';
      const rowClass = isInactive ? 'bg-rose-500/[0.06] hover:bg-rose-500/[0.1] text-rose-200' : 'hover:bg-zinc-900/60';
      return `
        <tr class="${rowClass} transition">
          <td class="p-3 font-semibold ${isInactive ? 'text-rose-300' : 'text-zinc-100'} whitespace-nowrap font-mono">${escapeHtml(item.gse)}</td>
          <td class="p-3 text-zinc-300 whitespace-nowrap">${escapeHtml(item.type)}</td>
          <td class="p-3 whitespace-nowrap">
            <span class="px-2 py-0.5 rounded text-[11px] font-sans border ${item.engine && item.engine.includes('NON') ? 'bg-amber-500/10 text-amber-300 border-amber-500/20' : 'bg-zinc-900 text-zinc-300 border-zinc-800'}">
              ${escapeHtml(item.engine)}
            </span>
          </td>
          <td class="p-3 whitespace-nowrap font-sans">
            <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium border ${isInactive ? 'bg-rose-500/10 text-rose-400 border-rose-500/20' : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'}">
              <span class="w-1.5 h-1.5 rounded-full ${isInactive ? 'bg-rose-400' : 'bg-emerald-400'}"></span>
              ${isInactive ? 'INACTIVE' : 'ACTIVE'}
            </span>
          </td>
          <td class="p-3 text-zinc-400 font-mono whitespace-nowrap">${escapeHtml(item.sn || '-')}</td>
          <td class="p-3 text-zinc-300 whitespace-nowrap">${escapeHtml(item.brand || '')} ${escapeHtml(item.model || '')}</td>
          <td class="p-3 text-zinc-400 font-mono whitespace-nowrap">${escapeHtml(item.station || '-')}</td>
          <td class="p-3 text-center whitespace-nowrap font-sans">
            <button type="button" onclick="addSingleFromMaster('${escapeHtml(item.gse)}')" class="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-100 text-zinc-300 hover:text-zinc-950 border border-zinc-800 hover:border-zinc-100 transition text-xs font-medium cursor-pointer">+ เปิด PM</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  if (cardsView) {
    cardsView.innerHTML = displayList.map(item => {
      const isInactive = item.emro_status === 'INACTIVE';
      const cardBorder = isInactive ? 'border-rose-500/30 bg-rose-500/[0.06]' : 'border-zinc-800/80 bg-[#111113] hover:border-zinc-700';
      const badgeClass = isInactive ? 'bg-rose-500/10 text-rose-400 border-rose-500/20' : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
      const engineBadge = item.engine && item.engine.includes('NON') ? 'bg-amber-500/10 text-amber-300 border-amber-500/20' : 'bg-zinc-900 text-zinc-300 border-zinc-800';

      return `
        <div class="rounded-xl border ${cardBorder} p-4 flex flex-col justify-between gap-3 transition">
          <div>
            <div class="flex items-start justify-between gap-2">
              <div class="font-mono font-semibold text-sm text-zinc-100 tracking-wide">${escapeHtml(item.gse)}</div>
              <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] border ${badgeClass} whitespace-nowrap font-medium">
                <span class="w-1 h-1 rounded-full ${isInactive ? 'bg-rose-400' : 'bg-emerald-400'}"></span>
                ${isInactive ? 'INACTIVE' : 'ACTIVE'}
              </span>
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              <span class="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 font-medium">${escapeHtml(item.type)}</span>
              <span class="px-1.5 py-0.5 rounded border text-[11px] ${engineBadge}">${escapeHtml(item.engine)}</span>
              <span class="text-zinc-500 font-mono text-[11px]">${escapeHtml(item.station || 'DMK')}</span>
            </div>
            <div class="mt-2.5 text-xs text-zinc-400 space-y-1 border-t border-zinc-800/80 pt-2 font-mono">
              <div class="flex items-center justify-between"><span class="text-zinc-500">S/N:</span> <span class="text-zinc-200">${escapeHtml(item.sn || '-')}</span></div>
              <div class="flex items-center justify-between gap-2"><span class="text-zinc-500 flex-shrink-0">Model:</span> <span class="text-zinc-300 font-sans truncate">${escapeHtml(item.brand || '')} ${escapeHtml(item.model || '')}</span></div>
            </div>
          </div>
          <button type="button" onclick="addSingleFromMaster('${escapeHtml(item.gse)}')" class="w-full py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-100 text-zinc-200 hover:text-zinc-950 border border-zinc-800 hover:border-zinc-100 transition text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer">
            <i class="fa-solid fa-plus text-[10px]"></i> เพิ่มเข้าคิวเปิด PM
          </button>
        </div>
      `;
    }).join('');
  }
}

function addSingleFromMaster(gse) {
  const cycle = document.getElementById('cycleInput').value.trim().toUpperCase() || 'PM';
  addToQueue(gse, cycle, 'SCHED');
  renderQueue();
  switchTab('batch');
}

function filterMasterTable(q) {
  const query = (q || '').trim().toLowerCase();
  let filtered = allMasterList;
  if (activeStatusFilter) {
    filtered = filtered.filter(item => item.emro_status === activeStatusFilter);
  }
  if (activeCategoryFilter) {
    filtered = filtered.filter(item =>
      item.gse.startsWith(`TLM-${activeCategoryFilter}`) ||
      item.gse.includes(`-${activeCategoryFilter}-`) ||
      (item.type && item.type.toUpperCase() === activeCategoryFilter.toUpperCase())
    );
  }
  if (query) {
    filtered = filtered.filter(item =>
      item.gse.toLowerCase().includes(query) ||
      item.type.toLowerCase().includes(query) ||
      item.description.toLowerCase().includes(query) ||
      item.sn.toLowerCase().includes(query) ||
      (item.emro_status && item.emro_status.toLowerCase().includes(query)) ||
      (item.brand && item.brand.toLowerCase().includes(query))
    );
  }
  renderMasterTable(filtered);
}

function filterByEmroStatus(status) {
  activeStatusFilter = status;
  document.querySelectorAll('.status-pill').forEach(btn => {
    const val = btn.dataset.status || '';
    const isActive = val === status;
    btn.className = isActive
      ? "status-pill px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-950 font-semibold transition flex items-center gap-1.5 cursor-pointer"
      : "status-pill px-2.5 py-1 rounded-lg bg-[#111113] text-zinc-300 border border-zinc-800 hover:border-zinc-700 transition flex items-center gap-1.5 cursor-pointer";
  });
  filterMasterTable(document.getElementById('masterSearchInput').value);
}

function filterMasterByCategory(cat) {
  activeCategoryFilter = cat;
  document.querySelectorAll('.cat-pill').forEach(btn => {
    const val = btn.dataset.cat || '';
    const isActive = val === cat;
    btn.className = isActive
      ? "cat-pill px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-950 font-semibold transition cursor-pointer"
      : "cat-pill px-2.5 py-1 rounded-lg bg-[#111113] text-zinc-300 border border-zinc-800 hover:border-zinc-700 transition cursor-pointer";
  });
  filterMasterTable(document.getElementById('masterSearchInput').value);
}

// Work Order History Logs
let allHistoryItems = [];
let currentHistoryFilter = '';
let currentHistoryQuery = '';

async function fetchHistoryLogs() {
  const refreshIcon = document.getElementById('histRefreshIcon');
  if (refreshIcon) refreshIcon.classList.add('fa-spin');

  try {
    let url = '/api/history';
    const params = new URLSearchParams();
    if (currentHistoryFilter) params.append('type', currentHistoryFilter);
    if (currentHistoryQuery) params.append('q', currentHistoryQuery);
    const qStr = params.toString();
    if (qStr) url += '?' + qStr;

    const res = await fetch(url);
    const data = await res.json();

    const totalBadge = document.getElementById('historyTotalBadge');
    if (totalBadge) totalBadge.innerText = data.total || 0;
    const histTotalEl = document.getElementById('histTotalCount');
    if (histTotalEl) histTotalEl.innerText = (data.total || 0).toLocaleString();
    const histPmEl = document.getElementById('histPmCount');
    if (histPmEl) histPmEl.innerText = (data.pm_count || 0).toLocaleString();
    const histCmEl = document.getElementById('histCmCount');
    if (histCmEl) histCmEl.innerText = (data.cm_count || 0).toLocaleString();

    const pillAll = document.getElementById('histPillAllCount');
    if (pillAll) pillAll.innerText = data.total || 0;
    const pillPm = document.getElementById('histPillPmCount');
    if (pillPm) pillPm.innerText = data.pm_count || 0;
    const pillCm = document.getElementById('histPillCmCount');
    if (pillCm) pillCm.innerText = data.cm_count || 0;

    const label = document.getElementById('histResultCountLabel');
    if (label) {
      label.innerText = `แสดงผลลัพธ์ ${data.filtered_count || 0} จากประวัติทั้งหมด ${data.total || 0} รายการ`;
    }

    allHistoryItems = data.items || [];
    renderHistoryTable(allHistoryItems);
    renderHistoryCards(allHistoryItems);
  } catch (err) {
    console.error("Failed to fetch history logs:", err);
    const tbody = document.getElementById('historyTableBody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="9" class="p-6 text-center text-rose-400 font-sans text-xs">เกิดข้อผิดพลาดในการโหลดประวัติ: ${escapeHtml(err)}</td></tr>`;
    }
  } finally {
    if (refreshIcon) setTimeout(() => refreshIcon.classList.remove('fa-spin'), 400);
  }
}

function renderHistoryTable(items) {
  const tbody = document.getElementById('historyTableBody');
  if (!tbody) return;

  if (!items || items.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="p-8 text-center text-zinc-500 font-sans text-xs">ไม่พบประวัติใบงานที่ตรงกับเงื่อนไขการค้นหา</td></tr>`;
    return;
  }

  tbody.innerHTML = items.map((r, idx) => {
    const prio = (r.priority || 'SCHED').toUpperCase();
    const isPm = prio === 'SCHED' || prio === 'PM';
    const typeBadge = isPm
      ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"><span class="w-1 h-1 rounded-full bg-emerald-400"></span>PM</span>`
      : `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20"><span class="w-1 h-1 rounded-full bg-amber-400"></span>CM</span>`;
    const woNum = r.wo_number || '-';
    const user = r.user || 'TL248005';
    const dateStr = r.created_at || r.date || '-';
    return `
      <tr class="hover:bg-zinc-900/60 transition">
        <td class="p-3 text-center text-zinc-500 text-xs">${idx + 1}</td>
        <td class="p-3 text-center text-zinc-400 text-xs whitespace-nowrap">${escapeHtml(dateStr)}</td>
        <td class="p-3 text-center">${typeBadge}</td>
        <td class="p-3 font-semibold text-zinc-100 text-xs">
          <span class="cursor-pointer hover:text-emerald-400 transition inline-flex items-center gap-1" onclick="copyText('${escapeHtml(woNum)}', this)" title="คลิกเพื่อคัดลอก">
            <span>${escapeHtml(woNum)}</span>
            <i class="fa-regular fa-copy text-[10px] text-zinc-500"></i>
          </span>
        </td>
        <td class="p-3 font-medium text-zinc-200 text-xs">${escapeHtml(r.gse || '-')}</td>
        <td class="p-3 text-zinc-400 text-xs">${escapeHtml(r.sn || '-')}</td>
        <td class="p-3 text-zinc-300 text-xs font-sans">${escapeHtml(r.description || '-')}</td>
        <td class="p-3 text-center text-zinc-400 text-xs font-mono">${escapeHtml(user)}</td>
        <td class="p-3 text-center"><span class="inline-flex items-center gap-1 text-[11px] font-sans font-medium text-emerald-400"><i class="fa-solid fa-check text-[10px]"></i> สำเร็จ</span></td>
      </tr>
    `;
  }).join('');
}

function renderHistoryCards(items) {
  const container = document.getElementById('historyCardsView');
  if (!container) return;

  if (!items || items.length === 0) {
    container.innerHTML = `<div class="col-span-full p-8 text-center text-zinc-500 font-sans bg-[#111113] rounded-xl border border-dashed border-zinc-800 text-xs">ไม่พบประวัติใบงานที่ตรงกับเงื่อนไขการค้นหา</div>`;
    return;
  }

  container.innerHTML = items.map((r, idx) => {
    const prio = (r.priority || 'SCHED').toUpperCase();
    const isPm = prio === 'SCHED' || prio === 'PM';
    const typeBadge = isPm
      ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"><span class="w-1 h-1 rounded-full bg-emerald-400"></span>PM</span>`
      : `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20"><span class="w-1 h-1 rounded-full bg-amber-400"></span>CM</span>`;
    const woNum = r.wo_number || '-';
    return `
      <div class="bg-[#111113] border border-zinc-800/80 hover:border-zinc-700 rounded-xl p-4 space-y-2.5 transition">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5">
            <span class="text-xs font-mono text-zinc-500">#${idx + 1}</span>
            ${typeBadge}
          </div>
          <span class="text-[10px] font-mono text-zinc-500">${escapeHtml(r.created_at || r.date || '-')}</span>
        </div>
        <div>
          <div class="text-[11px] text-zinc-500">เลขที่ใบงาน (W/O)</div>
          <div class="text-base font-semibold font-mono text-white flex items-center justify-between mt-0.5">
            <span>${escapeHtml(woNum)}</span>
            <button type="button" onclick="copyText('${escapeHtml(woNum)}', this)" class="text-xs text-zinc-400 hover:text-white px-2 py-1 bg-zinc-900 border border-zinc-800 rounded-md transition cursor-pointer" title="คลิกเพื่อคัดลอก">
              <i class="fa-regular fa-copy"></i>
            </button>
          </div>
        </div>
        <div class="text-xs border-t border-zinc-800/80 pt-2 space-y-1">
          <div class="flex justify-between gap-2"><span class="text-zinc-500">อุปกรณ์:</span> <span class="font-medium font-mono text-zinc-200 truncate">${escapeHtml(r.gse || '-')} (${escapeHtml(r.sn || '-')})</span></div>
          <div class="flex justify-between gap-2"><span class="text-zinc-500">อาการ:</span> <span class="text-zinc-300 text-right truncate max-w-[170px]">${escapeHtml(r.description || '-')}</span></div>
          <div class="flex justify-between gap-2"><span class="text-zinc-500">ผู้เปิด:</span> <span class="font-mono text-zinc-400">${escapeHtml(r.user || 'TL248005')}</span></div>
        </div>
      </div>
    `;
  }).join('');
}

function filterHistoryType(type) {
  currentHistoryFilter = type;
  ['all', 'pm', 'cm'].forEach(t => {
    const btn = document.getElementById(`histFilter-${t}`);
    if (!btn) return;
    const matches = (type === '' && t === 'all') || (type.toLowerCase() === t);
    btn.className = matches
      ? "hist-filter-pill px-3 py-1.5 rounded-lg bg-zinc-100 text-zinc-950 font-semibold transition flex items-center gap-1.5 cursor-pointer"
      : "hist-filter-pill px-3 py-1.5 rounded-lg bg-[#111113] hover:bg-zinc-800 text-zinc-300 border border-zinc-800 font-medium transition flex items-center gap-1.5 cursor-pointer";
  });
  fetchHistoryLogs();
}

let searchHistoryDebounce = null;
function onSearchHistory(query) {
  currentHistoryQuery = (query || '').trim();
  clearTimeout(searchHistoryDebounce);
  searchHistoryDebounce = setTimeout(fetchHistoryLogs, 250);
}

function setHistoryViewMode(mode) {
  historyViewMode = mode;
  const cardContainer = document.getElementById('historyCardsView');
  const tableWrapper = document.getElementById('historyTableWrapper');
  const btnCard = document.getElementById('btnHistViewCard');
  const btnTable = document.getElementById('btnHistViewTable');
  if (cardContainer) cardContainer.classList.toggle('hidden', mode !== 'card');
  if (tableWrapper) tableWrapper.classList.toggle('hidden', mode !== 'table');
  updateSegmentedButtons(btnCard, btnTable, mode);
}

function copyHistoryWoNumbers() {
  const valid = allHistoryItems.filter(r => r && r.wo_number);
  if (valid.length === 0) {
    alert("ไม่มีเลข W/O ในรายการ");
    return;
  }
  const lines = valid.map(r => {
    const gse = (r.gse || '').trim();
    const desc = (r.description || '').trim();
    const wo = (r.wo_number || '').trim();
    return `${gse}\t${desc}\t${wo}`;
  });
  copyText(lines.join('\n'));
  showCopyToast(`คัดลอก 3 คอลัมน์ (${valid.length} รายการ) สำหรับวางใน Excel/Sheets แล้ว`);
}
