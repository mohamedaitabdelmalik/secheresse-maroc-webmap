/* ==========================================================================
   Notes de terrain : un texte, une catégorie et une photo à une position GPS (ou un clic sur la carte).
   Conservées dans le navigateur (localStorage), exportables en CSV ou GeoJSON.
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app;
  if (!A || !window.L || !document.querySelector('#notesSec')) return;
  const map = A.map, toast = A.toast;
  const $ = s => document.querySelector(s);
  const KEY = 'sech-maroc-notes';
  const CATS = { source: ['Source / point d’eau', '#2aa8e0'], faille: ['Faille / fracture', '#e04a4a'], aff: ['Affleurement', '#b58a3a'], puits: ['Puits / forage', '#3aa86f'], sec: ['Terrain sec / cultures touchées', '#d97b2a'], autre: ['Autre', '#9aa7ad'] };
  const layer = L.layerGroup().addTo(map);
  let notes = [], photo = null;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const stamp = d => d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());

  function load() { try { notes = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { notes = []; } }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(notes)); return true; }
    catch (e) { toast('Mémoire du navigateur pleine : exportez vos notes puis supprimez les anciennes (les photos sont lourdes).'); return false; }
  }
  Object.keys(CATS).forEach(k => $('#nCat').add(new Option(CATS[k][0], k)));

  function popup(n) {
    const d = new Date(n.t).toLocaleString('fr-FR');
    return '<div style="min-width:170px;max-width:240px"><b>' + esc(CATS[n.cat] ? CATS[n.cat][0] : 'Note') + '</b><br><small>' + esc(d) + '<br>' + n.lat.toFixed(5) + ', ' + n.lon.toFixed(5) + (n.acc ? ' (±' + Math.round(n.acc) + ' m)' : '') + '</small>' +
      (n.txt ? '<p style="margin:6px 0">' + esc(n.txt).replace(/\n/g, '<br>') + '</p>' : '') + (n.img ? '<img src="' + n.img + '" style="width:100%;border-radius:6px;margin-top:4px" alt="Photo de la note">' : '') +
      '<br><button type="button" class="btn small" data-del="' + n.id + '" style="margin-top:6px">Supprimer</button></div>';
  }
  function draw() {
    layer.clearLayers();
    notes.forEach(n => {
      const c = CATS[n.cat] ? CATS[n.cat][1] : '#9aa7ad';
      const m = L.circleMarker([n.lat, n.lon], { radius: 8, color: '#fff', weight: 2, fillColor: c, fillOpacity: 1, pane: 'markerPane' }).bindPopup(popup(n));
      m.addTo(layer);
    });
    $('#nCount').textContent = notes.length ? notes.length + ' note' + (notes.length > 1 ? 's' : '') + ' enregistrée' + (notes.length > 1 ? 's' : '') + ' sur cet appareil.' : 'Aucune note pour l’instant.';
    ['#nCsv', '#nGeo', '#nClear'].forEach(s => { $(s).disabled = !notes.length; });
  }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-del]'); if (!b) return;
    notes = notes.filter(n => String(n.id) !== b.dataset.del); save(); map.closePopup(); draw();
  });

  /* ---- photo réduite (800 px, JPEG) pour ménager la mémoire ---- */
  $('#nPhoto').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0]; photo = null; $('#nPrev').hidden = true;
    if (!f) return;
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => {
      const k = Math.min(1, 800 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); photo = c.toDataURL('image/jpeg', 0.7); URL.revokeObjectURL(url);
      $('#nPrev').src = photo; $('#nPrev').hidden = false;
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('Photo illisible.'); };
    img.src = url;
  });

  function add(lat, lon, acc) {
    const n = { id: Date.now() + Math.floor(Math.random() * 1000), t: new Date().toISOString(), lat: lat, lon: lon, acc: acc || 0, cat: $('#nCat').value, txt: $('#nTxt').value.trim(), img: photo };
    notes.push(n);
    if (!save()) { notes.pop(); return; }
    $('#nTxt').value = ''; $('#nPhoto').value = ''; photo = null; $('#nPrev').hidden = true;
    draw(); map.setView([lat, lon], Math.max(map.getZoom(), 13)); toast('Note enregistrée.');
  }
  $('#nHere').addEventListener('click', () => {
    if (!navigator.geolocation) { toast('Position GPS indisponible sur cet appareil.'); return; }
    const b = $('#nHere'); b.disabled = true; b.textContent = 'Recherche du GPS…';
    navigator.geolocation.getCurrentPosition(p => { b.disabled = false; b.textContent = '📍 Note à ma position'; add(p.coords.latitude, p.coords.longitude, p.coords.accuracy); },
      err => { b.disabled = false; b.textContent = '📍 Note à ma position'; toast(err && err.code === 1 ? 'Autorisez la localisation dans le navigateur.' : 'Position introuvable : essayez à l’extérieur ou cliquez sur la carte.'); },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
  });
  $('#nClick').addEventListener('click', () => {
    if (!A.drawTool) return;
    if (window.innerWidth <= 1100) { const l = $('#left'); if (l) l.classList.add('closed'); }
    A.drawTool.start('point', r => add(r.pts[0].lat, r.pts[0].lng, 0), 'Touchez la carte à l’endroit de la note.');
  });

  /* ---- exports ---- */
  const dl = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000); };
  $('#nCsv').addEventListener('click', () => {
    const q = x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"';
    const rows = [['id', 'date', 'latitude', 'longitude', 'precision_m', 'categorie', 'texte', 'photo'].join(';')].concat(notes.map(n => [n.id, n.t, n.lat.toFixed(6), n.lon.toFixed(6), Math.round(n.acc || 0), q(CATS[n.cat] ? CATS[n.cat][0] : n.cat), q(n.txt), n.img ? 'oui' : 'non'].join(';')));
    dl(new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }), 'notes_terrain_' + stamp(new Date()) + '.csv');
  });
  $('#nGeo').addEventListener('click', () => {
    const gj = { type: 'FeatureCollection', features: notes.map(n => ({ type: 'Feature', properties: { id: n.id, date: n.t, categorie: CATS[n.cat] ? CATS[n.cat][0] : n.cat, texte: n.txt, precision_m: Math.round(n.acc || 0), photo: n.img || null }, geometry: { type: 'Point', coordinates: [n.lon, n.lat] } })) };
    dl(new Blob([JSON.stringify(gj)], { type: 'application/geo+json' }), 'notes_terrain_' + stamp(new Date()) + '.geojson');
  });
  $('#nClear').addEventListener('click', () => { if (window.confirm('Supprimer les ' + notes.length + ' notes de cet appareil ? Exportez-les d’abord si besoin.')) { notes = []; save(); draw(); } });
  load(); draw();
  A.notesKit = { get: () => notes, add: add };
})();
