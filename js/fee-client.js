(function (root) {
  const core = root.ParkCore;
  const KAPARK_API_BASE = 'https://api-cloud.kapark.cn';
  const KAPARK_OPEN_ID = 'undefined';

  let tokenCache = { token: '', ymd: '', expiresAt: 0 };
  let backendAvailable = null; // null = unknown, true/false = probed
  const isStaticHost = /\.github\.io$/i.test((root.location && root.location.hostname) || '');

  function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    const opts = Object.assign({}, options, ctrl ? { signal: ctrl.signal } : {});
    return fetch(url, opts).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  async function getKaparkToken(timeoutMs = 4500) {
    const now = Date.now();
    const ymd = core.formatYmdUtc8(new Date(now));
    if (tokenCache.token && tokenCache.ymd === ymd && tokenCache.expiresAt > now + 5 * 60 * 1000) {
      return tokenCache.token;
    }
    const params = new URLSearchParams({
      username: `${KAPARK_OPEN_ID}UdPnw`,
      password: core.md5Hex(`${KAPARK_OPEN_ID}${ymd}`),
      grant_type: 'password',
      scope: 'app',
      client_id: 'kp',
      client_secret: 'Parking2018'
    });
    const res = await fetchWithTimeout(`${KAPARK_API_BASE}/auth/oauth/token?${params.toString()}`, { method: 'GET' }, timeoutMs);
    if (!res.ok) throw new Error(`互助停车令牌失败 (HTTP ${res.status})`);
    const data = await res.json();
    if (!data || !data.access_token) throw new Error('互助停车未返回令牌');
    const expiresInSec = Number(data.expires_in) || 7200;
    tokenCache = { token: data.access_token, ymd, expiresAt: now + expiresInSec * 1000 };
    return tokenCache.token;
  }

  async function queryKaparkDirect(lot, plate, timeoutMs = 4500) {
    const parkId = lot && lot.meta && lot.meta.parkId !== undefined ? lot.meta.parkId : -1;
    try {
      let token = await getKaparkToken(timeoutMs);
      let qs = new URLSearchParams({ parkId: String(parkId), plate: String(plate), access_token: token });
      let res = await fetchWithTimeout(`${KAPARK_API_BASE}/api/parking/getParkingFee?${qs.toString()}`, { method: 'GET' }, timeoutMs);

      if (res.status === 401) {
        tokenCache = { token: '', ymd: '', expiresAt: 0 };
        token = await getKaparkToken(timeoutMs);
        qs = new URLSearchParams({ parkId: String(parkId), plate: String(plate), access_token: token });
        res = await fetchWithTimeout(`${KAPARK_API_BASE}/api/parking/getParkingFee?${qs.toString()}`, { method: 'GET' }, timeoutMs);
      }

      if (!res.ok) {
        return {
          status: 'error', supported: true, feeYuan: 0, totalFeeYuan: 0,
          enterTime: '', durationText: '', parkName: '', couponHint: '',
          message: `查费响应异常 (HTTP ${res.status})`
        };
      }

      const payload = await res.json();
      if (!payload || payload.err_message || !payload.data) {
        return {
          status: 'no_order', supported: true, feeYuan: 0, totalFeeYuan: 0,
          enterTime: '', durationText: '', parkName: '', couponHint: '',
          message: String((payload && payload.err_message) || '暂无需缴费')
        };
      }

      const order = payload.data;
      const feeYuan = Number(((Number(order.shouldPayFee || 0)) / 100).toFixed(2));
      const totalFeeYuan = Number(((Number(order.parkingFee || order.shouldPayFee || 0)) / 100).toFixed(2));
      const enterTime = order.enterDateTime ? String(order.enterDateTime) : '';
      const couponHint =
        Array.isArray(order.couponList) && order.couponList[0] && order.couponList[0].fRemark
          ? String(order.couponList[0].fRemark).trim()
          : '';

      return {
        status: feeYuan > 0 ? 'unpaid' : 'free_in_park',
        supported: true,
        feeYuan,
        totalFeeYuan,
        enterTime,
        durationText: core.formatDuration(core.parseDateTimeUtc8(enterTime)),
        parkName: order.parkName ? String(order.parkName) : '',
        couponHint,
        message: feeYuan > 0 ? '待缴费' : '在场免费期内'
      };
    } catch (err) {
      return {
        status: 'error', supported: true, feeYuan: 0, totalFeeYuan: 0,
        enterTime: '', durationText: '', parkName: '', couponHint: '',
        message: err && err.name === 'AbortError' ? '查费超时' : '查费失败，可直接跳转'
      };
    }
  }

  async function queryFeesDirect(lots, plate, userLocation, pinnedId) {
    const withFees = await Promise.all(
      lots.map(async (lot) => {
        if (!plate) {
          return Object.assign({}, lot, {
            fee: {
              status: 'no_plate',
              supported: lot.provider === 'kapark',
              feeYuan: 0, totalFeeYuan: 0, enterTime: '', durationText: '', parkName: '', couponHint: '',
              message: '请先设置车牌'
            }
          });
        }
        if (lot.provider === 'kapark') {
          const fee = await queryKaparkDirect(lot, plate);
          return Object.assign({}, lot, { fee });
        }
        if (lot.provider === 'wx_shortlink') {
          return Object.assign({}, lot, {
            fee: {
              status: 'shortlink',
              supported: false,
              feeYuan: 0, totalFeeYuan: 0, enterTime: '', durationText: '', parkName: '', couponHint: '',
              message: '小程序短链 · 点击复制去微信打开'
            }
          });
        }
        if (lot.provider === 'phone580') {
          return Object.assign({}, lot, {
            fee: {
              status: 'auth_required',
              supported: false,
              feeYuan: 0, totalFeeYuan: 0, enterTime: '', durationText: '', parkName: '', couponHint: '',
              message: '微信内打开可直达缴费'
            }
          });
        }
        if (lot.provider === 'wx_minicode') {
          return Object.assign({}, lot, {
            fee: {
              status: 'minicode',
              supported: false,
              feeYuan: 0, totalFeeYuan: 0, enterTime: '', durationText: '', parkName: '', couponHint: '',
              message: '微信小程序 · 扫码或复制名称'
            }
          });
        }
        if (lot.provider === 'ydt') {
          return Object.assign({}, lot, {
            fee: {
              status: 'direct',
              supported: false,
              feeYuan: 0, totalFeeYuan: 0, enterTime: '', durationText: '', parkName: '', couponHint: '',
              message: '点击直达官方查费页'
            }
          });
        }
        return Object.assign({}, lot, {
          fee: {
            status: 'unsupported',
            supported: false,
            feeYuan: 0, totalFeeYuan: 0, enterTime: '', durationText: '', parkName: '', couponHint: '',
            message: '点击一键直达缴费'
          }
        });
      })
    );

    const items = core.sortLots(withFees, userLocation, pinnedId);
    return {
      ok: true,
      mode: 'direct',
      items,
      summary: {
        total: items.length,
        unpaidCount: items.filter((i) => i.fee && i.fee.feeYuan > 0).length,
        queriedAt: Date.now()
      }
    };
  }

  async function queryFees(lots, plate, userLocation, pinnedId) {
    if (!Array.isArray(lots) || lots.length === 0) {
      return { ok: true, mode: backendAvailable ? 'server' : 'direct', items: [], summary: { total: 0, unpaidCount: 0, queriedAt: Date.now() } };
    }

    // Try lightweight Node backend proxy if running on http(s) and not already proven absent
    if (!isStaticHost && backendAvailable !== false && /^https?:/i.test(root.location.protocol)) {
      try {
        const res = await fetchWithTimeout(
          './api/query-fees',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lots, plate, userLocation })
          },
          5500
        );
        if (res.ok) {
          const data = await res.json();
            if (data && data.ok && Array.isArray(data.items)) {
              backendAvailable = true;
              return Object.assign({ mode: 'server' }, data, {
                items: core.sortLots(data.items, userLocation, pinnedId)
              });
            }
        }
        backendAvailable = false;
      } catch (err) {
        backendAvailable = false;
      }
    }

    return queryFeesDirect(lots, plate, userLocation, pinnedId);
  }

  async function parseQrSmart(qrContent) {
    if (core.extractWxShortLink(qrContent)) {
      return core.inferProviderFromUrl(qrContent);
    }
    const clean = core.sanitizePayUrl(qrContent);
    if (!clean) {
      return core.inferProviderFromUrl(qrContent);
    }

    if (!isStaticHost && backendAvailable !== false && /^https?:/i.test(root.location.protocol)) {
      try {
        const res = await fetchWithTimeout(
          './api/parse-qr',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ qrContent: clean })
          },
          5000
        );
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok && data.parsed) {
            backendAvailable = true;
            return data.parsed;
          }
        }
        backendAvailable = false;
      } catch (err) {
        backendAvailable = false;
      }
    }

    return core.inferProviderFromUrl(clean);
  }

  root.ParkFeeClient = {
    queryFees,
    parseQrSmart
  };
})(typeof window !== 'undefined' ? window : globalThis);
