(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var LS_KEY = 'mb.cfg.v2';
  var DEFAULT_VIEW = [12.9716, 77.5946, 12]; // Bengaluru; replaced by your location when available
  var POLL_MS = 8000;
  var RUPEE = '₹';

  var cfg = loadCfg();
  var view = 'mine';           // 'mine' | 'by' | 'all'
  var listMode = 'list';       // 'list' | 'wallet'
  var api = null, map = null, tempMarker = null, meMarker = null, pollTimer = null, toastTimer = null;
  var markers = {}, missions = [], prevStatus = null, selectedId = null, fitted = false, lastTo = '', activeCity = 'blr';

  // ---------- helpers ----------
  function loadCfg() {
    var base = { me: '', dbUrl: '', code: '', wa: { phoneId: '', token: '', template: 'mission_assigned', lang: 'en' }, people: Core.clonePeople() };
    try {
      var c = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (c) {
        base.me = c.me || ''; base.dbUrl = c.dbUrl || ''; base.code = c.code || '';
        if (c.wa) base.wa = { phoneId: c.wa.phoneId || '', token: c.wa.token || '', template: c.wa.template || 'mission_assigned', lang: c.wa.lang || 'en' };
        if (c.people && c.people.length === base.people.length) base.people = Core.clonePeople(c.people);
      }
    } catch (e) { /* ignore */ }
    return base;
  }
  function saveCfg() { try { localStorage.setItem(LS_KEY, JSON.stringify(cfg)); } catch (e) { /* ignore */ } }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function starsEl(n) {
    var s = el('span', 'stars');
    s.appendChild(document.createTextNode('★'.repeat(n)));
    s.appendChild(el('i', null, '★'.repeat(5 - n)));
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
  function syncOverlay() { document.body.classList.toggle('sheet-open', !$('#sheet').classList.contains('hidden') || !$('#list').classList.contains('hidden')); }
  function visible() { return Core.filterMissions(missions, view, cfg.me); }

  // ---------- setup screen ----------
  function buildPeopleUI() {
    var seg = $('#meSeg'); seg.innerHTML = '';
    cfg.people.forEach(function (p) {
      var b = el('button', p.id === cfg.me ? 'on' : '', p.name.toUpperCase()); b.type = 'button'; b.dataset.id = p.id;
      b.addEventListener('click', function () { cfg.me = p.id; buildMeSeg(); });
      seg.appendChild(b);
    });
    var nb = $('#numbers'); nb.innerHTML = '';
    cfg.people.forEach(function (p) {
      var l = el('label', null, p.name); var i = document.createElement('input');
      i.type = 'tel'; i.inputMode = 'tel'; i.value = p.phone || ''; i.dataset.id = p.id; i.autocomplete = 'off';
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
    renderVersion();
  }
  function readSetup() {
    var people = Core.clonePeople(cfg.people);
    document.querySelectorAll('#numbers input').forEach(function (i) {
      var p = Core.personById(people, i.dataset.id); if (p) p.phone = i.value.trim();
    });
    return {
      me: cfg.me, dbUrl: $('#fDb').value.trim(), code: $('#fFam').value.trim(), people: people,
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
      cfg.people = cfg.people.map(function (p, i) { return { id: p.id, name: d.people[i].name || p.name, phone: d.people[i].phone || p.phone }; });
      fillSetup();
      $('#setupErr').textContent = ''; toast('Setup code applied. Now pick who you are.', 'ok');
    } catch (e) { $('#setupErr').textContent = e.message; }
  });
  $('#shareCode').addEventListener('click', async function () {
    var c = readSetup(); c.me = c.me || c.people[0].id;
    var err = Core.validateConfig(c);
    if (err) { $('#setupErr').textContent = err; return; }
    var code = Core.encodeSetup(c);
    var text = 'Mission Board setup code (family only, keep private):\n' + code;
    try { if (navigator.share) { await navigator.share({ text: text }); return; } } catch (e) { /* cancelled: fall through to copy */ }
    try { await navigator.clipboard.writeText(code); toast('Setup code copied. Paste it into WhatsApp.', 'ok'); }
    catch (e) { $('#fCode').value = code; $('#setupErr').textContent = 'Copy the code from the box above.'; }
  });
  $('#startBtn').addEventListener('click', function () {
    var c = readSetup();
    var err = Core.validateConfig(c);
    if (err) { $('#setupErr').textContent = err; return; }
    cfg = c; saveCfg(); startMain();
  });

  // ---------- main screen ----------
  function startMain() {
    $('#setup').classList.add('hidden'); $('#main').classList.remove('hidden');
    $('#roleTag').textContent = nm(cfg.me).toUpperCase();
    api = Core.makeApi(cfg);
    initMap();
    prevStatus = null; missions = []; fitted = false; view = 'mine'; lastTo = '';
    syncChips(); syncCities(); clearMarkers(); closeSheet(); closeList(); render();
    poll(); startPolling(); showBanner(false); checkUpdatesMaybe();
  }

  function initMap() {
    if (map) { setTimeout(function () { map.invalidateSize(); }, 50); return; }
    map = L.map('map', { zoomControl: false, attributionControl: true }).setView([DEFAULT_VIEW[0], DEFAULT_VIEW[1]], DEFAULT_VIEW[2]);
    // CARTO needs a free key (stamped into version.js by the build). Without one, fall back to plain OpenStreetMap tiles.
    var mapKey = (window.MB_BUILD && window.MB_BUILD.mapKey) || '';
    if (mapKey) {
      var q = '?key=' + encodeURIComponent(mapKey);
      var attr = '&copy; OpenStreetMap contributors &copy; CARTO';
      L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager_nolabels/{z}/{x}/{y}.png' + q, { maxZoom: 19, attribution: attr }).addTo(map);
      L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}.png' + q, { maxZoom: 19, pane: 'shadowPane' }).addTo(map);
    } else {
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
    }
    map.on('click', onMapClick);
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

  function pinLabel(m) { return view === 'mine' ? String(m.stars) : nm(m.to).charAt(0).toUpperCase(); }
  function pinIcon(cls, label) {
    return L.divIcon({ className: 'pinwrap', html: '<div class="pin ' + cls + '"><span>' + label + '</span></div>', iconSize: [34, 34], iconAnchor: [8, 38] });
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

  function render() {
    var vis = visible(), c = Core.counts(vis);
    $('#cnt').textContent = c.open;
    $('#cntLabel').textContent = view === 'mine' ? 'OPEN FOR ME' : view === 'by' ? 'OPEN FROM ME' : 'OPEN MISSIONS';
    var ids = {};
    vis.forEach(function (m) {
      ids[m.id] = true;
      var icon = pinIcon(m.status, pinLabel(m));
      if (markers[m.id]) { markers[m.id].setIcon(icon); markers[m.id].setLatLng([m.lat, m.lng]); }
      else { markers[m.id] = L.marker([m.lat, m.lng], { icon: icon }).addTo(map).on('click', function (ev) { L.DomEvent.stopPropagation(ev); openDetail(m.id); }); }
    });
    Object.keys(markers).forEach(function (id) { if (!ids[id]) { map.removeLayer(markers[id]); delete markers[id]; } });
    if (selectedId && !$('#sheet').classList.contains('hidden') && !tempMarker) openDetail(selectedId, true);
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
      var fresh = [], updates = [];
      if (prevStatus !== null) {
        list.forEach(function (m) {
          if (prevStatus[m.id] == null) { if (m.to === cfg.me && m.by !== cfg.me && m.status === 'new') fresh.push(m); }
          else if (prevStatus[m.id] !== m.status && m.by === cfg.me && m.to !== cfg.me && (m.status === 'accepted' || m.status === 'done')) updates.push(m);
        });
      }
      var snap = {}; list.forEach(function (m) { snap[m.id] = m.status; }); prevStatus = snap;
      missions = list;
      render();
      autoBackup();
      if (!fitted && visible().length) { fitted = true; pickCityByMissions(); fitToMissions(); }
      if (fresh.length) {
        vibrate([200, 100, 200]);
        var f = fresh[0];
        toast('NEW MISSION from ' + nm(f.by) + ': ' + f.title + (Core.hasReward(f) ? '  🏆 ' + Core.rewardText(f) : '') + (fresh.length > 1 ? ' (+' + (fresh.length - 1) + ' more)' : ''), 'warn', 7000);
      } else if (updates.length) {
        var u = updates[0];
        vibrate(120);
        toast(nm(u.to) + (u.status === 'done' ? ' completed: ' : ' accepted: ') + u.title + (u.status === 'done' && Core.hasReward(u) ? '  🏆 reward to pay: ' + Core.rewardText(u) : ''), 'ok', 7000);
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

  // Keep the selected pin visible above the bottom sheet.
  function panAboveSheet(ll) {
    setTimeout(function () {
      var sh = $('#sheet'); if (!map || sh.classList.contains('hidden')) return;
      var pt = map.latLngToContainerPoint(ll);
      var targetY = Math.max(190, (window.innerHeight - sh.offsetHeight + 130) / 2);
      map.panBy([0, pt.y - targetY], { animate: true });
    }, 60);
  }

  // ---------- drop a pin + form ----------
  function onMapClick(ev) {
    if (!$('#list').classList.contains('hidden')) { closeList(); return; }
    if (!$('#sheet').classList.contains('hidden') && !tempMarker) { closeSheet(); return; }
    openForm(ev.latlng);
  }

  var formStars = 3, formTo = '';
  function openForm(latlng) {
    selectedId = null;
    if (tempMarker) map.removeLayer(tempMarker);
    tempMarker = L.marker(latlng, { icon: pinIcon('temp', '+') }).addTo(map);
    var sh = $('#sheet'); sh.innerHTML = ''; sh.classList.remove('hidden'); $('#hint').classList.add('hidden'); $('#listBtn').classList.add('hidden');

    var x = el('button', 'x', '✕'); x.type = 'button'; x.addEventListener('click', closeSheet);
    sh.appendChild(x);
    sh.appendChild(el('h2', null, 'New mission'));
    sh.appendChild(el('div', 'meta', 'Pin: ' + latlng.lat.toFixed(5) + ', ' + latlng.lng.toFixed(5)));

    var f = document.createElement('form');
    f.innerHTML =
      '<label>For</label><div class="who" id="mWho"></div>' +
      '<label>What needs doing<input id="mTitle" maxlength="100" placeholder="e.g. Pick up the parcel" required autocomplete="off"></label>' +
      '<label>Place name <small>(optional)</small><input id="mPlace" maxlength="120" placeholder="e.g. Koramangala post office" autocomplete="off"></label>' +
      '<label>Due <small>(optional)</small><input id="mDue" type="datetime-local"></label>' +
      '<label>Reward <small>(optional)</small></label>' +
      '<div class="row"><input id="mAmt" type="number" inputmode="numeric" min="0" max="100000" placeholder="' + RUPEE + ' amount"><input id="mNote" maxlength="80" placeholder="or a treat, e.g. ice cream"></div>' +
      '<div class="quick" id="mQuick"></div>' +
      '<label>Notes <small>(optional)</small><textarea id="mNotes" rows="2" maxlength="500"></textarea></label>' +
      '<label>Priority</label><div class="starpick" id="mStars"></div>' +
      '<div class="actions"><button type="submit" class="primary" id="mSend" style="margin-top:6px">SEND MISSION</button></div>';
    sh.appendChild(f);

    // who is it for
    var others = cfg.people.filter(function (p) { return p.id !== cfg.me; });
    formTo = (lastTo && Core.personById(cfg.people, lastTo)) ? lastTo : (others[0] || cfg.people[0]).id;
    var who = f.querySelector('#mWho');
    cfg.people.forEach(function (p) {
      var b = el('button', p.id === formTo ? 'on' : '', p.id === cfg.me ? 'ME' : p.name.toUpperCase()); b.type = 'button'; b.dataset.id = p.id;
      b.addEventListener('click', function () { formTo = p.id; who.querySelectorAll('button').forEach(function (bb) { bb.classList.toggle('on', bb.dataset.id === formTo); }); });
      who.appendChild(b);
    });

    // quick reward amounts
    var amt = f.querySelector('#mAmt');
    [20, 50, 100, 200].forEach(function (v) {
      var b = el('button', null, RUPEE + v); b.type = 'button';
      b.addEventListener('click', function () { amt.value = (Number(amt.value) === v) ? '' : v; });
      f.querySelector('#mQuick').appendChild(b);
    });

    formStars = 3;
    var sp = f.querySelector('#mStars');
    for (var i = 1; i <= 5; i++) {
      (function (n) {
        var b = el('button', n <= formStars ? 'on' : '', '★'); b.type = 'button'; b.dataset.n = n;
        b.addEventListener('click', function () {
          formStars = n;
          sp.querySelectorAll('button').forEach(function (bb) { bb.classList.toggle('on', Number(bb.dataset.n) <= n); });
        });
        sp.appendChild(b);
      })(i);
    }
    f.addEventListener('submit', function (e) { e.preventDefault(); submitForm(latlng, f); });
    panAboveSheet(latlng);
    setTimeout(function () { var t = f.querySelector('#mTitle'); if (t) t.focus(); }, 50);
  }

  async function submitForm(latlng, f) {
    var btn = f.querySelector('#mSend'); btn.disabled = true; btn.textContent = 'SENDING...';
    var m = Core.makeMission({
      title: f.querySelector('#mTitle').value, place: f.querySelector('#mPlace').value,
      due: f.querySelector('#mDue').value, notes: f.querySelector('#mNotes').value,
      rewardAmt: f.querySelector('#mAmt').value, rewardNote: f.querySelector('#mNote').value,
      stars: formStars, lat: latlng.lat, lng: latlng.lng, by: cfg.me, to: formTo
    });
    try { await api.put(m); }
    catch (e) { toast('Could not save the mission: ' + e.message, 'err', 7000); btn.disabled = false; btn.textContent = 'SEND MISSION'; return; }
    lastTo = formTo;
    missions.push(m); if (prevStatus) prevStatus[m.id] = m.status;
    if (view === 'mine' && m.to !== cfg.me) { view = 'by'; syncChips(); }
    closeSheet(); render();
    if (m.to === cfg.me) { toast('Mission saved for you', 'ok'); return; }
    try { await Core.sendWhatsApp(cfg, m); toast('Sent to ' + nm(m.to) + ' on WhatsApp', 'ok'); vibrate(60); }
    catch (e) { toast('Saved on the board, but WhatsApp failed: ' + Core.friendlyWaError(e) + ' Open the pin and tap RESEND.', 'warn', 9000); }
  }

  // ---------- detail sheet ----------
  function openDetail(id, keepScroll) {
    var m = missions.filter(function (x) { return x.id === id; })[0];
    if (!m) { closeSheet(); return; }
    selectedId = id;
    if (tempMarker) { map.removeLayer(tempMarker); tempMarker = null; }
    var sh = $('#sheet'), top = sh.scrollTop; sh.innerHTML = ''; sh.classList.remove('hidden'); $('#hint').classList.add('hidden'); $('#listBtn').classList.add('hidden'); closeList(true); syncOverlay();

    var x = el('button', 'x', '✕'); x.type = 'button'; x.addEventListener('click', closeSheet);
    sh.appendChild(x);
    sh.appendChild(el('h2', null, m.title));
    var line = el('div'); line.appendChild(el('span', 'badge ' + m.status, m.status)); line.appendChild(document.createTextNode(' ')); line.appendChild(starsEl(m.stars));
    sh.appendChild(line);
    sh.appendChild(el('div', 'meta', nm(m.by) + '  →  ' + nm(m.to)));
    if (m.place) sh.appendChild(el('div', 'meta', '📍 ' + m.place));
    sh.appendChild(el('div', 'meta', '⏰ ' + Core.formatDue(m.due)));
    if (Core.hasReward(m)) {
      var rw = el('div', 'reward');
      rw.appendChild(el('span', 'trophy', '🏆'));
      rw.appendChild(el('b', null, Core.rewardText(m)));
      var state = m.status === 'done' ? (m.paid ? 'PAID' : 'EARNED, NOT PAID YET') : m.status === 'cancelled' ? 'NOT EARNED' : 'ON COMPLETION';
      rw.appendChild(el('span', 'rstate ' + (m.paid ? 'paid' : m.status === 'done' ? 'earned' : ''), state));
      sh.appendChild(rw);
    }
    if (m.notes) sh.appendChild(el('div', 'notes', m.notes));

    var act = el('div', 'actions');
    function btn(label, cls, fn) { var b = el('button', cls, label); b.type = 'button'; b.addEventListener('click', function () { b.disabled = true; fn().finally(function () { b.disabled = false; }); }); act.appendChild(b); }
    if (Core.can(m, cfg.me, 'accept')) btn('ACCEPT', 'go', function () { return doAction(m, 'accept'); });
    if (Core.can(m, cfg.me, 'complete')) btn('COMPLETE', 'go', function () { return doAction(m, 'complete'); });
    if (Core.can(m, cfg.me, 'pay')) btn('MARK REWARD PAID', 'gold', function () { return doAction(m, 'pay'); });
    var nav = el('button', 'nav', 'NAVIGATE'); nav.type = 'button';
    nav.addEventListener('click', function () { window.open('https://www.google.com/maps/dir/?api=1&destination=' + m.lat + ',' + m.lng, '_system'); });
    act.appendChild(nav);
    if (Core.can(m, cfg.me, 'resend')) btn('RESEND WHATSAPP', 'nav', function () { return resend(m); });
    if (Core.can(m, cfg.me, 'reopen')) btn('REOPEN', 'nav', function () { return doAction(m, 'reopen'); });
    if (Core.can(m, cfg.me, 'cancel')) btn('CANCEL MISSION', 'danger', function () { return doAction(m, 'cancel'); });
    if (Core.can(m, cfg.me, 'delete')) btn('DELETE', 'danger', function () { return removeMission(m); });
    sh.appendChild(act);
    if (keepScroll) sh.scrollTop = top;
    if (!keepScroll) panAboveSheet([m.lat, m.lng]);
  }

  async function doAction(m, action) {
    try {
      var next, patch;
      if (action === 'pay') {
        if (!Core.can(m, cfg.me, 'pay')) throw new Error('Only ' + nm(m.by) + ' can mark this reward as paid');
        next = Object.assign({}, m, { paid: true, paidAt: Date.now(), updatedAt: Date.now() });
        patch = { paid: true, paidAt: next.paidAt, updatedAt: next.updatedAt };
      } else {
        next = Core.transition(m, action);
        patch = { status: next.status, updatedAt: next.updatedAt };
      }
      await api.patch(m.id, patch);
      missions = missions.map(function (x) { return x.id === m.id ? next : x; });
      if (prevStatus) prevStatus[m.id] = next.status;
      render();
      if (action === 'complete') { vibrate(80); toast('MISSION COMPLETE' + (Core.hasReward(m) ? '  🏆 You earned ' + Core.rewardText(m) : ''), 'ok', 6000); }
      if (action === 'pay') toast('Marked as paid', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  }
  async function resend(m) {
    try { await Core.sendWhatsApp(cfg, m); toast('Sent to ' + nm(m.to) + ' again', 'ok'); }
    catch (e) { toast('WhatsApp failed: ' + Core.friendlyWaError(e), 'warn', 8000); }
  }
  async function removeMission(m) {
    if (!window.confirm('Delete this mission for good?')) return;
    try { await api.remove(m.id); missions = missions.filter(function (x) { return x.id !== m.id; }); closeSheet(); render(); }
    catch (e) { toast(e.message, 'err'); }
  }

  function closeSheet() {
    $('#sheet').classList.add('hidden'); $('#sheet').innerHTML = '';
    if (tempMarker && map) { map.removeLayer(tempMarker); tempMarker = null; }
    selectedId = null;
    $('#listBtn').classList.remove('hidden');
    $('#hint').classList.remove('hidden');
    syncOverlay();
  }

  // ---------- list + rewards wallet ----------
  function renderList() { if (listMode === 'wallet') renderWallet(); else renderMissionList(); }

  function renderMissionList() {
    var box = $('#list'); box.innerHTML = '';
    var x = el('button', 'x', '✕'); x.type = 'button'; x.addEventListener('click', function () { closeList(); });
    box.appendChild(x);
    box.appendChild(el('h2', null, view === 'mine' ? 'For me' : view === 'by' ? 'From me' : 'All missions'));
    var list = Core.sortMissions(visible());
    if (!list.length) box.appendChild(el('div', 'empty', 'Nothing here yet. Tap the map to drop a mission.'));
    list.forEach(function (m) {
      var it = el('div', 'item');
      it.appendChild(el('span', 'badge ' + m.status, m.status));
      var t = el('div', 't'); t.appendChild(el('b', null, m.title));
      var sub = nm(m.by) + ' → ' + nm(m.to) + (Core.hasReward(m) ? '  🏆 ' + Core.rewardText(m) : '');
      t.appendChild(el('span', 'meta', sub));
      it.appendChild(t); it.appendChild(starsEl(m.stars));
      it.addEventListener('click', function () { map.setView([m.lat, m.lng], Math.max(map.getZoom(), 15), { animate: false }); openDetail(m.id); });
      box.appendChild(it);
    });
  }

  function stat(label, value, cls) {
    var s = el('div', 'stat ' + (cls || ''));
    s.appendChild(el('b', null, value)); s.appendChild(el('span', null, label));
    return s;
  }
  function renderWallet() {
    var box = $('#list'); box.innerHTML = '';
    var x = el('button', 'x', '✕'); x.type = 'button'; x.addEventListener('click', function () { closeList(); });
    box.appendChild(x);
    box.appendChild(el('h2', null, '🏆 Rewards'));
    box.appendChild(el('div', 'meta', 'Earned when a mission is completed. Whoever created the mission marks it paid.'));
    cfg.people.forEach(function (p) {
      var w = Core.wallet(missions, p.id);
      var card = el('div', 'wcard');
      var head = el('div', 'whead'); head.appendChild(el('b', null, p.name + (p.id === cfg.me ? ' (you)' : ''))); head.appendChild(el('span', 'meta', w.done + (w.done === 1 ? ' mission done' : ' missions done')));
      card.appendChild(head);
      var st = el('div', 'wstats');
      st.appendChild(stat('EARNED', RUPEE + w.earned)); st.appendChild(stat('TO PAY', RUPEE + w.unpaid, 'warn')); st.appendChild(stat('PAID', RUPEE + w.paid, 'ok'));
      card.appendChild(st);
      w.unpaidItems.forEach(function (m) {
        var r = el('div', 'wrow'); var t = el('div', 't');
        t.appendChild(el('b', null, m.title)); t.appendChild(el('span', 'meta', '🏆 ' + Core.rewardText(m) + '  ·  from ' + nm(m.by)));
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
    listMode = mode || 'list'; closeSheet(); renderList();
    $('#list').classList.remove('hidden'); $('#listBtn').classList.add('hidden'); $('#hint').classList.add('hidden'); syncOverlay();
  }
  function closeList(silent) {
    $('#list').classList.add('hidden'); syncOverlay();
    if (!silent && $('#sheet').classList.contains('hidden')) { $('#listBtn').classList.remove('hidden'); $('#hint').classList.remove('hidden'); }
  }
  $('#listBtn').addEventListener('click', function () { openList('list'); });

  // ---------- place search ----------
  function kmBetween(a, b, c, d) {
    var R = 6371, rad = Math.PI / 180, dLat = (c - a) * rad, dLon = (d - b) * rad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  async function fetchJson(url, ms) {
    var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, ms || 10000);
    try {
      var res = await fetch(url, { headers: { 'Accept': 'application/json' }, signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { clearTimeout(timer); }
  }
  async function findPlace(q) {
    var c = map.getCenter(), cityName = Core.CITIES[activeCity].name, errs = [], list = [];
    // 1) Photon (fast, built for apps), biased to where the map is looking
    try {
      var j = await fetchJson('https://photon.komoot.io/api/?limit=8&lang=en&lat=' + c.lat + '&lon=' + c.lng + '&q=' + encodeURIComponent(q + ' ' + cityName));
      (j.features || []).forEach(function (f) {
        if (f.properties && f.properties.countrycode && f.properties.countrycode !== 'IN') return;
        list.push({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] });
      });
    } catch (e) { errs.push('Photon: ' + e.message); }
    // 2) Nominatim as a backup
    if (!list.length) {
      try {
        var b = map.getBounds();
        var r = await fetchJson('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=in&viewbox=' + [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].join(',') + '&q=' + encodeURIComponent(q + ', ' + cityName));
        r.forEach(function (x) { list.push({ lat: Number(x.lat), lon: Number(x.lon) }); });
      } catch (e) { errs.push('Nominatim: ' + e.message); }
    }
    if (!list.length) { var err = new Error(errs.join(' | ')); err.noNet = errs.length >= 2; throw err; }
    // prefer the closest hit to the current map view
    list.sort(function (x, y) { return kmBetween(c.lat, c.lng, x.lat, x.lon) - kmBetween(c.lat, c.lng, y.lat, y.lon); });
    return list[0];
  }
  $('#searchBar').addEventListener('submit', async function (e) {
    e.preventDefault();
    var q = $('#q').value.trim(); if (!q) return;
    toast('Searching...', 'ok', 1500);
    try {
      var hit = await findPlace(q);
      map.setView([hit.lat, hit.lon], 17, { animate: false });
      toast('Tap the map to drop a pin here', 'ok', 3000);
    } catch (err) {
      if (err.noNet) toast('Search failed: ' + err.message, 'err', 8000);
      else toast('No place found for "' + q + '". Try a landmark or area name.', 'warn');
    }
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
    if (BUILD.repo && Date.now() - Number(lsGet(LS_CHECK) || 0) > 6 * 3600 * 1000) checkUpdates(false);
  }
  function showBanner(force) {
    var b = $('#updBanner');
    if (!pendingUpdate || (!force && Number(lsGet(LS_DISMISS) || 0) === pendingUpdate.code)) { b.classList.add('hidden'); return; }
    $('#updTitle').textContent = 'UPDATE AVAILABLE: v' + pendingUpdate.code;
    $('#updNotes').textContent = pendingUpdate.rollbackOf ? 'Rollback of v' + pendingUpdate.rollbackOf : (pendingUpdate.notes || 'Tap UPDATE to download');
    b.classList.remove('hidden');
  }
  function installRelease(r) {
    toast('Downloading v' + r.code + '. When it finishes, open the file and tap Install.', 'ok', 9000);
    window.open(r.url, '_system');
  }
  $('#updGo').addEventListener('click', function () { if (pendingUpdate) installRelease(pendingUpdate); });
  $('#updLater').addEventListener('click', function () { if (pendingUpdate) lsSet(LS_DISMISS, String(pendingUpdate.code)); $('#updBanner').classList.add('hidden'); });
  $('#chkUpd').addEventListener('click', function () { checkUpdates(true); });

  function renderVersion() {
    $('#verInfo').textContent = 'Installed: v' + BUILD.code + ' (' + BUILD.name + ')' + (BUILD.repo ? '' : '  ·  development build');
    renderReleases();
  }
  function renderReleases() {
    var box = $('#relList'); box.innerHTML = '';
    if (!releases.length) return;
    releases.slice(0, 10).forEach(function (r) {
      var row = el('div', 'rel' + (r.code === BUILD.code ? ' cur' : ''));
      var t = el('div', 't');
      t.appendChild(el('b', null, 'v' + r.code + (r.rollbackOf ? '  (rollback of v' + r.rollbackOf + ')' : '')));
      var when = r.date ? new Date(r.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + '  ·  ' : '';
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

  // ---------- boot ----------
  if (cfg.me && !Core.validateConfig(cfg)) startMain();
  else fillSetup();
})();
