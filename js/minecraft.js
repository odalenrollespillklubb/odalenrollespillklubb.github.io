/* Minecraft page (minecraft.html): status, players and map from the ORK server.
 * The server (ORK Core) writes status.json and players.json every 10 minutes and server_tools/web/push-stats.ps1
 * pushes them to a GitHub Pages repo. No cookies; the language choice is kept in localStorage. */
(function () {
  'use strict';

  // ---------- settings ----------
  var DATA = 'https://tirco.github.io/ork-mc-data/';      // where push-stats.ps1 publishes (ends with /)
  var q = new URLSearchParams(location.search).get('data'); // ?data=/test/ for a local preview
  if (q) DATA = q;
  var PROFILE_ZIP = '';                                    // link to the newest CurseForge profile zip ('' = hidden)
  var TZ = 'Europe/Oslo';
  var STALE_MIN = 25;                                      // a status older than this = server unavailable

  var page = document.body;
  var qlang = (location.search.match(/[?&]lang=(nb|en)/) || [])[1];
  var lang = qlang || localStorage.getItem('ork_mc_lang') || 'nb';
  var status = null, players = [], sortKey = 'level', sortAsc = false, openUuid = null;

  // ---------- language ----------
  function setLang(l) {
    lang = l;
    page.setAttribute('data-lang', l);
    document.documentElement.setAttribute('lang', l === 'nb' ? 'nb' : 'en');
    try { localStorage.setItem('ork_mc_lang', l); } catch (e) { /* private mode */ }
    renderStatus();
    renderPlayers();
  }
  function t(nb, en) { return lang === 'nb' ? nb : en; }
  document.getElementById('mc-lang').addEventListener('click', function () { setLang(lang === 'nb' ? 'en' : 'nb'); });

  // ---------- small helpers ----------
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function fmtNum(n) { return (n || 0).toLocaleString(lang === 'nb' ? 'nb-NO' : 'en-GB'); }
  function fmtTime(ms) {
    return new Date(ms).toLocaleString(lang === 'nb' ? 'nb-NO' : 'en-GB',
      { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function ago(ms) {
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
    return (d ? d + t('d ', 'd ') : '') + two(h) + ':' + two(m) + ':' + two(ss);
  }
  /** Next time it is `hour`:00 in Oslo (and the given weekday, 1 = Monday), searched hour by hour. */
  function nextOslo(hour, weekday) {
    var f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23', weekday: 'short' });
    var days = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
    var d = new Date(); d.setMinutes(0, 0, 0); d = new Date(d.getTime() + 3600000);
    for (var i = 0; i < 24 * 8; i++, d = new Date(d.getTime() + 3600000)) {
      var parts = f.formatToParts(d), h = -1, wd = 0;
      parts.forEach(function (p) { if (p.type === 'hour') h = +p.value; if (p.type === 'weekday') wd = days[p.value]; });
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

  // ---------- copy address ----------
  var copy = document.getElementById('mc-copy');
  copy.addEventListener('click', function () {
    var text = copy.getAttribute('data-copy');
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () {
      copy.classList.add('is-done');
      var old = copy.innerHTML;
      copy.innerHTML = '<span lang="nb">Kopiert!</span><span lang="en">Copied!</span>';
      setTimeout(function () { copy.innerHTML = old; }, 1600);
    }).catch(function () { window.prompt('Server address', text); });
  });

  // ---------- profile zip link and missing screenshots ----------
  var zip = document.getElementById('zip-link');
  if (PROFILE_ZIP) zip.href = PROFILE_ZIP; else zip.parentNode.style.display = 'none';
  document.querySelectorAll('.mc-shot img').forEach(function (img) {
    function gone() { img.parentNode.classList.add('is-missing'); }
    img.addEventListener('error', gone);
    // the error can fire before this script runs
    if (img.complete && img.naturalWidth === 0) gone();
  });

  // ---------- status ----------
  function renderStatus() {
    var box = document.getElementById('mc-status');
    var title = document.getElementById('st-title'), msg = document.getElementById('st-msg');
    box.classList.remove('is-online', 'is-down', 'is-restarting');
    var now = Date.now();
    var restart = status && status.nextRestart > now ? status.nextRestart : nextOslo(5);
    var echo = status && status.nextEchoReset > now ? status.nextEchoReset : nextOslo(5, 1);
    document.getElementById('st-restart').textContent = restart ? countdown(restart) : '-';
    document.getElementById('st-echo').textContent = echo ? countdown(echo) : '-';
    document.getElementById('st-restart').title = restart ? fmtTime(restart) : '';
    document.getElementById('st-echo').title = echo ? fmtTime(echo) : '';
    var names = document.getElementById('st-names');
    if (!status) {
      box.classList.add('is-down');
      title.textContent = t('Ingen kontakt med serveren', 'No contact with the server');
      msg.textContent = t('Serveren er utilgjengelig. Den kan være til vedlikehold. Spør på Discord for mer informasjon.',
        'The server is unavailable. It may be going through maintenance. Ask on Discord for more information.');
      names.textContent = '';
      return;
    }
    var age = (now - status.generated) / 60000;
    var stale = age > Math.max(STALE_MIN, (status.intervalMinutes || 10) * 2.5);
    document.getElementById('st-updated').textContent = ago(status.generated);
    document.getElementById('st-updated').title = fmtTime(status.generated);
    document.getElementById('st-day').textContent = status.day ? fmtNum(status.day) : '-';
    document.getElementById('st-season').textContent = status.season ? prettySeason(status.season) : '-';
    if (status.state === 'stopped' && age < 15) {
      box.classList.add('is-restarting');
      title.textContent = t('Starter på nytt', 'Restarting');
      msg.textContent = t('Serveren startet på nytt ' + fmtTime(status.generated) + '. Den er vanligvis oppe igjen innen et par minutter.',
        'The server restarted at ' + fmtTime(status.generated) + '. It is usually back within a couple of minutes.');
      document.getElementById('st-online').textContent = '0';
      names.textContent = '';
    } else if (status.state === 'stopped' || stale) {
      box.classList.add('is-down');
      title.textContent = t('Serveren er utilgjengelig', 'The server is unavailable');
      msg.textContent = t('Den kan være til vedlikehold. Spør på Discord for mer informasjon. Sist svar: ' + fmtTime(status.generated) + ' (' + ago(status.generated) + ').',
        'It may be going through maintenance. Ask on Discord for more information. Last answer: ' + fmtTime(status.generated) + ' (' + ago(status.generated) + ').');
      document.getElementById('st-online').textContent = '-';
      names.textContent = '';
    } else {
      box.classList.add('is-online');
      title.textContent = t('Serveren er oppe', 'The server is up');
      msg.textContent = '';
      document.getElementById('st-online').textContent = status.online + ' / ' + status.maxPlayers;
      names.textContent = (status.playersOnline || []).join(', ');
    }
  }
  function prettySeason(s) {
    var w = String(s).toLowerCase().replace(/_/g, ' ');
    var nb = { 'early spring': 'tidlig vår', 'mid spring': 'midt på våren', 'late spring': 'sen vår',
      'early summer': 'tidlig sommer', 'mid summer': 'midtsommer', 'late summer': 'sen sommer',
      'early autumn': 'tidlig høst', 'mid autumn': 'midt på høsten', 'late autumn': 'sen høst',
      'early winter': 'tidlig vinter', 'mid winter': 'midtvinter', 'late winter': 'sen vinter' };
    var out = lang === 'nb' && nb[w] ? nb[w] : w;
    return out.charAt(0).toUpperCase() + out.slice(1);
  }
  function loadStatus() {
    getJson('status.json').then(function (s) { status = s; renderStatus(); })
      .catch(function () { status = null; renderStatus(); });
  }

  // ---------- players ----------
  var GUILDS = [['merchants', "Merchants' Guild", 'Kjøpmannslauget'], ['wayguard', 'Wayguard', 'Wayguard'],
    ['granary', 'Granary', 'Kornlageret'], ['ironworks', 'Ironworks', 'Jernverket']];
  var STATS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

  function val(p, key) {
    var s = p.stats || {};
    switch (key) {
      case 'name': return (p.name || '').toLowerCase();
      case 'race': return p.race || '';
      case 'class': return p['class'] || '';
      case 'level': return (p.level || 0) * 1e9 + (p.xp || 0);
      case 'lastSeen': return p.online ? Date.now() * 2 : (p.lastSeen || 0);
      default: return s[key] || 0;
    }
  }

  function renderPlayers() {
    var body = document.getElementById('pl-body');
    if (!body) return;
    var q = (document.getElementById('pl-search').value || '').trim().toLowerCase();
    var list = players.filter(function (p) {
      return !q || [p.name, p.race, p['class'], p.title].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    list.sort(function (a, b) {
      var x = val(a, sortKey), y = val(b, sortKey);
      var c = typeof x === 'string' ? x.localeCompare(y) : x - y;
      return sortAsc ? c : -c;
    });
    document.querySelectorAll('#pl-table th').forEach(function (th) {
      th.classList.toggle('is-sorted', th.getAttribute('data-sort') === sortKey);
      th.classList.toggle('asc', sortAsc);
    });
    body.innerHTML = '';
    if (!list.length) {
      var tr = el('tr'), td = el('td', 'mc-empty', players.length ? t('Ingen treff.', 'No matches.') : t('Ingen spillere ennå.', 'No players yet.'));
      td.colSpan = 8; tr.appendChild(td); body.appendChild(tr);
    }
    list.forEach(function (p) {
      var s = p.stats || {};
      var tr = el('tr');
      if (p.uuid === openUuid) tr.className = 'is-open';
      var name = el('td');
      name.appendChild(document.createTextNode(p.name));
      if (p.online) { var dot = el('span', 'mc-online'); dot.title = t('Pålogget', 'Online'); name.appendChild(dot); }
      if (p.title) name.appendChild(el('span', 'mc-title', p.title));
      tr.appendChild(name);
      tr.appendChild(el('td', '', p.race || '-'));
      tr.appendChild(el('td', '', p['class'] || '-'));
      tr.appendChild(el('td', 'num', p.level || 1));
      tr.appendChild(el('td', 'num', fmtNum(s.mobKills)));
      tr.appendChild(el('td', 'num', fmtNum(s.deaths)));
      tr.appendChild(el('td', 'num', fmtNum(s.playHours)));
      tr.appendChild(el('td', '', p.online ? t('Nå', 'Now') : ago(p.lastSeen)));
      tr.addEventListener('click', function () { openPlayer(p.uuid === openUuid ? null : p.uuid); });
      body.appendChild(tr);
    });
    renderTotals();
    renderBoards();
    if (openUuid) openPlayer(openUuid, true);
  }

  function renderTotals() {
    var box = document.getElementById('mc-totals');
    var sum = function (k) { return players.reduce(function (a, p) { return a + ((p.stats || {})[k] || 0); }, 0); };
    var items = [
      [players.length, t('eventyrere', 'adventurers')],
      [Math.round(sum('playHours')), t('timer spilt', 'hours played')],
      [sum('mobKills'), t('monstre beseiret', 'monsters defeated')],
      [sum('deaths'), t('dødsfall', 'deaths')],
      [sum('blocksPlaced'), t('blokker plassert', 'blocks placed')],
      [Math.round(sum('distanceKm')), t('km reist', 'km travelled')]
    ];
    box.innerHTML = '';
    if (!players.length) return;
    items.forEach(function (it) {
      var d = el('div', 'mc-total');
      d.appendChild(el('strong', '', fmtNum(it[0])));
      d.appendChild(el('span', '', it[1]));
      box.appendChild(d);
    });
  }

  function renderBoards() {
    var box = document.getElementById('mc-boards');
    box.innerHTML = '';
    if (players.length < 2) return;
    var boards = [
      [t('Høyest nivå', 'Highest level'), function (p) { return p.level || 0; }, function (p) { return 'Lv ' + (p.level || 1); }],
      [t('Flest monstre', 'Most monsters'), function (p) { return (p.stats || {}).mobKills || 0; }, null],
      [t('Mest utforsket', 'Most explored'), function (p) { return ((p.discoveries || {}).biomes || {}).found || 0; }, function (p) { return (((p.discoveries || {}).biomes || {}).found || 0) + t(' biomer', ' biomes'); }],
      [t('Flest dødsfall', 'Most deaths'), function (p) { return (p.stats || {}).deaths || 0; }, null]
    ];
    boards.forEach(function (b) {
      var top = players.slice().sort(function (x, y) { return b[1](y) - b[1](x); }).filter(function (p) { return b[1](p) > 0; }).slice(0, 5);
      if (!top.length) return;
      var d = el('div', 'mc-board');
      d.appendChild(el('h4', '', b[0]));
      var ol = el('ol');
      top.forEach(function (p) {
        var li = el('li', '', p.name);
        li.appendChild(el('span', '', b[2] ? b[2](p) : fmtNum(b[1](p))));
        ol.appendChild(li);
      });
      d.appendChild(ol);
      box.appendChild(d);
    });
  }

  function kv(parent, k, v) {
    var row = el('div', 'mc-kv');
    row.appendChild(el('span', '', k));
    row.appendChild(el('b', '', v));
    parent.appendChild(row);
  }

  function openPlayer(uuid, keepScroll) {
    openUuid = uuid;
    var box = document.getElementById('pl-detail');
    document.querySelectorAll('#pl-body tr').forEach(function (tr) { tr.classList.remove('is-open'); });
    var p = players.filter(function (x) { return x.uuid === uuid; })[0];
    if (!p) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '';
    var close = el('button', 'mc-close', '×');
    close.setAttribute('aria-label', t('Lukk', 'Close'));
    close.addEventListener('click', function () { openPlayer(null); renderPlayers(); });
    box.appendChild(close);
    box.appendChild(el('h3', '', p.name + (p.title ? ', ' + p.title : '')));
    box.appendChild(el('p', 'mc-sub', [p.race, p['class'], 'Lv ' + (p.level || 1)].filter(Boolean).join(' · ')
      + ' · ' + (p.online ? t('pålogget nå', 'online now') : t('sist sett ', 'last seen ') + ago(p.lastSeen))));

    var grid = el('div', 'mc-player-grid');
    // character
    var c = el('div');
    c.appendChild(el('h4', '', t('Karakter', 'Character')));
    if (p.scores) {
      var sc = el('div', 'mc-scores');
      STATS.forEach(function (k) {
        var d = el('div');
        d.appendChild(el('b', '', p.scores[k]));
        d.appendChild(el('span', '', k.toUpperCase()));
        sc.appendChild(d);
      });
      c.appendChild(sc);
    }
    var span = Math.max(1, (p.xpNext || 0) - (p.xpLevel || 0));
    var pct = p.xpNext > p.xpLevel ? Math.min(100, Math.round(100 * ((p.xp || 0) - p.xpLevel) / span)) : 100;
    var bar = el('div', 'mc-bar'), fill = el('i'); fill.style.width = pct + '%'; bar.appendChild(fill);
    c.appendChild(bar);
    c.appendChild(el('div', 'mc-small', fmtNum(p.xp) + ' ORK XP' + (p.xpNext > p.xpLevel ? ' · ' + t('neste nivå ', 'next level ') + fmtNum(p.xpNext) : '')));
    if (p.bank !== undefined) kv(c, t('Banken', 'Bank'), typeof p.bank === 'number' ? fmtNum(p.bank) + ' spurs' : p.bank);
    if (p.advancements) kv(c, t('Advancements', 'Advancements'), p.advancements.done + ' / ' + p.advancements.total);
    grid.appendChild(c);
    // guilds
    var g = el('div');
    g.appendChild(el('h4', '', t('Laug', 'Guilds')));
    GUILDS.forEach(function (gg) {
      var x = (p.guilds || {})[gg[0]] || {};
      kv(g, lang === 'nb' ? gg[2] : gg[1], (x.rank || 'Initiate') + ' (' + (x.rep || 0) + ')');
    });
    grid.appendChild(g);
    // stats
    var s = p.stats || {}, st = el('div');
    st.appendChild(el('h4', '', t('Statistikk', 'Statistics')));
    [[t('Monstre beseiret', 'Monsters defeated'), s.mobKills], [t('Dødsfall', 'Deaths'), s.deaths],
      [t('Timer spilt', 'Hours played'), s.playHours], [t('Km reist', 'Km travelled'), s.distanceKm],
      [t('Blokker utvunnet', 'Blocks mined'), s.blocksMined], [t('Blokker plassert', 'Blocks placed'), s.blocksPlaced],
      [t('Ting laget', 'Items crafted'), s.itemsCrafted], [t('Fisk fanget', 'Fish caught'), s.fishCaught],
      [t('Dyr avlet', 'Animals bred'), s.animalsBred]].forEach(function (r) { kv(st, r[0], fmtNum(r[1])); });
    grid.appendChild(st);
    // discoveries
    var dsc = p.discoveries || {}, di = el('div');
    di.appendChild(el('h4', '', t('Oppdagelser', 'Discoveries')));
    [['biomes', 'Biomer', 'Biomes'], ['structures', 'Byggverk', 'Structures'], ['dimensions', 'Verdener', 'Dimensions'],
      ['bestiary', 'Bestiarium', 'Bestiary'], ['foods', 'Matretter smakt', 'Foods tasted'], ['crafted', 'Ting laget', 'Items crafted']]
      .forEach(function (r) {
        var x = dsc[r[0]];
        if (!x) return;
        kv(di, lang === 'nb' ? r[1] : r[2], x.total ? x.found + ' / ' + x.total : fmtNum(x.found));
      });
    if (p.farthest) kv(di, t('Lengst fra Kjernen', 'Farthest from the Core'), fmtNum(p.farthest) + ' ' + t('blokker', 'blocks'));
    grid.appendChild(di);
    box.appendChild(grid);
    var row = Array.prototype.filter.call(document.querySelectorAll('#pl-body tr'), function (tr) {
      return tr.firstChild && tr.firstChild.firstChild && tr.firstChild.firstChild.nodeValue === p.name;
    })[0];
    if (row) row.classList.add('is-open');
    if (!keepScroll) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  document.querySelectorAll('#pl-table th').forEach(function (th) {
    th.addEventListener('click', function () {
      var k = th.getAttribute('data-sort');
      if (k === sortKey) sortAsc = !sortAsc; else { sortKey = k; sortAsc = k === 'name' || k === 'race' || k === 'class'; }
      renderPlayers();
    });
  });
  document.getElementById('pl-search').addEventListener('input', renderPlayers);

  function loadPlayers() {
    getJson('players.json').then(function (d) { players = d.players || []; renderPlayers(); })
      .catch(function () { players = []; renderPlayers(); });
  }

  // ---------- map: a tiny tile viewer (no outside libraries) ----------
  // map/index.json: { generated, tileSize: 512, levels: [ { blocksPerPixel: 1, tiles: [[x, z], ...] }, ... ],
  //                   spawn: [x, z], path: "map/{level}/{x}_{z}.png" }
  function initMap(meta) {
    document.getElementById('map').hidden = false;
    document.getElementById('map-link').hidden = false;
    document.getElementById('map-updated').textContent = t('Tegnet ', 'Drawn ') + fmtTime(meta.generated);
    var box = document.getElementById('mc-map');
    var size = meta.tileSize || 512;
    var view = { x: (meta.spawn || [0, 0])[0], z: (meta.spawn || [0, 0])[1], bpp: 2 };  // centre in blocks, blocks per screen pixel
    var layer = el('div'); layer.style.position = 'absolute'; layer.style.inset = '0';
    box.appendChild(layer);
    var cache = {};
    function levelFor(bpp) {
      var best = meta.levels[0];
      meta.levels.forEach(function (l) { if (l.blocksPerPixel <= Math.max(1, bpp)) best = l; });
      return best;
    }
    function draw() {
      var w = box.clientWidth, h = box.clientHeight;
      var lv = levelFor(view.bpp), li = meta.levels.indexOf(lv);
      var span = size * lv.blocksPerPixel;                      // blocks per tile
      var px = span / view.bpp;                                  // screen pixels per tile
      var want = {};
      lv.tiles.forEach(function (tt) {
        var bx = tt[0] * span, bz = tt[1] * span;
        var sx = (bx - view.x) / view.bpp + w / 2, sz = (bz - view.z) / view.bpp + h / 2;
        if (sx > w || sz > h || sx + px < 0 || sz + px < 0) return;
        var key = li + '/' + tt[0] + '_' + tt[1];
        want[key] = 1;
        var img = cache[key];
        if (!img) {
          img = cache[key] = el('img');
          img.src = DATA + meta.path.replace('{level}', li).replace('{x}', tt[0]).replace('{z}', tt[1]);
          img.style.position = 'absolute'; img.style.imageRendering = 'pixelated'; img.draggable = false;
          layer.appendChild(img);
        }
        img.style.display = '';
        img.style.left = sx + 'px'; img.style.top = sz + 'px';
        img.style.width = px + 'px'; img.style.height = px + 'px';
      });
      Object.keys(cache).forEach(function (k) { if (!want[k]) cache[k].style.display = 'none'; });
    }
    var drag = null;
    box.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY }; box.setPointerCapture(e.pointerId); });
    box.addEventListener('pointermove', function (e) {
      if (!drag) return;
      view.x -= (e.clientX - drag.x) * view.bpp; view.z -= (e.clientY - drag.y) * view.bpp;
      drag = { x: e.clientX, y: e.clientY }; draw();
    });
    box.addEventListener('pointerup', function () { drag = null; });
    box.addEventListener('wheel', function (e) {
      e.preventDefault();
      var r = box.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, mz = e.clientY - r.top - r.height / 2;
      var bx = view.x + mx * view.bpp, bz = view.z + mz * view.bpp;
      view.bpp = Math.min(64, Math.max(0.25, view.bpp * (e.deltaY > 0 ? 1.25 : 0.8)));
      view.x = bx - mx * view.bpp; view.z = bz - mz * view.bpp;
      draw();
    }, { passive: false });
    window.addEventListener('resize', draw);
    box.style.touchAction = 'none';
    draw();
  }
  function loadMap() {
    getJson('map/index.json').then(function (m) { if (m && m.levels && m.levels.length) initMap(m); }).catch(function () { /* no map yet */ });
  }

  // ---------- start ----------
  setLang(lang);
  loadStatus();
  loadPlayers();
  loadMap();
  setInterval(loadStatus, 60000);
  setInterval(loadPlayers, 300000);
  setInterval(function () { if (status !== undefined) renderStatus(); }, 1000);
})();
