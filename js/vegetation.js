/* ==========================================================================
   NDVI (végétation) et NDWI (eau de surface) : séries temporelles MODIS pour un lieu.
   - Source en ligne : service « MODIS Global Subset » de l’ORNL DAAC (sans clé) :
     MOD13Q1 (NDVI, 250 m, 16 jours) et MOD09A1 (réflectances 500 m, 8 jours) pour le NDWI.
   - Secours : import d’un CSV exporté de Google Earth Engine (colonnes date, ndvi, ndwi).
   NDWI = (vert − proche infrarouge) / (vert + proche infrarouge) (McFeeters) : positif sur l’eau libre.
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app, BD = window.BASIN_DATA;
  if (!A || !document.querySelector('#vegGo') || typeof Chart === 'undefined') return;
  const $ = s => document.querySelector(s);
  const toast = A.toast, map = A.map;
  const API = 'https://modis.ornl.gov/rst/api/v1/';
  const pad = n => String(n).padStart(2, '0');
  const V = { name: '', series: null, busy: false, lat: null, lon: null };

  /* ---------- lieux ---------- */
  const polyCentroid = ring => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i], [x1, y1] = ring[i + 1], f = x0 * y1 - x1 * y0; a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
    }
    return a ? [cx / (3 * a), cy / (3 * a)] : ring[0];
  };
  const SITES = [];
  (BD && BD.perimeters && BD.perimeters.features || []).forEach(f => {
    const g = f.geometry, ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
    const c = polyCentroid(ring); SITES.push({ name: 'Périmètre · ' + f.properties.name, lat: c[1], lon: c[0] });
  });
  (BD && BD.dams || []).forEach(d => SITES.push({ name: 'Barrage ' + d.name + ' (mur du barrage)', lat: d.lat, lon: d.lng }));
  const sel = $('#vegSite');
  sel.add(new Option('Point cliqué sur la carte', 'click'));
  SITES.forEach((s, i) => sel.add(new Option(s.name, i)));

  function place() {
    if (sel.value === 'click') {
      const r = A.S.selRing; if (!r) return null;
      const ll = r.getLatLng(); return { lat: ll.lat, lon: ll.lng, name: $('#pName') && $('#pName').textContent && $('#pName').textContent !== '–' ? $('#pName').textContent : ll.lat.toFixed(3) + '° N, ' + Math.abs(ll.lng).toFixed(3) + '° O' };
    }
    return SITES[+sel.value];
  }
  function updLoc() {
    const p = place();
    $('#vegLoc').textContent = p ? 'Lieu : ' + p.name + ' (' + p.lat.toFixed(3) + '° N, ' + Math.abs(p.lon).toFixed(3) + '° O). Pour l’eau d’un lac, cliquez sur le lac lui-même.' : 'Cliquez sur la carte pour choisir un lieu, ou prenez-en un dans la liste.';
  }
  sel.addEventListener('change', updLoc);
  map.on('click', () => setTimeout(updLoc, 80));
  document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', updLoc));
  updLoc();

  /* ---------- service ORNL ---------- */
  async function getJSON(url) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  const bandCache = {};
  async function band(prod, re, fallback) {
    const k = prod + re;
    if (bandCache[k]) return bandCache[k];
    let b = fallback;
    try { const j = await getJSON(API + prod + '/bands'); const f = (j.bands || []).map(x => x.band).find(x => re.test(x)); if (f) b = f; } catch (e) { /* on garde le nom connu */ }
    return (bandCache[k] = b);
  }
  const dateOf = md => { const y = +md.slice(1, 5), d = +md.slice(5); const t = new Date(Date.UTC(y, 0, d)); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()); };
  async function listDates(prod, lat, lon, from) {
    const j = await getJSON(API + prod + '/dates?latitude=' + lat.toFixed(5) + '&longitude=' + lon.toFixed(5));
    return (j.dates || []).map(d => ({ md: d.modis_date, day: dateOf(d.modis_date) })).filter(d => d.day >= from).sort((a, b) => a.day < b.day ? -1 : 1);
  }
  async function subset(prod, b, lat, lon, d0, d1, lo, hi, fill) {
    const j = await getJSON(API + prod + '/subset?latitude=' + lat.toFixed(5) + '&longitude=' + lon.toFixed(5) + '&band=' + encodeURIComponent(b) +
      '&startDate=' + d0 + '&endDate=' + d1 + '&kmAboveBelow=1&kmLeftRight=1');
    const out = {};
    (j.subset || []).forEach(s => {
      const v = (s.data || []).filter(x => x !== fill && x >= lo && x <= hi);
      if (v.length) out[dateOf(s.modis_date)] = v.reduce((a, c) => a + c, 0) / v.length / 10000;
    });
    return out;
  }
  async function pool(jobs, n, tick) {
    let i = 0, done = 0;
    await Promise.all(Array.from({ length: n }, async () => {
      while (i < jobs.length) { const j = jobs[i++]; await j(); tick(++done / jobs.length); }
    }));
  }
  const chunks = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

  async function fetchSeries(p, years) {
    const from = years ? (new Date().getUTCFullYear() - years) + '-' + pad(new Date().getUTCMonth() + 1) + '-01' : '2000-02-01';
    const ck = 'veg:' + p.lat.toFixed(3) + ':' + p.lon.toFixed(3) + ':' + years;
    try { const c = JSON.parse(localStorage.getItem(ck) || 'null'); if (c && Date.now() - c.at < 3 * 864e5) return c.s; } catch (e) { /* sans cache */ }
    const [bN, bNir, bG] = await Promise.all([band('MOD13Q1', /NDVI$/i, '250m_16_days_NDVI'), band('MOD09A1', /b02$/i, 'sur_refl_b02'), band('MOD09A1', /b04$/i, 'sur_refl_b04')]);
    const [dN, dW] = await Promise.all([listDates('MOD13Q1', p.lat, p.lon, from), listDates('MOD09A1', p.lat, p.lon, from)]);
    if (!dN.length) throw new Error('aucune date');
    const ndvi = {}, nir = {}, grn = {}, jobs = [];
    chunks(dN, 10).forEach(c => jobs.push(async () => Object.assign(ndvi, await subset('MOD13Q1', bN, p.lat, p.lon, c[0].md, c[c.length - 1].md, -2000, 10000, -3000))));
    chunks(dW, 10).forEach(c => {
      jobs.push(async () => Object.assign(nir, await subset('MOD09A1', bNir, p.lat, p.lon, c[0].md, c[c.length - 1].md, 0, 10000, -28672)));
      jobs.push(async () => Object.assign(grn, await subset('MOD09A1', bG, p.lat, p.lon, c[0].md, c[c.length - 1].md, 0, 10000, -28672)));
    });
    $('#vegProg').hidden = false;
    await pool(jobs, 4, f => { $('#vegBar').style.width = Math.round(f * 100) + '%'; });
    const ndwi = {};
    Object.keys(grn).forEach(d => { if (nir[d] != null && grn[d] + nir[d] > 0) ndwi[d] = (grn[d] - nir[d]) / (grn[d] + nir[d]); });
    const s = { ndvi: ndvi, ndwi: ndwi, src: 'MODIS · ORNL DAAC' };
    try { localStorage.setItem(ck, JSON.stringify({ at: Date.now(), s: s })); } catch (e) { /* plein */ }
    return s;
  }

  /* ---------- graphiques ---------- */
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  function draw(key, canvas, map_, color, label, range) {
    const days = Object.keys(map_).sort(), vals = days.map(d => map_[d]);
    if (A.charts[key]) { A.charts[key].destroy(); A.charts[key] = null; }
    if (!days.length) return null;
    const byM = {}; days.forEach((d, i) => (byM[+d.slice(5, 7)] = byM[+d.slice(5, 7)] || []).push(vals[i]));
    const clim = days.map(d => +mean(byM[+d.slice(5, 7)]).toFixed(4));
    A.charts[key] = new Chart($(canvas), {
      type: 'line',
      data: {
        labels: days,
        datasets: [
          { label: label, data: vals.map(v => +v.toFixed(4)), borderColor: color, backgroundColor: color + '33', borderWidth: 1.8, pointRadius: 0, tension: .25, fill: 'origin', spanGaps: true },
          { label: 'Moyenne du même mois (période chargée)', data: clim, borderColor: 'rgba(255,255,255,.55)', borderDash: [4, 3], borderWidth: 1.2, pointRadius: 0, tension: .25 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { boxWidth: 10 } }, tooltip: { callbacks: { title: it => { const d = days[it[0].dataIndex].split('-'); return d[2] + '/' + d[1] + '/' + d[0]; } } } },
        scales: { x: { grid: { display: false }, ticks: { autoSkip: true, maxTicksLimit: 8, maxRotation: 0, callback: function (v) { return days[v] ? days[v].slice(0, 4) + '-' + days[v].slice(5, 7) : ''; } } }, y: { suggestedMin: range[0], suggestedMax: range[1] } }
      }
    });
    return { days: days, vals: vals };
  }
  /* anomalie : moyenne mensuelle du NDVI, comparée à la moyenne de ce mois sur toute la période chargée */
  function anomaly(map_) {
    const days = Object.keys(map_).sort(), byYM = {}, byM = {};
    days.forEach(d => { const k = d.slice(0, 7), m = +d.slice(5, 7); (byYM[k] = byYM[k] || []).push(map_[d]); });
    const ym = Object.keys(byYM).sort().map(k => ({ k: k, m: +k.slice(5, 7), v: mean(byYM[k]) }));
    ym.forEach(o => (byM[o.m] = byM[o.m] || []).push(o.v));
    const clim = {}; Object.keys(byM).forEach(m => { clim[m] = mean(byM[m]); });
    return ym.map(o => ({ k: o.k, v: clim[o.m] > 0.02 ? (o.v / clim[o.m] - 1) * 100 : NaN, raw: o.v, clim: clim[o.m] })).filter(o => !isNaN(o.v));
  }
  function drawAnom(map_) {
    if (A.charts.ndviAnom) { A.charts.ndviAnom.destroy(); A.charts.ndviAnom = null; }
    const a = anomaly(map_); if (a.length < 12) { $('#vegAnomNote').textContent = 'Anomalie : série trop courte (au moins 12 mois nécessaires).'; return; }
    A.charts.ndviAnom = new Chart($('#chNdviAnom'), {
      type: 'bar',
      data: { labels: a.map(o => o.k), datasets: [{ label: 'Anomalie du NDVI (%)', data: a.map(o => +o.v.toFixed(1)), backgroundColor: a.map(o => o.v <= -15 ? '#d7301f' : o.v >= 15 ? '#3aa86f' : '#8a9aa3'), borderWidth: 0, barPercentage: 1, categoryPercentage: 1 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false }, ticks: { autoSkip: true, maxTicksLimit: 8, maxRotation: 0, callback: function (v) { return a[v] ? a[v].k.slice(0, 4) : ''; } } }, y: { title: { display: true, text: '% par rapport au mois normal' } } } }
    });
    const last = a[a.length - 1], dry = a.slice().sort((x, y) => x.v - y.v)[0];
    $('#vegAnomNote').textContent = 'Dernier mois (' + last.k + ') : ' + (last.v < 0 ? '−' : '+') + Math.abs(last.v).toFixed(0) + ' % par rapport à la normale du mois. Plus forte baisse : ' + dry.k + ' (' + dry.v.toFixed(0).replace('-', '−') + ' %). Rouge : plus de 15 % sous la normale (stress de la végétation). La normale est la moyenne de la période chargée : prenez « depuis 2000 » pour une normale solide.';
  }
  const fr = v => v.toFixed(2).replace('.', ',');
  function show(s, name, srcTxt) {
    V.series = s; V.name = name;
    const n = draw('ndvi', '#chNdvi', s.ndvi, '#7bc96f', 'NDVI', [0, 0.8]);
    const w = draw('ndwi', '#chNdwi', s.ndwi, '#58aef2', 'NDWI', [-0.6, 0.4]);
    drawAnom(s.ndvi);
    const parts = [];
    [['NDVI', n], ['NDWI', w]].forEach(([k, r]) => {
      if (!r) { parts.push(k + ' : aucune valeur.'); return; }
      const last = r.vals.slice(-23), i = r.vals.indexOf(Math.min.apply(null, r.vals));
      parts.push(k + ' : dernière valeur ' + fr(r.vals[r.vals.length - 1]) + ' (' + r.days[r.days.length - 1] + '), moyenne récente ' + fr(mean(last)) + ', plus bas ' + fr(r.vals[i]) + ' en ' + r.days[i].slice(0, 7) + '.');
    });
    $('#vegNote').textContent = name + ' · ' + srcTxt + '. ' + parts.join(' ');
  }
  A.registerChart('ndvi', 'chNdvi', () => 'NDVI · ' + (V.name || 'lieu choisi'), 'Source : MODIS MOD13Q1 (NDVI) · NASA, via ORNL DAAC ou export GEE · Webmap Sécheresse Oum Er-Rbia');
  A.registerChart('ndviAnom', 'chNdviAnom', () => 'Anomalie du NDVI · ' + (V.name || 'lieu choisi'), 'MODIS MOD13Q1 · NASA, via ORNL DAAC ou export GEE');
  A.registerChart('ndwi', 'chNdwi', () => 'NDWI · ' + (V.name || 'lieu choisi'), 'Source : MODIS MOD09A1 (NDWI = (vert − PIR)/(vert + PIR)) · NASA, via ORNL DAAC ou export GEE · Webmap Sécheresse Oum Er-Rbia');

  /* ---------- chargement en ligne ---------- */
  $('#vegGo').addEventListener('click', async () => {
    if (V.busy) return;
    const p = place();
    if (!p) { toast('Cliquez d’abord sur la carte pour choisir un lieu, ou choisissez-en un dans la liste.'); return; }
    const years = +$('#vegPer').value;
    V.busy = true; $('#vegGo').disabled = true; $('#vegBar').style.width = '0%';
    $('#vegNote').textContent = 'Interrogation du service MODIS (ORNL)… ' + (years ? '' : 'depuis 2000, cela peut prendre quelques minutes.');
    try {
      const s = await fetchSeries(p, years);
      if (!Object.keys(s.ndvi).length && !Object.keys(s.ndwi).length) throw new Error('vide');
      show(s, p.name, 'MODIS (ORNL DAAC)');
      toast('NDVI et NDWI chargés.');
    } catch (err) {
      $('#vegNote').textContent = 'Le service MODIS de l’ORNL n’a pas répondu (' + (err && err.message || 'erreur') + ') ou refuse l’accès depuis ce navigateur. Réessayez plus tard, ou importez un CSV exporté de Google Earth Engine (bouton ci-dessus).';
      toast('Service MODIS indisponible. Import CSV possible.', 7000);
    } finally { V.busy = false; $('#vegGo').disabled = false; $('#vegProg').hidden = true; }
  });

  /* ---------- import CSV (export GEE) ---------- */
  function parseDate(x) {
    x = String(x).trim().replace(/^"|"$/g, '');
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(x); if (m) return m[1] + '-' + m[2] + '-' + m[3];
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(x); if (m) return m[3] + '-' + pad(m[2]) + '-' + pad(m[1]);
    m = /^(\d{4})(\d{2})(\d{2})$/.exec(x); if (m) return m[1] + '-' + m[2] + '-' + m[3];
    const t = Date.parse(x + ' UTC'); if (!isNaN(t)) return new Date(t).toISOString().slice(0, 10);
    const t2 = Date.parse(x); return isNaN(t2) ? null : new Date(t2).toISOString().slice(0, 10);
  }
  function splitLine(l, sep) {
    const o = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === '"') q = !q; else if (ch === sep && !q) { o.push(cur); cur = ''; } else cur += ch;
    }
    o.push(cur); return o;
  }
  $('#vegCsv').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const lines = (await f.text()).replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
      const sep = [';', '\t', ','].reduce((b, c) => splitLine(lines[0], c).length > splitLine(lines[0], b).length ? c : b, ',');
      const head = splitLine(lines[0], sep).map(h => h.trim().toLowerCase().replace(/^"|"$/g, ''));
      const iD = head.findIndex(h => /date|time|mois|day/.test(h)), iN = head.findIndex(h => /ndvi/.test(h)), iW = head.findIndex(h => /ndwi/.test(h));
      if (iD < 0 || (iN < 0 && iW < 0)) throw new Error('colonnes « date » et « ndvi » ou « ndwi » introuvables');
      const num = x => { const v = parseFloat(String(x).replace(/"/g, '').replace(',', '.')); return isNaN(v) ? null : v; };
      const ndvi = {}, ndwi = {};
      lines.slice(1).forEach(l => {
        const c = splitLine(l, sep), d = parseDate(c[iD]); if (!d) return;
        if (iN >= 0) { const v = num(c[iN]); if (v !== null) ndvi[d] = v; }
        if (iW >= 0) { const v = num(c[iW]); if (v !== null) ndwi[d] = v; }
      });
      [ndvi, ndwi].forEach(o => { const ks = Object.keys(o); if (ks.length && ks.some(k => Math.abs(o[k]) > 2)) ks.forEach(k => { o[k] = o[k] / 10000; }); });   // valeurs brutes MODIS (×10 000)
      if (!Object.keys(ndvi).length && !Object.keys(ndwi).length) throw new Error('aucune ligne lisible');
      show({ ndvi: ndvi, ndwi: ndwi }, f.name.replace(/\.[^.]+$/, ''), 'import CSV');
      toast('« ' + f.name + ' » affiché.');
    } catch (err) { toast('CSV illisible : ' + (err && err.message || 'erreur') + '. Attendu : une colonne date, une colonne ndvi et/ou ndwi.', 8000); }
  });
})();
