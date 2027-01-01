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
  const KEY_THEME = 'park_h5_theme_v1';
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
    coverLots: [],
    coverCards: [],
    coverIndex: 0,
    coverPos: 0,
    coverRaf: null,
    coverDragRaf: null,
    coverVelocity: 0,
    coverDragVelocity: 0,
    coverDragged: false,
    coverSpread: 158,
    coverDragStepPx: 200,
    coverFront: -1,
    themeMode: 'auto',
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

  function normalizeThemeMode(mode) {
    return mode === 'light' || mode === 'dark' ? mode : 'auto';
  }

  function loadThemeMode() {
    return normalizeThemeMode(localStorage.getItem(KEY_THEME) || 'auto');
  }

  function isNightNow() {
    const hour = new Date().getHours();
    return hour >= 18 || hour < 6;
  }

  function resolveTheme(mode) {
    if (mode === 'auto') return isNightNow() ? 'dark' : 'light';
    return mode === 'dark' ? 'dark' : 'light';
  }

  function applyTheme() {
    const effective = resolveTheme(state.themeMode);
    const root = document.documentElement;
    if (root.dataset.theme !== effective) root.dataset.theme = effective;
    root.style.colorScheme = effective;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', effective === 'dark' ? '#070810' : '#f5f5f7');

    const btn = $('themeBtn');
    if (btn) {
      const label = state.themeMode === 'auto'
        ? `外观：自动（当前${effective === 'dark' ? '深色' : '浅色'}）`
        : `外观：${state.themeMode === 'dark' ? '深色' : '浅色'}`;
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }

    document.querySelectorAll('.theme-option').forEach((option) => {
      const active = option.dataset.themeMode === state.themeMode;
      option.classList.toggle('is-active', active);
      option.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    const autoDesc = document.querySelector('[data-theme-mode="auto"] .theme-option-desc');
    if (autoDesc) {
      autoDesc.textContent = `18:00–06:00 自动切换 · 当前${effective === 'dark' ? '深色' : '浅色'}`;
    }
  }

  function setThemeMode(mode) {
    const next = normalizeThemeMode(mode);
    state.themeMode = next;
    try { localStorage.setItem(KEY_THEME, next); } catch {}
    applyTheme();
  }

  function initTheme() {
    state.themeMode = loadThemeMode();
    applyTheme();
    setInterval(() => {
      if (state.themeMode === 'auto') applyTheme();
    }, 60000);
  }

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

  function savePinned(trackChange = true) {
    localStorage.setItem(KEY_PINNED, state.pinnedId || '');
    if (trackChange) bumpDataVersion();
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

  const HAPTIC_PATTERNS = {
    selection: 5,
    light: 8,
    medium: 14,
    success: [10, 22, 24],
    warning: [16, 30, 16],
    error: [24, 38, 24, 38, 24],
    refresh: [8, 18, 8]
  };
  let lastHapticAt = -Infinity;

  function haptic(kind = 'light') {
    const pattern = typeof kind === 'number' ? kind : (HAPTIC_PATTERNS[kind] || HAPTIC_PATTERNS.light);
    const now = performance.now();
    if (now - lastHapticAt < 40) return;
    lastHapticAt = now;
    if (!navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch {}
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

  function hapticForToast(msg) {
    const text = String(msg || '');
    if (/失败|无法|未|请先|请填|请输入|没有|先添加/.test(text)) return 'warning';
    if (/已|完成|成功/.test(text)) return 'success';
    return 'light';
  }

  let toastTimer = null;
  function showToast(msg, duration = 2200) {
    haptic(hapticForToast(msg));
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

  function getCoverLots() {
    const pricedById = new Map(state.renderedLots.map((item) => [item._id, item]));
    return state.lots.map((lot) => {
      const priced = pricedById.get(lot._id);
      if (!priced) return lot;
      return Object.assign({}, lot, {
        fee: priced.fee,
        priorityGroup: priced.priorityGroup,
        distanceMeters: priced.distanceMeters
      });
    });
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
    if (lot.provider === 'wx_launch') return '微信小程序 · 单击唤起';
    if (flags.isUnpaid) return lot.address || '提前缴好 · 出场不排队';
    if (flags.isFree) return '免费停车中 · 点击查看';
    if (flags.isNearby) return '离你较近 · 点击直达';
    if (!state.primaryPlate) return '设置车牌，自动查停车费';
    if (fee.status === 'no_order') return '暂无待缴费用 · 点击直达';
    if (lot.provider === 'wx_shortlink' || fee.status === 'shortlink') return '复制小程序链接，到微信打开';
    if (lot.provider === 'wx_minicode' || fee.status === 'minicode') return '微信扫码，或复制名称打开';
    if (lot.provider === 'phone580' || fee.status === 'auth_required') {
      return isWeChat() ? '微信内打开，直达官方缴费页' : '查看缴费码，或复制到微信打开';
    }
    if (lot.provider === 'ydt' || fee.status === 'direct') return '一点停 · 直达查费缴费';
    if (fee.status === 'error') return fee.message || '暂时无法查费，仍可直达官方页';
    if (lot.provider === 'kapark') return '自动查询停车费 · 点击直达';
    if (!lot.qrContent && lot.fallbackImage) return '长按原图识别缴费码';
    return '点击直达官方缴费页';
  }

  function payLabelFor(lot, fee, isUnpaid) {
    if (lot.provider === 'wx_launch') return '打开小程序';
    if (isUnpaid) return '立即缴费';
    if (lot.provider === 'wx_minicode' || fee.status === 'minicode') return '查看小程序码';
    if (lot.provider === 'phone580' && !isWeChat()) return '查看缴费码';
    if (lot.provider === 'ydt' || fee.status === 'direct') return '查费 / 缴费';
    return '去缴费';
  }

  function makeLotThumb(lot, className) {
    const btn = createEl('button', className);
    btn.type = 'button';
    btn.setAttribute('aria-label', `查看${lot.name}缴费码`);
    if (lot.fallbackImage) {
      const img = document.createElement('img');
      img.src = lot.fallbackImage;
      img.alt = '';
      img.loading = 'eager';
      btn.appendChild(img);
    } else {
      const letter = (String(lot.name || 'P').trim().slice(0, 1) || 'P');
      btn.appendChild(createEl('span', 'thumb-letter', letter));
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic('selection');
      openFallback(lot, lot.provider);
    });
    return btn;
  }

  function statusTextFor(lot, flags) {
    const fee = flags.fee;
    if (lot.provider === 'wx_launch') return { label: '缴费方式', value: '微信小程序 · 单击唤起' };
    if (!state.primaryPlate) return { label: '自动查费', value: '先设置车牌', plateCta: true };
    if (fee.status === 'no_order') return { label: '停车费', value: '暂无待缴' };
    if (fee.status === 'error') return { label: '查费提示', value: fee.message || '暂时无法查询' };
    if (lot.provider === 'ydt' || fee.status === 'direct') return { label: '缴费平台', value: '一点停 · 直达查费' };
    if (lot.provider === 'phone580' || fee.status === 'auth_required') {
      return { label: '缴费方式', value: isWeChat() ? '微信内直达官方页' : '看缴费码 / 去微信' };
    }
    if (lot.provider === 'wx_minicode' || fee.status === 'minicode') {
      return { label: '缴费方式', value: '微信扫小程序码' };
    }
    if (lot.provider === 'wx_shortlink' || fee.status === 'shortlink') {
      return { label: '缴费方式', value: '复制链接到微信打开' };
    }
    return { label: '缴费方式', value: '直达官方缴费页' };
  }

  function buildCoverStatus(lot, flags) {
    const box = createEl('div', 'cover-status');
    const { fee, feeYuan, isUnpaid, isFree } = flags;
    if (isUnpaid) {
      box.classList.add('is-unpaid');
      box.appendChild(createEl('div', 'cover-status-label', '待缴停车费'));
      const amount = createEl('div', 'cover-amount');
      amount.appendChild(createEl('span', 'cover-yen', '¥'));
      amount.appendChild(createEl('span', 'cover-num', feeYuan.toFixed(2)));
      box.appendChild(amount);
      if (fee.durationText) box.appendChild(createEl('div', 'cover-meta', fee.durationText));
      return box;
    }
    if (isFree) {
      box.appendChild(createEl('div', 'cover-status-label', '停车费'));
      box.appendChild(createEl('div', 'cover-status-value', '免费停车中'));
      if (fee.durationText) box.appendChild(createEl('div', 'cover-meta', fee.durationText));
      return box;
    }
    const info = statusTextFor(lot, flags);
    box.appendChild(createEl('div', 'cover-status-label', info.label));
    box.appendChild(createEl('div', 'cover-status-value', info.value));
    if (info.plateCta) {
      const plateBtn = createEl('button', 'cover-plate-cta', '去设置车牌');
      plateBtn.type = 'button';
      plateBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        haptic('selection');
        openPlateSheet();
      });
      box.appendChild(plateBtn);
    }
    return box;
  }

  const COVER_QR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3M14 20h6"/></svg>';
  const COVER_EDIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14 6 4 4"/></svg>';

  function buildCoverCard(lot, index, total) {
    const flags = getLotFlags(lot);
    const isActive = index === state.coverIndex;
    const card = createEl('article', `cover-card theme-${index % 4}`);
    card.dataset.index = String(index);
    card.dataset.id = lot._id;
    card.tabIndex = isActive ? -1 : 0;
    card.setAttribute('aria-label', isActive ? `${lot.name}，当前停车场，单击打开` : `切换到${lot.name}`);
    if (!isActive) card.setAttribute('role', 'button');
    card.addEventListener('click', (e) => {
      if (state.coverDragged) return;
      if (e.target && e.target.closest && e.target.closest('button')) return;
      if (Number(card.dataset.index) !== state.coverIndex) {
        e.stopPropagation();
        selectCover(Number(card.dataset.index));
        return;
      }
      haptic('medium');
      openLotPay(lot);
    });
    card.addEventListener('keydown', (e) => {
      if (e.target !== card) return;
      if (Number(card.dataset.index) === state.coverIndex) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectCover(Number(card.dataset.index));
      }
    });

    const sleeve = createEl('div', 'cover-sleeve');
    card.appendChild(sleeve);

    const head = createEl('div', 'cover-head');
    head.appendChild(createEl('span', 'cover-brand', 'PARKING PASS'));
    head.appendChild(createEl('span', 'cover-index', `${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`));
    sleeve.appendChild(head);

    const body = createEl('div', 'cover-body');
    body.appendChild(makeLotThumb(lot, 'cover-thumb'));
    const info = createEl('div', 'cover-info');
    const pinTag = createEl('div', 'cover-pin-tag', isActive ? '当前停车场' : '点击切换');
    info.appendChild(pinTag);
    info.appendChild(createEl('div', 'cover-name', lot.name));
    info.appendChild(createEl('div', 'cover-sub', lot.address || subTextFor(lot, flags.fee, flags)));
    info.appendChild(buildCoverStatus(lot, flags));
    body.appendChild(info);
    sleeve.appendChild(body);

    const actions = createEl('div', 'cover-actions');
    const payBtn = createEl('button', `cover-pay ${flags.isUnpaid ? 'is-hot' : ''}`,
      payLabelFor(lot, flags.fee, flags.isUnpaid));
    payBtn.type = 'button';
    payBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic('medium');
      openLotPay(lot);
    });
    const tools = createEl('div', 'cover-tools');
    const qrBtn = createEl('button', 'cover-tool');
    qrBtn.type = 'button';
    qrBtn.innerHTML = COVER_QR_ICON;
    qrBtn.setAttribute('aria-label', `查看${lot.name}缴费码`);
    qrBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic('selection');
      openFallback(lot, lot.provider);
    });
    const editBtn = createEl('button', 'cover-tool');
    editBtn.type = 'button';
    editBtn.innerHTML = COVER_EDIT_ICON;
    editBtn.setAttribute('aria-label', `编辑${lot.name}`);
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic('selection');
      openEditLot(lot);
    });
    tools.appendChild(qrBtn);
    tools.appendChild(editBtn);
    actions.appendChild(payBtn);
    actions.appendChild(tools);
    sleeve.appendChild(actions);

    return card;
  }

  function measureCoverflow() {
    const narrow = window.innerWidth <= 370;
    state.coverSpread = narrow ? 146 : 158;
    state.coverDragStepPx = Math.min(230, Math.max(180, window.innerWidth * 0.55));
  }

  // 只改 transform/opacity，避免每帧重排、重查 DOM 和重新堆叠 z-index
  function layoutCoverflow(forceZ = false) {
    const cards = state.coverCards;
    if (!cards || cards.length === 0) return;
    const pos = state.coverPos;
    const spread = state.coverSpread;
    const front = Math.max(0, Math.min(cards.length - 1, Math.round(pos)));
    if (forceZ || front !== state.coverFront) {
      state.coverFront = front;
      for (let i = 0; i < cards.length; i += 1) {
        cards[i].style.zIndex = String(100 - Math.min(3, Math.abs(i - front)) * 10);
      }
    }
    for (let i = 0; i < cards.length; i += 1) {
      const card = cards[i];
      const d = i - pos;
      const abs = Math.abs(d);
      if (abs > 2.4) {
        card.style.opacity = '0';
        continue;
      }
      const x = d * spread;
      const scale = Math.max(0.7, 1 - Math.min(abs, 2.4) * 0.11);
      const opacity = Math.max(0.03, 1 - Math.max(0, abs - 0.04) * 0.92);
      card.style.transform = `translate3d(-50%, -50%, 0) translateX(${x.toFixed(2)}px) scale(${scale.toFixed(3)})`;
      card.style.opacity = opacity.toFixed(3);
    }
  }

  function updateCoverflowUI() {
    const cards = state.coverCards.length ? state.coverCards : Array.from(document.querySelectorAll('#coverStage .cover-card'));
    cards.forEach((card) => {
      const index = Number(card.dataset.index);
      const active = index === state.coverIndex;
      card.classList.toggle('is-active', active);
      const tag = card.querySelector('.cover-pin-tag');
      if (tag) tag.textContent = active ? '当前停车场' : '点击切换';
      card.querySelectorAll('button').forEach((btn) => { btn.tabIndex = active ? 0 : -1; });
      card.tabIndex = active ? -1 : 0;
      if (active) {
        card.removeAttribute('role');
        card.setAttribute('aria-current', 'true');
      } else {
        card.setAttribute('role', 'button');
        card.removeAttribute('aria-current');
      }
    });
    const dots = Array.from(document.querySelectorAll('#coverDots .cover-dot'));
    dots.forEach((dot, index) => {
      dot.classList.toggle('is-active', index === state.coverIndex);
      dot.setAttribute('aria-selected', index === state.coverIndex ? 'true' : 'false');
    });
    const count = $('coverCount');
    if (count) count.textContent = `${state.coverIndex + 1} / ${state.coverLots.length}`;
    const prev = $('coverPrev');
    const next = $('coverNext');
    if (prev) prev.disabled = state.coverIndex <= 0;
    if (next) next.disabled = state.coverIndex >= state.coverLots.length - 1;
  }

  function animateCoverTo(target, initialVelocity = 0) {
    if (state.coverRaf) {
      cancelAnimationFrame(state.coverRaf);
      state.coverRaf = null;
    }
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      state.coverPos = target;
      state.coverVelocity = 0;
      layoutCoverflow();
      return;
    }
    let pos = state.coverPos;
    let vel = Math.max(-9, Math.min(9, Number(initialVelocity) || 0));
    let last = performance.now();
    // shortcut: fixed spring feel tuned for short carousel distances, tune stiffness/damping if card count grows much
    const stiffness = 220;
    const damping = 25;
    const step = (now) => {
      let dt = (now - last) / 1000;
      last = now;
      if (!Number.isFinite(dt) || dt <= 0) dt = 1 / 60;
      dt = Math.min(dt, 0.05);
      let remaining = dt;
      while (remaining > 1e-4) {
        const h = Math.min(remaining, 1 / 120);
        const force = -stiffness * (pos - target) - damping * vel;
        vel += force * h;
        pos += vel * h;
        remaining -= h;
      }
      if (Math.abs(pos - target) < 0.0008 && Math.abs(vel) < 0.008) {
        state.coverPos = target;
        state.coverVelocity = 0;
        state.coverRaf = null;
        layoutCoverflow();
        return;
      }
      state.coverPos = pos;
      state.coverVelocity = vel;
      layoutCoverflow();
      state.coverRaf = requestAnimationFrame(step);
    };
    state.coverRaf = requestAnimationFrame(step);
  }

  function selectCover(index) {
    const lots = state.coverLots || [];
    if (!lots.length) return;
    const target = Math.max(0, Math.min(lots.length - 1, index));
    if (state.coverRaf) {
      cancelAnimationFrame(state.coverRaf);
      state.coverRaf = null;
    }
    const changed = target !== state.coverIndex;
    if (changed) {
      state.coverIndex = target;
      state.pinnedId = lots[target]._id;
      savePinned(false);
      haptic('medium');
      updateCoverflowUI();
    }
    animateCoverTo(target, 0);
  }

  function bindCoverflowEvents() {
    const stage = $('coverStage');
    let drag = null;

    $('coverPrev').addEventListener('click', () => selectCover(state.coverIndex - 1));
    $('coverNext').addEventListener('click', () => selectCover(state.coverIndex + 1));
    $('coverflow').addEventListener('scroll', () => {
      if ($('coverflow').scrollLeft) $('coverflow').scrollLeft = 0;
    });

    stage.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('button')) return;
      if (state.coverRaf) {
        cancelAnimationFrame(state.coverRaf);
        state.coverRaf = null;
      }
      if (state.coverDragRaf) {
        cancelAnimationFrame(state.coverDragRaf);
        state.coverDragRaf = null;
      }
      drag = {
        startX: e.clientX,
        startY: e.clientY,
        startPos: state.coverPos,
        lastX: e.clientX,
        lastTime: performance.now(),
        vel: 0,
        horizontal: false,
        lastTick: Math.round(state.coverPos)
      };
      state.coverVelocity = 0;
      state.coverDragVelocity = 0;
      state.coverDragged = false;
    });

    window.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.horizontal) {
        if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) return;
        drag.horizontal = true;
        state.coverDragged = true;
        stage.classList.add('is-dragging');
        haptic('light');
      }
      e.preventDefault();
      const now = performance.now();
      const dt = Math.max(0.008, (now - drag.lastTime) / 1000);
      const stepPx = state.coverDragStepPx;
      const instantVel = -(e.clientX - drag.lastX) / stepPx / dt;
      drag.vel = drag.vel * 0.72 + instantVel * 0.28;
      drag.lastX = e.clientX;
      drag.lastTime = now;

      const max = Math.max(0, state.coverLots.length - 1);
      let pos = drag.startPos - dx / stepPx;
      if (pos < 0) pos *= 0.28;
      else if (pos > max) pos = max + (pos - max) * 0.28;
      state.coverPos = pos;
      state.coverDragVelocity = drag.vel;
      const tick = Math.round(pos);
      if (tick !== drag.lastTick && tick >= 0 && tick <= max) {
        drag.lastTick = tick;
        haptic('selection');
      }
      // 高频 pointermove 合并到下一帧渲染，避免一帧内多次强制样式计算
      if (!state.coverDragRaf) {
        state.coverDragRaf = requestAnimationFrame(() => {
          state.coverDragRaf = null;
          if (drag) layoutCoverflow();
        });
      }
    }, { passive: false });

    const onEnd = () => {
      if (!drag) return;
      if (state.coverDragRaf) {
        cancelAnimationFrame(state.coverDragRaf);
        state.coverDragRaf = null;
      }
      const wasHorizontal = drag.horizontal;
      const max = Math.max(0, state.coverLots.length - 1);
      let vel = drag.vel;
      if (performance.now() - drag.lastTime > 120) vel = 0;
      vel = Math.max(-9, Math.min(9, vel));
      drag = null;
      stage.classList.remove('is-dragging');
      state.coverDragVelocity = 0;
      if (!wasHorizontal) return;

      const clamped = Math.max(-0.25, Math.min(max + 0.25, state.coverPos));
      const projected = clamped + vel * 0.16;
      let target = Math.round(projected);
      target = Math.max(0, Math.min(max, target));
      const changed = target !== state.coverIndex;
      if (changed) {
        state.coverIndex = target;
        state.pinnedId = state.coverLots[target]._id;
        savePinned(false);
        haptic('medium');
        updateCoverflowUI();
      }
      animateCoverTo(target, vel);
      state.coverDragged = true;
      setTimeout(() => { state.coverDragged = false; }, 260);
    };
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    window.addEventListener('resize', () => {
      measureCoverflow();
      layoutCoverflow();
    });

    document.addEventListener('keydown', (e) => {
      if (!state.coverLots.length) return;
      if (document.querySelector('.sheet-mask:not(.hidden), .modal-mask:not(.hidden)')) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectCover(state.coverIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectCover(state.coverIndex + 1);
      }
    });
  }

  function renderLots() {
    const coverEl = $('coverflow');
    const stage = $('coverStage');
    const dots = $('coverDots');
    const emptyEl = $('emptyState');
    const footEl = $('footHint');

    if (state.lots.length === 0) {
      emptyEl.classList.remove('hidden');
      footEl.classList.add('hidden');
      coverEl.classList.add('hidden');
      stage.innerHTML = '';
      dots.innerHTML = '';
      state.coverLots = [];
      state.coverCards = [];
      state.coverFront = -1;
      $('statusBar').classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    const lots = getCoverLots();
    state.coverLots = lots;
    let active = lots.findIndex((lot) => lot._id === state.pinnedId);
    if (active < 0) active = 0;
    if (state.coverRaf) {
      cancelAnimationFrame(state.coverRaf);
      state.coverRaf = null;
    }
    if (state.coverDragRaf) {
      cancelAnimationFrame(state.coverDragRaf);
      state.coverDragRaf = null;
    }
    state.coverIndex = active;
    state.coverPos = active;
    state.coverVelocity = 0;
    state.coverFront = -1;

    stage.innerHTML = '';
    dots.innerHTML = '';
    lots.forEach((lot, index) => {
      stage.appendChild(buildCoverCard(lot, index, lots.length));
      const dot = createEl('button', 'cover-dot');
      dot.type = 'button';
      dot.setAttribute('role', 'tab');
      dot.setAttribute('aria-label', lot.name);
      dot.addEventListener('click', () => selectCover(index));
      dots.appendChild(dot);
    });

    state.coverCards = Array.from(stage.querySelectorAll('.cover-card'));
    measureCoverflow();
    coverEl.classList.remove('hidden');
    footEl.classList.remove('hidden');
    layoutCoverflow(true);
    updateCoverflowUI();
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

  async function refreshFees() {
    if (state.lots.length === 0) {
      state.renderedLots = [];
      state.refreshQueued = false;
      renderLots();
      $('statusBar').classList.add('hidden');
      return true;
    }
    // 先让界面反映最新本地数据，避免查费期间仍显示编辑前内容
    syncRenderedWithState();
    renderLots();
    if (state.loading) {
      state.refreshQueued = true;
      return true;
    }
    state.loading = true;

    const statusBar = $('statusBar');
    statusBar.classList.remove('hidden');
    statusBar.classList.add('loading');
    $('statusLeft').textContent = '正在查询停车费…';
    $('statusRight').textContent = '';

    let ok = true;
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
        $('statusLeft').textContent = unpaid > 0 ? `${unpaid} 个停车场待缴费` : '当前无待缴停车费';
        $('statusRight').textContent = `更新于 ${hh}:${mm}`;
        renderLots();
        break;
      }
    } catch {
      ok = false;
      $('statusLeft').textContent = '暂时无法查费，仍可直达官方页面';
      $('statusRight').textContent = '';
      syncRenderedWithState();
      renderLots();
    } finally {
      state.loading = false;
      statusBar.classList.remove('loading');
      if (state.refreshQueued) {
        state.refreshQueued = false;
        refreshFees();
      }
    }
    return ok;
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
      ? '在微信里长按图片即可进入小程序；其他浏览器可保存图片，用微信「扫一扫 → 相册」识别，或复制名称到微信搜索。'
      : '复制链接到微信打开，或扫码进入官方缴费页。';
    $('fallbackCopyBtn').hidden = isMini ? false : !lot.qrContent;
    $('fallbackCopyBtn').textContent = isMini ? '复制小程序名称' : '复制缴费链接';
    $('fallbackWxBtn').textContent = isMini ? '复制名称并打开微信' : '复制链接并打开微信';
    const save = $('fallbackSaveBtn');
    save.hidden = !hasImage;
    if (hasImage) {
      save.href = lot.fallbackImage;
      save.download = `${lot.name}-二维码.jpg`;
    }
    $('fallbackModalMask').classList.remove('hidden');
  }

  function launchWxMini(lot) {
    const info = core.extractWxLaunch(lot.qrContent || '');
    if (!info) {
      showToast('小程序链接无效，请编辑更新');
      return;
    }
    // 微信内 webview 会拦截 weixin:// scheme，只能走 https URL Link（微信会转成开放标签）
    if (info.type === 'scheme' && isWeChat()) {
      showToast('请点右上角，在浏览器中打开后唤起小程序', 2800);
      return;
    }
    showToast(info.type === 'scheme' ? '正在唤起小程序…' : '正在打开小程序…', 1600);
    window.location.href = info.target;
  }

  function openLotPay(lot) {
    const shortInfo = core.extractWxShortLink((lot.meta && lot.meta.shortLink) || lot.qrContent || '');
    const idx = state.lots.findIndex((x) => x._id === lot._id);
    if (idx >= 0) {
      state.lots[idx].useCount = (Number(state.lots[idx].useCount) || 0) + 1;
      state.lots[idx].lastUsedAt = Date.now();
      saveLots(false);
    }

    if (lot.provider === 'wx_launch' || core.extractWxLaunch(lot.qrContent || '')) {
      launchWxMini(lot);
      return;
    }

    if (lot.provider === 'wx_minicode') {
      openFallback(lot, 'wx_minicode');
      return;
    }

    if (shortInfo) {
      copyTextSync(shortInfo.shortLink);
      showToast('已复制小程序链接，正在打开微信…', 2000);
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
      showToast('正在打开官方缴费页…', 1500);
      setTimeout(() => {
        window.location.href = targetUrl;
      }, 80);
      return;
    }

    if (lot.fallbackImage) {
      openFallback(lot, lot.provider);
      return;
    }

    showToast('还没有缴费链接，请编辑补充');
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
        haptic('warning');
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
        haptic('selection');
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
        haptic('selection');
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
          haptic('selection');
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
            haptic('selection');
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
          haptic('selection');
          state.kbPlate += ch;
          renderKeyboard();
        });
        last.appendChild(b);
      });
      const del = createEl('button', 'pk-key pk-key-del', '删除');
      del.type = 'button';
      del.addEventListener('click', () => {
        if (!state.kbPlate) return;
        haptic('selection');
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
    $('formSectionLabel').textContent = '手动添加停车场';
    $('inputName').value = '';
    $('inputUrl').value = '';
    $('providerHint').textContent = '通用缴费码 · 一键直达';
    $('locText').textContent = '尚未记录位置';
    $('saveSingleBtn').textContent = '保存停车场';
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
    $('formSectionLabel').textContent = '修改停车场信息';
    $('inputName').value = lot.name || '';
    $('inputUrl').value = lot.qrContent || '';
    $('providerHint').textContent = lot.provider === 'wx_minicode'
      ? '微信小程序码 · 微信扫码或复制名称打开'
      : core.inferProviderFromUrl(lot.qrContent || '').providerLabel;
    $('locText').textContent = lot.location ? '已记录当前位置' : '尚未记录位置';
    $('saveSingleBtn').textContent = '保存修改';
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
      input.placeholder = '输入停车场名称';
      input.addEventListener('input', (e) => { state.pendingBatch[idx].name = e.target.value; });
      const rm = createEl('button', 'plate-del', '移除');
      rm.type = 'button';
      rm.addEventListener('click', () => {
        haptic('selection');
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
    $('shareBannerText').textContent = `收到家人分享的 ${shared.length} 个停车码`;
    $('shareBanner').classList.remove('hidden');
  }

  function bindPullToRefresh() {
    const indicator = $('ptr');
    const label = $('ptrText');
    if (!indicator || !label) return;
    const THRESHOLD = 62;
    const MAX = 112;
    const HOLD = 52;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let pulling = false;
    let distance = 0;
    let busy = false;
    let lastArmed = false;

    const setProgress = (d) => {
      indicator.style.setProperty('--ptr-distance', `${d.toFixed(1)}px`);
      indicator.style.setProperty('--ptr-progress', Math.min(1, d / THRESHOLD).toFixed(3));
      indicator.style.opacity = d > 0 ? String(Math.min(1, 0.25 + (d / THRESHOLD) * 0.75)) : '0';
    };
    const setText = (text) => {
      if (label.textContent !== text) label.textContent = text;
    };
    const snapBack = () => {
      haptic('selection');
      indicator.classList.remove('is-pulling', 'is-armed', 'is-refreshing');
      indicator.classList.add('is-snapping');
      setProgress(0);
      setTimeout(() => {
        if (busy) return;
        indicator.classList.remove('is-snapping');
        indicator.setAttribute('aria-hidden', 'true');
        setText('下拉刷新停车费');
      }, 300);
    };
    const finish = (ok) => {
      haptic(ok ? 'success' : 'error');
      setText(ok ? '停车费已更新' : '刷新失败，仍可直达缴费');
      indicator.classList.remove('is-refreshing');
      indicator.classList.add('is-snapping');
      setTimeout(() => {
        setProgress(0);
        setTimeout(() => {
          indicator.classList.remove('is-snapping', 'is-armed');
          indicator.setAttribute('aria-hidden', 'true');
          setText('下拉刷新停车费');
          busy = false;
        }, 280);
      }, 560);
    };
    const trigger = async () => {
      busy = true;
      lastArmed = false;
      haptic('refresh');
      indicator.classList.remove('is-pulling', 'is-armed');
      indicator.classList.add('is-snapping', 'is-refreshing');
      setProgress(HOLD);
      setText('正在刷新停车费…');
      indicator.setAttribute('aria-hidden', 'false');
      if (state.loading) {
        const started = Date.now();
        while (state.loading && Date.now() - started < 8000) {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
      }
      try {
        const ok = await refreshFees();
        finish(ok !== false);
      } catch {
        finish(false);
      }
    };

    document.addEventListener('touchstart', (e) => {
      if (busy || e.touches.length !== 1) return;
      if (window.scrollY > 1) return;
      if (document.querySelector('.sheet-mask:not(.hidden), .modal-mask:not(.hidden)')) return;
      const target = e.target;
      if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
      pulling = false;
      distance = 0;
      lastArmed = false;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!tracking || busy || e.touches.length !== 1) return;
      if (window.scrollY > 1) {
        tracking = false;
        return;
      }
      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;
      const dx = Math.abs(x - startX);
      const dy = y - startY;
      if (!pulling) {
        if (dy > 6 && dy > dx * 1.2) {
          pulling = true;
          indicator.classList.remove('is-snapping');
          indicator.classList.add('is-pulling');
          indicator.setAttribute('aria-hidden', 'false');
        } else if (dx > 8) {
          tracking = false;
          return;
        } else {
          return;
        }
      }
      if (dy <= 0) {
        distance = 0;
        lastArmed = false;
        indicator.classList.remove('is-armed');
        setText('下拉刷新停车费');
        setProgress(0);
        return;
      }
      e.preventDefault();
      distance = Math.min(MAX, dy * 0.55);
      const armed = distance >= THRESHOLD;
      if (armed && !lastArmed) haptic('medium');
      lastArmed = armed;
      indicator.classList.toggle('is-armed', armed);
      setText(armed ? '松开刷新停车费' : '下拉刷新停车费');
      setProgress(distance);
    }, { passive: false });

    document.addEventListener('touchend', () => {
      if (!tracking) return;
      tracking = false;
      if (!pulling) return;
      pulling = false;
      if (distance >= THRESHOLD) trigger();
      else snapBack();
    }, { passive: true });

    document.addEventListener('touchcancel', () => {
      if (!tracking) return;
      tracking = false;
      if (pulling) {
        pulling = false;
        snapBack();
      }
    }, { passive: true });
  }

  function bindHaptics() {
    const selector = 'button, a[href], label.album-drop, [role="button"], [role="radio"], .theme-option, .plate-item, .pk-slot, .sheet-mask, .modal-mask, input:not([type="file"]), textarea, select';
    // 捕获阶段先记录时间，再由具体操作决定震动强度；事件结束后兜底触发轻震
    document.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      const target = e.target;
      if (!target || !target.closest) return;
      const hit = target.closest(selector);
      if (!hit) return;
      if (hit.disabled || hit.getAttribute('aria-disabled') === 'true' || hit.classList.contains('pk-key-disabled')) return;
      if ((hit.classList.contains('sheet-mask') || hit.classList.contains('modal-mask')) && target !== hit) return;
      const stamp = performance.now();
      setTimeout(() => {
        if (lastHapticAt > stamp) return;
        haptic('light');
      }, 0);
    }, true);
  }

  function bindEvents() {
    bindHaptics();
    bindCoverflowEvents();
    bindPullToRefresh();
    $('themeBtn').addEventListener('click', () => {
      applyTheme();
      $('themeSheetMask').classList.remove('hidden');
    });
    $('closeThemeSheetBtn').addEventListener('click', () => $('themeSheetMask').classList.add('hidden'));
    document.querySelectorAll('.theme-option').forEach((option) => {
      option.addEventListener('click', () => {
        const mode = normalizeThemeMode(option.dataset.themeMode);
        setThemeMode(mode);
        $('themeSheetMask').classList.add('hidden');
        const effective = resolveTheme(mode);
        showToast(mode === 'auto'
          ? `已切换为自动外观（当前${effective === 'dark' ? '深色' : '浅色'}）`
          : `已切换为${mode === 'dark' ? '深色' : '浅色'}外观`);
      });
    });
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
        showToast('请输入完整车牌号（7 位蓝牌或 8 位新能源）');
        return;
      }
      if (!state.plates.includes(clean)) state.plates.unshift(clean);
      state.primaryPlate = clean;
      savePlates();
      renderPlatePill();
      $('kbMask').classList.add('hidden');
      haptic('success');
      refreshFees();
    });

    $('addBtn').addEventListener('click', openAddSheet);
    $('emptyAlbumBtn').addEventListener('click', () => {
      openAddSheet();
      $('albumInput').click();
    });
    $('closeAddSheetBtn').addEventListener('click', () => $('addSheetMask').classList.add('hidden'));

    $('seedBtn').addEventListener('click', () => {
      saveDismissedSeeds(new Set());
      upsertLots(core.SEED_LOTS);
      showToast('已添加 4 个常用停车场');
      refreshFees();
    });

    $('syncSeedBtn').addEventListener('click', () => {
      saveDismissedSeeds(new Set());
      upsertLots(core.SEED_LOTS);
      $('addSheetMask').classList.add('hidden');
      showToast('常用停车场已更新');
      refreshFees();
    });

    $('shareBtn').addEventListener('click', () => {
      if (state.lots.length === 0) {
        showToast('先添加停车场，再分享给家人');
        return;
      }
      const token = core.encodeSharePayload(state.lots);
      const base = window.location.href.split('#')[0];
      const shareUrl = `${base}#share=${token}`;
      copyTextSync(shareUrl);
      showToast('已复制分享链接，发给家人就能一起用');
    });

    $('shareImportBtn').addEventListener('click', () => {
      upsertLots(state.pendingShareLots);
      state.pendingShareLots = [];
      $('shareBanner').classList.add('hidden');
      try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch {}
      showToast('已添加家人分享的停车场');
      refreshFees();
    });
    $('shareDismissBtn').addEventListener('click', () => {
      $('shareBanner').classList.add('hidden');
      try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch {}
    });

    $('albumInput').addEventListener('change', async (e) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;
      showToast(`正在识别 ${files.length} 张照片…`, 3000);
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
            name: `待确认停车码 ${state.pendingBatch.length + 1}`,
            address: '',
            qrContent: '',
            provider: 'generic',
            meta: {},
            capabilities: { autoQuery: false, authRequired: false },
            tagText: '保留原图，长按识别',
            fallbackImage: res.fallbackImage
          });
        }
      }
      e.target.value = '';
      renderPendingBatch();
      if (state.pendingBatch.length > 0) {
        showToast(`已识别 ${state.pendingBatch.length} 张，请确认后添加`);
      } else {
        showToast('没有识别到缴费码，可手动添加');
      }
    });

    $('savePendingBtn').addEventListener('click', () => {
      upsertLots(state.pendingBatch);
      state.pendingBatch = [];
      $('addSheetMask').classList.add('hidden');
      showToast('已添加全部停车场');
      refreshFees();
    });

    $('inputUrl').addEventListener('blur', async () => {
      const url = $('inputUrl').value.trim();
      if (!url) return;
      const parsed = await feeClient.parseQrSmart(url);
      state.formProvider = parsed.provider || 'generic';
      state.formMeta = parsed.meta || {};
      state.formCapabilities = parsed.capabilities || { autoQuery: false, authRequired: false };
      $('providerHint').textContent = parsed.providerLabel || '通用缴费码 · 一键直达';
      if (!$('inputName').value.trim() && parsed.name) {
        $('inputName').value = parsed.name;
      }
    });

    $('recordLocBtn').addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('当前浏览器无法获取位置');
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.formLocation = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
          $('locText').textContent = '已记录当前位置';
          showToast('已记录当前位置');
        },
        () => showToast('未获得定位权限，可稍后重试'),
        { timeout: 6000 }
      );
    });

    $('saveSingleBtn').addEventListener('click', () => {
      const name = $('inputName').value.trim();
      const rawUrl = $('inputUrl').value.trim();
      const qrContent = core.sanitizeLotTarget(rawUrl);
      if (!name) { showToast('请填写停车场名称'); return; }
      if (!state.editingLotId && !qrContent) { showToast('请填写有效的缴费链接，或 #小程序:// 小程序链接'); return; }
      const wasEditing = Boolean(state.editingLotId);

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
      showToast(wasEditing ? '修改已保存' : '停车场已添加');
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
      showToast('停车场已删除');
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
      showToast('在浏览器菜单中选择“添加到主屏幕”即可', 3600);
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
      showToast(isMini ? `已复制「${text}」` : '已复制缴费链接');
    });
    $('fallbackWxBtn').addEventListener('click', () => {
      const lot = state.fallbackLot;
      if (!lot) return;
      const isMini = state.fallbackMode === 'wx_minicode' || lot.provider === 'wx_minicode';
      const text = isMini ? (lot.meta && lot.meta.appName) || lot.name : lot.qrContent || lot.name;
      copyTextSync(text);
      showToast(isMini ? `已复制「${text}」，正在打开微信…` : '已复制缴费链接，正在打开微信…', 2200);
      openWeChatScheme();
    });

    // Auto-close sheets when tapping backdrop
    ['plateSheetMask', 'themeSheetMask', 'kbMask', 'addSheetMask', 'fallbackModalMask'].forEach((id) => {
      $(id).addEventListener('click', (e) => {
        if (e.target === $(id)) $(id).classList.add('hidden');
      });
    });

    // Auto-refresh when returning from a payment H5 page in WeChat
    const onReturn = () => {
      if (document.hidden) return;
      if (state.themeMode === 'auto') applyTheme();
      if (state.lastQueryAt > 0 && Date.now() - state.lastQueryAt > 10000) {
        refreshFees();
      }
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('pageshow', onReturn);

    // 同一浏览器多窗口/桌面图标同时打开时，保持列表一致
    window.addEventListener('storage', (event) => {
      if (event.key === KEY_THEME) {
        state.themeMode = loadThemeMode();
        applyTheme();
        return;
      }
      if (!event.key || ![KEY_LOTS, KEY_PLATES, KEY_PRIMARY, KEY_PINNED, KEY_DISMISSED_SEEDS].includes(event.key)) return;
      loadStorage();
      renderPlatePill();
      bumpDataVersion();
      refreshFees();
    });
  }

  // Boot
  loadStorage();
  initTheme();
  renderPlatePill();
  checkIncomingShare();
  bindEvents();
  maybeShowInstallBar();
  renderLots();
  refreshFees();
})();
