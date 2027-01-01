const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path'), fs = require('node:fs');
const fixture = fs.readFileSync(path.resolve(__dirname,'../icons/icon-192.png'));
const pageURL = pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const tiles = /^https:\/\/(?:tile\.openstreetmap\.org|a\.tile\.openstreetmap\.fr)\//;

async function openForm(p, name='Test Parking') {
  await p.goto(pageURL);
  await p.click('#addBtn');await p.fill('#inputName',name);await p.fill('#inputUrl','https://example.com/parking-map');
}
async function openMap(p) { await p.click('#mapLocBtn'); }
async function ready(p) { await p.locator('#mapLoadStatus').waitFor({state:'hidden',timeout:20000}); }
async function confirmable(p) { await p.waitForFunction(()=>!document.querySelector('#mapConfirmBtn').disabled,{},{timeout:12000}); }
async function clickMap(p,dx=22,dy=10) {
 const r=await p.locator('#mapSurface').boundingBox();
 await p.mouse.click(r.x+r.width/2+dx,r.y+r.height/2+dy);
}
async function tile(p,handler) {
 const requests=[];
 await p.route(tiles,async r=>{
  const url=r.request().url(); requests.push(url);
  if(handler?.(url)==='fail')return r.abort();
  return r.fulfill({status:200,contentType:'image/png',body:fixture});
 });
 return requests;
}
(async()=>{
 const b=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 try {
  for(const [width,height,theme] of [[320,568,'dark'],[390,844,'light'],[844,390,'dark']]){
   const p=await b.newPage({viewport:{width,height},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
   const requests=await tile(p), errors=[], externalScripts=[];p.on('pageerror',e=>errors.push(e.message));
   p.on('request',r=>{if(r.resourceType()==='script'&&/^https?:/.test(r.url()))externalScripts.push(r.url());});
   await p.addInitScript(theme=>{localStorage.setItem('park_h5_theme_v1',theme);navigator.geolocation.getCurrentPosition=(ok,fail)=>{window.__gpsSuccess=()=>ok({coords:{latitude:22.5,longitude:114,accuracy:10}});window.__gpsFail=()=>fail({code:1});};},theme);
   await openForm(p);
   assert.equal(requests.length,0);assert.equal(await p.evaluate(()=>window.L.version),'1.9.4');
   const btns=await p.locator('#recordLocBtn,#mapLocBtn').evaluateAll(els=>els.map(e=>({w:e.offsetWidth,h:e.offsetHeight,top:e.offsetTop})));
   assert.ok(Math.abs(btns[0].w-btns[1].w)<=1&&btns.every(x=>x.h>=44)&&btns[0].top===btns[1].top);
   await openMap(p);await ready(p);
   assert.equal(await p.locator('#addSheetMask').evaluate(e=>e.inert),true);
   assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false);
   assert.ok(await p.locator('.leaflet-tile-loaded').count()>0);assert.ok(requests.every(u=>u.startsWith('https://tile.openstreetmap.org/')));
   const layout=await p.evaluate(()=>({vw:innerWidth,vh:innerHeight,scroll:document.documentElement.scrollHeight,parts:['.map-panel','.map-stage','#mapConfirmBtn'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height};})}));
   assert.ok(layout.parts.every(r=>r.left>=0&&r.top>=0&&r.right<=layout.vw+1&&r.bottom<=layout.vh+1));assert.equal(layout.scroll,height);assert.ok(layout.parts[1].height>=80);
   await p.fill('#mapSearchInput','深圳市');await p.click('#mapSearchBtn');assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false);
   await clickMap(p);await confirmable(p);
   await p.click('#mapZoomOut');await p.click('#mapZoomOut');assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false);
   await clickMap(p);await confirmable(p);
   await p.click('#mapConfirmBtn');await p.locator('#mapMask').waitFor({state:'hidden'});
   const [longitude,latitude]=(await p.inputValue('#locCoord')).split(',').map(Number);
   assert.ok(Math.abs(longitude-114.0579)<1&&Math.abs(latitude-22.5431)<1);
   assert.equal(await p.inputValue('#locSystem'),'wgs84');
   await openMap(p);await ready(p);await confirmable(p);
   await clickMap(p,50,49);await p.keyboard.press('Escape');await p.locator('#mapMask').waitFor({state:'hidden'});
   assert.equal(Number((await p.inputValue('#locCoord')).split(',')[0]),longitude);
   await openMap(p);await ready(p);
   await p.click('#mapHereBtn');await p.evaluate(()=>window.__gpsFail());assert.equal(await p.locator('#mapHereBtn').isEnabled(),true);
   await p.click('#mapCancelBtn');await p.click('#saveSingleBtn');await p.locator('#addSheetMask').waitFor({state:'hidden'});
   const lot=await p.evaluate(()=>JSON.parse(localStorage.getItem('park_h5_lots_v1')).find(x=>x.name==='Test Parking'));
   assert.deepEqual(lot.location,{latitude,longitude});assert.equal(lot.locationSource,'map');
   await p.click('#addBtn');await openMap(p);await ready(p);await p.fill('#mapSearchInput','Test Parking');await p.click('#mapSearchBtn');
   await p.locator('#mapSearchResults button').click();await confirmable(p);await p.click('#mapCancelBtn');
   assert.deepEqual(errors,[]);assert.deepEqual(externalScripts,[]);
   console.log('Real Leaflet tile rendering, location search, selection, cancellation, GPS denial and viewport passed:',width,height,theme);
   await p.close();
  }
  {
   const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
   let primaryDown=true;
   const requests=await tile(p,u=>primaryDown&&u.includes('tile.openstreetmap.org')?'fail':'ok');
   await openForm(p);await openMap(p);await ready(p);
   assert.ok(requests.some(u=>u.includes('tile.openstreetmap.org'))&&requests.some(u=>u.includes('tile.openstreetmap.fr')));
   assert.match(await p.locator('#mapLayerBtn').textContent(),/备用/);
   await clickMap(p);await confirmable(p);
   primaryDown=false;await p.click('#mapLayerBtn');await ready(p);await confirmable(p);
   assert.match(await p.locator('#mapLayerBtn').textContent(),/标准/);
   console.log('Only actual loaded center tile enables confirmation; automatic alternate source and manual source switch passed');
   await p.close();
  }
  {
   const p=await b.newPage({viewport:{width:320,height:568},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
   let down=true; await tile(p,()=>down?'fail':'ok');
   await openForm(p);await openMap(p);await p.locator('#mapRetryBtn').waitFor({state:'visible',timeout:20000});
   assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false);
   down=false;await p.click('#mapRetryBtn');await ready(p);
   assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false);
   await p.close();
   // A fresh browser context prevents previously downloaded tiles being reused.
   const q=await b.newPage({viewport:{width:320,height:568},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
   await tile(q,()=> 'fail');await openForm(q);await openMap(q);await q.locator('#mapRetryBtn').waitFor({state:'visible',timeout:20000});
   await q.click('#mapFallbackBtn');assert.equal(await q.locator('#manualLocPanel').isVisible(),true);
   console.log('Both sources unavailable: no false coordinate confirmation, retry and manual fallback passed');
   await q.close();
  }
 }finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
