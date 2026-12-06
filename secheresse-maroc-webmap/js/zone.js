/* ==========================================================================
   Statistiques d’une zone : on dessine un polygone (ou un rectangle, ou on prend le bassin),
   on obtient l’indice moyen, la part de la zone en sécheresse, la tendance de la pluie depuis 2000
   (pente de Sen + test de Mann-Kendall), deux graphiques et une fiche PDF d’une page.
   Tout est calculé dans le navigateur à partir des points NASA POWER déjà chargés.
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app;
  if (!A || !window.L || !document.querySelector('#zoneSec')) return;
  const map = A.map, S = A.S, DR = A.DR, toast = A.toast, INDICES = A.INDICES;
  const $ = s => document.querySelector(s);
  const FULL = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const fmt = (v, d) => isNaN(v) ? '–' : (v < 0 ? '−' : '') + Math.abs(v).toFixed(d == null ? 1 : d).replace('.', ',');
  const sg = (v, d) => isNaN(v) ? '–' : (v < 0 ? '−' : '+') + Math.abs(v).toFixed(d == null ? 1 : d).replace('.', ',');
  const pad = n => String(n).padStart(2, '0');
  const layer = L.layerGroup().addTo(map);
  const Z = { poly: null, res: null };

  /* ---------- géométrie ---------- */
  function inRing(lon, lat, ring) {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > lat) !== (b[1] > lat) && lon < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  const rad = Math.PI / 180;
  function areaKm2(ring) {                                 // aire sphérique approchée (formule de Chamberlain-Duquette)
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      s += (q[0] - p[0]) * rad * (2 + Math.sin(p[1] * rad) + Math.sin(q[1] * rad));
    }
    return Math.abs(s) * 6371.0088 * 6371.0088 / 2;
  }
  function basinRing() {
    const g = window.BASIN_DATA && window.BASIN_DATA.basin; if (!g) return null;
    const geo = g.geometry || g, polys = geo.type === 'MultiPolygon' ? geo.coordinates : [geo.coordinates];
    let best = null, ba = -1;
    polys.forEach(p => { const a = areaKm2(p[0]); if (a > ba) { ba = a; best = p[0]; } });
    return best;
  }

  /* ---------- statistiques ---------- */
  function senMK(xs, ys) {                                 // pente de Sen + p de Mann-Kendall (approx. normale)
    const n = ys.length, sl = []; let s = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      sl.push((ys[j] - ys[i]) / (xs[j] - xs[i])); s += Math.sign(ys[j] - ys[i]);
    }
    sl.sort((a, b) => a - b);
    const slope = sl.length ? (sl.length % 2 ? sl[(sl.length - 1) / 2] : (sl[sl.length / 2 - 1] + sl[sl.length / 2]) / 2) : NaN;
    const v = n * (n - 1) * (2 * n + 5) / 18, z = s === 0 ? 0 : (s - Math.sign(s)) / Math.sqrt(v);
    const erf = x => { const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; };
    const p = 2 * (1 - 0.5 * (1 + erf(Math.abs(z) / Math.SQRT2)));
    return { slope: slope, p: p, n: n };
  }
  function pointsIn(ring) {
    const inside = S.data.points.filter(p => inRing(p.lon, p.lat, ring));
    if (inside.length) return { pts: inside, note: '' };
    const c = ring.reduce((a, q) => [a[0] + q[0] / ring.length, a[1] + q[1] / ring.length], [0, 0]);
    const near = S.data.points.slice().sort((a, b) => Math.hypot(a.lon - c[0], a.lat - c[1]) - Math.hypot(b.lon - c[0], b.lat - c[1])).slice(0, 3);
    return { pts: near, note: 'Zone plus petite que la maille des données : moyenne des 3 points les plus proches.' };
  }
  function compute(ring) {
    if (!S.data) throw new Error('Les pluies ne sont pas encore chargées.');
    const sel = pointsIn(ring), pts = sel.pts, id = S.idx, N = S.data.N, thr = id === 'pct' ? -30 : -1;
    const mean = new Float32Array(N).fill(NaN), share = new Float32Array(N).fill(NaN);
    for (let t = 0; t < N; t++) {
      let s = 0, c = 0, d = 0;
      pts.forEach(p => { const v = p.ind[id][t]; if (!isNaN(v)) { s += v; c++; if (v <= thr) d++; } });
      if (c) { mean[t] = s / c; share[t] = 100 * d / c; }
    }
    const y0 = DR.yearOf(S.studyStart), hy = DR.hydroYears(S.data, pts, y0);
    const tr = hy.length >= 8 ? senMK(hy.map(h => h.y), hy.map(h => h.mm)) : null;
    const normal = pts.reduce((a, p) => a + p.normalAnnual, 0) / pts.length;
    let nd = 0, nn = 0; for (let t = S.studyStart; t < N; t++) if (!isNaN(mean[t])) { nn++; if (mean[t] <= thr) nd++; }
    const lo = pts.reduce((m, p) => { const v = p.ind[id][S.t]; return !isNaN(v) && (!m || v < m.v) ? { v: v, p: p } : m; }, null);
    return { ring: ring, pts: pts, note: sel.note, id: id, t: S.t, mean: mean, share: share, hy: hy, trend: tr, normal: normal, area: areaKm2(ring), monthsDry: nn ? 100 * nd / nn : NaN, lo: lo };
  }

  /* ---------- affichage ---------- */
  const cls = (id, v) => id === 'pct' ? DR.pctClass(v) : DR.spiClass(v);
  const valTxt = (id, v) => id === 'pct' ? (isNaN(v) ? '–' : sg(v, 0) + ' %') : sg(v, 1);
  function trendTxt(r) {
    if (!r.trend) return { big: '–', sub: 'période trop courte pour une tendance', cls: '' };
    const per = r.trend.slope * 10, pc = r.normal ? per / r.normal * 100 : NaN, sig = r.trend.p < 0.05;
    return { big: sg(per, 0) + ' mm', sub: 'par décennie (' + sg(pc, 0) + ' % de la normale) · ' + (sig ? 'significatif (p = ' + fmt(r.trend.p, 2) + ')' : 'non significatif (p = ' + fmt(r.trend.p, 2) + ')'), cls: sig ? (per < 0 ? 'neg' : 'pos') : '' };
  }
  function render() {
    const r = Z.res; if (!r) return;
    $('#zoneEmpty').hidden = true; $('#zoneBody').hidden = false;
    const id = r.id, v = r.mean[r.t], tt = trendTxt(r);
    $('#zArea').textContent = (r.area >= 100 ? Math.round(r.area).toLocaleString('fr-FR') : fmt(r.area, 1)) + ' km²';
    $('#zPts').textContent = r.pts.length + ' point' + (r.pts.length > 1 ? 's' : '') + ' de données';
    $('#zVal').textContent = valTxt(id, v);
    $('#zValLbl').textContent = INDICES[id].short + ' moyen · ' + A.longLabel(r.t) + ' · ' + cls(id, v);
    $('#zShare').textContent = isNaN(r.share[r.t]) ? '–' : Math.round(r.share[r.t]) + ' %';
    $('#zShareLbl').textContent = id === 'pct' ? 'de la zone à −30 % ou moins' : 'de la zone en sécheresse (SPI ≤ −1)';
    $('#zTrend').textContent = tt.big; $('#zTrend').className = tt.cls; $('#zTrendLbl').textContent = tt.sub;
    $('#zDry').textContent = isNaN(r.monthsDry) ? '–' : Math.round(r.monthsDry) + ' %';
    $('#zDryLbl').textContent = 'des mois depuis ' + FULL[DR.monthOf(S.studyStart)] + ' ' + DR.yearOf(S.studyStart) + ' en sécheresse';
    $('#zNote').textContent = r.note;
    $('#zTitle').textContent = 'Zone · ' + INDICES[id].short;
    drawCharts();
    $('#zPdf').disabled = false; $('#zCsv').disabled = false;
  }
  function drawCharts() {
    const r = Z.res; if (!r || typeof Chart === 'undefined') return;
    const id = r.id, labels = []; for (let t = S.studyStart; t < S.data.N; t++) labels.push(t);
    const vals = labels.map(t => r.mean[t]), thr = id === 'pct' ? -30 : -1;
    const col = v => isNaN(v) ? '#555c61' : (v <= thr ? '#d7301f' : v >= -thr ? '#2c7bb6' : '#8a9aa3');
    const ma = vals.map((_, i) => { if (i < 11) return NaN; let s = 0, c = 0; for (let j = 0; j < 12; j++) { const x = vals[i - j]; if (!isNaN(x)) { s += x; c++; } } return c > 8 ? s / c : NaN; });
    ['zone', 'zoneHy'].forEach(k => { if (A.charts[k]) { A.charts[k].destroy(); delete A.charts[k]; } });
    A.charts.zone = new Chart($('#chZone'), {
      type: 'bar',
      data: { labels: labels, datasets: [
        { type: 'line', label: 'Moyenne sur 12 mois', data: ma, borderColor: '#e0a526', borderWidth: 2, pointRadius: 0, order: 0, spanGaps: false },
        { label: INDICES[id].short + ' mensuel', data: vals, backgroundColor: vals.map(col), borderWidth: 0, barPercentage: 1, categoryPercentage: 1, order: 1 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: true, labels: { boxWidth: 10 } }, tooltip: { callbacks: { title: it => A.longLabel(labels[it[0].dataIndex]) } } },
        scales: { x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, callback: function (v) { const t = labels[v]; return DR.monthOf(t) === 0 && DR.yearOf(t) % 4 === 0 ? DR.yearOf(t) : ''; } } }, y: { suggestedMin: id === 'pct' ? -100 : -3, suggestedMax: id === 'pct' ? 100 : 3 } } }
    });
    A.registerChart('zone', 'chZone', () => 'Zone · ' + INDICES[id].label, 'NASA POWER (PRECTOTCORR), calcul dans le navigateur');
    const hy = r.hy, tr = r.trend, x0 = hy.length ? hy[0].y : 0;
    const trendLine = tr ? hy.map(h => { const mid = hy.map(q => q.mm).sort((a, b) => a - b)[Math.floor(hy.length / 2)]; return mid + tr.slope * (h.y - (hy[0].y + hy[hy.length - 1].y) / 2); }) : [];
    A.charts.zoneHy = new Chart($('#chZoneHy'), {
      type: 'bar',
      data: { labels: hy.map(h => h.label), datasets: [
        { type: 'line', label: 'Normale 1991–2020', data: hy.map(h => h.normal), borderColor: '#9fb4bf', borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0 },
        { type: 'line', label: 'Tendance (Sen)', data: trendLine, borderColor: '#e0a526', borderWidth: 2.5, pointRadius: 0 },
        { label: 'Pluie de l’année hydrologique (mm)', data: hy.map(h => Math.round(h.mm)), backgroundColor: hy.map(h => h.ratio < 0.8 ? '#d7301f' : h.ratio > 1.2 ? '#2c7bb6' : '#8a9aa3'), borderWidth: 0 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: true, labels: { boxWidth: 10 } } },
        scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 7 } }, y: { beginAtZero: true, title: { display: true, text: 'mm' } } } }
    });
    A.registerChart('zoneHy', 'chZoneHy', () => 'Zone · pluie par année hydrologique (sept.→août)', 'NASA POWER, calcul dans le navigateur');
  }
  function show(ring) {
    layer.clearLayers();
    L.polygon(ring.map(q => [q[1], q[0]]), { color: '#e0a526', weight: 2.5, dashArray: '6 4', fillOpacity: 0.06, interactive: false, pane: 'overlayPane' }).addTo(layer);
    try { Z.res = compute(ring); Z.ring = ring; } catch (e) { toast(e.message); return; }
    render();
    const tab = document.querySelector('[data-tab="t-zone"]'); if (tab) tab.click();
    const rp = $('#right'); if (rp) rp.classList.remove('closed');
    if (window.innerWidth <= 1100) { const lp = $('#left'); if (lp) lp.classList.add('closed'); }
  }
  const ringFrom = pts => pts.map(p => [p.lng, p.lat]);

  /* ---------- boutons ---------- */
  const draw = kind => {
    if (!A.drawTool) return;
    if (!S.data) { toast('Attendez la fin du chargement des pluies.'); return; }
    A.drawTool.start(kind, r => show(ringFrom(r.pts)), kind === 'rect' ? 'Touchez deux coins opposés de la zone à analyser.' : 'Touchez les sommets de la zone (3 minimum), puis « Terminer ».');
  };
  $('#zRect').addEventListener('click', () => draw('rect'));
  $('#zPoly').addEventListener('click', () => draw('poly'));
  $('#zBasin').addEventListener('click', () => { const r = basinRing(); if (!r) { toast('Contour du bassin indisponible.'); return; } if (!S.data) { toast('Attendez la fin du chargement des pluies.'); return; } show(r); });
  $('#zClear').addEventListener('click', () => { layer.clearLayers(); Z.res = null; $('#zoneEmpty').hidden = false; $('#zoneBody').hidden = true; });
  const redo = () => { if (Z.res && Z.ring) { try { Z.res = compute(Z.ring); render(); } catch (e) { /* données absentes */ } } };
  $('#slider').addEventListener('input', redo);
  ['#btnPrev', '#btnNext', '#btnPlay', '#goto', '#goMonth', '#goYear', '#idxSel'].forEach(s => { const e = $(s); if (e) e.addEventListener('click', () => setTimeout(redo, 60)); });
  ['#idxSel', '#goMonth', '#goYear'].forEach(s => { const e = $(s); if (e) e.addEventListener('change', () => setTimeout(redo, 60)); });
  setInterval(() => { if (Z.res && Z.res.t !== S.t) redo(); }, 700);   // filet de sécurité : suit le mois et l’indice affichés

  $('#zCsv').addEventListener('click', () => {
    const r = Z.res; if (!r) return;
    const q = x => '"' + String(x).replace(/"/g, '""') + '"', rows = [['mois', INDICES[r.id].short + ' moyen de la zone', 'part de la zone en secheresse (%)'].map(q).join(';')];
    for (let t = S.studyStart; t < S.data.N; t++) rows.push([q(DR.yearOf(t) + '-' + pad(DR.monthOf(t) + 1)), isNaN(r.mean[t]) ? '' : r.mean[t].toFixed(3).replace('.', ','), isNaN(r.share[t]) ? '' : Math.round(r.share[t])].join(';'));
    dl(new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' }), 'zone_' + stamp() + '.csv');
  });
  const stamp = () => { const d = new Date(); return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()); };
  const dl = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000); };

  /* ---------- fiche PDF d’une page ---------- */
  function barChart(g, x, y, w, h, vals, colors, o) {
    g.save(); g.fillStyle = '#fff'; g.fillRect(x, y, w, h);
    const ok = vals.filter(v => !isNaN(v)), lo = Math.min(o.min != null ? o.min : Math.min.apply(0, ok), o.zero ? 0 : Infinity), hi = Math.max(o.max != null ? o.max : Math.max.apply(0, ok), 0);
    const sy = v => y + h - (v - lo) / (hi - lo || 1) * h, bw = w / vals.length;
    g.strokeStyle = '#d7dde0'; g.lineWidth = 1; g.fillStyle = '#5b6b73'; g.font = (o.f || 22) + 'px sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'right';
    (o.ticks || []).forEach(v => { g.beginPath(); g.moveTo(x, sy(v)); g.lineTo(x + w, sy(v)); g.stroke(); g.fillText(String(v).replace('-', '−'), x - 8, sy(v)); });
    vals.forEach((v, i) => { if (isNaN(v)) return; g.fillStyle = colors[i]; const y0 = sy(0), y1 = sy(v); g.fillRect(x + i * bw, Math.min(y0, y1), Math.max(1, bw - (o.gap || 0)), Math.abs(y1 - y0)); });
    (o.lines || []).forEach(l => { g.strokeStyle = l.c; g.lineWidth = l.w || 3; g.setLineDash(l.d || []); g.beginPath(); let st = false; l.v.forEach((v, i) => { if (isNaN(v)) { st = false; return; } const px = x + (i + 0.5) * bw, py = sy(v); st ? g.lineTo(px, py) : g.moveTo(px, py); st = true; }); g.stroke(); });
    g.setLineDash([]); g.fillStyle = '#5b6b73'; g.textAlign = 'center'; g.textBaseline = 'top';
    (o.xl || []).forEach(a => g.fillText(a[1], x + (a[0] + 0.5) * bw, y + h + 8));
    g.restore();
  }
  async function makeReport() {
    const r = Z.res, K = A.exportKit; if (!r || !K) return;
    const btn = $('#zPdf'); btn.disabled = true; btn.textContent = 'Préparation…';
    try {
      const DPI = 200, k = DPI / 25.4, W = Math.round(210 * k), H = Math.round(297 * k), mm = v => Math.round(v * k);
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#0f1b24'; g.fillRect(0, 0, W, mm(30));
      g.fillStyle = '#e0a526'; g.fillRect(0, mm(30), W, mm(1.4));
      g.fillStyle = '#fff'; g.textBaseline = 'alphabetic'; g.font = '700 ' + mm(8) + 'px sans-serif'; g.fillText('Fiche de zone · sécheresse', mm(14), mm(15));
      g.font = mm(4.2) + 'px sans-serif'; g.fillStyle = '#c9d6dc';
      g.fillText(A.longLabel(r.t) + ' · ' + INDICES[r.id].label, mm(14), mm(23));
      /* carte */
      const b = r.ring.reduce((a, q) => ({ w: Math.min(a.w, q[0]), e: Math.max(a.e, q[0]), s: Math.min(a.s, q[1]), n: Math.max(a.n, q[1]) }), { w: 180, e: -180, s: 90, n: -90 });
      const padd = Math.max(b.e - b.w, b.n - b.s) * 0.12; b.w -= padd; b.e += padd; b.s -= padd; b.n += padd;
      const m0 = K.merc(b.s, b.w), m1 = K.merc(b.n, b.e); let ex = { x0: m0.x, y0: m0.y, x1: m1.x, y1: m1.y };
      const mw = mm(100), mh = mm(80), ar = mw / mh, cw = ex.x1 - ex.x0, ch = ex.y1 - ex.y0;     // cadre d’aspect fixe
      if (cw / ch > ar) { const d = cw / ar - ch; ex.y0 -= d / 2; ex.y1 += d / 2; } else { const d = ch * ar - cw; ex.x0 -= d / 2; ex.x1 += d / 2; }
      const res = await K.renderMap(ex, mw, mh, null, { bg: '#16232c', prog: null, only: o => !layer.hasLayer(o.l) });
      g.drawImage(res.canvas, mm(14), mm(38));
      const kx = mw / (ex.x1 - ex.x0);
      g.strokeStyle = '#e0a526'; g.lineWidth = 4; g.setLineDash([16, 10]); g.beginPath();
      r.ring.forEach((q, i) => { const m = K.merc(q[1], q[0]), px = mm(14) + (m.x - ex.x0) * kx, py = mm(38) + (ex.y1 - m.y) * kx; i ? g.lineTo(px, py) : g.moveTo(px, py); }); g.closePath(); g.stroke(); g.setLineDash([]);
      g.strokeStyle = '#0f1b24'; g.lineWidth = 2; g.strokeRect(mm(14), mm(38), mw, mh);
      /* chiffres clés */
      const tt = trendTxt(r), kv = [
        [valTxt(r.id, r.mean[r.t]), INDICES[r.id].short + ' moyen de la zone', cls(r.id, r.mean[r.t])],
        [isNaN(r.share[r.t]) ? '–' : Math.round(r.share[r.t]) + ' %', 'de la zone en sécheresse', r.id === 'pct' ? '(−30 % ou moins)' : '(SPI ≤ −1)'],
        [tt.big, 'tendance de la pluie', tt.sub],
        [isNaN(r.monthsDry) ? '–' : Math.round(r.monthsDry) + ' %', 'des mois en sécheresse', 'depuis ' + DR.yearOf(S.studyStart)]];
      kv.forEach((q, i) => {
        const y = mm(40) + i * mm(20.5), x = mm(120);
        g.fillStyle = '#f2efe6'; g.fillRect(x, y, mm(76), mm(18));
        g.fillStyle = '#e0a526'; g.fillRect(x, y, mm(1.5), mm(18));
        g.fillStyle = '#0f1b24'; g.font = '700 ' + mm(7.5) + 'px sans-serif'; g.textAlign = 'left'; g.fillText(q[0], x + mm(4), y + mm(8.6), mm(70));
        g.font = '600 ' + mm(3.4) + 'px sans-serif'; g.fillText(q[1], x + mm(4), y + mm(13), mm(70));
        g.fillStyle = '#5b6b73'; g.font = mm(2.9) + 'px sans-serif';
        const words = String(q[2]).split(' '); let line = '', yy = y + mm(16.6);
        words.forEach(w => { const t2 = line ? line + ' ' + w : w; if (g.measureText(t2).width > mm(70) && line) { g.fillText(line, x + mm(4), yy); line = w; yy += mm(3.2); } else line = t2; });
        g.fillText(line, x + mm(4), yy);
      });
      g.fillStyle = '#0f1b24'; g.font = '600 ' + mm(3.8) + 'px sans-serif';
      g.fillText('Surface : ' + (r.area >= 100 ? Math.round(r.area).toLocaleString('fr-FR') : fmt(r.area, 1)) + ' km² · ' + r.pts.length + ' points de données NASA POWER dans la zone', mm(14), mm(125));
      /* graphique 1 : indice mensuel */
      g.font = '700 ' + mm(4.4) + 'px sans-serif'; g.fillText('Indice moyen de la zone, mois par mois', mm(14), mm(136));
      const vals = [], cols = [], thr = r.id === 'pct' ? -30 : -1, xl = [];
      for (let t = S.studyStart; t < S.data.N; t++) { vals.push(r.mean[t]); const v = r.mean[t]; cols.push(isNaN(v) ? '#999' : v <= thr ? '#d7301f' : v >= -thr ? '#2c7bb6' : '#9aa7ad'); if (DR.monthOf(t) === 0 && DR.yearOf(t) % 4 === 0) xl.push([t - S.studyStart, String(DR.yearOf(t))]); }
      const ma = vals.map((_, i) => { if (i < 11) return NaN; let s = 0, c = 0; for (let j = 0; j < 12; j++) { const x = vals[i - j]; if (!isNaN(x)) { s += x; c++; } } return c > 8 ? s / c : NaN; });
      const tk = r.id === 'pct' ? [-100, -50, 0, 50, 100] : [-3, -2, -1, 0, 1, 2, 3];
      barChart(g, mm(24), mm(140), mm(172), mm(48), vals, cols, { min: tk[0], max: tk[tk.length - 1], ticks: tk, xl: xl, lines: [{ v: ma, c: '#e0a526', w: 4 }], f: mm(3) });
      /* graphique 2 : pluie hydrologique */
      g.fillStyle = '#0f1b24'; g.font = '700 ' + mm(4.4) + 'px sans-serif'; g.fillText('Pluie par année hydrologique (septembre → août), mm', mm(14), mm(204));
      if (r.hy.length) {
        const hv = r.hy.map(h => h.mm), hc = r.hy.map(h => h.ratio < 0.8 ? '#d7301f' : h.ratio > 1.2 ? '#2c7bb6' : '#9aa7ad'), mx = Math.ceil(Math.max.apply(0, hv.concat([r.normal])) / 100) * 100;
        const med = hv.slice().sort((a, c) => a - c)[Math.floor(hv.length / 2)], mid = (r.hy[0].y + r.hy[r.hy.length - 1].y) / 2;
        const tl = r.trend ? r.hy.map(h => med + r.trend.slope * (h.y - mid)) : [];
        const t5 = []; for (let v = 0; v <= mx; v += mx > 600 ? 200 : 100) t5.push(v);
        barChart(g, mm(24), mm(208), mm(172), mm(40), hv, hc, { min: 0, max: mx, zero: true, ticks: t5, gap: mm(0.6), f: mm(3), xl: r.hy.map((h, i) => [i, h.y]).filter((a, i, arr) => i % Math.ceil(arr.length / 9) === 0).map(a => [a[0], String(a[1]).slice(2)]), lines: [{ v: r.hy.map(h => h.normal), c: '#5b6b73', w: 3, d: [14, 8] }].concat(tl.length ? [{ v: tl, c: '#e0a526', w: 4 }] : []) });
        g.fillStyle = '#5b6b73'; g.font = mm(3) + 'px sans-serif'; g.textAlign = 'left';
        g.fillText('Barres : rouge < 80 % de la normale, bleu > 120 % · tirets gris : normale 1991–2020 · trait ocre : tendance de Sen', mm(14), mm(258.5));
      }
      /* méthode */
      g.fillStyle = '#0f1b24'; g.font = '700 ' + mm(3.8) + 'px sans-serif'; g.fillText('Méthode et limites', mm(14), mm(266.5));
      g.fillStyle = '#3a4a52'; g.font = mm(3) + 'px sans-serif';
      const txt = 'Pluie mensuelle NASA POWER (PRECTOTCORR, maille d’environ 0,5° × 0,625°). L’indice SPI est calculé par loi gamma sur la normale 1991–2020 ; la tendance est la pente de Sen sur les cumuls annuels, testée par Mann-Kendall. Les valeurs de la zone sont la moyenne des points de la grille qui tombent dedans (ou des 3 plus proches si la zone est plus petite que la maille). Ces données sont des estimations satellite et modèle : elles lissent le relief et sous-estiment les extrêmes de montagne. À confirmer avec les stations de l’ABH.';
      let line = '', yy = mm(271.5); const maxw = mm(182);
      txt.split(' ').forEach(w => { const t2 = line ? line + ' ' + w : w; if (g.measureText(t2).width > maxw) { g.fillText(line, mm(14), yy); line = w; yy += mm(3.7); } else line = t2; });
      g.fillText(line, mm(14), yy);
      g.fillStyle = '#8a9aa3'; g.font = mm(2.7) + 'px sans-serif'; g.fillText('Généré le ' + new Date().toLocaleDateString('fr-FR') + ' · Sécheresse · Oum Er-Rbia (Groupe 4)', mm(14), mm(292.5));
      const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.92)), buf = new Uint8Array(await blob.arrayBuffer());
      dl(K.makePdf(buf, W, H, 595, 842), 'fiche_zone_' + stamp() + '.pdf');
      toast('Fiche PDF enregistrée.');
    } catch (e) { console.error(e); toast('Fiche impossible : ' + (e && e.message || e)); }
    finally { btn.disabled = false; btn.textContent = 'Fiche PDF (1 page)'; }
  }
  $('#zPdf').addEventListener('click', makeReport);
  A.zoneKit = { compute: compute, senMK: senMK, areaKm2: areaKm2, inRing: inRing, show: show, state: Z, report: makeReport };
})();
