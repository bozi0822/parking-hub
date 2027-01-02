const assert = require('node:assert');
const core = require('../js/core.js');

const kapark = core.SEED_LOTS.find((l) => l.provider === 'kapark');
const phone = core.SEED_LOTS.find((l) => l.provider === 'phone580');
const mini = core.SEED_LOTS.find((l) => l.provider === 'wx_minicode');
const ydt = core.SEED_LOTS.find((l) => l.provider === 'ydt');

assert.strictEqual(core.SEED_LOTS.length, 4);
assert.ok(mini && mini.fallbackImage === 'codes/park3.jpg' && mini.qrContent === '');
assert.strictEqual(
  core.buildPayTargetUrl(kapark, '粤B12345'),
  'https://h5.kapark.cn/parking/tmp?iParkID=-1&AppId=kpwechat01&id=1&plate=%E7%B2%A4B12345'
);
assert.strictEqual(
  core.buildPayTargetUrl(ydt, '粤B12345'),
  'https://wxydt.yidianting.xin/op881#/scanCode/checkFee?carLicenseNumber=%E7%B2%A4B12345'
);
assert.strictEqual(core.buildPayTargetUrl(ydt, ''), 'https://wxydt.yidianting.xin/op881');
assert.strictEqual(
  core.buildPayTargetUrl(phone, '粤B12345'),
  'https://parking.phone580.com/platform-fzs/#/home?codeId=65d5c54ee4b0351587deb610'
);
assert.strictEqual(core.buildPayTargetUrl({ provider: 'generic', qrContent: 'javascript:alert(1)' }, ''), '');
assert.strictEqual(core.inferProviderFromUrl('https://wxydt.yidianting.xin/op881').provider, 'ydt');

const token = core.encodeSharePayload(core.SEED_LOTS);
const decoded = core.decodeSharePayload(token);
assert.strictEqual(decoded.length, 4);
assert.strictEqual(decoded.find((l) => l.provider === 'wx_minicode').fallbackImage, 'codes/park3.jpg');

const fresh = core.mergeMissingSeeds([], core.SEED_LOTS, new Set());
assert.strictEqual(fresh.addedCount, 4);
assert.strictEqual(core.mergeMissingSeeds(fresh.lots, core.SEED_LOTS, new Set()).addedCount, 0);
assert.strictEqual(
  core.mergeMissingSeeds([{ _id: 'x', fallbackImage: 'codes/park3.jpg', qrContent: '' }], core.SEED_LOTS, new Set()).addedCount,
  3
);

// 用户修改预置停车场链接后，不能因为原链接缺失而把旧场站重新补回
const editedSeed = Object.assign({}, phone, {
  name: '公司地库',
  qrContent: 'https://example.com/my-parking',
  updatedAt: 123
});
const afterEdit = core.mergeMissingSeeds([editedSeed], core.SEED_LOTS, new Set());
assert.strictEqual(afterEdit.addedCount, 3);
assert.strictEqual(afterEdit.lots.length, 4);
assert.strictEqual(afterEdit.lots.filter((l) => l._id === phone._id).length, 1);
assert.strictEqual(afterEdit.lots.find((l) => l._id === phone._id).name, '公司地库');

// 用户删除预置停车场后，即使链接被改过，也按 _id 记住删除
const dismissedById = core.mergeMissingSeeds([], core.SEED_LOTS, new Set([phone._id]));
assert.strictEqual(dismissedById.addedCount, 3);
assert.ok(!dismissedById.lots.some((l) => l._id === phone._id));

const withIds = core.SEED_LOTS.map((lot) => Object.assign({ _id: lot._id, fee: { status: 'no_order' } }, lot));
const sorted = core.sortLots(withIds, null, 'seed_minicode_3');
assert.strictEqual(sorted[0].name, '印享星停车');

// 小程序 URL Link / URL Scheme：单击直接唤起
const urlLink = 'https://wxaurl.cn/AbCdEf123';
const urlLinkAlt = 'https://wxmpurl.cn/XyZ789?cq=k%3Dv';
const schemeTicket = 'weixin://dl/business/?t=TICKET123';
const schemePlain = 'weixin://dl/business/?appid=wx123&path=pages/index/index&query=a%3D1&env_version=release';
assert.strictEqual(core.inferProviderFromUrl(urlLink).provider, 'wx_launch');
assert.strictEqual(core.inferProviderFromUrl(urlLinkAlt).provider, 'wx_launch');
assert.strictEqual(core.inferProviderFromUrl(schemeTicket).provider, 'wx_launch');
assert.strictEqual(core.inferProviderFromUrl(schemePlain).provider, 'wx_launch');
assert.strictEqual(core.extractWxLaunch(urlLink).type, 'link');
assert.strictEqual(core.extractWxLaunch(schemeTicket).type, 'scheme');
assert.strictEqual(core.extractWxLaunch('javascript:alert(1)'), null);
assert.strictEqual(core.extractWxLaunch('weixin://'), null);
assert.strictEqual(core.extractWxLaunch('weixin://dl/business/?appid=wx123'), null);
assert.strictEqual(core.extractWxLaunch('weixin://evil/business/?t=1'), null);
assert.strictEqual(core.extractWxLaunch('https://wxaurl.cn/'), null);
assert.strictEqual(core.extractWxLaunch('https://example.com/abc'), null);
assert.strictEqual(core.sanitizeLotTarget(schemeTicket), schemeTicket);
assert.strictEqual(core.sanitizeLotTarget(schemePlain), schemePlain);
assert.strictEqual(core.sanitizeLotTarget('weixin://evil/business/?t=1'), '');
assert.strictEqual(core.buildPayTargetUrl({ provider: 'wx_launch', qrContent: urlLink }, '粤B12345'), urlLink);
assert.strictEqual(core.buildPayTargetUrl({ provider: 'wx_launch', qrContent: schemeTicket }, ''), schemeTicket);
assert.strictEqual(core.buildPayTargetUrl({ provider: 'wx_launch', qrContent: '#小程序://x/y' }, ''), '');

const launchLot = Object.assign({ name: '印享星停车' }, core.inferProviderFromUrl(schemePlain));
const launchRound = core.decodeSharePayload(core.encodeSharePayload([launchLot]));
assert.strictEqual(launchRound.length, 1);
assert.strictEqual(launchRound[0].provider, 'wx_launch');
assert.strictEqual(launchRound[0].qrContent, schemePlain);

// No fee inference; recommendations learn only local use and context.
assert.ok(core.SEED_LOTS.every((lot) => lot.capabilities.autoQuery === false));
assert.strictEqual(core.inferProviderFromUrl(kapark.qrContent).capabilities.autoQuery, false);
const now = new Date(2027, 0, 4, 9, 0).getTime();
const daily = 86400000;
const work = { _id: 'work', useHistory: [now - 7*daily, now - 14*daily, now - 21*daily] };
const late = { _id: 'late', useHistory: [now - 7*daily + 9*3600000, now - 14*daily + 9*3600000, now - 21*daily + 9*3600000] };
assert.strictEqual(core.recommendLot([late, work], null, now).id, 'work');
assert.strictEqual(core.recommendLot([{ _id: 'new' }], null, now), null);
const location = { latitude: 22.54, longitude: 114.05 };
const near = { _id: 'near', location };
const far = { _id: 'far', location: { latitude: 22.58, longitude: 114.06 } };
assert.strictEqual(core.recommendLot([far, near], location, now).id, 'near');
let areas = core.recordUseArea({}, location, now - daily);
areas = core.recordUseArea(areas, location, now);
assert.strictEqual(core.recommendLot([{ _id: 'area', useAreas: areas }], location, now).id, 'area');
assert.deepStrictEqual(core.recordLotUse([now-100*daily, now-1], now), [now-1, now]);
assert.deepStrictEqual(core.sortLots([far, near], location, '').map(x=>x._id), ['near','far']);
assert.ok(!('fee' in core.sortLots([{_id:'a', fee:{status:'unpaid',feeYuan:99}}], null, '')[0]));
assert.strictEqual(core.decodeSharePayload(core.encodeSharePayload([{...kapark,useHistory:[now],useAreas:areas}]))[0].useHistory, undefined);

// Remote parking location: coordinate order, provider detection, exact links and conversion.
const publicPoint = { latitude:39.908, longitude:116.397 };
const gcj = core.wgsToGcj(publicPoint.latitude, publicPoint.longitude);
const inverse = core.standardizeLocation(gcj, 'gcj02');
assert.ok(core.haversineMeters(publicPoint.latitude, publicPoint.longitude, inverse.latitude, inverse.longitude) <= 1);
const amapLink = `https://uri.amap.com/marker?position=${gcj.longitude},${gcj.latitude}`;
const parsedAmap = core.parseMapLocation(amapLink);
assert.ok(parsedAmap.ok); assert.strictEqual(parsedAmap.sourceSystem, 'gcj02');
assert.ok(core.haversineMeters(publicPoint.latitude,publicPoint.longitude,parsedAmap.location.latitude,parsedAmap.location.longitude) <= 1);
assert.deepStrictEqual(core.parseMapLocation('116.397000,39.908000','wgs84').location, publicPoint);
assert.deepStrictEqual(core.parseMapLocation('39.908000，116.397000','wgs84','latlng').location, publicPoint);
assert.deepStrictEqual(core.parseMapLocation('经度：116.397000 纬度：39.908000','wgs84').location, publicPoint);
assert.deepStrictEqual(core.parseMapLocation('https://www.openstreetmap.org/?mlat=39.908&mlon=116.397').location, publicPoint);
assert.ok(core.parseMapLocation('https://apis.map.qq.com/uri/v1/marker?marker=coord%3A39.908%2C116.397%3Btitle%3Apark').ok);
assert.ok(core.parseMapLocation('https://api.map.baidu.com/marker?location=39.908,116.397&coord_type=gcj02').ok);
assert.ok(core.parseMapLocation('https://www.google.com/maps/@39.908,116.397,17z').warning.includes('中心'));
assert.ok(core.parseMapLocation('116.397,39.908','auto').ok === false);
assert.ok(core.parseMapLocation('https://surl.amap.com/abc').ok === false);
assert.ok(core.parseMapLocation('200,99','wgs84').ok === false);
assert.ok(core.parseMapLocation('116.39,39.91','wgs84').warning.includes('精度'));
assert.strictEqual(core.sortLots([{_id:'address',locationLabel:'地址'}],publicPoint,'')[0].distanceMeters,null);

// Share token extraction & import analysis (including encoded/query/update/unchanged)
const sampleToken = core.encodeSharePayload([
  { name: '太古汇地下车库', qrContent: 'https://wxydt.yidianting.xin/taikoo', provider: 'ydt', address: '天河路383号' },
  Object.assign({}, kapark, { name: '互助停车（新名）' })
]);
assert.strictEqual(core.extractShareToken(`#share=${sampleToken}`, ''), sampleToken);
assert.strictEqual(core.extractShareToken(`#foo=1&share=${sampleToken}`, ''), sampleToken);
assert.strictEqual(core.extractShareToken('', `?share=${encodeURIComponent(sampleToken)}`), sampleToken);
assert.strictEqual(core.extractShareToken(`#share%3D${encodeURIComponent(sampleToken)}`, ''), sampleToken);
assert.strictEqual(core.extractShareToken('', ''), '');
const shareAnalysis = core.analyzeShareImport(core.SEED_LOTS, core.decodeSharePayload(sampleToken));
assert.strictEqual(shareAnalysis.total, 2);
assert.strictEqual(shareAnalysis.freshCount, 1);
assert.strictEqual(shareAnalysis.updatableCount, 1);
assert.strictEqual(shareAnalysis.unchangedCount, 0);
const sameAnalysis = core.analyzeShareImport(core.SEED_LOTS, core.decodeSharePayload(core.encodeSharePayload(core.SEED_LOTS)));
assert.strictEqual(sameAnalysis.freshCount, 0);
assert.strictEqual(sameAnalysis.updatableCount, 0);
assert.strictEqual(sameAnalysis.unchangedCount, 4);

console.log('core tests passed');
