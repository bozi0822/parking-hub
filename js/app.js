(function () {
  const core = window.ParkCore;
  const qrBatch = window.ParkQrBatch;

  const KEY_PLATES = 'park_h5_plates_v1';
  const KEY_PRIMARY = 'park_h5_primary_plate_v1';
  const KEY_LOTS = 'park_h5_lots_v1';
  const KEY_PINNED = 'park_h5_pinned_v1';
  const KEY_INSTALL_DISMISSED = 'park_h5_install_dismissed_v1';
  const KEY_DISMISSED_SEEDS = 'park_h5_dismissed_seeds_v1';
  const KEY_THEME = 'park_h5_theme_v1';
  const KEY_SMART = 'park_h5_smart_v1';
  const KEY_HAPTIC_LEVEL = 'park_h5_haptic_level_v1';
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
    hapticLevel: 'standard',
    nearbyLocation: null,
    nearbyPending: false,
    selectionRevision: 0,
    contextLocation: null,
    contextAt: 0,
    recommendation: null,
    smartEnabled: true,
    userSelected: false,
    recentUsage: new Map(),
    formSession: 0,
    batchBusy: false,
    kbPlate: '粤',
    kbProvinceMode: false,
    kbCursor: 1,
    editingPlate: '',
    editingLotId: null,
    fallbackLot: null,
    fallbackMode: '',
    formLocation: null,
    formLocationLabel: '',
    formLocationSource: '',
    formLocationAccuracy: null,
    formLocationRequest: 0,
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
    if (meta) meta.setAttribute('content', effective === 'dark' ? '#101827' : '#f4f7fb');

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
    document.querySelectorAll('[data-haptic-level]').forEach((option) => {
      const active = option.dataset.hapticLevel === state.hapticLevel;
      option.classList.toggle('is-active', active);
      option.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }

  function setThemeMode(mode, originEvent) {
    const next = normalizeThemeMode(mode);
    const previous = resolveTheme(state.themeMode);
    state.themeMode = next;
    try { localStorage.setItem(KEY_THEME, next); } catch {}
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (previous !== resolveTheme(next) && document.startViewTransition && !reduceMotion && originEvent && originEvent.clientX) {
      const x = originEvent.clientX;
      const y = originEvent.clientY;
      const endRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      const transition = document.startViewTransition(() => applyTheme());
      transition.ready.then(() => {
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`] },
          { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' }
        );
      }).catch(() => {});
      return;
    }
    applyTheme();
    if (previous !== resolveTheme(next) && !reduceMotion) {
      document.querySelector('.page')?.animate?.([{ opacity: .88 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    }
  }

  function initTheme() {
    state.themeMode = loadThemeMode();
    const savedHaptic = localStorage.getItem(KEY_HAPTIC_LEVEL);
    state.hapticLevel = savedHaptic === 'soft' || savedHaptic === 'crisp' ? savedHaptic : 'standard';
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

    state.smartEnabled = localStorage.getItem(KEY_SMART) !== 'off';
    state.pinnedId = localStorage.getItem(KEY_PINNED) || '';
    if (!state.pinnedId) {
      const defaultPin = state.lots.find((l) => l._id === 'seed_kapark_1');
      state.pinnedId = defaultPin ? defaultPin._id : '';
    }
    if (state.pinnedId && !state.lots.some((l) => l._id === state.pinnedId)) {
      state.pinnedId = '';
    }
  }

  function savePlates() {
    localStorage.setItem(KEY_PLATES, JSON.stringify(state.plates));
    localStorage.setItem(KEY_PRIMARY, state.primaryPlate || '');
  }

  function saveLots() {
    try { localStorage.setItem(KEY_LOTS, JSON.stringify(state.lots)); return true; }
    catch { return false; }
  }

  function commitLots(next) {
    const previous = state.lots;
    state.lots = next;
    if (saveLots()) return true;
    state.lots = previous;
    showToast('保存失败，设备存储空间不足或不可用，请释放空间后重试', 3600);
    return false;
  }

  function savePinned() {
    localStorage.setItem(KEY_PINNED, state.pinnedId || '');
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
    selection: 6,
    light: 9,
    medium: 16,
    success: [10, 32, 20],
    warning: [17, 42, 17],
    error: [22, 45, 22, 45, 22],
    destructive: [24, 48, 12],
    boundary: 12,
    refresh: [8, 24, 12]
  };
  const HAPTIC_PRIORITY = { selection: 0, light: 0, boundary: 1, medium: 1, refresh: 2, success: 2, warning: 3, destructive: 3, error: 4 };
  let lastHapticAt = -Infinity;
  let lastHapticPriority = -1;
  let lastHapticUntil = -Infinity;

  function haptic(kind = 'light') {
    const raw = typeof kind === 'number' ? kind : (HAPTIC_PATTERNS[kind] || HAPTIC_PATTERNS.light);
    const scale = state.hapticLevel === 'soft' ? 0.65 : state.hapticLevel === 'crisp' ? 1.35 : 1;
    const pattern = Array.isArray(raw)
      ? raw.map((n, i) => (i % 2 === 0 ? Math.max(4, Math.round(n * scale)) : n))
      : Math.max(4, Math.round(raw * scale));
    const now = performance.now();
    const priority = HAPTIC_PRIORITY[kind] ?? 0;
    // Ignore repeated ticks; important results may replace a preceding tap.
    if ((now - lastHapticAt < (priority === 0 ? 75 : 55) || now < lastHapticUntil) && priority <= lastHapticPriority) return;
    lastHapticAt = now;
    lastHapticPriority = priority;
    lastHapticUntil = now + (Array.isArray(pattern) ? pattern.reduce((sum, n) => sum + n, 0) : pattern);
    if (document.visibilityState === 'hidden') return;
    if (navigator.vibrate) {
      try { navigator.vibrate(pattern); } catch {}
    } else if (priority <= 2) {
      // iOS 17.4+ Safari Taptic Engine switch channel (propagation stopped in bindEvents)
      const iosLabel = $('iosHapticLabel');
      if (iosLabel) {
        try { iosLabel.click(); } catch {}
      }
    }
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
    if (/已删除/.test(text)) return 'destructive';
    if (/失败|无法|无效|不支持/.test(text)) return 'error';
    if (/未|请先|请填|请输入|没有|先添加|已经添加/.test(text)) return 'warning';
    if (/已|完成|成功/.test(text)) return 'success';
    return 'light';
  }

  let toastTimer = null;
  let undoTimer = null;
  let undoAction = null;
  function dismissToast() {
    clearTimeout(toastTimer);
    $('toast').classList.add('hidden');
  }
  function offerUndo(message, action) {
    clearTimeout(undoTimer);
    dismissToast();
    undoAction = action;
    $('undoText').textContent = message;
    $('undoBar').classList.remove('hidden');
    document.body.classList.add('undo-visible');
    const fill = $('undoProgressFill');
    if (fill) {
      fill.style.transition = 'none';
      fill.style.transform = 'scaleX(1)';
      void fill.offsetWidth;
      fill.style.transition = 'transform 8s linear';
      fill.style.transform = 'scaleX(0)';
    }
    undoTimer = setTimeout(closeUndo, 8000);
    haptic('destructive');
  }
  function closeUndo() {
    clearTimeout(undoTimer);
    undoAction = null;
    $('undoBar').classList.add('hidden');
    document.body.classList.remove('undo-visible');
  }
  function showToast(msg, duration = 2200) {
    const feedback = hapticForToast(msg);
    haptic(feedback);
    const el = $('toast');
    el.classList.add('hidden');
    el.dataset.feedback = feedback;
    el.textContent = msg;
    void el.offsetWidth;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
  }

  async function copyText(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    const previous = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    let copied = false;
    try {
      ta.select();
      ta.setSelectionRange(0, text.length);
      copied = document.execCommand('copy');
    } catch {}
    finally {
      ta.remove();
      if (previous && previous.focus) previous.focus({ preventScroll: true });
    }
    return copied;
  }

  async function copyWithFeedback(text, message) {
    const copied = await copyText(text);
    if (copied) showToast(message);
    else {
      showToast('无法自动复制，请长按下方内容手动复制', 3200);
      window.prompt('请手动复制', text);
    }
    return copied;
  }

  function renderPlatePill() {
    const dot = $('plateDot');
    const txt = $('plateText');
    const btn = $('plateBtn');
    const has = Boolean(state.primaryPlate);
    const nev = has && core.isNevPlate(state.primaryPlate);
    btn.classList.toggle('has-plate', has);
    btn.classList.toggle('plate-ev', nev);
    btn.classList.toggle('plate-blue', has && !nev);
    if (has) {
      txt.textContent = core.formatPlate(state.primaryPlate);
      dot.classList.toggle('plate-dot-nev', nev);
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

  // Smart ranking is computed once per page visit and never overrides an interaction.
  function getCoverLots() {
    const lots = state.nearbyLocation
      ? core.sortLots(state.lots, state.nearbyLocation, '')
      : state.lots.slice();
    if (!state.nearbyLocation && state.recommendation) {
      const idx = lots.findIndex((lot) => lot._id === state.recommendation.id);
      if (idx > 0) lots.unshift(lots.splice(idx, 1)[0]);
    }
    return lots;
  }

  function applyRecommendation(location = null) {
    if (!state.smartEnabled || state.userSelected) return;
    const recommendation = core.recommendLot(state.lots, location);
    if (!recommendation) return;
    state.recommendation = recommendation;
    state.pinnedId = recommendation.id;
    renderLots();
  }

  async function initRecommendation() {
    applyRecommendation();
    if (!state.smartEnabled || !navigator.permissions || !navigator.geolocation) return;
    try {
      const permission = await navigator.permissions.query({ name: 'geolocation' });
      if (permission.state !== 'granted' || state.userSelected || !state.smartEnabled) return;
      navigator.geolocation.getCurrentPosition((pos) => {
        if (!state.smartEnabled) return;
        state.contextLocation = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        state.contextAt = Date.now();
        applyRecommendation(state.contextLocation);
      }, () => {}, { timeout: 3000, maximumAge: 60000 });
    } catch {}
  }

  function statusTextFor(lot) {
    if (lot.provider === 'wx_launch') return '微信小程序 · 点击唤起';
    if (lot.provider === 'wx_shortlink') return '复制链接到微信打开';
    if (lot.provider === 'wx_minicode') return '微信扫小程序码';
    if (lot.provider === 'phone580') return isWeChat() ? '微信内直达官方页' : '查看缴费码 / 去微信';
    if (!lot.qrContent && lot.fallbackImage) return '保存原图，用微信扫码';
    return '打开官方缴费页';
  }

  function payLabelFor(lot) {
    if (lot.provider === 'wx_launch') return '打开小程序';
    if (lot.provider === 'wx_shortlink') return '复制链接去微信';
    if (lot.provider === 'wx_minicode') return '查看小程序码';
    if (!lot.qrContent && lot.fallbackImage) return '查看缴费码';
    if (lot.provider === 'phone580' && !isWeChat()) return '查看缴费码';
    return '去缴费';
  }

  function makeLotThumb(lot, className) {
    const box = createEl('div', className);
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = '<span class="vf tl"></span><span class="vf tr"></span><span class="vf bl"></span><span class="vf br"></span>';
    if (lot.fallbackImage) {
      const img = document.createElement('img');
      img.src = lot.fallbackImage;
      img.alt = '';
      img.draggable = false;
      img.loading = 'lazy';
      img.decoding = 'async';
      box.appendChild(img);
    } else {
      const letter = (String(lot.name || 'P').trim().slice(0, 1) || 'P');
      box.appendChild(createEl('span', 'thumb-letter', letter));
    }
    return box;
  }

  function triggerCardPayPulse(cardEl) {
    const payBtn = cardEl?.querySelector?.('.cover-pay');
    if (!payBtn) return;
    payBtn.classList.remove('is-triggered');
    void payBtn.offsetWidth;
    payBtn.classList.add('is-triggered');
  }

  function openLotDetail(lot) {
    if (!lot) return;
    const thumbBox = $('detailThumbBox');
    const img = $('detailImg');
    if (lot.fallbackImage) {
      thumbBox.classList.remove('is-empty');
      img.src = lot.fallbackImage;
      img.classList.remove('hidden');
      thumbBox.querySelector('.thumb-letter')?.remove();
    } else {
      thumbBox.classList.add('is-empty');
      img.removeAttribute('src');
      img.classList.add('hidden');
      if (!thumbBox.querySelector('.thumb-letter')) {
        thumbBox.appendChild(createEl('span', 'thumb-letter', (String(lot.name || 'P').trim().slice(0, 1) || 'P')));
      }
    }
    $('detailName').textContent = lot.name || '未命名停车场';
    $('detailAddress').textContent = lot.address || lot.locationLabel || '轻触卡片直接前往官方缴费页';
    const badges = $('detailBadges');
    badges.innerHTML = '';
    if (state.smartEnabled && state.recommendation?.id === lot._id) {
      badges.appendChild(createEl('span', 'detail-badge is-smart', '智能推荐'));
    }
    const providerLabel = lot.provider === 'wx_minicode' ? '微信小程序码'
      : lot.provider === 'wx_launch' ? '小程序直达'
      : lot.provider === 'wx_shortlink' ? '小程序链接'
      : lot.provider === 'kapark' ? '互助停车'
      : lot.provider === 'ydt' ? '一点停'
      : lot.provider === 'phone580' ? '智能停车平台'
      : '常用停车场';
    badges.appendChild(createEl('span', 'detail-badge', providerLabel));
    $('detailMode').textContent = statusTextFor(lot);
    $('detailDist').textContent = Number.isFinite(lot.distanceMeters) ? core.formatDistance(lot.distanceMeters) : (core.isValidCoord(lot.location) ? '已设坐标' : '未定位');
    $('detailCoords').textContent = core.isValidCoord(lot.location)
      ? `${lot.location.latitude.toFixed(3)}°N, ${lot.location.longitude.toFixed(3)}°E`
      : '未设置';
    const count = Number(lot.useCount) || 0;
    $('detailHabit').textContent = count > 0 ? `累计使用 ${count} 次` : '常用收藏';
    const target = core.sanitizeLotTarget(lot.qrContent || '');
    $('detailUrlBox').textContent = target || '仅保存原图，请使用微信扫一扫或长按识别';

    $('detailPayBtn').textContent = payLabelFor(lot);
    $('detailPayBtn').onclick = () => {
      $('lotDetailMask').classList.add('hidden');
      haptic('medium');
      openLotPay(lot);
    };
    $('detailQrBtn').onclick = () => {
      $('lotDetailMask').classList.add('hidden');
      haptic('selection');
      openFallback(lot, lot.provider);
    };
    $('detailEditBtn').onclick = () => {
      $('lotDetailMask').classList.add('hidden');
      haptic('selection');
      openEditLot(lot);
    };
    $('lotDetailMask').classList.remove('hidden');
  }

  function buildCoverStatus(lot) {
    const box = createEl('div', 'cover-status');
    box.appendChild(createEl('div', 'cover-status-label', '缴费方式'));
    box.appendChild(createEl('div', 'cover-status-value', statusTextFor(lot)));
    if (Number.isFinite(lot.distanceMeters)) box.appendChild(createEl('div', 'cover-meta', core.formatDistance(lot.distanceMeters)));
    return box;
  }

  const COVER_QR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3M14 20h6"/></svg>';
  const COVER_EDIT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14 6 4 4"/></svg>';

  function buildCoverCard(lot, index) {
    const isActive = index === state.coverIndex;
    const card = createEl('article', `cover-card theme-${index % 4}`);
    card.dataset.index = String(index);
    card.dataset.id = lot._id;
    card.tabIndex = isActive ? -1 : 0;
    card.setAttribute('aria-label', isActive ? `${lot.name}，当前停车场，点击打开缴费` : `切换到${lot.name}`);
    if (!isActive) card.setAttribute('role', 'button');
    card.addEventListener('click', (e) => {
      if (state.coverDragged) return;
      if (e.target && e.target.closest && e.target.closest('.cover-tool')) return;
      if (Number(card.dataset.index) !== state.coverIndex) {
        e.stopPropagation();
        selectCover(Number(card.dataset.index));
        return;
      }
      // Single tap ANYWHERE on the active card triggers payment!
      triggerCardPayPulse(card);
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
    sleeve.appendChild(createEl('div', 'cover-glare'));
    card.appendChild(sleeve);

    const body = createEl('div', 'cover-body');
    const qrZone = createEl('div', 'cover-qr-zone');
    const thumb = makeLotThumb(lot, 'cover-thumb');
    if (isActive && thumb.querySelector('img')) thumb.querySelector('img').loading = 'eager';
    qrZone.appendChild(thumb);
    const info = createEl('div', 'cover-info');
    const pinTag = createEl('div', 'cover-pin-tag', isActive ? '当前停车场' : '点击切换');
    info.appendChild(pinTag);
    info.appendChild(createEl('div', 'cover-name', lot.name));
    info.appendChild(createEl('div', 'cover-sub', lot.address || lot.locationLabel || '停车场缴费入口'));
    info.appendChild(buildCoverStatus(lot));
    body.appendChild(info);
    body.appendChild(qrZone);
    sleeve.appendChild(body);

    const actions = createEl('div', 'cover-actions');
    const payBtn = createEl('button', 'cover-pay shimmer', payLabelFor(lot));
    payBtn.type = 'button';
    payBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerCardPayPulse(card);
      haptic('medium');
      openLotPay(lot);
    });
    const tools = createEl('div', 'cover-tools');
    const qrBtn = createEl('button', 'cover-tool');
    qrBtn.type = 'button';
    qrBtn.innerHTML = COVER_QR_ICON;
    qrBtn.appendChild(createEl('span', 'cover-tool-label', '查看码'));
    qrBtn.setAttribute('aria-label', `查看${lot.name}缴费码`);
    qrBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic('selection');
      openFallback(lot, lot.provider);
    });
    const editBtn = createEl('button', 'cover-tool');
    editBtn.type = 'button';
    editBtn.innerHTML = COVER_EDIT_ICON;
    editBtn.appendChild(createEl('span', 'cover-tool-label', '编辑'));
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
    const width = $('coverStage').clientWidth || window.innerWidth;
    state.coverSpread = Math.max(146, Math.min(330, width * 0.48));
    state.coverDragStepPx = Math.min(230, Math.max(180, width * 0.55));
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
      // Fade neighbours completely at rest; they only appear during a swipe.
      if (abs >= 1) {
        card.style.opacity = '0';
        card.style.pointerEvents = 'none';
        continue;
      }
      card.style.pointerEvents = i === state.coverIndex ? '' : 'none';
      const x = d * spread;
      const scale = Math.max(0.7, 1 - Math.min(abs, 2.4) * 0.11);
      const opacity = Math.max(0, 1 - abs * abs);
      const ry = Math.max(-22, Math.min(22, -d * 18));
      card.style.transform = `translate3d(-50%, -50%, 0) translateX(${x.toFixed(2)}px) perspective(1100px) rotateY(${ry.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      card.style.opacity = opacity.toFixed(3);
      card.style.setProperty('--glare-x', `${(-d * 85).toFixed(1)}%`);
      card.style.setProperty('--glare-o', abs > 0.04 ? Math.min(0.85, abs * 0.9).toFixed(2) : '0');
    }
  }

  function updateCoverflowUI() {
    const cards = state.coverCards.length ? state.coverCards : Array.from(document.querySelectorAll('#coverStage .cover-card'));
    cards.forEach((card) => {
      const index = Number(card.dataset.index);
      const active = index === state.coverIndex;
      card.classList.toggle('is-active', active);
      const tag = card.querySelector('.cover-pin-tag');
      const recommended = active && state.smartEnabled && state.recommendation?.id === state.coverLots[index]._id;
      if (tag) {
        tag.textContent = active ? (recommended ? '智能推荐' : '当前停车场') : '点击切换';
        tag.classList.toggle('is-recommended', Boolean(recommended));
        tag.title = recommended ? state.recommendation.reason : '';
      }
      const visible = active;
      card.setAttribute('aria-hidden', visible ? 'false' : 'true');
      card.querySelectorAll('button').forEach((btn) => { btn.tabIndex = active ? 0 : -1; btn.disabled = !active; });
      card.tabIndex = -1;
      card.setAttribute('aria-label', active ? `${state.coverLots[index].name}，当前停车场，点击打开缴费` : `切换到${state.coverLots[index].name}`);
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
      dot.tabIndex = index === state.coverIndex ? 0 : -1;
    });
    const activeDot = dots[state.coverIndex];
    if (activeDot) {
      const holder = $('coverDots');
      const left = activeDot.offsetLeft;
      const right = left + activeDot.offsetWidth;
      if (left < holder.scrollLeft || right > holder.scrollLeft + holder.clientWidth) {
        holder.scrollLeft = Math.max(0, left - (holder.clientWidth - activeDot.offsetWidth) / 2);
      }
    }
    $('lotSelect').selectedIndex = state.coverIndex;
    const currentLot = state.coverLots[state.coverIndex];
    $('lotPickerLabel').textContent = currentLot?.name || '选择停车场';
    $('lotPickerBtn').setAttribute('aria-label', currentLot ? `选择停车场，当前：${currentLot.name}` : '选择停车场');
    Array.from($('lotMenu').querySelectorAll('.lot-option')).forEach((option, index) => {
      const active = index === state.coverIndex;
      option.classList.toggle('is-selected', active);
      option.setAttribute('aria-selected', String(active));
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
      state.userSelected = true;
      state.selectionRevision++;
      state.coverIndex = target;
      state.pinnedId = lots[target]._id;
      savePinned(false);
      haptic('medium');
      updateCoverflowUI();
    }
    animateCoverTo(target, 0);
  }

  // Native mobile select popups cannot fully match the application's themes.
  // The visually themed listbox uses the same selection path as the carousel.
  function lotMenuIsOpen() { return !$('lotMenu').classList.contains('hidden'); }

  function fitLotMenu() {
    const trigger = $('lotPickerBtn');
    const menu = $('lotMenu');
    const rect = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const top = viewport ? viewport.offsetTop : 0;
    const bottom = top + (viewport ? viewport.height : window.innerHeight);
    const below = Math.max(0, bottom - rect.bottom - 16);
    const above = Math.max(0, rect.top - top - 16);
    const upward = below < Math.min(220, menu.scrollHeight + 8) && above > below;
    menu.classList.toggle('opens-up', upward);
    menu.style.setProperty('--lot-menu-height', `${Math.max(64, Math.min(430, upward ? above : below))}px`);
  }

  function focusLotOption(index) {
    const menu = $('lotMenu');
    const options = Array.from(menu.querySelectorAll('.lot-option'));
    if (!options.length) return;
    const option = options[Math.max(0, Math.min(options.length - 1, index))];
    option.focus({ preventScroll: true });
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = option.offsetTop + option.offsetHeight - menu.clientHeight;
  }

  function closeLotMenu(restoreFocus = false) {
    const menu = $('lotMenu');
    const backdrop = $('lotMenuBackdrop');
    const button = $('lotPickerBtn');
    if (restoreFocus && lotMenuIsOpen()) button.focus({ preventScroll: true });
    menu.inert = true;
    menu.setAttribute('aria-hidden', 'true');
    menu.classList.add('hidden');
    if (backdrop) backdrop.classList.add('hidden');
    button.setAttribute('aria-expanded', 'false');
  }

  function openLotMenu() {
    if (!state.coverLots.length) return;
    state.userSelected = true;
    const menu = $('lotMenu');
    const backdrop = $('lotMenuBackdrop');
    menu.inert = false;
    menu.setAttribute('aria-hidden', 'false');
    menu.classList.remove('hidden');
    if (backdrop) backdrop.classList.remove('hidden');
    $('lotPickerBtn').setAttribute('aria-expanded', 'true');
    fitLotMenu();
    focusLotOption(state.coverIndex);
  }

  function bindLotMenu() {
    const button = $('lotPickerBtn');
    const menu = $('lotMenu');
    button.addEventListener('click', () => lotMenuIsOpen() ? closeLotMenu(true) : openLotMenu());
    button.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); event.stopPropagation(); openLotMenu();
      }
    });
    menu.addEventListener('keydown', event => {
      const options = Array.from(menu.querySelectorAll('.lot-option'));
      const index = options.indexOf(document.activeElement);
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeLotMenu(true); }
      else if (event.key === 'Tab') { closeLotMenu(true); }
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        focusLotOption(event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1));
      } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey) {
        const key = event.key.toLocaleLowerCase();
        const match = options.findIndex(option => option.textContent.trim().toLocaleLowerCase().startsWith(key));
        if (match >= 0) { event.preventDefault(); event.stopPropagation(); focusLotOption(match); }
      }
    });
    document.addEventListener('pointerdown', event => {
      if (event.target.closest?.('#iosHapticLabel')) return;
      const outside = lotMenuIsOpen() && !event.target.closest?.('.lot-select-wrap');
      state.dismissMenuTap = Boolean(outside && event.target.closest?.('#coverStage'));
      if (outside) closeLotMenu(false);
    }, true);
    $('lotMenuBackdrop')?.addEventListener('click', () => closeLotMenu(true));
    window.addEventListener('resize', () => { if (lotMenuIsOpen()) fitLotMenu(); });
    window.visualViewport?.addEventListener('resize', () => { if (lotMenuIsOpen()) fitLotMenu(); });
  }

  function bindCoverflowEvents() {
    const stage = $('coverStage');
    let drag = null;
    stage.addEventListener('dragstart', e => e.preventDefault());

    $('lotSelect').addEventListener('change', () => selectCover($('lotSelect').selectedIndex));
    $('coverPrev').addEventListener('click', () => selectCover(state.coverIndex - 1));
    $('coverNext').addEventListener('click', () => selectCover(state.coverIndex + 1));
    $('coverflow').addEventListener('scroll', () => {
      if ($('coverflow').scrollLeft) $('coverflow').scrollLeft = 0;
    });

    // Allow swiping from the QR thumbnail and buttons too, but suppress their click after a drag.
    stage.addEventListener('click', (e) => {
      if (state.coverDragged || state.dismissMenuTap) { state.dismissMenuTap = false; e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    let dragReset = null;
    stage.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      clearTimeout(dragReset);
      if (state.coverRaf) {
        cancelAnimationFrame(state.coverRaf);
        state.coverRaf = null;
      }
      if (state.coverDragRaf) {
        cancelAnimationFrame(state.coverDragRaf);
        state.coverDragRaf = null;
      }
      drag = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startPos: state.coverPos,
        lastX: e.clientX,
        lastTime: performance.now(),
        vel: 0,
        horizontal: false,
        lastTick: Math.round(state.coverPos),
        edge: 0
      };
      state.coverVelocity = 0;
      state.coverDragVelocity = 0;
      state.coverDragged = false;
    });

    window.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.horizontal) {
        if (Math.abs(dx) < 9 || Math.abs(dx) < Math.abs(dy)) return;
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
      const edge = pos < -0.14 ? -1 : pos > max + 0.14 ? 1 : 0;
      if (edge && edge !== drag.edge) haptic('boundary');
      drag.edge = edge;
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

    const onEnd = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (state.coverDragRaf) {
        cancelAnimationFrame(state.coverDragRaf);
        state.coverDragRaf = null;
      }
      const wasHorizontal = drag.horizontal;
      const dyEnd = event.clientY - drag.startY;
      const dxEnd = event.clientX - drag.startX;
      const max = Math.max(0, state.coverLots.length - 1);
      let vel = drag.vel;
      if (performance.now() - drag.lastTime > 120) vel = 0;
      vel = Math.max(-9, Math.min(9, vel));
      drag = null;
      stage.classList.remove('is-dragging');
      state.coverDragVelocity = 0;
      if (!wasHorizontal) {
        if (event.type === 'pointerup' && dyEnd > 56 && Math.abs(dyEnd) > Math.abs(dxEnd) * 1.4 && state.coverLots[state.coverIndex]) {
          haptic('medium');
          state.coverDragged = true;
          openLotDetail(state.coverLots[state.coverIndex]);
          dragReset = setTimeout(() => { state.coverDragged = false; }, 350);
          return;
        }
        animateCoverTo(state.coverIndex, 0);
        return;
      }

      const clamped = Math.max(-0.25, Math.min(max + 0.25, state.coverPos));
      const projected = clamped + vel * 0.16;
      let target = event.type === 'pointercancel' ? state.coverIndex : Math.round(projected);
      if (event.type === 'pointercancel') vel = 0;
      target = Math.max(0, Math.min(max, target));
      const changed = target !== state.coverIndex;
      if (changed) {
        state.userSelected = true;
        state.selectionRevision++;
        state.coverIndex = target;
        state.pinnedId = state.coverLots[target]._id;
        savePinned(false);
        haptic('medium');
        updateCoverflowUI();
      }
      animateCoverTo(target, vel);
      state.coverDragged = true;
      dragReset = setTimeout(() => { state.coverDragged = false; }, 350);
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
      if (e.target?.closest?.('#lotPicker')) return;
      const dotFocused = e.target?.classList?.contains('cover-dot');
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectCover(state.coverIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectCover(state.coverIndex + 1);
      } else if (dotFocused && (e.key === 'Home' || e.key === 'End')) {
        e.preventDefault();
        selectCover(e.key === 'Home' ? 0 : state.coverLots.length - 1);
      }
      if (dotFocused && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) $('coverDots').querySelector('.is-active')?.focus({ preventScroll: true });
    });
  }

  function renderLots() {
    const coverEl = $('coverflow');
    const stage = $('coverStage');
    const dots = $('coverDots');
    const emptyEl = $('emptyState');
    const footEl = $('footHint');
    const picker = $('lotPicker');
    const select = $('lotSelect');
    const menu = $('lotMenu');
    if (lotMenuIsOpen()) closeLotMenu(menu.contains(document.activeElement));
    select.innerHTML = '';
    menu.innerHTML = '';
    $('statusLeft').textContent = `${state.lots.length} 个停车场`;
    const stripMode = $('stripMode');
    if (stripMode) {
      stripMode.classList.remove('is-dist', 'is-off');
      if (state.nearbyLocation) {
        stripMode.classList.add('is-dist');
        stripMode.innerHTML = '<i></i>距离优先';
      } else if (state.smartEnabled) {
        stripMode.innerHTML = '<i></i>智能推荐';
      } else {
        stripMode.classList.add('is-off');
        stripMode.innerHTML = '<i></i>手动排序';
      }
    }
    const smart = $('smartBtn');
    const smartLabel = state.smartEnabled ? '关闭智能置顶' : '开启智能置顶';
    smart.setAttribute('aria-pressed', String(state.smartEnabled));
    smart.setAttribute('aria-label', smartLabel);
    smart.title = state.smartEnabled ? `智能置顶已开启${state.recommendation ? ' · ' + state.recommendation.reason : ' · 仅在本机学习'}` : '智能置顶已关闭';

    if (state.lots.length === 0) {
      emptyEl.classList.remove('hidden');
      picker.classList.add('hidden');
      footEl.classList.add('hidden');
      coverEl.classList.add('hidden');
      stage.innerHTML = '';
      dots.innerHTML = '';
      state.coverLots = [];
      state.coverCards = [];
      state.coverFront = -1;
      return;
    }

    emptyEl.classList.add('hidden');
    picker.classList.remove('hidden');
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
    const menuHead = createEl('div', 'lot-menu-head');
    menuHead.appendChild(createEl('span', '', `已保存 ${lots.length} 个停车场`));
    menuHead.appendChild(createEl('span', '', '点击切换 · 下拉卡片看详情'));
    menu.appendChild(menuHead);
    lots.forEach((lot, index) => {
      const option = createEl('option', '', lot.name);
      option.value = lot._id;
      select.appendChild(option);
      const isSmart = state.smartEnabled && state.recommendation?.id === lot._id;
      const choice = createEl('button', 'lot-option');
      choice.type = 'button';
      choice.setAttribute('role', 'option');
      choice.setAttribute('aria-selected', 'false');
      choice.tabIndex = -1;
      choice.style.animationDelay = `${Math.min(index, 6) * 38}ms`;

      const thumbBox = createEl('span', 'menu-thumb-box');
      if (lot.fallbackImage) {
        const img = document.createElement('img');
        img.src = lot.fallbackImage;
        img.alt = '';
        img.loading = 'lazy';
        thumbBox.appendChild(img);
      } else {
        thumbBox.appendChild(createEl('span', 'thumb-letter', (String(lot.name || 'P').trim().slice(0, 1) || 'P')));
      }
      choice.appendChild(thumbBox);

      const body = createEl('span', 'menu-item-body');
      const titleRow = createEl('span', 'menu-title-row');
      titleRow.appendChild(createEl('span', 'lot-option-name', lot.name));
      const tagLabel = isSmart ? '智能推荐'
        : lot.provider === 'wx_minicode' ? '小程序码'
        : lot.provider === 'wx_launch' ? '小程序'
        : lot.provider === 'kapark' ? '互助停车'
        : lot.provider === 'ydt' ? '一点停'
        : lot.provider === 'phone580' ? '智能平台'
        : '常用';
      titleRow.appendChild(createEl('span', `menu-tag${isSmart ? ' is-smart' : ''}`, tagLabel));
      body.appendChild(titleRow);
      body.appendChild(createEl('span', 'menu-lot-addr', lot.address || lot.locationLabel || '轻触卡片直接去缴费'));
      const metaRow = createEl('span', 'menu-lot-meta');
      if (Number.isFinite(lot.distanceMeters)) {
        metaRow.appendChild(createEl('span', 'is-dist', `距 ${core.formatDistance(lot.distanceMeters)}`));
      }
      metaRow.appendChild(createEl('span', '', lot.qrContent ? '一键直达' : '微信扫码'));
      if (core.isValidCoord(lot.location)) metaRow.appendChild(createEl('span', '', '已设坐标'));
      body.appendChild(metaRow);
      choice.appendChild(body);

      const side = createEl('span', 'menu-item-side');
      const mark = createEl('span', 'lot-option-check');
      mark.setAttribute('aria-hidden', 'true');
      side.appendChild(mark);
      const detailPill = createEl('span', 'menu-detail-btn', '详情');
      detailPill.setAttribute('role', 'button');
      detailPill.setAttribute('aria-label', `查看${lot.name}详情`);
      detailPill.addEventListener('click', (e) => {
        e.stopPropagation();
        selectCover(index);
        closeLotMenu(false);
        openLotDetail(lot);
      });
      side.appendChild(detailPill);
      choice.appendChild(side);

      choice.addEventListener('click', () => { selectCover(index); closeLotMenu(true); });
      menu.appendChild(choice);
      stage.appendChild(buildCoverCard(lot, index));
      const dot = createEl('button', 'cover-dot');
      dot.type = 'button';
      dot.setAttribute('role', 'tab');
      dot.setAttribute('aria-label', lot.name);
      dot.addEventListener('click', () => selectCover(index));
      dots.appendChild(dot);
    });

    state.coverCards = Array.from(stage.querySelectorAll('.cover-card'));
    coverEl.classList.remove('hidden');
    footEl.classList.remove('hidden');
    measureCoverflow();
    layoutCoverflow(true);
    updateCoverflowUI();
    renderNearbyButton();
  }

  function renderNearbyButton() {
    const btn = $('nearbyBtn');
    const hasLocations = state.lots.some((lot) => lot.location);
    btn.disabled = !state.lots.length || state.nearbyPending;
    if (state.nearbyPending) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
    btn.textContent = state.nearbyPending ? '定位中…' : state.nearbyLocation ? '恢复原顺序' : hasLocations ? '按距离排序' : !state.smartEnabled ? '记录停车位置' : state.contextLocation ? '更新位置推荐' : '启用位置推荐';
    btn.setAttribute('aria-pressed', String(Boolean(state.nearbyLocation)));
  }

  function sortNearby() {
    if (state.nearbyPending) return;
    state.userSelected = true;
    if (state.nearbyLocation) {
      state.nearbyLocation = null;
      renderLots();
      showToast('已恢复原顺序');
      return;
    }
    if (!state.smartEnabled && !state.lots.some((lot) => lot.location)) {
      const active = state.coverLots[state.coverIndex];
      if (active) { openEditLot(active); toggleManualLocation(true); showToast('先为当前停车场设置位置'); }
      return;
    }
    if (!navigator.geolocation) {
      showToast('当前浏览器不支持定位');
      return;
    }
    const revision = state.selectionRevision;
    state.nearbyPending = true;
    renderNearbyButton();
    navigator.geolocation.getCurrentPosition((pos) => {
      state.nearbyPending = false;
      state.contextLocation = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
      state.contextAt = Date.now();
      if (!state.lots.some((lot) => lot.location)) {
        if (state.smartEnabled && revision === state.selectionRevision) { state.userSelected = false; applyRecommendation(state.contextLocation); }
        renderLots();
        showToast(state.smartEnabled ? '已更新位置推荐，本机将学习使用习惯' : '已获取位置，可编辑停车场记录位置');
        return;
      }
      state.nearbyLocation = state.contextLocation;
      const nearest = core.sortLots(state.lots, state.nearbyLocation, '')[0];
      if (state.smartEnabled) state.recommendation = core.recommendLot(state.lots, state.nearbyLocation);
      if (nearest && Number.isFinite(nearest.distanceMeters) && revision === state.selectionRevision) {
        state.pinnedId = nearest._id;
        savePinned();
      }
      renderLots();
      showToast('已按距离排序');
    }, () => {
      state.nearbyPending = false;
      renderNearbyButton();
      showToast('无法获取位置，请检查权限后重试');
    }, { timeout: 6000, maximumAge: 60000 });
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
    dismissToast();
    recordUsage(lot);
    state.fallbackLot = lot;
    state.fallbackMode = mode || lot.provider || 'generic';
    const isMini = state.fallbackMode === 'wx_minicode' || lot.provider === 'wx_minicode';
    const hasImage = Boolean(lot.fallbackImage);
    const img = $('fallbackImg');
    img.parentElement.classList.toggle('hidden', !hasImage);
    if (hasImage) img.src = lot.fallbackImage; else img.removeAttribute('src');
    $('fallbackTitle').textContent = lot.name;
    $('fallbackTip').textContent = isMini
      ? '在微信里长按图片即可进入小程序；其他浏览器可保存图片，用微信「扫一扫 → 相册」识别，或复制名称到微信搜索。'
      : lot.qrContent ? '复制链接或扫码进入官方缴费页。' : '保存二维码图片，打开微信扫一扫，从相册选择。';
    $('fallbackCopyBtn').hidden = isMini ? false : !lot.qrContent;
    $('fallbackCopyBtn').textContent = isMini ? '复制小程序名称' : '复制缴费链接';
    $('fallbackWxBtn').textContent = isMini ? '复制名称并打开微信' : lot.qrContent ? '复制链接并打开微信' : '打开微信扫一扫';
    $('fallbackWxBtn').hidden = isWeChat();
    const target = core.sanitizeLotTarget(lot.qrContent || '');
    $('fallbackTarget').textContent = target;
    $('fallbackTarget').classList.toggle('hidden', !target);
    const short = core.extractWxShortLink(target);
    const canOpen = Boolean(target && !isMini && !short && (lot.provider !== 'phone580' || isWeChat()));
    $('fallbackOpenBtn').hidden = !canOpen;
    $('fallbackOpenBtn').textContent = lot.provider === 'wx_launch' ? '打开小程序' : '打开官方缴费页';
    $('fallbackCopyBtn').classList.toggle('btn-primary', !canOpen);
    $('fallbackCopyBtn').classList.toggle('btn-ghost', canOpen);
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

  function recordUsage(lot) {
    state.userSelected = true;
    state.selectionRevision++;
    const idx = state.lots.findIndex((x) => x._id === lot._id);
    if (idx < 0) return;
    state.pinnedId = lot._id;
    savePinned();
    const now = Date.now();
    if (!state.smartEnabled || now - (state.recentUsage.get(lot._id) || 0) < 60000) return;
    state.recentUsage.set(lot._id, now);
    state.lots[idx].useCount = (Number(state.lots[idx].useCount) || 0) + 1;
    state.lots[idx].lastUsedAt = now;
    state.lots[idx].useHistory = core.recordLotUse(state.lots[idx].useHistory, now);
    if (state.contextLocation && now - state.contextAt < 5 * 60000) {
      state.lots[idx].useAreas = core.recordUseArea(state.lots[idx].useAreas, state.contextLocation, now);
    }
    saveLots();
  }

  async function openLotPay(lot) {
    if (state.payOpening) return;
    state.payOpening = true;
    setTimeout(() => { state.payOpening = false; }, 900);
    const shortInfo = core.extractWxShortLink((lot.meta && lot.meta.shortLink) || lot.qrContent || '');
    if (!core.sanitizeLotTarget(lot.qrContent || '') && !lot.fallbackImage) { showToast('还没有缴费链接，请编辑补充'); return; }
    recordUsage(lot);

    if (lot.provider === 'wx_launch' || core.extractWxLaunch(lot.qrContent || '')) {
      launchWxMini(lot);
      return;
    }

    if (lot.provider === 'wx_minicode') {
      openFallback(lot, 'wx_minicode');
      return;
    }

    if (shortInfo) {
      if (await copyWithFeedback(shortInfo.shortLink, '已复制小程序链接，请在微信打开')) openWeChatScheme();
      return;
    }

    if (lot.provider === 'phone580' && !isWeChat()) {
      openFallback(lot, 'phone580');
      return;
    }

    const targetUrl = core.buildPayTargetUrl(lot, state.primaryPlate);
    if (targetUrl) {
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
    dismissToast();
    if (state.plates.length === 0) {
      openKeyboard('粤');
      return;
    }
    const list = $('plateList');
    list.innerHTML = '';
    state.plates.forEach((p) => {
      const item = createEl('div', `plate-item ${p === state.primaryPlate ? 'plate-item-active' : ''}`);
      const choose = createEl('button', 'plate-select', core.formatPlate(p));
      choose.type = 'button';
      choose.setAttribute('aria-pressed', String(p === state.primaryPlate));
      choose.setAttribute('aria-label', `选择车牌 ${core.formatPlate(p)}`);
      item.appendChild(choose);
      const right = createEl('div', 'plate-item-right');
      if (p === state.primaryPlate) right.appendChild(createEl('span', 'plate-current', '当前'));
      const edit = createEl('button', 'plate-del plate-edit', '编辑');
      edit.type = 'button';
      edit.setAttribute('aria-label', `编辑车牌 ${core.formatPlate(p)}`);
      edit.addEventListener('click', (e) => {
        e.stopPropagation();
        $('plateSheetMask').classList.add('hidden');
        openKeyboard(p, p);
      });
      right.appendChild(edit);
      const del = createEl('button', 'plate-del', '删除');
      del.type = 'button';
      del.setAttribute('aria-label', `删除车牌 ${core.formatPlate(p)}`);
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!window.confirm(`删除车牌 ${core.formatPlate(p)}？`)) return;
        haptic('warning');
        state.plates = state.plates.filter((x) => x !== p);
        if (state.primaryPlate === p) state.primaryPlate = state.plates[0] || '';
        savePlates();
        renderPlatePill();
        if (state.plates.length === 0) $('plateSheetMask').classList.add('hidden');
        else openPlateSheet();
        renderLots();
      });
      right.appendChild(del);
      item.appendChild(right);
      choose.addEventListener('click', () => {
        haptic('selection');
        state.primaryPlate = p;
        savePlates();
        renderPlatePill();
        $('plateSheetMask').classList.add('hidden');
        renderLots();
      });
      list.appendChild(item);
    });
    $('plateSheetMask').classList.remove('hidden');
  }

  function placeKbChar(ch) {
    const pos = state.kbCursor;
    if (pos >= 8) return;
    state.kbPlate = state.kbPlate.slice(0, pos) + ch + state.kbPlate.slice(pos + 1);
    state.kbCursor = Math.min(8, pos + 1);
    state.kbProvinceMode = false;
    haptic('selection');
    renderKeyboard();
  }

  function showKeyPreview(btn, ch) {
    const preview = $('keyPreview');
    const sheet = btn?.closest?.('.pk-sheet');
    if (!preview || !sheet) return;
    const sheetRect = sheet.getBoundingClientRect();
    const rect = btn.getBoundingClientRect();
    preview.textContent = ch;
    preview.style.left = `${rect.left - sheetRect.left + rect.width / 2}px`;
    preview.style.top = `${rect.top - sheetRect.top}px`;
    preview.classList.remove('hidden');
    clearTimeout(showKeyPreview._timer);
    showKeyPreview._timer = setTimeout(() => preview.classList.add('hidden'), 180);
  }

  function renderKeyboard() {
    if ($('plateInput').value !== state.kbPlate) $('plateInput').value = state.kbPlate;
    const slotsEl = $('kbSlots');
    slotsEl.innerHTML = '';
    slotsEl.classList.toggle('is-ev-mode', state.kbPlate.length === 8);
    for (let i = 0; i < 8; i += 1) {
      const ch = state.kbPlate[i] || '';
      const slot = createEl('button', `pk-slot ${i === 7 ? 'pk-slot-nev' : ''} ${state.kbCursor === i ? 'pk-slot-active' : ''}`);
      slot.type = 'button';
      slot.setAttribute('aria-label', `第 ${i + 1} 位${ch ? '：' + ch : '，空白'}`);
      slot.setAttribute('aria-pressed', String(state.kbCursor === i));
      if (ch) slot.textContent = ch;
      else if (i === 7) slot.appendChild(createEl('span', 'pk-nev-hint', '新能源'));
      slot.addEventListener('click', () => {
        haptic('selection');
        state.kbCursor = Math.min(i, state.kbPlate.length);
        state.kbProvinceMode = state.kbCursor === 0;
        renderKeyboard();
      });
      slotsEl.appendChild(slot);
    }

    const doneBtn = $('kbDoneBtn');
    doneBtn.classList.toggle('pk-done-active', core.isValidPlate(state.kbPlate));
    doneBtn.disabled = !core.isValidPlate(state.kbPlate);
    $('plateHint').textContent = core.isValidPlate(state.kbPlate) ? '车牌格式正确 · 点击任意一位可修改' : `已输入 ${state.kbPlate.length} 位 · 蓝牌 7 位 / 新能源 8 位`;

    const keysEl = $('kbKeys');
    keysEl.innerHTML = '';
    if (state.kbProvinceMode) {
      const grid = createEl('div', 'pk-grid-province');
      core.PROVINCES.forEach((prov) => {
        const b = createEl('button', 'pk-key', prov);
        b.type = 'button';
        b.addEventListener('click', () => {
          showKeyPreview(b, prov);
          placeKbChar(prov);
        });
        grid.appendChild(b);
      });
      keysEl.appendChild(grid);
    } else {
      const wrap = createEl('div', 'pk-grid-alpha');
      ALPHA_ROWS.forEach((row, rowIdx) => {
        const r = createEl('div', 'pk-row');
        row.forEach((ch) => {
          const disabled = state.kbCursor >= 8 || (state.kbCursor === 1 && rowIdx === 0);
          const b = createEl('button', `pk-key ${disabled ? 'pk-key-disabled' : ''}`, ch);
          b.type = 'button';
          b.disabled = disabled;
          b.addEventListener('click', () => {
            if (!disabled) {
              showKeyPreview(b, ch);
              placeKbChar(ch);
            }
          });
          r.appendChild(b);
        });
        wrap.appendChild(r);
      });
      const last = createEl('div', 'pk-row');
      SUFFIX_KEYS.forEach((ch) => {
        const disabled = state.kbCursor < 6 || state.kbCursor >= 8 || state.kbCursor < state.kbPlate.length - 1;
        const b = createEl('button', `pk-key ${disabled ? 'pk-key-disabled' : ''}`, ch);
        b.type = 'button';
        b.disabled = disabled;
        b.addEventListener('click', () => {
          if (!disabled) placeKbChar(ch);
        });
        last.appendChild(b);
      });
      const del = createEl('button', 'pk-key pk-key-del', '删除');
      del.type = 'button';
      del.addEventListener('click', () => {
        if (!state.kbPlate) return;
        haptic('selection');
        const pos = Math.max(0, state.kbCursor - 1);
        state.kbPlate = state.kbPlate.slice(0, pos) + state.kbPlate.slice(pos + 1);
        state.kbCursor = pos;
        state.kbProvinceMode = pos === 0;
        renderKeyboard();
      });
      last.appendChild(del);
      wrap.appendChild(last);
      keysEl.appendChild(wrap);
    }
  }

  function openKeyboard(initial, editing = '') {
    dismissToast();
    state.kbPlate = core.normalizePlate(initial || '粤');
    state.editingPlate = editing;
    state.kbCursor = state.kbPlate.length;
    $('kbMask').querySelector('.pk-title').textContent = editing ? '编辑车牌号' : '输入车牌号';
    state.kbProvinceMode = state.kbPlate.length === 0;
    renderKeyboard();
    $('kbMask').classList.remove('hidden');
  }

  // Add / Batch / Edit Sheet
  let formBaseline = '';
  let manualLocBaseline = '';
  function manualLocationDraft() {
    return JSON.stringify([$('locAddress').value.trim(), $('locCoord').value.trim(), $('locSystem').value, $('locOrder').value]);
  }
  function manualLocationDirty() { return manualLocationDraft() !== manualLocBaseline; }
  function formSnapshot() {
    return JSON.stringify([$('inputName').value.trim(), $('inputUrl').value.trim(), state.formLocation || null, state.formLocationLabel, state.formLocationSource, state.formLocationAccuracy, manualLocationDirty() ? manualLocationDraft() : null]);
  }
  function formIsDirty() {
    return state.batchBusy || state.pendingBatch.length > 0 || formSnapshot() !== formBaseline;
  }
  function requestCloseForm() {
    if (formIsDirty() && !window.confirm('当前输入或待导入停车码尚未保存，确定放弃？')) return false;
    $('addSheetMask').classList.add('hidden');
    return true;
  }
  function resetFieldErrors() {
    $('inputName').removeAttribute('aria-invalid');
    $('inputUrl').removeAttribute('aria-invalid');
    $('inputNameError').classList.add('hidden');
    $('providerHint').classList.remove('field-error');
  }
  function fieldError(id, message) {
    const input = $(id);
    const hint = id === 'inputName' ? $('inputNameError') : $('providerHint');
    input.setAttribute('aria-invalid', 'true');
    hint.textContent = message;
    hint.classList.remove('hidden');
    hint.classList.add('field-error');
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    showToast(message);
  }

  function toggleManualLocation(open) {
    $('manualLocPanel').classList.toggle('hidden', !open);
    $('manualLocBtn').setAttribute('aria-expanded', String(open));
    if (open) $('manualLocPanel').scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }

  function openParkingMap() {
    const session = state.formSession;
    const existing = core.isValidCoord(state.formLocation);
    const nearby = [state.contextLocation, state.nearbyLocation, ...state.lots.map(lot => lot.location)].find(core.isValidCoord);
    // Cancel any pending GPS request so it cannot overwrite a new choice.
    state.formLocationRequest++;
    $('recordLocBtn').disabled = false;
    $('recordLocBtn').removeAttribute('aria-busy');
    renderFormLocation();
    window.ParkMapPicker.open({
      initial: existing ? state.formLocation : nearby || {latitude:23.1291,longitude:113.2644},
      initialHint: nearby ? '从已知位置附近开始，选择停车场入口。' : '默认从广州开始，可查找其他城市。',
      existing, label: state.formLocationLabel, theme: document.documentElement.dataset.theme,
      places: state.lots.map(lot => ({name:lot.name, label:lot.locationLabel, location:lot.location})),
      onConfirm: (location, name) => {
        if (session !== state.formSession || $('addSheetMask').classList.contains('hidden')) return;
        state.formLocationRequest++;
        state.formLocation = location;
        state.formLocationLabel = String(name || $('inputName').value.trim() || state.formLocationLabel || '').slice(0,160);
        state.formLocationSource = 'map'; state.formLocationAccuracy = null;
        $('locAddress').value = state.formLocationLabel;
        $('locCoord').value = `${location.longitude.toFixed(7)},${location.latitude.toFixed(7)}`;
        $('locSystem').value = 'wgs84'; $('locOrder').value = 'lnglat';
        $('locCoord').removeAttribute('aria-invalid'); $('manualLocHint').classList.remove('field-error');
        $('manualLocHint').textContent = '地图选点已记录为 WGS84 坐标。';
        manualLocBaseline = manualLocationDraft();
        toggleManualLocation(false); renderFormLocation(); haptic('success'); showToast('已选择停车场位置');
      },
      onFallback: () => { if (session === state.formSession && !$('addSheetMask').classList.contains('hidden')) toggleManualLocation(true); }
    });
  }

  function renderFormLocation() {
    const loc = state.formLocation;
    const valid = core.isValidCoord(loc);
    const label = state.formLocationLabel;
    const accuracy = state.formLocationSource === 'gps' && Number.isFinite(state.formLocationAccuracy) ? ` · 精度约 ${Math.round(state.formLocationAccuracy)}m` : '';
    $('locText').textContent = valid ? `已设置${label ? '：' + label : '位置'}${accuracy}` : label ? `已记录地址：${label} · 待补坐标` : '尚未设置位置';
    $('clearLocBtn').classList.toggle('hidden', !valid && !label);
    const preview = $('locPreviewLink');
    preview.classList.toggle('hidden', !valid);
    if (valid) {
      const point = core.wgsToGcj(loc.latitude, loc.longitude);
      const marker = new URL('https://uri.amap.com/marker');
      marker.searchParams.set('position', `${point.longitude.toFixed(6)},${point.latitude.toFixed(6)}`);
      marker.searchParams.set('name', label || $('inputName').value.trim() || '停车场');
      marker.searchParams.set('src', 'parking-hub');
      marker.searchParams.set('callnative', '0');
      preview.href = marker.href;
    } else preview.removeAttribute('href');
  }

  function resetManualLocation(lot = null) {
    state.formLocationRequest++;
    state.formLocation = core.isValidCoord(lot?.location) ? { latitude:lot.location.latitude, longitude:lot.location.longitude } : null;
    state.formLocationLabel = String(lot?.locationLabel || '').slice(0,160);
    state.formLocationSource = lot?.locationSource || (state.formLocation ? 'gps' : state.formLocationLabel ? 'address' : '');
    state.formLocationAccuracy = Number.isFinite(lot?.locationAccuracy) ? lot.locationAccuracy : null;
    $('locAddress').value = state.formLocationLabel;
    $('locCoord').value = state.formLocation ? `${state.formLocation.longitude.toFixed(7)},${state.formLocation.latitude.toFixed(7)}` : '';
    $('locSystem').value = state.formLocation ? 'wgs84' : 'auto';
    $('locOrder').value = 'lnglat';
    $('locCoord').removeAttribute('aria-invalid');
    $('manualLocHint').classList.remove('field-error');
    $('manualLocHint').textContent = '纯数字坐标请选择对应地图来源；完整链接可自动识别。';
    $('recordLocBtn').disabled = false;
    $('recordLocBtn').removeAttribute('aria-busy');
    manualLocBaseline = manualLocationDraft();
    toggleManualLocation(false);
    renderFormLocation();
  }

  function applyManualLocation(quiet = false) {
    const label = $('locAddress').value.trim();
    const raw = $('locCoord').value.trim();
    const hint = $('manualLocHint');
    function fail(message) {
      toggleManualLocation(true);
      hint.textContent = message;
      hint.classList.add('field-error');
      $('locCoord').setAttribute('aria-invalid','true');
      $('locCoord').focus({ preventScroll:true });
      showToast(message,3200);
      return false;
    }
    if (!raw && !label) return fail('请输入停车场地址、坐标或地图链接');
    const result = raw ? core.parseMapLocation(raw, $('locSystem').value, $('locOrder').value) : null;
    if (result && !result.ok) return fail(result.error);
    state.formLocationRequest++;
    $('recordLocBtn').disabled = false;
    $('recordLocBtn').removeAttribute('aria-busy');
    state.formLocation = result?.location || null;
    state.formLocationLabel = label;
    state.formLocationSource = result ? 'manual' : 'address';
    state.formLocationAccuracy = null;
    $('locCoord').removeAttribute('aria-invalid');
    hint.classList.remove('field-error');
    hint.textContent = result ? (result.warning || `已确认：${result.location.longitude.toFixed(6)}, ${result.location.latitude.toFixed(6)}（WGS84）`) : '已记录地址；补充坐标后才能参与附近排序。';
    manualLocBaseline = manualLocationDraft();
    renderFormLocation();
    if (!quiet) haptic(result?.warning ? 'warning' : 'success');
    return true;
  }
  function openAddSheet() {
    dismissToast();
    state.formSession++;
    state.batchBusy = false;
    $('albumInput').disabled = false;
    $('albumInput').value = '';
    $('batchProgress').classList.add('hidden');
    state.editingLotId = null;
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
    resetManualLocation();
    $('saveSingleBtn').textContent = '保存停车场';
    resetFieldErrors();
    formBaseline = formSnapshot();
    $('addSheetMask').querySelector('.sheet-scroll').scrollTop = 0;
    $('addSheetMask').classList.remove('hidden');
  }

  function openEditLot(lot) {
    dismissToast();
    state.formSession++;
    state.batchBusy = false;
    state.pendingBatch = [];
    state.editingLotId = lot._id;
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
    resetManualLocation(lot);
    $('saveSingleBtn').textContent = '保存修改';
    resetFieldErrors();
    formBaseline = formSnapshot();
    $('addSheetMask').querySelector('.sheet-scroll').scrollTop = 0;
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
      input.setAttribute('aria-label', `第 ${idx + 1} 个停车场名称`);
      input.maxLength = 60;
      input.addEventListener('input', (e) => { state.pendingBatch[idx].name = e.target.value; input.removeAttribute('aria-invalid'); });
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
      box.appendChild(createEl('span', 'pending-tag', item.tagText));
      if (item.fallbackImage) {
        const image = createEl('img', 'pending-preview');
        image.src = item.fallbackImage;
        image.alt = '待确认缴费码';
        box.appendChild(image);
      }
      list.appendChild(box);
    });
  }

  function upsertLots(newLots, keepExisting = false) {
    const now = Date.now();
    const next = state.lots.slice();
    const result = { added: 0, skipped: 0, firstId: '', ok: false };
    newLots.forEach((lot, i) => {
      const key = core.lotKey(lot);
      const byId = lot._id ? next.findIndex((x) => x._id === lot._id) : -1;
      const idx = byId >= 0 ? byId : next.findIndex((x) => key && core.lotKey(x) === key);
      if (idx >= 0) {
        if (keepExisting) { result.skipped++; return; }
        next[idx] = Object.assign({}, next[idx], lot, { updatedAt: now });
        result.firstId ||= next[idx]._id;
      } else {
        const entry = Object.assign({
          _id: `lot_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          useCount: 0,
          lastUsedAt: 0,
          createdAt: now,
          updatedAt: now
        }, lot);
        next.push(entry);
        result.added++;
        result.firstId ||= entry._id;
      }
    });
    result.ok = commitLots(next);
    return result;
  }

  function selectSavedLot(id) {
    if (!id) return;
    state.userSelected = true;
    state.selectionRevision++;
    state.pinnedId = id;
    savePinned();
  }

  function clearShareParamFromUrl() {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('share');
      let nextHash = url.hash || '';
      if (/share=/i.test(nextHash) || /share%3D/i.test(nextHash)) nextHash = '';
      history.replaceState(null, '', url.pathname + (url.search || '') + nextHash);
    } catch {
      try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch {}
    }
  }

  function checkIncomingShare() {
    const token = core.extractShareToken(window.location.hash, window.location.search);
    if (!token) return;
    const shared = core.decodeSharePayload(token);
    if (shared.length === 0) {
      state.pendingShareLots = [];
      showToast('分享链接无效或已损坏');
      return;
    }
    state.pendingShareLots = shared;
    const analysis = core.analyzeShareImport(state.lots, shared);
    const btn = $('shareImportBtn');
    btn.disabled = false;
    if (analysis.freshCount > 0) {
      const updateSuffix = analysis.updatableCount > 0 ? ` · ${analysis.updatableCount} 个可更新` : '';
      $('shareBannerText').textContent = `收到 ${analysis.total} 个停车码 · ${analysis.freshCount} 个新码${updateSuffix}`;
      btn.textContent = '立即导入';
      btn.dataset.shareAction = 'import';
    } else if (analysis.updatableCount > 0) {
      $('shareBannerText').textContent = `收到 ${analysis.total} 个停车码 · ${analysis.updatableCount} 个信息有更新`;
      btn.textContent = '立即更新';
      btn.dataset.shareAction = 'update';
    } else {
      $('shareBannerText').textContent = `收到 ${analysis.total} 个停车码 · 均已在列表中`;
      btn.textContent = '知道了';
      btn.dataset.shareAction = 'ack';
    }
    $('shareBanner').classList.remove('hidden');
  }

  function applyIncomingShareImport() {
    let incoming = state.pendingShareLots.slice();
    if (!incoming.length) {
      const token = core.extractShareToken(window.location.hash, window.location.search);
      if (token) incoming = core.decodeSharePayload(token);
    }
    if (!incoming.length) {
      showToast('分享内容已失效，请让家人重新分享');
      $('shareBanner').classList.add('hidden');
      clearShareParamFromUrl();
      return;
    }
    const now = Date.now();
    const next = state.lots.slice();
    const dismissed = loadDismissedSeeds();
    let added = 0;
    let updated = 0;
    let skipped = 0;
    let firstId = '';

    incoming.forEach((lot, i) => {
      const key = core.lotKey(lot);
      if (!key) return;
      const idx = next.findIndex((x) => core.lotKey(x) === key);
      if (idx >= 0) {
        const prev = next[idx];
        const nextName = String(lot.name || '').trim() || prev.name;
        const nextAddr = lot.address !== undefined ? String(lot.address || '').trim() : prev.address;
        const nextProv = lot.provider || prev.provider;
        const nextMeta = lot.meta && typeof lot.meta === 'object' ? Object.assign({}, prev.meta || {}, lot.meta) : prev.meta;
        const changed = nextName !== prev.name || nextAddr !== (prev.address || '') || nextProv !== prev.provider || JSON.stringify(nextMeta || {}) !== JSON.stringify(prev.meta || {});
        if (changed) {
          // Preserve receiver's local location, usage history, and custom fallbackImage.
          next[idx] = Object.assign({}, prev, {
            name: nextName,
            address: nextAddr,
            provider: nextProv,
            meta: nextMeta,
            capabilities: lot.capabilities || prev.capabilities,
            fallbackImage: prev.fallbackImage || lot.fallbackImage || '',
            updatedAt: now
          });
          updated += 1;
          firstId ||= prev._id;
        } else {
          skipped += 1;
        }
      } else {
        const entry = Object.assign({
          _id: `share_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          useCount: 0,
          lastUsedAt: 0,
          createdAt: now,
          updatedAt: now
        }, lot);
        next.push(entry);
        added += 1;
        firstId ||= entry._id;
        dismissed.delete(key);
        const seed = core.SEED_LOTS.find((s) => core.lotKey(s) === key);
        if (seed && seed._id) dismissed.delete(seed._id);
      }
    });

    if (added > 0 || updated > 0) {
      if (!commitLots(next)) return;
      saveDismissedSeeds(dismissed);
      if (firstId) selectSavedLot(firstId);
      state.pendingShareLots = [];
      $('shareBanner').classList.add('hidden');
      clearShareParamFromUrl();
      renderLots();
      const parts = [];
      if (added > 0) parts.push(`新增 ${added} 个`);
      if (updated > 0) parts.push(`更新 ${updated} 个`);
      if (skipped > 0) parts.push(`跳过 ${skipped} 个重复`);
      showToast(`已导入：${parts.join(' · ')}`);
      return;
    }

    state.pendingShareLots = [];
    $('shareBanner').classList.add('hidden');
    clearShareParamFromUrl();
    showToast(`这 ${incoming.length} 个停车码已在你的列表中`);
  }

  function bindHaptics() {
    const selector = 'button, a[href], label.album-drop, [role="button"], [role="radio"], .theme-option, .plate-item, .pk-slot, .sheet-mask, .modal-mask, input:not([type="file"]), textarea, select';
    let pressed = null;
    let pressPoint = null;
    function clearPress() {
      if (pressed) pressed.classList.remove('is-pressed');
      pressed = null;
      pressPoint = null;
    }
    document.addEventListener('pointerdown', (e) => {
      clearPress();
      if (!e.isPrimary || e.button !== 0) return;
      const hit = e.target.closest?.('button, a[href], label.album-drop, .pk-slot, .plate-item, select, .cover-card');
      if (!hit || hit.disabled || hit.getAttribute('aria-disabled') === 'true' || hit.classList.contains('pk-key-disabled')) return;
      pressed = hit;
      pressPoint = { x: e.clientX, y: e.clientY };
      pressed.classList.add('is-pressed');
    }, true);
    document.addEventListener('pointermove', (e) => {
      if (pressPoint && Math.hypot(e.clientX - pressPoint.x, e.clientY - pressPoint.y) > 9) clearPress();
    }, { capture: true, passive: true });
    ['pointerup', 'pointercancel', 'dragstart', 'visibilitychange'].forEach((event) => document.addEventListener(event, clearPress, true));
    window.addEventListener('blur', clearPress);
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
        if (lastHapticAt >= stamp) return;
        haptic(hit.matches('select, [role="radio"], .pk-slot, .pk-key, input, textarea') ? 'selection' : 'light');
      }, 0);
    }, true);
  }

  function bindEvents() {
    bindHaptics();
    bindCoverflowEvents();
    bindLotMenu();
    $('nearbyBtn').addEventListener('click', sortNearby);
    $('smartBtn').addEventListener('click', () => {
      state.smartEnabled = !state.smartEnabled;
      localStorage.setItem(KEY_SMART, state.smartEnabled ? 'on' : 'off');
      state.recommendation = null;
      if (!state.smartEnabled) {
        state.contextLocation = null;
        state.contextAt = 0;
        state.recentUsage.clear();
        state.lots.forEach((lot) => { delete lot.useHistory; delete lot.useAreas; delete lot.useCount; delete lot.lastUsedAt; });
        saveLots();
      } else {
        state.userSelected = false;
        initRecommendation();
      }
      renderLots();
      showToast(state.smartEnabled ? '智能置顶已开启' : '智能置顶已关闭，学习记录已清除');
    });
    $('copyPlateBtn').addEventListener('click', () => copyWithFeedback(state.primaryPlate, '已复制当前车牌'));
    $('themeBtn').addEventListener('click', () => {
      dismissToast();
      applyTheme();
      $('themeSheetMask').classList.remove('hidden');
    });
    $('closeThemeSheetBtn').addEventListener('click', () => $('themeSheetMask').classList.add('hidden'));
    const iosHapticEl = $('iosHapticLabel');
    if (iosHapticEl) iosHapticEl.addEventListener('click', (e) => e.stopPropagation());
    window.addEventListener('hashchange', checkIncomingShare);
    $('closeDetailSheetBtn')?.addEventListener('click', () => $('lotDetailMask').classList.add('hidden'));
    $('hapticPingBtn')?.addEventListener('click', () => {
      haptic('success');
      showToast(`触感波形预览（${state.hapticLevel === 'soft' ? '柔和' : state.hapticLevel === 'crisp' ? '强劲' : '标准'}）`);
    });
    document.querySelectorAll('[data-haptic-level]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.hapticLevel = btn.dataset.hapticLevel === 'soft' || btn.dataset.hapticLevel === 'crisp' ? btn.dataset.hapticLevel : 'standard';
        try { localStorage.setItem(KEY_HAPTIC_LEVEL, state.hapticLevel); } catch {}
        applyTheme();
        haptic('medium');
      });
    });

    document.querySelectorAll('.theme-option').forEach((option) => {
      option.addEventListener('click', (e) => {
        const mode = normalizeThemeMode(option.dataset.themeMode);
        setThemeMode(mode, e);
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

    $('plateInput').addEventListener('input', () => {
      state.kbPlate = core.normalizePlate($('plateInput').value).slice(0, 8);
      state.kbCursor = state.kbPlate.length;
      state.kbProvinceMode = !state.kbPlate;
      renderKeyboard();
    });
    $('plateInput').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !$('kbDoneBtn').disabled) $('kbDoneBtn').click();
    });
    $('kbCancelBtn').addEventListener('click', () => $('kbMask').classList.add('hidden'));
    $('kbDoneBtn').addEventListener('click', () => {
      const clean = core.normalizePlate(state.kbPlate);
      if (!core.isValidPlate(clean)) {
        showToast('请输入完整车牌号（7 位蓝牌或 8 位新能源）');
        return;
      }
      if (state.editingPlate && clean !== state.editingPlate) {
        if (state.plates.includes(clean)) { showToast('该车牌已存在，请直接选择'); return; }
        state.plates = state.plates.map(p => p === state.editingPlate ? clean : p);
      } else if (!state.plates.includes(clean)) state.plates.unshift(clean);
      state.primaryPlate = clean;
      savePlates();
      renderPlatePill();
      $('kbMask').classList.add('hidden');
      showToast(state.editingPlate ? '车牌已修改并设为当前' : '已设为当前车牌');
      renderLots();
    });

    $('addBtn').addEventListener('click', openAddSheet);
    $('emptyAlbumBtn').addEventListener('click', () => {
      openAddSheet();
      $('albumInput').click();
    });
    $('closeAddSheetBtn').addEventListener('click', requestCloseForm);

    $('seedBtn').addEventListener('click', () => {
      const result = upsertLots(core.SEED_LOTS, true);
      if (!result.ok) return;
      saveDismissedSeeds(new Set());
      selectSavedLot(result.firstId);
      showToast(`已添加 ${result.added} 个常用停车场`);
      renderLots();
    });

    $('syncSeedBtn').addEventListener('click', () => {
      if (formIsDirty() && !window.confirm('导入常用停车场将关闭当前编辑，放弃当前未保存内容？')) return;
      const result = upsertLots(core.SEED_LOTS, true);
      if (!result.ok) return;
      saveDismissedSeeds(new Set());
      selectSavedLot(result.firstId);
      $('addSheetMask').classList.add('hidden');
      showToast(`新增 ${result.added} 个 · 保留 ${result.skipped} 个已有停车场`);
      renderLots();
    });

    $('shareBtn').addEventListener('click', async () => {
      if (state.lots.length === 0) {
        showToast('先添加停车场，再分享给家人');
        return;
      }
      // Share codes, never device-local location coordinates or learning history.
      const token = core.encodeSharePayload(state.lots.map(lot => Object.assign({}, lot, { location: null })));
      const base = window.location.href.split('#')[0];
      const shareUrl = `${base}#share=${token}`;
      const count = core.decodeSharePayload(token).length;
      if (!count) { showToast('这些停车码只有本机原图，暂不支持链接分享'); return; }
      if (count < state.lots.length && !window.confirm(`可分享 ${count} 个停车码；仅保存在本机的图片不会包含在链接中。继续？`)) return;
      if (navigator.share) {
        try { await navigator.share({ title: '停车码', text: '分享常用停车场', url: shareUrl }); return; }
        catch (error) { if (error && error.name === 'AbortError') return; }
      }
      await copyWithFeedback(shareUrl, '已复制分享链接，发给家人就能一起用');
    });

    $('shareImportBtn').addEventListener('click', applyIncomingShareImport);
    $('shareDismissBtn').addEventListener('click', () => {
      state.pendingShareLots = [];
      $('shareBanner').classList.add('hidden');
      clearShareParamFromUrl();
    });

    $('albumInput').addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length || state.batchBusy) return;
      const session = state.formSession;
      const progress = $('batchProgress');
      state.batchBusy = true;
      e.target.disabled = true;
      $('savePendingBtn').disabled = true;
      progress.classList.remove('hidden');
      progress.textContent = `正在识别 0/${Math.min(12, files.length)} 张`;
      try {
        const decodedList = await qrBatch.decodeFileList(files, (done, total) => {
          if (session === state.formSession) progress.textContent = `正在识别 ${done}/${total} 张`;
        });
        if (session !== state.formSession) return;
        let added = 0, skipped = 0, failed = 0;
        const existing = new Set([...state.lots, ...state.pendingBatch].map(core.lotKey));
        for (const res of decodedList) {
          const target = core.sanitizeLotTarget(res.qrContent || '');
          if (!target && !res.fallbackImage) { failed++; continue; }
          const key = target || res.fallbackImage;
          if (existing.has(key)) { skipped++; continue; }
          existing.add(key);
          const parsed = target ? core.inferProviderFromUrl(target) : { provider: 'generic', providerLabel: '保留原图，长按识别' };
          state.pendingBatch.push({
            name: parsed.name || `停车场 ${state.pendingBatch.length + 1}`,
            address: parsed.address || '', qrContent: target,
            provider: parsed.provider, meta: parsed.meta || {},
            capabilities: parsed.capabilities || { autoQuery: false, authRequired: false },
            tagText: parsed.providerLabel || '一键直达',
            fallbackImage: res.fallbackImage || ''
          });
          added++;
        }
        renderPendingBatch();
        progress.textContent = `新增 ${added} 张 · 重复 ${skipped} 张 · 无法识别 ${failed} 张${files.length > 12 ? ' · 仅处理前 12 张' : ''}`;
      } catch {
        if (session === state.formSession) progress.textContent = '识别失败，请重新选择照片';
      } finally {
        if (session === state.formSession) {
          state.batchBusy = false;
          e.target.value = '';
          e.target.disabled = false;
          $('savePendingBtn').disabled = false;
        }
      }
    });

    $('savePendingBtn').addEventListener('click', () => {
      if (state.batchBusy || !state.pendingBatch.length) return;
      const invalid = state.pendingBatch.findIndex((lot) => !lot.name.trim());
      if (invalid >= 0) { const input = $('pendingList').querySelectorAll('input')[invalid]; input?.focus(); input?.setAttribute('aria-invalid', 'true'); showToast('请填写所有停车场名称'); return; }
      if (formSnapshot() !== formBaseline && !window.confirm('手动填写的停车场尚未保存，继续导入相册并放弃手动填写内容？')) return;
      const result = upsertLots(state.pendingBatch.map((lot) => Object.assign({}, lot, { name: lot.name.trim() })), true);
      if (!result.ok) return;
      selectSavedLot(result.firstId);
      state.pendingBatch = [];
      $('addSheetMask').classList.add('hidden');
      showToast(`已添加 ${result.added} 个停车场${result.skipped ? ` · 跳过 ${result.skipped} 个重复` : ''}`);
      renderLots();
    });

    $('inputUrl').addEventListener('input', () => {
      const url = $('inputUrl').value.trim();
      const parsed = core.inferProviderFromUrl(url);
      $('providerHint').textContent = url && !core.sanitizeLotTarget(url)
        ? '链接格式无效，请检查' : parsed.providerLabel;
      const invalid = Boolean(url && !core.sanitizeLotTarget(url));
      $('providerHint').classList.toggle('field-error', invalid);
      if (invalid) $('inputUrl').setAttribute('aria-invalid', 'true'); else $('inputUrl').removeAttribute('aria-invalid');
    });
    $('inputName').addEventListener('input', () => {
      $('inputName').removeAttribute('aria-invalid');
      $('inputNameError').classList.add('hidden');
    });
    $('inputUrl').addEventListener('blur', () => {
      const parsed = core.inferProviderFromUrl($('inputUrl').value);
      if (!$('inputName').value.trim() && parsed.name) $('inputName').value = parsed.name;
    });
    $('clearLocBtn').addEventListener('click', () => {
      resetManualLocation();
      showToast('已清除停车场位置');
    });

    $('manualLocBtn').addEventListener('click', () => toggleManualLocation($('manualLocPanel').classList.contains('hidden')));
    $('mapLocBtn').addEventListener('click', openParkingMap);
    $('applyLocBtn').addEventListener('click', () => applyManualLocation());
    $('locCoord').addEventListener('input', () => {
      if (/https?:\/\/|^geo:/i.test($('locCoord').value)) $('locSystem').value = 'auto';
      $('locCoord').removeAttribute('aria-invalid');
      $('manualLocHint').classList.remove('field-error');
      $('manualLocHint').textContent = '确认前请检查坐标来源；完整地图链接可选择自动识别。';
      $('locPreviewLink').classList.add('hidden');
    });
    $('locAddress').addEventListener('input', () => { if (manualLocationDirty()) $('locPreviewLink').classList.add('hidden'); });
    ['locSystem', 'locOrder'].forEach(id => $(id).addEventListener('change', () => { if (manualLocationDirty()) $('locPreviewLink').classList.add('hidden'); }));
    $('locSearchLink').addEventListener('click', () => {
      const address = $('locAddress').value.trim() || $('inputName').value.trim() || '停车场';
      const url = new URL('https://uri.amap.com/search');
      url.searchParams.set('keyword', address);
      url.searchParams.set('view', 'map');
      url.searchParams.set('src', 'parking-hub');
      url.searchParams.set('callnative', '0');
      $('locSearchLink').href = url.href;
    });
    $('pasteLocBtn').addEventListener('click', async () => {
      const session = state.formSession;
      try {
        if (!navigator.clipboard?.readText) throw new Error('clipboard unavailable');
        const pasted = await navigator.clipboard.readText();
        if (session !== state.formSession) return;
        if (!pasted.trim()) { showToast('剪贴板没有可用内容'); return; }
        $('locCoord').value = pasted.trim().slice(0, 4000);
        if (/https?:\/\/|^geo:/i.test(pasted)) $('locSystem').value = 'auto';
        $('locCoord').dispatchEvent(new Event('input', { bubbles: true }));
        showToast('已粘贴，请确认位置');
      } catch { if (session === state.formSession) { $('locCoord').focus(); showToast('无法读取剪贴板，请在输入框长按粘贴'); } }
    });

    $('recordLocBtn').addEventListener('click', () => {
      if (!navigator.geolocation) {
        toggleManualLocation(true);
        showToast('当前浏览器无法获取位置，可异地设置');
        return;
      }
      const session = state.formSession;
      const request = ++state.formLocationRequest;
      $('recordLocBtn').disabled = true;
      $('recordLocBtn').setAttribute('aria-busy', 'true');
      $('locText').textContent = '正在定位…';
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (session !== state.formSession || request !== state.formLocationRequest) return;
          if (manualLocationDirty() && !window.confirm('手动输入的位置尚未确认，用当前位置替换？')) { $('recordLocBtn').disabled = false; $('recordLocBtn').removeAttribute('aria-busy'); renderFormLocation(); return; }
          $('recordLocBtn').disabled = false;
          $('recordLocBtn').removeAttribute('aria-busy');
          state.formLocation = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
          state.formLocationSource = 'gps';
          state.formLocationAccuracy = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null;
          $('locAddress').value = state.formLocationLabel;
          $('locCoord').value = `${state.formLocation.longitude.toFixed(7)},${state.formLocation.latitude.toFixed(7)}`;
          $('locSystem').value = 'wgs84'; $('locOrder').value = 'lnglat';
          manualLocBaseline = manualLocationDraft();
          renderFormLocation();
          showToast(state.formLocationAccuracy > 150 ? '已记录当前位置，定位精度较低，可异地核对' : '已记录当前位置');
        },
        () => {
          if (session !== state.formSession || request !== state.formLocationRequest) return;
          $('recordLocBtn').disabled = false;
          $('recordLocBtn').removeAttribute('aria-busy');
          renderFormLocation();
          toggleManualLocation(true);
          showToast('无法获取定位，可通过地址或坐标异地设置');
        },
        { timeout: 8000, enableHighAccuracy: true, maximumAge: 0 }
      );
    });

    $('saveSingleBtn').addEventListener('click', () => {
      const name = $('inputName').value.trim();
      const rawUrl = $('inputUrl').value.trim();
      const qrContent = core.sanitizeLotTarget(rawUrl);
      if (!name) { fieldError('inputName', '请填写停车场名称'); return; }
      const original = state.lots.find((lot) => lot._id === state.editingLotId);
      if (state.editingLotId && !original) { showToast('该停车场已在其他窗口删除，请关闭后重新添加'); return; }
      if ((rawUrl && !qrContent) || (!qrContent && (!original || !original.fallbackImage))) { fieldError('inputUrl', '请填写有效的缴费链接或小程序链接'); return; }
      if (qrContent && state.lots.some((lot) => lot._id !== state.editingLotId && core.sanitizeLotTarget(lot.qrContent) === qrContent)) { fieldError('inputUrl', '该缴费链接已经添加'); return; }
      if (manualLocationDirty() && !applyManualLocation(true)) return;
      if ((state.pendingBatch.length || state.batchBusy) && !window.confirm('还有未添加的相册停车码，是否保存当前手动填写的停车场并放弃相册内容？')) return;
      const parsed = core.inferProviderFromUrl(qrContent);
      if (qrContent && (!original || qrContent !== core.sanitizeLotTarget(original.qrContent))) {
        state.formProvider = parsed.provider;
        state.formMeta = parsed.meta || {};
        state.formCapabilities = parsed.capabilities;
      } else if (original && !qrContent) {
        state.formProvider = original.qrContent ? 'generic' : original.provider;
        state.formMeta = original.qrContent ? {} : original.meta;
        state.formCapabilities = { autoQuery: false, authRequired: false };
      }
      const wasEditing = Boolean(state.editingLotId);

      if (state.editingLotId) {
        const idx = state.lots.findIndex((x) => x._id === state.editingLotId);
        if (idx >= 0) {
          const next = state.lots.slice();
          next[idx] = Object.assign({}, state.lots[idx], {
            name,
            qrContent,
            fallbackImage: qrContent && qrContent !== state.lots[idx].qrContent ? '' : state.lots[idx].fallbackImage,
            provider: state.formProvider,
            meta: state.formMeta,
            capabilities: state.formCapabilities,
            location: state.formLocation,
            locationLabel: state.formLocationLabel,
            locationSource: state.formLocationSource,
            locationAccuracy: state.formLocationAccuracy,
            updatedAt: Date.now()
          });
          if (!commitLots(next)) return;
          selectSavedLot(next[idx]._id);
        }
      } else {
        const result = upsertLots([{
          name,
          qrContent,
          provider: state.formProvider,
          meta: state.formMeta,
          capabilities: state.formCapabilities,
          location: state.formLocation,
          locationLabel: state.formLocationLabel,
          locationSource: state.formLocationSource,
          locationAccuracy: state.formLocationAccuracy
        }]);
        if (!result.ok) return;
        selectSavedLot(result.firstId);
      }

      $('addSheetMask').classList.add('hidden');
      showToast(wasEditing ? '修改已保存' : '停车场已添加');
      renderLots();
    });

    $('deleteLotBtn').addEventListener('click', () => {
      if (!state.editingLotId) return;
      const target = state.lots.find((x) => x._id === state.editingLotId);
      if (!target || !window.confirm(`确定删除「${target.name}」？`)) return;
      const oldIndex = state.lots.indexOf(target);
      const wasPinned = state.pinnedId === target._id;
      const dismissed = loadDismissedSeeds();
      const keys = [core.lotKey(target), target._id];
      const seed = core.SEED_LOTS.find((s) => s._id === target._id || core.lotKey(s) === core.lotKey(target));
      if (seed) keys.push(core.lotKey(seed));
      const newlyDismissed = keys.filter(key => key && !dismissed.has(key));
      if (!commitLots(state.lots.filter(x => x._id !== target._id))) return;
      newlyDismissed.forEach(key => dismissed.add(key));
      saveDismissedSeeds(dismissed);
      if (state.recommendation?.id === target._id) state.recommendation = null;
      if (state.pinnedId === state.editingLotId) {
        state.pinnedId = state.lots[Math.min(oldIndex, state.lots.length - 1)]?._id || '';
        savePinned();
      }
      $('addSheetMask').classList.add('hidden');
      renderLots();
      offerUndo(`已删除「${target.name}」`, () => {
        if (state.lots.some(lot => lot._id === target._id || core.lotKey(lot) === core.lotKey(target))) { showToast('该停车场已存在'); return true; }
        const next = state.lots.slice();
        next.splice(Math.min(oldIndex, next.length), 0, target);
        if (!commitLots(next)) return false;
        const current = loadDismissedSeeds(); newlyDismissed.forEach(key => current.delete(key)); saveDismissedSeeds(current);
        if (wasPinned) selectSavedLot(target._id);
        renderLots();
        showToast('已撤销删除');
        return true;
      });
    });

    $('undoBtn').addEventListener('click', () => { if (undoAction && undoAction() !== false) closeUndo(); });
    $('undoDismissBtn').addEventListener('click', closeUndo);

    $('closeFallbackBtn').addEventListener('click', () => { $('fallbackModalMask').classList.add('hidden'); state.payOpening = false; });
    $('fallbackOpenBtn').addEventListener('click', () => {
      const lot = state.fallbackLot;
      if (!lot) return;
      $('fallbackModalMask').classList.add('hidden');
      state.payOpening = false;
      openLotPay(lot);
    });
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
    $('fallbackCopyBtn').addEventListener('click', async () => {
      const lot = state.fallbackLot;
      if (!lot) return;
      const isMini = state.fallbackMode === 'wx_minicode' || lot.provider === 'wx_minicode';
      const text = isMini ? (lot.meta && lot.meta.appName) || lot.name : lot.qrContent || lot.name;
      await copyWithFeedback(text, isMini ? `已复制「${text}」` : '已复制缴费链接');
    });
    $('fallbackWxBtn').addEventListener('click', async () => {
      const lot = state.fallbackLot;
      if (!lot) return;
      const isMini = state.fallbackMode === 'wx_minicode' || lot.provider === 'wx_minicode';
      const text = isMini ? (lot.meta && lot.meta.appName) || lot.name : lot.qrContent || lot.name;
      if (!isMini && !lot.qrContent) { openWeChatScheme(); return; }
      if (await copyWithFeedback(text, isMini ? `已复制「${text}」` : '已复制缴费链接')) openWeChatScheme();
    });

    // Dialog focus, escape, background tapping and form-session invalidation.
    const dialogs = ['mapMask', 'lotDetailMask', 'plateSheetMask', 'themeSheetMask', 'kbMask', 'addSheetMask', 'fallbackModalMask'].map($);
    let activeDialog = null;
    let returnFocus = null;
    let addSheetWasOpen = false;
    const syncDialog = () => {
      const next = dialogs.find((dialog) => !dialog.classList.contains('hidden')) || null;
      const addSheetOpen = !$('addSheetMask').classList.contains('hidden');
      if (addSheetWasOpen && !addSheetOpen) { state.formSession++; if (window.ParkMapPicker.isOpen()) window.ParkMapPicker.close(); }
      addSheetWasOpen = addSheetOpen;
      if (activeDialog === next) return;
      const previous = activeDialog;
      if (!activeDialog && next) returnFocus = document.activeElement;
      if (next && lotMenuIsOpen()) closeLotMenu(false);
      activeDialog = next;
      document.body.classList.toggle('dialog-open', Boolean(next));
      document.querySelector('.page').inert = Boolean(next);
      dialogs.forEach(dialog => {
        dialog.inert = dialog !== next;
        dialog.setAttribute('aria-hidden', String(dialog !== next));
      });
      if (next) {
        const close = previous?.id === 'mapMask' && next.id === 'addSheetMask' ? $('mapLocBtn') : next.querySelector('button');
        if (close) close.focus({ preventScroll: true });
      } else if (returnFocus && document.contains(returnFocus) && !returnFocus.disabled) {
        returnFocus.focus({ preventScroll: true });
      } else {
        (document.querySelector('.cover-card.is-active .cover-pay') || $('addBtn')).focus({ preventScroll: true });
      }
    };
    dialogs.forEach((dialog) => {
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.inert = true;
      dialog.setAttribute('aria-hidden', 'true');
      const title = dialog.querySelector('.sheet-title, .pk-title, .modal-title');
      if (title) {
        if (!title.id) title.id = dialog.id + 'Title';
        dialog.setAttribute('aria-labelledby', title.id);
      }
      dialog.addEventListener('click', (e) => {
        if (e.target === dialog) { if (dialog.id === 'addSheetMask') requestCloseForm(); else if (dialog.id === 'mapMask') window.ParkMapPicker.close(); else dialog.classList.add('hidden'); }
      });
      new MutationObserver(syncDialog).observe(dialog, { attributes: true, attributeFilter: ['class'] });
    });
    document.addEventListener('keydown', (e) => {
      if (!activeDialog) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (activeDialog.id === 'addSheetMask') requestCloseForm(); else if (activeDialog.id === 'mapMask') window.ParkMapPicker.close(); else activeDialog.classList.add('hidden');
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(activeDialog.querySelectorAll('button, input:not([type="file"]), select, textarea, a[href], canvas[tabindex]'))
        .filter((item) => !item.disabled && !item.hidden && item.tabIndex >= 0 && item.getClientRects().length);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !activeDialog.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !activeDialog.contains(document.activeElement))) {
        e.preventDefault(); first.focus();
      }
    });

    // Update automatic appearance only when returning; no payment requests.
    const onReturn = () => {
      if (document.hidden) return;
      state.payOpening = false;
      if (state.themeMode === 'auto') applyTheme();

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
      if (event.key && ![KEY_LOTS, KEY_PLATES, KEY_PRIMARY, KEY_PINNED, KEY_DISMISSED_SEEDS, KEY_SMART].includes(event.key)) return;
      loadStorage();
      if (!state.smartEnabled || !state.lots.some(lot => lot._id === state.recommendation?.id)) state.recommendation = null;
      renderPlatePill();
      
      renderLots();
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
  initRecommendation();
})();
