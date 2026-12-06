/* ==========================================================================
   Hydrologie à partir du modèle numérique de terrain (AWS Terrain Tiles, sans clé).
   Dans la vue affichée : remplissage des cuvettes (priority-flood), directions D8, accumulation,
   réseau de drainage, bassin versant d’un clic, pente / courbure / indice d’humidité (TWI),
   profil d’élévation le long d’une ligne, recoupement failles × cours d’eau.
   Tout se calcule dans le navigateur ; la précision est celle du MNT (≈ 30 m en zoom fort).
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app;
  if (!A || !window.L || !document.querySelector('#hydSec') || !A.geoKit) return;
  const map = A.map, toast = A.toast;
  const $ = s => document.querySelector(s);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const R = 6378137, rad = Math.PI / 180;
  const merc = (lat, lon) => ({ x: R * lon * rad, y: R * Math.log(Math.tan(Math.PI / 4 + clamp(lat, -85, 85) * Math.PI / 360)) });
  const tick = () => new Promise(r => setTimeout(r, 0));
  const fmt = (v, d) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d == null ? 0 : d).replace('.', ',');
  const H = { cache: null, layers: {}, ws: null, line: null, prof: null };
  const NB = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

  /* ---------- noyau de calcul (testable sans carte) ---------- */
  function heapOps(N, key) {
    const h = new Int32Array(N); let n = 0;
    const up = i => { const v = h[i], kv = key[v]; while (i > 0) { const p = (i - 1) >> 1; if (key[h[p]] <= kv) break; h[i] = h[p]; i = p; } h[i] = v; };
    const down = i => { const v = h[i], kv = key[v]; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && key[h[c + 1]] < key[h[c]]) c++; if (key[h[c]] >= kv) break; h[i] = h[c]; i = c; } h[i] = v; };
    return { push: v => { h[n] = v; up(n++); }, pop: () => { const t = h[0]; h[0] = h[--n]; if (n) down(0); return t; }, size: () => n };
  }
  async function flow(g) {
    const w = g.w, h = g.h, N = w * h, z = new Float64Array(N), vis = new Uint8Array(N), order = new Int32Array(N);
    for (let i = 0; i < N; i++) z[i] = g.a[i];
    const key = new Float64Array(N), hp = heapOps(N, key), eps = 1e-3;
    const edge = i => { const x = i % w, y = (i - x) / w; return x === 0 || y === 0 || x === w - 1 || y === h - 1; };
    for (let i = 0; i < N; i++) if (edge(i)) { vis[i] = 1; key[i] = z[i]; hp.push(i); }
    let k = 0;
    while (hp.size()) {
      const c = hp.pop(); order[k++] = c; const cx = c % w, cy = (c - cx) / w;
      for (let j = 0; j < 8; j++) {
        const x = cx + NB[j][0], y = cy + NB[j][1]; if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const nI = y * w + x; if (vis[nI]) continue;
        vis[nI] = 1; if (z[nI] < z[c] + eps) z[nI] = z[c] + eps; key[nI] = z[nI]; hp.push(nI);
        if ((k & 0x3ffff) === 0) await tick();
      }
    }
    const recv = new Int32Array(N).fill(-1), cs = g.cell, dg = cs * Math.SQRT2;
    for (let c = 0; c < N; c++) {
      const cx = c % w, cy = (c - cx) / w; if (cx === 0 || cy === 0 || cx === w - 1 || cy === h - 1) continue;
      let best = 0, bj = -1;
      for (let j = 0; j < 8; j++) { const s = (z[c] - z[(cy + NB[j][1]) * w + cx + NB[j][0]]) / (NB[j][0] && NB[j][1] ? dg : cs); if (s > best) { best = s; bj = j; } }
      if (bj >= 0) recv[c] = (cy + NB[bj][1]) * w + cx + NB[bj][0];
    }
    const acc = new Float32Array(N).fill(1);
    for (let i = N - 1; i >= 0; i--) { const c = order[i], r = recv[c]; if (r >= 0) acc[r] += acc[c]; }
    return { z: z, recv: recv, acc: acc, order: order };
  }
  function terrain(g) {                                   // pente (°), courbure (1/m, >0 = concave), ombrage non nécessaire
    const w = g.w, h = g.h, N = w * h, cs = g.cell, slope = new Float32Array(N), curv = new Float32Array(N), a = g.a;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = y * w + x, a0 = a[p - w - 1], a1 = a[p - w], a2 = a[p - w + 1], b0 = a[p - 1], b2 = a[p + 1], c0 = a[p + w - 1], c1 = a[p + w], c2 = a[p + w + 1];
      const dx = ((a2 + 2 * b2 + c2) - (a0 + 2 * b0 + c0)) / (8 * cs), dy = ((c0 + 2 * c1 + c2) - (a0 + 2 * a1 + a2)) / (8 * cs);
      slope[p] = Math.atan(Math.hypot(dx, dy)) / rad;
      curv[p] = (a1 + c1 + b0 + b2 - 4 * a[p]) / (cs * cs);
    }
    return { slope: slope, curv: curv };
  }
  function twi(g, f) {                                    // ln(a / tan β) avec a = aire drainée par largeur de maille
    const N = g.w * g.h, out = new Float32Array(N), cs = g.cell, T = terrain(g);
    for (let p = 0; p < N; p++) { const tb = Math.max(Math.tan(T.slope[p] * rad), 0.001); out[p] = Math.log(f.acc[p] * cs / tb); }
    return out;
  }
  function watershed(g, f, px, py, snap) {
    const w = g.w, h = g.h, N = w * h; let best = py * w + px, bv = -1;
    for (let j = -snap; j <= snap; j++) for (let i = -snap; i <= snap; i++) {
      const x = px + i, y = py + j; if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const v = f.acc[y * w + x] - Math.hypot(i, j) * 0.01; if (v > bv) { bv = v; best = y * w + x; }
    }
    const mark = new Uint8Array(N); let n = 0, edge = false;
    for (let i = 0; i < N; i++) { const c = f.order[i]; if (c === best || (f.recv[c] >= 0 && mark[f.recv[c]])) { mark[c] = 1; n++; const x = c % w, y = (c - x) / w; if (x <= 1 || y <= 1 || x >= w - 2 || y >= h - 2) edge = true; } }
    return { outlet: best, mark: mark, n: n, touchesEdge: edge };
  }
  function outline(mark, w, h) {                          // contour extérieur du masque (arêtes de mailles chaînées)
    const next = new Map();
    const add = (x0, y0, x1, y1) => { const k = y0 * (w + 1) + x0; (next.get(k) || next.set(k, []).get(k)).push([x1, y1]); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!mark[y * w + x]) continue;
      if (y === 0 || !mark[(y - 1) * w + x]) add(x, y, x + 1, y);
      if (x === w - 1 || !mark[y * w + x + 1]) add(x + 1, y, x + 1, y + 1);
      if (y === h - 1 || !mark[(y + 1) * w + x]) add(x + 1, y + 1, x, y + 1);
      if (x === 0 || !mark[y * w + x - 1]) add(x, y + 1, x, y);
    }
    let best = [];
    while (next.size) {
      const k0 = next.keys().next().value, x0 = k0 % (w + 1), y0 = (k0 - x0) / (w + 1), loop = [[x0, y0]]; let x = x0, y = y0;
      for (let guard = 0; guard < 4e6; guard++) {
        const k = y * (w + 1) + x, arr = next.get(k); if (!arr || !arr.length) break;
        const e = arr.pop(); if (!arr.length) next.delete(k);
        x = e[0]; y = e[1]; if (x === x0 && y === y0) break; loop.push([x, y]);
      }
      if (loop.length > best.length) best = loop;
    }
    return best;
  }
  function simplify(pts, tol) {                           // Douglas-Peucker itératif
    if (pts.length < 4) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st = [[0, pts.length - 1]];
    while (st.length) {
      const [a, b] = st.pop(); let md = 0, mi = -1; const A_ = pts[a], B_ = pts[b], dx = B_[0] - A_[0], dy = B_[1] - A_[1], L2 = dx * dx + dy * dy || 1;
      for (let i = a + 1; i < b; i++) { const t = clamp(((pts[i][0] - A_[0]) * dx + (pts[i][1] - A_[1]) * dy) / L2, 0, 1), d = Math.hypot(pts[i][0] - A_[0] - t * dx, pts[i][1] - A_[1] - t * dy); if (d > md) { md = d; mi = i; } }
      if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
    }
    return pts.filter((p, i) => keep[i]);
  }

  /* ---------- grille de la vue ---------- */
  function fwd(g) {                                       // lat/lon -> pixel (non arrondi) de la grille
    const o = g.toLL(-0.5, -0.5), m0 = merc(o[0], o[1]);
    return (lat, lon) => { const m = merc(lat, lon); return [(m.x - m0.x) / g.mpp - 0.5, (m0.y - m.y) / g.mpp - 0.5]; };
  }
  async function viewDem() {
    const bb = map.getBounds(), b = { w: bb.getWest(), e: bb.getEast(), s: bb.getSouth(), n: bb.getNorth() };
    const key = [b.w, b.e, b.s, b.n, map.getZoom()].map(v => v.toFixed(4)).join('|');
    if (H.cache && H.cache.key === key) return H.cache;
    const g = await A.geoKit.demGrid(b); g.cell = g.mpp * Math.cos((b.s + b.n) / 2 * rad); g.f = fwd(g);
    const c = { key: key, g: g, flow: null, terr: null };
    H.cache = c; clearDerived(); return c;
  }
  async function getFlow(c) { if (!c.flow) { msg('Calcul des directions d’écoulement…'); await tick(); c.flow = await flow(c.g); } return c.flow; }
  const msg = t => { $('#hydOut').textContent = t || ''; };
  const edges = g => { const a = g.toLL(-0.5, -0.5), b = g.toLL(g.w - 0.5, g.h - 0.5); return [[b[0], a[1]], [a[0], b[1]]]; };
  function overlay(name, cv, g, op) {
    if (H.layers[name]) map.removeLayer(H.layers[name]);
    H.layers[name] = L.imageOverlay(cv.toDataURL('image/png'), edges(g), { pane: 'geo', opacity: op, interactive: false }).addTo(map);
  }
  function clearDerived() { ['net', 'ras'].forEach(k => { if (H.layers[k]) { map.removeLayer(H.layers[k]); H.layers[k] = null; } }); $('#hydLegend').hidden = true; }

  /* ---------- réseau de drainage ---------- */
  const thrCells = g => Math.max(8, Math.round(parseFloat(String($('#hydThr').value).replace(',', '.')) * 1e6 / (g.cell * g.cell)) || 50);
  async function network() {
    const c = await viewDem(), g = c.g, f = await getFlow(c), T = thrCells(g), w = g.w, h = g.h, N = w * h;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d'); x.lineCap = 'round';
    let n = 0, len = 0, amax = 0;
    for (let i = 0; i < N; i++) amax = Math.max(amax, f.acc[i]);
    const lw = a => 0.7 + 1.6 * Math.log(a / T + 1) / Math.log(amax / T + 1.5);
    const bins = [[], [], [], []];
    for (let i = 0; i < N; i++) { if (f.acc[i] < T || f.recv[i] < 0) continue; const q = Math.min(3, Math.floor(Math.log(f.acc[i] / T) / Math.log(amax / T + 1.01) * 4)); bins[q].push(i); }
    bins.forEach((b, q) => { x.strokeStyle = ['#7ec8ff', '#4aa8f0', '#2a86e0', '#1565c0'][q]; x.lineWidth = lw(T * Math.pow(amax / T, (q + 0.5) / 4)); x.beginPath(); b.forEach(i => { const r = f.recv[i], xx = i % w, yy = (i - xx) / w, rx = r % w, ry = (r - rx) / w; x.moveTo(xx + 0.5, yy + 0.5); x.lineTo(rx + 0.5, ry + 0.5); n++; len += (Math.abs(rx - xx) && Math.abs(ry - yy) ? Math.SQRT2 : 1) * g.cell; }); x.stroke(); });
    overlay('net', cv, g, 0.95);
    H.net = { T: T, len: len / 1000 };
    const area = w * h * g.cell * g.cell / 1e6;
    msg('Réseau de drainage : cours d’eau drainant plus de ' + fmt(T * g.cell * g.cell / 1e6, 1) + ' km². ' + fmt(len / 1000, 0) + ' km de cours d’eau dans la vue, soit une densité de ' + fmt(len / 1000 / area, 2) + ' km/km². Plus le trait est épais, plus le bassin drainé est grand.');
  }

  /* ---------- bassin versant ---------- */
  async function doWatershed(latlng) {
    msg('Calcul du bassin versant…');
    const c = await viewDem(), g = c.g, f = await getFlow(c), p = g.f(latlng.lat, latlng.lng), px = Math.round(p[0]), py = Math.round(p[1]);
    if (px < 1 || py < 1 || px >= g.w - 1 || py >= g.h - 1) { msg(''); toast('Point hors de la vue : cliquez à l’intérieur de la carte.'); return; }
    const ws = watershed(g, f, px, py, Math.max(3, Math.round(300 / g.mpp * 3)));
    const ring = simplify(outline(ws.mark, g.w, g.h), 0.8).map(q => { const ll = g.toLL(q[0] - 0.5, q[1] - 0.5); return [ll[1], ll[0]]; });
    if (H.layers.ws) map.removeLayer(H.layers.ws);
    H.layers.ws = L.layerGroup().addTo(map);
    L.polygon(ring.map(q => [q[1], q[0]]), { color: '#ff7a1a', weight: 2.5, fillColor: '#ff7a1a', fillOpacity: 0.12, interactive: false, pane: 'geo' }).addTo(H.layers.ws);
    const ol = g.toLL(ws.outlet % g.w, Math.floor(ws.outlet / g.w));
    L.circleMarker(ol, { radius: 6, color: '#fff', weight: 2, fillColor: '#ff7a1a', fillOpacity: 1, interactive: false, pane: 'geo' }).addTo(H.layers.ws);
    const T = c.terr || (c.terr = terrain(g));
    let zs = 0, zmax = -1e9, zmin = 1e9, sl = 0, ln = 0, edgeLen = 0; const th = thrCells(g);
    for (let i = 0; i < g.w * g.h; i++) if (ws.mark[i]) { const e = g.a[i]; zs += e; if (e > zmax) zmax = e; if (e < zmin) zmin = e; sl += T.slope[i]; if (f.acc[i] >= th) ln += g.cell; }
    const area = ws.n * g.cell * g.cell / 1e6, zo = g.a[ws.outlet];
    H.ws = { ring: ring, area: area, ol: ol, zo: zo, zmax: zmax, zmean: zs / ws.n, slope: sl / ws.n, dd: ln / 1000 / area };
    msg('Bassin versant : ' + fmt(area, area < 10 ? 2 : 0) + ' km² · exutoire ' + fmt(zo) + ' m · sommet ' + fmt(zmax) + ' m · altitude moyenne ' + fmt(H.ws.zmean) + ' m · dénivelé ' + fmt(zmax - zo) + ' m · pente moyenne ' + fmt(H.ws.slope, 1) + '° · densité de drainage ' + fmt(H.ws.dd, 2) + ' km/km²' +
      (ws.touchesEdge ? '. ⚠ Le bassin touche le bord de la vue : dézoomez pour le voir en entier.' : '.'));
    $('#hydZone').hidden = false;
  }

  /* ---------- pente, courbure, TWI ---------- */
  const RAMPS = {
    slope: { n: 'Pente (°)', lo: 0, hi: 45, c: [[0.0, [255, 255, 204]], [0.35, [254, 178, 76]], [0.7, [240, 59, 32]], [1, [90, 0, 38]]], u: '°' },
    curv: { n: 'Courbure (convexe → concave)', lo: -0.02, hi: 0.02, c: [[0, [180, 70, 40]], [0.5, [245, 245, 240]], [1, [30, 90, 170]]], u: '' },
    twi: { n: 'Indice d’humidité topographique (TWI)', lo: 4, hi: 14, c: [[0, [250, 240, 200]], [0.5, [120, 190, 210]], [1, [8, 48, 107]]], u: '' }
  };
  const ramp = (r, t) => { t = clamp(t, 0, 1); for (let i = 1; i < r.c.length; i++) if (t <= r.c[i][0]) { const a = r.c[i - 1], b = r.c[i], u = (t - a[0]) / (b[0] - a[0]); return a[1].map((v, k) => Math.round(v + (b[1][k] - v) * u)); } return r.c[r.c.length - 1][1]; };
  async function raster(kind) {
    if (!kind) { if (H.layers.ras) { map.removeLayer(H.layers.ras); H.layers.ras = null; } $('#hydLegend').hidden = true; return; }
    const c = await viewDem(), g = c.g, N = g.w * g.h, r = RAMPS[kind]; let v;
    c.terr = c.terr || terrain(g);
    if (kind === 'slope') v = c.terr.slope; else if (kind === 'curv') { v = new Float32Array(N); for (let i = 0; i < N; i++) v[i] = -c.terr.curv[i]; }
    else { const f = await getFlow(c); v = twi(g, f); }
    const cv = document.createElement('canvas'); cv.width = g.w; cv.height = g.h; const x = cv.getContext('2d'), im = x.createImageData(g.w, g.h);
    for (let i = 0; i < N; i++) { const q = ramp(r, (v[i] - r.lo) / (r.hi - r.lo)); im.data[i * 4] = q[0]; im.data[i * 4 + 1] = q[1]; im.data[i * 4 + 2] = q[2]; im.data[i * 4 + 3] = (i % g.w === 0 || i < g.w || i >= N - g.w || i % g.w === g.w - 1) ? 0 : 215; }
    x.putImageData(im, 0, 0); overlay('ras', cv, g, 0.9);
    $('#hydLegend').hidden = false; $('#hydLegendTxt').textContent = r.n + ' : ' + fmt(r.lo, kind === 'curv' ? 2 : 0) + ' → ' + fmt(r.hi, kind === 'curv' ? 2 : 0);
    $('#hydLegendBar').style.background = 'linear-gradient(90deg,' + r.c.map(s => 'rgb(' + s[1].join(',') + ') ' + Math.round(s[0] * 100) + '%').join(',') + ')';
    msg(kind === 'twi' ? 'TWI : les valeurs élevées (bleu foncé) sont des fonds de vallée et des bas de versant où l’eau converge et s’accumule : zones favorables à l’infiltration et aux sources.' : kind === 'curv' ? 'Courbure : bleu = concave (l’eau converge, vallées), brun = convexe (crêtes). Utile pour repérer les talwegs encaissés le long des failles.' : 'Pente calculée par la méthode de Horn sur le MNT de la vue.');
  }

  /* ---------- profil d’élévation ---------- */
  const bil = (g, px, py) => { const x0 = clamp(Math.floor(px), 0, g.w - 2), y0 = clamp(Math.floor(py), 0, g.h - 2), fx = clamp(px - x0, 0, 1), fy = clamp(py - y0, 0, 1), a = g.a; return (a[y0 * g.w + x0] * (1 - fx) + a[y0 * g.w + x0 + 1] * fx) * (1 - fy) + (a[(y0 + 1) * g.w + x0] * (1 - fx) + a[(y0 + 1) * g.w + x0 + 1] * fx) * fy; };
  const hav = (a, b) => { const dl = (b[0] - a[0]) * rad, dn = (b[1] - a[1]) * rad, s = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dn / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(s)); };
  async function profile(pts) {
    msg('Calcul du profil…');
    const lat = pts.map(p => p.lat), lon = pts.map(p => p.lng), pad = 0.05 * Math.max(Math.max.apply(0, lon) - Math.min.apply(0, lon), Math.max.apply(0, lat) - Math.min.apply(0, lat), 0.01);
    const b = { w: Math.min.apply(0, lon) - pad, e: Math.max.apply(0, lon) + pad, s: Math.min.apply(0, lat) - pad, n: Math.max.apply(0, lat) + pad };
    const g = await A.geoKit.demGrid(b); g.f = fwd(g);
    const step = Math.max(g.mpp * Math.cos(((b.s + b.n) / 2) * rad), 5); let D = [], Z = [], cum = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = [pts[i].lat, pts[i].lng], p1 = [pts[i + 1].lat, pts[i + 1].lng], L_ = hav(p0, p1), n = Math.max(1, Math.round(L_ / step));
      for (let k = (i ? 1 : 0); k <= n; k++) { const t = k / n, la = p0[0] + (p1[0] - p0[0]) * t, lo = p0[1] + (p1[1] - p0[1]) * t, q = g.f(la, lo); D.push((cum + L_ * t) / 1000); Z.push(bil(g, q[0], q[1])); }
      cum += L_;
    }
    const sm = Z.map((v, i) => { let s = 0, c = 0; for (let j = -1; j <= 1; j++) { const x = Z[i + j]; if (x != null) { s += x; c++; } } return s / c; });
    let up = 0, dn = 0; for (let i = 1; i < sm.length; i++) { const d = sm[i] - sm[i - 1]; if (d > 0) up += d; else dn -= d; }
    const slopeMean = Math.atan((up + dn) / (cum || 1)) / rad;
    H.prof = { d: D, z: Z.map(v => Math.round(v * 10) / 10), len: cum / 1000, min: Math.min.apply(0, Z), max: Math.max.apply(0, Z), up: up, dn: dn, pts: pts };
    drawProfile();
    msg('Profil : ' + fmt(cum / 1000, 2) + ' km · altitude ' + fmt(H.prof.min) + ' à ' + fmt(H.prof.max) + ' m · montée cumulée ' + fmt(up) + ' m · descente cumulée ' + fmt(dn) + ' m · pente moyenne du tracé ' + fmt(slopeMean, 1) + '°. Résolution du MNT : ' + fmt(g.mpp * Math.cos(((b.s + b.n) / 2) * rad)) + ' m.');
  }
  function drawProfile() {
    const p = H.prof; if (!p || typeof Chart === 'undefined') return;
    $('#hydProfBox').hidden = false;
    if (A.charts.prof) { A.charts.prof.destroy(); delete A.charts.prof; }
    A.charts.prof = new Chart($('#chProf'), { type: 'line', data: { labels: p.d.map(d => d.toFixed(2)), datasets: [{ label: 'Altitude (m)', data: p.z, borderColor: '#e0a526', backgroundColor: 'rgba(224,165,38,.25)', fill: true, pointRadius: 0, borderWidth: 2, tension: 0.15 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { x: { title: { display: true, text: 'distance (km)' }, ticks: { maxTicksLimit: 7, maxRotation: 0 } }, y: { title: { display: true, text: 'm' } } } } });
    A.registerChart('prof', 'chProf', () => 'Profil d’élévation (' + fmt(p.len, 1) + ' km)', 'AWS Terrain Tiles (SRTM / ASTER GDEM)');
  }

  /* ---------- recoupement failles × cours d’eau ---------- */
  async function lineamentStreams() {
    const LIN = A.geoKit.LIN; if (!LIN || !LIN.feats.length) { toast('Extrayez d’abord des failles (section Géologie), puis revenez ici.'); return; }
    const c = await viewDem(), g = c.g, f = await getFlow(c), w = g.w, h = g.h, N = w * h, T = thrCells(g);
    const dist = Math.max(100, parseFloat(String($('#hydBuf').value).replace(',', '.')) || 500), wpx = 2 * dist / g.cell;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d'); x.strokeStyle = '#fff'; x.lineWidth = Math.max(1, wpx); x.lineCap = 'butt'; x.beginPath();
    LIN.feats.forEach(l => { const a = g.f(l.p0[0], l.p0[1]), b = g.f(l.p1[0], l.p1[1]); x.moveTo(a[0] + 0.5, a[1] + 0.5); x.lineTo(b[0] + 0.5, b[1] + 0.5); }); x.stroke();
    const d = x.getImageData(0, 0, w, h).data; let all = 0, near = 0, st = 0, stNear = 0;
    for (let i = 0; i < N; i++) { const inside = d[i * 4 + 3] > 128; all++; if (inside) near++; if (f.acc[i] >= T) { st++; if (inside) stNear++; } }
    if (!st) { toast('Aucun cours d’eau au seuil choisi : baissez le seuil de drainage.'); return; }
    const pr = near / all * 100, ps = stNear / st * 100, ratio = ps / Math.max(pr, 0.01);
    msg('Recoupement : ' + fmt(ps, 0) + ' % des cours d’eau passent à moins de ' + fmt(dist) + ' m d’un linéament, contre ' + fmt(pr, 0) + ' % de la vue (rapport ' + fmt(ratio, 1) + '). ' + (ratio > 1.3 ? 'Les cours d’eau sont plus proches des failles que le hasard ne le prédit : contrôle structural probable, à confirmer sur le terrain.' : ratio < 0.8 ? 'Les cours d’eau évitent plutôt les linéaments extraits.' : 'Pas de lien net entre les cours d’eau et les linéaments extraits.'));
  }

  /* ---------- interface ---------- */
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { console.error(e); msg(''); toast(e && e.name === 'SecurityError' ? 'Tuiles d’élévation illisibles (CORS).' : 'Calcul impossible : ' + (e && e.message || e)); } finally { btn.disabled = false; } };
  const closeSheets = () => { if (window.innerWidth <= 1100) { const l = $('#left'); if (l) l.classList.add('closed'); } };
  $('#hydWs').addEventListener('click', () => { closeSheets(); A.drawTool.start('point', r => busy($('#hydWs'), () => doWatershed(r.pts[0])), 'Touchez la carte sur un cours d’eau (ou près) : l’exutoire du bassin versant.'); });
  $('#hydNet').addEventListener('click', () => busy($('#hydNet'), network));
  $('#hydProf').addEventListener('click', () => { closeSheets(); A.drawTool.start('line', r => busy($('#hydProf'), () => profile(r.pts)), 'Touchez les points du profil (2 minimum), puis « Terminer ».'); });
  $('#hydRas').addEventListener('change', e => busy($('#hydRas'), () => raster(e.target.value)));
  $('#hydLin').addEventListener('click', () => busy($('#hydLin'), lineamentStreams));
  $('#hydClear').addEventListener('click', () => { Object.keys(H.layers).forEach(k => { if (H.layers[k]) { map.removeLayer(H.layers[k]); H.layers[k] = null; } }); H.ws = null; H.prof = null; $('#hydProfBox').hidden = true; $('#hydLegend').hidden = true; $('#hydZone').hidden = true; $('#hydRas').value = ''; msg(''); });
  $('#hydZone').addEventListener('click', () => { if (H.ws && A.zoneKit) A.zoneKit.show(H.ws.ring); });
  $('#hydCsv').addEventListener('click', () => {
    const p = H.prof; if (!p) return;
    const rows = ['distance_km;altitude_m;lat;lon'];
    const cum = [0]; for (let i = 1; i < p.pts.length; i++) cum.push(cum[i - 1] + hav([p.pts[i - 1].lat, p.pts[i - 1].lng], [p.pts[i].lat, p.pts[i].lng]) / 1000);
    p.d.forEach((d, i) => { let k = 0; while (k < cum.length - 2 && cum[k + 1] < d) k++; const t = cum[k + 1] > cum[k] ? clamp((d - cum[k]) / (cum[k + 1] - cum[k]), 0, 1) : 0; rows.push([d.toFixed(3), p.z[i], (p.pts[k].lat + (p.pts[k + 1].lat - p.pts[k].lat) * t).toFixed(5), (p.pts[k].lng + (p.pts[k + 1].lng - p.pts[k].lng) * t).toFixed(5)].join(';').replace(/\./g, ',')); });
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' })); a.download = 'profil_' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  });
  A.hydroKit = { flow: flow, terrain: terrain, twi: twi, watershed: watershed, outline: outline, simplify: simplify, state: H };
})();
