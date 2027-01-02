const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const url = pathToFileURL(path.join(__dirname, '../index.html')).href;

const inside = (r, o) => r.x >= o.x-1 && r.y >= o.y-1 && r.r <= o.r+1 && r.b <= o.b+1;
const separate = (a,b) => a.r <= b.x+1 || b.r <= a.x+1 || a.b <= b.y+1 || b.b <= a.y+1;
async function measure(p) {
  return p.evaluate(() => {
    const rect = s => {
      const e = document.querySelector(s); const r=e.getBoundingClientRect();
      return {x:r.x,y:r.y,r:r.right,b:r.bottom,w:r.width,h:r.height};
    };
    const a = '.cover-card.is-active ';
    const get=s=>rect(a+s);
    return {view:{x:0,y:0,r:innerWidth,b:innerHeight},scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],
      page:rect('.page'),head:rect('.top-bar'),brand:rect('.brand-lockup'),topActions:rect('.top-actions'),
      buttons:['#themeBtn','#smartBtn','#shareBtn','#addBtn'].map(rect),
      controls:rect('.control-strip'),plate:rect('#plateBtn'),total:rect('#statusLeft'),
      picker:rect('#lotPicker'),select:rect('#lotPickerBtn'),sort:rect('#nearbyBtn'),stage:rect('#coverStage'),card:rect('.cover-card.is-active'),
      otherCards:Array.from(document.querySelectorAll('.cover-card:not(.is-active)')).map(el=>({opacity:Number(getComputedStyle(el).opacity),hidden:el.getAttribute('aria-hidden'),tab:el.tabIndex})),
      innerFrame:getComputedStyle(document.querySelector(a+'.cover-sleeve'),'::after').content,
      body:get('.cover-body'),info:get('.cover-info'),qr:get('.cover-thumb'),name:get('.cover-name'),tag:get('.cover-pin-tag'),sub:get('.cover-sub'),
      mode:get('.cover-status-value'),actions:get('.cover-actions'),pay:get('.cover-pay'),tool1:get('.cover-tool:first-child'),tool2:get('.cover-tool:last-child'),
      prev:rect('#coverPrev'),next:rect('#coverNext'),foot:rect('#footHint')};
  });
}
function validate(m, context) {
  assert.deepEqual(m.scroll,[m.view.r,m.view.b],context+' page must not scroll');
  for(const k of ['head','picker','stage','card','prev','next','foot']) assert.ok(inside(m[k],m.view),context+' '+k+' outside viewport');
  assert.ok(m.card.w>=m.stage.w-13&&m.card.h>=m.stage.h-9,context+' card must fill stage');
  for(const k of ['body','info','qr','actions','pay','tool1','tool2']) assert.ok(inside(m[k],m.card),context+' '+k+' outside card');
  for(const k of ['qr','info']) assert.ok(inside(m[k],m.body),context+' '+k+' outside allocated body');
  for(const k of ['name','tag','sub','mode']) assert.ok(inside(m[k],m.info),context+' '+k+' clipped');
  assert.ok(separate(m.info,m.qr),context+' text collides with code');
  assert.ok(separate(m.body,m.actions),context+' actions overlap main content');
  assert.ok(separate(m.pay,m.tool1)&&separate(m.pay,m.tool2)&&separate(m.tool1,m.tool2),context+' action collision');
  assert.ok(separate(m.card,m.prev)&&separate(m.card,m.next),context+' pager overlaps card');
  for(const k of ['pay','tool1','tool2','prev','next']) assert.ok(m[k].h>=43.5&&m[k].w>=43.5,context+' small hit area '+k);
  assert.ok(Math.abs(m.qr.w-m.qr.h)<1.1,context+' QR must remain square');
  for(const r of [m.brand,m.topActions,...m.buttons]) assert.ok(inside(r,m.head),context+' header item clipped');
  assert.ok(separate(m.brand,m.topActions),context+' brand and buttons overlap');
  m.buttons.slice(1).forEach((r,i)=>assert.ok(r.x-m.buttons[i].r>=3,context+' header buttons too close'));
  for(const k of ['plate','total']) assert.ok(inside(m[k],m.controls),context+' '+k+' clipped');
  assert.ok(separate(m.plate,m.total),context+' plate and count overlap');
  assert.ok(inside(m.select,m.picker)&&inside(m.sort,m.picker)&&separate(m.select,m.sort),context+' picker controls overlap');
  if(m.view.b>=m.view.r) {
    for(const r of [...m.buttons,m.plate,m.select,m.sort]) assert.ok(r.h>=43.5&&r.w>=43.5,context+' compact touch target');
    assert.ok(m.controls.y-m.head.b>=7&&m.picker.y-m.controls.b>=7,context+' not enough breathing room');
  }
  assert.ok(m.otherCards.every(card=>card.opacity===0&&card.hidden==='true'&&card.tab===-1),context+' stray neighbour cards');
  assert.equal(m.innerFrame,'none',context+' doubled card border');
}

(async()=>{
  const b=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
  try {
    {
      const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
      await p.goto(url);
      assert.equal(await p.locator('#emptyState').isVisible(),true,'new user must start empty');
      assert.equal(await p.locator('#statusLeft').textContent(),'0 个停车场');
      assert.deepEqual(await p.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight]),[390,844],'empty state must not scroll');
      await p.close();
    }
    for(const [w,h,minQR] of [[320,568,145],[360,640,190],[375,667,205],[390,844,290],[430,932,300],[640,360,105],[844,390,185],[1024,768,230]]) {
      for(const theme of ['light','dark']) {
        const p=await b.newPage({viewport:{width:w,height:h},isMobile:w<1000,hasTouch:true,reducedMotion:'reduce'});
        const errors=[];p.on('pageerror',e=>errors.push(e.message));
        await p.addInitScript(t=>localStorage.setItem('park_h5_theme_v1',t),theme);
        await p.goto(url);await p.click('#seedBtn');await p.locator('.cover-card.is-active').waitFor();
        const m=await measure(p),context=w+'x'+h+' '+theme;
        validate(m,context);assert.ok(m.qr.w>=minQR,context+' QR is smaller than expected '+m.qr.w);
        await p.click('#coverNext');assert.equal(await p.locator('#coverCount').textContent(),'2 / 4');
        validate(await measure(p),context+' after switch');
        assert.deepEqual(errors,[]);
        console.log(context,'card',Math.round(m.card.w)+'x'+Math.round(m.card.h),'QR',Math.round(m.qr.w));
        await p.close();
      }
    }
    for(const [w,h] of [[320,568],[640,360],[844,390]]) {
      const p=await b.newPage({viewport:{width:w,height:h},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
      await p.goto(url);
      await p.click('#seedBtn');
      await p.evaluate(()=>{
        const key='park_h5_lots_v1',lots=JSON.parse(localStorage.getItem(key));
        lots[0].name='超长停车场名称示例大厦商业中心地下停车场入口位置停车缴费处'.repeat(2);
        lots[0].address='广东省广州市某某区商业中心北门地下停车场停车入口附近'.repeat(5);
        localStorage.setItem(key,JSON.stringify(lots));
      });
      await p.reload();
      await p.evaluate(()=>{document.querySelector('#installBar').classList.remove('hidden');document.querySelector('#shareBannerText').textContent='收到一个停车场分享';document.querySelector('#shareBanner').classList.remove('hidden');});
      await p.waitForTimeout(60);
      validate(await measure(p),w+'x'+h+' long name and two banners');
      await p.close();
    }
    console.log('Home layout passed: responsive cards, large QR, 44px targets, long names, banners and carousel');
  } finally { await b.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
