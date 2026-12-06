/* Calcul des indices de sécheresse (SPI et anomalies) à partir de la pluie mensuelle. */
'use strict';
window.Drought = (function () {
  const C = CONFIG.power;
  const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

  /* ---------- Fonctions mathématiques ---------- */
  function lgamma(x) {
    const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x, t = x + 5.5;
    t -= (x + 0.5) * Math.log(t);
    let s = 1.000000000190015;
    for (let j = 0; j < 6; j++) s += c[j] / ++y;
    return -t + Math.log(2.5066282746310005 * s / x);
  }
  /* Fonction gamma incomplète régularisée P(a, x) */
  function gammaP(a, x) {
    if (x <= 0) return 0;
    const g = lgamma(a);
    if (x < a + 1) {
      let ap = a, sum = 1 / a, del = sum;
      for (let n = 0; n < 300; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-10) break; }
      return sum * Math.exp(-x + a * Math.log(x) - g);
    }
    let b = x + 1 - a, c = 1 / 1e-30, d = 1 / b, h = d;
    for (let i = 1; i < 300; i++) {
      const an = -i * (i - a);
      b += 2; d = an * d + b; if (Math.abs(d) < 1e-30) d = 1e-30;
      c = b + an / c; if (Math.abs(c) < 1e-30) c = 1e-30;
      d = 1 / d; const del = d * c; h *= del;
      if (Math.abs(del - 1) < 1e-10) break;
    }
    return 1 - Math.exp(-x + a * Math.log(x) - g) * h;
  }
  /* Probabilité cumulée -> variable normale centrée réduite (Abramowitz & Stegun 26.2.23) */
  function normInv(H) {
    if (H <= 0) return -3;
    if (H >= 1) return 3;
    const p = H > 0.5 ? 1 - H : H;
    const t = Math.sqrt(Math.log(1 / (p * p)));
    const z = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
    const v = H > 0.5 ? z : -z;
    return Math.max(-3, Math.min(3, v));
  }

  /* ---------- Chronologie ---------- */
  const yearOf = t => C.startYear + Math.floor(t / 12);
  const monthOf = t => t % 12;                         // 0..11
  const idxOf = (y, m) => (y - C.startYear) * 12 + (m - 1); // m = 1..12
  const label = t => MONTHS[monthOf(t)] + ' ' + yearOf(t);
  const daysIn = t => new Date(yearOf(t), monthOf(t) + 1, 0).getDate();

  /* ---------- Téléchargement NASA POWER ---------- */
  const key = (lat, lon) => lat.toFixed(1) + ',' + lon.toFixed(1);
  const cacheKey = 'sech-maroc-power-v1';

  function readCache() {
    try {
      const raw = localStorage.getItem(cacheKey);
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (Date.now() - o.t > C.cacheDays * 864e5) return null;
      return o.pts;
    } catch (e) { return null; }
  }
  function writeCache(pts) {
    try { localStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), pts })); } catch (e) { /* quota ou mode privé */ }
  }
  function clearCache() { try { localStorage.removeItem(cacheKey); } catch (e) { /* rien */ } }

  async function fetchPoint(lat, lon, endYear, tries = 3) {
    const url = `${C.url}?parameters=${C.parameter}&community=AG&longitude=${lon}&latitude=${lat}` +
      `&start=${C.startYear}&end=${endYear}&format=JSON`;
    let lastErr;
    for (let a = 1; a <= tries; a++) {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 30000);
      try {
        const r = await fetch(url, { signal: ctl.signal });
        clearTimeout(to);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const par = j.properties.parameter[C.parameter];
        const n = (endYear - C.startYear + 1) * 12;
        const arr = new Array(n).fill(null);
        for (const k in par) {
          const y = +k.slice(0, 4), m = +k.slice(4);
          if (m < 1 || m > 12) continue;                 // 13 = moyenne annuelle
          const v = par[k];
          if (v === null || v < 0) continue;              // -999 = valeur absente
          const i = idxOf(y, m);
          if (i >= 0 && i < n) arr[i] = Math.round(v * new Date(y, m, 0).getDate() * 10) / 10; // mm/jour -> mm/mois
        }
        return arr;
      } catch (e) {
        clearTimeout(to);
        lastErr = e;
        await new Promise(res => setTimeout(res, 1200 * a));
      }
    }
    throw lastErr;
  }

  /* Charge tous les points. onProgress(done, total). Renvoie { pts: {key: array}, failed } */
  async function loadAll(grid, onProgress, force) {
    const endYear = new Date().getFullYear();
    let cache = force ? null : readCache();
    const out = {};
    let done = 0, failed = 0;
    if (cache) {
      grid.forEach(([la, lo]) => { const c = cache[key(la, lo)]; if (c) out[key(la, lo)] = c; });
      done = Object.keys(out).length;
      if (done >= grid.length * 0.9) { onProgress(done, grid.length); return { pts: out, failed: grid.length - done, fromCache: true }; }
    }
    const queue = grid.filter(([la, lo]) => !out[key(la, lo)]);
    onProgress(done, grid.length);
    async function worker() {
      while (queue.length) {
        const [la, lo] = queue.shift();
        try { out[key(la, lo)] = await fetchPoint(la, lo, endYear); }
        catch (e) { failed++; }
        done++; onProgress(done, grid.length);
      }
    }
    await Promise.all(Array.from({ length: C.concurrency }, worker));
    if (Object.keys(out).length >= grid.length * 0.5) writeCache(out);
    return { pts: out, failed, fromCache: false };
  }

  /* ---------- Calcul des indices ---------- */
  const KS = { spi1: 1, spi3: 3, spi6: 6, spi12: 12 };

  function spiSeries(P, k, N) {
    const S = new Float32Array(N).fill(NaN);
    for (let t = k - 1; t < N; t++) {
      let s = 0, ok = true;
      for (let j = 0; j < k; j++) { const v = P[t - j]; if (v === null || v === undefined || isNaN(v)) { ok = false; break; } s += v; }
      if (ok) S[t] = s;
    }
    const out = new Float32Array(N).fill(NaN);
    for (let m = 0; m < 12; m++) {
      const ref = [];
      for (let t = k - 1; t < N; t++) {
        const y = yearOf(t);
        if (monthOf(t) === m && y >= C.refStart && y <= C.refEnd && !isNaN(S[t])) ref.push(S[t]);
      }
      if (ref.length < 15) continue;
      const pos = ref.filter(v => v > 0);
      const q = (ref.length - pos.length) / ref.length;
      if (pos.length < 8) continue;                       // trop de mois secs : indice non calculable
      const mean = pos.reduce((a, b) => a + b, 0) / pos.length;
      const meanLog = pos.reduce((a, b) => a + Math.log(b), 0) / pos.length;
      const A = Math.log(mean) - meanLog;
      if (!(A > 0)) continue;
      const alpha = (1 + Math.sqrt(1 + 4 * A / 3)) / (4 * A);
      const beta = mean / alpha;
      for (let t = k - 1; t < N; t++) {
        if (monthOf(t) !== m || isNaN(S[t])) continue;
        const x = S[t];
        const H = q + (1 - q) * (x > 0 ? gammaP(alpha, x / beta) : 0);
        out[t] = normInv(H);
      }
    }
    return out;
  }

  function pctSeries(P, N) {
    const out = new Float32Array(N).fill(NaN);
    const mean = new Array(12).fill(0), cnt = new Array(12).fill(0);
    for (let t = 0; t < N; t++) {
      const y = yearOf(t);
      if (y >= C.refStart && y <= C.refEnd && P[t] != null) { mean[monthOf(t)] += P[t]; cnt[monthOf(t)]++; }
    }
    for (let m = 0; m < 12; m++) mean[m] = cnt[m] ? mean[m] / cnt[m] : NaN;
    for (let t = 0; t < N; t++) {
      const mu = mean[monthOf(t)];
      if (P[t] != null && mu >= 3) out[t] = (P[t] / mu - 1) * 100;   // sous 3 mm de normale, le pourcentage n’a pas de sens
    }
    return { out, mean };
  }

  /* Construit la structure de travail à partir des pluies brutes */
  function build(grid, raw) {
    // longueur commune : dernier mois disponible pour au moins la moitié des points
    const keys = grid.map(([la, lo]) => key(la, lo)).filter(k => raw[k]);
    const n = raw[keys[0]].length;
    let N = 0;
    for (let t = n - 1; t >= 0; t--) {
      let c = 0; keys.forEach(k => { if (raw[k][t] !== null) c++; });
      if (c >= keys.length * 0.5) { N = t + 1; break; }
    }
    const points = [];
    grid.forEach(([la, lo, ex]) => {
      const k = key(la, lo);
      if (!raw[k]) return;
      const P = raw[k].slice(0, N);
      const ind = {};
      Object.keys(KS).forEach(id => { ind[id] = spiSeries(P, KS[id], N); });
      const pc = pctSeries(P, N);
      ind.pct = pc.out;
      const normalAnnual = pc.mean.reduce((a, b) => a + (isNaN(b) ? 0 : b), 0);
      points.push({ lat: la, lon: lo, key: k, P, ind, normalMonth: pc.mean, normalAnnual, extra: ex === 1 });
    });
    return { N, points };
  }

  /* Résumé national par mois pour un indice : moyenne, part en sécheresse, extrêmes.
     On exclut les points hyper-arides (< 100 mm/an), où l’indice est peu fiable. */
  function national(D, id, opts) {
    opts = opts || {};
    const N = D.N, mean = new Float32Array(N).fill(NaN), share = new Float32Array(N).fill(NaN);
    // par défaut : Maroc (grille de 1°, hors zones hyper-arides). Pour le bassin : opts.filter = p => p.inBasin
    const filt = opts.filter || (p => !p.extra && p.normalAnnual >= 100);
    const minN = opts.min || 5;
    const pts = D.points.filter(filt);
    const thr = id === 'pct' ? -30 : -1;
    for (let t = 0; t < N; t++) {
      let s = 0, c = 0, d = 0;
      pts.forEach(p => { const v = p.ind[id][t]; if (!isNaN(v)) { s += v; c++; if (v <= thr) d++; } });
      if (c >= minN) { mean[t] = s / c; share[t] = 100 * d / c; }
    }
    return { mean, share };
  }

  /* Bilan par année hydrologique (septembre → août) : pluie moyenne d’un groupe de points. */
  function hydroYears(D, pts, fromYear) {
    const out = [];
    if (!pts.length) return out;
    const normal = pts.reduce((a, p) => a + p.normalAnnual, 0) / pts.length;
    for (let y = fromYear; ; y++) {
      const a = idxOf(y, 9), b = idxOf(y + 1, 8);
      if (b >= D.N) break;
      let tot = 0, ok = true;
      for (const p of pts) {
        let s = 0;
        for (let t = a; t <= b; t++) { if (p.P[t] == null) { ok = false; break; } s += p.P[t]; }
        if (!ok) break;
        tot += s;
      }
      if (!ok) continue;
      const mm = tot / pts.length;
      out.push({ y, label: y + '-' + String(y + 1).slice(2), mm, normal, ratio: mm / normal });
    }
    return out;
  }

  /* Classes SPI (McKee et al., 1993) */
  function spiClass(v) {
    if (isNaN(v)) return '–';
    if (v >= 2) return 'Extrêmement humide';
    if (v >= 1.5) return 'Très humide';
    if (v >= 1) return 'Modérément humide';
    if (v > -1) return 'Proche de la normale';
    if (v > -1.5) return 'Sécheresse modérée';
    if (v > -2) return 'Sécheresse sévère';
    return 'Sécheresse extrême';
  }
  function pctClass(v) {
    if (isNaN(v)) return '–';
    if (v >= 50) return 'Très excédentaire';
    if (v >= 15) return 'Excédentaire';
    if (v > -15) return 'Proche de la normale';
    if (v > -50) return 'Déficitaire';
    return 'Très déficitaire';
  }

  return { MONTHS, yearOf, monthOf, idxOf, label, daysIn, loadAll, clearCache, build, national, hydroYears, spiClass, pctClass, key };
})();
