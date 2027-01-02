(function () {
  'use strict';
  // Leaflet is shipped with the application. Only visible map tiles are requested
  // externally, on demand, and the browser's normal HTTP cache is respected.
  const SOURCES = [
    {name:'标准地图', title:'OpenStreetMap', url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png'},
    {name:'备用地图', title:'HOT · OpenStreetMap France', url:'https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png'}
  ];
  const MIN_ZOOM = 15, MAX_ZOOM = 19, TIMEOUT = 8000;
  const CITIES = {
    广州:[113.2644,23.1291], 深圳:[114.0579,22.5431], 佛山:[113.1214,23.0215], 东莞:[113.7518,23.0207], 珠海:[113.5767,22.2707], 中山:[113.3928,22.5176], 惠州:[114.4162,23.1115], 江门:[113.0819,22.5787], 香港:[114.1694,22.3193], 澳门:[113.5439,22.1987], 北京:[116.4074,39.9042], 上海:[121.4737,31.2304], 杭州:[120.1551,30.2741], 成都:[104.0665,30.5723], 重庆:[106.5516,29.5630], 南京:[118.7969,32.0603], 武汉:[114.3054,30.5931], 长沙:[112.9388,28.2282], 西安:[108.9398,34.3416], 厦门:[118.0894,24.4798], 福州:[119.2965,26.0745], 苏州:[120.5853,31.2989], 天津:[117.2000,39.1333], 郑州:[113.6254,34.7466], 青岛:[120.3826,36.0671], 济南:[117.0009,36.6758], 昆明:[102.8329,24.8801], 南宁:[108.3669,22.8170], 海口:[110.1983,20.0440], 沈阳:[123.4315,41.8057], 大连:[121.6147,38.9140], 哈尔滨:[126.5350,45.8038], 长春:[125.3235,43.8171], 贵阳:[106.6302,26.6470], 南昌:[115.8582,28.6829], 无锡:[120.3119,31.4912], 宁波:[121.5500,29.8746]
  };
  const $ = id => document.getElementById(id);
  const valid = location => window.ParkCore.isValidCoord(location);
  let active = null;
  function hide(id,hidden) { $(id).classList.toggle('hidden',hidden); }
  function hint(message) { $('mapSelectionText').textContent=message; }
  function feedback() { try { if (!document.hidden) navigator.vibrate?.(8); } catch {} }
  function normalized(center) {
    return { latitude:Number(center.lat.toFixed(7)), longitude:Number((((center.lng+180)%360+360)%360-180).toFixed(7)) };
  }
  function tileKey(coords) {
    const n=2**coords.z, x=((coords.x%n)+n)%n;
    return coords.z+'/'+x+'/'+coords.y;
  }
  function centerKey(s) {
    const z=Math.round(s.map.getZoom()), p=s.map.project(s.map.getCenter(),z).divideBy(256).floor();
    return tileKey({z,x:p.x,y:p.y});
  }
  function centerLoaded(s) {
    return Boolean(s.map && s.layer && s.tiles.has(centerKey(s)));
  }
  function clearWait(s) { clearTimeout(s.timer); s.timer=null; }
  function close() {
    const s=active; if (!s) return;
    active=null; clearWait(s); s.layerVersion++;
    if(s.map) { try { s.map.remove(); } catch {} }
    $('mapSurface').replaceChildren(); showResults([]); hide('mapMask',true); s.options.onClose?.();
  }
  function setAttribution(index) {
    const text=$('mapAttribution');
    text.replaceChildren();
    const a=document.createElement('a'); a.href='https://www.openstreetmap.org/copyright'; a.textContent='© OpenStreetMap contributors'; a.target='_blank'; a.rel='noopener noreferrer'; text.append(a);
    if(index===1) {
      text.append(' · '); const b=document.createElement('a');
      b.href='https://www.openstreetmap.fr/usage/'; b.textContent='HOT / OSM France'; b.target='_blank'; b.rel='noopener noreferrer'; text.append(b);
    }
    text.append(' · '); const issue=document.createElement('a');
    issue.href='https://www.openstreetmap.org/fixthemap'; issue.textContent='地图问题'; issue.target='_blank'; issue.rel='noopener noreferrer'; text.append(issue);
    $('mapLayerBtn').textContent=SOURCES[index].name+' ⇄'; $('mapLayerBtn').title='当前：'+SOURCES[index].title+'，点击切换底图';
    $('mapLayerBtn').setAttribute('aria-label',$('mapLayerBtn').title);
  }
  function loadState(s,message,failed=false) {
    hide('mapLoadStatus',false); $('mapLoadStatus').dataset.state=failed?'error':'loading';
    $('mapLoadText').textContent=message;
    hide('mapRetryBtn',!failed); hide('mapFallbackBtn',false);
    hide('mapPin',true); hide('mapZoom',true);
    $('mapConfirmBtn').disabled=true;
  }
  function fail(s,message) {
    if(active!==s) return;
    clearWait(s); s.failed=true; s.ready=false; s.layerVersion++;
    if(s.layer) { s.layer.remove(); s.layer=null; }
    s.tiles.clear();
    loadState(s,message,true); hint('可以重试另一底图，或通过地址、地图分享链接录入。');
  }
  function handleUnavailable(s) {
    if(active!==s || s.moving || centerLoaded(s)) return;
    if(!s.tried.has(1-s.source)) { applySource(s,1-s.source,'当前底图连接失败，正在切换'); return; }
    fail(s,navigator.onLine===false?'当前设备离线，无法加载在线地图。':'两套底图均无法连接，请检查网络后重试。');
  }
  function watchCenter(s,delay=TIMEOUT) {
    if(active!==s || s.failed || s.moving || centerLoaded(s) || s.timer) return;
    const version=s.layerVersion;
    s.timer=setTimeout(()=>{s.timer=null;if(active===s&&s.layerVersion===version)handleUnavailable(s);},delay);
  }
  function update(s) {
    if(active!==s || !s.map || s.failed) return;
    const visible=centerLoaded(s);
    const zoom=s.map.getZoom();
    if(visible && !s.moving) {
      clearWait(s);
      if(!s.ready) {
        s.ready=true;
        hide('mapLoadStatus',true); hide('mapZoom',false); hide('mapPin',false); hide('mapLayerBtn',false);
      }
    }
    const point=normalized(s.map.getCenter());
    $('mapConfirmBtn').disabled=!(s.ready&&visible&&s.selected&&!s.moving&&zoom>=MIN_ZOOM&&valid(point));
    if(s.moving) $('mapPin').classList.add('is-lifted');
    else $('mapPin').classList.remove('is-lifted');
    if(s.moving) hint('移动地图，将图钉对准停车场入口');
    else if(!visible) {
      hint('正在加载图钉附近的地图，请稍候…');
      watchCenter(s);
    } else if(zoom<MIN_ZOOM) hint('放大地图，再选择实际停车场入口');
    else if(!s.selected) hint('点击地图或拖动图钉选择实际入口');
    else hint(s.name?'已选择：'+s.name+' · 可微调图钉':'已选择图钉所在位置 · 可继续微调');
  }
  function applySource(s,index,message='正在加载') {
    if(active!==s || !s.map) return;
    clearWait(s); const version=++s.layerVersion;
    if(s.layer) s.layer.remove();
    s.tiles.clear(); s.tried.add(index); s.source=index; s.ready=false; s.failed=false; s.moving=false;
    setAttribution(index); hide('mapLayerBtn',false);
    loadState(s,message+' · '+SOURCES[index].title);
    const layer=window.L.tileLayer(SOURCES[index].url,{
      minZoom:3,maxZoom:MAX_ZOOM,maxNativeZoom:MAX_ZOOM,tileSize:256,
      updateWhenIdle:true,updateWhenZooming:false,keepBuffer:1,
      referrerPolicy:'strict-origin-when-cross-origin',
      attribution:'© OpenStreetMap contributors'
    });
    s.layer=layer;
    const current=()=>active===s&&s.layerVersion===version&&s.layer===layer;
    layer.on('tileload',e=>{if(current()){s.tiles.add(tileKey(e.coords));update(s);}});
    layer.on('tileunload',e=>{if(current()){s.tiles.delete(tileKey(e.coords));update(s);}});
    layer.on('tileerror',e=>{
      if(!current()||s.moving)return;
      // A missing peripheral tile must not disable an otherwise usable map.
      if(tileKey(e.coords)===centerKey(s)&&!centerLoaded(s)){
        clearWait(s); watchCenter(s,1200);
      }
    });
    layer.on('load',()=>{if(current())update(s);});
    layer.addTo(s.map); update(s);
  }
  function showResults(items,query='') {
    const list=$('mapSearchResults'); list.replaceChildren();
    hide('mapSearchResults',!items.length&&!query);
    items.forEach(item=>{
      const button=document.createElement('button');button.type='button';button.textContent=item.name;
      button.addEventListener('click',()=>{if(active?.map)select(active,item.location,item.name);});
      list.append(button);
    });
    if(query) {
      const a=document.createElement('a');const u=new URL('https://uri.amap.com/search');
      u.searchParams.set('keyword',query);u.searchParams.set('src','parking-hub');u.searchParams.set('view','map');u.searchParams.set('callnative','0');
      a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';a.textContent='在高德地图中查找此地点';list.append(a);
      const p=document.createElement('p');p.textContent='找到后可在地址或链接录入中粘贴分享链接。';list.append(p);
    }
  }
  function select(s,location,name='') {
    if(active!==s||!s.map||!valid(location)) return;
    showResults([]);s.selected=true;s.name=name;s.moving=false;
    s.map.setView([location.latitude,location.longitude],Math.max(s.map.getZoom(),16),{animate:false});
    if(s.failed){s.tried.clear();applySource(s,0);}else update(s);feedback();
  }
  function open(options) {
    if(active)close();
    const initial=valid(options.initial)?options.initial:{latitude:23.1291,longitude:113.2644};
    const s=active={options:{...options,initial},map:null,layer:null,timer:null,layerVersion:0,source:0,tiles:new Set(),tried:new Set(),ready:false,failed:false,selected:!!options.existing,name:options.existing?(options.label||''):'',moving:false,gpsRequest:0};
    $('mapSearchInput').value=''; showResults([]);hide('mapMask',false);hide('mapLayerBtn',true);
    $('mapSearchBtn').disabled=true;$('mapHereBtn').disabled=true;
    loadState(s,'正在初始化本地地图…');
    hint(options.existing?'正在打开已保存位置':options.initialHint||'点击或拖动地图选择停车场入口');
    requestAnimationFrame(()=>{
      if(active!==s) return;
      if(!window.L?.map || !window.L?.tileLayer) { fail(s,'本地地图组件未加载，请刷新页面后重试。');return; }
      try {
        const map=s.map=window.L.map($('mapSurface'),{
          minZoom:3,maxZoom:MAX_ZOOM,zoomControl:false,attributionControl:false,
          worldCopyJump:true,preferCanvas:false,fadeAnimation:false,zoomAnimation:false,
          markerZoomAnimation:false,keyboard:true,tapHold:false
        }).setView([initial.latitude,initial.longitude],options.existing?16:12,{animate:false});
        $('mapSearchBtn').disabled=false;$('mapHereBtn').disabled=false;
        map.on('click',e=>{if(active===s&&s.ready&&!s.failed)select(s,normalized(e.latlng));});
        map.on('dragstart',()=>{if(active!==s)return;s.selected=true;s.name='';showResults([]);});
        map.on('movestart zoomstart',()=>{if(active!==s)return;clearWait(s);s.moving=true;update(s);});
        map.on('moveend zoomend',()=>{if(active!==s)return;s.moving=false;update(s);});
        map.on('resize',()=>{if(active===s)update(s);});
        map.invalidateSize({pan:false});applySource(s,0);
      }catch{fail(s,'地图初始化失败，请刷新页面或改用地址/链接。');}
    });
  }
  $('mapCancelBtn').addEventListener('click',close);
  $('mapRetryBtn').addEventListener('click',()=>{
    const s=active;if(!s)return;
    if(!s.map){const options=s.options;close();open(options);return;}
    s.tried.clear();applySource(s,1-s.source,'正在重新连接');
  });
  $('mapLayerBtn').addEventListener('click',()=>{
    const s=active;if(!s?.map)return;
    s.tried.clear();applySource(s,1-s.source,'正在切换底图');
  });
  $('mapFallbackBtn').addEventListener('click',()=>{const cb=active?.options.onFallback;close();cb?.();});
  $('mapConfirmBtn').addEventListener('click',()=>{
    const s=active;
    if(!s?.map||!s.ready||s.failed||!s.selected||s.moving||s.map.getZoom()<MIN_ZOOM||!centerLoaded(s))return;
    const point=normalized(s.map.getCenter());if(!valid(point))return;
    const name=s.name;close();s.options.onConfirm?.(point,name);
  });
  $('mapZoomIn').addEventListener('click',()=>{if(active?.map&&!active.failed)active.map.setZoom(Math.min(MAX_ZOOM,active.map.getZoom()+1),{animate:false});});
  $('mapZoomOut').addEventListener('click',()=>{if(active?.map&&!active.failed)active.map.setZoom(Math.max(3,active.map.getZoom()-1),{animate:false});});
  $('mapHereBtn').addEventListener('click',()=>{
    const s=active;if(!s?.map)return;
    if(!navigator.geolocation){hint('当前设备不支持定位，可以查找城市或拖动地图。');return;}
    const request=++s.gpsRequest;
    $('mapHereBtn').disabled=true;hint('正在获取当前位置…');
    const finish=()=>{if(active!==s||s.gpsRequest!==request)return false;$('mapHereBtn').disabled=false;return true;};
    navigator.geolocation.getCurrentPosition(pos=>{
      if(!finish())return;
      const loc={latitude:pos.coords.latitude,longitude:pos.coords.longitude};if(!valid(loc)){hint('当前位置不可用。');return;}
      showResults([]);s.selected=false;s.name='';s.map.setView([loc.latitude,loc.longitude],16,{animate:false});update(s);
      hint('已移到当前位置附近，请点选停车场入口。');
      if(s.failed){s.tried.clear();applySource(s,0);}
    },()=>{if(finish())hint('无法获取定位，请查找城市或拖动地图。');},{timeout:8000,enableHighAccuracy:true,maximumAge:0});
  });
  $('mapSearchForm').addEventListener('submit',e=>{
    e.preventDefault();const s=active;if(!s?.map)return;
    const query=$('mapSearchInput').value.trim();if(!query){hint('请输入城市名或已保存的停车场名称。');return;}
    showResults([]);
    const city=query.replace(/市$|特别行政区$/g,'');
    if(Object.prototype.hasOwnProperty.call(CITIES,city)){
      s.selected=false;s.name='';s.map.setView([CITIES[city][1],CITIES[city][0]],12,{animate:false});update(s);
      if(s.failed){s.tried.clear();applySource(s,0);}
      hint('已跳转'+city+'，放大地图选择停车场入口。');return;
    }
    const q=query.toLocaleLowerCase(),matches=(s.options.places||[]).filter(item=>valid(item.location)&&[item.name,item.label].some(v=>String(v||'').toLocaleLowerCase().includes(q))).slice(0,6);
    showResults(matches,query);
    hint(matches.length?'选择已保存停车场后，可微调到实际入口。':'未找到已保存地点，可在高德搜索后录入分享链接。');
  });
  window.ParkMapPicker={open,close,isOpen:()=>!!active};
})();
