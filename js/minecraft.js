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
  var PROFILE_ZIP = '';                                    // link to the newest CurseForge profile zip ('' = hidden)
  var TZ = 'Europe/Oslo';
  var STALE_MIN = 25;                                      // a status older than this = server unavailable

  var page = document.body;
  var lang = /^(nb|en)$/.test(qs.get('lang') || '') ? qs.get('lang') : (localStorage.getItem('ork_mc_lang') || 'nb');
  var status = null, players = [], loadedPlayers = false, sortKey = 'level', view = 'gate', mapMeta = null, mapReady = false;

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
  var ALIASES = { install: 'join', 'step-curseforge': 'join', 'step-zip': 'join', rules: 'about', features: 'about',
    skilltree: 'about', status: 'players', map: 'players' };
  var VIEWS = { gate: 1, about: 1, join: 1, players: 1, player: 1 };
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
    if (view === 'players' && mapMeta && !mapReady) initMap(mapMeta);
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
  var zip = $('zip-link');
  if (PROFILE_ZIP) zip.href = PROFILE_ZIP; else zip.parentNode.style.display = 'none';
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
    var echo = status && status.nextEchoReset > now ? status.nextEchoReset : nextOslo(5, 1);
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
      b.classList.remove('is-online', 'is-down', 'is-restarting');
      b.classList.add('is-' + state);
    });
    setText('title', title);
    setText('msg', msg);
    setText('short', short);
    setText('online', online);
    setText('names', names);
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
    ['ironworks', 'Ironworks', 'Jernverket', '⚒']];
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
      return !q || [p.name, p.race, p['class'], p.title].join(' ').toLowerCase().indexOf(q) >= 0;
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
      if (p.title) tx.appendChild(el('span', 'mc-pc-title', p.title));
      tx.appendChild(el('span', 'mc-pc-line', [p.race, p['class']].filter(Boolean).join(' · ') || t('Ingen rase valgt ennå', 'No race chosen yet')));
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

  // ---------- one player: the character sheet ----------
  function renderSheet() {
    var box = $('pl-sheet');
    if (!loadedPlayers) { box.innerHTML = ''; box.appendChild(el('p', 'mc-sheet-missing', t('Henter ...', 'Loading ...'))); return; }
    var p = players.filter(function (x) { return x.name.toLowerCase() === String(sheetName || '').toLowerCase(); })[0];
    stopFigure();
    box.innerHTML = '';
    if (!p) {
      box.appendChild(el('p', 'mc-sheet-missing', t('Fant ingen eventyrer med det navnet.', 'No adventurer by that name.')));
      return;
    }
    document.title = p.name + ' · The Dale of Ouh';

    // left: stage with the 3D figure
    var stage = el('div', 'mc-stage');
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
    if (p.title) hd.appendChild(el('p', 'mc-sheet-title', p.title));
    var line = el('div', 'mc-sheet-line');
    if (p.race) line.appendChild(el('span', 'mc-chip', p.race));
    if (p['class']) line.appendChild(el('span', 'mc-chip', p['class']));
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
    if (p.bank !== undefined) foot.push(t('Banken: ', 'Bank: ') + (typeof p.bank === 'number' ? fmtNum(p.bank) + ' spurs' : p.bank));
    if (foot.length) r.appendChild(el('p', 'mc-sheet-foot', foot.join(' · ')));
    box.appendChild(r);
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
      // a pivot at (x, y) in skin pixels from the feet (y up); the box hangs from it by dy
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
      }
      var ax = 4 + aw / 2;
      part(-2, 12, -6, '', [box(4, 12, 4, 0, 16), legacy ? null : box(4, 12, 4, 0, 32, .5)]);                       // right leg
      part(2, 12, -6, '', [legacy ? box(4, 12, 4, 0, 16) : box(4, 12, 4, 16, 48), legacy ? null : box(4, 12, 4, 0, 48, .5)]); // left leg
      part(0, 18, 0, '', [box(8, 12, 4, 16, 16), legacy ? null : box(8, 12, 4, 16, 32, .5)]);                        // body
      part(-ax, 24, -6, 'is-arm-r', [box(aw, 12, 4, 40, 16), legacy ? null : box(aw, 12, 4, 40, 32, .5)]);           // right arm
      part(ax, 24, -6, 'is-arm-l', [legacy ? box(aw, 12, 4, 40, 16) : box(aw, 12, 4, 32, 48), legacy ? null : box(aw, 12, 4, 48, 48, .5)]); // left arm
      part(0, 24, 4, 'is-head', [box(8, 8, 8, 0, 0), box(8, 8, 8, 32, 0, 1)]);                                    // head and hat
    }

    if (url) {
      var img = new Image();
      img.onload = function () { if (fig === state) draw(img.naturalHeight === 32 ? 32 : 64); };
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
    var view = { x: spawn[0], z: spawn[1], bpp: 2 };   // centre in blocks, blocks per screen pixel
    var layer = el('div'); layer.style.position = 'absolute'; layer.style.inset = '0';
    box.insertBefore(layer, box.firstChild);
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
          layer.appendChild(img);
        }
        img.style.display = '';
        img.style.left = sx + 'px'; img.style.top = sz + 'px';
        img.style.width = px + 'px'; img.style.height = px + 'px';
      });
      Object.keys(cache).forEach(function (k) { if (!want[k]) cache[k].style.display = 'none'; });
      core.style.left = (spawn[0] - view.x) / view.bpp + w / 2 + 'px';
      core.style.top = (spawn[1] - view.z) / view.bpp + h / 2 + 'px';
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
    getJson('map/index.json').then(function (m) {
      if (!m || !m.levels || !m.levels.length) return;
      mapMeta = m;
      $('map').hidden = false;
      $('map-updated').textContent = t('Tegnet ', 'Drawn ') + fmtTime(m.generated);
      if (view === 'players' && !mapReady) initMap(m);
    }).catch(function () { /* no map yet */ });
  }

  // ---------- start ----------
  setLang(lang);
  route();
  loadStatus();
  loadPlayers();
  loadMap();
  setInterval(loadStatus, 60000);
  setInterval(function () { if (view !== 'player') loadPlayers(); }, 300000);
  setInterval(renderStatus, 1000);
})();
