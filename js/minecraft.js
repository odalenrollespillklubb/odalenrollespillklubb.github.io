/* Minecraft page (minecraft.html): the gate menu, three views, live status, players, a character sheet with a
 * 3D skin model built from CSS boxes, and the world map.
 * The server (ORK Core) writes status.json and players.json every 10 minutes; server_tools/web/push-stats.ps1 pushes
 * them, the player skins (skins/<hash>.png) and the map tiles to a GitHub Pages repo. No cookies; the language choice
 * is kept in localStorage. Views: #about, #join, #players, #player/<name>; no hash = the gate. */
(function () {
  'use strict';

  // ---------- settings ----------
  var DATA = 'https://tirco.github.io/ork-mc-data/';      // where push-stats.ps1 publishes (ends with /)
  var qs = new URLSearchParams(location.search);
  if (qs.get('data')) DATA = qs.get('data');               // ?data=/test/ for a local preview
  // the newest CurseForge profile zips ('' = the download buttons stay hidden), made by client_profiles/make_export.py
  // and make_editions.py and uploaded as a GitHub release of Tirco/ork-modpack (client_profiles/README.md)
  var PACK_VERSION = 'Alpha-0.21';
  var PACK_SIZE_MB = 43;
  var PROFILE_ZIP_HD = 'https://github.com/Tirco/ork-modpack/releases/download/alpha-0.21/ORK-HD-Alpha-0.21.zip';
  var PROFILE_ZIP_LITE = 'https://github.com/Tirco/ork-modpack/releases/download/alpha-0.21/ORK-Lite-Alpha-0.21.zip';
  var LAUNCH = '2027-01-01T12:00:00+01:00';                                         // fallback opening time if status.json has none, e.g. '2027-01-15T18:00:00+01:00'
  var OPEN_DAYS = 7;                                       // "the gates are open" shows this long after the opening
  var TZ = 'Europe/Oslo';
  var STALE_MIN = 25;                                      // a status older than this = server unavailable

  var page = document.body;
  var lang = /^(nb|en)$/.test(qs.get('lang') || '') ? qs.get('lang') : (localStorage.getItem('ork_mc_lang') || 'nb');
  var status = null, players = [], loadedPlayers = false, sortKey = 'level', view = 'gate', mapMeta = null, mapReady = false, mapClaims = null, mapVillages = null, mapRedraw = null;

  // ---------- small helpers ----------
  function t(nb, en) { return lang === 'nb' ? nb : en; }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function $(id) { return document.getElementById(id); }
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function fmtNum(n) { return Math.round(n || 0).toLocaleString(lang === 'nb' ? 'nb-NO' : 'en-GB'); }
  function fmtTime(ms) {
    return new Date(ms).toLocaleString(lang === 'nb' ? 'nb-NO' : 'en-GB',
      { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function ago(ms) {
    if (!ms) return '-';
    var s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 90) return t('akkurat nå', 'just now');
    var m = Math.round(s / 60);
    if (m < 90) return t(m + ' min siden', m + ' min ago');
    var h = Math.round(m / 60);
    if (h < 36) return t(h + ' timer siden', h + ' hours ago');
    var d = Math.round(h / 24);
    return t(d + ' dager siden', d + ' days ago');
  }
  function countdown(ms) {
    var s = Math.max(0, Math.floor((ms - Date.now()) / 1000));
    var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
    var two = function (x) { return x < 10 ? '0' + x : '' + x; };
    return (d ? d + 'd ' : '') + two(h) + ':' + two(m) + ':' + two(ss);
  }
  /** Next time it is `hour`:00 in Oslo (and the given weekday, 1 = Monday), searched hour by hour. */
  function nextOslo(hour, weekday) {
    var f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23', weekday: 'short' });
    var days = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
    var d = new Date(); d.setMinutes(0, 0, 0); d = new Date(d.getTime() + 3600000);
    for (var i = 0; i < 24 * 8; i++, d = new Date(d.getTime() + 3600000)) {
      var h = -1, wd = 0;
      f.formatToParts(d).forEach(function (p) { if (p.type === 'hour') h = +p.value; if (p.type === 'weekday') wd = days[p.value]; });
      if (h === hour && (!weekday || wd === weekday)) return d.getTime();
    }
    return null;
  }
  function getJson(name) {
    return fetch(DATA + name + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    });
  }
  function skinUrl(p) { return p && p.skin && /^[0-9a-f]{16,80}$/.test(p.skin) ? DATA + 'skins/' + p.skin + '.png' : null; }
  // text-style symbols (U+FE0E keeps phones from drawing them as colour emoji)
  function sym(c) { return c + '︎'; }

  // ---------- language ----------
  function setLang(l) {
    lang = l;
    page.setAttribute('data-lang', l);
    document.documentElement.setAttribute('lang', l);
    try { localStorage.setItem('ork_mc_lang', l); } catch (e) { /* private mode */ }
    document.title = t('Minecraft-serveren', 'The Minecraft server') + ' · Odal Rollespillklubb';
    var sortNames = { level: t('Nivå', 'Level'), lastSeen: t('Sist sett', 'Last seen'), name: t('Navn', 'Name'),
      mobKills: t('Monstre', 'Kills'), deaths: t('Dødsfall', 'Deaths'), playHours: t('Timer spilt', 'Hours played') };
    all('#pl-sort option').forEach(function (o) { o.textContent = sortNames[o.value]; });
    renderStatus();
    renderPlayers();
    if (view === 'player') renderSheet();
    if (mapMeta) $('map-updated').textContent = t('Tegnet ', 'Drawn ') + fmtTime(mapMeta.generated);
  }
  $('mc-lang').addEventListener('click', function () { setLang(lang === 'nb' ? 'en' : 'nb'); });

  // ---------- views (hash routing) ----------
  var ALIASES = { install: 'join', keys: 'join', controls: 'join', 'step-curseforge': 'join', 'step-zip': 'join', 'step-memory': 'join', help: 'join', rules: 'about', features: 'about',
    skilltree: 'about', status: 'players', ah: 'auction', market: 'auction' };
  var VIEWS = { gate: 1, about: 1, join: 1, players: 1, player: 1, map: 1, auction: 1 };
  var sheetName = null;

  function route() {
    var h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    var next = 'gate', anchor = null;
    if (/^player\//.test(h)) { next = 'player'; sheetName = h.slice(7); }
    else if (VIEWS[h]) next = h;
    else if (ALIASES[h]) { next = ALIASES[h]; anchor = h; }
    var changed = next !== view;
    view = next;
    page.setAttribute('data-view', view);
    all('.mc-view').forEach(function (s) {
      var on = s.getAttribute('data-view') === view;
      if (on && s.hidden) { s.hidden = false; s.style.animation = 'none'; void s.offsetWidth; s.style.animation = ''; }
      else if (!on) s.hidden = true;
    });
    all('.mc-tabs a').forEach(function (a) {
      var tab = a.getAttribute('data-tab');
      a.classList.toggle('is-active', tab === view || (view === 'player' && tab === 'players'));
    });
    if (view !== 'player') stopFigure();
    if (view === 'player') renderSheet();
    if (view === 'map' && mapMeta && !mapReady) initMap(mapMeta);
    if (anchor && $(anchor)) $(anchor).scrollIntoView({ behavior: 'smooth', block: 'start' });
    else if (changed || view === 'player') window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  // "skip to step 2" inside the join view without leaving it
  all('[data-jump]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      $(a.getAttribute('data-jump')).scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  // ---------- copy address ----------
  all('.mc-copy').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var text = btn.getAttribute('data-copy');
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () {
        var old = btn.innerHTML;
        btn.classList.add('is-done');
        btn.innerHTML = '<span lang="nb">Kopiert!</span><span lang="en">Copied!</span>';
        setTimeout(function () { btn.innerHTML = old; btn.classList.remove('is-done'); }, 1600);
      }).catch(function () { window.prompt('Server address', text); });
    });
  });

  // ---------- profile zip link and missing screenshots ----------
  var zips = { hd: PROFILE_ZIP_HD, lite: PROFILE_ZIP_LITE };
  all('[data-zip]').forEach(function (a) {
    var url = zips[a.getAttribute('data-zip')];
    if (url) { a.href = url; a.title = url.split('/').pop(); }
    else (a.closest('[data-zip-box]') || a).style.display = 'none';
  });
  all('[data-zip-box]').forEach(function (box) {   // the top box hides when neither edition has a link
    if (!PROFILE_ZIP_HD && !PROFILE_ZIP_LITE) box.style.display = 'none';
  });
  all('[data-pack-version]').forEach(function (e) { e.textContent = PACK_VERSION; });
  all('[data-pack-size]').forEach(function (e) { e.textContent = PACK_SIZE_MB + ' MB'; });
  all('.mc-shot img').forEach(function (img) {
    function gone() { img.parentNode.classList.add('is-missing'); }
    img.addEventListener('error', gone);
    if (img.complete && img.naturalWidth === 0) gone();   // the error can fire before this script runs
  });

  // ---------- status ----------
  function st(key, fn) { all('[data-st="' + key + '"]').forEach(fn); }
  function setText(key, text, title) { st(key, function (e) { e.textContent = text; if (title !== undefined) e.title = title; }); }
  function prettySeason(s) {
    var w = String(s).toLowerCase().replace(/_/g, ' ');
    var nb = { 'early spring': 'tidlig vår', 'mid spring': 'midt på våren', 'late spring': 'sen vår',
      'early summer': 'tidlig sommer', 'mid summer': 'midtsommer', 'late summer': 'sen sommer',
      'early autumn': 'tidlig høst', 'mid autumn': 'midt på høsten', 'late autumn': 'sen høst',
      'early winter': 'tidlig vinter', 'mid winter': 'midtvinter', 'late winter': 'sen vinter' };
    var out = lang === 'nb' && nb[w] ? nb[w] : w;
    return out.charAt(0).toUpperCase() + out.slice(1);
  }
  function renderStatus() {
    var now = Date.now();
    var restart = status && status.nextRestart > now ? status.nextRestart : nextOslo(5);
    var echo = status && status.nextEchoReset > now ? status.nextEchoReset : null; // every three days since 21 Dec 2026: no weekday to guess
    setText('restart', restart ? countdown(restart) : '-', restart ? fmtTime(restart) : '');
    setText('echo', echo ? countdown(echo) : '-', echo ? fmtTime(echo) : '');
    var state = 'down', title, msg = '', short = '', online = '-', names = '';
    if (!status) {
      title = t('Ingen kontakt med serveren', 'No contact with the server');
      msg = t('Serveren er utilgjengelig. Den kan være til vedlikehold. Spør på Discord for mer informasjon.',
        'The server is unavailable. It may be going through maintenance. Ask on Discord for more information.');
      short = t('Spør på Discord for mer informasjon.', 'Ask on Discord for more information.');
    } else {
      var age = (now - status.generated) / 60000;
      var stale = age > Math.max(STALE_MIN, (status.intervalMinutes || 10) * 2.5);
      setText('updated', ago(status.generated), fmtTime(status.generated));
      setText('day', status.day ? fmtNum(status.day) : '-');
      setText('season', status.season ? prettySeason(status.season) : '-');
      if (status.state === 'stopped' && age < 15) {
        state = 'restarting';
        title = t('Starter på nytt', 'Restarting');
        msg = t('Serveren startet på nytt ' + fmtTime(status.generated) + '. Den er vanligvis oppe igjen innen et par minutter.',
          'The server restarted at ' + fmtTime(status.generated) + '. It is usually back within a couple of minutes.');
        short = t('Tilbake om et par minutter.', 'Back in a couple of minutes.');
        online = '0';
      } else if (status.maintenance && !stale) {
        // /orkmaintenance on (ORK Core link/Maintenance): up, but only staff may join
        state = 'maintenance';
        title = t('Stengt for vedlikehold', 'Closed for maintenance');
        msg = (status.maintenance.reason ? status.maintenance.reason + ' ' : '') +
          t('Bare stab kan logge inn akkurat nå. Vi sier fra på Discord når den åpner igjen.',
            'Only staff can join right now. We will say on Discord when it opens again.');
        short = t('Stengt for vedlikehold.', 'Closed for maintenance.');
        online = status.online + ' / ' + status.maxPlayers;
      } else if (status.state === 'stopped' || stale) {
        title = t('Serveren er utilgjengelig', 'The server is unavailable');
        msg = t('Den kan være til vedlikehold. Spør på Discord for mer informasjon. Sist svar: ' + fmtTime(status.generated) + ' (' + ago(status.generated) + ').',
          'It may be going through maintenance. Ask on Discord for more information. Last answer: ' + fmtTime(status.generated) + ' (' + ago(status.generated) + ').');
        short = t('Sist svar ', 'Last answer ') + ago(status.generated) + t('. Spør på Discord.', '. Ask on Discord.');
      } else {
        state = 'online';
        title = t('Serveren er oppe', 'The server is up');
        online = status.online + ' / ' + status.maxPlayers;
        names = (status.playersOnline || []).join(', ');
        short = online + t(' pålogget', ' online') + (names ? ': ' + names : '');
      }
    }
    st('box', function (b) {
      b.classList.remove('is-online', 'is-down', 'is-restarting', 'is-maintenance');
      b.classList.add('is-' + state);
    });
    setText('title', title);
    setText('msg', msg);
    setText('short', short);
    setText('online', online);
    setText('names', names);
    renderLaunch();
  }
  // ---------- the opening countdown ----------
  // launchAt comes from status.json (ORK Core, cosmetics.json launchDate + launchTime); LAUNCH is the fallback.
  var icsFor = 0;
  function launchAt() {
    if (status && status.launchAt) return +status.launchAt;
    var f = LAUNCH ? Date.parse(LAUNCH) : NaN;
    return isNaN(f) ? 0 : f;
  }
  function ics(ms) {
    var z = function (d) { return new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); };
    return 'data:text/calendar;charset=utf-8,' + encodeURIComponent([
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ORK//The Dale of Ouh//EN', 'BEGIN:VEVENT',
      'UID:dale-of-ouh-opening-' + ms + '@odalrollespill.no', 'DTSTAMP:' + z(Date.now()),
      'DTSTART:' + z(ms), 'DTEND:' + z(ms + 3 * 3600000),
      'SUMMARY:The Dale of Ouh opens', 'DESCRIPTION:The ORK Minecraft server opens. ' + location.href.split('#')[0],
      'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'DESCRIPTION:The Dale of Ouh opens in one hour', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
  }
  function renderLaunch() {
    var ms = launchAt(), now = Date.now();
    var box = $('launch'), soon = $('launch-soon'), open = $('launch-open'), notice = $('alpha-notice');
    if (!box) return;
    var before = ms && now < ms, after = ms && now >= ms;
    box.hidden = !before;
    soon.hidden = !!ms || !status;                       // only say "soon" once the server has answered
    open.hidden = !(after && now < ms + OPEN_DAYS * 86400000);
    if (notice) notice.hidden = !!after;                 // the "not released yet" notice goes at the opening
    if (!before) return;
    var s = Math.floor((ms - now) / 1000);
    var two = function (x) { return x < 10 ? '0' + x : '' + x; };
    var parts = { d: Math.floor(s / 86400), h: two(Math.floor(s % 86400 / 3600)), m: two(Math.floor(s % 3600 / 60)), s: two(s % 60) };
    Object.keys(parts).forEach(function (k) { all('[data-lc="' + k + '"]').forEach(function (e) { e.textContent = parts[k]; }); });
    var when = new Date(ms).toLocaleString(lang === 'nb' ? 'nb-NO' : 'en-GB',
      { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    all('[data-lc="when"]').forEach(function (e) { e.textContent = when + ' (' + t('norsk tid', 'Norwegian time') + ').'; });
    if (icsFor !== ms) { $('launch-ics').href = ics(ms); icsFor = ms; }
  }

  function loadStatus() {
    getJson('status.json').then(function (s) { status = s; renderStatus(); })
      .catch(function () { status = null; renderStatus(); });
  }

  // ---------- players ----------
  var GUILDS = [
    ['merchants', "Merchants' Guild", 'Kjøpmannslauget', '⚖'],
    ['wayguard', 'Wayguard', 'Wayguard', '⚔'],
    ['granary', 'Granary', 'Kornlageret', '✿'],
    ['ironworks', 'Ironworks', 'Jernverket', '⚒'],
    ['pathfinders', "Pathfinders' Lodge", 'Stifinnerlosjen', '⚑']];
  var RANKS = ['Initiate', 'Journeyman', 'Veteran', 'Master'];
  var RANKS_NB = { Initiate: 'Lærling', Journeyman: 'Svenn', Veteran: 'Veteran', Master: 'Mester' };
  var STATS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

  function val(p, key) {
    var s = p.stats || {};
    switch (key) {
      case 'name': return (p.name || '').toLowerCase();
      case 'level': return (p.level || 0) * 1e9 + (p.xp || 0);
      case 'lastSeen': return p.online ? Date.now() * 2 : (p.lastSeen || 0);
      default: return s[key] || 0;
    }
  }
  function head(p, size) {
    var h = el('span', 'mc-head');
    if (size) h.style.setProperty('--s', size + 'px');
    var url = skinUrl(p);
    if (url) h.style.backgroundImage = 'url("' + url + '")'; else h.classList.add('is-blank');
    h.appendChild(el('i'));
    h.setAttribute('aria-hidden', 'true');
    return h;
  }
  function link(p) { return '#player/' + encodeURIComponent(p.name); }
  function rankName(r) { return lang === 'nb' ? (RANKS_NB[r] || r) : r; }

  function renderPlayers() {
    var box = $('pl-roster');
    var q = ($('pl-search').value || '').trim().toLowerCase();
    var list = players.filter(function (p) {
      return !q || [p.name, p.race, classNames(p), p.title].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    var asc = sortKey === 'name';
    list.sort(function (a, b) {
      var x = val(a, sortKey), y = val(b, sortKey);
      var c = typeof x === 'string' ? x.localeCompare(y) : x - y;
      return asc ? c : -c;
    });
    box.innerHTML = '';
    if (!list.length) {
      box.appendChild(el('p', 'mc-empty', !loadedPlayers ? t('Henter spillere ...', 'Loading players ...')
        : players.length ? t('Ingen treff.', 'No matches.') : t('Ingen eventyrere ennå.', 'No adventurers yet.')));
    }
    list.forEach(function (p, i) {
      var a = el('a', 'mc-pc');
      a.href = link(p);
      a.style.setProperty('--i', Math.min(i, 20));
      a.appendChild(head(p, 6));
      var tx = el('span', 'mc-pc-text');
      tx.appendChild(el('span', 'mc-pc-name', p.name));
      var ct = (p.cosmetics || {}).title;
      if (ct && ct.text) tx.appendChild(mcText(ct.text, 'mc-pc-title is-cosmetic', 'span'));
      else if (p.title) tx.appendChild(el('span', 'mc-pc-title', p.title));
      tx.appendChild(el('span', 'mc-pc-line', [p.race, classNames(p)].filter(Boolean).join(' · ') || t('Ingen rase valgt ennå', 'No race chosen yet')));
      var seen = el('span', 'mc-pc-seen' + (p.online ? ' is-online' : ''), p.online ? t('Pålogget nå', 'Online now') : t('Sist sett ', 'Last seen ') + ago(p.lastSeen));
      tx.appendChild(seen);
      a.appendChild(tx);
      a.appendChild(el('span', 'mc-lvl', p.level || 1));
      box.appendChild(a);
    });
    renderTotals();
    renderBoards();
  }

  function renderTotals() {
    var box = $('mc-totals');
    var sum = function (k) { return players.reduce(function (a, p) { return a + ((p.stats || {})[k] || 0); }, 0); };
    var items = [
      [players.length, t('eventyrere', 'adventurers'), '♜'],
      [sum('playHours'), t('timer spilt', 'hours played'), '⌛'],
      [sum('mobKills'), t('monstre beseiret', 'monsters defeated'), '⚔'],
      [sum('deaths'), t('dødsfall', 'deaths'), '☠'],
      [sum('blocksPlaced'), t('blokker plassert', 'blocks placed'), '▣'],
      [sum('distanceKm'), t('km reist', 'km travelled'), '⚑']
    ];
    box.innerHTML = '';
    items.forEach(function (it) {
      var d = el('div', 'mc-total');
      d.setAttribute('data-glyph', sym(it[2]));
      d.appendChild(el('strong', '', loadedPlayers ? fmtNum(it[0]) : '-'));
      d.appendChild(el('span', '', it[1]));
      box.appendChild(d);
    });
  }

  function renderBoards() {
    var box = $('mc-boards');
    box.innerHTML = '';
    var boards = [
      [t('Høyest nivå', 'Highest level'), function (p) { return (p.level || 0) * 1e9 + (p.xp || 0); }, function (p) { return 'Lv ' + (p.level || 1); }],
      [t('Flest monstre', 'Most monsters'), function (p) { return (p.stats || {}).mobKills || 0; }, null],
      [t('Mest utforsket', 'Most explored'), function (p) { return ((p.discoveries || {}).biomes || {}).found || 0; },
        function (p) { return (((p.discoveries || {}).biomes || {}).found || 0) + t(' biomer', ' biomes'); }],
      [t('Lengst reist', 'Farthest travelled'), function (p) { return (p.stats || {}).distanceKm || 0; }, function (p) { return fmtNum((p.stats || {}).distanceKm) + ' km'; }]
    ];
    boards.forEach(function (b) {
      var top = players.filter(function (p) { return b[1](p) > 0; }).sort(function (x, y) { return b[1](y) - b[1](x); }).slice(0, 5);
      var d = el('div', 'mc-board');
      d.appendChild(el('h4', '', b[0]));
      var ol = el('ol');
      if (!top.length) ol.appendChild(el('li', 'mc-small', t('Ingen ennå', 'Nobody yet')));
      top.forEach(function (p) {
        var li = el('li');
        li.appendChild(head(p, 2.5));
        li.appendChild(el('span', '', p.name));
        li.appendChild(el('em', '', b[2] ? b[2](p) : fmtNum(b[1](p))));
        li.addEventListener('click', function () { location.hash = link(p); });
        ol.appendChild(li);
      });
      d.appendChild(ol);
      box.appendChild(d);
    });
  }

  // ---------- Minecraft text with & colour codes (cosmetic titles) ----------
  var MC_COLORS = { '0': '#000000', '1': '#0000aa', '2': '#00aa00', '3': '#00aaaa', '4': '#aa0000', '5': '#aa00aa',
    '6': '#ffaa00', '7': '#aaaaaa', '8': '#555555', '9': '#5555ff', a: '#55ff55', b: '#55ffff', c: '#ff5555',
    d: '#ff55ff', e: '#ffff55', f: '#ffffff' };
  function mcText(str, cls, tag) {
    var box = el(tag || 'p', cls);
    var color = null, bold = false, italic = false, under = false, strike = false, buf = '';
    function flush() {
      if (!buf) return;
      var sp = el('span', '', buf);
      if (color) sp.style.color = color;
      if (bold) sp.style.fontWeight = '700';
      if (italic) sp.style.fontStyle = 'italic';
      var deco = [under ? 'underline' : '', strike ? 'line-through' : ''].join(' ').trim();
      if (deco) sp.style.textDecoration = deco;
      box.appendChild(sp);
      buf = '';
    }
    var s = String(str).replace(/\u00a7/g, '&');
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i), k = s.charAt(i + 1).toLowerCase();
      if (c === '&' && /[0-9a-fk-or]/.test(k)) {
        flush();
        if (MC_COLORS[k]) { color = MC_COLORS[k]; bold = italic = under = strike = false; }
        else if (k === 'l') bold = true;
        else if (k === 'o') italic = true;
        else if (k === 'n') under = true;
        else if (k === 'm') strike = true;
        else if (k === 'r') { color = null; bold = italic = under = strike = false; }
        i++;
      } else if (c === '&' && k === '#' && /^[0-9a-f]{6}$/i.test(s.substr(i + 2, 6))) {
        flush(); color = '#' + s.substr(i + 2, 6); i += 7;
      } else buf += c;
    }
    flush();
    return box;
  }

  // ---------- race and class window ----------
  // window.ORK_ORIGINS comes from js/minecraft-origins.js (design/website/build_origins.py). Power texts are English.
  var tipOpen = null;
  // The classes a player holds (21 Dec 2026, Morten: the website should show multiclassing), from the Classes tab's
  // nodes per class in players.json: own class first, then every other class with a node bought. The nodes held in a
  // class are its class level (a full class is 20).
  function heldClasses(p) {
    var own = p['class'] || '', per = null;
    (p.skills || []).forEach(function (s) { if (s && s.id === 'ork:classes' && s.classes) per = s.classes; });
    var out = [];
    if (own) out.push({ name: own, nodes: per ? (per[own.toLowerCase()] || 0) : 0 });
    if (per) Object.keys(per).sort(function (a, b) { return per[b] - per[a]; }).forEach(function (k) {
      if (k.toLowerCase() !== own.toLowerCase() && per[k] > 0) out.push({ name: k.charAt(0).toUpperCase() + k.slice(1), nodes: per[k] });
    });
    return out;
  }

  function classNames(p) {
    return heldClasses(p).map(function (c) { return c.name; }).join(' / ');
  }

  function originChip(name, label) {
    var o = (window.ORK_ORIGINS || {})[name];
    if (!o) return el('span', 'mc-chip', label || name);
    var wrap = el('span', 'mc-origin');
    var b = el('button', 'mc-chip mc-chip-origin');
    b.type = 'button';
    b.setAttribute('aria-expanded', 'false');
    if (o.icon) {
      var ic = el('img', 'mc-origin-ico');
      ic.src = 'assets/images/minecraft/origins/' + o.icon + '.png';
      ic.alt = '';
      b.appendChild(ic);
    }
    b.appendChild(document.createTextNode(label || name));
    var tip = originCard(o);
    wrap.appendChild(b);
    wrap.appendChild(tip);
    wrap.close = function () { show(false); };
    function show(on) {
      if (on && tipOpen && tipOpen !== wrap) tipOpen.close();
      wrap.classList.toggle('is-open', on);
      b.setAttribute('aria-expanded', on ? 'true' : 'false');
      tipOpen = on ? wrap : (tipOpen === wrap ? null : tipOpen);
      // On small screens the window is a panel at the bottom of the screen; it has to live in <body> then,
      // because the view's entry animation (a transform) would pin a fixed panel to the view instead.
      var sheet = on && matchMedia('(max-width: 760px)').matches;
      tip.classList.toggle('is-sheet', sheet);
      tip.classList.toggle('is-shown', on);
      if (sheet) document.body.appendChild(tip); else if (tip.parentNode !== wrap) wrap.appendChild(tip);
      if (on && !sheet) {
        tip.classList.remove('is-left');
        var r = tip.getBoundingClientRect();
        if (r.right > window.innerWidth - 8) tip.classList.add('is-left');
      }
    }
    wrap.addEventListener('mouseenter', function () { if (matchMedia('(hover: hover)').matches) show(true); });
    wrap.addEventListener('mouseleave', function () { if (matchMedia('(hover: hover)').matches) show(false); });
    b.addEventListener('click', function (ev) { ev.stopPropagation(); show(!wrap.classList.contains('is-open')); });
    b.addEventListener('focus', function () { show(true); });
    wrap.addEventListener('focusout', function (ev) { if (!wrap.contains(ev.relatedTarget) && !tip.contains(ev.relatedTarget)) show(false); });
    wrap.tip = tip;
    return wrap;
  }
  document.addEventListener('click', function (ev) {
    if (tipOpen && !tipOpen.contains(ev.target) && !tipOpen.tip.contains(ev.target)) tipOpen.close();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && tipOpen) tipOpen.close();
  });

  function originCard(o) {
    var c = el('div', 'mc-otip');
    c.setAttribute('role', 'tooltip');
    var h = el('div', 'mc-otip-head');
    if (o.icon) { var ic = el('img'); ic.src = 'assets/images/minecraft/origins/' + o.icon + '.png'; ic.alt = ''; h.appendChild(ic); }
    var ht = el('div');
    ht.appendChild(el('b', '', o.name));
    ht.appendChild(el('span', '', o.kind === 'race' ? t('Rase', 'Race') : t('Klasse', 'Class')));
    h.appendChild(ht);
    c.appendChild(h);
    if (o.desc) c.appendChild(el('p', 'mc-otip-desc', o.desc));
    var facts = el('dl', 'mc-otip-facts');
    function fact(label, value) {
      if (!value || (value.join && !value.length)) return;
      facts.appendChild(el('dt', '', label));
      facts.appendChild(el('dd', '', value.join ? value.join(', ') : value));
    }
    fact(t('Evneverdier', 'Ability scores'), o.scores);
    fact(t('Redningskast', 'Saving throws'), o.saves);
    fact(t('Trylleevne', 'Casting'), o.casting);
    fact(t('Ferdigheter', 'Skills'), o.skills);
    if (facts.children.length) c.appendChild(facts);
    function group(cls, label, rows) {
      if (!rows || !rows.length) return;
      var g = el('div', 'mc-otip-group ' + cls);
      g.appendChild(el('h5', '', label));
      var ul = el('ul');
      rows.forEach(function (r) {
        var li = el('li');
        li.appendChild(el('b', '', r.t));
        if (r.d) li.appendChild(el('span', '', r.d));
        ul.appendChild(li);
      });
      g.appendChild(ul);
      c.appendChild(g);
    }
    var key = o.kind === 'race' ? 'Z' : 'X';
    group('is-ability', t('Evne (tast ', 'Ability (key ') + key + ')', o.ability);
    group('is-pro', t('Styrker', 'Strengths'), o.traits.concat(o.feature ? [o.feature] : []));
    group('is-perk', t('Hverdagsfordel', 'Everyday perk'), o.perk);
    group('is-con', t('Svakhet', 'Weakness'), o.weakness);
    if (o.subs && o.subs.length) {
      group('is-subs', t('Underklasser (ferdighetstreet)', 'Subclasses (skill tree)'),
        o.subs.map(function (s) { return { t: s.t, d: s.d + (s.cap ? ' ' + t('Topp: ', 'Capstone: ') + s.cap + '.' : '') }; }));
    }
    if (o.kit) { var k = el('p', 'mc-otip-kit'); k.appendChild(el('b', '', t('Startutstyr: ', 'Starting kit: '))); k.appendChild(document.createTextNode(o.kit)); c.appendChild(k); }
    if (lang === 'nb') c.appendChild(el('p', 'mc-otip-note', 'Teksten er hentet fra spillet, derfor på engelsk.'));
    return c;
  }

  // ---------- one player: the character sheet ----------
  // ---------- items: icons, Minecraft-style tooltips, coins (14 Dec 2026) ----------
  // Items come as { id, count, name, color, lines: [ [ [text, "#rrggbb"], ... ], ... ] } (ORK Core web export);
  // icons are drawn by server_tools/web/item_icons.py into items/<ns>/<path>.png next to the data.
  var COINS = [['sun', 4096, 'sun', 'suns'], ['crown', 512, 'crown', 'crowns'], ['cog', 64, 'cog', 'cogs'],
    ['sprocket', 16, 'sprocket', 'sprockets'], ['bevel', 8, 'bevel', 'bevels'], ['spur', 1, 'spur', 'spurs']];
  function coinRow(spurs, cls) {
    var row = el('span', 'mc-coins' + (cls ? ' ' + cls : ''));
    var left = Math.max(0, Math.floor(spurs || 0)), any = false;
    COINS.forEach(function (c) {
      var n = Math.floor(left / c[1]);
      left -= n * c[1];
      if (!n) return;
      any = true;
      var b = el('span', 'mc-coin');
      var im = el('img'); im.src = 'assets/images/minecraft/coins/' + c[0] + '.png'; im.alt = '';
      b.appendChild(im);
      b.appendChild(el('b', '', fmtNum(n)));
      b.title = fmtNum(n) + ' ' + (n === 1 ? c[2] : c[3]);
      row.appendChild(b);
    });
    if (!any) row.appendChild(el('span', 'mc-coin is-empty', t('Ingen mynter', 'No coins')));
    return row;
  }
  function itemIcon(it, cls) {
    var box = el('span', 'mc-item-ico' + (cls ? ' ' + cls : ''));
    var id = String(it.id || ''), i = id.indexOf(':');
    var ns = i < 0 ? 'minecraft' : id.slice(0, i), path = i < 0 ? id : id.slice(i + 1);
    if (/^[a-z0-9_.-]+$/.test(ns) && /^[a-z0-9_./-]+$/.test(path)) {
      var im = el('img');
      im.alt = '';
      im.loading = 'lazy';
      im.src = DATA + 'items/' + ns + '/' + path + '.png';
      im.onerror = function () { im.remove(); box.classList.add('is-blank'); box.textContent = (it.name || '?').charAt(0); };
      box.appendChild(im);
    }
    if (it.count > 1) box.appendChild(el('em', '', it.count));
    return box;
  }
  var itemTipEl = null;
  function itemTipHide() { if (itemTipEl) { itemTipEl.remove(); itemTipEl = null; } }
  function itemTipShow(anchor, it, extra) {
    itemTipHide();
    var c = el('div', 'mc-itip');
    c.setAttribute('role', 'tooltip');
    var nm = el('p', 'mc-itip-name', it.name || it.id);
    if (it.color) nm.style.color = it.color;
    c.appendChild(nm);
    (it.lines || []).forEach(function (line) {
      var p = el('p', 'mc-itip-line');
      if (!line.length) p.innerHTML = '&nbsp;';
      line.forEach(function (seg) {
        var sp = el('span', '', seg[0]);
        if (seg[1]) sp.style.color = seg[1];
        p.appendChild(sp);
      });
      c.appendChild(p);
    });
    if (extra) c.appendChild(extra);
    c.appendChild(el('p', 'mc-itip-id', it.id));
    document.body.appendChild(c);
    var r = anchor.getBoundingClientRect(), w = c.offsetWidth, h = c.offsetHeight;
    var x = r.right + 10, y = r.top;
    if (x + w > window.innerWidth - 8) x = Math.max(8, r.left - w - 10);
    if (y + h > window.innerHeight - 8) y = Math.max(8, window.innerHeight - h - 8);
    c.style.left = x + 'px'; c.style.top = y + 'px';
    itemTipEl = c;
  }
  function itemTipOn(node, it, extra) {
    node.tabIndex = 0;
    node.addEventListener('mouseenter', function () { itemTipShow(node, it, extra && extra()); });
    node.addEventListener('mouseleave', itemTipHide);
    node.addEventListener('focus', function () { itemTipShow(node, it, extra && extra()); });
    node.addEventListener('blur', itemTipHide);
  }
  window.addEventListener('scroll', itemTipHide, { passive: true });
  var SLOT_NAMES = { head: ['Hjelm', 'Helmet'], chest: ['Brynje', 'Chest'], legs: ['Bein', 'Legs'], feet: ['Støvler', 'Boots'],
    mainhand: ['Hovedhånd', 'Main hand'], offhand: ['Annen hånd', 'Off hand'] };
  function slotName(slot) {
    if (SLOT_NAMES[slot]) return t(SLOT_NAMES[slot][0], SLOT_NAMES[slot][1]);
    var s = String(slot).replace(/^curios:/, '').replace(/_/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function gearPanel(gear) {
    var wrap = el('div', 'mc-gear');
    var main = el('div', 'mc-gear-main'), extra = el('div', 'mc-gear-extra');
    ['head', 'chest', 'legs', 'feet', 'mainhand', 'offhand'].forEach(function (slot) {
      var g = gear.filter(function (x) { return x.slot === slot; })[0];
      main.appendChild(gearSlot(slot, g && g.item));
    });
    gear.forEach(function (g) { if (/^curios:/.test(g.slot)) extra.appendChild(gearSlot(g.slot, g.item)); });
    wrap.appendChild(main);
    if (extra.children.length) {
      wrap.appendChild(el('p', 'mc-gear-sub', t('Relikvier og trinkets', 'Relics and trinkets')));
      wrap.appendChild(extra);
    }
    return wrap;
  }
  function gearSlot(slot, it) {
    var d = el('div', 'mc-slot' + (it ? '' : ' is-empty'));
    if (it) {
      d.appendChild(itemIcon(it));
      var tx = el('span', 'mc-slot-text');
      var nm = el('b', '', it.name || it.id);
      if (it.color) nm.style.color = it.color;
      tx.appendChild(nm);
      tx.appendChild(el('small', '', slotName(slot)));
      d.appendChild(tx);
      itemTipOn(d, it);
    } else {
      d.appendChild(el('span', 'mc-item-ico is-blank'));
      var tx2 = el('span', 'mc-slot-text');
      tx2.appendChild(el('b', '', t('Tom', 'Empty')));
      tx2.appendChild(el('small', '', slotName(slot)));
      d.appendChild(tx2);
    }
    return d;
  }

  function renderSheet() {
    var box = $('pl-sheet');
    if (!loadedPlayers) { box.innerHTML = ''; box.appendChild(el('p', 'mc-sheet-missing', t('Henter ...', 'Loading ...'))); return; }
    var p = players.filter(function (x) { return x.name.toLowerCase() === String(sheetName || '').toLowerCase(); })[0];
    stopFigure();
    if (tipOpen) tipOpen.close();
    itemTipHide();
    box.innerHTML = '';
    if (!p) {
      box.appendChild(el('p', 'mc-sheet-missing', t('Fant ingen eventyrer med det navnet.', 'No adventurer by that name.')));
      return;
    }
    document.title = p.name + ' · The Dale of Ouh';

    // left: stage with the 3D figure
    var stage = el('div', 'mc-stage');
    if ((p.cosmetics || {}).background) {
      var bd = el('div', 'mc-backdrop');
      bd.style.backgroundImage = 'url("assets/images/minecraft/cosmetics/backdrop_' + p.cosmetics.background + '.png")';
      stage.appendChild(bd);
      if (p.cosmetics.backgroundName) stage.title = p.cosmetics.backgroundName;
    }
    stage.appendChild(el('div', 'mc-rays'));
    stage.appendChild(el('div', 'mc-pedestal'));
    var fig = el('div', 'mc-figure');
    stage.appendChild(fig);
    if (p.online) stage.appendChild(el('span', 'mc-chip is-online', t('Pålogget', 'Online')));
    stage.appendChild(el('span', 'mc-stage-hint', t('Dra for å snu', 'Drag to turn')));
    box.appendChild(stage);
    buildFigure(fig, stage, p);

    // right: the sheet
    var r = el('div', 'mc-sheet-body');
    var hd = el('header', 'mc-sheet-head');
    var lv = el('div', 'mc-sheet-level');
    lv.appendChild(el('span', '', t('Nivå', 'Level')));
    lv.appendChild(el('b', '', p.level || 1));
    hd.appendChild(lv);
    hd.appendChild(el('h2', 'mc-sheet-name', p.name));
    var cos = p.cosmetics || {};
    if (cos.title && cos.title.text) hd.appendChild(mcText(cos.title.text, 'mc-sheet-title is-cosmetic'));
    else if (p.title) hd.appendChild(el('p', 'mc-sheet-title', p.title));
    if (cos.banner) {
      var bn = el('img', 'mc-sheet-banner');
      bn.src = 'assets/images/minecraft/cosmetics/banner_' + cos.banner + '.png';
      bn.alt = cos.bannerName || '';
      bn.title = cos.bannerName || '';
      bn.onerror = function () { bn.remove(); };
      hd.appendChild(bn);
      hd.classList.add('has-banner');
    }
    var line = el('div', 'mc-sheet-line');
    if (p.race) line.appendChild(originChip(p.race));
    var held = heldClasses(p);
    if (held.length > 1) {
      // multiclassed: every class with its class level, D&D style ("Fighter 12", "Wizard 5")
      held.forEach(function (c) {
        var chip = originChip(c.name, c.name + ' ' + c.nodes);
        chip.title = t('Klassenivå: noder i Klasser-treet (en hel klasse er 20)', 'Class level: nodes held in the Classes tab (a full class is 20)');
        line.appendChild(chip);
      });
    } else if (p['class']) line.appendChild(originChip(p['class']));
    line.appendChild(el('span', 'mc-chip' + (p.online ? ' is-online' : ''), p.online ? t('Pålogget nå', 'Online now') : t('Sist sett ', 'Last seen ') + ago(p.lastSeen)));
    hd.appendChild(line);
    r.appendChild(hd);

    // XP bar
    var span = Math.max(1, (p.xpNext || 0) - (p.xpLevel || 0));
    var pct = p.xpNext > p.xpLevel ? Math.max(0, Math.min(100, 100 * ((p.xp || 0) - p.xpLevel) / span)) : 100;
    var xp = el('div', 'mc-xp');
    var top = el('div', 'mc-xp-top');
    var left = el('span'); left.appendChild(document.createTextNode('ORK XP ')); left.appendChild(el('b', '', fmtNum(p.xp)));
    top.appendChild(left);
    top.appendChild(el('span', '', p.xpNext > p.xpLevel ? t('Nivå ', 'Level ') + ((p.level || 1) + 1) + t(' ved ', ' at ') + fmtNum(p.xpNext) : t('Høyeste nivå', 'Highest level')));
    xp.appendChild(top);
    var bar = el('div', 'mc-xp-bar'), fill = el('i');
    fill.style.setProperty('--xp', pct.toFixed(1) + '%');
    bar.appendChild(fill);
    xp.appendChild(bar);
    r.appendChild(xp);

    // ability scores
    if (p.scores) {
      var sec = section(r, t('Evneverdier', 'Ability scores'));
      var sc = el('div', 'mc-scores');
      STATS.forEach(function (k) {
        var v = p.scores[k] || 10, mod = Math.floor((v - 10) / 2);
        var d = el('div', 'mc-score' + (mod < 0 ? ' is-neg' : ''));
        d.style.setProperty('--v', Math.min(24, v));
        d.appendChild(el('span', '', k.toUpperCase()));
        d.appendChild(el('b', '', v));
        d.appendChild(el('em', '', (mod >= 0 ? '+' : '−') + Math.abs(mod)));
        sc.appendChild(d);
      });
      sec.appendChild(sc);
    }

    // skill trees: points spent and earned in each Pufferfish tree, and the life trees' levels (19 Dec 2026)
    if (p.skills && p.skills.length) skillTrees(section(r, t('Ferdighetstrær', 'Skill trees')), p.skills);

    // purse: the Numismatics bank (exact, unless the player hid it with /orkstats web bank off)
    if (typeof p.bank === 'number') {
      var ps = section(r, t('Pungen', 'The purse'));
      var purse = el('div', 'mc-purse');
      var big = el('div', 'mc-purse-total');
      big.appendChild(el('b', '', fmtNum(p.bank)));
      big.appendChild(el('span', '', p.bank === 1 ? 'spur' : 'spurs'));
      purse.appendChild(big);
      purse.appendChild(coinRow(p.bank));
      ps.appendChild(purse);
    }

    // equipment: armour, hands, Curios slots
    if (p.gear && p.gear.length) section(r, t('Utstyr', 'Equipment')).appendChild(gearPanel(p.gear));

    // guilds
    var gs = section(r, t('Laugene', 'The guilds'));
    var gg = el('div', 'mc-guilds');
    GUILDS.forEach(function (g) {
      var x = (p.guilds || {})[g[0]] || {}, rank = x.rank || 'Initiate', ri = Math.max(0, RANKS.indexOf(rank));
      var d = el('div', 'mc-guild');
      d.setAttribute('data-g', g[0]);
      d.appendChild(el('span', 'mc-guild-icon', sym(g[3])));
      d.appendChild(el('span', 'mc-guild-name', lang === 'nb' ? g[2] : g[1]));
      d.appendChild(el('span', 'mc-guild-rank', rankName(rank)));
      var pips = el('span', 'mc-pips');
      for (var i = 0; i < 4; i++) pips.appendChild(el('i', i <= ri ? 'on' : ''));
      d.appendChild(pips);
      d.appendChild(el('span', 'mc-guild-rep', fmtNum(x.rep) + ' rep'));
      gg.appendChild(d);
    });
    gs.appendChild(gg);

    // discoveries as rings
    var dsc = p.discoveries || {};
    var ringKinds = [['biomes', 'Biomer', 'Biomes'], ['structures', 'Byggverk', 'Structures'], ['dimensions', 'Verdener', 'Dimensions'],
      ['bestiary', 'Bestiarium', 'Bestiary'], ['foods', 'Matretter', 'Foods tasted'], ['crafted', 'Laget', 'Crafted']];
    var rings = el('div', 'mc-rings'), anyRing = false;
    ringKinds.forEach(function (k) {
      var x = dsc[k[0]];
      if (!x) return;
      anyRing = true;
      var ring = el('div', 'mc-ring');
      var dial = el('div', 'mc-ring-dial');
      dial.style.setProperty('--p', x.total ? Math.min(100, 100 * x.found / x.total).toFixed(1) : 100);
      var inner = el('span');
      inner.appendChild(el('b', '', fmtNum(x.found)));
      inner.appendChild(el('small', '', x.total ? t('av ', 'of ') + fmtNum(x.total) : t('funnet', 'found')));
      dial.appendChild(inner);
      ring.appendChild(dial);
      ring.appendChild(el('span', '', lang === 'nb' ? k[1] : k[2]));
      rings.appendChild(ring);
    });
    if (anyRing) section(r, t('Oppdagelser', 'Discoveries')).appendChild(rings);

    // stats ledger
    var s = p.stats || {};
    var ledger = el('div', 'mc-ledger');
    [['⚔', s.mobKills, t('monstre beseiret', 'monsters defeated')],
      ['☠', s.deaths, t('dødsfall', 'deaths')],
      ['⌛', s.playHours, t('timer spilt', 'hours played')],
      ['⚑', s.distanceKm, t('km reist', 'km travelled')],
      ['⛏', s.blocksMined, t('blokker utvunnet', 'blocks mined')],
      ['▣', s.blocksPlaced, t('blokker plassert', 'blocks placed')],
      ['⚒', s.itemsCrafted, t('ting laget', 'items crafted')],
      ['≈', s.fishCaught, t('fisk fanget', 'fish caught')],
      ['♥', s.animalsBred, t('dyr avlet', 'animals bred')],
      ['✦', s.damageDealt, t('skade gjort', 'damage dealt')],
      ['⬆', s.jumps, t('hopp', 'jumps')],
      ['⌖', p.farthest, t('blokker fra Kjernen, lengst', 'blocks from the Core, farthest')]
    ].forEach(function (row) {
      if (row[1] === undefined || row[1] === null) return;
      var d = el('div', 'mc-stat');
      d.appendChild(el('span', 'mc-stat-icon', sym(row[0])));
      var tx = el('span');
      tx.appendChild(el('b', '', fmtNum(row[1])));
      tx.appendChild(el('span', '', row[2]));
      d.appendChild(tx);
      ledger.appendChild(d);
    });
    section(r, t('Bragder', 'Deeds')).appendChild(ledger);

    var foot = [];
    if (p.advancements) foot.push(t('Advancements: ', 'Advancements: ') + p.advancements.done + ' / ' + p.advancements.total);
    if (p.bank !== undefined && typeof p.bank !== 'number') foot.push(t('Banken: ', 'Bank: ') + p.bank);
    if (foot.length) r.appendChild(el('p', 'mc-sheet-foot', foot.join(' · ')));
    box.appendChild(r);
  }
  // Skill trees on the character sheet: Paths of the Dale and Feats as big tiles, the life trees as a row of five
  var TREES = {
    'ork:classes': ['Classes', 'Klasser', '⚔'],
    'ork:paths': ['Paths of the Dale', 'Dalens stier', '⚜'],
    'ork:feats': ['Feats', 'Bragder', '★'],
    'ork:mining': ['Mining', 'Gruvedrift', '⛏'],
    'ork:woodcutting': ['Woodcutting', 'Tømmerhogst', '♣'],
    'ork:farming': ['Farming', 'Jordbruk', '⚘'],
    'ork:fishing': ['Fishing', 'Fiske', '⚓'],
    'ork:cooking': ['Cooking', 'Matlaging', '♨']
  };
  var LIFE_MAX = 50;

  function treeBar(pct) {
    var bar = el('div', 'mc-sk-bar'), fill = el('i');
    fill.style.setProperty('--w', Math.max(0, Math.min(100, pct)).toFixed(1) + '%');
    bar.appendChild(fill);
    return bar;
  }

  function skillTrees(sec, list) {
    var main = el('div', 'mc-sk-grid'), life = el('div', 'mc-sk-lifes');
    list.forEach(function (s) {
      var info = TREES[s.id] || [s.name || s.id, s.name || s.id, '✦'];
      var name = lang === 'nb' ? info[1] : info[0];
      var spent = s.spent || 0, total = s.total || 0, left = s.left || 0;
      if (typeof s.level === 'number') {
        // a life tree: levels from its own work, one point per level
        var d = el('div', 'mc-sk-life');
        d.appendChild(el('span', 'mc-sk-icon', sym(info[2])));
        d.appendChild(el('span', 'mc-sk-name', name));
        var lv = el('div', 'mc-sk-life-lv');
        lv.appendChild(el('small', '', t('Nivå ', 'Level ')));
        lv.appendChild(el('b', '', s.level));
        d.appendChild(lv);
        d.appendChild(treeBar(100 * s.level / LIFE_MAX));
        d.appendChild(el('span', 'mc-sk-sub', t(spent + ' av ' + total + ' poeng brukt', spent + ' of ' + total + ' points spent')));
        var tip = name + ': ' + t('nivå ', 'level ') + s.level + t(' av ', ' of ') + LIFE_MAX;
        if (s.xpNext > 0) tip += ', ' + fmtNum(s.xp) + ' / ' + fmtNum(s.xpNext) + t(' XP til neste nivå', ' XP to the next level');
        tip += '. ' + t('Noder: ', 'Nodes: ') + (s.nodes || 0) + ' / ' + (s.nodesTotal || 0);
        if (left > 0) tip += '. ' + t(left + ' poeng ubrukt', left + ' points unspent');
        d.title = tip;
        life.appendChild(d);
        return;
      }
      var m = el('div', 'mc-sk');
      var head = el('div', 'mc-sk-head');
      head.appendChild(el('span', 'mc-sk-icon', sym(info[2])));
      head.appendChild(el('span', 'mc-sk-name', name));
      m.appendChild(head);
      var big = el('div', 'mc-sk-big');
      big.appendChild(el('b', '', spent));
      big.appendChild(el('span', '', t('av ' + total + ' poeng brukt', 'of ' + total + ' points spent')));
      m.appendChild(big);
      m.appendChild(treeBar(total > 0 ? 100 * spent / total : 0));
      var meta = el('div', 'mc-sk-meta');
      if (s.classes && typeof s.classes === 'object') {
        // the Classes tab (20 Dec 2026): nodes per class, a full class is 20
        Object.keys(s.classes).forEach(function (k) {
          meta.appendChild(el('span', '', k.charAt(0).toUpperCase() + k.slice(1) + ' ' + s.classes[k] + ' / 20'));
        });
      } else {
        meta.appendChild(el('span', '', t('Noder ', 'Nodes ') + (s.nodes || 0) + ' / ' + (s.nodesTotal || 0)));
      }
      if (left > 0) meta.appendChild(el('span', 'is-unspent', t(left + ' ubrukt', left + ' unspent')));
      m.appendChild(meta);
      main.appendChild(m);
    });
    if (main.childNodes.length) sec.appendChild(main);
    if (life.childNodes.length) sec.appendChild(life);
  }

  function section(parent, title) {
    var s = el('section', 'mc-sec');
    s.appendChild(el('h3', 'mc-sec-title', title));
    parent.appendChild(s);
    return s;
  }

  // ---------- the 3D figure ----------
  // Each body part is a box of six faces; each face shows its piece of the 64x64 skin texture (the standard layout).
  // Outer layers (hat, jacket, sleeves, trousers) are the same boxes, a little larger. Old 64x32 skins reuse the
  // right arm and leg for the left ones and have no outer layer except the hat.
  var fig = null;   // { rot, raf, ry, rx, drag, idleAt }
  var PX = 10;      // screen pixels per skin pixel

  function stopFigure() { if (fig && fig.raf) cancelAnimationFrame(fig.raf); fig = null; }

  function buildFigure(host, stage, p) {
    var url = skinUrl(p);
    var rot = el('div', 'mc-figure-rot');
    host.appendChild(rot);
    var state = { rot: rot, ry: 30, rx: -10, drag: null, idleAt: 0, raf: 0 };
    fig = state;

    function draw(texH) {
      rot.innerHTML = '';
      var legacy = texH === 32, slim = !!p.slim, aw = slim ? 3 : 4;
      var size = [64 * PX, texH * PX];
      function face(w, h, u, v, tf) {
        var f = el('div', 'mc-face');
        f.style.width = w * PX + 'px';
        f.style.height = h * PX + 'px';
        f.style.left = -w * PX / 2 + 'px';
        f.style.top = -h * PX / 2 + 'px';
        if (url) {
          f.style.backgroundImage = 'url("' + url + '")';
          f.style.backgroundSize = size[0] + 'px ' + size[1] + 'px';
          f.style.backgroundPosition = -u * PX + 'px ' + -v * PX + 'px';
        }
        f.style.transform = tf;
        return f;
      }
      function box(w, h, d, u, v, grow) {
        var b = el('div', 'mc-box' + (grow ? ' is-outer' : ''));
        var hw = w * PX / 2, hh = h * PX / 2, hd = d * PX / 2;
        b.appendChild(face(w, h, u + d, v + d, 'translateZ(' + hd + 'px)'));                         // front
        b.appendChild(face(w, h, u + 2 * d + w, v + d, 'rotateY(180deg) translateZ(' + hd + 'px)')); // back
        b.appendChild(face(d, h, u, v + d, 'rotateY(-90deg) translateZ(' + hw + 'px)'));             // right side
        b.appendChild(face(d, h, u + d + w, v + d, 'rotateY(90deg) translateZ(' + hw + 'px)'));      // left side
        b.appendChild(face(w, d, u + d, v, 'rotateX(90deg) translateZ(' + hh + 'px)'));              // top
        b.appendChild(face(w, d, u + d + w, v, 'rotateX(-90deg) translateZ(' + hh + 'px)'));         // bottom
        if (grow) b.style.transform = 'scale3d(' + (w + grow) / w + ',' + (h + grow) / h + ',' + (d + grow) / d + ')';
        return b;
      }
      // a pivot at (x, y) in skin pixels from the feet (y up); the box hangs from it by dy. Returns the inner box
      // holder, so race features can be hung on the head and body.
      function part(x, y, dy, cls, boxes) {
        var pv = el('div', 'mc-pivot' + (cls ? ' ' + cls : ''));
        pv.style.transform = 'translate3d(' + x * PX + 'px,' + -y * PX + 'px,0)';
        var inner = el('div', 'mc-part');
        inner.style.transform = 'translate3d(0,' + -dy * PX + 'px,0)';
        boxes.forEach(function (b) { if (b) inner.appendChild(b); });
        pv.appendChild(inner);
        // keep the pivot's own transform when it animates: wrap it
        var wrap = el('div', 'mc-part');
        wrap.style.transform = pv.style.transform;
        pv.style.transform = '';
        wrap.appendChild(pv);
        rot.appendChild(wrap);
        return inner;
      }
      var ax = 4 + aw / 2;
      var legR = part(-2, 12, -6, '', [box(4, 12, 4, 0, 16), legacy ? null : box(4, 12, 4, 0, 32, .5)]);                       // right leg
      var legL = part(2, 12, -6, '', [legacy ? box(4, 12, 4, 0, 16) : box(4, 12, 4, 16, 48), legacy ? null : box(4, 12, 4, 0, 48, .5)]); // left leg
      var bodyIn = part(0, 18, 0, '', [box(8, 12, 4, 16, 16), legacy ? null : box(8, 12, 4, 16, 32, .5)]);           // body
      var armR = part(-ax, 24, -6, 'is-arm-r', [box(aw, 12, 4, 40, 16), legacy ? null : box(aw, 12, 4, 40, 32, .5)]);           // right arm
      var armL = part(ax, 24, -6, 'is-arm-l', [legacy ? box(aw, 12, 4, 40, 16) : box(aw, 12, 4, 32, 48), legacy ? null : box(aw, 12, 4, 48, 48, .5)]); // left arm
      var headIn = part(0, 24, 4, 'is-head', [box(8, 8, 8, 0, 0), box(8, 8, 8, 32, 0, 1)]);                       // head and hat
      addLooks(p, { head: [headIn, headIn], body: [bodyIn, bodyIn], arms: [armL, armR], legs: [legL, legR] }, aw / 2 - 1, colors);
    }

    // Auto colours for race features come from the skin, as in the game (LookRender): skin tone, hair, horn.
    var colors = [0xC8946B, 0x4A3020, 0x2E1E16];

    if (url) {
      var img = new Image();
      img.onload = function () { if (fig === state) draw(img.naturalHeight === 32 ? 32 : 64); };
      if (p.looks) sampleSkin(url, function (c) { colors = c; if (fig === state) draw(img.naturalHeight === 32 ? 32 : 64); });
      img.onerror = function () { if (fig === state) { url = null; host.classList.add('is-blank'); draw(64); } };
      img.src = url;
    } else {
      host.classList.add('is-blank');
    }
    draw(64);

    // turning: slow spin on its own, drag to turn, it starts spinning again 3 s after you let go
    function apply() { rot.style.transform = 'rotateX(' + state.rx + 'deg) rotateY(' + state.ry + 'deg)'; }
    function tick() {
      if (fig !== state) return;
      if (!state.drag && Date.now() > state.idleAt) state.ry += 0.25;
      apply();
      state.raf = requestAnimationFrame(tick);
    }
    stage.addEventListener('pointerdown', function (e) {
      state.drag = { x: e.clientX, y: e.clientY };
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', function (e) {
      if (!state.drag) return;
      state.ry += (e.clientX - state.drag.x) * 0.6;
      state.rx = Math.max(-35, Math.min(25, state.rx - (e.clientY - state.drag.y) * 0.4));
      state.drag = { x: e.clientX, y: e.clientY };
    });
    function release() { state.drag = null; state.idleAt = Date.now() + 3000; }
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) state.idleAt = Infinity;
    apply();
    state.raf = requestAnimationFrame(tick);
  }

  // ---------- race features on the 3D figure ----------
  // window.ORK_LOOKS (js/minecraft-looks.js) holds the same shapes the game draws (design/orkui/make_look_models.py).
  // players.json "looks": { part: { s: style, c: 0xRRGGBB or -1 = Auto } }. Model units: +x = the model's left,
  // y down, -z = the face; CSS here has the same x and y and +z towards the viewer, so z and the x/y turns flip.
  // bones: the box holders to hang things on, [left, right]; armX = how far an arm's middle is from its shoulder joint.
  function addLooks(p, bones, armX, auto) {
    var data = window.ORK_LOOKS, looks = p.looks;
    if (!data || !looks) return;
    Object.keys(looks).forEach(function (id) {
      var part = data.parts[id], sel = looks[id];
      if (!part || !sel) return;
      var m = part.styles[String(sel.s)];
      if (!m) return;
      var col = sel.c >= 0 ? sel.c : lookAuto(m.auto, auto);
      // the model's origin: the neck for the head (4 px under the head's centre), the top of the body (6 px above its centre)
      var limb = part.bone === 'arms' || part.bone === 'legs';
      var at = { head: [0, 4], body: [0, -6], arms: [-armX, -4], legs: [0, -6] }[part.bone], on = bones[part.bone];
      if (!at) return;
      function hang(side) {
        var h = el('div', 'mc-look' + (m.anim ? ' is-' + m.anim : ''));
        h.style.transform = 'translate3d(' + at[0] * side * PX + 'px,' + at[1] * PX + 'px,0)';
        on[side > 0 ? 0 : 1].appendChild(h);
        return h;
      }
      var host = hang(1), other = limb ? hang(-1) : host;
      m.groups.forEach(function (g) {
        if (g.mirror) { host.appendChild(lookGroup(g, 1, col, 'is-left')); other.appendChild(lookGroup(g, -1, col, 'is-right')); }
        else host.appendChild(lookGroup(g, 1, col, g.name === 'left' ? 'is-left' : g.name === 'right' ? 'is-right' : ''));
      });
    });
  }
  function lookAuto(from, auto) {
    if (from === 'hair') return auto[1];
    if (from === 'horn') return auto[2];
    if (from && from.charAt(0) === '#') return parseInt(from.slice(1), 16);
    return auto[0];
  }
  function lookGroup(g, side, col, cls) {
    var pz = g.pose, d = el('div', 'mc-look-g' + (cls ? ' ' + cls : '') + (g.name && /^s\d/.test(g.name) ? ' is-seg' : ''));
    d.style.transform = 'translate3d(' + pz[0] * side * PX + 'px,' + pz[1] * PX + 'px,' + -pz[2] * PX + 'px) rotateZ(' +
      pz[5] * side + 'rad) rotateY(' + -pz[4] * side + 'rad) rotateX(' + -pz[3] + 'rad)';
    var inner = el('div', 'mc-look-in');
    d.appendChild(inner);
    g.boxes.forEach(function (b) {
      var x = side > 0 ? b[0] : -b[0] - b[3];
      inner.appendChild(lookBox(x, b[1], b[2], b[3], b[4], b[5], col));
    });
    (g.children || []).forEach(function (c) { inner.appendChild(lookGroup(c, side, col, '')); });
    return d;
  }
  function shade(rgb, f) {
    var r = Math.min(255, Math.round((rgb >> 16 & 255) * f)), gg = Math.min(255, Math.round((rgb >> 8 & 255) * f)),
      b = Math.min(255, Math.round((rgb & 255) * f));
    return 'rgb(' + r + ',' + gg + ',' + b + ')';
  }
  function lookBox(x, y, z, w, h, d, col) {
    var b = el('div', 'mc-box mc-look-box');
    b.style.transform = 'translate3d(' + (x + w / 2) * PX + 'px,' + (y + h / 2) * PX + 'px,' + -(z + d / 2) * PX + 'px)';
    function f(fw, fh, tf, light) {
      var e = el('div', 'mc-face');
      e.style.width = fw * PX + 'px';
      e.style.height = fh * PX + 'px';
      e.style.left = -fw * PX / 2 + 'px';
      e.style.top = -fh * PX / 2 + 'px';
      e.style.background = shade(col, light);
      e.style.transform = tf;
      b.appendChild(e);
    }
    var hw = w * PX / 2, hh = h * PX / 2, hd = d * PX / 2;
    f(w, h, 'translateZ(' + hd + 'px)', 1);                       // front (the model's -z)
    f(w, h, 'rotateY(180deg) translateZ(' + hd + 'px)', 0.72);    // back
    f(d, h, 'rotateY(-90deg) translateZ(' + hw + 'px)', 0.84);    // sides
    f(d, h, 'rotateY(90deg) translateZ(' + hw + 'px)', 0.84);
    f(w, d, 'rotateX(90deg) translateZ(' + hh + 'px)', 1.12);     // top
    f(w, d, 'rotateX(-90deg) translateZ(' + hh + 'px)', 0.6);     // bottom
    return b;
  }
  /** [skin tone, hair, horn] from the skin, like the game: the commonest colour of the forehead rows and of the
   *  top of the head. Needs the skin served with CORS (GitHub Pages does); otherwise the fallbacks stay. */
  function sampleSkin(url, done) {
    var im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = function () {
      try {
        var w = im.naturalWidth, h = im.naturalHeight, k = w / 64;
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        var cx = cv.getContext('2d'); cx.drawImage(im, 0, 0);
        var px = cx.getImageData(0, 0, w, h).data;
        function mode(rects, def) {
          var bk = {}, best = null;
          rects.forEach(function (r) {
            for (var y = r[1] * k; y < r[3] * k; y++) for (var x = r[0] * k; x < r[2] * k; x++) {
              var i = (y * w + x) * 4;
              if (px[i + 3] < 128) continue;
              var key = (px[i] >> 5) << 6 | (px[i + 1] >> 5) << 3 | (px[i + 2] >> 5);
              var s = bk[key] || (bk[key] = [0, 0, 0, 0]);
              s[0]++; s[1] += px[i]; s[2] += px[i + 1]; s[3] += px[i + 2];
            }
          });
          Object.keys(bk).forEach(function (q) { if (!best || bk[q][0] > best[0]) best = bk[q]; });
          if (!best) return def;
          return Math.round(best[1] / best[0]) << 16 | Math.round(best[2] / best[0]) << 8 | Math.round(best[3] / best[0]);
        }
        var skin = mode([[8, 10, 16, 14]], 0xC8946B), hair = mode([[8, 0, 16, 8], [24, 8, 32, 10]], 0x4A3020);
        var horn = Math.round((hair >> 16 & 255) * 0.6) << 16 | Math.round((hair >> 8 & 255) * 0.6) << 8 | Math.round((hair & 255) * 0.6);
        done([skin, hair, horn]);
      } catch (e) { /* no CORS: keep the fallbacks */ }
    };
    im.src = url;
  }

  // ---------- roster controls ----------
  $('pl-search').addEventListener('input', renderPlayers);
  $('pl-sort').addEventListener('change', function () { sortKey = this.value; renderPlayers(); });

  function loadPlayers() {
    getJson('players.json').then(function (d) { players = d.players || []; })
      .catch(function () { players = []; })
      .then(function () {
        loadedPlayers = true;
        renderPlayers();
        if (view === 'player' && !fig) renderSheet();
      });
  }

  // ---------- map: a tiny tile viewer (no outside libraries) ----------
  // map/index.json: { generated, tileSize: 512, levels: [ { blocksPerPixel: 1, tiles: [[x, z], ...] }, ... ],
  //                   spawn: [x, z], path: "map/{level}/{x}_{z}.png" }
  function initMap(meta) {
    mapReady = true;
    var box = $('mc-map'), core = box.querySelector('.mc-map-core');
    var size = meta.tileSize || 512;
    var spawn = meta.spawn || [0, 0];
    var view = { x: spawn[0], z: spawn[1], bpp: 1 };   // centre in blocks, blocks per screen pixel
    var layer = el('div'); layer.style.position = 'absolute'; layer.style.inset = '0';
    box.insertBefore(layer, box.firstChild);
    // claims and the Låvendell ring are drawn on a canvas over the tiles (map/claims.json)
    var cv = el('canvas', 'mc-map-claims'), ctx = cv.getContext('2d');
    box.insertBefore(cv, layer.nextSibling);
    var tip = el('div', 'mc-map-tip'); tip.hidden = true; box.appendChild(tip);
    var cache = {};
    function levelFor(bpp) {
      var best = meta.levels[0];
      meta.levels.forEach(function (l) { if (l.blocksPerPixel <= Math.max(1, bpp)) best = l; });
      return best;
    }
    function draw() {
      var w = box.clientWidth, h = box.clientHeight;
      var lv = levelFor(view.bpp), li = meta.levels.indexOf(lv);
      var span = size * lv.blocksPerPixel, px = span / view.bpp, want = {};
      lv.tiles.forEach(function (tt) {
        var sx = (tt[0] * span - view.x) / view.bpp + w / 2, sz = (tt[1] * span - view.z) / view.bpp + h / 2;
        if (sx > w || sz > h || sx + px < 0 || sz + px < 0) return;
        var key = li + '/' + tt[0] + '_' + tt[1];
        want[key] = 1;
        var img = cache[key];
        if (!img) {
          img = cache[key] = el('img');
          img.src = DATA + meta.path.replace('{level}', li).replace('{x}', tt[0]).replace('{z}', tt[1]);
          img.alt = '';
          img.style.position = 'absolute'; img.style.imageRendering = 'pixelated'; img.draggable = false;
          // the club site's own style keeps every picture inside its box: a tile zoomed past the map's width was squeezed
          // and left a black gap beside it (26 Dec 2026)
          img.style.maxWidth = 'none'; img.style.maxHeight = 'none';
          layer.appendChild(img);
        }
        img.style.display = '';
        // whole pixels, each tile up to where the next begins: no hairlines between them
        var x0 = Math.round(sx), z0 = Math.round(sz);
        img.style.left = x0 + 'px'; img.style.top = z0 + 'px';
        img.style.width = Math.round(sx + px) - x0 + 'px'; img.style.height = Math.round(sz + px) - z0 + 'px';
      });
      Object.keys(cache).forEach(function (k) { if (!want[k]) cache[k].style.display = 'none'; });
      core.style.left = (spawn[0] - view.x) / view.bpp + w / 2 + 'px';
      core.style.top = (spawn[1] - view.z) / view.bpp + h / 2 + 'px';
      drawClaims(w, h);
    }
    function drawClaims(w, h) {
      var dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      var c = mapClaims || {};
      function sx(bx) { return (bx - view.x) / view.bpp + w / 2; }
      function sz(bz) { return (bz - view.z) / view.bpp + h / 2; }
      var cpx = 16 / view.bpp;
      (c.teams || []).forEach(function (tm) {
        var town = isTown(c, tm), col = town ? '#f7dc8e' : (tm.color || '#ffffff');
        var set = tm._set;
        if (!set) { set = tm._set = {}; tm.chunks.forEach(function (k) { set[k[0] + ',' + k[1]] = 1; }); }
        ctx.globalAlpha = town ? 0.16 : 0.3;
        ctx.fillStyle = col;
        tm.chunks.forEach(function (k) {
          var x = sx(k[0] * 16), z = sz(k[1] * 16);
          if (x > w || z > h || x + cpx < 0 || z + cpx < 0) return;
          ctx.fillRect(x, z, cpx + 0.5, cpx + 0.5);
        });
        // outline: only edges with no claimed neighbour of the same team
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = col;
        ctx.lineWidth = town ? 2 : 1.5;
        ctx.beginPath();
        tm.chunks.forEach(function (k) {
          var x = sx(k[0] * 16), z = sz(k[1] * 16);
          if (x > w || z > h || x + cpx < 0 || z + cpx < 0) return;
          if (!set[k[0] + ',' + (k[1] - 1)]) { ctx.moveTo(x, z); ctx.lineTo(x + cpx, z); }
          if (!set[k[0] + ',' + (k[1] + 1)]) { ctx.moveTo(x, z + cpx); ctx.lineTo(x + cpx, z + cpx); }
          if (!set[(k[0] - 1) + ',' + k[1]]) { ctx.moveTo(x, z); ctx.lineTo(x, z + cpx); }
          if (!set[(k[0] + 1) + ',' + k[1]]) { ctx.moveTo(x + cpx, z); ctx.lineTo(x + cpx, z + cpx); }
        });
        ctx.stroke();
        // a name over each team's land once it is big enough on screen (Låvendell has its own label)
        if (!town && tm.kind !== 'server' && tm.chunks.length) {
          var mx = 0, mz = 0;
          tm.chunks.forEach(function (k) { mx += k[0]; mz += k[1]; });
          mx = (mx / tm.chunks.length + 0.5) * 16; mz = (mz / tm.chunks.length + 0.5) * 16;
          if (Math.sqrt(tm.chunks.length) * cpx > 28) label(tm.name, sx(mx), sz(mz), 13, '#fff');
        }
      });
      // the world border (map/claims.json "border", a square from level.dat): the land past it is shaded and the edge
      // is drawn as a bright cold line with its name along every side in view
      var bd = c.border;
      if (bd && bd.size > 0) {
        var half = bd.size / 2, x0 = sx(bd.x - half), z0 = sz(bd.z - half), x1 = sx(bd.x + half), z1 = sz(bd.z + half);
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'rgba(4, 6, 14, 0.62)';
        ctx.beginPath();
        ctx.rect(-10, -10, w + 20, h + 20);
        ctx.rect(x0, z0, x1 - x0, z1 - z0);
        ctx.fill('evenodd');
        ctx.lineJoin = 'miter';
        ctx.strokeStyle = 'rgba(4, 6, 14, .9)'; ctx.lineWidth = 7;
        ctx.strokeRect(x0, z0, x1 - x0, z1 - z0);
        ctx.strokeStyle = '#8fdcff'; ctx.lineWidth = 3;
        ctx.strokeRect(x0, z0, x1 - x0, z1 - z0);
        var btxt = t('Verdensgrensen: ', 'World border: ') + fmtNum(half) + t(' blokker fra Låvendell', ' blocks from Låvendell');
        var bpx = view.bpp > 24 ? 12 : 14;
        ctx.font = '700 ' + bpx + "px Cinzel, Georgia, serif";
        var bw = ctx.measureText(btxt).width + 24;
        // [edge position, start, end, along x?, inward offset]
        [[z0, x0, x1, true, 16], [z1, x0, x1, true, -16], [x0, z0, z1, false, 16], [x1, z0, z1, false, -16]].forEach(function (e) {
          var lim = e[3] ? h : w, a = Math.max(e[1], 0), b = Math.min(e[2], e[3] ? w : h);
          if (e[0] < 0 || e[0] > lim || b - a < bw) return;
          var mid = (a + b) / 2;
          if (e[3]) { label(btxt, mid, e[0] + e[4], bpx, '#bfeaff'); return; }
          ctx.save();
          ctx.translate(e[0] + e[4], mid);
          ctx.rotate(e[4] > 0 ? Math.PI / 2 : -Math.PI / 2);
          label(btxt, 0, 0, bpx, '#bfeaff');
          ctx.restore();
        });
      }
      // villages of the charted lands (map/villages.json): a small marker, the name once zoomed in
      (mapVillages || []).forEach(function (v) {
        var x = sx(v.x), z = sz(v.z);
        if (x < -80 || z < -20 || x > w + 80 || z > h + 20) return;
        ctx.globalAlpha = 1;
        var st = villageState(v), d = 5 + (v.rank > 0 ? v.rank * 0.8 : 0);
        if (st) {
          // in trouble: a ring in its colour
          ctx.strokeStyle = st[1]; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.arc(x, z, d + 5, 0, Math.PI * 2); ctx.stroke();
        }
        if (v.outpost) {
          // a Wayguard outpost (23 Dec 2026): a blue shield, named at every zoom
          ctx.fillStyle = '#5b9bd5'; ctx.strokeStyle = 'rgba(10, 8, 16, .9)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x - 6, z - 7); ctx.lineTo(x + 6, z - 7); ctx.lineTo(x + 6, z);
          ctx.quadraticCurveTo(x + 6, z + 5, x, z + 8); ctx.quadraticCurveTo(x - 6, z + 5, x - 6, z); ctx.closePath();
          ctx.fill(); ctx.stroke();
          ctx.strokeStyle = '#f3ead2'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(x, z - 4); ctx.lineTo(x, z + 4); ctx.moveTo(x - 3, z - 1); ctx.lineTo(x + 3, z - 1); ctx.stroke();
          label(v.name, x, z - 17, view.bpp > 3 ? 12 : 14, '#bfe3ff');
          return;
        }
        ctx.fillStyle = v.ruin ? '#8f8a80' : v.state === 'fallen' ? '#bfe3ff' : '#f7dc8e'; ctx.strokeStyle = 'rgba(10, 8, 16, .9)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x, z - d); ctx.lineTo(x + d, z); ctx.lineTo(x, z + d); ctx.lineTo(x - d, z); ctx.closePath();
        ctx.fill(); ctx.stroke();
        if (view.bpp <= 6) label(v.name, x, z - 14 - (st ? 5 : 0), view.bpp > 3 ? 12 : 14, st ? st[1] : '#f3ead2');
      });
      var hv = c.haven;
      if (hv) {
        var hx = sx(hv.x), hz = sz(hv.z), r = hv.radius / view.bpp;
        ctx.globalAlpha = 0.85;
        ctx.setLineDash([6, 5]);
        ctx.strokeStyle = '#ff8a3d';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(hx, hz, r, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        label(hv.name || 'Låvendell', hx, hz - Math.max(18, Math.min(r * 0.55, 60)), view.bpp > 8 ? 13 : 17, '#f7dc8e');
      }
      ctx.globalAlpha = 1;
    }
    // Låvendell is the server team holding the spawn chunk ("home"); older data without it: any server team
    // "The village of X", or "The ruins of X" for a Ruin Town ("Ruins of X" in the game)
    function placeName(name) {
      var m = /^Ruins of (.+)$/.exec(name || '');
      return m ? t('Ruinene av ', 'The ruins of ') + m[1] : t('Landsbyen ', 'The village of ') + name;
    }

    // ---- how a village stands (28 Dec 2026): map/villages.json carries owner, rank, buildings, helpers and state (ORK
    // Core front/VillageStatus; whoever hides from this site stays unnamed there)
    var ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'], V_RANKS, V_COLD, V_KIND, V_STATES, vLang = null;
    function vWords() { // the page can change language while the map is open
      if (vLang === lang) return;
      vLang = lang;
      V_RANKS = [t('Grend', 'Hamlet'), t('Bygd', 'Village'), t('By', 'Town'), t('Festning', 'Stronghold')];
      V_COLD = ['', t('berørt av frost', 'touched by frost'), t('frossen', 'frosted'), t('i Kuldens grep', 'held by the Cold')];
      V_KIND = {
        hall: t('Bygdehus', 'Village Hall'), hearth: t('Arne', 'Hearth'), guard_house: t('Vakthus', 'Guard House'), guard_tower: t('Vakttårn', 'Guard Tower'),
        chapel: t('Ouhs kapell', 'Chapel of Ouh'), tavern: t('Vertshus', 'Tavern'), market: t('Marked', 'Market'), smithy: t('Smie', 'Smithy'),
        infirmary: t('Sykestue', 'Infirmary'), mill: t('Mølle', 'Mill'), cottage: t('Nybyggerhus', "Settlers' House"), training: t('Treningsplass', 'Training Yard'),
        stable: t('Stall', 'Stable'), well: t('Brønn', 'Well'), waystone: t('Vardehelligdom', 'Waystone Shrine')
      };
      V_STATES = {
        fallen: ['\u2744', '#bfe3ff', t('Har falt til Kulden', 'Fallen to the Cold')], dragon: ['\u2694', '#ff6b6b', t('En drage er over den', 'A dragon is over it')],
        siege: ['\u2694', '#ffb07a', t('Beleiret', 'Under siege')], pressed: ['\u2694', '#ff8a5c', t('Hardt presset av Kulden', 'Hard pressed by the Cold')],
        rift: ['\u2694', '#c08cff', t('Under angrep: en revne står åpen', 'Under attack: a rift is open')],
        dragon_coming: ['\u2694', '#ffb07a', t('En drage er på vei', 'A dragon is on its way')], scorched: ['\u26A0', '#d9a066', t('Svidd av en drage', 'Scorched by a dragon')],
        worn: ['\u26A0', '#e6c07b', t('Står, men bygningene er slitte', 'Standing, but its buildings are worn')]
      };
    }
    function villageState(v) { vWords(); return v.state ? V_STATES[v.state] || null : null; }
    function nearestVillage(bx, bz, reach) {
      var best = null, bd = reach;
      (mapVillages || []).forEach(function (v) { var d = Math.hypot(bx - v.x, bz - v.z); if (d <= bd) { bd = d; best = v; } });
      return best;
    }
    function nr(n) { return Number(n || 0).toLocaleString(t('nb-NO', 'en-GB')); }
    function villageCard(v) {
      vWords();
      var out = [];
      function row(cls) {
        var e = document.createElement('div'); e.className = cls || '';
        for (var i = 1; i < arguments.length; i++) e.appendChild(typeof arguments[i] === 'string' ? document.createTextNode(arguments[i]) : arguments[i]);
        out.push(e); return e;
      }
      function bold(s, cls) { var e = document.createElement('b'); e.textContent = s; if (cls) e.className = cls; return e; }
      row('mc-vt-name', placeName(v.name));
      var own = v.owner, who = v.outpost ? t('Veivaktens utpost: her tar du på deg oppdrag', 'Wayguard outpost: guild contracts are signed here')
        : !own ? t('Ingen holder den ennå', "Nobody's yet") : own.server ? t('Holdt åpen av Låvendell', 'Kept open by Låvendell')
        : own.hidden || !own.name ? t('Holdt av folk som ikke vil vises her', 'Held by people who keep off this map') : t('Holdt av ', 'Held by ') + own.name;
      if (v.ruin) { row('mc-vt-dim', t('Ingen bor her lenger', 'Nobody lives here any more')); return out; }
      if (v.rank != null) row('', bold(V_RANKS[v.rank] || '', 'mc-vt-r' + v.rank), (v.walled ? t(' med mur', ', walled') : '')
        + (v.next ? ' · ' + (v.points || 0) + t(' av ', ' of ') + v.next + t(' poeng til ', ' points to ') + V_RANKS[v.rank + 1].toLowerCase() : ''));
      if (own || v.outpost || v.rank != null) row('', who);
      var st = villageState(v);
      if (st || v.rank != null) row('mc-vt-state', (st ? st[0] + ' ' + st[2] + (v.state === 'siege' && v.days != null ? (v.days <= 1 ? t(', siste dag', ', last day') : ', ' + v.days + t(' dager igjen', ' days left')) : '')
        : '\u2714 ' + (v.built ? t('Står sterkt', 'Going strong') : t('Fredelig', 'At peace')))).style.color = st ? st[1] : '#7bd88f';
      if (v.built) row('mc-vt-list', v.built.map(function (b) {
        return (V_KIND[b[0]] || b[0]) + (b[1] ? ' ' + (ROMAN[b[1]] || b[1]) : '') + (b[3] < 0 ? '' : !b[1] && !b[4] ? ' (' + t('merket opp', 'marked out') + ')' : b[3] > b[1] ? ' (' + t('bygges, ', 'being built, ') + b[4] + ' %)'
          : b[3] ? ' (' + t('repareres, ', 'repairs, ') + b[4] + ' %)' : b[2] < 100 ? ' (' + t('slitt, ', 'worn, ') + b[2] + ' %)' : '');
      }).join(', '));
      else if (v.rank != null) row('mc-vt-dim', t('Ingenting er bygd her ennå', 'Nothing built here yet'));
      if (v.top && v.top.length) {
        var nm = function (h) { return h[0] || t('en stille hjelper', 'a quiet helper'); };
        row('', t('Mest materialer: ', 'Most materials: '), bold(nm(v.top[0])), ' (' + nr(v.top[0][1]) + t(' blokker verdt)', ' blocks\u2019 worth)')
          + (v.top.length > 1 ? t(', så ', ', then ') + v.top.slice(1).map(function (h) { return nm(h) + ' (' + nr(h[1]) + ')'; }).join(', ') : '')
          + (v.helpers > v.top.length ? t(' og ', ' and ') + (v.helpers - v.top.length) + t(' til', ' more') : ''));
      }
      if (v.cold) row('mc-vt-dim', t('Landet rundt er ', 'The land around it is ') + V_COLD[v.cold]);
      return out;
    }

    function isTown(c, tm) {
      if (tm.kind !== 'server') return false;
      var any = (c.teams || []).some(function (o) { return o.home; });
      return any ? !!tm.home : true;
    }
    function label(text, x, y, px, col) {
      ctx.globalAlpha = 1;
      ctx.font = '700 ' + px + "px Cinzel, Georgia, serif";
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(10, 8, 16, .85)'; ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = col; ctx.fillText(text, x, y);
    }
    // hover: whose land is this?
    function whoAt(bx, bz) {
      var c = mapClaims || {};
      var bd = c.border;
      if (bd && bd.size > 0 && (Math.abs(bx - bd.x) > bd.size / 2 || Math.abs(bz - bd.z) > bd.size / 2))
        return t('Utenfor verdensgrensen: her slutter dalen', 'Beyond the world border: the Dale ends here');
      var key = Math.floor(bx / 16) + ',' + Math.floor(bz / 16), hit = null;
      (c.teams || []).forEach(function (tm) { if (!hit && tm._set && tm._set[key]) hit = tm; });
      var vh = nearestVillage(bx, bz, Math.max(80, 9 * view.bpp));
      if (vh && !(hit && isTown(c, hit))) return villageCard(vh);
      if (hit && isTown(c, hit)) return t('Låvendell', 'Låvendell');
      if (hit && hit.kind === 'server') {
        // land the server holds out in the dale: since 18 Dec 2026 each village has its own team named after it;
        // older catch-all teams fall back to the nearest village on the map
        var own = null, nv = null, nd = 1e9;
        (mapVillages || []).forEach(function (v) {
          if (v.name === hit.name) own = v;
          var d = Math.hypot(bx - v.x, bz - v.z);
          if (d < nd && d <= 200) { nd = d; nv = v; }
        });
        var pl = own || nv;
        return pl ? villageCard(pl)
                  : t('Holdt åpen av Låvendell', 'Kept open by Låvendell');
      }
      if (hit) {
        var near = nearestVillage(bx, bz, 240); // the claimed land around a village counts as the village
        return near && near.owner && near.owner.name === hit.name ? villageCard(near) : t('Land som tilhører ', 'Land of ') + hit.name;
      }
      var hv = c.haven;
      if (hv && Math.hypot(bx - hv.x, bz - hv.z) <= hv.radius)
        return t('Låvendells trygge sone: ingen monstre', "Låvendell's safe haven: no monsters");
      return null;
    }
    function showTip(e) {
      var r = box.getBoundingClientRect(), mx = e.clientX - r.left, mz = e.clientY - r.top;
      var bx = view.x + (mx - r.width / 2) * view.bpp, bz = view.z + (mz - r.height / 2) * view.bpp;
      var who = whoAt(bx, bz);
      if (!who) { tip.hidden = true; return; }
      var card = typeof who !== 'string';
      tip.classList.toggle('mc-vt', card);
      tip.textContent = card ? '' : who;
      if (card) who.forEach(function (n) { tip.appendChild(n); });
      tip.hidden = false;
      // on the side of the pointer where there is room
      var w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.max(4, mx + 14 + w > r.width ? mx - w - 10 : mx + 14) + 'px';
      tip.style.top = Math.max(4, mz + 14 + h > r.height ? mz - h - 10 : mz + 14) + 'px';
    }
    box.addEventListener('mousemove', function (e) {
      if (drag) { tip.hidden = true; return; }
      showTip(e);
    });
    box.addEventListener('mouseleave', function () { tip.hidden = true; });
    mapRedraw = draw;
    var drag = null;
    box.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }; box.setPointerCapture(e.pointerId); });
    box.addEventListener('pointermove', function (e) {
      if (!drag) return;
      if (Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) > 8) drag.moved = true;
      view.x -= (e.clientX - drag.x) * view.bpp; view.z -= (e.clientY - drag.y) * view.bpp;
      drag.x = e.clientX; drag.y = e.clientY; draw();
    });
    box.addEventListener('pointerup', function (e) {
      if (drag && !drag.moved && e.pointerType !== 'mouse') showTip(e); // no hovering on a phone: a tap does it
      drag = null;
    });
    box.addEventListener('wheel', function (e) {
      e.preventDefault();
      var r = box.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, mz = e.clientY - r.top - r.height / 2;
      var bx = view.x + mx * view.bpp, bz = view.z + mz * view.bpp;
      view.bpp = Math.min(64, Math.max(0.25, view.bpp * (e.deltaY > 0 ? 1.25 : 0.8)));
      view.x = bx - mx * view.bpp; view.z = bz - mz * view.bpp;
      draw(); if (!tip.hidden) showTip(e);
    }, { passive: false });
    window.addEventListener('resize', draw);
    box.style.touchAction = 'none';
    draw();
  }
  // ---------- the Auction Hall (auction.json from ORK Core's web export: open lots and the last sales) ----------
  var auction = null, ahQuery = '';
  function loadAuction() {
    getJson('auction.json').then(function (a) {
      if (!a || !a.listings) return;
      auction = a;
      $('ah').hidden = false;
      $('ah-none').hidden = true;
      renderAuction();
    }).catch(function () { /* no auction house data */ });
  }
  function renderAuction() {
    if (!auction) return;
    var list = $('ah-list');
    itemTipHide();
    list.innerHTML = '';
    var q = ahQuery.trim().toLowerCase();
    var rows = auction.listings.filter(function (l) {
      if (!q) return true;
      return (l.item.name || '').toLowerCase().indexOf(q) >= 0 || (l.seller || '').toLowerCase().indexOf(q) >= 0 ||
        (l.item.id || '').toLowerCase().indexOf(q) >= 0;
    });
    $('ah-count').textContent = auction.listings.length
      ? fmtNum(auction.listings.length) + (auction.hall ? t(' på auksjon', (auction.listings.length === 1 ? ' lot' : ' lots') + ' up for auction')
        : t(' varer til salgs', ' items for sale')) + ' · ' + t('oppdatert ', 'updated ') + ago(auction.generated)
      : '';
    renderSales(q);
    if (!rows.length) {
      list.appendChild(el('p', 'mc-ah-empty', auction.listings.length ? t('Ingen treff.', 'Nothing matches.')
        : t('Ingen varer til salgs akkurat nå. Åpne Auksjonshallen i spillet (/auction) for å legge ut noe.',
          'Nothing for sale right now. Open the Auction Hall in game (/auction) to put something up.')));
      return;
    }
    rows.forEach(function (l) {
      var d = el('div', 'mc-ah-row');
      d.appendChild(itemIcon(l.item));
      var mid = el('div', 'mc-ah-mid');
      var nm = el('b', 'mc-ah-name', l.item.name || l.item.id);
      if (l.item.color) nm.style.color = l.item.color;
      mid.appendChild(nm);
      var sub = el('small');
      sub.textContent = '×' + fmtNum(l.quantity) + (l.seller ? ' · ' + l.seller : '') +
        (l.expires ? ' · ' + t('slutter ', 'ends ') + untilText(l.expires) : '');
      mid.appendChild(sub);
      d.appendChild(mid);
      var pr = el('div', 'mc-ah-price');
      pr.appendChild(coinRow(Math.round(l.price), 'is-small'));
      var sp = Math.round(l.price);
      if (auction.hall) {
        // the Auction Hall: the price is for the whole lot, and it is a bid, not a fixed price
        var how = l.bids ? t('høyeste bud · ', 'top bid · ') + l.bids + (l.bids === 1 ? t(' bud', ' bid') : t(' bud', ' bids'))
          : t('startpris', 'starting price');
        if (l.buyNow) how += ' · ' + t('kjøp nå ', 'buy now ') + fmtNum(l.buyNow);
        pr.appendChild(el('small', '', fmtNum(sp) + (sp === 1 ? ' spur' : ' spurs') + ' · ' + how));
      } else {
        pr.appendChild(el('small', '', fmtNum(sp) + (sp === 1 ? ' spur' : ' spurs') + (l.quantity > 1 ? t(' per stk.', ' each') : '')));
      }
      d.appendChild(pr);
      itemTipOn(d, l.item);
      list.appendChild(d);
    });
  }
  // what sold lately (lots that went unsold are not in the export): price, and bought outright or after how many bids
  function renderSales(q) {
    var box = $('ah-soldbox'), list = $('ah-sold');
    if (!box || !list) return;
    var sales = (auction.sales || []).filter(function (s) {
      if (!s.item) return false;
      if (!q) return true;
      return (s.item.name || '').toLowerCase().indexOf(q) >= 0 || (s.item.id || '').toLowerCase().indexOf(q) >= 0;
    }).slice(0, 24);
    list.innerHTML = '';
    box.hidden = !sales.length;
    sales.forEach(function (s) {
      var d = el('div', 'mc-ah-row mc-ah-row--sold');
      d.appendChild(itemIcon(s.item));
      var mid = el('div', 'mc-ah-mid');
      var nm = el('b', 'mc-ah-name', s.item.name || s.item.id);
      if (s.item.color) nm.style.color = s.item.color;
      mid.appendChild(nm);
      mid.appendChild(el('small', '', '×' + fmtNum(s.quantity || 1) + (s.time ? ' · ' + t('solgt ', 'sold ') + ago(s.time) : '')));
      d.appendChild(mid);
      var pr = el('div', 'mc-ah-price');
      var sp = Math.round(s.price || 0);
      pr.appendChild(coinRow(sp, 'is-small'));
      var how = s.kind === 'buynow' ? t('kjøpt direkte', 'bought outright')
        : (s.bids || 0) + ((s.bids || 0) === 1 ? t(' bud', ' bid') : t(' bud', ' bids'));
      pr.appendChild(el('small', '', fmtNum(sp) + (sp === 1 ? ' spur' : ' spurs') + ' · ' + how));
      d.appendChild(pr);
      itemTipOn(d, s.item);
      list.appendChild(d);
    });
  }
  function untilText(ms) {
    var m = Math.round((ms - Date.now()) / 60000);
    if (m <= 0) return t('snart', 'soon');
    if (m < 60) return t('om ' + m + ' min', 'in ' + m + ' min');
    var h = Math.round(m / 60);
    if (h < 48) return t('om ' + h + ' t', 'in ' + h + ' h');
    return t('om ' + Math.round(h / 24) + ' d', 'in ' + Math.round(h / 24) + ' d');
  }

  function loadClaims() {
    getJson('map/villages.json').then(function (v) {
      if (!v || !v.villages) return;
      mapVillages = v.villages;
      if (mapRedraw) mapRedraw();
    }).catch(function () { /* no villages file yet */ });
    getJson('map/claims.json').then(function (c) {
      if (!c || !c.teams) return;
      mapClaims = c;
      if (mapRedraw) mapRedraw();
    }).catch(function () { /* no claims file yet */ });
  }
  function loadMap() {
    loadClaims();
    getJson('map/index.json').then(function (m) {
      if (!m || !m.levels || !m.levels.length) return;
      mapMeta = m;
      $('map-box').hidden = false;
      $('map-none').hidden = true;
      $('map-updated').textContent = t('Tegnet ', 'Drawn ') + fmtTime(m.generated);
      if (view === 'map' && !mapReady) initMap(m);
    }).catch(function () { /* no map yet */ });
  }

  // ---------- pictures ----------
  (function () {
    var box = $('mc-gallery');
    if (!box || !window.HTMLDialogElement) return; // without a dialog the links simply open the picture
    var pics = [].slice.call(box.querySelectorAll('.mc-pic')), at = 0;
    var d = document.createElement('dialog');
    d.className = 'mc-show';
    d.innerHTML = '<figure><img alt=""><figcaption></figcaption></figure><button type="button" data-go="-1">&#8249;</button>' +
      '<button type="button" data-go="1">&#8250;</button><button type="button" data-go="0">&#215;</button>';
    document.body.appendChild(d);
    function show(i) {
      at = (i + pics.length) % pics.length;
      var cap = pics[at].querySelector('.mc-pic-cap span[lang="' + lang + '"]').textContent, img = d.querySelector('img');
      img.src = pics[at].href;
      img.alt = cap;
      d.querySelector('figcaption').textContent = cap;
      d.querySelector('[data-go="-1"]').setAttribute('aria-label', t('Forrige bilde', 'Previous picture'));
      d.querySelector('[data-go="1"]').setAttribute('aria-label', t('Neste bilde', 'Next picture'));
      d.querySelector('[data-go="0"]').setAttribute('aria-label', t('Lukk', 'Close'));
      if (!d.open) d.showModal();
    }
    box.addEventListener('click', function (e) {
      var a = e.target.closest('.mc-pic');
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      show(pics.indexOf(a));
    });
    d.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (b) { var g = +b.getAttribute('data-go'); if (g) show(at + g); else d.close(); }
      else if (e.target === d || e.target.tagName === 'FIGURE') d.close();
    });
    d.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') show(at - 1);
      if (e.key === 'ArrowRight') show(at + 1);
    });
  })();

  // ---------- start ----------
  setLang(lang);
  route();
  loadStatus();
  loadPlayers();
  loadMap();
  setInterval(loadStatus, 60000);
  setInterval(function () { if (view !== 'player') loadPlayers(); }, 300000);
  setInterval(loadClaims, 600000);
  loadAuction();
  setInterval(loadAuction, 600000);
  (function () {
    var q = $('ah-search');
    if (q) q.addEventListener('input', function () { ahQuery = q.value; renderAuction(); });
  })();
  setInterval(renderStatus, 1000);
})();
