const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const core = require('../js/core.js');

const baseUrl = pathToFileURL(path.resolve(__dirname, '../index.html')).href;

(async () => {
  const b = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ['--no-sandbox']
  });
  try {
    // Scenario A: Fresh user starts empty, opens share link with a brand-new lot -> clicks 立即导入 -> ONLY that 1 lot exists, even after reload
    {
      const p = await b.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      const newLot = { name: '太古汇地下停车场', qrContent: 'https://wxydt.yidianting.xin/taikoo', provider: 'ydt', address: '天河路383号' };
      const token = core.encodeSharePayload([newLot]);
      await p.goto(`${baseUrl}#share=${token}`);
      assert.equal(await p.locator('#emptyState').isVisible(), true);
      assert.equal(await p.locator('#statusLeft').textContent(), '0 个停车场');
      await p.locator('#shareBanner').waitFor({ state: 'visible' });
      assert.equal(await p.locator('#shareImportBtn').isEnabled(), true);
      assert.equal(await p.locator('#shareImportBtn').textContent(), '立即导入');
      await p.click('#shareImportBtn');
      await p.locator('#shareBanner').waitFor({ state: 'hidden' });
      assert.equal(await p.locator('#emptyState').isVisible(), false);
      const lots = await p.evaluate(() => JSON.parse(localStorage.getItem('park_h5_lots_v1')));
      assert.equal(lots.length, 1);
      assert.equal(lots[0].name, '太古汇地下停车场');
      assert.equal(await p.locator('.cover-card.is-active .cover-name').textContent(), '太古汇地下停车场');
      assert.equal(await p.evaluate(() => location.hash), '');
      await p.reload();
      const lotsAfterReload = await p.evaluate(() => JSON.parse(localStorage.getItem('park_h5_lots_v1')));
      assert.equal(lotsAfterReload.length, 1, 'reload must not auto-inject 4 sample lots');
      assert.deepEqual(errors, []);
      console.log('Scenario A PASS: new user starts empty, imports 1 lot, reload keeps exactly 1 lot');
      await p.close();
    }

    // Scenario B: Receiver already has default 4 seeds + local GPS location; sender renamed seed_kapark_1 -> 立即更新 preserves local location
    {
      const p = await b.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      const updatedSeed = Object.assign({}, core.SEED_LOTS[0], { name: '公司旁边互助停车', address: '北门B2入口' });
      const token = core.encodeSharePayload([updatedSeed]);
      await p.goto(baseUrl);
      await p.click('#seedBtn');
      await p.evaluate(() => {
        const key = 'park_h5_lots_v1';
        const lots = JSON.parse(localStorage.getItem(key));
        lots[0].location = { latitude: 23.1234, longitude: 113.5678 };
        localStorage.setItem(key, JSON.stringify(lots));
      });
      await p.reload();
      // Scenario D also tested right here: changing hash WITHOUT reloading triggers banner!
      await p.evaluate((t) => { location.hash = `#share=${t}`; }, token);
      await p.locator('#shareBanner').waitFor({ state: 'visible' });
      assert.equal(await p.locator('#shareImportBtn').isEnabled(), true);
      assert.equal(await p.locator('#shareImportBtn').textContent(), '立即更新');
      await p.click('#shareImportBtn');
      await p.locator('#shareBanner').waitFor({ state: 'hidden' });
      const lots = await p.evaluate(() => JSON.parse(localStorage.getItem('park_h5_lots_v1')));
      const target = lots.find((l) => l._id === 'seed_kapark_1');
      assert.equal(target.name, '公司旁边互助停车');
      assert.equal(target.address, '北门B2入口');
      assert.deepEqual(target.location, { latitude: 23.1234, longitude: 113.5678 });
      console.log('Scenario B & D PASS: hashchange opens banner, 立即更新 updates name/addr and preserves local location');
      await p.close();
    }

    // Scenario C: Identical share list -> button NOT disabled ("知道了"), clicking dismisses cleanly with toast feedback
    {
      const p = await b.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      const token = core.encodeSharePayload(core.SEED_LOTS);
      await p.goto(baseUrl);
      await p.click('#seedBtn');
      await p.evaluate((t) => { location.hash = `#share=${t}`; }, token);
      await p.locator('#shareBanner').waitFor({ state: 'visible' });
      assert.equal(await p.locator('#shareImportBtn').isEnabled(), true);
      assert.equal(await p.locator('#shareImportBtn').textContent(), '知道了');
      await p.click('#shareImportBtn');
      await p.locator('#shareBanner').waitFor({ state: 'hidden' });
      assert.match(await p.locator('#toast').textContent(), /已在你的列表中/);
      assert.equal(await p.evaluate(() => location.hash), '');
      console.log('Scenario C PASS: duplicate share list button enabled ("知道了"), dismisses cleanly with toast');
      await p.close();
    }

    // Scenario E: Query param ?share= (encoded) + deleted seed re-import clears dismissedSeeds
    {
      const p = await b.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      await p.goto(baseUrl);
      await p.click('#seedBtn');
      await p.evaluate(() => {
        const lots = JSON.parse(localStorage.getItem('park_h5_lots_v1')).filter((l) => l._id !== 'seed_ydt_4');
        localStorage.setItem('park_h5_lots_v1', JSON.stringify(lots));
        localStorage.setItem('park_h5_dismissed_seeds_v1', JSON.stringify(['seed_ydt_4', 'https://wxydt.yidianting.xin/op881']));
      });
      const token = core.encodeSharePayload([core.SEED_LOTS[3]]);
      await p.goto(`${baseUrl}?share=${encodeURIComponent(token)}`);
      await p.locator('#shareBanner').waitFor({ state: 'visible' });
      assert.equal(await p.locator('#shareImportBtn').textContent(), '立即导入');
      await p.click('#shareImportBtn');
      await p.locator('#shareBanner').waitFor({ state: 'hidden' });
      const lots = await p.evaluate(() => JSON.parse(localStorage.getItem('park_h5_lots_v1')));
      assert.ok(lots.some((l) => l.qrContent === 'https://wxydt.yidianting.xin/op881'));
      const dismissed = await p.evaluate(() => JSON.parse(localStorage.getItem('park_h5_dismissed_seeds_v1')));
      assert.ok(!dismissed.includes('seed_ydt_4'));
      console.log('Scenario E PASS: query param ?share= and previously deleted seed re-import works');
      await p.close();
    }

    // Scenario F: Rich dropdown details opens cleanly & detail sheet opens; 查看码 / 编辑 remain independent
    {
      const p = await b.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      await p.goto(baseUrl);
      await p.click('#seedBtn');
      await p.click('#lotPickerBtn');
      await p.locator('#lotMenu').waitFor({ state: 'visible' });
      assert.equal(await p.locator('#lotMenu .lot-option').count(), 4);
      assert.equal(await p.locator('#lotMenuBackdrop').isVisible(), true);
      await p.locator('#lotMenu .lot-option .menu-detail-btn').first().click();
      await p.locator('#lotDetailMask').waitFor({ state: 'visible' });
      await p.click('#closeDetailSheetBtn');
      await p.locator('#lotDetailMask').waitFor({ state: 'hidden' });
      await p.click('.cover-card.is-active .cover-tool:first-child');
      await p.locator('#fallbackModalMask').waitFor({ state: 'visible' });
      await p.click('#closeFallbackBtn');
      await p.click('.cover-card.is-active .cover-tool:last-child');
      await p.locator('#addSheetMask').waitFor({ state: 'visible' });
      await p.click('#closeAddSheetBtn');
      console.log('Scenario F PASS: rich dropdown details, detail sheet, 查看码 & 编辑 all work cleanly');
      await p.close();
    }

    console.log('ALL SHARE & INTERACTION E2E TESTS PASSED');
  } finally {
    await b.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
