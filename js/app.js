(function () {
  const core = window.ParkCore;
  const qrBatch = window.ParkQrBatch;
  const feeClient = window.ParkFeeClient;

  const KEY_PLATES = 'park_h5_plates_v1';
  const KEY_PRIMARY = 'park_h5_primary_plate_v1';
  const KEY_LOTS = 'park_h5_lots_v1';
  const KEY_PINNED = 'park_h5_pinned_v1';
  const KEY_INSTALL_DISMISSED = 'park_h5_install_dismissed_v1';
  const KEY_DISMISSED_SEEDS = 'park_h5_dismissed_seeds_v1';
  let deferredInstallPrompt = null;
  const ALPHA_ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
    ['Z', 'X', 'C', 'V', 'B', 'N', 'M']
  ];
  const SUFFIX_KEYS = ['挂', '学', '警', '港', '澳'];

  const state = {
    plates: [],
    primaryPlate: '',
    lots: [],
    renderedLots: [],
    pinnedId: '',
    loading: false,
    refreshQueued: false,
    dataVersion: 0,
    lastQueryAt: 0,
    kbPlate: '粤',
    kbProvinceMode: false,
    editingLotId: null,
    fallbackLot: null,
    fallbackMode: '',
    formLocation: null,
    formMeta: {},
    formProvider: 'generic',
    formCapabilities: { autoQuery: false, authRequired: false },
    pendingBatch: [],
    pendingShareLots: []
  };

  const $ = (id) => document.getElementById(id);

  function loadDismissedSeeds() {
    try {
      const list = JSON.parse(localStorage.getItem(KEY_DISMISSED_SEEDS) || '[]');
      return new Set(Array.isArray(list) ? list : []);
    } catch { return new Set(); }
  }

  function saveDismissedSeeds(set) {
    localStorage.setItem(KEY_DISMISSED_SEEDS, JSON.stringify(Array.from(set)));
  }

  function loadStorage() {
    try {
      const p = JSON.parse(localStorage.getItem(KEY_PLATES) || '[]');
      state.plates = Array.isArray(p) ? p.map(core.normalizePlate).filter(Boolean) : [];
    } catch { state.plates = []; }
    state.primaryPlate = core.normalizePlate(localStorage.getItem(KEY_PRIMARY) || '') || state.plates[0] || '';
    const storedLots = localStorage.getItem(KEY_LOTS);
    if (storedLots === null) {
      const now = Date.now();
      state.lots = core.SEED_LOTS.map((seed, i) => Object.assign({
        _id: seed._id || `seed_${now}_${i}`,
        useCount: 0,
        lastUsedAt: 0,
        createdAt: now,
        updatedAt: now
      }, seed));
      saveLots();
    } else {
      try {
        const l = JSON.parse(storedLots || '[]');
        state.lots = Array.isArray(l) ? l : [];
      } catch { state.lots = []; }
      if (state.lots.length > 0 && typeof core.mergeMissingSeeds === 'function') {
        const merged = core.mergeMissingSeeds(state.lots, core.SEED_LOTS, loadDismissedSeeds());
        if (merged.addedCount > 0) {
          state.lots = merged.lots;
          saveLots();
        }
      }
    }

    state.pinnedId = localStorage.getItem(KEY_PINNED) || '';
    if (!state.pinnedId) {
      const defaultPin = state.lots.find((l) => l._id === 'seed_kapark_1');
      state.pinnedId = defaultPin ? defaultPin._id : '';
    }
    if (state.pinnedId && !state.lots.some((l) => l._id === state.pinnedId)) {
      state.pinnedId = '';
    }
  }

  function bumpDataVersion() {
    state.dataVersion += 1;
  }

  function savePlates() {
    localStorage.setItem(KEY_PLATES, JSON.stringify(state.plates));
    localStorage.setItem(KEY_PRIMARY, state.primaryPlate || '');
    bumpDataVersion();
  }

  function saveLots(trackChange = true) {
    localStorage.setItem(KEY_LOTS, JSON.stringify(state.lots));
    if (trackChange) bumpDataVersion();
  }

  function savePinned() {
    localStorage.setItem(KEY_PINNED, state.pinnedId || '');
    bumpDataVersion();
  }

  function isWeChat() {
    return /MicroMessenger/i.test(navigator.userAgent || '');
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function maybeShowInstallBar() {
    if (isStandalone() || isWeChat() || localStorage.getItem(KEY_INSTALL_DISMISSED) === '1') return;
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent || '');
    if (deferredInstallPrompt || isIos) $('installBar').classList.remove('hidden');
  }

  function haptic(ms = 6) {
    if (!navigator.vibrate) return;
    try { navigator.vibrate(ms); } catch {}
  }

  function attachRipple(el) {
    el.addEventListener('pointerdown', (event) => {
      if (event.button && event.button !== 0) return;
      if (event.target && event.target.closest && event.target.closest('button')) return;
      const rect = el.getBoundingClientRect();
      const ripple = document.createElement('span');
      ripple.className = 'ripple';
      ripple.style.left = `${event.clientX - rect.left}px`;
      ripple.style.top = `${event.clientY - rect.top}px`;
      el.appendChild(ripple);
      setTimeout(() => ripple.remove(), 700);
    });
  }

  let toastTimer = null;
  function showToast(msg, duration = 2200) {
    const el = $('toast');
    el.classList.add('hidden');
    el.textContent = msg;
    void el.offsetWidth;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  function copyTextSync(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {}
  }

  function getLocationSoft() {
    return new Promise((resolve) => {
      if (!navigator.geolocation || !state.lots.some((l) => l.location)) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => resolve(null),
        { timeout: 3000, maximumAge: 60000 }
      );
    });
  }

  function renderPlatePill() {
    const dot = $('plateDot');
    const txt = $('plateText');
    $('plateBtn').classList.toggle('has-plate', Boolean(state.primaryPlate));
    if (state.primaryPlate) {
      txt.textContent = core.formatPlate(state.primaryPlate);
      dot.classList.toggle('plate-dot-nev', core.isNevPlate(state.primaryPlate));
    } else {
      txt.textContent = '设置车牌';
      dot.classList.remove('plate-dot-nev');
    }
  }

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function togglePin(lot) {
    const pinned = state.pinnedId === lot._id;
    haptic(8);
    state.pinnedId = pinned ? '' : lot._id;
    savePinned();
    showToast(pinned ? '已取消置顶' : `已置顶：${lot.name}`);
    state.renderedLots = core.sortLots(state.renderedLots, null, state.pinnedId);
    refreshFees();
  }

  function makePinButton(lot) {
    const pinned = state.pinnedId === lot._id;
    const btn = createEl('button', `pin-btn ${pinned ? 'pin-btn-active' : ''}`);
    btn.type = 'button';
    btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16l-6-4-6 4Z"/></svg><span>${pinned ? '已置顶' : '置顶'}</span>`;
    btn.setAttribute('aria-label', pinned ? `取消置顶${lot.name}` : `置顶${lot.name}`);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePin(lot);
    });
    return btn;
  }

  function getLotFlags(lot) {
    const fee = lot.fee || {};
    const feeYuan = Number(fee.feeYuan) || 0;
    const isUnpaid = lot.priorityGroup === 'unpaid' || feeYuan > 0;
    const isFree = !isUnpaid && (lot.priorityGroup === 'free_in_park' || fee.status === 'free_in_park');
    const isNearby = !isUnpaid && !isFree && lot.priorityGroup === 'nearby';
    return { fee, feeYuan, isUnpaid, isFree, isNearby };
  }

  function subTextFor(lot, fee, flags) {
    if (flags.isUnpaid) return lot.address || '提前缴费 · 闸口直接通行';
    if (flags.isFree) return '在场免费期内 · 点击直达';
    if (flags.isNearby) return '附近停车场 · 点击直达';
    if (!state.primaryPlate) return '设置车牌后自动显示停车费';
    if (fee.status === 'no_order') return '暂无需缴费 · 点击直达';
    if (lot.provider === 'wx_shortlink' || fee.status === 'shortlink') return '小程序短链 · 复制去微信打开';
    if (lot.provider === 'wx_minicode' || fee.status === 'minicode') return '微信小程序 · 扫码或复制名称';
    if (lot.provider === 'phone580' || fee.status === 'auth_required') {
      return isWeChat() ? '微信内点击直达缴费' : '点击看码 / 去微信打开';
    }
    if (lot.provider === 'ydt' || fee.status === 'direct') return '一点停 · 点击直达查费';
    if (fee.status === 'error') return fee.message || '查费超时 · 点击直达';
    if (lot.provider === 'kapark') return '支持自动查费 · 点击直达';
    if (!lot.qrContent && lot.fallbackImage) return '点击查看原图长按识码';
    return '点击一键直达缴费';
  }

  function payLabelFor(lot, fee, isUnpaid) {
    if (isUnpaid) return '立即缴费';
    if (lot.provider === 'wx_minicode' || fee.status === 'minicode') return '打开小程序码';
    if (lot.provider === 'phone580' && !isWeChat()) return '查看二维码 / 去微信';
    if (lot.provider === 'ydt' || fee.status === 'direct') return '去查费缴费';
    return '去缴费';
  }

  function makeLotThumb(lot, className) {
    const btn = createEl('button', className);
    btn.type = 'button';
    btn.setAttribute('aria-label', `查看${lot.name}二维码`);
    if (lot.fallbackImage) {
      const img = document.createElement('img');
      img.src = lot.fallbackImage;
      img.alt = '';
      img.loading = 'lazy';
      btn.appendChild(img);
    } else {
      const letter = (String(lot.name || 'P').trim().slice(0, 1) || 'P');
      btn.appendChild(createEl('span', 'thumb-letter', letter));
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic(5);
      openFallback(lot, lot.provider);
    });
    return btn;
  }

  function buildFocusFee(lot, flags) {
    const { fee, feeYuan, isUnpaid, isFree } = flags;
    const box = createEl('div', 'focus-fee');
    if (isUnpaid) {
      box.classList.add('is-unpaid');
      box.appendChild(createEl('div', 'focus-fee-label', '待缴停车费'));
      const amount = createEl('div', 'focus-amount');
      amount.appendChild(createEl('span', 'focus-yen', '¥'));
      amount.appendChild(createEl('span', 'focus-num', feeYuan.toFixed(2)));
      box.appendChild(amount);
      const metaText = [fee.durationText, fee.couponHint].filter(Boolean).join(' · ');
      if (metaText) box.appendChild(createEl('div', 'focus-meta', metaText));
      return box;
    }
    if (isFree) {
      box.appendChild(createEl('div', 'focus-fee-label', '当前状态'));
      box.appendChild(createEl('div', 'focus-fee-value', '在场免费期内'));
      if (fee.durationText) box.appendChild(createEl('div', 'focus-meta', fee.durationText));
      return box;
    }

    let label = '当前状态';
    let value = '可直接前往官方缴费';
    if (!state.primaryPlate) {
      label = '自动查费';
      value = '尚未设置车牌';
    } else if (fee.status === 'no_order') {
      value = '暂无待缴费用';
    } else if (fee.status === 'error') {
      label = '查询提示';
      value = fee.message || '查费超时';
    } else if (lot.provider === 'ydt' || fee.status === 'direct') {
      label = '一点停';
      value = '直达官方查费页';
    } else if (lot.provider === 'phone580' || fee.status === 'auth_required') {
      label = '缴费方式';
      value = isWeChat() ? '微信内直达缴费' : '查看二维码 / 去微信';
    } else if (lot.provider === 'wx_minicode' || fee.status === 'minicode') {
      label = '小程序码';
      value = '扫码或复制名称';
    } else if (lot.provider === 'wx_shortlink' || fee.status === 'shortlink') {
      label = '微信小程序';
      value = '复制短链去微信打开';
    }
    box.appendChild(createEl('div', 'focus-fee-label', label));
    box.appendChild(createEl('div', 'focus-fee-value', value));
    if (!state.primaryPlate) {
      const plateBtn = createEl('button', 'focus-plate-cta', '去设置车牌');
      plateBtn.type = 'button';
      plateBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        haptic(5);
        openPlateSheet();
      });
      box.appendChild(plateBtn);
    }
    return box;
  }

  function renderFocusCard(lot) {
    const el = $('focusCard');
    const flags = getLotFlags(lot);
    el.className = `focus-card ${flags.isUnpaid ? 'is-unpaid' : 'is-neutral'}`;
    el.innerHTML = '';

    const top = createEl('div', 'focus-top');
    const pinLabel = createEl('div', 'focus-pin-label');
    pinLabel.appendChild(createEl('span', 'focus-pin-dot'));
    pinLabel.appendChild(document.createTextNode('当前置顶'));
    top.appendChild(pinLabel);

    const tools = createEl('div', 'focus-tools');
    const qrBtn = createEl('button', 'focus-tool', '二维码');
    qrBtn.type = 'button';
    qrBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic(5);
      openFallback(lot, lot.provider);
    });
    const editBtn = createEl('button', 'focus-tool', '编辑');
    editBtn.type = 'button';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditLot(lot);
    });
    tools.appendChild(qrBtn);
    tools.appendChild(editBtn);
    top.appendChild(tools);
    el.appendChild(top);

    const main = createEl('div', 'focus-main');
    main.appendChild(makeLotThumb(lot, 'focus-thumb'));
    const info = createEl('div', 'focus-info');
    info.appendChild(createEl('div', 'focus-name', lot.name));
    info.appendChild(createEl('div', 'focus-sub', lot.address || subTextFor(lot, flags.fee, flags)));
    info.appendChild(buildFocusFee(lot, flags));
    main.appendChild(info);
    el.appendChild(main);

    const actions = createEl('div', 'focus-actions');
    const payBtn = createEl('button', 'focus-pay', payLabelFor(lot, flags.fee, flags.isUnpaid));
    payBtn.type = 'button';
    payBtn.addEventListener('click', () => {
      haptic(8);
      openLotPay(lot);
    });
    const unpinBtn = createEl('button', 'focus-unpin', '取消置顶');
    unpinBtn.type = 'button';
    unpinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePin(lot);
    });
    actions.appendChild(payBtn);
    actions.appendChild(unpinBtn);
    el.appendChild(actions);
  }

  function buildLotCard(lot, index) {
    const flags = getLotFlags(lot);
    const { fee, feeYuan, isUnpaid, isFree, isNearby } = flags;
    const card = createEl('article', 'card');
    if (isUnpaid) card.classList.add('card-unpaid');
    else if (isFree || isNearby) card.classList.add('card-focus');
    card.style.setProperty('--i', String(index));
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `${lot.name}，点击缴费`);
    attachRipple(card);
    card.addEventListener('click', () => {
      haptic(6);
      openLotPay(lot);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        haptic(6);
        openLotPay(lot);
      }
    });

    const main = createEl('div', 'card-main');
    main.appendChild(makeLotThumb(lot, 'lot-thumb'));
    const body = createEl('div', 'card-body');

    const titleRow = createEl('div', 'card-title-row');
    titleRow.appendChild(createEl('div', 'lot-name', lot.name));
    const more = createEl('button', 'more-btn', '⋯');
    more.type = 'button';
    more.setAttribute('aria-label', `编辑${lot.name}`);
    more.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditLot(lot);
    });
    titleRow.appendChild(more);
    body.appendChild(titleRow);

    if (isUnpaid) {
      const feeRow = createEl('div', 'card-fee-row');
      feeRow.appendChild(createEl('span', 'badge-unpaid', '待缴费'));
      const feeWrap = createEl('div', 'fee-wrap');
      feeWrap.appendChild(createEl('span', 'fee-symbol', '¥'));
      feeWrap.appendChild(createEl('span', 'fee-num', feeYuan.toFixed(2)));
      feeRow.appendChild(feeWrap);
      body.appendChild(feeRow);
      const metaText = [fee.durationText, fee.couponHint].filter(Boolean).join(' · ');
      if (metaText) body.appendChild(createEl('div', 'unpaid-meta', metaText));
    } else {
      body.appendChild(createEl('div', 'lot-sub', subTextFor(lot, fee, flags)));
      if (isFree) {
        body.appendChild(createEl('span', 'badge-green',
          fee.durationText ? `免费期内 · ${fee.durationText}` : '在场免费期内'));
      } else if (isNearby) {
        body.appendChild(createEl('span', 'badge-green', core.formatDistance(lot.distanceMeters)));
      }
    }
    main.appendChild(body);
    card.appendChild(main);

    const footer = createEl('div', 'card-footer');
    footer.appendChild(makePinButton(lot));
    const pay = createEl('span', `pay-btn ${isUnpaid ? 'pay-btn-hot' : ''}`,
      isUnpaid ? '立即缴费' : payLabelFor(lot, fee, false));
    footer.appendChild(pay);
    card.appendChild(footer);
    return card;
  }

  function syncRenderedWithState() {
    const oldById = new Map(state.renderedLots.map((item) => [item._id, item]));
    state.renderedLots = state.lots.map((lot) => {
      const old = oldById.get(lot._id);
      if (!old) return lot;
      return Object.assign({}, lot, {
        fee: old.fee,
        priorityGroup: old.priorityGroup,
        distanceMeters: old.distanceMeters
      });
    });
    if (state.renderedLots.length > 0) {
      state.renderedLots = core.sortLots(state.renderedLots, null, state.pinnedId);
    }
  }

  function renderLots() {
    const listEl = $('lotList');
    const focusEl = $('focusCard');
    const listHead = $('listHead');
    const emptyEl = $('emptyState');
    const footEl = $('footHint');
    listEl.innerHTML = '';

    if (state.lots.length === 0) {
      emptyEl.classList.remove('hidden');
      footEl.classList.add('hidden');
      focusEl.classList.add('hidden');
      listHead.classList.add('hidden');
      $('statusBar').classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    const items = state.renderedLots.length > 0 ? state.renderedLots : state.lots;
    const pinned = state.pinnedId ? items.find((lot) => lot._id === state.pinnedId) : null;
    const others = pinned ? items.filter((lot) => lot._id !== pinned._id) : items;

    if (pinned) {
      renderFocusCard(pinned);
      focusEl.classList.remove('hidden');
    } else {
      focusEl.classList.add('hidden');
      focusEl.innerHTML = '';
    }

    if (others.length > 0) {
      listHead.classList.remove('hidden');
      $('listTitle').textContent = pinned ? '其他停车场' : '全部停车场';
      $('lotCount').textContent = `${others.length} 个`;
      footEl.classList.remove('hidden');
    } else {
      listHead.classList.add('hidden');
      footEl.classList.add('hidden');
    }

    others.forEach((lot, index) => {
      listEl.appendChild(buildLotCard(lot, index));
    });
  }

  async function refreshFees() {
    if (state.lots.length === 0) {
      state.renderedLots = [];
      state.refreshQueued = false;
      renderLots();
      $('statusBar').classList.add('hidden');
      return;
    }
    // 先让界面反映最新本地数据，避免查费期间仍显示编辑前内容
    syncRenderedWithState();
    renderLots();
    if (state.loading) {
      state.refreshQueued = true;
      return;
    }
    state.loading = true;
    $('refreshBtn').classList.add('spinning');

    const statusBar = $('statusBar');
    statusBar.classList.remove('hidden');
    statusBar.classList.add('loading');
    $('statusLeft').textContent = '正在查询费用…';
    $('statusRight').textContent = '';

    try {
      while (true) {
        state.refreshQueued = false;
        if (state.lots.length === 0) {
          state.renderedLots = [];
          state.lastQueryAt = Date.now();
          statusBar.classList.add('hidden');
          renderLots();
          break;
        }
        const version = state.dataVersion;
        const snapshot = state.lots.map((lot) => Object.assign({}, lot));
        const plate = state.primaryPlate;
        const pinnedId = state.pinnedId;
        const loc = await getLocationSoft();
        // 查询期间编辑/删除/置顶/换车牌：丢弃旧结果，用最新数据重查
        if (version !== state.dataVersion || state.refreshQueued) continue;
        const res = await feeClient.queryFees(snapshot, plate, loc, pinnedId);
        if (version !== state.dataVersion || state.refreshQueued) continue;
        state.renderedLots = res.items || snapshot;
        state.lastQueryAt = Date.now();
        const d = new Date();
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        const unpaid = (res.summary && res.summary.unpaidCount) || 0;
        $('statusLeft').textContent = unpaid > 0 ? `${unpaid} 个待缴费` : '当前无待缴费用';
        $('statusRight').textContent = `${hh}:${mm} 已更新`;
        renderLots();
        break;
      }
    } catch {
      $('statusLeft').textContent = '查询异常，点击卡片仍可直达';
      $('statusRight').textContent = '';
      syncRenderedWithState();
      renderLots();
    } finally {
      state.loading = false;
      statusBar.classList.remove('loading');
      $('refreshBtn').classList.remove('spinning');
      if (state.refreshQueued) {
        state.refreshQueued = false;
        refreshFees();
      }
    }
  }

  function openWeChatScheme() {
    if (isWeChat()) return;
    try {
      const link = document.createElement('a');
      link.href = 'weixin://';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => link.remove(), 500);
    } catch {
      try { window.location.href = 'weixin://'; } catch {}
    }
  }

  function openFallback(lot, mode) {
    state.fallbackLot = lot;
    state.fallbackMode = mode || lot.provider || 'generic';
    const isMini = state.fallbackMode === 'wx_minicode' || lot.provider === 'wx_minicode';
    const hasImage = Boolean(lot.fallbackImage);
    const img = $('fallbackImg');
    img.parentElement.classList.toggle('hidden', !hasImage);
    if (hasImage) img.src = lot.fallbackImage;
    $('fallbackTitle').textContent = lot.name;
    $('fallbackTip').textContent = isMini
      ? '微信内长按图片可直接识别进入小程序；其他浏览器请保存到相册，用微信扫一扫 → 相册识别，或复制名称去微信搜索。'
      : '在微信内打开可直接进入缴费页；当前浏览器请复制链接粘贴到微信聊天打开，或扫码缴费。';
    $('fallbackCopyBtn').hidden = isMini ? false : !lot.qrContent;
    $('fallbackCopyBtn').textContent = isMini ? '复制小程序名' : '复制缴费链接';
    $('fallbackWxBtn').textContent = isMini ? '复制并打开微信' : '复制链接并打开微信';
    const save = $('fallbackSaveBtn');
    save.hidden = !hasImage;
    if (hasImage) {
      save.href = lot.fallbackImage;
      save.download = `${lot.name}-二维码.jpg`;
    }
    $('fallbackModalMask').classList.remove('hidden');
  }

  function openLotPay(lot) {
    const shortInfo = core.extractWxShortLink((lot.meta && lot.meta.shortLink) || lot.qrContent || '');
    const idx = state.lots.findIndex((x) => x._id === lot._id);
    if (idx >= 0) {
      state.lots[idx].useCount = (Number(state.lots[idx].useCount) || 0) + 1;
      state.lots[idx].lastUsedAt = Date.now();
      saveLots(false);
    }

    if (lot.provider === 'wx_minicode') {
      openFallback(lot, 'wx_minicode');
      return;
    }

    if (shortInfo) {
      copyTextSync(shortInfo.shortLink);
      showToast('已复制小程序短链，正在打开微信…', 2000);
      openWeChatScheme();
      return;
    }

    if (lot.provider === 'phone580' && !isWeChat()) {
      openFallback(lot, 'phone580');
      return;
    }

    const targetUrl = core.buildPayTargetUrl(lot, state.primaryPlate);
    if (targetUrl) {
      if (state.primaryPlate) copyTextSync(state.primaryPlate);
      showToast(state.primaryPlate ? '正在直达缴费页…' : '正在跳转缴费…', 1500);
      setTimeout(() => {
        window.location.href = targetUrl;
      }, 80);
      return;
    }

    if (lot.fallbackImage) {
      openFallback(lot, lot.provider);
      return;
    }

    showToast('未配置有效的缴费链接');
  }

  // Plate Sheet & Keyboard
  function openPlateSheet() {
    if (state.plates.length === 0) {
      openKeyboard('粤');
      return;
    }
    const list = $('plateList');
    list.innerHTML = '';
    state.plates.forEach((p) => {
      const item = createEl('div', `plate-item ${p === state.primaryPlate ? 'plate-item-active' : ''}`);
      item.appendChild(createEl('span', 'plate-item-text', core.formatPlate(p)));
      const right = createEl('div', 'plate-item-right');
      if (p === state.primaryPlate) right.appendChild(createEl('span', 'plate-current', '当前'));
      const del = createEl('button', 'plate-del', '删除');
      del.type = 'button';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        state.plates = state.plates.filter((x) => x !== p);
        if (state.primaryPlate === p) state.primaryPlate = state.plates[0] || '';
        savePlates();
        renderPlatePill();
        if (state.plates.length === 0) $('plateSheetMask').classList.add('hidden');
        else openPlateSheet();
        refreshFees();
      });
      right.appendChild(del);
      item.appendChild(right);
      item.addEventListener('click', () => {
        state.primaryPlate = p;
        savePlates();
        renderPlatePill();
        $('plateSheetMask').classList.add('hidden');
        refreshFees();
      });
      list.appendChild(item);
    });
    $('plateSheetMask').classList.remove('hidden');
  }

  function renderKeyboard() {
    const slotsEl = $('kbSlots');
    slotsEl.innerHTML = '';
    for (let i = 0; i < 8; i += 1) {
      const ch = state.kbPlate[i] || '';
      const slot = createEl('div', `pk-slot ${i === 7 ? 'pk-slot-nev' : ''} ${state.kbPlate.length === i ? 'pk-slot-active' : ''}`);
      if (ch) slot.textContent = ch;
      else if (i === 7) slot.appendChild(createEl('span', 'pk-nev-hint', '新能源'));
      slot.addEventListener('click', () => {
        state.kbProvinceMode = i === 0;
        renderKeyboard();
      });
      slotsEl.appendChild(slot);
    }

    const doneBtn = $('kbDoneBtn');
    doneBtn.classList.toggle('pk-done-active', core.isValidPlate(state.kbPlate));

    const keysEl = $('kbKeys');
    keysEl.innerHTML = '';
    if (state.kbProvinceMode) {
      const grid = createEl('div', 'pk-grid-province');
      core.PROVINCES.forEach((prov) => {
        const b = createEl('button', 'pk-key', prov);
        b.type = 'button';
        b.addEventListener('click', () => {
          state.kbPlate = prov + state.kbPlate.slice(1);
          state.kbProvinceMode = false;
          renderKeyboard();
        });
        grid.appendChild(b);
      });
      keysEl.appendChild(grid);
    } else {
      const wrap = createEl('div', 'pk-grid-alpha');
      ALPHA_ROWS.forEach((row, rowIdx) => {
        const r = createEl('div', 'pk-row');
        row.forEach((ch) => {
          const disabled = state.kbPlate.length === 1 && rowIdx === 0;
          const b = createEl('button', `pk-key ${disabled ? 'pk-key-disabled' : ''}`, ch);
          b.type = 'button';
          b.addEventListener('click', () => {
            if (disabled || state.kbPlate.length >= 8) return;
            state.kbPlate += ch;
            renderKeyboard();
          });
          r.appendChild(b);
        });
        wrap.appendChild(r);
      });
      const last = createEl('div', 'pk-row');
      SUFFIX_KEYS.forEach((ch) => {
        const disabled = state.kbPlate.length < 6 || state.kbPlate.length >= 8;
        const b = createEl('button', `pk-key ${disabled ? 'pk-key-disabled' : ''}`, ch);
        b.type = 'button';
        b.addEventListener('click', () => {
          if (disabled) return;
          state.kbPlate += ch;
          renderKeyboard();
        });
        last.appendChild(b);
      });
      const del = createEl('button', 'pk-key pk-key-del', '删除');
      del.type = 'button';
      del.addEventListener('click', () => {
        if (!state.kbPlate) return;
        state.kbPlate = state.kbPlate.slice(0, -1);
        state.kbProvinceMode = state.kbPlate.length === 0;
        renderKeyboard();
      });
      last.appendChild(del);
      wrap.appendChild(last);
      keysEl.appendChild(wrap);
    }
  }

  function openKeyboard(initial) {
    state.kbPlate = core.normalizePlate(initial || '粤');
    state.kbProvinceMode = state.kbPlate.length === 0;
    renderKeyboard();
    $('kbMask').classList.remove('hidden');
  }

  // Add / Batch / Edit Sheet
  function openAddSheet() {
    state.editingLotId = null;
    state.formLocation = null;
    state.formMeta = {};
    state.formProvider = 'generic';
    state.formCapabilities = { autoQuery: false, authRequired: false };
    state.pendingBatch = [];
    $('addSheetTitle').textContent = '添加停车场';
    $('batchSection').classList.remove('hidden');
    $('pendingWrap').classList.add('hidden');
    $('deleteLotBtn').classList.add('hidden');
    $('formSectionLabel').textContent = '手动录入';
    $('inputName').value = '';
    $('inputUrl').value = '';
    $('providerHint').textContent = '通用停车码 · 一键直达';
    $('locText').textContent = '未记录位置';
    $('addSheetMask').classList.remove('hidden');
  }

  function openEditLot(lot) {
    state.editingLotId = lot._id;
    state.formLocation = lot.location || null;
    state.formMeta = Object.assign({}, lot.meta || {});
    state.formProvider = lot.provider || 'generic';
    state.formCapabilities = Object.assign({ autoQuery: false, authRequired: false }, lot.capabilities || {});
    $('addSheetTitle').textContent = '编辑停车场';
    $('batchSection').classList.add('hidden');
    $('deleteLotBtn').classList.remove('hidden');
    $('formSectionLabel').textContent = '停车场信息';
    $('inputName').value = lot.name || '';
    $('inputUrl').value = lot.qrContent || '';
    $('providerHint').textContent = lot.provider === 'wx_minicode'
      ? '微信小程序码 · 扫码或复制名称'
      : core.inferProviderFromUrl(lot.qrContent || '').providerLabel;
    $('locText').textContent = lot.location
      ? `已记录 (${lot.location.latitude.toFixed(4)}, ${lot.location.longitude.toFixed(4)})`
      : '未记录位置';
    $('addSheetMask').classList.remove('hidden');
  }

  function renderPendingBatch() {
    const wrap = $('pendingWrap');
    const list = $('pendingList');
    $('pendingCount').textContent = String(state.pendingBatch.length);
    list.innerHTML = '';
    if (state.pendingBatch.length === 0) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    state.pendingBatch.forEach((item, idx) => {
      const box = createEl('div', 'pending-item');
      const top = createEl('div', 'pending-top');
      const input = createEl('input', 'pending-input');
      input.type = 'text';
      input.value = item.name;
      input.placeholder = '输入停车场简称';
      input.addEventListener('input', (e) => { state.pendingBatch[idx].name = e.target.value; });
      const rm = createEl('button', 'plate-del', '移除');
      rm.type = 'button';
      rm.addEventListener('click', () => {
        state.pendingBatch.splice(idx, 1);
        renderPendingBatch();
      });
      top.appendChild(input);
      top.appendChild(rm);
      box.appendChild(top);
      box.appendChild(createEl('span', `pending-tag ${item.provider === 'kapark' ? 'pending-tag-auto' : ''}`, item.tagText));
      list.appendChild(box);
    });
  }

  function upsertLots(newLots) {
    const now = Date.now();
    newLots.forEach((lot, i) => {
      const key = core.lotKey(lot);
      const byId = lot._id ? state.lots.findIndex((x) => x._id === lot._id) : -1;
      const idx = byId >= 0 ? byId : state.lots.findIndex((x) => key && core.lotKey(x) === key);
      if (idx >= 0) {
        state.lots[idx] = Object.assign({}, state.lots[idx], lot, { updatedAt: now });
      } else {
        state.lots.push(Object.assign({
          _id: `lot_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          useCount: 0,
          lastUsedAt: 0,
          createdAt: now,
          updatedAt: now
        }, lot));
      }
    });
    saveLots();
  }

  function checkIncomingShare() {
    const hash = window.location.hash || '';
    const m = hash.match(/share=([A-Za-z0-9\-_]+)/);
    if (!m) return;
    const shared = core.decodeSharePayload(m[1]);
    if (shared.length === 0) return;
    state.pendingShareLots = shared;
    $('shareBannerText').textContent = `收到家人分享的 ${shared.length} 个停车场`;
    $('shareBanner').classList.remove('hidden');
  }

  function bindEvents() {
    $('plateBtn').addEventListener('click', openPlateSheet);
    $('closePlateSheetBtn').addEventListener('click', () => $('plateSheetMask').classList.add('hidden'));
    $('addPlateBtn').addEventListener('click', () => {
      $('plateSheetMask').classList.add('hidden');
      openKeyboard('粤');
    });

    $('kbCancelBtn').addEventListener('click', () => $('kbMask').classList.add('hidden'));
    $('kbDoneBtn').addEventListener('click', () => {
      const clean = core.normalizePlate(state.kbPlate);
      if (!core.isValidPlate(clean)) {
        showToast('请输入 7 或 8 位有效车牌');
        return;
      }
      if (!state.plates.includes(clean)) state.plates.unshift(clean);
      state.primaryPlate = clean;
      savePlates();
      renderPlatePill();
      $('kbMask').classList.add('hidden');
      refreshFees();
    });

    $('refreshBtn').addEventListener('click', refreshFees);
    $('addBtn').addEventListener('click', openAddSheet);
    $('emptyAlbumBtn').addEventListener('click', () => {
      openAddSheet();
      $('albumInput').click();
    });
    $('closeAddSheetBtn').addEventListener('click', () => $('addSheetMask').classList.add('hidden'));

    $('seedBtn').addEventListener('click', () => {
      saveDismissedSeeds(new Set());
      upsertLots(core.SEED_LOTS);
      showToast('已导入预置停车场');
      refreshFees();
    });

    $('syncSeedBtn').addEventListener('click', () => {
      saveDismissedSeeds(new Set());
      upsertLots(core.SEED_LOTS);
      $('addSheetMask').classList.add('hidden');
      showToast('已同步全部预置停车场');
      refreshFees();
    });

    $('shareBtn').addEventListener('click', () => {
      if (state.lots.length === 0) {
        showToast('请先添加停车场再分享');
        return;
      }
      const token = core.encodeSharePayload(state.lots);
      const base = window.location.href.split('#')[0];
      const shareUrl = `${base}#share=${token}`;
      copyTextSync(shareUrl);
      showToast('已复制分享链接，发给家人即可一键导入');
    });

    $('shareImportBtn').addEventListener('click', () => {
      upsertLots(state.pendingShareLots);
      state.pendingShareLots = [];
      $('shareBanner').classList.add('hidden');
      try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch {}
      showToast('已导入家人分享的停车场');
      refreshFees();
    });
    $('shareDismissBtn').addEventListener('click', () => {
      $('shareBanner').classList.add('hidden');
      try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch {}
    });

    $('albumInput').addEventListener('change', async (e) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;
      showToast(`正在识别 ${files.length} 张图片…`, 3000);
      const decodedList = await qrBatch.decodeFileList(files);
      for (let i = 0; i < decodedList.length; i += 1) {
        const res = decodedList[i];
        if (res.decoded && res.qrContent) {
          const parsed = await feeClient.parseQrSmart(res.qrContent);
          state.pendingBatch.push({
            name: parsed.name || `停车场 ${state.pendingBatch.length + 1}`,
            address: parsed.address || '',
            qrContent: res.qrContent,
            provider: parsed.provider || 'generic',
            meta: parsed.meta || {},
            capabilities: parsed.capabilities || { autoQuery: false, authRequired: false },
            tagText: parsed.providerLabel || '一键直达',
            fallbackImage: ''
          });
        } else if (res.fallbackImage) {
          state.pendingBatch.push({
            name: `未识别停车码 ${state.pendingBatch.length + 1}`,
            address: '',
            qrContent: '',
            provider: 'generic',
            meta: {},
            capabilities: { autoQuery: false, authRequired: false },
            tagText: '保留原图长按识别',
            fallbackImage: res.fallbackImage
          });
        }
      }
      e.target.value = '';
      renderPendingBatch();
      showToast(`识别完成 ${state.pendingBatch.length} 张`);
    });

    $('savePendingBtn').addEventListener('click', () => {
      upsertLots(state.pendingBatch);
      state.pendingBatch = [];
      $('addSheetMask').classList.add('hidden');
      showToast('已全部保存');
      refreshFees();
    });

    $('inputUrl').addEventListener('blur', async () => {
      const url = $('inputUrl').value.trim();
      if (!url) return;
      const parsed = await feeClient.parseQrSmart(url);
      state.formProvider = parsed.provider || 'generic';
      state.formMeta = parsed.meta || {};
      state.formCapabilities = parsed.capabilities || { autoQuery: false, authRequired: false };
      $('providerHint').textContent = parsed.providerLabel || '通用停车码 · 一键直达';
      if (!$('inputName').value.trim() && parsed.name) {
        $('inputName').value = parsed.name;
      }
    });

    $('recordLocBtn').addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('当前浏览器不支持定位');
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.formLocation = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
          $('locText').textContent = `已记录 (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`;
          showToast('已记录当前位置');
        },
        () => showToast('未获取到定位权限'),
        { timeout: 6000 }
      );
    });

    $('saveSingleBtn').addEventListener('click', () => {
      const name = $('inputName').value.trim();
      const rawUrl = $('inputUrl').value.trim();
      const qrContent = core.sanitizeLotTarget(rawUrl);
      if (!name) { showToast('请填写停车场简称'); return; }
      if (!state.editingLotId && !qrContent) { showToast('请填写有效的 http/https 链接或 #小程序:// 短链'); return; }

      if (state.editingLotId) {
        const idx = state.lots.findIndex((x) => x._id === state.editingLotId);
        if (idx >= 0) {
          state.lots[idx] = Object.assign({}, state.lots[idx], {
            name,
            qrContent: qrContent || state.lots[idx].qrContent,
            provider: state.formProvider,
            meta: state.formMeta,
            capabilities: state.formCapabilities,
            location: state.formLocation,
            updatedAt: Date.now()
          });
          saveLots();
        }
      } else {
        upsertLots([{
          name,
          qrContent,
          provider: state.formProvider,
          meta: state.formMeta,
          capabilities: state.formCapabilities,
          location: state.formLocation
        }]);
      }

      $('addSheetMask').classList.add('hidden');
      showToast('已保存');
      refreshFees();
    });

    $('deleteLotBtn').addEventListener('click', () => {
      if (!state.editingLotId) return;
      const target = state.lots.find((x) => x._id === state.editingLotId);
      if (target) {
        const dismissed = loadDismissedSeeds();
        dismissed.add(core.lotKey(target));
        if (target._id) dismissed.add(target._id);
        const seed = core.SEED_LOTS.find((s) => s._id === target._id || core.lotKey(s) === core.lotKey(target));
        if (seed) dismissed.add(core.lotKey(seed));
        saveDismissedSeeds(dismissed);
      }
      state.lots = state.lots.filter((x) => x._id !== state.editingLotId);
      state.renderedLots = state.renderedLots.filter((x) => x._id !== state.editingLotId);
      if (state.pinnedId === state.editingLotId) {
        state.pinnedId = '';
        savePinned();
      }
      saveLots();
      $('addSheetMask').classList.add('hidden');
      showToast('已删除');
      refreshFees();
    });

    $('closeFallbackBtn').addEventListener('click', () => $('fallbackModalMask').classList.add('hidden'));
    $('installClose').addEventListener('click', () => {
      localStorage.setItem(KEY_INSTALL_DISMISSED, '1');
      $('installBar').classList.add('hidden');
    });
    $('installBtn').addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        try { await deferredInstallPrompt.userChoice; } catch {}
        deferredInstallPrompt = null;
        $('installBar').classList.add('hidden');
        return;
      }
      showToast('请打开浏览器菜单，选择“添加到主屏幕”或“安装应用”', 3600);
    });
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      maybeShowInstallBar();
    });
    $('fallbackCopyBtn').addEventListener('click', () => {
      const lot = state.fallbackLot;
      if (!lot) return;
      const isMini = state.fallbackMode === 'wx_minicode' || lot.provider === 'wx_minicode';
      const text = isMini ? (lot.meta && lot.meta.appName) || lot.name : lot.qrContent || lot.name;
      copyTextSync(text);
      showToast(isMini ? `已复制“${text}”` : '已复制缴费链接');
    });
    $('fallbackWxBtn').addEventListener('click', () => {
      const lot = state.fallbackLot;
      if (!lot) return;
      const isMini = state.fallbackMode === 'wx_minicode' || lot.provider === 'wx_minicode';
      const text = isMini ? (lot.meta && lot.meta.appName) || lot.name : lot.qrContent || lot.name;
      copyTextSync(text);
      showToast(isMini ? `已复制“${text}”，正在打开微信…` : '已复制缴费链接，正在打开微信…', 2200);
      openWeChatScheme();
    });

    // Auto-close sheets when tapping backdrop
    ['plateSheetMask', 'kbMask', 'addSheetMask', 'fallbackModalMask'].forEach((id) => {
      $(id).addEventListener('click', (e) => {
        if (e.target === $(id)) $(id).classList.add('hidden');
      });
    });

    // Auto-refresh when returning from a payment H5 page in WeChat
    const onReturn = () => {
      if (!document.hidden && state.lastQueryAt > 0 && Date.now() - state.lastQueryAt > 10000) {
        refreshFees();
      }
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('pageshow', onReturn);

    // 同一浏览器多窗口/桌面图标同时打开时，保持列表一致
    window.addEventListener('storage', (event) => {
      if (!event.key || ![KEY_LOTS, KEY_PLATES, KEY_PRIMARY, KEY_PINNED, KEY_DISMISSED_SEEDS].includes(event.key)) return;
      loadStorage();
      renderPlatePill();
      bumpDataVersion();
      refreshFees();
    });
  }

  // Boot
  loadStorage();
  renderPlatePill();
  checkIncomingShare();
  bindEvents();
  maybeShowInstallBar();
  renderLots();
  refreshFees();
})();
