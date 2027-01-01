const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

// Deterministic browser test of the app's integration, independent of tile/CDN availability.
const fakeMap = `export class Map {
 constructor(options) { this.options=options; this.center={lng:options.center[0],lat:options.center[1]}; this.zoom=options.zoom; this.handlers={}; window.__map=this; window.__mapOptions=options; this.touchZoomRotate={disableRotation(){}}; setTimeout(()=>this.emit('load'),20); }
 on(event,cb){(this.handlers[event] ||= []).push(cb)} emit(event,args){for(const cb of this.handlers[event]||[])cb(args)}
 getCenter(){return this.center} getZoom(){return this.zoom} resize(){} remove(){this.removed=true}
 jumpTo(o){this.emit('movestart'); if(o.center)this.center={lng:o.center[0],lat:o.center[1]}; if(o.zoom!==undefined)this.zoom=o.zoom; this.emit('moveend');}
 queryRenderedFeatures(){return [{geometry:{type:'Point',coordinates:[113.4001,23.1001]},properties:{name:'Test Parking'}}]}
}`;

(async () => {
 const b=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 try {
  for(const [width,height,theme] of [[320,568,'dark'],[390,844,'light'],[844,390,'dark']]) {
   const p=await b.newPage({viewport:{width,height},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
   let requests=0,fail=false; const errors=[]; p.on('pageerror',e=>errors.push(e.message));
   await p.route('https://unpkg.com/maplibre-gl@*/dist/*',async route=>{if(new URL(route.request().url()).pathname.endsWith('.mjs')){requests++; if(fail)return route.abort(); return route.fulfill({contentType:'application/javascript',headers:{'access-control-allow-origin':'*'},body:fakeMap});}return route.fulfill({contentType:'text/css',headers:{'access-control-allow-origin':'*'},body:''});});
   await p.addInitScript(theme=>{localStorage.setItem('park_h5_theme_v1',theme);navigator.geolocation.getCurrentPosition=(ok,fail)=>{window.__gpsSuccess=()=>ok({coords:{latitude:22.5,longitude:114,accuracy:10}});window.__gpsFail=()=>fail({code:1});};},theme);
   await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
   await p.click('#addBtn'); await p.fill('#inputName','Test Parking'); await p.fill('#inputUrl','https://example.com/parking-map');
   assert.equal(requests,0,'map library must be lazy');
   const btns=await p.locator('#recordLocBtn,#mapLocBtn').evaluateAll(els=>els.map(e=>({w:e.offsetWidth,h:e.offsetHeight,top:e.offsetTop})));
   assert.ok(Math.abs(btns[0].w-btns[1].w)<=1 && btns.every(x=>x.h>=44) && btns[0].top===btns[1].top);
   await p.click('#mapLocBtn'); await p.waitForFunction(()=>document.querySelector('#mapLoadStatus').classList.contains('hidden'));
   assert.equal(requests,1); assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false);
   assert.equal(await p.locator('#addSheetMask').evaluate(el=>el.inert),true);
   assert.match(await p.evaluate(()=>window.__mapOptions.style),theme==='dark'?/\/dark$/:/\/liberty$/);
   const layout=await p.evaluate(()=>({vw:innerWidth,vh:innerHeight,scroll:document.documentElement.scrollHeight,parts:['.map-panel','.map-stage','#mapConfirmBtn'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height};})}));
   assert.ok(layout.parts.every(r=>r.left>=0&&r.top>=0&&r.right<=layout.vw+1&&r.bottom<=layout.vh+1)); assert.equal(layout.scroll,height); assert.ok(layout.parts[1].height>=80);
   await p.fill('#mapSearchInput','深圳市'); await p.click('#mapSearchBtn'); assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false);
   await p.fill('#mapSearchInput','Test Parking'); await p.click('#mapSearchBtn'); await p.locator('#mapSearchResults button').click(); assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),true);
   await p.click('#mapZoomOut'); await p.click('#mapZoomOut'); assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false);
   await p.evaluate(()=>window.__map.emit('click',{lngLat:{lng:114.1234567,lat:22.1234567}})); assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),true);
   await p.click('#mapConfirmBtn'); assert.equal(await p.locator('#mapMask').isVisible(),false); assert.equal(await p.locator('#addSheetMask').evaluate(el=>el.inert),false);
   assert.equal(await p.inputValue('#locCoord'),'114.1234567,22.1234567'); assert.equal(await p.inputValue('#locSystem'),'wgs84');
   await p.click('#mapLocBtn'); await p.waitForFunction(()=>!document.querySelector('#mapConfirmBtn').disabled);
   await p.evaluate(()=>window.__map.emit('click',{lngLat:{lng:115,lat:23}})); await p.keyboard.press('Escape'); assert.equal(await p.inputValue('#locCoord'),'114.1234567,22.1234567');
   await p.click('#mapLocBtn'); await p.waitForFunction(()=>!document.querySelector('#mapConfirmBtn').disabled);
   await p.click('#mapHereBtn'); await p.evaluate(()=>window.__gpsFail()); assert.equal(await p.locator('#mapHereBtn').isEnabled(),true);
   await p.click('#mapCancelBtn'); await p.click('#saveSingleBtn'); await p.locator('#addSheetMask').waitFor({state:'hidden'});
   const lot=await p.evaluate(()=>JSON.parse(localStorage.getItem('park_h5_lots_v1')).find(x=>x.name==='Test Parking'));
   assert.deepEqual(lot.location,{latitude:22.1234567,longitude:114.1234567}); assert.equal(lot.locationSource,'map');
   assert.deepEqual(errors,[]); console.log(`Map selection, cancellation, search, GPS denial and viewport passed: ${width}x${height} ${theme}`);
   await p.close();
  }
  const p=await b.newPage({viewport:{width:320,height:568},isMobile:true,hasTouch:true});
  let networkDown=true;
  await p.route('https://unpkg.com/maplibre-gl@*/dist/*',r=>networkDown?r.abort():r.fulfill({contentType:new URL(r.request().url()).pathname.endsWith('.mjs')?'application/javascript':'text/css',headers:{'access-control-allow-origin':'*'},body:new URL(r.request().url()).pathname.endsWith('.mjs')?fakeMap:''}));
  await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href); await p.click('#addBtn'); await p.click('#mapLocBtn'); await p.locator('#mapFallbackBtn').waitFor({state:'visible',timeout:18000});
  assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false); await p.click('#mapFallbackBtn'); assert.equal(await p.locator('#manualLocPanel').isVisible(),true);
  await p.click('#mapLocBtn'); await p.locator('#mapRetryBtn').waitFor({state:'visible',timeout:18000}); networkDown=false; await p.click('#mapRetryBtn'); await p.locator('#mapLoadStatus').waitFor({state:'hidden',timeout:18000}); assert.equal(await p.locator('#mapConfirmBtn').isEnabled(),false); await p.close(); console.log('CDN failure fallback and successful retry passed');
 } finally { await b.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
