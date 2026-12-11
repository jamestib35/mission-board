/* Mission Board core logic: pure functions + small API clients.
   Works in the browser (global `Core`) and in Node (module.exports) so it can be unit tested. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STATUS = { NEW: 'new', ACCEPTED: 'accepted', DONE: 'done', CANCELLED: 'cancelled' };

  // Family roster. Phone numbers are NOT stored in the source (so the repo can be public); they arrive via the setup code.
  var DEFAULT_PEOPLE = [
    { id: 'sathish', name: 'Sathish', phone: '' },
    { id: 'saina', name: 'Saina', phone: '' },
    { id: 'neel', name: 'Neel', phone: '' },
    { id: 'pranav', name: 'Pranav', phone: '' }
  ];

  // Map areas the city bar jumps between. The built-in two are used until a family saves its own list.
  var DEFAULT_AREAS = [
    { key: 'blr', name: 'Bengaluru', lat: 12.9716, lng: 77.5946, zoom: 12 },
    { key: 'ktm', name: 'Kottayam', lat: 9.5916, lng: 76.5222, zoom: 13 }
  ];
  var CITIES = {};
  var MAX_AREAS = 12, MAX_PLACES = 30;
  function cleanAreas(list) {
    var out = [], seen = {};
    (Array.isArray(list) ? list : []).forEach(function (a) {
      if (!a || out.length >= MAX_AREAS) return;
      var lat = Number(a.lat), lng = Number(a.lng), name = String(a.name || '').trim().slice(0, 24);
      if (!name || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
      var key = String(a.key || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16);
      if (!key || seen[key]) return;
      seen[key] = 1;
      out.push({ key: key, name: name, lat: lat, lng: lng, zoom: Math.max(9, Math.min(17, Math.round(Number(a.zoom)) || 13)) });
    });
    return out;
  }
  function cleanPlaces(list) {
    var out = [], seen = {};
    (Array.isArray(list) ? list : []).forEach(function (a) {
      if (!a || out.length >= MAX_PLACES) return;
      var lat = Number(a.lat), lng = Number(a.lng), name = String(a.name || '').trim().slice(0, 30);
      if (!name || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
      var id = String(a.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20);
      if (!id || seen[id]) return;
      seen[id] = 1;
      out.push({ id: id, name: name, lat: lat, lng: lng });
    });
    return out;
  }
  // Makes the given areas the live set (the built-in two when the list is empty). Returns the list in use.
  function setAreas(list) {
    var c = cleanAreas(list);
    if (!c.length) c = cleanAreas(DEFAULT_AREAS);
    Object.keys(CITIES).forEach(function (k) { delete CITIES[k]; });
    c.forEach(function (a) { CITIES[a.key] = a; });
    return c;
  }
  function areaKey(name, taken) {
    var base = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 10) || 'area', k = base, n = 2;
    while (taken.indexOf(k) !== -1) k = base + n++;
    return k;
  }
  setAreas(null);
  function distKm(a, b) {
    var R = 6371, rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function nearestCity(lat, lng) {
    var best = { key: Object.keys(CITIES)[0], km: Infinity };
    Object.keys(CITIES).forEach(function (k) {
      var d = distKm({ lat: lat, lng: lng }, CITIES[k]);
      if (d < best.km) best = { key: k, km: d };
    });
    return best;
  }

  // action -> { from: [allowed current statuses], to: new status }
  var TRANSITIONS = {
    accept: { from: ['new'], to: 'accepted' },
    complete: { from: ['new', 'accepted'], to: 'done' },
    cancel: { from: ['new', 'accepted'], to: 'cancelled' },
    reopen: { from: ['done', 'cancelled'], to: 'new' }
  };

  function clonePeople(list) { return (list || DEFAULT_PEOPLE).map(function (p) { return { id: p.id, name: p.name, phone: p.phone || '' }; }); }
  function personById(people, id) { for (var i = 0; i < people.length; i++) if (people[i].id === id) return people[i]; return null; }
  function nameOf(people, id) { var p = personById(people, id); return p ? p.name : 'Someone'; }

  // Family admins (flag on the roster). A family with no admin yet lets everyone manage it until someone claims the role.
  function hasAdmin(people) { return (people || []).some(function (p) { return p.admin && !p.gone; }); }
  function isAdmin(people, id) { var p = personById(people || [], id); return !!(p && p.admin && !p.gone); }
  function canAdmin(people, id) { return !hasAdmin(people) || isAdmin(people, id); }

  function digits(n) { return String(n == null ? '' : n).replace(/[^\d]/g, ''); }
  // Tidy a typed phone number into +<country code><number>. A plain 10-digit Indian mobile gets +91; 0xxxxxxxxxx and 00xx forms are handled.
  function normalizePhone(raw) {
    var s = String(raw == null ? '' : raw).trim(), d = digits(s);
    if (!d) return '';
    if (d.indexOf('00') === 0) d = d.slice(2);
    else if (s.charAt(0) !== '+') {
      if (d.length === 11 && d.charAt(0) === '0') d = '91' + d.slice(1);
      else if (d.length === 10) d = '91' + d;
    }
    return '+' + d;
  }
  // A finished mission (cancelled, or done with nothing left to pay) is archived automatically once it has been
  // finished for `days` days. days = 0 means never. Nothing is deleted or written to the database: it is only hidden.
  function isArchived(m, days, now) {
    days = Number(days);
    if (!(days > 0)) return false;
    var finished = m.status === 'cancelled' || (m.status === 'done' && !(hasReward(m) && !m.paid));
    if (!finished) return false;
    return ((now || Date.now()) - (m.updatedAt || m.createdAt || 0)) >= days * 86400000;
  }
  function phoneOk(p) { var d = digits(p); return d.length >= 8 && d.length <= 15 && d.charAt(0) !== '0'; }
  function formatPhone(p) {
    var d = digits(p);
    if (!d) return '';
    if (d.length === 12 && d.indexOf('91') === 0) return '+91 ' + d.slice(2, 7) + ' ' + d.slice(7);
    return '+' + d;
  }

  // WhatsApp template parameters may not contain newlines, tabs or 4+ consecutive spaces, and may not be empty.
  function cleanParam(v, max) {
    max = max || 200;
    var s = (v == null ? '' : String(v)).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
    if (!s) s = '-';
    if (s.length > max) s = s.slice(0, max - 1) + '…';
    return s;
  }

  function starsText(n) {
    n = Math.max(1, Math.min(5, parseInt(n, 10) || 1));
    return '★'.repeat(n) + '☆'.repeat(5 - n);
  }

  function formatDue(due) {
    if (!due) return 'Anytime';
    var d = new Date(due);
    if (isNaN(d.getTime())) return 'Anytime';
    try {
      return d.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
    } catch (e) { return d.toString(); }
  }

  function newId() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  // Who can mark a mission complete: 'anyone' = receiver or sender; 'sender' = only the sender; 'confirm' = the receiver says "I'm done" and the sender confirms.
  var COMPLETION_MODES = ['anyone', 'sender', 'confirm'];
  function makeMission(o) {
    var now = Date.now();
    var title = cleanParam(o.title, 100);
    var out = {
      id: newId(),
      title: title === '-' ? 'Untitled mission' : title,
      notes: String(o.notes || '').slice(0, 500),
      lat: Number(o.lat), lng: Number(o.lng),
      place: String(o.place || '').slice(0, 120),
      stars: Math.max(1, Math.min(5, parseInt(o.stars, 10) || 1)),
      due: o.due || '',
      by: o.by, to: o.to,
      rewardAmt: Math.max(0, Math.min(100000, Math.round(Number(o.rewardAmt) || 0))),
      rewardNote: String(o.rewardNote || '').trim().slice(0, 80),
      completion: COMPLETION_MODES.indexOf(o.completion) !== -1 ? o.completion : 'anyone',
      paid: false,
      status: STATUS.NEW,
      createdAt: now, updatedAt: now
    };
    if (o.priv) out.priv = true;
    return out;
  }

  // A private mission is only shown to the person who sent it and the person it is for.
  function canSee(m, me) { return !m.priv || m.by === me || m.to === me; }

  // Notes between the sender and receiver of a mission, stored as push-ids under m.msgs so two phones never overwrite each other.
  function chatOf(m) {
    var o = (m && m.msgs) || {};
    return Object.keys(o).map(function (k) { var x = o[k] || {}; return { id: k, by: x.by, at: Number(x.at) || 0, t: String(x.t || '') }; })
      .filter(function (x) { return x.by && x.t; })
      .sort(function (a, b) { return a.at - b.at || (a.id < b.id ? -1 : 1); });
  }
  function cleanMsg(by, text) {
    var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 300);
    return t ? { by: by, at: Date.now(), t: t } : null;
  }

  // ---- incentives ----
  function hasReward(m) { return (m.rewardAmt || 0) > 0 || !!(m.rewardNote && m.rewardNote.trim()); }
  function rewardText(m) {
    var parts = [];
    if ((m.rewardAmt || 0) > 0) parts.push('₹' + m.rewardAmt);
    if (m.rewardNote && m.rewardNote.trim()) parts.push(m.rewardNote.trim());
    return parts.length ? parts.join(' + ') : '';
  }
  // Rewards count as earned once the mission is done. Only the creator marks them paid.
  function wallet(list, personId) {
    var w = { earned: 0, paid: 0, unpaid: 0, done: 0, rewards: 0, unpaidItems: [] };
    list.forEach(function (m) {
      if (m.to !== personId || m.status !== 'done') return;
      w.done++;
      if (!hasReward(m)) return;
      w.rewards++;
      w.earned += m.rewardAmt || 0;
      if (m.paid) w.paid += m.rewardAmt || 0;
      else { w.unpaid += m.rewardAmt || 0; w.unpaidItems.push(m); }
    });
    return w;
  }

  function transition(m, action) {
    var t = TRANSITIONS[action];
    if (!t) throw new Error('Unknown action: ' + action);
    if (t.from.indexOf(m.status) === -1) throw new Error('Cannot ' + action + ' a mission that is ' + m.status);
    var out = {}; for (var k in m) out[k] = m[k];
    out.status = t.to; out.updatedAt = Date.now();
    if (action === 'reopen') delete out.claimedAt;
    return out;
  }

  // Who may do what. Only the assignee can accept a mission; completing/reopening depends on the mission's completion mode (see above);
  // only the creator can cancel/delete/resend. In 'confirm' mode the assignee can claim "I'm done" and the creator confirms or sends it back.
  function can(m, me, action) {
    var mine = m.to === me, mineBy = m.by === me;
    switch (action) {
      case 'accept': return mine && TRANSITIONS.accept.from.indexOf(m.status) !== -1;
      case 'claim': return mine && !mineBy && m.completion === 'confirm' && !m.claimedAt && (m.status === 'new' || m.status === 'accepted');
      case 'unclaim': return mineBy && !!m.claimedAt && (m.status === 'new' || m.status === 'accepted');
      case 'complete': return (mineBy || (mine && (m.completion || 'anyone') === 'anyone')) && TRANSITIONS.complete.from.indexOf(m.status) !== -1;
      case 'reopen': return (mineBy || (mine && (m.completion || 'anyone') === 'anyone')) && TRANSITIONS.reopen.from.indexOf(m.status) !== -1;
      case 'cancel': return mineBy && TRANSITIONS.cancel.from.indexOf(m.status) !== -1;
      case 'resend': return mineBy && m.to !== me && (m.status === 'new' || m.status === 'accepted');
      case 'delete': return mineBy;
      case 'pay': return mineBy && m.status === 'done' && hasReward(m) && !m.paid;
      default: return false;
    }
  }

  function filterMissions(list, view, me) {
    if (view === 'mine') return list.filter(function (m) { return m.to === me; });
    if (view === 'by') return list.filter(function (m) { return m.by === me; });
    return list.filter(function (m) { return canSee(m, me); });
  }

  var ORDER = { new: 0, accepted: 1, done: 2, cancelled: 3 };
  function sortMissions(list) {
    return list.slice().sort(function (a, b) {
      if (ORDER[a.status] !== ORDER[b.status]) return ORDER[a.status] - ORDER[b.status];
      if (a.status === 'done' || a.status === 'cancelled') return b.updatedAt - a.updatedAt;
      if (b.stars !== a.stars) return b.stars - a.stars;
      var ad = a.due ? new Date(a.due).getTime() : Infinity, bd = b.due ? new Date(b.due).getTime() : Infinity;
      if (ad !== bd) return ad - bd;
      return a.createdAt - b.createdAt;
    });
  }

  function counts(list) {
    var c = { new: 0, accepted: 0, done: 0, cancelled: 0 };
    list.forEach(function (m) { if (c[m.status] != null) c[m.status]++; });
    c.open = c.new + c.accepted;
    return c;
  }

  // ---- setup code: one person builds it, everyone else pastes it ----
  function b64enc(str) {
    if (typeof Buffer !== 'undefined') return Buffer.from(str, 'utf8').toString('base64');
    return btoa(unescape(encodeURIComponent(str)));
  }
  function b64dec(str) {
    if (typeof Buffer !== 'undefined') return Buffer.from(str, 'base64').toString('utf8');
    return decodeURIComponent(escape(atob(str)));
  }
  function encodeSetup(cfg) {
    var pack = {
      d: cfg.dbUrl, c: cfg.code, p: cfg.wa.phoneId, t: cfg.wa.token, n: cfg.wa.template, l: cfg.wa.lang,
      u: cfg.people.map(function (p) { return p.name; }), w: cfg.people.map(function (p) { return p.phone; })
    };
    return 'MB2:' + b64enc(JSON.stringify(pack));
  }
  function decodeSetup(text) {
    var s = String(text || '').trim();
    var i = s.indexOf('MB2:');
    if (i === -1) throw new Error('That is not a Mission Board setup code');
    s = s.slice(i + 4).replace(/\s+/g, '');
    var p;
    try { p = JSON.parse(b64dec(s)); } catch (e) { throw new Error('Setup code is damaged. Copy it again in full.'); }
    var people = clonePeople();
    people.forEach(function (x, k) { if (p.u && p.u[k]) x.name = p.u[k]; if (p.w && p.w[k]) x.phone = p.w[k]; });
    return { dbUrl: p.d || '', code: p.c || '', wa: { phoneId: p.p || '', token: p.t || '', template: p.n || 'mission_assigned', lang: p.l || 'en' }, people: people };
  }

  // Invite code (MB3): just the database address and family code, so it is safe to send to relatives. It never carries WhatsApp keys.
  function encodeInvite(dbUrl, code) { return 'MB3:' + b64enc(JSON.stringify({ d: dbUrl, c: code })); }
  function decodeInvite(text) {
    var s = String(text || ''), i = s.indexOf('MB3:');
    if (i === -1) throw new Error('That is not a family invite');
    s = s.slice(i + 4).replace(/[^A-Za-z0-9+\/=_-][\s\S]*$/, '');
    var p;
    try { p = JSON.parse(b64dec(s)); } catch (e) { throw new Error('The invite is damaged. Copy the whole message again.'); }
    if (!p || !p.d || !p.c) throw new Error('The invite is incomplete. Copy the whole message again.');
    return { dbUrl: String(p.d), code: String(p.c) };
  }
  // A unique id for a new family member, from their name.
  function personId(name, taken) {
    var base = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'm', id = base, n = 2;
    while (taken.indexOf(id) !== -1) id = base + n++;
    return id;
  }

  function validateConfig(cfg) {
    if (!/^https:\/\/[^\s]+/.test(cfg.dbUrl || '')) return 'Database URL must start with https://';
    if (!cfg.code || cfg.code.length < 8) return 'Family code must be at least 8 characters';
    if (!/^[A-Za-z0-9_-]+$/.test(cfg.code)) return 'Family code can only use letters, numbers, - and _';
    if (!personById(cfg.people || [], cfg.me)) return 'Choose who you are';
    return '';
  }

  function randomCode(len) {
    len = len || 14;
    var chars = 'abcdefghjkmnpqrstuvwxyz23456789', out = '';
    var arr = new Uint32Array(len);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(arr);
    else for (var i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 4294967296);
    for (var j = 0; j < len; j++) out += chars[arr[j] % chars.length];
    return out;
  }

  // ---- WhatsApp Cloud API ----
  // Template body (8 text variables), submit exactly this text in Meta's template manager:
  //   New mission for {{1}} from {{2}}
  //   {{3}}
  //   Place: {{4}}
  //   Priority: {{5}}
  //   Due: {{6}}
  //   Reward: {{7}}
  //   Notes: {{8}}
  //   Open the Mission Board app to accept it.
  function buildTemplatePayload(cfg, m) {
    var to = personById(cfg.people, m.to);
    var params = [
      nameOf(cfg.people, m.to), nameOf(cfg.people, m.by), m.title, m.place || 'Pinned on map',
      starsText(m.stars), formatDue(m.due), rewardText(m) || 'None', m.notes
    ].map(function (x, i) { return { type: 'text', text: cleanParam(x, i === 7 ? 400 : 120) }; });
    return {
      messaging_product: 'whatsapp',
      to: digits(normalizePhone(to && to.phone)),
      type: 'template',
      template: { name: cfg.wa.template || 'mission_assigned', language: { code: cfg.wa.lang || 'en' }, components: [{ type: 'body', parameters: params }] }
    };
  }

  async function sendWhatsApp(cfg, m, f) {
    f = f || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    var wa = cfg.wa, person = personById(cfg.people, m.to);
    if (!wa.phoneId || !wa.token) throw new Error('WhatsApp is not set up on this phone. Paste the setup code in Settings.');
    if (!person || !digits(person.phone)) throw new Error('No WhatsApp number saved for ' + (person ? person.name : 'that person') + '.');
    var url = 'https://graph.facebook.com/v21.0/' + encodeURIComponent(wa.phoneId) + '/messages';
    var res = await f(url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + wa.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildTemplatePayload(cfg, m))
    });
    var body = {};
    try { body = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) {
      var e = body && body.error ? body.error : {};
      var err = new Error(e.message || ('WhatsApp error ' + res.status));
      err.code = e.code; err.sub = e.error_subcode;
      throw err;
    }
    return body;
  }

  function friendlyWaError(err) {
    var c = err && err.code, msg = (err && err.message) || 'unknown error';
    if (c === 190) return 'access token expired or invalid. Create a permanent token.';
    if (c === 131030) return 'that number is not on the allowed recipient list yet (add it in Meta API setup).';
    if (c === 132001) return 'template not found or not approved. Check the template name and language.';
    if (c === 132000) return 'template needs 8 text variables. Check the template body.';
    if (c === 131047) return 'outside the 24-hour window and no template was accepted.';
    if (c === 100) return 'Meta rejected the request (check phone number ID): ' + msg;
    return msg;
  }

  // ---- app updates (GitHub Releases) ----
  // Each release is tagged v<versionCode> and carries one .apk asset. A rollback release says "Rollback of v<N>" in its notes.
  function parseReleases(json) {
    var out = [];
    (json || []).forEach(function (r) {
      if (!r || r.draft) return;
      var m = /^v(\d+)$/.exec(r.tag_name || ''); if (!m) return;
      var apk = (r.assets || []).filter(function (a) { return /\.apk$/i.test(a.name || ''); })[0]; if (!apk) return;
      var body = String(r.body || ''), rb = /rollback of v(\d+)/i.exec(body);
      out.push({ code: Number(m[1]), tag: r.tag_name, name: r.name || r.tag_name, notes: body.replace(/\s+/g, ' ').trim().slice(0, 220),
        url: apk.browser_download_url, size: apk.size || 0, date: r.published_at || '', rollbackOf: rb ? Number(rb[1]) : 0, prerelease: !!r.prerelease });
    });
    return out.sort(function (a, b) { return b.code - a.code; });
  }
  function pickUpdate(releases, current) {
    var c = releases.filter(function (r) { return !r.prerelease && r.code > current; });
    return c.length ? c[0] : null;
  }

  // ---- backups: which snapshot keys to delete (keep 7 daily 'auto-' and 3 safety 'pre-' snapshots; manual ones are never pruned) ----
  function backupsToPrune(keys) {
    var limits = { 'auto-': 7, 'pre-': 3 }, del = [];
    Object.keys(limits).forEach(function (pre) {
      var mine = keys.filter(function (k) { return k.indexOf(pre) === 0; }).sort();
      if (mine.length > limits[pre]) del = del.concat(mine.slice(0, mine.length - limits[pre]));
    });
    return del;
  }
  function todayKey(d) {
    d = d || new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return 'auto-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // ---- Firebase Realtime Database over REST ----
  function makeApi(cfg, f) {
    f = f || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    var root = cfg.dbUrl.replace(/\/+$/, '') + '/families/' + encodeURIComponent(cfg.code);
    var base = root + '/missions';
    var H = { 'Content-Type': 'application/json' };
    async function ok(res) {
      if (!res.ok) {
        var hint = res.status === 401 || res.status === 403 ? ' (check the database rules)' : '';
        throw new Error('Database error ' + res.status + hint);
      }
      return res;
    }
    return {
      async list() {
        var res = await ok(await f(base + '.json'));
        var d = await res.json();
        return d ? Object.keys(d).map(function (k) { return d[k]; }).filter(Boolean) : [];
      },
      async addMsg(id, msg) { var r = await ok(await f(base + '/' + id + '/msgs.json', { method: 'POST', headers: H, body: JSON.stringify(msg) })); var d = await r.json(); return d && d.name; },
      async loadMap() { var d = await (await ok(await f(root + '/map.json'))).json(); return d && typeof d === 'object' ? d : null; },
      async saveMap(o) { await ok(await f(root + '/map.json', { method: 'PUT', headers: H, body: JSON.stringify(o) })); },
      async wipeFamily() { await ok(await f(root + '.json', { method: 'DELETE' })); },
      async put(m) { await ok(await f(base + '/' + m.id + '.json', { method: 'PUT', headers: H, body: JSON.stringify(m) })); return m; },
      async patch(id, p) { await ok(await f(base + '/' + id + '.json', { method: 'PATCH', headers: H, body: JSON.stringify(p) })); return p; },
      async remove(id) { await ok(await f(base + '/' + id + '.json', { method: 'DELETE' })); },
      // backups live next to the missions: /families/<code>/backups/<key>
      async listBackups() { var d = await (await ok(await f(root + '/backups.json?shallow=true'))).json(); return d ? Object.keys(d).sort() : []; },
      async saveBackup(key, list) {
        var o = {}; list.forEach(function (m) { o[m.id] = m; });
        await ok(await f(root + '/backups/' + encodeURIComponent(key) + '.json', { method: 'PUT', headers: H, body: JSON.stringify({ at: Date.now(), count: list.length, missions: o }) }));
      },
      async loadBackup(key) {
        var d = await (await ok(await f(root + '/backups/' + encodeURIComponent(key) + '.json'))).json();
        return d && d.missions ? Object.keys(d.missions).map(function (k) { return d.missions[k]; }) : [];
      },
      async deleteBackup(key) { await ok(await f(root + '/backups/' + encodeURIComponent(key) + '.json', { method: 'DELETE' })); },
      async replaceMissions(list) {
        var o = {}; list.forEach(function (m) { o[m.id] = m; });
        await ok(await f(base + '.json', { method: 'PUT', headers: H, body: JSON.stringify(list.length ? o : null) }));
      }
    };
  }

  return {
    STATUS: STATUS, DEFAULT_PEOPLE: DEFAULT_PEOPLE, hasAdmin: hasAdmin, isAdmin: isAdmin, canAdmin: canAdmin, CITIES: CITIES, DEFAULT_AREAS: DEFAULT_AREAS, MAX_AREAS: MAX_AREAS, MAX_PLACES: MAX_PLACES, cleanAreas: cleanAreas, cleanPlaces: cleanPlaces, setAreas: setAreas, areaKey: areaKey, canSee: canSee, chatOf: chatOf, cleanMsg: cleanMsg, distKm: distKm, nearestCity: nearestCity, clonePeople: clonePeople, personById: personById, nameOf: nameOf,
    digits: digits, normalizePhone: normalizePhone, isArchived: isArchived, phoneOk: phoneOk, formatPhone: formatPhone, cleanParam: cleanParam, starsText: starsText, formatDue: formatDue,
    makeMission: makeMission, hasReward: hasReward, rewardText: rewardText, wallet: wallet, transition: transition, can: can, filterMissions: filterMissions, sortMissions: sortMissions, counts: counts,
    encodeSetup: encodeSetup, decodeSetup: decodeSetup, encodeInvite: encodeInvite, decodeInvite: decodeInvite, personId: personId, validateConfig: validateConfig, randomCode: randomCode,
    parseReleases: parseReleases, pickUpdate: pickUpdate, backupsToPrune: backupsToPrune, todayKey: todayKey,
    buildTemplatePayload: buildTemplatePayload, sendWhatsApp: sendWhatsApp, friendlyWaError: friendlyWaError, makeApi: makeApi
  };
});
