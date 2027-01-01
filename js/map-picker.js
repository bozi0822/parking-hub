(function () {
  'use strict';
  // Public OpenFreeMap vector tiles; no credentials, no server or address API.
  const CDN = 'https://unpkg.com/maplibre-gl@6.23.1/dist/';
  const MODULE = CDN + 'maplibre-gl.mjs';
  const STYLES = 'https://tiles.openfreemap.org/styles/';
  const MIN_ZOOM = 15;
  const CITIES = {
    广州:[113.2644,23.1291], 深圳:[114.0579,22.5431], 佛山:[113.1214,23.0215], 东莞:[113.7518,23.0207], 珠海:[113.5767,22.2707], 中山:[113.3928,22.5176], 惠州:[114.4162,23.1115], 江门:[113.0819,22.5787], 香港:[114.1694,22.3193], 澳门:[113.5439,22.1987], 北京:[116.4074,39.9042], 上海:[121.4737,31.2304], 杭州:[120.1551,30.2741], 成都:[104.0665,30.5723], 重庆:[106.5516,29.5630], 南京:[118.7969,32.0603], 武汉:[114.3054,30.5931], 长沙:[112.9388,28.2282], 西安:[108.9398,34.3416], 厦门:[118.0894,24.4798], 福州:[119.2965,26.0745], 苏州:[120.5853,31.2989], 天津:[117.2000,39.1333], 郑州:[113.6254,34.7466], 青岛:[120.3826,36.0671], 济南:[117.0009,36.6758], 昆明:[102.8329,24.8801], 南宁:[108.3669,22.8170], 海口:[110.1983,20.0440], 沈阳:[123.4315,41.8057], 大连:[121.6147,38.9140], 哈尔滨:[126.5350,45.8038], 长春:[125.3235,43.8171], 贵阳:[106.6302,26.6470], 南昌:[115.8582,28.6829], 无锡:[120.3119,31.4912], 宁波:[121.5500,29.8746]
  };
  const $ = id => document.getElementById(id);
  const valid = location => window.ParkCore.isValidCoord(location);
  let active = null;
  let library = null;
  let importAttempts = 0;
  function hide(id, hidden) { $(id).classList.toggle('hidden', hidden); }
  function hint(message) { $('mapSelectionText').textContent = message; }
  function feedback() { try { if (!document.hidden) navigator.vibrate?.(8); } catch {} }
  function showResults(items) {
    $('mapSearchResults').replaceChildren();
    hide('mapSearchResults', !items.length);
    items.forEach(item => {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = item.name;
      button.addEventListener('click', () => { if (active?.ready) select(active, item.coordinates, item.name); });
      $('mapSearchResults').append(button);
    });
  }
  function coords(center) {
    return { latitude:Number(center.lat.toFixed(7)), longitude:Number((((center.lng + 180) % 360 + 360) % 360 - 180).toFixed(7)) };
  }
  function update(s) {
    if (active !== s || !s.ready) return;
    const zoom = s.map.getZoom();
    const candidate = coords(s.map.getCenter());
    const canConfirm = s.selected && !s.moving && zoom >= MIN_ZOOM && valid(candidate);
    $('mapConfirmBtn').disabled = !canConfirm;
    hint(s.moving ? '移动地图，将图钉对准停车场入口' : zoom < MIN_ZOOM ? '放大地图，选择实际停车场入口' : !s.selected ? '点击地图或拖动图钉选择实际入口' : s.name ? `已选择：${s.name} · 可微调图钉` : '已选择图钉所在位置 · 可继续微调');
  }
  function select(s, coordinates, name = '') {
    if (active !== s || !s.ready || !Array.isArray(coordinates) || !valid({longitude:coordinates[0],latitude:coordinates[1]})) return;
    showResults([]); s.selected = true; s.name = name; s.moving = false;
    s.map.jumpTo({ center:coordinates, zoom:Math.max(s.map.getZoom(),16) });
    update(s); feedback();
  }
  function dispose(s) {
    clearTimeout(s?.timer);
    if (s?.map) { try { s.map.remove(); } catch {} s.map = null; }
    $('mapSurface').replaceChildren();
  }
  function close() {
    const s = active;
    if (!s) return;
    active = null; dispose(s); showResults([]); hide('mapMask', true);
    s.options.onClose?.();
  }
  function failed(s, message) {
    if (active !== s) return;
    s.ready = false; s.failed = true; dispose(s);
    hide('mapPin', true); hide('mapZoom', true); hide('mapLoadStatus', false);
    $('mapLoadText').textContent = message; hide('mapRetryBtn', false); hide('mapFallbackBtn', false);
    $('mapConfirmBtn').disabled = true; $('mapSearchBtn').disabled = true; $('mapHereBtn').disabled = true;
    hint('地图不可用，仍可录入地址或地图分享链接。');
  }
  function ensureCSS() {
    if ($('parkMapCSS')) return;
    const link = document.createElement('link'); link.id = 'parkMapCSS'; link.rel = 'stylesheet'; link.href = CDN + 'maplibre-gl.css';
    link.addEventListener('error', () => link.remove(), {once:true}); document.head.append(link);
  }
  async function initialize(s) {
    s.ready = false; s.failed = false; s.selected = !!s.options.existing; s.name = s.options.existing ? (s.options.label || '') : ''; s.moving = false;
    hide('mapLoadStatus', false); hide('mapRetryBtn', true); hide('mapFallbackBtn', true); hide('mapPin', true); hide('mapZoom', true);
    $('mapLoadText').textContent = '正在加载地图…'; $('mapConfirmBtn').disabled = true; $('mapSearchBtn').disabled = true; $('mapHereBtn').disabled = true;
    hint(s.options.existing ? '正在打开已保存的位置' : s.options.initialHint || '点击或拖动地图选择停车场入口');
    const attempt = ++s.attempt;
    s.timer = setTimeout(() => { if (active === s && s.attempt === attempt && !s.ready) failed(s,'地图加载超时，请检查网络后重试。'); }, 14000);
    try {
      ensureCSS();
      // A failed dynamic import can be cached by the browser; use a fresh URL for a retry.
      if (!library) library = await import(++importAttempts > 1 ? `${MODULE}?retry=${Date.now()}-${importAttempts}` : MODULE);
      if (active !== s || s.attempt !== attempt || s.failed) return;
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (active !== s || s.attempt !== attempt || s.failed) return;
      s.map = new library.Map({ container:$('mapSurface'), style:STYLES + (s.options.theme === 'dark' ? 'dark' : 'liberty'), center:[s.options.initial.longitude,s.options.initial.latitude], zoom:s.options.existing ? 16 : 12, minZoom:3, maxZoom:20, pitch:0, bearing:0, dragRotate:false, pitchWithRotate:false, attributionControl:false, maplibreLogo:false });
      const map = s.map;
      map.touchZoomRotate?.disableRotation();
      map.on('load', () => {
        if (active !== s || s.map !== map || s.failed) return;
        clearTimeout(s.timer); s.ready = true;
        hide('mapLoadStatus',true); hide('mapZoom',false); hide('mapPin',false);
        $('mapSearchBtn').disabled = false; $('mapHereBtn').disabled = false;
        map.resize(); update(s);
      });
      map.on('click', e => { if (!s.ready || s.map !== map) return; const point = coords(e.lngLat); select(s,[point.longitude,point.latitude]); });
      map.on('dragstart', () => { if (!s.ready) return; s.selected = true; s.name = ''; s.moving = true; showResults([]); update(s); });
      map.on('movestart', () => { if (!s.ready) return; s.moving = true; update(s); });
      map.on('moveend', () => { if (!s.ready) return; s.moving = false; update(s); });
      map.on('error', e => { if (active === s && s.map === map && !s.ready && /webgl|context lost/i.test(e.error?.message || '')) failed(s,'此设备无法显示互动地图，请改用地址或链接。'); });
    } catch { if (active === s && s.attempt === attempt && !s.failed) failed(s,'无法连接地图服务，请检查网络或使用备用录入。'); }
  }
  function open(options) {
    if (active) close();
    const initial = valid(options.initial) ? options.initial : {latitude:23.1291,longitude:113.2644};
    const s = active = { options:{...options,initial}, attempt:0, ready:false, selected:false, moving:false, name:'', map:null, timer:null };
    $('mapSearchInput').value = ''; showResults([]); hide('mapMask',false); initialize(s);
  }
  $('mapCancelBtn').addEventListener('click', close);
  $('mapRetryBtn').addEventListener('click', () => { if (active?.failed) initialize(active); });
  $('mapFallbackBtn').addEventListener('click', () => { const callback = active?.options.onFallback; close(); callback?.(); });
  $('mapConfirmBtn').addEventListener('click', () => {
    const s = active;
    if (!s?.ready || !s.selected || s.moving || s.map.getZoom() < MIN_ZOOM) return;
    const point = coords(s.map.getCenter()); if (!valid(point)) return;
    const name = s.name; close(); s.options.onConfirm?.(point,name);
  });
  $('mapZoomIn').addEventListener('click', () => { if (active?.ready) active.map.jumpTo({zoom:Math.min(20,active.map.getZoom()+1)}); });
  $('mapZoomOut').addEventListener('click', () => { if (active?.ready) active.map.jumpTo({zoom:Math.max(3,active.map.getZoom()-1)}); });
  $('mapHereBtn').addEventListener('click', () => {
    const s = active; if (!s?.ready) return;
    if (!navigator.geolocation) { hint('当前设备不支持定位，可以查找城市或拖动地图。'); return; }
    $('mapHereBtn').disabled = true; hint('正在获取当前位置…');
    const attempt = s.attempt;
    const finish = () => { if (active !== s || s.attempt !== attempt || !s.ready) return false; $('mapHereBtn').disabled = false; return true; };
    navigator.geolocation.getCurrentPosition(pos => { if (finish()) { showResults([]); s.selected=false; s.name=''; s.map.jumpTo({center:[pos.coords.longitude,pos.coords.latitude],zoom:16}); update(s); hint('已移到当前位置附近，请点选停车场入口。'); } }, () => { if (finish()) hint('无法获取定位，请查找城市或拖动地图。'); }, {timeout:8000,enableHighAccuracy:true,maximumAge:0});
  });
  $('mapSearchForm').addEventListener('submit', e => {
    e.preventDefault(); const s = active; if (!s?.ready) return;
    const query = $('mapSearchInput').value.trim(); if (!query) { hint('请输入城市或当前地图上可见的地点名称。'); return; }
    showResults([]);
    const city = query.replace(/市$|特别行政区$/g,'');
    if (Object.hasOwn(CITIES,city)) {
      s.selected = false; s.name = ''; s.map.jumpTo({center:CITIES[city],zoom:12}); update(s); hint(`已跳转${city}，放大地图选择停车场入口。`); return;
    }
    const matches = []; const seen = new Set();
    try {
      for (const feature of s.map.queryRenderedFeatures()) {
        if (feature.geometry?.type !== 'Point') continue;
        const p = feature.properties || {}; const names = [p['name:zh'],p['name:zh-Hans'],p.name,p['name:en']].filter(v=>typeof v==='string'&&v);
        const name = names.find(v=>v.toLocaleLowerCase().includes(query.toLocaleLowerCase())); const point = feature.geometry.coordinates;
        if (!name || !valid({ longitude:point[0], latitude:point[1] }) || seen.has(name)) continue;
        seen.add(name); matches.push({name,coordinates:point}); if (matches.length >= 6) break;
      }
    } catch {}
    showResults(matches); hint(matches.length ? '选择地点后可微调到实际入口。' : '当前地图没有匹配地点；先跳转城市、放大附近，或通过地址/链接录入。');
  });
  window.ParkMapPicker = {open,close,isOpen:()=>!!active};
})();
