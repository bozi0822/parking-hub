(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ParkCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PROVINCES = [
    '京', '津', '沪', '渝', '冀', '豫', '云', '辽', '黑',
    '湘', '皖', '鲁', '新', '苏', '浙', '赣', '鄂', '桂',
    '甘', '晋', '蒙', '陕', '吉', '闽', '贵', '粤', '青',
    '藏', '川', '宁', '琼'
  ];

  const PLATE_REGEX = /^[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4,5}[A-HJ-NP-Z0-9挂学警港澳]$/;
  const EARTH_RADIUS_M = 6371000;
  const NEARBY_THRESHOLD_M = 500;

  const SEED_LOTS = [
    {
      _id: 'seed_kapark_1',
      name: '互助停车',
      qrContent: 'https://api.kapark.cn/qr?id=1',
      provider: 'kapark',
      address: '缴费后 15 分钟内离场',
      meta: {
        parkId: -1,
        resolvedUrl: 'https://h5.kapark.cn/parking/tmp?iParkID=-1&AppId=kpwechat01&id=1'
      },
      capabilities: { autoQuery: false, authRequired: false },
      fallbackImage: 'codes/park1.jpg'
    },
    {
      _id: 'seed_phone580_2',
      name: '莲花公园停车场',
      qrContent: 'https://parking.phone580.com/platform-fzs/#/home?codeId=65d5c54ee4b0351587deb610',
      provider: 'phone580',
      address: '莲花路2号 · 莲花广场地下停车场',
      meta: {
        codeId: '65d5c54ee4b0351587deb610',
        parkingId: '65d5b495e4b0bd80fba8f13e',
        carPrefix: '粤'
      },
      capabilities: { autoQuery: false, authRequired: true },
      fallbackImage: 'codes/park2.jpg'
    },
    {
      _id: 'seed_minicode_3',
      name: '印享星停车',
      qrContent: '',
      provider: 'wx_minicode',
      address: '微信小程序 · 扫码进入',
      meta: { appName: '印享星停车' },
      capabilities: { autoQuery: false, authRequired: true },
      fallbackImage: 'codes/park3.jpg'
    },
    {
      _id: 'seed_ydt_4',
      name: '广铁U彩停车场',
      qrContent: 'https://wxydt.yidianting.xin/op881',
      provider: 'ydt',
      address: '一点停 · 支付宝/微信支付',
      meta: { operatorId: '881' },
      capabilities: { autoQuery: false, authRequired: false },
      fallbackImage: 'codes/park4.jpg'
    }
  ];

  const SHORTLINK_RE = /#小程序:\/\/([^\/\s]+)\/([A-Za-z0-9_\-]+)/;

  function extractWxShortLink(raw) {
    if (typeof raw !== 'string') return null;
    const m = raw.match(SHORTLINK_RE);
    if (!m) return null;
    return { shortLink: m[0], appName: m[1], code: m[2] };
  }

  // 微信 URL Link（wxaurl.cn / wxmpurl.cn）与 URL Scheme（weixin://dl/business），用于一键唤起小程序
  const WX_LAUNCH_HOSTS = ['wxaurl.cn', 'wxmpurl.cn'];

  function extractWxLaunch(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const u = new URL(trimmed);
      if (u.protocol === 'https:' && WX_LAUNCH_HOSTS.includes(u.hostname.toLowerCase()) && u.pathname.length > 1) {
        return { type: 'link', target: trimmed };
      }
      if (u.protocol === 'weixin:' && u.hostname === 'dl' && /^\/business\/?$/.test(u.pathname)) {
        const hasTicket = Boolean(u.searchParams.get('t'));
        const hasPlain = Boolean(u.searchParams.get('appid') && u.searchParams.get('path'));
        if (hasTicket || hasPlain) return { type: 'scheme', target: trimmed };
      }
    } catch (err) {
      return null;
    }
    return null;
  }

  // UTF-8 helpers (compatible with browsers & Node without deprecated unescape/escape)
  function toUtf8Bytes(str) {
    const input = String(str === undefined || str === null ? '' : str);
    const bytes = [];
    for (let i = 0; i < input.length; i += 1) {
      let code = input.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
        const low = input.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
          i += 1;
        }
      }
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code < 0x10000) {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      } else {
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f)
        );
      }
    }
    return bytes;
  }

  function fromUtf8Bytes(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; ) {
      const b0 = bytes[i];
      if (b0 < 0x80) {
        out += String.fromCharCode(b0);
        i += 1;
      } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
        out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f));
        i += 2;
      } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
        out += String.fromCharCode(
          ((b0 & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)
        );
        i += 3;
      } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
        const cp =
          ((b0 & 0x07) << 18) |
          ((bytes[i + 1] & 0x3f) << 12) |
          ((bytes[i + 2] & 0x3f) << 6) |
          (bytes[i + 3] & 0x3f);
        const offset = cp - 0x10000;
        out += String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
        i += 4;
      } else {
        i += 1;
      }
    }
    return out;
  }

  // RFC 1321 pure-JS MD5
  const MD5_K = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) {
    MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }
  const MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];

  function rotl(x, n) {
    return ((x << n) | (x >>> (32 - n))) >>> 0;
  }

  function toHexLE(num) {
    let out = '';
    for (let i = 0; i < 4; i += 1) {
      out += ((num >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
    }
    return out;
  }

  function md5Hex(input) {
    const bytes = toUtf8Bytes(input);
    const origLenBits = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);

    const lowBits = origLenBits >>> 0;
    const highBits = Math.floor(origLenBits / 0x100000000) >>> 0;
    for (let i = 0; i < 4; i += 1) bytes.push((lowBits >>> (i * 8)) & 0xff);
    for (let i = 0; i < 4; i += 1) bytes.push((highBits >>> (i * 8)) & 0xff);

    let a0 = 0x67452301;
    let b0 = 0xefcdab89;
    let c0 = 0x98badcfe;
    let d0 = 0x10325476;

    const M = new Uint32Array(16);
    for (let offset = 0; offset < bytes.length; offset += 64) {
      for (let j = 0; j < 16; j += 1) {
        const idx = offset + j * 4;
        M[j] =
          (bytes[idx] |
            (bytes[idx + 1] << 8) |
            (bytes[idx + 2] << 16) |
            (bytes[idx + 3] << 24)) >>>
          0;
      }

      let A = a0;
      let B = b0;
      let C = c0;
      let D = d0;

      for (let i = 0; i < 64; i += 1) {
        let F;
        let g;
        if (i < 16) {
          F = (B & C) | (~B & D);
          g = i;
        } else if (i < 32) {
          F = (D & B) | (~D & C);
          g = (5 * i + 1) % 16;
        } else if (i < 48) {
          F = B ^ C ^ D;
          g = (3 * i + 5) % 16;
        } else {
          F = C ^ (B | ~D);
          g = (7 * i) % 16;
        }
        F = (F + A + MD5_K[i] + M[g]) >>> 0;
        A = D;
        D = C;
        C = B;
        B = (B + rotl(F, MD5_S[i])) >>> 0;
      }

      a0 = (a0 + A) >>> 0;
      b0 = (b0 + B) >>> 0;
      c0 = (c0 + C) >>> 0;
      d0 = (d0 + D) >>> 0;
    }

    return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
  }

  function formatYmdUtc8(date = new Date()) {
    const shifted = new Date(date.getTime() + 8 * 3600 * 1000);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const d = String(shifted.getUTCDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }

  function parseDateTimeUtc8(str) {
    if (!str || typeof str !== 'string') return null;
    const cleaned = str.trim().replace(/\//g, '-').replace('T', ' ');
    const match = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (!match) {
      const parsed = Date.parse(str);
      return Number.isNaN(parsed) ? null : parsed;
    }
    return Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4] || 0) - 8,
      Number(match[5] || 0),
      Number(match[6] || 0)
    );
  }

  function formatDuration(enterTimeMs) {
    if (!enterTimeMs || Number.isNaN(enterTimeMs)) return '';
    const diffMin = Math.max(0, Math.floor((Date.now() - enterTimeMs) / 60000));
    const hours = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    return hours > 0 ? `已停 ${hours}小时${mins}分` : `已停 ${mins}分钟`;
  }

  // Plate helpers
  function normalizePlate(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw.replace(/[·\s\-_]/g, '').toUpperCase().trim();
  }

  function isValidPlate(raw) {
    const clean = normalizePlate(raw);
    if (clean.length !== 7 && clean.length !== 8) return false;
    return PLATE_REGEX.test(clean);
  }

  function formatPlate(raw) {
    const clean = normalizePlate(raw);
    if (clean.length <= 2) return clean;
    return `${clean.slice(0, 2)}·${clean.slice(2)}`;
  }

  function isNevPlate(raw) {
    return normalizePlate(raw).length === 8;
  }

  // Distance & 4-tier sorting
  function isValidCoord(loc) {
    return (
      loc &&
      typeof loc.latitude === 'number' &&
      typeof loc.longitude === 'number' &&
      Number.isFinite(loc.latitude) &&
      Number.isFinite(loc.longitude) &&
      Math.abs(loc.latitude) <= 90 &&
      Math.abs(loc.longitude) <= 180
    );
  }

  // Geolocation and distance calculations use WGS84. Convert explicitly tagged map coordinates.
  function wgsToGcj(lat, lon) {
    if (lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271) return { latitude: lat, longitude: lon };
    const x = lon - 105, y = lat - 35, pi = Math.PI;
    let dy = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*Math.sqrt(Math.abs(x));
    dy += (20*Math.sin(6*x*pi) + 20*Math.sin(2*x*pi))*2/3 + (20*Math.sin(y*pi) + 40*Math.sin(y*pi/3))*2/3 + (160*Math.sin(y*pi/12) + 320*Math.sin(y*pi/30))*2/3;
    let dx = 300 + x + 2*y + .1*x*x + .1*x*y + .1*Math.sqrt(Math.abs(x));
    dx += (20*Math.sin(6*x*pi) + 20*Math.sin(2*x*pi))*2/3 + (20*Math.sin(x*pi) + 40*Math.sin(x*pi/3))*2/3 + (150*Math.sin(x*pi/12) + 300*Math.sin(x*pi/30))*2/3;
    const a = 6378245, ee = .006693421622965943, rad = lat*pi/180;
    const magic = 1-ee*Math.sin(rad)**2, root = Math.sqrt(magic);
    return { latitude: lat + dy*180/((a*(1-ee))/(magic*root)*pi), longitude: lon + dx*180/(a/root*Math.cos(rad)*pi) };
  }

  function standardizeLocation(coord, system) {
    if (!isValidCoord(coord) || !['wgs84', 'gcj02', 'bd09'].includes(system)) return null;
    let { latitude: lat, longitude: lon } = coord;
    if (system === 'bd09') {
      const x = lon-.0065, y = lat-.006, k = Math.PI*3000/180;
      const z = Math.sqrt(x*x+y*y)-.00002*Math.sin(y*k);
      const theta = Math.atan2(y,x)-.000003*Math.cos(x*k);
      lon = z*Math.cos(theta); lat = z*Math.sin(theta);
    }
    if (system !== 'wgs84') {
      const targetLat = lat, targetLon = lon;
      for (let i=0; i<6; i++) {
        const projected = wgsToGcj(lat, lon);
        lat += targetLat-projected.latitude; lon += targetLon-projected.longitude;
      }
    }
    const result = { latitude: Number(lat.toFixed(7)), longitude: Number(lon.toFixed(7)) };
    return isValidCoord(result) ? result : null;
  }

  function parseMapLocation(raw, system = 'auto', order = 'lnglat') {
    const text = String(raw || '').trim();
    if (!text) return { ok: false, error: '请输入坐标或包含坐标的地图链接' };
    const pairPattern = /^\s*(-?\d+(?:\.\d+)?)\s*[,，;；\s]\s*(-?\d+(?:\.\d+)?)\s*$/;
    let coord = null, detected = '', center = false, values = [];
    function fromPair(value, preferred) {
      const match = String(value || '').trim().match(pairPattern);
      if (!match) return null;
      const a = Number(match[1]), b = Number(match[2]);
      values = [match[1], match[2]];
      const lonFirst = Math.abs(a)>90 && Math.abs(b)<=90 ? true : Math.abs(b)>90 && Math.abs(a)<=90 ? false : preferred === 'lnglat';
      return lonFirst ? { longitude:a, latitude:b } : { longitude:b, latitude:a };
    }
    function named(lat, lon) {
      if (lat == null || lon == null || !String(lat).trim() || !String(lon).trim()) return null;
      values = [String(lat), String(lon)];
      return { latitude:Number(lat), longitude:Number(lon) };
    }
    const geo = text.match(/^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:[;?]|$)/i);
    const urlText = text.match(/https?:\/\/[^\s<>"，。；]+/i)?.[0];
    if (geo) { detected = 'wgs84'; coord = named(geo[1],geo[2]); }
    else if (urlText) {
      try {
        const u = new URL(urlText), p = u.searchParams, host = u.hostname.toLowerCase();
        const isHost = domain => host === domain || host.endsWith('.'+domain);
        const amap = isHost('amap.com') || isHost('autonavi.com') || isHost('gaode.com');
        const tencent = isHost('map.qq.com');
        const baidu = isHost('map.baidu.com') || isHost('baidu.com');
        const osm = isHost('openstreetmap.org');
        const google = host === 'maps.google.com' || host === 'www.google.com' || host === 'google.com' || host === 'maps.google.cn';
        detected = amap || tencent ? 'gcj02' : baidu ? 'bd09' : osm || google ? 'wgs84' : '';
        const coordType = (p.get('coord_type') || p.get('coordtype') || '').toLowerCase();
        if (/^(wgs84|gps)$/.test(coordType)) detected = 'wgs84';
        else if (/^gcj02$/.test(coordType)) detected = 'gcj02';
        else if (/^bd09(ll)?$/.test(coordType)) detected = 'bd09';
        coord = named(p.get('latitude') ?? p.get('lat') ?? p.get('mlat'), p.get('longitude') ?? p.get('lng') ?? p.get('lon') ?? p.get('mlon'));
        if (!coord && tencent) { const marker = (p.get('marker') || '').match(/(?:^|;)coord:([^;]+)/i); if (marker) coord = fromPair(marker[1], 'latlng'); }
        if (!coord) {
          const key = ['position','location','coord','query','q','ll','center'].find(k => p.has(k) && pairPattern.test(p.get(k)));
          if (key) { coord = fromPair(p.get(key), amap ? 'lnglat' : google || baidu || tencent || osm ? 'latlng' : order); center = key === 'center' || key === 'll'; }
        }
        if (!coord && google) { const marker = u.pathname.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/); const mid = u.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/); if (marker) coord = named(marker[1],marker[2]); else if (mid) { coord = named(mid[1],mid[2]); center = true; } }
        if (!coord && osm) { const mid = u.hash.match(/map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/); if (mid) { coord = named(mid[1],mid[2]); center = true; } }
      } catch {}
      if (!coord) return { ok:false, error:'链接未包含可读取的经纬度。请打开地图后复制完整坐标或带坐标的链接。' };
    } else {
      const lon = text.match(/(?:经度|longitude|lng|lon)\s*[:：=]?\s*(-?\d+(?:\.\d+)?)/i);
      const lat = text.match(/(?:纬度|latitude|lat)\s*[:：=]?\s*(-?\d+(?:\.\d+)?)/i);
      coord = lon && lat ? named(lat[1],lon[1]) : fromPair(text, order);
    }
    if (!isValidCoord(coord)) return { ok:false,error:'坐标格式或范围无效：经度应为 -180 至 180，纬度应为 -90 至 90。' };
    const type = system === 'auto' ? detected : system;
    if (!type) return { ok:false,error:'纯数字坐标无法判断坐标系，请选择坐标来自高德/腾讯、百度或 GPS/WGS84。' };
    const location = standardizeLocation(coord,type);
    if (!location) return { ok:false,error:'坐标无法转换，请检查坐标系与数值。' };
    const coarse = values.some(value => (String(value).split('.')[1] || '').length < 4);
    return { ok:true, location, sourceSystem:type, warning: center ? '这是地图中心坐标，请核对停车场实际入口。' : coarse ? '坐标精度较粗，建议使用至少 5 位小数的坐标。' : '' };
  }

  function haversineMeters(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }

  function formatDistance(meters) {
    if (typeof meters !== 'number' || !Number.isFinite(meters)) return '';
    if (meters < 1000) return `距此 ${Math.round(meters)}m`;
    return `距此 ${(meters / 1000).toFixed(1)}km`;
  }

  function getBucket(item) {
    return typeof item.distanceMeters === 'number' ? 0 : 1;
  }

  function sortLots(items, userLocation, pinnedId) {
    const hasUserLoc = isValidCoord(userLocation);
    const enriched = (Array.isArray(items) ? items : []).map((item) => {
      const distanceMeters =
        hasUserLoc && isValidCoord(item.location)
          ? haversineMeters(
              userLocation.latitude,
              userLocation.longitude,
              item.location.latitude,
              item.location.longitude
            )
          : null;
      const copy = Object.assign({}, item, { distanceMeters });
      delete copy.fee;
      delete copy.priorityGroup;
      const bucket = getBucket(copy);
      copy.priorityGroup = distanceMeters !== null && distanceMeters <= NEARBY_THRESHOLD_M ? 'nearby' : 'other';
      return { copy, bucket };
    });

    enriched.sort((a, b) => {
      const aPinned = pinnedId && a.copy._id === pinnedId ? 0 : 1;
      const bPinned = pinnedId && b.copy._id === pinnedId ? 0 : 1;
      if (aPinned !== bPinned) return aPinned - bPinned;
      if (a.bucket !== b.bucket) return a.bucket - b.bucket;
      if (a.bucket === 0) {
        const dA = typeof a.copy.distanceMeters === 'number' ? a.copy.distanceMeters : Infinity;
        const dB = typeof b.copy.distanceMeters === 'number' ? b.copy.distanceMeters : Infinity;
        if (dA !== dB) return dA - dB;
      }
      const useDiff = (Number(b.copy.useCount) || 0) - (Number(a.copy.useCount) || 0);
      if (useDiff !== 0) return useDiff;
      const lastDiff = (Number(b.copy.lastUsedAt) || 0) - (Number(a.copy.lastUsedAt) || 0);
      if (lastDiff !== 0) return lastDiff;
      return (Number(b.copy.createdAt) || 0) - (Number(a.copy.createdAt) || 0);
    });

    return enriched.map((x) => x.copy);
  }

  // Local-only usage history: store a bounded series of timestamps, never a plate or GPS trace.
  function recordLotUse(history, now = Date.now()) {
    return (Array.isArray(history) ? history : [])
      .filter((t) => Number.isFinite(t) && t <= now && t >= now - 90 * 86400000)
      .concat(now).slice(-80);
  }

  function areaKey(location) {
    if (!isValidCoord(location)) return '';
    return `${Math.round(location.latitude * 100)}:${Math.round(location.longitude * 100)}`;
  }

  function recordUseArea(areas, location, now = Date.now()) {
    const key = areaKey(location);
    const previous = areas && typeof areas === 'object' ? areas : {};
    const valid = Object.fromEntries(Object.entries(previous).filter(([k, v]) =>
      /^-?\d+:-?\d+$/.test(k) && v && Number.isFinite(v.last) && v.last >= now - 90 * 86400000));
    if (key) valid[key] = { count: (Number(valid[key]?.count) || 0) + 1, last: now };
    return Object.fromEntries(Object.entries(valid).sort((a,b) => b[1].last - a[1].last).slice(0, 12));
  }

  function recommendLot(lots, userLocation, now = Date.now()) {
    const current = new Date(now);
    const weekend = (d) => d.getDay() === 0 || d.getDay() === 6;
    const hour = current.getHours();
    const ranked = (Array.isArray(lots) ? lots : []).map((lot) => {
      const times = (Array.isArray(lot.useHistory) ? lot.useHistory : [])
        .filter((t) => Number.isFinite(t) && t <= now && t >= now - 90 * 86400000);
      let score = 0;
      let matching = 0;
      for (const timestamp of times) {
        const date = new Date(timestamp);
        const ago = (now - timestamp) / 86400000;
        const weight = Math.pow(0.5, ago / 21);
        const delta = Math.abs(hour - date.getHours());
        const similarTime = Math.min(delta, 24 - delta) <= 2;
        const similarDay = weekend(date) === weekend(current);
        score += weight * (0.6 + (similarTime ? 2.5 : 0) + (similarDay ? 0.6 : 0));
        if (similarTime && similarDay) matching++;
      }
      let distance = Infinity;
      if (isValidCoord(userLocation) && isValidCoord(lot.location)) {
        distance = haversineMeters(userLocation.latitude, userLocation.longitude, lot.location.latitude, lot.location.longitude);
        if (distance <= 1000) score += 9 * (1 - distance / 1000);
      }
      const area = areaKey(userLocation);
      const areaUse = area && lot.useAreas && lot.useAreas[area];
      const areaCount = areaUse && areaUse.last >= now - 90 * 86400000 ? Number(areaUse.count) || 0 : 0;
      if (areaCount >= 2) score += Math.min(12, areaCount * 3);
      if (lot.lastUsedAt && now - lot.lastUsedAt < 7 * 86400000) score += 0.5;
      const reason = distance <= 500 ? '距离较近' : areaCount >= 2 ? '附近常用' : matching >= 2 ? '这个时段常用' : times.length >= 3 ? '经常使用' : '';
      return { lot, score, reason };
    }).filter((item) => item.reason && item.score >= 3).sort((a, b) => b.score - a.score);
    if (!ranked.length) return null;
    const best = ranked[0];
    if (ranked[1] && best.score - ranked[1].score < 0.75) return null;
    return { id: best.lot._id, reason: best.reason };
  }

  // Safe URL validation (blocks javascript:, data:, vbscript:, etc.)
  function sanitizePayUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return parsed.toString();
    } catch (err) {
      return '';
    }
  }

  function sanitizeLotTarget(raw) {
    const safeUrl = sanitizePayUrl(raw);
    if (safeUrl) return safeUrl;
    const shortInfo = extractWxShortLink(raw);
    if (shortInfo) return shortInfo.shortLink;
    const launchInfo = extractWxLaunch(raw);
    return launchInfo ? launchInfo.target : '';
  }

  // Builds the direct-jump H5 payment URL.
  // For kapark, appends &plate=<plate> so WeChat OAuth redirects back with plate pre-filled & auto-queried.
  function buildPayTargetUrl(lot, plate) {
    if (!lot) return '';
    const cleanPlate = normalizePlate(plate);
    const provider = lot.provider || 'generic';
    const baseQr = sanitizePayUrl(lot.qrContent || '');
    if (provider === 'wx_launch') {
      const launchInfo = extractWxLaunch(lot.qrContent || '');
      return launchInfo ? launchInfo.target : '';
    }

    if (provider === 'ydt') {
      const base = baseQr || 'https://wxydt.yidianting.xin/op881';
      if (!cleanPlate || !isValidPlate(cleanPlate)) return base;
      return `https://wxydt.yidianting.xin/op881#/scanCode/checkFee?carLicenseNumber=${encodeURIComponent(cleanPlate)}`;
    }

    if (provider === 'kapark') {
      const resolved = sanitizePayUrl((lot.meta && lot.meta.resolvedUrl) || '');
      let parkId = lot.meta && lot.meta.parkId !== undefined ? lot.meta.parkId : -1;
      let targetStr = resolved;

      if (!targetStr) {
        if (baseQr && baseQr.toLowerCase().includes('h5.kapark.cn/parking/tmp')) {
          targetStr = baseQr;
        } else {
          targetStr = `https://h5.kapark.cn/parking/tmp?iParkID=${encodeURIComponent(String(parkId))}&AppId=kpwechat01&id=1`;
        }
      }

      try {
        const u = new URL(targetStr);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
        if (!u.searchParams.has('iParkID')) u.searchParams.set('iParkID', String(parkId));
        if (!u.searchParams.has('AppId')) u.searchParams.set('AppId', 'kpwechat01');
        if (cleanPlate && isValidPlate(cleanPlate)) {
          u.searchParams.set('plate', cleanPlate);
        }
        return u.toString();
      } catch (err) {
        return baseQr;
      }
    }

    return baseQr;
  }

  // URL-safe Base64 for UTF-8 strings (works in browser & Node)
  const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function base64UrlEncodeBytes(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i];
      const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
      const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      const n = (b0 << 16) | (b1 << 8) | b2;
      out += B64_CHARS[(n >>> 18) & 63];
      out += B64_CHARS[(n >>> 12) & 63];
      if (i + 1 < bytes.length) out += B64_CHARS[(n >>> 6) & 63];
      if (i + 2 < bytes.length) out += B64_CHARS[n & 63];
    }
    return out.replace(/\+/g, '-').replace(/\//g, '_');
  }

  function base64UrlDecodeBytes(str) {
    const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    const bytes = [];
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < clean.length; i += 1) {
      const idx = B64_CHARS.indexOf(clean[i]);
      if (idx < 0) return [];
      buffer = (buffer << 6) | idx;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >>> bits) & 0xff);
      }
    }
    return bytes;
  }

  function extractShareToken(hash, search) {
    const sources = [String(hash || ''), String(search || '')];
    for (const raw of sources) {
      if (!raw) continue;
      let decoded = raw;
      try { decoded = decodeURIComponent(raw); } catch (err) {}
      const candidates = [raw, decoded];
      for (const s of candidates) {
        const m = s.match(/(?:^|[#?&;])share=([A-Za-z0-9\-_+=]+)/i);
        if (m && m[1]) return m[1].replace(/=+$/, '');
      }
    }
    return '';
  }

  function analyzeShareImport(existingLots, sharedLots) {
    const existing = Array.isArray(existingLots) ? existingLots : [];
    const shared = Array.isArray(sharedLots) ? sharedLots : [];
    const existingMap = new Map();
    existing.forEach((lot) => {
      const key = lotKey(lot);
      if (key && !existingMap.has(key)) existingMap.set(key, lot);
    });
    const seenShare = new Set();
    let freshCount = 0;
    let updatableCount = 0;
    let unchangedCount = 0;
    shared.forEach((lot) => {
      const key = lotKey(lot);
      if (!key || seenShare.has(key)) return;
      seenShare.add(key);
      const prev = existingMap.get(key);
      if (!prev) {
        freshCount += 1;
        return;
      }
      const nextName = String(lot.name || '').trim();
      const prevName = String(prev.name || '').trim();
      const nextAddr = String(lot.address || '').trim();
      const prevAddr = String(prev.address || '').trim();
      const nextProv = String(lot.provider || 'generic');
      const prevProv = String(prev.provider || 'generic');
      const nextMeta = lot.meta && typeof lot.meta === 'object' ? lot.meta : {};
      const prevMeta = prev.meta && typeof prev.meta === 'object' ? prev.meta : {};
      const metaChanged = Object.keys(nextMeta).some((k) => JSON.stringify(nextMeta[k]) !== JSON.stringify(prevMeta[k]));
      if (nextName !== prevName || nextAddr !== prevAddr || nextProv !== prevProv || metaChanged) {
        updatableCount += 1;
      } else {
        unchangedCount += 1;
      }
    });
    return { total: seenShare.size, freshCount, updatableCount, unchangedCount };
  }

  function encodeSharePayload(lots) {
    const minimal = (Array.isArray(lots) ? lots : [])
      .map((l) => {
        const target = sanitizeLotTarget(l.qrContent || '');
        const img = l.fallbackImage && /^codes\/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(l.fallbackImage) ? l.fallbackImage : '';
        if (!target && !img) return null;
        const entry = {
          n: String(l.name || '未命名停车场').trim().slice(0, 40),
          u: target,
          p: ['kapark', 'phone580', 'ydt', 'wx_minicode', 'wx_shortlink', 'wx_launch', 'generic'].includes(l.provider) ? l.provider : 'generic'
        };
        if (l.address) entry.a = String(l.address).trim().slice(0, 100);
        if (isValidCoord(l.location)) {
          entry.loc = [Number(l.location.latitude.toFixed(6)), Number(l.location.longitude.toFixed(6))];
        }
        if (l.meta && typeof l.meta === 'object') {
          const m = {};
          if (l.meta.parkId !== undefined) m.parkId = l.meta.parkId;
          if (l.meta.resolvedUrl) m.resolvedUrl = sanitizePayUrl(l.meta.resolvedUrl);
          if (l.meta.codeId) m.codeId = String(l.meta.codeId);
          if (l.meta.parkingId) m.parkingId = String(l.meta.parkingId);
          if (l.meta.shortLink) m.shortLink = sanitizeLotTarget(l.meta.shortLink);
          if (l.meta.appName) m.appName = String(l.meta.appName).slice(0, 40);
          if (Object.keys(m).length > 0) entry.m = m;
        }
        if (img) entry.img = img;
        return entry;
      })
      .filter(Boolean);

    return base64UrlEncodeBytes(toUtf8Bytes(JSON.stringify({ v: 1, l: minimal })));
  }

  function decodeSharePayload(token) {
    try {
      const jsonStr = fromUtf8Bytes(base64UrlDecodeBytes(token));
      const parsed = JSON.parse(jsonStr);
      if (!parsed || !Array.isArray(parsed.l)) return [];
      return parsed.l
        .map((item) => {
          const qrContent = sanitizeLotTarget(item && item.u);
          const img = typeof item.img === 'string' && /^codes\/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(item.img) ? item.img : '';
          if (!qrContent && !img) return null;
          const provider = ['kapark', 'phone580', 'ydt', 'wx_minicode', 'wx_shortlink', 'wx_launch', 'generic'].includes(item.p) ? item.p : 'generic';
          const lot = {
            name: String(item.n || '未命名停车场').trim().slice(0, 40),
            qrContent,
            provider,
            address: item.a ? String(item.a).trim().slice(0, 100) : '',
            meta: item.m && typeof item.m === 'object' ? item.m : {},
            capabilities: {
              autoQuery: false,
              authRequired: provider === 'phone580' || provider === 'wx_minicode'
            },
            fallbackImage: img,
            location:
              Array.isArray(item.loc) && item.loc.length === 2
                ? { latitude: Number(item.loc[0]), longitude: Number(item.loc[1]) }
                : null
          };
          if (lot.meta.resolvedUrl) {
            lot.meta.resolvedUrl = sanitizePayUrl(lot.meta.resolvedUrl);
          }
          if (lot.location && !isValidCoord(lot.location)) {
            lot.location = null;
          }
          return lot;
        })
        .filter(Boolean);
    } catch (err) {
      return [];
    }
  }

  function inferProviderFromUrl(rawUrl) {
    const launchInfo = extractWxLaunch(rawUrl);
    if (launchInfo) {
      return {
        provider: 'wx_launch',
        providerLabel: '小程序直达 · 单击唤起',
        name: '',
        address: '',
        qrContent: launchInfo.target,
        meta: {},
        capabilities: { autoQuery: false, authRequired: false }
      };
    }
    const shortInfo = extractWxShortLink(rawUrl);
    if (shortInfo) {
      return {
        provider: 'wx_shortlink',
        providerLabel: '小程序链接 · 复制到微信打开',
        name: shortInfo.appName,
        address: '',
        qrContent: shortInfo.shortLink,
        meta: { shortLink: shortInfo.shortLink, appName: shortInfo.appName },
        capabilities: { autoQuery: false, authRequired: false }
      };
    }
    const safe = sanitizePayUrl(rawUrl);
    if (!safe) {
      return {
        provider: 'generic',
        providerLabel: '通用缴费码',
        name: '',
        address: '',
        meta: {},
        capabilities: { autoQuery: false, authRequired: false }
      };
    }
    const u = new URL(safe);
    const host = u.hostname.toLowerCase();
    if (host === 'kapark.cn' || host.endsWith('.kapark.cn')) {
      const pId = u.searchParams.get('iParkID') || u.searchParams.get('parkId');
      const parkId = pId !== null && !Number.isNaN(Number(pId)) ? Number(pId) : -1;
      return {
        provider: 'kapark',
        providerLabel: '互助停车 · 直达官方页',
        name: '互助停车',
        address: '',
        meta: {
          parkId,
          resolvedUrl:
            host === 'h5.kapark.cn'
              ? safe
              : `https://h5.kapark.cn/parking/tmp?iParkID=${encodeURIComponent(String(parkId))}&AppId=kpwechat01&id=${encodeURIComponent(u.searchParams.get('id') || '1')}`
        },
        capabilities: { autoQuery: false, authRequired: false }
      };
    }
    if (host === 'parking.phone580.com' || host.endsWith('.phone580.com')) {
      let codeId = u.searchParams.get('codeId') || '';
      if (!codeId && u.hash && u.hash.includes('?')) {
        const hp = new URLSearchParams(u.hash.slice(u.hash.indexOf('?') + 1));
        codeId = hp.get('codeId') || '';
      }
      return {
        provider: 'phone580',
        providerLabel: '蜂助手停车 · 微信内打开',
        name: '蜂助手停车',
        address: '',
        meta: { codeId },
        capabilities: { autoQuery: false, authRequired: true }
      };
    }
    if (host === 'yidianting.xin' || host.endsWith('.yidianting.xin')) {
      const operatorMatch = u.pathname.match(/\/op(\d+)/);
      return {
        provider: 'ydt',
        providerLabel: '一点停 · 直达官方页',
        name: '一点停停车场',
        address: '',
        meta: { operatorId: operatorMatch ? operatorMatch[1] : '881' },
        capabilities: { autoQuery: false, authRequired: false }
      };
    }
    return {
      provider: 'generic',
      providerLabel: '通用缴费码 · 一键直达',
      name: '',
      address: '',
      meta: {},
      capabilities: { autoQuery: false, authRequired: false }
    };
  }

  function lotKey(lot) {
    if (!lot) return '';
    return lot.qrContent || lot.fallbackImage || lot._id || '';
  }

  function mergeMissingSeeds(existingLots, seedLots, dismissedSet) {
    const existing = Array.isArray(existingLots) ? existingLots.slice() : [];
    const seeds = Array.isArray(seedLots) ? seedLots : [];
    const dismissed = dismissedSet instanceof Set ? dismissedSet : new Set(Array.isArray(dismissedSet) ? dismissedSet : []);
    const seen = new Set(existing.map((l) => lotKey(l)).filter(Boolean));
    const seenIds = new Set(existing.map((l) => l && l._id).filter(Boolean));
    const now = Date.now();
    let addedCount = 0;

    seeds.forEach((seed, i) => {
      if (!seed || !lotKey(seed)) return;
      const key = lotKey(seed);
      const seedId = seed._id || '';
      // 预置停车场用 _id 识别：用户改过链接后仍视为同一个场站，避免旧码被重新补回
      if ((seedId && (seenIds.has(seedId) || dismissed.has(seedId))) || seen.has(key) || dismissed.has(key)) return;
      const newId = seedId || `seed_${now}_${i}`;
      existing.push(Object.assign({
        _id: newId,
        useCount: 0,
        lastUsedAt: 0,
        createdAt: now,
        updatedAt: now
      }, seed));
      seen.add(key);
      seenIds.add(newId);
      addedCount += 1;
    });

    return { lots: existing, addedCount };
  }

  return {
    PROVINCES,
    NEARBY_THRESHOLD_M,
    SEED_LOTS,
    recordLotUse,
    recordUseArea,
    recommendLot,
    mergeMissingSeeds,
    md5Hex,
    formatYmdUtc8,
    parseDateTimeUtc8,
    formatDuration,
    normalizePlate,
    isValidPlate,
    formatPlate,
    isNevPlate,
    isValidCoord,
    wgsToGcj,
    standardizeLocation,
    parseMapLocation,
    haversineMeters,
    formatDistance,
    sortLots,
    extractWxShortLink,
    extractWxLaunch,
    sanitizePayUrl,
    sanitizeLotTarget,
    lotKey,
    buildPayTargetUrl,
    extractShareToken,
    analyzeShareImport,
    encodeSharePayload,
    decodeSharePayload,
    inferProviderFromUrl
  };
});
