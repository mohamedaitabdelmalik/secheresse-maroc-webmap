/* ==========================================================================
   Outils ajoutés : « Mes données » (shapefile, GeoJSON, KML, GPX) et graphiques en plein écran
   avec enregistrement (PNG, CSV).
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app;
  if (!A || !window.L || !document.querySelector('#myFile')) return;
  const map = A.map, toast = A.toast;
  const $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const download = (blob, name) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const stamp = () => { const d = new Date(); return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()); };

  /* ======================= 1. Mes données ======================= */
  const COLORS = ['#ff5ca8', '#5cc8ff', '#b6ff5c', '#ffb05c', '#c05cff', '#5cffd0'];
  const MY = { items: [], n: 0 };
  const renderer = L.canvas({ padding: .3 });

  const baseName = n => n.replace(/\.[^.]+$/, '');
  const extOf = n => (/\.([^.]+)$/.exec(n) || [, ''])[1].toLowerCase();

  function eachCoord(g, fn) {
    if (!g) return;
    if (g.type === 'GeometryCollection') return g.geometries.forEach(x => eachCoord(x, fn));
    (function walk(c) { if (typeof c[0] === 'number') fn(c); else c.forEach(walk); })(g.coordinates || []);
  }
  function normalize(gj) {
    if (!gj) return null;
    if (gj.type === 'FeatureCollection') return gj;
    if (gj.type === 'Feature') return { type: 'FeatureCollection', features: [gj] };
    if (gj.type && gj.coordinates || gj.type === 'GeometryCollection') return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: gj }] };
    return null;
  }
  function inWgs84(fc) {
    let ok = true, n = 0;
    fc.features.forEach(f => eachCoord(f.geometry, c => { n++; if (!(Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90)) ok = false; }));
    return ok && n > 0;
  }
  const geomKind = fc => {
    const t = {}; fc.features.forEach(f => { if (f.geometry) t[f.geometry.type.replace('Multi', '')] = 1; });
    const k = Object.keys(t); return k.length === 1 ? ({ Point: 'points', LineString: 'lignes', Polygon: 'polygones' }[k[0]] || k[0]) : 'géométries mixtes';
  };

  /* lit un ou plusieurs fichiers → liste de { name, fc } */
  async function parseFiles(files) {
    const out = [], arr = Array.from(files), used = new Set();
    const groups = {};
    arr.forEach(f => { const e = extOf(f.name); if (['shp', 'dbf', 'prj', 'cpg'].indexOf(e) >= 0) (groups[baseName(f.name)] = groups[baseName(f.name)] || {})[e] = f; });
    for (const b of Object.keys(groups)) {
      const g = groups[b];
      if (!g.shp) { toast('Shapefile « ' + b + ' » incomplet : il manque le fichier .shp.'); continue; }
      if (typeof shp === 'undefined') { toast('La bibliothèque shapefile n’est pas chargée (réseau). Utilisez un GeoJSON, ou rechargez la page.'); continue; }
      const prj = g.prj ? await g.prj.text() : undefined;
      let geoms = shp.parseShp(await g.shp.arrayBuffer(), prj);
      let fc;
      if (g.dbf) fc = shp.combine([geoms, shp.parseDbf(await g.dbf.arrayBuffer(), g.cpg ? await g.cpg.text() : undefined)]);
      else fc = { type: 'FeatureCollection', features: geoms.map(x => ({ type: 'Feature', properties: {}, geometry: x })) };
      if (!g.prj) toast('« ' + b + ' » n’a pas de .prj : si la couche tombe au mauvais endroit, ajoutez-le ou exportez en WGS 84.', 7000);
      out.push({ name: b, fc: fc });
    }
    for (const f of arr) {
      const e = extOf(f.name);
      if (['shp', 'dbf', 'prj', 'cpg'].indexOf(e) >= 0) continue;
      try {
        if (e === 'zip') {
          if (typeof shp === 'undefined') { toast('La bibliothèque shapefile n’est pas chargée (réseau). Rechargez la page.'); continue; }
          const r = await shp(await f.arrayBuffer());
          (Array.isArray(r) ? r : [r]).forEach(fc => out.push({ name: Array.isArray(r) && fc.fileName ? baseName(f.name) + ' · ' + fc.fileName : baseName(f.name), fc: fc }));
        } else if (e === 'geojson' || e === 'json') {
          const fc = normalize(JSON.parse(await f.text()));
          if (!fc) throw new Error('pas un GeoJSON');
          out.push({ name: baseName(f.name), fc: fc });
        } else if (e === 'kml' || e === 'gpx') {
          if (typeof toGeoJSON === 'undefined') { toast('La bibliothèque KML/GPX n’est pas chargée (réseau). Utilisez un GeoJSON.'); continue; }
          const dom = new DOMParser().parseFromString(await f.text(), 'text/xml');
          out.push({ name: baseName(f.name), fc: normalize(toGeoJSON[e](dom)) });
        } else toast('Format non géré : « ' + f.name + ' ». Formats : .zip (shapefile), .shp+.dbf+.prj, .geojson, .kml, .gpx.', 6000);
      } catch (err) { toast('« ' + f.name + ' » est illisible (' + (err && err.message || 'erreur') + ').', 6000); }
    }
    return out;
  }

  function popupHtml(p) {
    const k = Object.keys(p || {}).filter(x => p[x] !== null && p[x] !== '').slice(0, 20);
    if (!k.length) return '<i>Aucun attribut</i>';
    return '<table class="attr">' + k.map(x => '<tr><th>' + esc(x) + '</th><td>' + esc(typeof p[x] === 'object' ? JSON.stringify(p[x]) : p[x]) + '</td></tr>').join('') + '</table>';
  }

  function addLayer(name, fc) {
    if (!fc || !fc.features || !fc.features.length) { toast('« ' + name + ' » ne contient aucun objet.'); return; }
    if (!inWgs84(fc)) { toast('« ' + name + ' » n’est pas en WGS 84 (coordonnées hors plage). Importez le .zip complet avec son .prj, ou exportez en EPSG:4326.', 9000); return; }
    const color = COLORS[MY.n++ % COLORS.length];
    const it = { id: MY.n, name: name, fc: fc, color: color, on: true };
    it.layer = L.geoJSON(fc, {
      renderer: renderer,
      style: () => ({ color: it.color, weight: 2, fillColor: it.color, fillOpacity: .15, bubblingMouseEvents: false }),
      pointToLayer: (f, ll) => L.circleMarker(ll, { renderer: renderer, radius: 5, color: '#fff', weight: 1, fillColor: it.color, fillOpacity: .9, bubblingMouseEvents: false }),
      onEachFeature: (f, l) => l.bindPopup(popupHtml(f.properties), { maxHeight: 260 })
    }).addTo(map);
    MY.items.push(it); render();
    try { map.fitBounds(it.layer.getBounds(), { padding: [40, 40] }); } catch (e) { /* sans emprise */ }
    toast('« ' + name + ' » ajouté : ' + fc.features.length + ' objet' + (fc.features.length > 1 ? 's' : '') + '. Cliquez sur un objet pour lire ses attributs.', 6000);
  }

  function render() {
    const box = $('#myList'); box.innerHTML = '';
    MY.items.forEach(it => {
      const row = document.createElement('div'); row.className = 'myitem';
      row.innerHTML = '<input type="checkbox" class="v" ' + (it.on ? 'checked' : '') + ' aria-label="Afficher"><input type="color" class="c" value="' + it.color + '" aria-label="Couleur">' +
        '<div class="nm"><b>' + esc(it.name) + '</b><small>' + it.fc.features.length + ' · ' + geomKind(it.fc) + '</small></div>' +
        '<button class="ib z" type="button" title="Zoom sur la couche">⌖</button><button class="ib s" type="button" title="Enregistrer en GeoJSON">⭳</button><button class="ib x" type="button" title="Retirer">✕</button>';
      row.querySelector('.v').addEventListener('change', e => { it.on = e.target.checked; it.on ? it.layer.addTo(map) : map.removeLayer(it.layer); });
      row.querySelector('.c').addEventListener('input', e => { it.color = e.target.value; it.layer.setStyle({ color: it.color, fillColor: it.color }); it.layer.eachLayer(l => l.setStyle && l.setStyle({ color: it.color, fillColor: it.color })); });
      row.querySelector('.z').addEventListener('click', () => { try { map.fitBounds(it.layer.getBounds(), { padding: [40, 40] }); } catch (e) { /* vide */ } });
      row.querySelector('.s').addEventListener('click', () => download(new Blob([JSON.stringify(it.fc)], { type: 'application/geo+json' }), it.name.replace(/[^\w.-]+/g, '_') + '.geojson'));
      row.querySelector('.x').addEventListener('click', () => { map.removeLayer(it.layer); MY.items = MY.items.filter(x => x !== it); render(); });
      box.appendChild(row);
    });
    $('#myNote').textContent = MY.items.length ? 'Couleur, zoom, enregistrement en GeoJSON (⭳) et retrait : boutons de chaque ligne.' : '';
  }

  async function handle(files) {
    if (!files || !files.length) return;
    toast('Lecture de ' + files.length + ' fichier' + (files.length > 1 ? 's' : '') + '…', 2500);
    (await parseFiles(files)).forEach(r => addLayer(r.name, r.fc));
  }
  $('#myFile').addEventListener('change', async e => { await handle(e.target.files); e.target.value = ''; });
  ['dragover', 'drop'].forEach(ev => window.addEventListener(ev, e => {
    if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') < 0) return;
    e.preventDefault(); if (ev === 'drop') handle(e.dataTransfer.files);
  }));
  A.addGeo = addLayer;   // utilisable depuis la console

  /* ======================= 2. Graphiques en plein écran ======================= */
  const dlg = $('#chartDialog');
  if (!dlg || typeof Chart === 'undefined') return;
  let big = null, cur = null;
  let SRC = 'Source : NASA POWER (PRECTOTCORR), normale 1991–2020 · SPI selon McKee et al. · Webmap Sécheresse Oum Er-Rbia';
  const SRC_DEFAULT = SRC;
  const KINDS = {
    nat: { canvas: 'chNat', title: () => 'Indice moyen · ' + A.scopeName() + ' (' + A.INDICES[A.S.idx].short + ')' },
    pt: { canvas: 'chPoint', title: () => 'Pluie mensuelle et indice · ' + ($('#pName').textContent || 'point choisi') },
    hy: { canvas: 'chHy', title: () => 'Bilan par année hydrologique · ' + ($('#pName').textContent || 'point choisi') },
    hyB: { canvas: 'chHyB', title: () => 'Bilan par année hydrologique · bassin de l’Oum Er-Rbia' }
  };
  const clone = v => Array.isArray(v) ? v.map(clone) : (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) ? Object.keys(v).reduce((o, k) => (o[k] = clone(v[k]), o), {}) : v;

  function openBig(kind) {
    const k = KINDS[kind], src = A.charts[kind];
    if (!src) { toast('Ce graphique n’est pas encore prêt' + (kind === 'pt' || kind === 'hy' ? ' : cliquez d’abord sur un point de la carte.' : '.')); return; }
    cur = { kind: kind, title: k.title() }; SRC = k.source || SRC_DEFAULT;
    $('#cdTitle').textContent = cur.title; $('#cdSrc').textContent = SRC;
    if (!dlg.open) dlg.showModal();
    if (big) big.destroy();
    const cfg = src.config, opt = clone(cfg.options || {});
    opt.responsive = true; opt.maintainAspectRatio = false; opt.animation = false;
    opt.devicePixelRatio = Math.max(2, window.devicePixelRatio || 1);
    opt.font = { size: 14 };
    opt.plugins = opt.plugins || {};
    if (opt.plugins.legend && opt.plugins.legend.display !== false) { opt.plugins.legend.labels = Object.assign({ boxWidth: 12, font: { size: 14 } }, opt.plugins.legend.labels || {}); }
    big = new Chart($('#cdCanvas'), { type: cfg.type, data: clone(cfg.data), options: opt });
  }
  function closeBig() { if (big) { big.destroy(); big = null; } if (document.fullscreenElement) document.exitFullscreen(); if (dlg.open) dlg.close(); }
  dlg.addEventListener('close', () => { if (!dlg.open && big) { big.destroy(); big = null; } });

  $('#cdClose').addEventListener('click', closeBig);
  $('#cdFull').addEventListener('click', () => { document.fullscreenElement ? document.exitFullscreen() : (dlg.requestFullscreen ? dlg.requestFullscreen().catch(() => toast('Plein écran refusé par le navigateur.')) : toast('Plein écran indisponible ici.')); });
  $('#cdPng').addEventListener('click', () => {
    if (!big) return;
    const c = big.canvas, k = c.width / c.clientWidth, P = 24 * k, H = 70 * k, F = 40 * k;
    const out = document.createElement('canvas'); out.width = c.width + 2 * P; out.height = c.height + H + F;
    const g = out.getContext('2d');
    g.fillStyle = '#0f1b24'; g.fillRect(0, 0, out.width, out.height);
    g.fillStyle = '#efe4cb'; g.font = '600 ' + 24 * k + 'px "IBM Plex Sans", "Segoe UI", sans-serif'; g.textBaseline = 'top';
    g.fillText(cur.title, P, 22 * k, c.width);
    g.fillStyle = '#e0a526'; g.fillRect(P, H - 12 * k, 56 * k, 3 * k);
    g.drawImage(c, P, H);
    g.fillStyle = '#9fb4bf'; g.font = 12 * k + 'px "IBM Plex Sans", "Segoe UI", sans-serif';
    g.fillText(SRC + ' · ' + new Date().toLocaleDateString('fr-FR'), P, H + c.height + 12 * k, c.width);
    out.toBlob(b => { if (b) { download(b, 'graphique_' + cur.kind + '_' + stamp() + '.png'); toast('Image enregistrée.'); } else toast('Enregistrement impossible.'); }, 'image/png');
  });
  $('#cdCsv').addEventListener('click', () => {
    if (!big) return;
    const d = big.data, nm = (ds, i) => (ds.label || (cur.kind === 'nat' ? A.INDICES[A.S.idx].short : 'serie_' + (i + 1)));
    const cols = d.datasets.map((ds, i) => ({ n: nm(ds, i), v: ds.data, marker: ds.borderWidth === 0 })).filter(c => !c.marker).filter(c => c.v.some(x => x !== null && x !== undefined && !(typeof x === 'number' && isNaN(x))) && c.n !== 'Mois choisi');
    const lab = x => typeof x === 'number' ? A.DR.yearOf(x) + '-' + pad(A.DR.monthOf(x) + 1) : x;
    const q = x => '"' + String(x).replace(/"/g, '""') + '"';
    const rows = [[q(cur.kind === 'hy' || cur.kind === 'hyB' ? 'annee_hydrologique' : 'mois')].concat(cols.map(c => q(c.n))).join(';')];
    d.labels.forEach((l, i) => rows.push([q(lab(l))].concat(cols.map(c => { const v = c.v[i]; return v == null || (typeof v === 'number' && isNaN(v)) ? '' : String(typeof v === 'number' ? Math.round(v * 1000) / 1000 : v).replace('.', ','); })).join(';')));
    download(new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }), 'graphique_' + cur.kind + '_' + stamp() + '.csv');
    toast('Données enregistrées (CSV, séparateur « ; », ouvre directement dans Excel).');
  });

  function registerChart(kind, canvasId, titleFn) {
    KINDS[kind] = { canvas: canvasId, title: titleFn, source: arguments[3] };
    const cv = $('#' + canvasId); if (!cv) return;
    const box = cv.closest('.chartbox'); if (!box || box.querySelector('.expand')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'expand'; b.title = 'Plein écran, enregistrer'; b.setAttribute('aria-label', 'Agrandir le graphique'); b.textContent = '⤢';
    b.addEventListener('click', () => openBig(kind));
    box.appendChild(b);
    cv.addEventListener('dblclick', () => openBig(kind));
  }
  Object.keys(KINDS).forEach(kind => registerChart(kind, KINDS[kind].canvas, KINDS[kind].title, KINDS[kind].source));
  A.registerChart = registerChart;
  A.openChart = openBig;
})();
