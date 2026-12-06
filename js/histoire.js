/* ==========================================================================
   Machine à remonter le temps : séries d’images réelles, façon « historique » de Google Earth.
   Trois archives ouvertes, sans clé :
   - Esri World Imagery Wayback : haute résolution, versions publiées depuis 2014 ;
   - Sentinel-2 sans nuages (EOX) : une mosaïque par an, 10 m, 2016 → 2025 ;
   - NASA MODIS Terra : 250 m, une image par an et par mois choisi, 2000 → aujourd’hui.
   Chaque série se parcourt au curseur, se lit en film, se suit sur la frise des pluies
   et se compare par le rideau (avant / après).
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app, CFG = window.CONFIG;
  if (!A || !window.L || !$('#tmSlider')) return;
  const map = A.map;

  function $(s) { return document.querySelector(s); }
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const pad = n => String(n).padStart(2, '0');
  const dmy = ms => { const d = new Date(ms); return pad(d.getUTCDate()) + '/' + pad(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear(); };
  const monthYear = ms => { const d = new Date(ms); return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  const isoDay = ms => new Date(ms).toISOString().slice(0, 10);

  const T = {
    src: null, items: [], idx: 0, a: 0, b: 0,
    cmp: false, sync: false, local: true, month: 9,
    playing: false, timer: null, tok: 0, wbKey: '', moveTimer: null,
    shown: { base: null, cmp: null }, note: ''
  };

  /* ---------- fabriques de couches ---------- */
  const WB_TILE = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/GoogleMapsCompatible/MapServer/tile/{rel}/{z}/{y}/{x}';
  const GIBS_TILE = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/{time}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg';
  const mkWayback = rel => pane => L.tileLayer(WB_TILE, {
    rel: rel, pane: pane, maxNativeZoom: 17, maxZoom: 19, crossOrigin: false,
    attribution: 'Esri World Imagery Wayback · Esri, Maxar, Earthstar Geographics'
  });
  const mkS2 = yr => pane => L.tileLayer('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-' + yr + '_3857/default/g/{z}/{y}/{x}.jpg', {
    pane: pane, maxNativeZoom: 13, maxZoom: 17, crossOrigin: false,
    attribution: '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> par EOX IT Services GmbH (contient des données Copernicus Sentinel ' + yr + ' modifiées)'
  });
  const mkModis = day => pane => L.tileLayer(GIBS_TILE, {
    time: day, pane: pane, maxNativeZoom: 9, maxZoom: 17, crossOrigin: false,
    attribution: 'Imagerie © NASA GIBS / EOSDIS · MODIS Terra'
  });

  /* ---------- catalogue Wayback ---------- */
  let catPromise = null;
  function catalog() {
    if (catPromise) return catPromise;
    catPromise = (async () => {
      try {
        const r = await fetch('https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const list = [];
        Object.keys(j).forEach(k => {
          const m = /(\d{4}-\d{2}-\d{2})/.exec((j[k] && j[k].itemTitle) || '');
          if (m && isFinite(+k)) list.push({ num: +k, date: Date.parse(m[1] + 'T00:00:00Z') });
        });
        if (list.length < 20) throw new Error('catalogue trop court');
        list.sort((x, y) => y.date - x.date);
        return { list: list, live: true };
      } catch (e) {
        console.warn('Catalogue Wayback en ligne indisponible, liste de secours utilisée.', e);
        const list = String(window.WAYBACK_FALLBACK || '').split(',').filter(Boolean).map(s => {
          const p = s.split(':'); return { num: +p[1], date: Date.parse(p[0] + 'T00:00:00Z') };
        });
        list.sort((x, y) => y.date - x.date);
        return { list: list, live: false };
      }
    })();
    return catPromise;
  }

  /* Tuile (niveau 13) sous le centre de la carte */
  function tileOf(lat, lng, z) {
    const n = Math.pow(2, z), r = lat * Math.PI / 180;
    return {
      z: z,
      x: Math.floor((lng + 180) / 360 * n),
      y: Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)
    };
  }
  async function tilemap(rel, t) {
    const r = await fetch('https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tilemap/' + rel + '/' + t.z + '/' + t.y + '/' + t.x);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (!j || !j.data || j.data[0] !== 1) return null;
    return {
      sel: (j.select && j.select[0] != null) ? j.select[0] : rel,
      size: (j.size && j.size[0] != null) ? j.size[0] : null
    };
  }
  /* Versions dont l’image de CETTE tuile diffère de la précédente (même principe que l’application Esri) */
  async function localReleases(cat, t) {
    const idx = new Map(cat.map((c, i) => [c.num, i]));
    const found = [];
    let i = 0, guard = 0;
    while (i < cat.length && guard++ < 70) {
      const a = await tilemap(cat[i].num, t);
      if (!a) break;
      found.push(a);
      const at = idx.get(a.sel);
      if (at === undefined) break;
      i = at + 1;
    }
    const out = [];
    found.forEach((f, k) => {
      const older = found[k + 1];
      if (older && older.size != null && older.size === f.size) return;   // même image qu’une version plus ancienne
      const c = cat[idx.get(f.sel)];
      if (c) out.push(c);
    });
    return out;
  }

  /* ---------- séries ---------- */
  async function buildWayback() {
    const cat = await catalog();
    let list = cat.list, mode = 'toutes';
    if (T.local) {
      const c = map.getCenter();
      const t = tileOf(c.lat, c.lng, 13);
      T.wbKey = t.x + '/' + t.y;
      try {
        const loc = await localReleases(cat.list, t);
        if (loc.length >= 2) { list = loc; mode = 'locales'; }
      } catch (e) { console.warn('Détection des changements locaux impossible.', e); }
    }
    T.note = mode === 'locales'
      ? list.length + ' images différentes à cet endroit, sur ' + cat.list.length + ' versions publiées par Esri.' + (cat.live ? '' : ' (liste de secours)')
      : cat.list.length + ' versions publiées par Esri' + (T.local ? ' (le tri par changement n’a pas abouti : certaines sont identiques)' : '') + '.' + (cat.live ? '' : ' (liste de secours)');
    return list.slice().reverse().map(c => ({
      id: 'wb' + c.num, date: c.date,
      label: monthYear(c.date),
      sub: 'Version Esri du ' + dmy(c.date) + ' · date de publication, la prise de vue peut être plus ancienne',
      short: dmy(c.date), make: mkWayback(c.num)
    }));
  }
  function buildS2() {
    T.note = 'Une mosaïque sans nuages par an, 10 m. Composée surtout d’images de l’été : bonne pour comparer d’une année à l’autre, pas pour une saison précise.';
    return CFG.s2Years.slice().sort((x, y) => x - y).map(y => ({
      id: 's2' + y, date: Date.UTC(y, 6, 15), label: String(y),
      sub: 'Sentinel-2 · mosaïque ' + y + ' sans nuages, 10 m', short: String(y), make: mkS2(y)
    }));
  }
  function buildModis() {
    const m = T.month, now = Date.now() - 4 * 864e5, out = [];
    for (let y = 2000; y <= new Date().getUTCFullYear(); y++) {
      const ms = Date.UTC(y, m - 1, 15);
      if (ms < Date.UTC(2000, 1, 24) || ms > now) continue;
      out.push({
        id: 'mo' + isoDay(ms), date: ms, label: MONTHS[m - 1] + ' ' + y,
        sub: 'MODIS Terra · image du ' + dmy(ms) + ', 250 m', short: MONTHS[m - 1].slice(0, 4) + '. ' + y,
        make: mkModis(isoDay(ms))
      });
    }
    T.note = 'Une image par an, le 15 de ' + MONTHS[m - 1] + '. Résolution de 250 m : le lac d’Al Massira se voit, pas les parcelles. Si un nuage gêne, changez de mois.';
    return out;
  }
  async function build(src) {
    if (src === 'wayback') return buildWayback();
    if (src === 's2') return buildS2();
    return buildModis();
  }

  /* ---------- affichage ---------- */
  function put(slot, it) {
    if (!it || T.shown[slot] === it.id) return;
    T.shown[slot] = it.id;
    A.putLayer(slot, it.make(slot === 'base' ? 'tilePane' : 'cmp'));
  }
  const nearest = ms => {
    let best = 0, bd = Infinity;
    T.items.forEach((it, i) => { const d = Math.abs(it.date - ms); if (d < bd) { bd = d; best = i; } });
    return best;
  };

  function fillSelects() {
    ['#tmA', '#tmB'].forEach(s => {
      const el = $(s); el.innerHTML = '';
      T.items.forEach((it, i) => el.add(new Option(it.label, i)));
    });
    const n = T.items.length;
    const ticks = $('#tmTicks'); ticks.innerHTML = '';
    if (n) [0, Math.floor((n - 1) / 2), n - 1].forEach((i, k) => {
      if (k === 1 && n < 5) return;
      const s = document.createElement('span'); s.textContent = T.items[i].label; ticks.appendChild(s);
    });
  }

  function render() {
    const n = T.items.length;
    const has = n > 0;
    ['#tmSlider', '#tmPlay', '#tmPrev', '#tmNext', '#tmA', '#tmB'].forEach(s => { $(s).disabled = !has; });
    if (!has) { $('#tmLabel').textContent = '–'; $('#tmSub').textContent = ''; $('#tmNote').textContent = T.note; return; }
    T.idx = Math.max(0, Math.min(n - 1, T.idx));
    T.a = Math.max(0, Math.min(n - 1, T.a)); T.b = Math.max(0, Math.min(n - 1, T.b));
    $('#tmSlider').max = n - 1; $('#tmSlider').value = T.idx;
    $('#tmA').value = T.a; $('#tmB').value = T.b;
    $('#tmSingle').hidden = T.cmp; $('#tmCmpRow').hidden = !T.cmp;
    const badges = $('#swipe').querySelectorAll('.tm-badge');
    badges.forEach(b => { b.hidden = !T.cmp; });
    if (T.cmp) {
      put('base', T.items[T.a]); put('cmp', T.items[T.b]);
      $('#tmBadgeL').textContent = T.items[T.a].short; $('#tmBadgeR').textContent = T.items[T.b].short;
      $('#tmLabel').textContent = T.items[T.a].label + '  →  ' + T.items[T.b].label;
      $('#tmSub').textContent = 'Curseur blanc sur la carte : à gauche l’avant, à droite l’après.';
    } else {
      put('base', T.items[T.idx]);
      $('#tmLabel').textContent = T.items[T.idx].label;
      $('#tmSub').textContent = T.items[T.idx].sub;
    }
    $('#tmNote').textContent = T.note;
    $('#tmSync').disabled = T.cmp;
  }

  function markSource() {
    document.querySelectorAll('#tmSrc button').forEach(b => {
      const on = b.dataset.src === T.src;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    });
    $('#tmMonthRow').hidden = T.src !== 'modis';
    $('#tmLocalRow').hidden = T.src !== 'wayback';
  }

  async function setSource(src, opts) {
    opts = opts || {};
    stop();
    const prev = { idx: T.items[T.idx] && T.items[T.idx].date, a: T.items[T.a] && T.items[T.a].date, b: T.items[T.b] && T.items[T.b].date };
    T.src = src; markSource();
    const tok = ++T.tok;
    $('#tmNote').textContent = src === 'wayback' ? 'Recherche des images qui changent à cet endroit…' : 'Chargement de la série…';
    let items = [];
    try { items = await build(src); } catch (e) { console.error(e); T.note = 'Série indisponible : vérifiez la connexion Internet.'; }
    if (tok !== T.tok) return;                       // une autre demande est passée devant
    T.items = items; T.shown = { base: T.shown.base, cmp: T.shown.cmp };
    fillSelects();
    const n = items.length;
    if (n) {
      T.idx = prev.idx && opts.keepDate ? nearest(prev.idx) : n - 1;
      T.a = prev.a && opts.keepDate ? nearest(prev.a) : 0;
      T.b = prev.b && opts.keepDate ? nearest(prev.b) : n - 1;
      if (opts.cmpYears) { T.a = nearest(Date.UTC(opts.cmpYears[0], 6, 15)); T.b = nearest(Date.UTC(opts.cmpYears[1], 6, 15)); }
    }
    render();
  }

  /* ---------- lecture, pas à pas ---------- */
  function stop() {
    T.playing = false; clearInterval(T.timer);
    $('#tmPlay').textContent = '▶'; $('#tmPlay').setAttribute('aria-label', 'Lecture');
  }
  function play() {
    if (!T.items.length || T.cmp) return;
    T.playing = true;
    $('#tmPlay').textContent = '❚❚'; $('#tmPlay').setAttribute('aria-label', 'Pause');
    if (T.idx >= T.items.length - 1) { T.idx = 0; render(); }
    T.timer = setInterval(() => {
      if (T.idx >= T.items.length - 1) { stop(); return; }
      T.idx++; render();
    }, 1300);
  }
  function step(d) { stop(); T.idx += d; render(); }

  /* ---------- comparaison ---------- */
  function setCompare(on) {
    stop();
    T.cmp = on; $('#tmCmp').checked = on;
    if (on) {
      if (!A.S.cmpOn) { $('#cmpOn').checked = true; A.setCompare(true, true); }
      T.shown.cmp = null;
      if (T.items.length) {
        const n = T.items.length;
        T.b = n - 1; T.a = T.idx < n - 1 ? T.idx : 0;
      }
    } else {
      T.shown.cmp = null;
      if (A.S.cmpOn) { $('#cmpOn').checked = false; A.setCompare(false); }
      if (T.items.length) T.idx = T.a;
    }
    render();
  }

  /* ---------- sites d’étude ---------- */
  const SITES = {
    massira: { c: [32.42, -7.54], z: 11 },
    bin: { c: [32.10, -6.46], z: 12 },
    hansali: { c: [32.69, -5.89], z: 12 },
    hassan: { c: [31.81, -6.82], z: 13 },
    tadla: { c: [32.33, -6.7], z: 10 }
  };
  async function goSite(key) {
    const s = SITES[key]; if (!s) return;
    map.setView(s.c, s.z);
    if (!T.src) {
      await setSource('s2');
      setCompare(true);
      T.a = nearest(Date.UTC(2018, 6, 15)); T.b = nearest(Date.UTC(2024, 6, 15)); render();
    }
    /* si une série Wayback est ouverte, sa liste se met à jour toute seule après le déplacement */
  }

  /* ---------- branchements ---------- */
  document.querySelectorAll('#tmSrc button').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.src === T.src) return;
    setSource(b.dataset.src, { keepDate: true });
  }));
  $('#tmSlider').addEventListener('input', e => { stop(); T.idx = +e.target.value; render(); });
  $('#tmPlay').addEventListener('click', () => (T.playing ? stop() : play()));
  $('#tmPrev').addEventListener('click', () => step(-1));
  $('#tmNext').addEventListener('click', () => step(1));
  $('#tmA').addEventListener('change', e => { T.a = +e.target.value; render(); });
  $('#tmB').addEventListener('change', e => { T.b = +e.target.value; render(); });
  $('#tmCmp').addEventListener('change', e => {
    if (!T.src) { e.target.checked = false; $('#tmNote').textContent = 'Choisissez d’abord une source d’images.'; return; }
    setCompare(e.target.checked);
  });
  $('#tmSync').addEventListener('change', e => { T.sync = e.target.checked; });
  $('#tmLocal').addEventListener('change', e => { T.local = e.target.checked; if (T.src === 'wayback') setSource('wayback', { keepDate: true }); });
  $('#tmMonth').addEventListener('change', e => { T.month = +e.target.value; if (T.src === 'modis') setSource('modis', { keepDate: true }); });
  $('#tmSite').addEventListener('change', e => { if (e.target.value) goSite(e.target.value); e.target.value = ''; });
  $('#cmpOn').addEventListener('change', e => { if (!e.target.checked && T.cmp) { T.cmp = false; T.shown.cmp = null; $('#tmCmp').checked = false; render(); } });

  /* La liste Wayback dépend du lieu : on la recalcule quand la carte s’est déplacée vers une autre tuile */
  map.on('moveend', () => {
    if (T.src !== 'wayback' || !T.local) return;
    clearTimeout(T.moveTimer);
    T.moveTimer = setTimeout(() => {
      const c = map.getCenter(), t = tileOf(c.lat, c.lng, 13);
      if (t.x + '/' + t.y !== T.wbKey) setSource('wayback', { keepDate: true });
    }, 1400);
  });

  (function initMonth() {
    const sel = $('#tmMonth');
    MONTHS.forEach((m, i) => sel.add(new Option(m, i + 1)));
    sel.value = T.month;
  })();

  /* ---------- crochets appelés par app.js ---------- */
  window.TM = {
    /* la frise des pluies a changé de mois : l’image suit */
    onTime(year, month) {
      if (!T.src || !T.sync || T.cmp || !T.items.length) return;
      clearTimeout(T.syncTimer);
      T.syncTimer = setTimeout(() => {
        const i = nearest(Date.UTC(year, month, 15));
        if (i !== T.idx) { T.idx = i; render(); }
      }, 350);
    },
    /* l’utilisateur a choisi un fond classique : la série n’est plus affichée à gauche */
    baseChanged() { stop(); T.shown.base = null; }
  };
})();
