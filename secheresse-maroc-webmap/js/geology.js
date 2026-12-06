/* ==========================================================================
   Géologie : relief ombré (MNT ouvert), images ASTER à bandes réglables, extraction de failles.
   - MNT : AWS Terrain Tiles (Terrarium), sans clé.
   - ASTER L1T : catalogue STAC + tuiles Microsoft Planetary Computer (adresses dans js/config.js).
   - Failles : filtres de lignes orientés (8 directions) -> segments -> GeoJSON + rose des directions.
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app;
  if (!A || !window.L || !document.querySelector('#geoSec')) return;
  const map = A.map, toast = A.toast;
  const $ = s => document.querySelector(s);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const R = 6378137, HALF = Math.PI * R, WORLD = 2 * HALF;
  const merc = (lat, lon) => ({ x: R * lon * Math.PI / 180, y: R * Math.log(Math.tan(Math.PI / 4 + clamp(lat, -85, 85) * Math.PI / 360)) });
  const unmerc = (x, y) => ({ lon: x / R * 180 / Math.PI, lat: (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI });
  const GEO = Object.assign({ stac: 'https://planetarycomputer.microsoft.com/api/stac/v1', tiler: 'https://planetarycomputer.microsoft.com/api/data/v1', collection: 'aster-l1t' }, A.CFG.aster || {});
  const S2C = 'sentinel-2-l2a';
  const MODE = () => { const e = $('#astSrc'); return e && e.value === 's2' ? 's2' : 'aster'; };
  const loadImg = url => new Promise(res => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
  const num = s => parseFloat(String(s).replace(',', '.'));
  const tick = () => new Promise(r => setTimeout(r, 0));
  map.createPane('geo').style.zIndex = 320;      // au-dessus de l’indice de sécheresse

  /* ======================= 1. Relief ombré ======================= */
  const TERR = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
  const HS = { az: 315, alt: 35, ex: 2 };
  const demCache = new Map();
  function loadDem(z, x, y) {                      // élévations (m) d’une tuile Terrarium
    const k = z + '/' + x + '/' + y;
    if (!demCache.has(k)) {
      if (demCache.size > 500) demCache.delete(demCache.keys().next().value);
      demCache.set(k, loadImg(TERR.replace('{z}', z).replace('{x}', x).replace('{y}', y)).then(img => {
        if (!img) return null;
        const c = document.createElement('canvas'); c.width = c.height = 256;
        const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, 256, 256).data, e = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) e[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
        return e;
      }));
    }
    return demCache.get(k);
  }
  function shade(e, z, y) {                        // ombrage de Horn
    const n = Math.pow(2, z), lat = unmerc(0, HALF - (y + 0.5) * WORLD / n).lat;
    const cs = WORLD / (256 * n) * Math.cos(lat * Math.PI / 180) / HS.ex;
    const zen = (90 - HS.alt) * Math.PI / 180, azr = (450 - HS.az) * Math.PI / 180;
    const cz = Math.cos(zen), sz = Math.sin(zen);
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'), im = g.createImageData(256, 256), o = im.data;
    const at = (x, yy) => e[clamp(yy, 0, 255) * 256 + clamp(x, 0, 255)];
    for (let yy = 0; yy < 256; yy++) for (let x = 0; x < 256; x++) {
      const a = at(x - 1, yy - 1), b = at(x, yy - 1), cc = at(x + 1, yy - 1), d = at(x - 1, yy), f = at(x + 1, yy), gg = at(x - 1, yy + 1), h = at(x, yy + 1), i = at(x + 1, yy + 1);
      const dx = ((cc + 2 * f + i) - (a + 2 * d + gg)) / (8 * cs), dy = ((gg + 2 * h + i) - (a + 2 * b + cc)) / (8 * cs);
      const slope = Math.atan(Math.sqrt(dx * dx + dy * dy)), asp = Math.atan2(dy, -dx);
      const v = clamp(cz * Math.cos(slope) + sz * Math.sin(slope) * Math.cos(azr - asp), 0, 1) * 255, p = (yy * 256 + x) * 4;
      o[p] = o[p + 1] = o[p + 2] = v; o[p + 3] = 255;
    }
    g.putImageData(im, 0, 0); return c;
  }
  const Hill = L.TileLayer.extend({
    createTile: function (co, done) {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      this.exportTile(co.x, co.y, co.z).then(t => { if (t) c.getContext('2d').drawImage(t, 0, 0); done(null, c); });
      return c;
    },
    exportTile: async function (x, y, z) { const e = await loadDem(z, x, y); return e ? shade(e, z, y) : null; }
  });
  const hill = new Hill(TERR, { pane: 'geo', maxNativeZoom: 14, maxZoom: 19, opacity: 0.75, crossOrigin: 'anonymous', attribution: 'Relief : AWS Terrain Tiles (SRTM, ASTER GDEM, etc.)' });
  const setHill = () => { HS.az = +$('#hillAz').value; HS.alt = +$('#hillAlt').value; HS.ex = +$('#hillEx').value; $('#hillAzV').textContent = HS.az; $('#hillAltV').textContent = HS.alt; $('#hillExV').textContent = HS.ex; if (map.hasLayer(hill)) hill.redraw(); };
  $('#hillOn').addEventListener('change', e => { if (e.target.checked) hill.addTo(map); else map.removeLayer(hill); });
  ['#hillAz', '#hillAlt', '#hillEx'].forEach(s => $(s).addEventListener('input', setHill));
  $('#hillOp').addEventListener('input', e => hill.setOpacity(+e.target.value));

  /* ======================= 2. ASTER ======================= */
  const PRESETS = {
    f321: ['B3', 'B2', 'B1', 0, 200, 1],
    sw468: ['B4', 'B6', 'B8', 0, 200, 1],
    alt: ['(B5+B7)/B6', '(B6+B8)/B7', '(B6+B9)/(B7+B8)', 0.9, 1.25, 1],
    fer: ['B4/B3', 'B2/B1', 'B5/B4', 0.5, 2, 1],
    kao: ['B6/B5', '(B5+B7)/B6', 'B7/B6', 0.9, 1.3, 1]
  };
  /* Sentinel-2 L2A : réflectance de surface, 10 à 20 m, toujours acquis. Les rapports de bandes jouent le rôle de ceux d’ASTER. */
  const S2P = {
    s2true: ['B04', 'B03', 'B02', 0, 3000, 1],
    s2swir: ['B12', 'B11', 'B04', 0, 4000, 1],
    s2clay: ['B11/B12', '', '', 0.9, 1.4, 1],
    s2ferr: ['B12/B8A', '', '', 0.5, 1.2, 1],
    s2iron: ['B04/B02', '', '', 1, 2.5, 1],
    s2goss: ['B11/B04', '', '', 0.8, 2.5, 1],
    s2comp: ['B11/B12', 'B11/B8A', 'B04/B02', 0.9, 1.8, 1]
  };
  const ASTER_OPTS = $('#astPreset').innerHTML;
  const S2_OPTS = '<option value="s2true">Vraies couleurs (4-3-2)</option><option value="s2swir">SWIR géologique (12-11-4)</option><option value="s2clay">Argiles / hydroxyles (B11/B12)</option><option value="s2ferr">Fer ferreux (B12/B8A)</option><option value="s2iron">Oxydes de fer (B4/B2)</option><option value="s2goss">Gossan, altération ferrique (B11/B4)</option><option value="s2comp">Composite minéral (argiles · ferreux · oxydes)</option><option value="custom">Personnalisée (formules ci-dessous)</option>';
  function setMode() {
    const s2 = MODE() === 's2';
    $('#astPreset').innerHTML = s2 ? S2_OPTS : ASTER_OPTS; $('#astPreset').dispatchEvent(new Event('change'));
    $('#astSwirRow').hidden = s2; $('#astBandNote').textContent = s2 ? 'Bandes Sentinel-2 : B02, B03, B04, B05, B06, B07, B08, B8A, B11, B12. Formules : B11/B12, (B11-B8A)/(B11+B8A)… Pour un rapport, laissez Vert et Bleu vides (échelle de couleurs) ; pour un composite, remplissez les trois. Choisissez une scène sans nuages et sans végétation dense : les rapports minéraux ne valent que sur sol nu.' : 'Bandes : B1, B2, B3 (VNIR) et B4 à B9 (SWIR). Formules permises : B4/B2, (B5+B7)/B6… Pour un rapport de bandes, mettez un min et un max proches de 1 (par exemple 0,9 et 1,25).';
    $('#astScene').innerHTML = '<option value="">Aucune recherche faite</option>'; AS.items = [];
  }
  $('#astPreset').addEventListener('change', e => {
    const p = PRESETS[e.target.value] || S2P[e.target.value]; if (!p) return;
    ['#astR', '#astG', '#astB', '#astMin', '#astMax', '#astGamma'].forEach((s, i) => { $(s).value = p[i]; });
  });
  ['#astR', '#astG', '#astB', '#astMin', '#astMax', '#astGamma'].forEach(s => $(s).addEventListener('input', () => { $('#astPreset').value = 'custom'; }));
  const bandVar = n => n <= 3 ? ['VNIR', n] : ['SWIR', n - 3];       // B3 = bande 3N
  function parseS2(txt) {
    const t = String(txt).replace(/\s+/g, '').toUpperCase();
    if (!t || !/^[B0-9A+\-*/().]+$/.test(t)) throw new Error('Formule invalide : « ' + txt + ' »');
    const OK = ['B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B8A', 'B11', 'B12'], assets = new Set();
    const out = t.replace(/B(8A|\d{1,2})(?!\d)/g, (m, d) => { const k = d === '8A' ? 'B8A' : 'B' + d.padStart(2, '0'); if (OK.indexOf(k) < 0) throw new Error('Bande ' + m + ' inconnue (B02 à B08, B8A, B11, B12).'); assets.add(k); return k; });
    return { expr: out, assets: Array.from(assets), raw: /^B(8A|\d{1,2})$/.test(t) ? 1 : 0 };
  }
  function parseExpr(txt) {
    if (MODE() === 's2') return parseS2(txt);
    const t = String(txt).replace(/\s+/g, '').toUpperCase();
    if (!t || !/^[B0-9+\-*/().]+$/.test(t)) throw new Error('Formule invalide : « ' + txt + ' »');
    const assets = new Set();
    const out = t.replace(/B(\d)(?!\d)/g, (m, d) => { const n = +d; if (n < 1 || n > 9) throw new Error('Bande B' + d + ' inconnue (B1 à B9)'); const v = bandVar(n); assets.add(v[0]); return v[0] + '_b' + v[1]; });
    if (/B\d/.test(out)) throw new Error('Bande inconnue dans « ' + txt + ' » (B1 à B9 seulement).');
    return { expr: out, assets: Array.from(assets), raw: /^B\d$/.test(t) ? +t.slice(1) : 0 };
  }
  function tileTemplateS2(item, chans, min, max, gamma) {
    const P = chans.filter(c => String(c).trim()).map(parseS2);
    if (P.length !== 1 && P.length !== 3) throw new Error('Remplissez une seule formule (rapport) ou les trois (composite).');
    const assets = Array.from(new Set([].concat.apply([], P.map(p => p.assets))));
    assets.forEach(a => { if (!item.assets || !item.assets[a]) throw new Error('Cette scène n’a pas la bande ' + a + '.'); });
    const q = ['collection=' + S2C, 'item=' + encodeURIComponent(item.id)];
    assets.forEach(a => q.push('assets=' + a));
    q.push('expression=' + encodeURIComponent(P.map(p => p.expr).join(';')), 'asset_as_band=true');
    for (let i = 0; i < P.length; i++) q.push('rescale=' + min + ',' + max);
    if (P.length === 1) q.push('colormap_name=' + ($('#astCmap') ? $('#astCmap').value : 'viridis'));
    else if (gamma && gamma !== 1) q.push('color_formula=' + encodeURIComponent('gamma rgb ' + gamma));
    q.push('format=png');
    return GEO.tiler + '/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?' + q.join('&');
  }
  function tileTemplate(item, chans, min, max, gamma) {
    if (MODE() === 's2') return tileTemplateS2(item, chans, min, max, gamma);
    const P = chans.map(parseExpr), assets = Array.from(new Set([].concat.apply([], P.map(p => p.assets))));
    assets.forEach(a => { if (!item.assets || !item.assets[a]) throw new Error('Cette scène n’a pas les bandes ' + (a === 'SWIR' ? 'SWIR (B4 à B9)' : 'VNIR (B1 à B3)') + '.'); });
    const q = ['collection=' + encodeURIComponent(GEO.collection), 'item=' + encodeURIComponent(item.id)];
    assets.forEach(a => q.push('assets=' + a));
    if (assets.length === 1 && P.every(p => p.raw)) q.push('asset_bidx=' + encodeURIComponent(assets[0] + '|' + P.map(p => bandVar(p.raw)[1]).join(',')));
    else q.push('expression=' + encodeURIComponent(P.map(p => p.expr).join(';')));
    for (let i = 0; i < 3; i++) q.push('rescale=' + min + ',' + max);
    if (gamma && gamma !== 1) q.push('color_formula=' + encodeURIComponent('gamma rgb ' + gamma));
    q.push('format=png');
    return GEO.tiler + '/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?' + q.join('&');
  }
  const AS = { items: [], layer: null, foot: null };
  const msg = t => { $('#astMsg').textContent = t || ''; };
  async function findScenes() {
    const s2 = MODE() === 's2', b = map.getBounds(), body = { collections: [s2 ? S2C : GEO.collection], bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], limit: 60, sortby: [{ field: 'datetime', direction: 'desc' }] };
    if (s2) { const y = Date.now(); body.datetime = new Date(y - 730 * 864e5).toISOString().slice(0, 10) + 'T00:00:00Z/' + new Date(y).toISOString().slice(0, 10) + 'T23:59:59Z'; body.query = { 'eo:cloud_cover': { lt: 20 } }; }
    else if ($('#astSwir').checked) body.datetime = '2000-03-01T00:00:00Z/2008-04-30T23:59:59Z';
    msg(s2 ? 'Recherche des scènes Sentinel-2 (moins de 20 % de nuages, 2 ans)…' : 'Recherche des scènes ASTER…'); $('#astFind').disabled = true;
    try {
      const r = await fetch(GEO.stac + '/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); AS.items = (j.features || []).slice();
      const cc = f => { const v = f.properties && (f.properties['eo:cloud_cover']); return typeof v === 'number' ? v : 101; };
      AS.items.sort((a, c) => cc(a) - cc(c) || (a.properties.datetime < c.properties.datetime ? 1 : -1));
      $('#astScene').innerHTML = AS.items.length ? AS.items.map((f, i) => {
        const p = f.properties || {}, c = cc(f), bands = s2 ? 'S2 L2A' : (f.assets && f.assets.SWIR ? 'VNIR+SWIR' : 'VNIR seul');
        return '<option value="' + i + '">' + String(p.datetime || '').slice(0, 10) + ' · ' + (c <= 100 ? 'nuages ' + Math.round(c) + ' % · ' : '') + bands + '</option>';
      }).join('') : '<option value="">Aucune scène ici</option>';
      msg(AS.items.length ? AS.items.length + ' scène(s) trouvée(s). Zoomez davantage pour en voir moins ; choisissez-en une puis « Afficher la composition ».' : (s2 ? 'Aucune scène Sentinel-2 peu nuageuse dans cette vue : zoomez sur une zone ou déplacez la carte.' : 'Aucune scène ASTER dans cette vue. Déplacez la carte ou décochez « avec SWIR ».'));
      if (AS.items.length) showFoot();
    } catch (err) { msg('Recherche impossible (' + (err && err.message || err) + '). Vérifiez votre connexion et l’adresse « aster » dans js/config.js.'); }
    finally { $('#astFind').disabled = false; }
  }
  function showFoot() {
    if (AS.foot) map.removeLayer(AS.foot);
    const it = AS.items[+$('#astScene').value]; if (!it || !it.geometry) return;
    AS.foot = L.geoJSON(it.geometry, { style: { color: '#e0a526', weight: 2, dashArray: '6 4', fillOpacity: 0.05, interactive: false } }).addTo(map);
  }
  $('#astSrc').addEventListener('change', setMode);
  $('#astFind').addEventListener('click', findScenes);
  $('#astScene').addEventListener('change', showFoot);
  $('#astHide').addEventListener('click', () => { if (AS.layer) { map.removeLayer(AS.layer); AS.layer = null; } });
  $('#astOp').addEventListener('input', e => { if (AS.layer) AS.layer.setOpacity(+e.target.value); });
  $('#astShow').addEventListener('click', () => {
    const it = AS.items[+$('#astScene').value];
    if (!it) { toast('Cherchez d’abord les scènes ASTER, puis choisissez-en une.'); return; }
    try {
      const url = tileTemplate(it, [$('#astR').value, $('#astG').value, $('#astB').value], num($('#astMin').value), num($('#astMax').value), num($('#astGamma').value) || 1);
      if (AS.layer) map.removeLayer(AS.layer);
      const bb = it.bbox || [-180, -85, 180, 85];
      AS.layer = L.tileLayer(url, { pane: 'geo', maxNativeZoom: 15, maxZoom: 19, opacity: +$('#astOp').value, crossOrigin: 'anonymous', bounds: [[bb[1], bb[0]], [bb[3], bb[2]]], attribution: MODE() === 's2' ? 'Sentinel-2 L2A : Copernicus / ESA · Microsoft Planetary Computer' : 'ASTER L1T : NASA / METI / AIST / Japan Space Systems · Microsoft Planetary Computer' }).addTo(map);
      let errs = 0; AS.layer.on('tileload', () => { errs = 0; });
      AS.layer.on('tileerror', () => { if (++errs === 6) msg('Le serveur n’affiche pas cette composition. Essayez une combinaison simple (3-2-1) ou une autre scène ; l’adresse du serveur est réglable dans js/config.js (aster).'); });
      console.info('ASTER tuiles :', url);
      map.fitBounds([[bb[1], bb[0]], [bb[3], bb[2]]]);
      msg('Composition affichée. Réglez min, max et gamma pour le contraste. Données L1T = radiance à la caméra (valeurs approximatives pour les rapports de bandes).');
    } catch (err) { msg(err.message); toast(err.message); }
  });

  /* ======================= 3. Extraction des failles ======================= */
  const LIN = { group: null, feats: [] };
  async function demGrid(b) {
    let z = clamp(Math.round(map.getZoom()) + 1, 5, 14);
    const a = merc(b.n, b.w), c = merc(b.s, b.e);
    const rng = zz => { const n = Math.pow(2, zz), tw = WORLD / n; return { n: n, tw: tw, x0: Math.floor((a.x + HALF) / tw), x1: Math.floor((c.x + HALF) / tw), y0: Math.floor((HALF - a.y) / tw), y1: Math.floor((HALF - c.y) / tw) }; };
    let r = rng(z); while (z > 5 && (r.x1 - r.x0 + 1 > 8 || r.y1 - r.y0 + 1 > 8)) r = rng(--z);
    const nx = r.x1 - r.x0 + 1, ny = r.y1 - r.y0 + 1, W = nx * 256, H = ny * 256, mos = new Float32Array(W * H);
    let miss = 0;
    await Promise.all(Array.from({ length: nx * ny }, async (_, i) => {
      const tx = i % nx, ty = Math.floor(i / nx), e = await loadDem(z, clamp(r.x0 + tx, 0, r.n - 1), clamp(r.y0 + ty, 0, r.n - 1));
      if (!e) { miss++; return; }
      for (let y = 0; y < 256; y++) mos.set(e.subarray(y * 256, y * 256 + 256), (ty * 256 + y) * W + tx * 256);
    }));
    if (miss) toast(miss + ' tuile(s) d’élévation manquante(s).');
    const mpp = r.tw / 256;
    const cx0 = clamp(Math.floor(((a.x + HALF) / r.tw - r.x0) * 256), 0, W - 1), cx1 = clamp(Math.ceil(((c.x + HALF) / r.tw - r.x0) * 256), cx0 + 1, W);
    const cy0 = clamp(Math.floor(((HALF - a.y) / r.tw - r.y0) * 256), 0, H - 1), cy1 = clamp(Math.ceil(((HALF - c.y) / r.tw - r.y0) * 256), cy0 + 1, H);
    const cw = cx1 - cx0, ch = cy1 - cy0, f = Math.max(1, Math.ceil(Math.max(cw, ch) / 1100));
    const w = Math.floor(cw / f), h = Math.floor(ch / f), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0; for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) s += mos[(cy0 + y * f + j) * W + cx0 + x * f + i];
      out[y * w + x] = s / (f * f);
    }
    const m = mpp * f, ox = r.x0 * 256 * mpp - HALF + cx0 * mpp, oy = HALF - r.y0 * 256 * mpp - cy0 * mpp;
    return { w: w, h: h, a: out, mpp: m, toLL: (px, py) => { const q = unmerc(ox + (px + 0.5) * m, oy - (py + 0.5) * m); return [q.lat, q.lon]; } };
  }
  async function viewGrid(b) {
    const K = A.exportKit; if (!K) throw new Error('Module d’export indisponible.');
    const a = merc(b.s, b.w), c = merc(b.n, b.e), ex = { x0: a.x, y0: a.y, x1: c.x, y1: c.y }, ar = (ex.x1 - ex.x0) / (ex.y1 - ex.y0);
    const W = ar >= 1 ? 1100 : Math.round(1100 * ar), H = ar >= 1 ? Math.round(1100 / ar) : 1100;
    const res = await K.renderMap(ex, W, H, null, { bg: '#808080', only: o => o.k === 't' });
    const d = res.canvas.getContext('2d').getImageData(0, 0, W, H).data, g = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    const m = (ex.x1 - ex.x0) / W;
    return { w: W, h: H, a: g, mpp: m, toLL: (px, py) => { const q = unmerc(ex.x0 + (px + 0.5) * m, ex.y1 - (py + 0.5) * m); return [q.lat, q.lon]; } };
  }

  async function detect(g, sens, minLen) {
    const w = g.w, h = g.h, N = w * h, K = 8, Lh = clamp(Math.round(minLen / 3), 3, 10), dd = 2, mg = Lh + dd + 2;
    const s = new Float32Array(N);                                   // lissage 3×3
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let t = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) t += g.a[(y + j) * w + x + i]; s[y * w + x] = t / 9; }
    const Rk = [], dirs = [];
    for (let k = 0; k < K; k++) {
      const th = k * Math.PI / K, ux = Math.cos(th), uy = Math.sin(th), nx = Math.round(-uy * dd), ny = Math.round(ux * dd);
      const D = new Float32Array(N), o2 = ny * w + nx;
      for (let y = dd; y < h - dd; y++) for (let x = dd; x < w - dd; x++) { const p = y * w + x; D[p] = Math.abs(2 * s[p] - s[p + o2] - s[p - o2]); }
      const offs = []; for (let t = -Lh; t <= Lh; t++) offs.push(Math.round(t * uy) * w + Math.round(t * ux));
      const out = new Float32Array(N);
      for (let y = mg; y < h - mg; y++) for (let x = mg; x < w - mg; x++) { const p = y * w + x; let t = 0; for (let q = 0; q < offs.length; q++) t += D[p + offs[q]]; out[p] = t / offs.length; }
      Rk.push(out); dirs.push([Math.round(-uy), Math.round(ux)]);
      await tick();
    }
    const resp = new Float32Array(N), ori = new Uint8Array(N);
    for (let p = 0; p < N; p++) { let best = 0, bk = 0; for (let k = 0; k < K; k++) { const v = Rk[k][p] - Rk[(k + 4) % K][p]; if (v > best) { best = v; bk = k; } } resp[p] = best; ori[p] = bk; }
    const samp = []; for (let p = 0; p < N; p += 5) if (resp[p] > 0) samp.push(resp[p]);
    if (samp.length < 50) return [];
    samp.sort((a, c) => a - c); const thr = samp[Math.min(samp.length - 1, Math.floor(samp.length * sens / 100))];
    const keep = new Uint8Array(N);                                  // suppression des non-maxima en travers de la ligne
    for (let y = mg; y < h - mg; y++) for (let x = mg; x < w - mg; x++) {
      const p = y * w + x, v = resp[p]; if (v < thr) continue;
      const k = ori[p], th = k * Math.PI / K, ox = Math.round(-Math.sin(th)), oy = Math.round(Math.cos(th)), o = oy * w + ox;
      if (v >= resp[p + o] && v >= resp[p - o]) keep[p] = 1;
    }
    await tick();
    const lab = new Int32Array(N), stack = new Int32Array(N), comps = [];
    for (let p0 = 0; p0 < N; p0++) {
      if (!keep[p0] || lab[p0]) continue;
      const pix = []; let sp = 0; stack[sp++] = p0; lab[p0] = 1;
      while (sp) { const p = stack[--sp]; pix.push(p); const px = p % w, py = (p - px) / w;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { if (!i && !j) continue; const xx = px + i, yy = py + j; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const q = yy * w + xx; if (keep[q] && !lab[q]) { lab[q] = 1; stack[sp++] = q; } } }
      if (pix.length >= minLen * 0.6) comps.push(pix);
    }
    const segs = [];
    const fit = pix => {                                             // droite d’ajustement (ACP) et test de linéarité
      let mx = 0, my = 0; const n = pix.length;
      pix.forEach(p => { mx += p % w; my += Math.floor(p / w); }); mx /= n; my /= n;
      let sxx = 0, syy = 0, sxy = 0; pix.forEach(p => { const dx = p % w - mx, dy = Math.floor(p / w) - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
      sxx /= n; syy /= n; sxy /= n;
      const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det)), l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), c = Math.cos(th), sn = Math.sin(th);
      let t0 = 1e9, t1 = -1e9; const ts = pix.map(p => { const t = (p % w - mx) * c + (Math.floor(p / w) - my) * sn; if (t < t0) t0 = t; if (t > t1) t1 = t; return t; });
      return { mx: mx, my: my, c: c, s: sn, t0: t0, t1: t1, lin: Math.sqrt(l1 / l2), ts: ts };
    };
    comps.forEach(pix => {
      const f = fit(pix);
      if (f.lin >= 3.5 && f.t1 - f.t0 >= minLen) { segs.push(f); return; }
      const idx = pix.map((p, i) => i).sort((a, c) => f.ts[a] - f.ts[c]), chunk = minLen * 2.5;
      for (let a = 0; a < idx.length;) {                             // lignes courbes : on découpe en tronçons
        const t0 = f.ts[idx[a]]; let b = a; while (b < idx.length && f.ts[idx[b]] - t0 < chunk) b++;
        const part = idx.slice(a, b).map(i => pix[i]);
        if (part.length >= minLen * 0.6) { const q = fit(part); if (q.lin >= 3.5 && q.t1 - q.t0 >= minLen) segs.push(q); }
        a = b;
      }
    });
    return segs;
  }
  const hav = (a, b) => { const r = Math.PI / 180, dl = (b[0] - a[0]) * r, dn = (b[1] - a[1]) * r, h = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dn / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
  const azText = a => a < 90 ? 'N' + Math.round(a) + '°E' : (a === 90 ? 'E-O' : 'N' + Math.round(180 - a) + '°O');
  function rose(feats, id) {
    const cv = $(id || '#linRose'), g = cv.getContext('2d'), W = cv.width, c = W / 2, bins = new Array(18).fill(0);
    feats.forEach(f => { bins[Math.floor(f.az / 10) % 18] += f.km; });
    const mx = Math.max.apply(0, bins) || 1;
    g.clearRect(0, 0, W, W); g.strokeStyle = 'rgba(255,255,255,.2)'; g.fillStyle = '#9fb4bf'; g.lineWidth = 1; g.font = '22px sans-serif'; g.textAlign = 'center';
    [0.5, 1].forEach(r => { g.beginPath(); g.arc(c, c, r * (c - 28), 0, 7); g.stroke(); });
    g.fillText('N', c, 20);
    bins.forEach((v, i) => {
      const r = v / mx * (c - 28);
      [0, 180].forEach(off => {
        const a0 = (i * 10 + off - 90 - 4.5) * Math.PI / 180, a1 = (i * 10 + off - 90 + 4.5 + 1) * Math.PI / 180;
        g.beginPath(); g.moveTo(c, c); g.arc(c, c, r, a0, a1); g.closePath(); g.fillStyle = '#e0a526'; g.fill();
      });
    });
    cv.hidden = !feats.length;
  }
  function clearLin() {
    if (LIN.group) { map.removeLayer(LIN.group); LIN.group = null; }
    if (LIN.dens) { map.removeLayer(LIN.dens); LIN.dens = null; }
    LIN.feats = []; $('#linStat').textContent = ''; $('#linSave').disabled = true; $('#linDens').disabled = true; $('#linRoseZone').disabled = true; rose([]); rose([], '#linRoseZ'); $('#linZStat').textContent = '';
  }
  /* ---- densité de linéaments (km de faille par km², noyau gaussien) ---- */
  function density(vb) {
    if (!LIN.feats.length) { toast('Extrayez d’abord des failles.'); return; }
    const bb = vb ? null : map.getBounds(), n = vb ? vb.n : bb.getNorth(), s = vb ? vb.s : bb.getSouth(), w0 = vb ? vb.w : bb.getWest(), e0 = vb ? vb.e : bb.getEast();
    const a = merc(n, w0), c = merc(s, e0), W = 180, H = Math.max(20, Math.round(W * (a.y - c.y) / (c.x - a.x)));
    const cellKm = (c.x - a.x) / W / 1000 * Math.cos((n + s) / 2 * Math.PI / 180), sig = Math.max(0.8, (num($('#linRad').value) || 5) / cellKm);
    const G = new Float32Array(W * H);
    LIN.feats.forEach(f => {
      const p = merc(f.p0[0], f.p0[1]), q = merc(f.p1[0], f.p1[1]), px0 = (p.x - a.x) / (c.x - a.x) * W, py0 = (a.y - p.y) / (a.y - c.y) * H, px1 = (q.x - a.x) / (c.x - a.x) * W, py1 = (a.y - q.y) / (a.y - c.y) * H;
      const L_ = Math.hypot(px1 - px0, py1 - py0), k = Math.max(1, Math.ceil(L_ * 2));
      for (let i = 0; i <= k; i++) { const x = Math.floor(px0 + (px1 - px0) * i / k), y = Math.floor(py0 + (py1 - py0) * i / k); if (x >= 0 && y >= 0 && x < W && y < H) G[y * W + x] += f.km / (k + 1); }
    });
    const rad = Math.ceil(sig * 3), ker = []; let ks = 0; for (let i = -rad; i <= rad; i++) { const v = Math.exp(-i * i / (2 * sig * sig)); ker.push(v); ks += v; } for (let i = 0; i < ker.length; i++) ker[i] /= ks;
    const T = new Float32Array(W * H), O = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let i = -rad; i <= rad; i++) { const xx = x + i; if (xx >= 0 && xx < W) v += G[y * W + xx] * ker[i + rad]; } T[y * W + x] = v; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 0; for (let i = -rad; i <= rad; i++) { const yy = y + i; if (yy >= 0 && yy < H) v += T[yy * W + x] * ker[i + rad]; } O[y * W + x] = v / (cellKm * cellKm); }
    let mx = 0; for (let i = 0; i < O.length; i++) if (O[i] > mx) mx = O[i];
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'), im = g.createImageData(W, H);
    const ramp = u => u < 0.5 ? [255, 255 * (0.95 - u * 0.4), 60 * (1 - 2 * u)] : [255 - (u - 0.5) * 150, 190 * (1 - (u - 0.5) * 2), 0];
    for (let i = 0; i < O.length; i++) { const u = mx ? O[i] / mx : 0, q = ramp(clamp(u, 0, 1)); im.data[i * 4] = q[0]; im.data[i * 4 + 1] = q[1]; im.data[i * 4 + 2] = q[2]; im.data[i * 4 + 3] = u < 0.04 ? 0 : Math.round(60 + 170 * u); }
    g.putImageData(im, 0, 0);
    if (LIN.dens) map.removeLayer(LIN.dens);
    LIN.dens = L.imageOverlay(cv.toDataURL('image/png'), [[s, w0], [n, e0]], { pane: 'geo', opacity: 0.85, interactive: false }).addTo(map);
    $('#linStat').textContent += ' Carte de densité : maximum ' + mx.toFixed(2).replace('.', ',') + ' km de linéaments par km² (noyau de ' + (num($('#linRad').value) || 5) + ' km). Les zones rouges sont les plus fracturées : cibles pour l’eau souterraine ou la minéralisation.';
  }
  $('#linDens').addEventListener('click', () => density());
  /* ---- rose des directions d’une zone dessinée ---- */
  function inRing(lon, lat, ring) { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const p = ring[i], q = ring[j]; if ((p[1] > lat) !== (q[1] > lat) && lon < (q[0] - p[0]) * (lat - p[1]) / (q[1] - p[1]) + p[0]) c = !c; } return c; }
  function roseZone() {
    const Z = A.zoneKit && A.zoneKit.state;
    if (!Z || !Z.ring) { toast('Dessinez d’abord une zone (« Statistiques d’une zone »), puis revenez ici.'); return; }
    const fs = LIN.feats.filter(f => inRing((f.p0[1] + f.p1[1]) / 2, (f.p0[0] + f.p1[0]) / 2, Z.ring));
    rose(fs, '#linRoseZ');
    if (!fs.length) { $('#linZStat').textContent = 'Aucun linéament dans la zone dessinée.'; return; }
    const bins = new Array(18).fill(0); fs.forEach(f => { bins[Math.floor(f.az / 10) % 18] += f.km; });
    const tot = fs.reduce((a, f) => a + f.km, 0), top = bins.indexOf(Math.max.apply(0, bins)), all = new Array(18).fill(0); LIN.feats.forEach(f => { all[Math.floor(f.az / 10) % 18] += f.km; });
    const topAll = all.indexOf(Math.max.apply(0, all));
    $('#linZStat').textContent = 'Zone : ' + fs.length + ' linéaments, ' + tot.toFixed(0) + ' km, direction dominante ' + azText(top * 10 + 5) + (top === topAll ? ' (la même que dans toute la vue).' : ' (dans toute la vue : ' + azText(topAll * 10 + 5) + ').');
  }
  $('#linRoseZone').addEventListener('click', roseZone);
  /* ---- couche WMS ou XYZ de votre choix (carte géologique, indices miniers…) ---- */
  const WL = { layer: null };
  $('#wmsAdd').addEventListener('click', () => {
    const url = $('#wmsUrl').value.trim(), lay = $('#wmsLayer').value.trim();
    if (!/^https?:\/\//.test(url)) { toast('Adresse invalide : elle doit commencer par https://'); return; }
    if (WL.layer) map.removeLayer(WL.layer);
    const op = +$('#wmsOp').value;
    if (/\{z\}/.test(url)) WL.layer = L.tileLayer(url, { pane: 'geo', opacity: op, maxZoom: 19, crossOrigin: 'anonymous', attribution: 'Couche personnalisée' });
    else { if (!lay) { toast('Indiquez le nom de la couche WMS.'); return; } WL.layer = L.tileLayer.wms(url, { layers: lay, format: 'image/png', transparent: true, version: '1.3.0', pane: 'geo', opacity: op, crossOrigin: 'anonymous', attribution: 'Couche personnalisée' }); }
    WL.layer.addTo(map); let errs = 0; WL.layer.on('tileerror', () => { if (++errs === 6) toast('Cette couche ne répond pas : vérifiez l’adresse et le nom de couche.'); });
    try { localStorage.setItem('sech-wms', JSON.stringify({ url: url, lay: lay })); } catch (e) { /* rien */ }
  });
  $('#wmsOp').addEventListener('input', e => { if (WL.layer) WL.layer.setOpacity(+e.target.value); });
  $('#wmsRm').addEventListener('click', () => { if (WL.layer) { map.removeLayer(WL.layer); WL.layer = null; } });
  try { const sv = JSON.parse(localStorage.getItem('sech-wms') || 'null'); if (sv) { $('#wmsUrl').value = sv.url || ''; $('#wmsLayer').value = sv.lay || ''; } } catch (e) { /* rien */ }
  async function extract() {
    const sens = num($('#linSens').value), minKm = num($('#linMin').value);
    if (!(minKm > 0)) { toast('Longueur minimale invalide.'); return; }
    const bb = map.getBounds(), b = { w: bb.getWest(), e: bb.getEast(), s: bb.getSouth(), n: bb.getNorth() };
    clearLin(); $('#linGo').disabled = true; $('#linStat').textContent = 'Analyse en cours…';
    try {
      const g = $('#linSrc').value === 'dem' ? await demGrid(b) : await viewGrid(b);
      const latc = (b.s + b.n) / 2, kmpx = g.mpp * Math.cos(latc * Math.PI / 180) / 1000, minPx = Math.max(6, minKm / kmpx);
      await tick();
      const segs = await detect(g, sens, minPx);
      LIN.feats = segs.map(f => {
        const p0 = g.toLL(f.mx + f.t0 * f.c, f.my + f.t0 * f.s), p1 = g.toLL(f.mx + f.t1 * f.c, f.my + f.t1 * f.s);
        const r = Math.PI / 180, dx = (p1[1] - p0[1]) * Math.cos((p0[0] + p1[0]) / 2 * r), dy = p1[0] - p0[0];
        let az = Math.atan2(dx, dy) / r; az = ((az % 180) + 180) % 180;
        return { p0: p0, p1: p1, km: hav(p0, p1), az: az };
      }).filter(f => f.km >= minKm * 0.8);
      LIN.group = L.layerGroup(LIN.feats.map(f => L.polyline([f.p0, f.p1], { color: '#ff2d55', weight: 2, opacity: 0.95, pane: 'geo', interactive: false }))).addTo(map);
      const tot = LIN.feats.reduce((a, f) => a + f.km, 0);
      const bins = new Array(18).fill(0); LIN.feats.forEach(f => { bins[Math.floor(f.az / 10) % 18] += f.km; });
      const top = bins.indexOf(Math.max.apply(0, bins));
      $('#linStat').textContent = LIN.feats.length ? LIN.feats.length + ' linéaments · ' + tot.toFixed(0) + ' km au total · direction dominante ' + azText(top * 10 + 5) + ' (rose : longueur par direction). Ce sont des linéaments candidats : à confirmer sur le terrain ou par la carte géologique.' : 'Aucun linéament trouvé : baissez la sensibilité ou la longueur minimale, ou zoomez.';
      rose(LIN.feats); $('#linSave').disabled = !LIN.feats.length; $('#linDens').disabled = !LIN.feats.length; $('#linRoseZone').disabled = !LIN.feats.length;
      console.info('Linéaments :', g.w + '×' + g.h + ' px, ' + kmpx.toFixed(3) + ' km/px');
    } catch (err) {
      $('#linStat').textContent = '';
      toast(err && err.name === 'SecurityError' ? 'Ce fond n’autorise pas la lecture des pixels (CORS). Choisissez « Relief (MNT) » ou un fond Esri / NASA.' : 'Extraction impossible : ' + (err && err.message || err));
    } finally { $('#linGo').disabled = false; }
  }
  $('#linSens').addEventListener('input', e => { $('#linSensV').textContent = e.target.value; });
  $('#linGo').addEventListener('click', extract);
  $('#linClear').addEventListener('click', clearLin);
  $('#linSave').addEventListener('click', () => {
    const gj = { type: 'FeatureCollection', features: LIN.feats.map((f, i) => ({ type: 'Feature', properties: { id: i + 1, longueur_km: +f.km.toFixed(2), azimut_deg: +f.az.toFixed(1) }, geometry: { type: 'LineString', coordinates: [[f.p0[1], f.p0[0]], [f.p1[1], f.p1[0]]] } })) };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(gj)], { type: 'application/geo+json' }));
    a.download = 'failles_' + new Date().toISOString().slice(0, 10) + '.geojson'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  });

  A.geoKit = { rose: rose, density: density, roseZone: roseZone, LIN: LIN, parseExpr: parseExpr, tileTemplate: tileTemplate, detect: detect, demGrid: demGrid };
})();
