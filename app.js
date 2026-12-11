(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var LS_KEY = 'mb.cfg.v2';
  var DEFAULT_VIEW = [12.9716, 77.5946, 12]; // Bengaluru; replaced by your location when available
  var POLL_MS = 8000;
  var RUPEE = '\u20B9';

  var cfg = loadCfg();
  var view = 'mine';           // 'mine' | 'by' | 'all'
  var listMode = 'list';       // 'list' | 'wallet'
  var archiveOpen = false;     // the missions list is showing the archive
  var api = null, map = null, tempMarker = null, meMarker = null, pollTimer = null, toastTimer = null;
  var rosterTick = 0;
  function stKey(m) { return m.status + (m.claimedAt ? '+' : ''); }
  var markers = {}, missions = [], prevStatus = null, selectedId = null, fitted = false, lastTo = '', activeCity = 'blr';

  // ---------- helpers ----------
  function loadCfg() {
    var base = { me: '', dbUrl: '', code: '', rosterAt: 0, archiveDays: 1, wa: { phoneId: '', token: '', template: 'mission_assigned', lang: 'en' }, people: cloneP(Core.clonePeople()) };
    try {
      var c = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (c) {
        base.me = c.me || ''; base.dbUrl = c.dbUrl || ''; base.code = c.code || '';
        if (c.wa) base.wa = { phoneId: c.wa.phoneId || '', token: c.wa.token || '', template: c.wa.template || 'mission_assigned', lang: c.wa.lang || 'en' };
        base.rosterAt = Number(c.rosterAt) || 0;
        if (c.archiveDays != null && !isNaN(Number(c.archiveDays))) base.archiveDays = Number(c.archiveDays);
        if (Array.isArray(c.people)) { var cp = cloneP(c.people).filter(function (p) { return p.id && p.name; }); if (cp.length) base.people = cp; }
      }
    } catch (e) { /* ignore */ }
    return base;
  }
  function cloneP(list) { return (list || []).map(function (p) { return { id: p.id, name: p.name, phone: p.phone || '', color: p.color || '', gone: !!p.gone }; }); }
  function live() { return cfg.people.filter(function (p) { return !p.gone; }); }
  function saveCfg() { try { localStorage.setItem(LS_KEY, JSON.stringify(cfg)); } catch (e) { /* ignore */ } }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function starsEl(n) {   // priority is shown as hearts
    var s = el('span', 'stars');
    s.appendChild(document.createTextNode('\u2665'.repeat(n)));
    s.appendChild(el('i', null, '\u2665'.repeat(5 - n)));
    return s;
  }
  function nm(id) { return Core.nameOf(cfg.people, id); }
  function toast(msg, kind, ms) {
    var t = $('#toast');
    t.textContent = msg; t.className = kind || ''; t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, ms || 4500);
  }
  function setSync(state) { $('#sync').className = 'dot ' + (state || ''); }
  function vibrate(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* ignore */ } }
  // hide floating banners while a sheet or list is open
  function syncOverlay() { document.body.classList.toggle('sheet-open', !$('#mcard').classList.contains('hidden') || !$('#list').classList.contains('hidden')); }
  function isArch(m) { return Core.isArchived(m, cfg.archiveDays); }
  // finished missions are archived automatically; the one whose card is open stays visible until the card closes
  function visible() { return Core.filterMissions(missions.filter(function (m) { return !isArch(m) || m.id === selectedId; }), view, cfg.me); }
  function archivedMissions() { return Core.filterMissions(missions.filter(isArch), view, cfg.me).sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); }); }

  // ---------- setup screen ----------
  function buildPeopleUI() {
    var seg = $('#meSeg'); seg.innerHTML = '';
    live().forEach(function (p) {
      var b = el('button', p.id === cfg.me ? 'on' : '', p.name.toUpperCase()); b.type = 'button'; b.dataset.id = p.id;
      b.addEventListener('click', function () { cfg.me = p.id; buildMeSeg(); });
      seg.appendChild(b);
    });
    var nb = $('#numbers'); nb.innerHTML = '';
    live().forEach(function (p) {
      var l = el('label', null, p.name); var i = document.createElement('input');
      i.type = 'tel'; i.inputMode = 'tel'; i.value = Core.formatPhone(p.phone); i.dataset.id = p.id; i.autocomplete = 'off';
      i.addEventListener('blur', function () { i.value = Core.formatPhone(Core.normalizePhone(i.value)); });
      l.appendChild(i); nb.appendChild(l);
    });
  }
  function buildMeSeg() { document.querySelectorAll('#meSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.id === cfg.me); }); }

  function fillSetup() {
    buildPeopleUI();
    $('#fDb').value = cfg.dbUrl || '';
    $('#fFam').value = cfg.code || '';
    $('#fPid').value = cfg.wa.phoneId || '';
    $('#fTok').value = cfg.wa.token || '';
    $('#fTpl').value = cfg.wa.template || 'mission_assigned';
    $('#fLang').value = cfg.wa.lang || 'en';
    $('#fArch').value = String(cfg.archiveDays == null ? 1 : cfg.archiveDays);
    renderVersion();
  }
  function readSetup() {
    var people = cloneP(cfg.people);
    document.querySelectorAll('#numbers input').forEach(function (i) {
      var p = Core.personById(people, i.dataset.id); if (p) p.phone = Core.normalizePhone(i.value);
    });
    return {
      me: cfg.me, dbUrl: $('#fDb').value.trim(), code: $('#fFam').value.trim(), people: people, rosterAt: cfg.rosterAt || 0, archiveDays: Number($('#fArch').value) || 0,
      wa: { phoneId: $('#fPid').value.trim(), token: $('#fTok').value.trim(), template: $('#fTpl').value.trim() || 'mission_assigned', lang: $('#fLang').value.trim() || 'en' }
    };
  }
  function showSetup() {
    $('#main').classList.add('hidden'); $('#setup').classList.remove('hidden');
    stopPolling(); fillSetup(); $('#setupErr').textContent = ''; refreshBackups();
  }

  $('#genFam').addEventListener('click', function () { $('#fFam').value = Core.randomCode(14); });
  $('#applyCode').addEventListener('click', function () {
    try {
      var d = Core.decodeSetup($('#fCode').value);
      if (d.dbUrl) cfg.dbUrl = d.dbUrl;
      if (d.code) cfg.code = d.code;
      if (d.wa.phoneId) cfg.wa.phoneId = d.wa.phoneId;
      if (d.wa.token) cfg.wa.token = d.wa.token;
      cfg.wa.template = d.wa.template || cfg.wa.template; cfg.wa.lang = d.wa.lang || cfg.wa.lang;
      cfg.people = cfg.people.map(function (p, i) { var q = d.people[i]; return q ? { id: p.id, name: q.name || p.name, phone: q.phone || p.phone, color: p.color, gone: p.gone } : p; });
      fillSetup();
      $('#setupErr').textContent = ''; toast('Setup code applied. Now pick who you are.', 'ok');
    } catch (e) { $('#setupErr').textContent = e.message; }
  });
  $('#shareCode').addEventListener('click', async function () {
    var c = readSetup(); c.me = c.me || c.people[0].id;
    var err = Core.validateConfig(c);
    if (err) { $('#setupErr').textContent = err; return; }
    var code = Core.encodeSetup(c);
    var text = 'SASANEEPRA setup code (family only, keep private):\n' + code;
    try { if (navigator.share) { await navigator.share({ text: text }); return; } } catch (e) { /* cancelled: fall through to copy */ }
    try { await navigator.clipboard.writeText(code); toast('Setup code copied. Paste it into WhatsApp.', 'ok'); }
    catch (e) { $('#fCode').value = code; $('#setupErr').textContent = 'Copy the code from the box above.'; }
  });
  function phoneProblem(p) { return p.name + "'s number looks wrong. Include the country code, e.g. +919876543210."; }
  function phoneKey(list) { return list.map(function (p) { return p.id + ':' + Core.digits(p.phone); }).join('|'); }
  function badPhone(list) { return list.filter(function (p) { return !p.gone && p.phone && !Core.phoneOk(p.phone); })[0]; }
  var started = false;
  $('#startBtn').addEventListener('click', function () {
    var c = readSetup();
    var err = Core.validateConfig(c);
    if (!err) { var bad = badPhone(c.people); if (bad) err = phoneProblem(bad); }
    if (err) { $('#setupErr').textContent = err; return; }
    var changed = started && phoneKey(cfg.people) !== phoneKey(c.people);
    if (changed) c.rosterAt = Date.now();
    cfg = c; saveCfg(); startMain();
    if (changed) pushRoster().then(function () { toast('Numbers saved for everyone.', 'ok', 3500); })
      .catch(function () { toast('Saved on this phone, but sharing failed. Open Family and tap SAVE.', 'warn', 7000); });
  });

  // ---------- main screen ----------
  function startMain() {
    started = true;
    $('#setup').classList.add('hidden'); $('#main').classList.remove('hidden');
    $('#roleTag').textContent = nm(cfg.me).toUpperCase();
    api = Core.makeApi(cfg);
    initMap();
    prevStatus = null; missions = []; fitted = false; view = 'mine'; lastTo = '';
    syncChips(); syncCities(); clearMarkers(); closeSheet(); closeList(); render();
    poll(); startPolling(); showBanner(false); checkUpdatesMaybe();
  }

  function addTiles(m) {
    // CARTO needs a free key (stamped into version.js by the build). Without one, fall back to plain OpenStreetMap tiles.
    var mapKey = (window.MB_BUILD && window.MB_BUILD.mapKey) || '';
    if (mapKey) {
      var q = '?key=' + encodeURIComponent(mapKey);
      var attr = '&copy; OpenStreetMap contributors &copy; CARTO';
      L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager_nolabels/{z}/{x}/{y}.png' + q, { maxZoom: 19, attribution: attr }).addTo(m);
      L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}.png' + q, { maxZoom: 19, pane: 'shadowPane' }).addTo(m);
    } else {
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m);
    }
  }

  function initMap() {
    if (map) { setTimeout(function () { map.invalidateSize(); }, 50); return; }
    map = L.map('map', { zoomControl: false, attributionControl: true }).setView([DEFAULT_VIEW[0], DEFAULT_VIEW[1]], DEFAULT_VIEW[2]);
    addTiles(map);
    map.on('click', function () {
      if (!$('#results').classList.contains('hidden')) hideResults();
      else if (!$('#list').classList.contains('hidden')) closeList();
      else if (cardOpen()) closeSheet();
    });
    locate(true);
  }

  function locate(quiet) {
    if (!navigator.geolocation) { if (!quiet) toast('Location not available on this device', 'warn'); return; }
    navigator.geolocation.getCurrentPosition(function (pos) {
      var ll = [pos.coords.latitude, pos.coords.longitude];
      if (meMarker) meMarker.setLatLng(ll);
      else meMarker = L.marker(ll, { icon: L.divIcon({ className: 'pinwrap', html: '<div class="me"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), interactive: false }).addTo(map);
      var nc = Core.nearestCity(ll[0], ll[1]);
      if (nc.km < 80 && !(quiet && fitted)) { activeCity = nc.key; syncCities(); }
      if (!(quiet && fitted)) map.setView(ll, Math.max(map.getZoom(), 14), { animate: false });
    }, function () { if (!quiet) toast('Could not get your location. Allow location for this app.', 'warn'); }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
  }
  $('#btnLocate').addEventListener('click', function () { locate(false); });
  $('#btnGear').addEventListener('click', showSetup);
  $('#btnWallet').addEventListener('click', function () { openList('wallet'); });

  // ---------- categories + pins ----------
  var CATS = [
    { id: 'coffee', icon: '\u2615', label: 'Coffee', title: 'Bring coffee' },
    { id: 'groceries', icon: '\uD83D\uDED2', label: 'Groceries', title: 'Buy groceries' },
    { id: 'pickup', icon: '\uD83D\uDCE6', label: 'Pick up', title: 'Pick up a parcel' },
    { id: 'food', icon: '\uD83C\uDF7D\uFE0F', label: 'Food', title: 'Get food' },
    { id: 'flowers', icon: '\uD83D\uDC90', label: 'Flowers', title: 'Buy flowers' },
    { id: 'medicine', icon: '\uD83D\uDC8A', label: 'Medicine', title: 'Get medicine' },
    { id: 'laundry', icon: '\uD83D\uDC55', label: 'Laundry', title: 'Pick up laundry' },
    { id: 'school', icon: '\uD83C\uDF92', label: 'School', title: 'School errand' },
    { id: 'walk', icon: '\uD83D\uDEB6', label: 'Walk', title: 'Go for a walk' },
    { id: 'home', icon: '\uD83C\uDFE0', label: 'Home', title: 'Do a home task' },
    { id: 'gift', icon: '\uD83C\uDF81', label: 'Gift', title: 'Buy a gift' },
    { id: 'other', icon: '\u2B50', label: 'Other', title: '' }
  ];
  var BADGE = { new: '\u2665', accepted: '\u2665', done: '\u2713', cancelled: '\u2715' };
  var PCOLORS = ['#ff9ac8', '#8fd8ff', '#ffd36b', '#7fe8b5', '#c9a9ff'];
  function catOf(m) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].id === m.type) return CATS[i];
    return { id: 'none', icon: '\uD83D\uDCCC', label: '', title: '' };
  }
  function pcolor(id) {
    for (var i = 0; i < cfg.people.length; i++) if (cfg.people[i].id === id) return cfg.people[i].color || PCOLORS[i % PCOLORS.length];
    return PCOLORS[0];
  }
  function fmtDist(km) {
    if (km < 1) return (Math.max(1, Math.round(km * 100)) * 10) + ' m';
    return km.toFixed(km < 10 ? 1 : 0) + ' km';
  }
  function distText(m) {
    if (!meMarker) return '';
    var p = meMarker.getLatLng();
    return fmtDist(Core.distKm({ lat: p.lat, lng: p.lng }, { lat: m.lat, lng: m.lng }));
  }
  function pinIcon(m, sel) {
    var st = BADGE[m.status] ? m.status : 'new';
    var d = sel ? distText(m) : '';
    var html = '<div class="mp ' + st + (sel ? ' sel' : '') + '"><div class="mp-body"><span>' + catOf(m).icon + '</span></div>' +
      '<i class="mp-badge">' + BADGE[st] + '</i>' + (d ? '<b class="mp-dist">' + d + '</b>' : '') + '</div>';
    return L.divIcon({ className: 'pinwrap', html: html, iconSize: [40, 40], iconAnchor: [20, 48] });
  }
  function clearMarkers() { Object.keys(markers).forEach(function (k) { map.removeLayer(markers[k]); }); markers = {}; }

  function syncCities() { document.querySelectorAll('#cities button').forEach(function (b) { b.classList.toggle('on', b.dataset.city === activeCity); }); }
  document.querySelectorAll('#cities button').forEach(function (b) {
    b.addEventListener('click', function () { activeCity = b.dataset.city; syncCities(); closeSheet(); fitToMissions(); });
  });

  function syncChips() { document.querySelectorAll('#chips button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === view); }); }
  document.querySelectorAll('#chips button').forEach(function (b) {
    b.addEventListener('click', function () { view = b.dataset.view; syncChips(); closeSheet(); render(); fitToMissions(); });
  });

  function waOn() { return !!(cfg.wa && cfg.wa.phoneId && cfg.wa.token); }
  function syncFamilyBadge() { $('#btnFamily').classList.toggle('needs', waOn() && live().some(function (p) { return !Core.digits(p.phone); })); }
  function render() {
    syncFamilyBadge();
    var vis = visible(), c = Core.counts(vis);
    $('#cnt').textContent = c.open;
    var ids = {};
    vis.forEach(function (m) {
      ids[m.id] = true;
      var sel = m.id === selectedId, icon = pinIcon(m, sel);
      if (markers[m.id]) { markers[m.id].setIcon(icon); markers[m.id].setLatLng([m.lat, m.lng]); }
      else { markers[m.id] = L.marker([m.lat, m.lng], { icon: icon }).addTo(map).on('click', function (ev) { L.DomEvent.stopPropagation(ev); selectMission(m.id); }); }
      markers[m.id].setZIndexOffset(sel ? 1000 : 0);
    });
    Object.keys(markers).forEach(function (id) { if (!ids[id]) { map.removeLayer(markers[id]); delete markers[id]; } });
    if (selectedId && cardOpen()) openDetail(selectedId, true);
    if (!$('#list').classList.contains('hidden')) renderList();
  }


  // ---------- polling ----------
  function startPolling() { stopPolling(); pollTimer = setInterval(function () { if (!document.hidden) poll(); }, POLL_MS); }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && api && !$('#main').classList.contains('hidden')) poll(); });

  async function poll() {
    if (!api) return;
    try {
      var list = await api.list();
      setSync('ok');
      if ((rosterTick++ % 4) === 0) syncRoster();
      var fresh = [], updates = [];
      if (prevStatus !== null) {
        list.forEach(function (m) {
          if (prevStatus[m.id] == null) { if (m.to === cfg.me && m.by !== cfg.me && m.status === 'new') fresh.push(m); }
          else if (prevStatus[m.id] !== stKey(m) && m.by === cfg.me && m.to !== cfg.me && (m.status === 'accepted' || m.status === 'done' || (m.claimedAt && isOpen(m)))) updates.push(m);
        });
      }
      var snap = {}; list.forEach(function (m) { snap[m.id] = stKey(m); }); prevStatus = snap;
      missions = list;
      render();
      autoBackup();
      if (!fitted && visible().length) { fitted = true; pickCityByMissions(); fitToMissions(); }
      if (fresh.length) {
        vibrate([200, 100, 200]);
        var f = fresh[0];
        toast('NEW MISSION from ' + nm(f.by) + ': ' + f.title + (Core.hasReward(f) ? '  \uD83C\uDFC6 ' + Core.rewardText(f) : '') + (fresh.length > 1 ? ' (+' + (fresh.length - 1) + ' more)' : ''), 'warn', 7000);
      } else if (updates.length) {
        var u = updates[0];
        vibrate(120);
        if (u.claimedAt && isOpen(u)) toast(nm(u.to) + ' says it is done: ' + u.title + '. Open it to confirm.', 'ok', 8000);
        else toast(nm(u.to) + (u.status === 'done' ? ' completed: ' : ' accepted: ') + u.title + (u.status === 'done' && Core.hasReward(u) ? '  \uD83C\uDFC6 reward to pay: ' + Core.rewardText(u) : ''), 'ok', 7000);
      }
    } catch (e) {
      setSync('bad');
    }
  }

  var CITY_RADIUS_KM = 60;
  function inCity(lat, lng, key) { return Core.distKm({ lat: lat, lng: lng }, Core.CITIES[key]) < CITY_RADIUS_KM; }
  function isOpen(m) { return m.status === 'new' || m.status === 'accepted'; }

  // On first load, if nothing open is near the current city but missions exist in the other one, switch to it.
  function pickCityByMissions() {
    var best = activeCity, bestN = -1;
    Object.keys(Core.CITIES).forEach(function (k) {
      var n = visible().filter(function (m) { return isOpen(m) && inCity(m.lat, m.lng, k); }).length;
      if (n > bestN || (n === bestN && k === activeCity)) { best = k; bestN = n; }
    });
    if (bestN > 0) activeCity = best;
    syncCities();
  }

  // Frame the open missions in the active city; if there are none, jump to the city centre.
  function fitToMissions() {
    if (!map) return;
    var c = Core.CITIES[activeCity];
    var vis = visible().filter(function (m) { return inCity(m.lat, m.lng, activeCity); });
    var pts = vis.filter(isOpen);
    if (!pts.length) pts = vis;
    var ll = pts.map(function (m) { return [m.lat, m.lng]; });
    if (meMarker) { var p = meMarker.getLatLng(); if (inCity(p.lat, p.lng, activeCity)) ll.push([p.lat, p.lng]); }
    if (!ll.length) { map.setView([c.lat, c.lng], c.zoom, { animate: false }); return; }
    // animate:false because Leaflet silently drops a view change that arrives mid zoom-animation
    if (ll.length === 1) { map.setView(ll[0], 15, { animate: false }); return; }
    map.fitBounds(L.latLngBounds(ll), { paddingTopLeft: [40, 150], paddingBottomRight: [40, 100], maxZoom: 15, animate: false });
  }

  // ---------- mission card (tap a pin; swipe or use the arrows to flip through missions) ----------
  var moreOpen = false;
  function cardOpen() { return !$('#mcard').classList.contains('hidden'); }

  function selectMission(id) {
    var m = missions.filter(function (x) { return x.id === id; })[0];
    if (!m) return;
    var nc = Core.nearestCity(m.lat, m.lng);
    if (nc.km < 80 && nc.key !== activeCity) { activeCity = nc.key; syncCities(); }
    selectedId = id; moreOpen = false;
    render(); openDetail(id); focusPin(m);
  }
  function focusPin(m) {
    if (!map) return;
    map.setView([m.lat, m.lng], Math.max(map.getZoom(), 15), { animate: false });
    setTimeout(function () {
      if (!cardOpen()) return;
      var free = window.innerHeight - $('#mcard').offsetHeight - 100;
      var want = Math.max(170, free / 2 + 40);
      var pt = map.latLngToContainerPoint([m.lat, m.lng]);
      map.panBy([0, pt.y - want], { animate: false });
    }, 40);
  }
  function stepMission(dir) {
    var list = Core.sortMissions(visible());
    if (!list.length) return;
    var i = -1; list.forEach(function (x, k) { if (x.id === selectedId) i = k; });
    i = i < 0 ? 0 : (i + dir + list.length) % list.length;
    selectMission(list[i].id);
  }
  $('#prevM').addEventListener('click', function () { stepMission(-1); });
  $('#nextM').addEventListener('click', function () { stepMission(1); });
  (function () {
    var sx = null, b = $('#mcBody');
    b.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; }, { passive: true });
    b.addEventListener('touchend', function (e) {
      if (sx == null) return;
      var dx = e.changedTouches[0].clientX - sx; sx = null;
      if (Math.abs(dx) > 70) stepMission(dx < 0 ? 1 : -1);
    }, { passive: true });
  })();

  function chip(text) { return el('span', 'mc-chip', text); }

  function openDetail(id, keepScroll) {
    var m = missions.filter(function (x) { return x.id === id; })[0];
    if (!m) { closeSheet(); return; }
    selectedId = id;
    closeList(true);
    var wrap = $('#mcard'), box = $('#mcBody'), top = box.scrollTop;
    box.innerHTML = '';
    box.className = 'mc ' + (BADGE[m.status] ? m.status : 'new');
    wrap.classList.remove('hidden'); syncOverlay();

    var list = Core.sortMissions(visible()), pos = 0;
    list.forEach(function (x, k) { if (x.id === id) pos = k + 1; });
    $('#prevM').classList.toggle('hidden', list.length < 2);
    $('#nextM').classList.toggle('hidden', list.length < 2);

    var byName = m.by === cfg.me ? 'You' : nm(m.by);
    var head = el('div', 'mc-head');
    var av = el('div', 'mc-av', nm(m.by).charAt(0).toUpperCase()); av.style.background = pcolor(m.by);
    head.appendChild(av);
    head.appendChild(el('h3', null, m.title));
    var fresh = m.status === 'new' && m.to === cfg.me && m.by !== cfg.me;
    head.appendChild(el('span', 'mc-tag ' + m.status, fresh ? 'NEW MISSION' : String(m.status).toUpperCase()));
    box.appendChild(head);

    var ap = el('div', 'mc-ap');
    var left = el('span'); left.appendChild(starsEl(m.stars)); left.appendChild(document.createTextNode(byName + ' will appreciate this'));
    ap.appendChild(left);
    if (list.length > 1) ap.appendChild(el('em', null, pos + ' / ' + list.length));
    box.appendChild(ap);

    if (m.notes) box.appendChild(el('div', 'mc-notes', m.notes));

    var meta = el('div', 'mc-meta'), cat = catOf(m);
    if (cat.label) meta.appendChild(chip(cat.icon + ' ' + cat.label));
    if (m.place) meta.appendChild(chip('\uD83D\uDCCD ' + m.place));
    var dist = distText(m); if (dist) meta.appendChild(chip('\uD83E\uDDED ' + dist + ' away'));
    meta.appendChild(chip('\u23F0 ' + Core.formatDue(m.due)));
    if (m.to !== cfg.me) meta.appendChild(chip('\u27A1 for ' + nm(m.to)));
    box.appendChild(meta);

    if (Core.hasReward(m)) {
      var rw = el('div', 'mc-reward');
      rw.appendChild(el('span', null, '\uD83C\uDFC6'));
      rw.appendChild(el('b', null, Core.rewardText(m)));
      var state = m.status === 'done' ? (m.paid ? 'PAID' : 'EARNED, NOT PAID YET') : m.status === 'cancelled' ? 'NOT EARNED' : 'ON COMPLETION';
      rw.appendChild(el('em', m.paid ? 'paid' : m.status === 'done' ? 'earned' : '', state));
      box.appendChild(rw);
    }

    if (m.by !== m.to && (m.status === 'new' || m.status === 'accepted')) {
      var cm = m.completion || 'anyone', hint = '';
      if (m.to === cfg.me) hint = m.claimedAt ? 'You said it is done. Waiting for ' + nm(m.by) + ' to confirm.' : cm === 'sender' ? 'Only ' + nm(m.by) + ' can mark this one complete.' : cm === 'confirm' ? 'Tap I\'M DONE when finished; ' + nm(m.by) + ' confirms.' : '';
      else if (m.by === cfg.me) hint = m.claimedAt ? nm(m.to) + ' says it is done. Confirm it, or tap NOT YET.' : cm === 'sender' ? 'Only you can mark this one complete.' : cm === 'confirm' ? 'When ' + nm(m.to) + ' says it is done, you confirm.' : '';
      if (hint) box.appendChild(el('div', 'meta', hint));
    }
    var act = el('div', 'mc-actions'), more = el('div', 'mc-more' + (moreOpen ? '' : ' hidden'));
    function btn(label, cls, fn, into) {
      var b = el('button', cls, label); b.type = 'button';
      b.addEventListener('click', function () { b.disabled = true; fn().finally(function () { b.disabled = false; }); });
      (into || act).appendChild(b);
    }
    if (Core.can(m, cfg.me, 'accept')) btn('ACCEPT', 'go', function () { return doAction(m, 'accept'); });
    if (Core.can(m, cfg.me, 'claim')) btn('I\'M DONE', 'go', function () { return doAction(m, 'claim'); });
    if (Core.can(m, cfg.me, 'complete')) btn(m.claimedAt && m.by !== m.to ? 'CONFIRM DONE' : 'COMPLETE', 'go', function () { return doAction(m, 'complete'); });
    if (Core.can(m, cfg.me, 'unclaim')) btn('NOT YET', 'nav', function () { return doAction(m, 'unclaim'); });
    if (Core.can(m, cfg.me, 'pay')) btn('MARK REWARD PAID', 'gold', function () { return doAction(m, 'pay'); });
    var nav = el('button', 'nav', 'NAVIGATE'); nav.type = 'button';
    nav.addEventListener('click', function () { window.open('https://www.google.com/maps/dir/?api=1&destination=' + m.lat + ',' + m.lng, (window.MB_BUILD && window.MB_BUILD.web) ? '_blank' : '_system'); });
    act.appendChild(nav);
    var hasMore = false;
    if (Core.can(m, cfg.me, 'resend')) { hasMore = true; btn('RESEND WHATSAPP', 'nav', function () { return resend(m); }, more); }
    if (Core.can(m, cfg.me, 'reopen')) { hasMore = true; btn('REOPEN', 'nav', function () { return doAction(m, 'reopen'); }, more); }
    if (Core.can(m, cfg.me, 'cancel')) { hasMore = true; btn('CANCEL MISSION', 'danger', function () { return doAction(m, 'cancel'); }, more); }
    if (hasMore) {
      var mb = el('button', 'dots', '\u22EF'); mb.type = 'button'; mb.setAttribute('aria-label', 'More actions');
      mb.addEventListener('click', function () { moreOpen = !moreOpen; more.classList.toggle('hidden', !moreOpen); });
      act.appendChild(mb);
    }
    if (canRemove(m)) {
      var tb = el('button', 'dots trash', '\uD83D\uDDD1'); tb.type = 'button'; tb.setAttribute('aria-label', 'Remove mission');
      tb.addEventListener('click', function () { removeMission(m); });
      act.appendChild(tb);
    }
    box.appendChild(act);
    if (hasMore) box.appendChild(more);
    if (keepScroll) box.scrollTop = top;
  }

  async function doAction(m, action) {
    try {
      var next, patch;
      if (action === 'pay') {
        if (!Core.can(m, cfg.me, 'pay')) throw new Error('Only ' + nm(m.by) + ' can mark this reward as paid');
        next = Object.assign({}, m, { paid: true, paidAt: Date.now(), updatedAt: Date.now() });
        patch = { paid: true, paidAt: next.paidAt, updatedAt: next.updatedAt };
      } else if (action === 'claim' || action === 'unclaim') {
        if (!Core.can(m, cfg.me, action)) throw new Error(action === 'claim' ? 'Not allowed' : 'Only ' + nm(m.by) + ' can do that');
        next = Object.assign({}, m, { updatedAt: Date.now() });
        if (action === 'claim') next.claimedAt = next.updatedAt; else delete next.claimedAt;
        patch = { claimedAt: action === 'claim' ? next.claimedAt : null, updatedAt: next.updatedAt };
      } else {
        next = Core.transition(m, action);
        patch = { status: next.status, updatedAt: next.updatedAt };
        if (action === 'reopen') patch.claimedAt = null;
      }
      await api.patch(m.id, patch);
      missions = missions.map(function (x) { return x.id === m.id ? next : x; });
      if (prevStatus) prevStatus[m.id] = stKey(next);
      render();
      if (action === 'complete') { vibrate(80); toast('MISSION COMPLETE' + (Core.hasReward(m) ? '  \uD83C\uDFC6 You earned ' + Core.rewardText(m) : ''), 'ok', 6000); }
      if (action === 'pay') toast('Marked as paid', 'ok');
      if (action === 'claim') { vibrate(60); toast('Told ' + nm(m.by) + ' you are done. Waiting for them to confirm.', 'ok', 6000); }
    } catch (e) { toast(e.message, 'err'); }
  }
  async function resend(m) {
    try { await Core.sendWhatsApp(cfg, m); toast('Sent to ' + nm(m.to) + ' again', 'ok'); }
    catch (e) { toast('WhatsApp failed: ' + Core.friendlyWaError(e), 'warn', 8000); }
  }
  // Whoever created a mission or received it may remove it. Finished ones with an unpaid reward are kept by CLEAR FINISHED.
  function canRemove(m) { return m.by === cfg.me; }
  function removable(m) { return canRemove(m) && (m.status === 'cancelled' || (m.status === 'done' && !(Core.hasReward(m) && !m.paid))); }
  async function clearFinished(items) {
    if (!window.confirm('Remove ' + items.length + ' finished or cancelled mission' + (items.length === 1 ? '' : 's') + ' for everyone? Unpaid rewards are kept. This cannot be undone.')) return;
    try {
      await Promise.all(items.map(function (m) { return api.remove(m.id); }));
      var gone = {}; items.forEach(function (m) { gone[m.id] = 1; });
      missions = missions.filter(function (x) { return !gone[x.id]; });
      if (selectedId && gone[selectedId]) closeSheet();
      render(); toast('Removed ' + items.length, 'ok');
    } catch (e) { toast('Could not remove: ' + e.message, 'err'); poll(); }
  }
  async function removeMission(m) {
    var warn = (m.status === 'done' && Core.hasReward(m) && !m.paid) ? '\n\nThe reward (' + Core.rewardText(m) + ') has not been paid yet.' : '';
    if (!window.confirm('Remove "' + m.title + '" for everyone? This cannot be undone.' + warn)) return;
    try { await api.remove(m.id); missions = missions.filter(function (x) { return x.id !== m.id; }); closeSheet(); render(); }
    catch (e) { toast(e.message, 'err'); }
  }

  function closeSheet() {
    var was = selectedId;
    $('#mcard').classList.add('hidden'); $('#mcBody').innerHTML = '';
    selectedId = null; moreOpen = false;
    syncOverlay();
    if (was && map) render();
  }


  // ---------- list + rewards wallet ----------
  function renderList() { if (listMode === 'wallet') renderWallet(); else renderMissionList(); }

  function renderMissionList() {
    var box = $('#list'); box.innerHTML = '';
    var x = el('button', 'x', '\u2715'); x.type = 'button'; x.addEventListener('click', function () { closeList(); });
    box.appendChild(x);
    var arch = archivedMissions();
    if (archiveOpen && !arch.length) archiveOpen = false;
    var scope = view === 'mine' ? 'For me' : view === 'by' ? 'From me' : 'All missions';
    box.appendChild(el('h2', null, archiveOpen ? 'Archive: ' + scope.toLowerCase() : scope));
    if (archiveOpen) box.appendChild(el('div', 'meta', 'Finished missions move here after ' + cfg.archiveDays + (cfg.archiveDays === 1 ? ' day' : ' days') + '. Open one and use the \u22EF menu, then REOPEN, to bring it back.'));
    var list = archiveOpen ? arch : Core.sortMissions(visible());
    if (!list.length) box.appendChild(el('div', 'empty', 'Nothing here yet. Tap + NEW MISSION to add one.'));
    list.forEach(function (m) {
      var it = el('div', 'item');
      it.appendChild(el('span', 'badge ' + m.status, m.status));
      var t = el('div', 't'); t.appendChild(el('b', null, m.title));
      var sub = nm(m.by) + ' \u2192 ' + nm(m.to) + (Core.hasReward(m) ? '  \uD83C\uDFC6 ' + Core.rewardText(m) : '');
      t.appendChild(el('span', 'meta', sub));
      it.appendChild(t); it.appendChild(starsEl(m.stars));
      it.addEventListener('click', function () { selectMission(m.id); });
      box.appendChild(it);
    });
    if (archiveOpen || arch.length) {
      var ab = el('button', 'ghost clearbtn', archiveOpen ? 'BACK TO MISSIONS' : 'ARCHIVE (' + arch.length + ')'); ab.type = 'button';
      ab.addEventListener('click', function () { archiveOpen = !archiveOpen; renderList(); box.scrollTop = 0; });
      box.appendChild(ab);
    }
    var fin = list.filter(removable);
    if (fin.length) {
      var cl = el('button', 'ghost clearbtn', 'CLEAR ' + fin.length + ' FINISHED'); cl.type = 'button';
      cl.addEventListener('click', function () { clearFinished(fin); });
      box.appendChild(cl);
    }
  }

  function stat(label, value, cls) {
    var s = el('div', 'stat ' + (cls || ''));
    s.appendChild(el('b', null, value)); s.appendChild(el('span', null, label));
    return s;
  }
  function renderWallet() {
    var box = $('#list'); box.innerHTML = '';
    var x = el('button', 'x', '\u2715'); x.type = 'button'; x.addEventListener('click', function () { closeList(); });
    box.appendChild(x);
    box.appendChild(el('h2', null, '\uD83C\uDFC6 Rewards'));
    box.appendChild(el('div', 'meta', 'Earned when a mission is completed. Whoever created the mission marks it paid.'));
    live().forEach(function (p) {
      var w = Core.wallet(missions, p.id);
      var card = el('div', 'wcard');
      var head = el('div', 'whead'); head.appendChild(el('b', null, p.name + (p.id === cfg.me ? ' (you)' : ''))); head.appendChild(el('span', 'meta', w.done + (w.done === 1 ? ' mission done' : ' missions done')));
      card.appendChild(head);
      var st = el('div', 'wstats');
      st.appendChild(stat('EARNED', RUPEE + w.earned)); st.appendChild(stat('TO PAY', RUPEE + w.unpaid, 'warn')); st.appendChild(stat('PAID', RUPEE + w.paid, 'ok'));
      card.appendChild(st);
      w.unpaidItems.forEach(function (m) {
        var r = el('div', 'wrow'); var t = el('div', 't');
        t.appendChild(el('b', null, m.title)); t.appendChild(el('span', 'meta', '\uD83C\uDFC6 ' + Core.rewardText(m) + '  \u00B7  from ' + nm(m.by)));
        r.appendChild(t);
        if (Core.can(m, cfg.me, 'pay')) {
          var b = el('button', 'gold', 'MARK PAID'); b.type = 'button';
          b.addEventListener('click', function () { b.disabled = true; doAction(m, 'pay'); });
          r.appendChild(b);
        }
        card.appendChild(r);
      });
      box.appendChild(card);
    });
  }

  function openList(mode) {
    listMode = mode || 'list'; archiveOpen = false; closeSheet(); renderList();
    $('#list').classList.remove('hidden'); syncOverlay();
  }
  function closeList() {
    $('#list').classList.add('hidden'); syncOverlay();
  }
  $('#listBtn').addEventListener('click', function () { openList('list'); });

  // ---------- place search (shared by the map and the New mission screen) ----------
  async function fetchJson(url, ms) {
    var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, ms || 10000);
    try {
      var res = await fetch(url, { headers: { 'Accept': 'application/json' }, signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  function placeLabel(p) {
    p = p || {};
    var street = p.street ? ((p.housenumber ? p.housenumber + ' ' : '') + p.street) : '';
    var title = p.name || street || p.district || p.locality || p.city || p.county || '';
    var sub = [];
    [p.name ? street : '', p.district || p.locality, p.city || p.county, p.state].forEach(function (s) {
      if (s && s !== title && sub.indexOf(s) === -1) sub.push(s);
    });
    return { title: title, sub: sub.join(', ') };
  }
  // Returns up to 6 places. Photon first, Nominatim as a backup. Throws only if both services are unreachable.
  async function searchPlaces(q, c) {
    var errs = [], out = [], seen = {};
    function add(lat, lon, title, sub) {
      var k = title + '|' + sub;
      if (seen[k] || !isFinite(lat) || !isFinite(lon)) return;
      seen[k] = 1; out.push({ lat: lat, lon: lon, title: title, sub: sub });
    }
    try {
      var j = await fetchJson('https://photon.komoot.io/api/?limit=8&lang=en&lat=' + c.lat + '&lon=' + c.lng + '&q=' + encodeURIComponent(q));
      (j.features || []).forEach(function (f) {
        var p = f.properties || {};
        if (p.countrycode && p.countrycode !== 'IN') return;
        var l = placeLabel(p); add(f.geometry.coordinates[1], f.geometry.coordinates[0], l.title || q, l.sub);
      });
    } catch (e) { errs.push('Photon: ' + e.message); }
    if (!out.length) {
      try {
        var d = 0.6;
        var r = await fetchJson('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=in&viewbox=' + [c.lng - d, c.lat + d, c.lng + d, c.lat - d].join(',') + '&q=' + encodeURIComponent(q));
        r.forEach(function (x) {
          var parts = String(x.display_name || '').split(', ');
          add(Number(x.lat), Number(x.lon), x.name || parts[0] || q, parts.slice(1, 4).join(', '));
        });
      } catch (e) { errs.push('Nominatim: ' + e.message); }
    }
    if (!out.length && errs.length >= 2) throw new Error(errs.join(' | '));
    return out.slice(0, 6);
  }
  async function reversePlace(lat, lng) {
    try {
      var j = await fetchJson('https://photon.komoot.io/reverse?lang=en&lat=' + lat + '&lon=' + lng, 8000);
      var f = j.features && j.features[0];
      if (f) return placeLabel(f.properties);
    } catch (e) { /* best effort */ }
    return null;
  }
  function showResults(box, list, onPick) {
    box.innerHTML = '';
    list.forEach(function (r) {
      var b = document.createElement('button'); b.type = 'button';
      b.appendChild(el('b', null, r.title || 'Unnamed place'));
      if (r.sub) b.appendChild(el('span', null, r.sub));
      b.addEventListener('click', function () { box.classList.add('hidden'); onPick(r); });
      box.appendChild(b);
    });
    box.classList.remove('hidden');
  }
  function hideResults() { $('#results').classList.add('hidden'); }
  function getPos(ok, fail) {
    if (!navigator.geolocation) { fail(); return; }
    navigator.geolocation.getCurrentPosition(function (p) { ok(p.coords.latitude, p.coords.longitude); }, fail, { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
  }

  // search bar on the main map: look around, then tap a result
  $('#searchBar').addEventListener('submit', async function (e) {
    e.preventDefault();
    var q = $('#q').value.trim(); if (!q) return;
    hideResults(); toast('Searching...', 'ok', 1500);
    try {
      var list = await searchPlaces(q, map.getCenter());
      if (!list.length) { toast('No place found for "' + q + '". Try a landmark or area name.', 'warn'); return; }
      $('#toast').classList.add('hidden');
      showResults($('#results'), list, function (r) { map.setView([r.lat, r.lon], 17, { animate: false }); });
    } catch (err) { toast('Search failed: ' + err.message, 'err', 8000); }
  });

  // ---------- New mission screen ----------
  var cmp = null, titleAuto = false, placeAuto = false, miniMap = null, miniMarker = null;
  var HEART_TEXT = ['', 'Whenever', 'Soon', 'Important', 'Urgent', 'Drop everything'];

  function drawKinds() {
    var box = $('#cKinds'); box.innerHTML = '';
    CATS.forEach(function (c) {
      var b = el('button', c.id === cmp.type ? 'on' : '', c.icon + ' ' + c.label); b.type = 'button';
      b.addEventListener('click', function () {
        cmp.type = c.id;
        var t = $('#cTitle');
        if (c.title && (!t.value.trim() || titleAuto)) { t.value = c.title; titleAuto = true; }
        drawKinds(); updateMiniPin();
      });
      box.appendChild(b);
    });
  }
  function drawWho() {
    var who = $('#cWho'); who.innerHTML = '';
    live().forEach(function (p) {
      var b = el('button', p.id === cmp.to ? 'on' : '', p.id === cfg.me ? 'ME' : p.name.toUpperCase()); b.type = 'button';
      b.addEventListener('click', function () { cmp.to = p.id; drawWho(); });
      who.appendChild(b);
    });
    var tp = Core.personById(cfg.people, cmp.to), hint = $('#cWhoHint');
    var miss = waOn() && !!tp && tp.id !== cfg.me && !Core.digits(tp.phone);
    hint.classList.toggle('hidden', !miss);
    if (miss) hint.textContent = 'No WhatsApp number for ' + tp.name + ' yet. Tap to add it.';
  }
  $('#cWhoHint').addEventListener('click', function () { openFamily(cmp.to); });
  function drawHearts() {
    var box = $('#cHearts'); box.innerHTML = '';
    for (var i = 1; i <= 5; i++) {
      (function (n) {
        var b = el('button', n <= cmp.stars ? 'on' : '', '\u2665'); b.type = 'button';
        b.addEventListener('click', function () { cmp.stars = n; drawHearts(); });
        box.appendChild(b);
      })(i);
    }
    $('#cHeartTxt').textContent = HEART_TEXT[cmp.stars];
  }
  function openCompose() {
    var others = live().filter(function (p) { return p.id !== cfg.me; });
    cmp = { to: (lastTo && live().some(function (p) { return p.id === lastTo; })) ? lastTo : (others[0] || live()[0]).id, type: 'other', stars: 3, lat: null, lng: null };
    titleAuto = false; placeAuto = false;
    ['#cTitle', '#cNotes', '#cPlace', '#cDue', '#cAmt', '#cNote'].forEach(function (s) { $(s).value = ''; });
    $('#cMode').value = 'confirm';
    $('#cErr').textContent = ''; $('#cLocName').textContent = 'No place chosen yet'; $('#cLocSub').textContent = 'Search for it, use your location, or pick it on the map.';
    $('#cLocMini').classList.add('hidden');
    var s = $('#cSend'); s.disabled = false; s.textContent = 'SEND MISSION';
    drawWho(); drawKinds(); drawHearts();
    closeSheet(); hideResults();
    $('#compose').classList.remove('hidden');
    $('#cBody').scrollTop = 0;
  }
  function closeCompose() { $('#compose').classList.add('hidden'); $('#picker').classList.add('hidden'); }

  function updateMiniPin() {
    if (miniMarker && cmp && cmp.lat != null) miniMarker.setIcon(pinIcon({ status: 'new', type: cmp.type }, false));
  }
  function showMini() {
    $('#cLocMini').classList.remove('hidden');
    if (!miniMap) {
      miniMap = L.map('cLocMiniMap', { zoomControl: false, attributionControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false });
      addTiles(miniMap);
    }
    setTimeout(function () {
      miniMap.invalidateSize();
      miniMap.setView([cmp.lat, cmp.lng], 16, { animate: false });
      var icon = pinIcon({ status: 'new', type: cmp.type }, false);
      if (miniMarker) { miniMarker.setLatLng([cmp.lat, cmp.lng]); miniMarker.setIcon(icon); }
      else miniMarker = L.marker([cmp.lat, cmp.lng], { icon: icon, interactive: false }).addTo(miniMap);
    }, 40);
  }
  function setLocation(lat, lng, title, sub) {
    cmp.lat = lat; cmp.lng = lng;
    $('#cLocName').textContent = title || ('Pin at ' + lat.toFixed(4) + ', ' + lng.toFixed(4));
    $('#cLocSub').textContent = sub || (title ? '' : 'Tap the map to fine tune it');
    var pl = $('#cPlace');
    if (title && (!pl.value.trim() || placeAuto)) { pl.value = title; placeAuto = true; }
    $('#cErr').textContent = '';
    showMini();
  }

  $('#newBtn').addEventListener('click', openCompose);
  $('#cX').addEventListener('click', closeCompose);
  $('#cTitle').addEventListener('input', function () { titleAuto = false; });
  $('#cPlace').addEventListener('input', function () { placeAuto = false; });
  $('#cAmtQuick').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var v = Number(b.dataset.v), a = $('#cAmt'); a.value = (Number(a.value) === v) ? '' : v;
  });
  $('#cSearch').addEventListener('click', function () { openPicker(true); });
  $('#cPick').addEventListener('click', function () { openPicker(false); });
  $('#cLocTap').addEventListener('click', function () { openPicker(false); });
  $('#cMe').addEventListener('click', function () {
    toast('Finding you...', 'ok', 1500);
    getPos(async function (lat, lng) {
      setLocation(lat, lng, 'My location', '');
      var r = await reversePlace(lat, lng);
      if (r && cmp && cmp.lat === lat) setLocation(lat, lng, r.title, r.sub);
    }, function () { toast('Could not get your location. Allow location for this app.', 'warn'); });
  });

  async function sendMission() {
    var err = $('#cErr'), title = $('#cTitle').value.trim();
    if (!cmp.to) { err.textContent = 'Choose who it is for.'; return; }
    if (!title) { err.textContent = 'Write what needs doing.'; $('#cTitle').focus(); return; }
    if (cmp.lat == null) { err.textContent = 'Choose a place first.'; return; }
    err.textContent = '';
    var btn = $('#cSend'); btn.disabled = true; btn.textContent = 'SENDING...';
    var m = Core.makeMission({
      title: title, place: $('#cPlace').value, due: $('#cDue').value, notes: $('#cNotes').value,
      rewardAmt: $('#cAmt').value, rewardNote: $('#cNote').value,
      stars: cmp.stars, lat: cmp.lat, lng: cmp.lng, by: cfg.me, to: cmp.to, completion: $('#cMode').value
    });
    m.type = cmp.type;
    try { await api.put(m); }
    catch (e) { toast('Could not save the mission: ' + e.message, 'err', 7000); btn.disabled = false; btn.textContent = 'SEND MISSION'; return; }
    lastTo = cmp.to;
    missions.push(m); if (prevStatus) prevStatus[m.id] = stKey(m);
    if (view === 'mine' && m.to !== cfg.me) { view = 'by'; syncChips(); }
    closeCompose();
    selectMission(m.id);
    if (m.to === cfg.me) { toast('Mission saved for you', 'ok'); return; }
    if (!cfg.wa.phoneId || !cfg.wa.token) { toast('Saved. ' + nm(m.to) + ' will see it in the app.', 'ok', 5000); return; }
    try { await Core.sendWhatsApp(cfg, m); toast('Sent to ' + nm(m.to) + ' on WhatsApp', 'ok'); vibrate(60); }
    catch (e) { toast('Saved on the board, but WhatsApp failed: ' + Core.friendlyWaError(e) + ' Open the pin and tap RESEND.', 'warn', 9000); }
  }
  $('#cSend').addEventListener('click', sendMission);

  // ---------- map picker (full screen, crosshair pin in the middle) ----------
  var pk = null, pkTimer = null, pkSeq = 0, pkLabel = null;
  function openPicker(focusSearch) {
    $('#picker').classList.remove('hidden'); $('#pkResults').classList.add('hidden');
    if (!pk) {
      pk = L.map('pkMap', { zoomControl: false, attributionControl: true });
      addTiles(pk);
      pk.on('moveend', onPkMove);
    }
    var s;
    if (cmp && cmp.lat != null) s = [cmp.lat, cmp.lng, 17];
    else if (meMarker) { var p = meMarker.getLatLng(); s = [p.lat, p.lng, 16]; }
    else if (map) { var c = map.getCenter(); s = [c.lat, c.lng, Math.max(map.getZoom(), 14)]; }
    else s = [DEFAULT_VIEW[0], DEFAULT_VIEW[1], 14];
    $('#pkQ').value = '';
    setTimeout(function () {
      pk.invalidateSize(); pk.setView([s[0], s[1]], s[2], { animate: false }); onPkMove();
      if (focusSearch) $('#pkQ').focus();
    }, 60);
  }
  function onPkMove() {
    pkLabel = null;
    $('#pkName').textContent = 'Finding the address...'; $('#pkSub').textContent = '';
    clearTimeout(pkTimer);
    var seq = ++pkSeq, c = pk.getCenter();
    pkTimer = setTimeout(async function () {
      var r = await reversePlace(c.lat, c.lng);
      if (seq !== pkSeq) return;
      pkLabel = r;
      $('#pkName').textContent = r && r.title ? r.title : 'Pinned spot';
      $('#pkSub').textContent = r && r.sub ? r.sub : c.lat.toFixed(5) + ', ' + c.lng.toFixed(5);
    }, 600);
  }
  $('#pkBack').addEventListener('click', function () { $('#picker').classList.add('hidden'); });
  $('#pkMe').addEventListener('click', function () {
    toast('Finding you...', 'ok', 1500);
    getPos(function (lat, lng) { pk.setView([lat, lng], 17, { animate: false }); }, function () { toast('Could not get your location. Allow location for this app.', 'warn'); });
  });
  $('#pkForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var q = $('#pkQ').value.trim(); if (!q) return;
    var box = $('#pkResults'); box.classList.add('hidden'); toast('Searching...', 'ok', 1500);
    try {
      var list = await searchPlaces(q, pk.getCenter());
      if (!list.length) { toast('No place found for "' + q + '". Try a landmark or area name.', 'warn'); return; }
      $('#toast').classList.add('hidden');
      showResults(box, list, function (r) { pk.setView([r.lat, r.lon], 17, { animate: false }); });
    } catch (err) { toast('Search failed: ' + err.message, 'err', 8000); }
  });
  $('#pkOk').addEventListener('click', function () {
    var c = pk.getCenter();
    setLocation(c.lat, c.lng, pkLabel && pkLabel.title, pkLabel && pkLabel.sub);
    $('#picker').classList.add('hidden');
  });

  // ---------- family (names, numbers, colours; shared through the database) ----------
  var FCOLORS = PCOLORS.concat(['#ff9a5c', '#b8f06b']);
  var draft = [];
  function rosterUrl() { return cfg.dbUrl.replace(/\/+$/, '') + '/families/' + encodeURIComponent(cfg.code) + '/roster.json'; }
  async function pushRoster() {
    var body = { at: cfg.rosterAt, people: cloneP(cfg.people) };
    var res = await fetch(rosterUrl(), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error('Database error ' + res.status);
  }
  async function syncRoster() {
    if (!api || !cfg.code) return;
    try {
      var res = await fetch(rosterUrl());
      if (!res.ok) return;
      var r = await res.json();
      if (!r || !Array.isArray(r.people) || !r.at || r.at <= (cfg.rosterAt || 0)) return;
      if (!$('#family').classList.contains('hidden')) return;
      var ppl = cloneP(r.people).filter(function (p) { return p.id && p.name; });
      if (!ppl.some(function (p) { return p.id === cfg.me && !p.gone; })) return;
      cfg.people = ppl; cfg.rosterAt = r.at; saveCfg();
      $('#roleTag').textContent = nm(cfg.me).toUpperCase();
      render(); toast('Family list updated', 'ok', 2500);
    } catch (e) { /* best effort */ }
  }
  function initial(p) { return (p.name || '?').trim().charAt(0).toUpperCase() || '?'; }
  function drawFamily() {
    var box = $('#fmBody'); box.innerHTML = '';
    draft.forEach(function (p, i) {
      if (p.gone) return;
      var def = PCOLORS[i % PCOLORS.length];
      var card = el('div', 'fm-card'), top = el('div', 'fm-top');
      var av = el('div', 'fm-av', initial(p)); av.style.background = p.color || def; top.appendChild(av);
      var ni = document.createElement('input'); ni.maxLength = 20; ni.placeholder = 'Name'; ni.value = p.name; ni.autocomplete = 'off';
      ni.addEventListener('input', function () { p.name = ni.value; av.textContent = initial(p); });
      top.appendChild(ni);
      if (p.id === cfg.me) top.appendChild(el('span', 'fm-you', 'YOU'));
      else {
        var rm = el('button', 'fm-rm', '\u2715'); rm.type = 'button'; rm.setAttribute('aria-label', 'Remove ' + (p.name || 'member'));
        rm.addEventListener('click', function () {
          if (!window.confirm('Remove ' + (p.name || 'this member') + ' from the family? Their old missions stay on the board.')) return;
          if (p.isNew) draft.splice(draft.indexOf(p), 1); else p.gone = true;
          drawFamily();
        });
        top.appendChild(rm);
      }
      card.appendChild(top);
      var ph = document.createElement('input'); ph.type = 'tel'; ph.inputMode = 'tel'; ph.autocomplete = 'off'; ph.dataset.id = p.id;
      ph.placeholder = 'WhatsApp number, e.g. 94009 94380'; ph.value = Core.formatPhone(p.phone);
      var hint = el('div', 'fm-hint');
      var showHint = function () {
        var d = Core.digits(p.phone), ok = Core.phoneOk(p.phone);
        hint.className = 'fm-hint' + (!d ? ' warn' : (ok ? '' : ' bad')); ph.classList.toggle('bad', !!d && !ok);
        hint.textContent = !d ? (waOn() ? 'No number yet. Add one so ' + (p.name.trim() || 'they') + ' gets WhatsApp alerts.' : 'Optional: a number is only needed for WhatsApp alerts.')
          : (ok ? 'WhatsApp alerts go to ' + Core.formatPhone(p.phone) : 'This number looks wrong. Include the country code, e.g. +91.');
      };
      ph.addEventListener('input', function () { p.phone = Core.normalizePhone(ph.value); if (Core.phoneOk(p.phone)) showHint(); });
      ph.addEventListener('blur', function () { p.phone = Core.normalizePhone(ph.value); ph.value = Core.formatPhone(p.phone); showHint(); });
      showHint();
      card.appendChild(ph); card.appendChild(hint);
      var sw = el('div', 'fm-sw');
      FCOLORS.forEach(function (c) {
        var b = el('button', (p.color || def) === c ? 'on' : ''); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', 'Colour ' + c);
        b.addEventListener('click', function () { p.color = c; drawFamily(); });
        sw.appendChild(b);
      });
      card.appendChild(sw);
      box.appendChild(card);
    });
  }
  function openFamily(focusId) {
    draft = cloneP(cfg.people);
    drawFamily(); $('#fmErr').textContent = '';
    closeSheet(); closeList(); hideResults();
    $('#family').classList.remove('hidden'); $('#fmBody').scrollTop = 0;
    if (typeof focusId === 'string') {
      var t = document.querySelector('#fmBody input[type=tel][data-id="' + focusId + '"]');
      if (t) { try { t.scrollIntoView({ block: 'center' }); t.focus(); } catch (e) { /* ignore */ } }
    }
  }
  function closeFamily() { $('#family').classList.add('hidden'); }
  $('#btnFamily').addEventListener('click', function () { openFamily(); });
  $('#fmX').addEventListener('click', closeFamily);
  $('#fmAdd').addEventListener('click', function () {
    if (draft.filter(function (p) { return !p.gone; }).length >= 8) { $('#fmErr').textContent = 'Eight members is the limit.'; return; }
    draft.push({ id: 'm' + Date.now().toString(36), name: '', phone: '', color: '', gone: false, isNew: true });
    drawFamily();
    var ins = document.querySelectorAll('#fmBody .fm-top input'); if (ins.length) ins[ins.length - 1].focus();
    $('#fmBody').scrollTop = $('#fmBody').scrollHeight;
  });
  $('#fmSave').addEventListener('click', async function () {
    var err = $('#fmErr'), seen = {}, i;
    var act = draft.filter(function (p) { return !p.gone; });
    for (i = 0; i < act.length; i++) {
      var n = act[i].name.trim();
      if (!n) { err.textContent = 'Every member needs a name.'; return; }
      if (seen[n.toLowerCase()]) { err.textContent = n + ' appears twice. Give each person a different name.'; return; }
      seen[n.toLowerCase()] = 1;
      act[i].phone = Core.normalizePhone(act[i].phone);
    }
    var bad = badPhone(act);
    if (bad) { err.textContent = phoneProblem(bad); return; }
    err.textContent = '';
    draft.forEach(function (p) { p.name = p.name.trim(); delete p.isNew; });
    cfg.people = cloneP(draft); cfg.rosterAt = Date.now(); saveCfg();
    $('#roleTag').textContent = nm(cfg.me).toUpperCase();
    closeFamily(); render();
    if (!$('#compose').classList.contains('hidden')) drawWho();
    try { await pushRoster(); toast('Family saved. Every phone gets it within seconds.', 'ok', 5000); }
    catch (e) { toast('Saved on this phone, but sharing failed: ' + e.message + '. Open Family and Save again.', 'warn', 8000); }
  });

  // ---------- app updates (GitHub Releases) ----------
  var BUILD = window.MB_BUILD || { code: 0, name: 'dev', repo: '' };
  var releases = [], pendingUpdate = null, autoBackedUp = false;
  var LS_CHECK = 'mb.lastcheck', LS_DISMISS = 'mb.dismissed';
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  async function fetchReleases() {
    if (!BUILD.repo) throw new Error('This is a development build, so updates are not set up.');
    var res = await fetch('https://api.github.com/repos/' + BUILD.repo + '/releases?per_page=30', { headers: { 'Accept': 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('Could not reach GitHub (' + res.status + ')');
    releases = Core.parseReleases(await res.json());
    return releases;
  }
  async function checkUpdates(manual) {
    try {
      await fetchReleases();
      pendingUpdate = Core.pickUpdate(releases, BUILD.code);
      lsSet(LS_CHECK, String(Date.now()));
      renderReleases(); showBanner(manual);
      if (manual) toast(pendingUpdate ? 'Update available: v' + pendingUpdate.code : 'You are on the latest version (v' + BUILD.code + ')', pendingUpdate ? 'warn' : 'ok');
    } catch (e) { if (manual) toast(e.message, 'err', 6000); }
  }
  function checkUpdatesMaybe() {
    if (BUILD.web) return;
    if (BUILD.repo && Date.now() - Number(lsGet(LS_CHECK) || 0) > 6 * 3600 * 1000) checkUpdates(false);
  }
  function showBanner(force) {
    var b = $('#updBanner');
    if (!pendingUpdate || (!force && Number(lsGet(LS_DISMISS) || 0) === pendingUpdate.code)) { b.classList.add('hidden'); return; }
    $('#updTitle').textContent = 'UPDATE AVAILABLE: v' + pendingUpdate.code;
    $('#updNotes').textContent = pendingUpdate.rollbackOf ? 'Rollback of v' + pendingUpdate.rollbackOf : (pendingUpdate.notes || 'Tap UPDATE to download');
    b.classList.remove('hidden');
  }
  var installing = false;
  async function installRelease(r) {
    var U = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Updater;
    if (!U) { toast('Downloading v' + r.code + '. When it finishes, open the file and tap Install.', 'ok', 9000); window.open(r.url, '_system'); return; }
    if (installing) return;
    installing = true;
    var h = null;
    try {
      toast('Downloading v' + r.code + '...', 'ok', 120000);
      try { h = await U.addListener('progress', function (e) { toast('Downloading v' + r.code + '  ' + e.pct + '%', 'ok', 120000); }); } catch (e) { /* progress is optional */ }
      await U.install({ url: r.url });
      toast('Downloaded. Tap INSTALL on the Android screen.', 'ok', 9000);
    } catch (e) {
      var msg = String((e && e.message) || e);
      if (msg.indexOf('NEEDS_PERMISSION') !== -1) toast('Android needs your OK first. Turn on "Allow from this source", come back, and tap UPDATE again.', 'warn', 12000);
      else { toast('In-app update failed (' + msg + '). Opening the download instead.', 'warn', 7000); window.open(r.url, '_system'); }
    } finally { installing = false; if (h && h.remove) { try { h.remove(); } catch (e) { /* ignore */ } } }
  }
  $('#updGo').addEventListener('click', function () { if (pendingUpdate) installRelease(pendingUpdate); });
  $('#updLater').addEventListener('click', function () { if (pendingUpdate) lsSet(LS_DISMISS, String(pendingUpdate.code)); $('#updBanner').classList.add('hidden'); });
  $('#chkUpd').addEventListener('click', function () { checkUpdates(true); });

  function renderVersion() {
    if (BUILD.web) { $('#verBox').classList.add('hidden'); return; }
    $('#verInfo').textContent = 'Installed: v' + BUILD.code + ' (' + BUILD.name + ')' + (BUILD.repo ? '' : '  \u00B7  development build');
    renderReleases();
  }
  function renderReleases() {
    var box = $('#relList'); box.innerHTML = '';
    if (!releases.length) return;
    releases.slice(0, 10).forEach(function (r) {
      var row = el('div', 'rel' + (r.code === BUILD.code ? ' cur' : ''));
      var t = el('div', 't');
      t.appendChild(el('b', null, 'v' + r.code + (r.rollbackOf ? '  (rollback of v' + r.rollbackOf + ')' : '')));
      var when = r.date ? new Date(r.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + '  \u00B7  ' : '';
      t.appendChild(el('span', 'meta', when + (r.notes || 'No notes')));
      row.appendChild(t);
      if (r.code > BUILD.code) { var b = el('button', 'go', 'INSTALL'); b.type = 'button'; b.addEventListener('click', function () { installRelease(r); }); row.appendChild(b); }
      else row.appendChild(el('span', 'tag', r.code === BUILD.code ? 'INSTALLED' : 'OLDER'));
      box.appendChild(row);
    });
    if (releases.some(function (r) { return r.code < BUILD.code; })) {
      box.appendChild(el('div', 'meta', 'To go back to an older version, run the Release workflow on GitHub and enter that version in "rollback_tag". It republishes the old code as a new update, which every phone installs normally.'));
    }
  }

  // ---------- backups (stored in Firebase next to the missions) ----------
  function labelBackup(k) {
    return k.replace(/^auto-/, 'Daily  ').replace(/^manual-/, 'Manual  ').replace(/^pre-/, 'Before restore  ')
      .replace(/(\d{13})/, function (ts) { return new Date(Number(ts)).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); });
  }
  async function refreshBackups() {
    var wrap = $('#bkBox'), box = $('#bkList');
    wrap.classList.toggle('hidden', !api);
    if (!api) return;
    box.innerHTML = '';
    try {
      var keys = (await api.listBackups()).reverse();
      if (!keys.length) { box.appendChild(el('div', 'meta', 'No backups yet.')); return; }
      keys.slice(0, 10).forEach(function (k) {
        var row = el('div', 'rel'); var t = el('div', 't'); t.appendChild(el('b', null, labelBackup(k))); row.appendChild(t);
        var b = el('button', 'ghostbtn', 'RESTORE'); b.type = 'button'; b.addEventListener('click', function () { restoreBackup(k); }); row.appendChild(b);
        box.appendChild(row);
      });
    } catch (e) { box.appendChild(el('div', 'meta', 'Could not load backups: ' + e.message)); }
  }
  async function backupNow() {
    try { await api.saveBackup('manual-' + Date.now(), missions); toast('Backed up ' + missions.length + ' missions', 'ok'); refreshBackups(); }
    catch (e) { toast('Backup failed: ' + e.message, 'err'); }
  }
  async function restoreBackup(key) {
    if (!window.confirm('Restore "' + labelBackup(key) + '"? This replaces ALL missions on every phone. A safety copy of the current board is saved first.')) return;
    try {
      var list = await api.loadBackup(key);
      await api.saveBackup('pre-' + Date.now(), missions);
      await api.replaceMissions(list);
      missions = list; prevStatus = null; render(); toast('Restored ' + list.length + ' missions', 'ok'); refreshBackups();
    } catch (e) { toast('Restore failed: ' + e.message, 'err', 7000); }
  }
  async function autoBackup() {
    if (autoBackedUp || !api || !missions.length) return;
    autoBackedUp = true;
    try {
      var key = Core.todayKey(), keys = await api.listBackups();
      if (keys.indexOf(key) === -1) { await api.saveBackup(key, missions); keys.push(key); }
      var del = Core.backupsToPrune(keys);
      for (var i = 0; i < del.length; i++) await api.deleteBackup(del[i]);
    } catch (e) { /* best effort */ }
  }
  $('#bkNow').addEventListener('click', backupNow);

  // ---------- welcome: start a new family / join with an invite ----------
  // The shared database all families live in. Each family only ever touches its own random family code.
  var SHARED_DB = 'https://family-mission-board-315e9-default-rtdb.firebaseio.com';
  var APK_LINK = 'https://github.com/jamestib35/mission-board/releases/latest';
  var WEB_LINK = 'https://jamestib35.github.io/mission-board/';
  function wcShow(id) {
    ['wcHome', 'wcCreate', 'wcJoinBox'].forEach(function (x) { $('#' + x).classList.toggle('hidden', x !== id); });
    $('#wcErr').textContent = '';
  }
  function showWelcome() {
    $('#setup').classList.add('hidden'); $('#main').classList.add('hidden'); $('#welcome').classList.remove('hidden');
    wcShow('wcHome');
  }
  function wcOtherInput() {
    var i = document.createElement('input'); i.maxLength = 20; i.autocomplete = 'off'; i.autocapitalize = 'words'; i.placeholder = 'Name'; i.spellcheck = false;
    $('#wcOthers').appendChild(i); return i;
  }
  $('#wcNew').addEventListener('click', function () {
    $('#wcOthers').innerHTML = ''; wcOtherInput(); wcOtherInput(); $('#wcMe').value = ''; wcShow('wcCreate'); $('#wcMe').focus();
  });
  $('#wcAddOther').addEventListener('click', function () {
    if ($('#wcOthers').children.length >= 7) { $('#wcErr').textContent = 'Eight people is the limit.'; return; }
    wcOtherInput().focus();
  });
  $('#wcJoin').addEventListener('click', function () { wcShow('wcJoinBox'); $('#wcWho').classList.add('hidden'); });
  $('#wcAdv').addEventListener('click', function () { $('#welcome').classList.add('hidden'); $('#setup').classList.remove('hidden'); fillSetup(); });
  document.querySelectorAll('.wcBack').forEach(function (b) { b.addEventListener('click', function () { wcShow('wcHome'); }); });

  $('#wcMake').addEventListener('click', async function () {
    var err = $('#wcErr'), btn = $('#wcMake');
    var me = $('#wcMe').value.trim(), key = $('#wcKey').value.trim();
    var others = [].map.call(document.querySelectorAll('#wcOthers input'), function (i) { return i.value.trim(); }).filter(Boolean);
    if (!me) { err.textContent = 'Type your name.'; return; }
    var names = [me].concat(others), seen = {};
    for (var k = 0; k < names.length; k++) {
      if (seen[names[k].toLowerCase()]) { err.textContent = names[k] + ' appears twice. Give each person a different name.'; return; }
      seen[names[k].toLowerCase()] = 1;
    }
    if (!key) { err.textContent = 'Type the creation key.'; return; }
    err.textContent = ''; btn.disabled = true; btn.textContent = 'CREATING...';
    var taken = [], people = names.map(function (n) { var id = Core.personId(n, taken); taken.push(id); return { id: id, name: n, phone: '', color: '', gone: false }; });
    var code = Core.randomCode(14), base = SHARED_DB + '/families/' + code;
    try {
      var r = await fetch(base + '/meta.json', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key, createdAt: Date.now() }) });
      if (r.status === 401 || r.status === 403) throw new Error('That creation key was not accepted. Check it with whoever shared the app.');
      if (!r.ok) throw new Error('Could not create the family (error ' + r.status + '). Check your internet and try again.');
      try { await fetch(base + '/meta/key.json', { method: 'DELETE' }); } catch (e) { /* the key is only needed once */ }
      cfg = { me: people[0].id, dbUrl: SHARED_DB, code: code, rosterAt: Date.now(), archiveDays: 1, wa: { phoneId: '', token: '', template: 'mission_assigned', lang: 'en' }, people: people };
      saveCfg();
      $('#welcome').classList.add('hidden');
      startMain();
      try { await pushRoster(); } catch (e) { /* retried when the family is saved */ }
      openFamily(); toast('Family created! Tap INVITE to send the join link to the others.', 'ok', 7000);
    } catch (e) { err.textContent = e.message; }
    btn.disabled = false; btn.textContent = 'CREATE MY FAMILY';
  });

  var wcPending = null;
  async function wcContinue() {
    var err = $('#wcErr'); err.textContent = '';
    var txt = $('#wcInv').value;
    if (txt.indexOf('MB2:') !== -1 && txt.indexOf('MB3:') === -1) {   // a full setup code from an older family: use the classic setup screen
      $('#fCode').value = txt; $('#welcome').classList.add('hidden'); $('#setup').classList.remove('hidden'); fillSetup(); $('#applyCode').click(); return;
    }
    var d;
    try { d = Core.decodeInvite(txt); } catch (e) { err.textContent = e.message; return; }
    var btn = $('#wcGo'); btn.disabled = true; btn.textContent = 'CHECKING...';
    try {
      var res = await fetch(d.dbUrl.replace(/\/+$/, '') + '/families/' + encodeURIComponent(d.code) + '/roster.json');
      if (!res.ok) throw new Error('Could not reach the family (error ' + res.status + ').');
      var r = await res.json();
      var ppl = r && Array.isArray(r.people) ? cloneP(r.people).filter(function (p) { return p.id && p.name && !p.gone; }) : [];
      if (!ppl.length) throw new Error('No family was found for that invite. Ask for a fresh one.');
      wcPending = { dbUrl: d.dbUrl, code: d.code, people: cloneP(r.people).filter(function (p) { return p.id && p.name; }), rosterAt: Number(r.at) || 0 };
      var seg = $('#wcSeg'); seg.innerHTML = '';
      ppl.forEach(function (p) {
        var b = el('button', '', p.name.toUpperCase()); b.type = 'button';
        b.addEventListener('click', function () {
          cfg = { me: p.id, dbUrl: wcPending.dbUrl, code: wcPending.code, rosterAt: wcPending.rosterAt, archiveDays: 1, wa: { phoneId: '', token: '', template: 'mission_assigned', lang: 'en' }, people: wcPending.people };
          saveCfg(); $('#welcome').classList.add('hidden'); startMain();
        });
        seg.appendChild(b);
      });
      $('#wcWho').classList.remove('hidden');
    } catch (e) { err.textContent = e.message; }
    btn.disabled = false; btn.textContent = 'CONTINUE';
  }
  $('#wcGo').addEventListener('click', wcContinue);

  // Invite: a message the family can paste into a phone. It carries only the family address, never WhatsApp keys or numbers.
  $('#fmInvite').addEventListener('click', async function () {
    if (!cfg.dbUrl || !cfg.code) { $('#fmErr').textContent = 'Finish the setup first.'; return; }
    var text = 'Join our family on SASANEEPRA (family mission board).\n\n1. iPhone: open ' + WEB_LINK + ' in Safari, tap Share, then Add to Home Screen.\n   Android: install the app from ' + APK_LINK + '\n2. Tap JOIN WITH AN INVITE and paste this whole message.\n\n' + Core.encodeInvite(cfg.dbUrl, cfg.code) + '\n\n(Keep this private: anyone with it can see our missions.)';
    try { if (navigator.share) { await navigator.share({ text: text }); return; } } catch (e) { /* cancelled: fall through to copy */ }
    try { await navigator.clipboard.writeText(text); toast('Invite copied. Paste it into WhatsApp.', 'ok'); }
    catch (e) { $('#fmErr').textContent = 'Could not copy the invite on this phone.'; }
  });

  // ---------- boot ----------
  if (cfg.me && !Core.validateConfig(cfg)) startMain();
  else if (!cfg.code && !cfg.dbUrl) showWelcome();
  else fillSetup();
  (function () {   // an invite link opened in a browser: #join=MB3:...
    var m = /[#&]join=([^&]+)/.exec(location.hash || '');
    if (m && !started) { showWelcome(); wcShow('wcJoinBox'); $('#wcInv').value = decodeURIComponent(m[1]); }
  })();
})();
