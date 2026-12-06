/* ==========================================================================
   Export : image d’une zone (coordonnées, rectangle, polygone) et carte PDF.
   Tout se passe dans le navigateur : les tuiles des couches visibles sont téléchargées,
   assemblées sur un canvas, puis enregistrées (PNG + géoréférencement, JPEG ou PDF).
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app;
  if (!A || !window.L || !document.querySelector('#expDialog')) return;
  const map = A.map, S = A.S, toast = A.toast;
  const $ = s => document.querySelector(s);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const phone = () => window.matchMedia('(max-width: 720px)').matches;
  const R = 6378137, HALF = Math.PI * R, WORLD = 2 * HALF;
  const merc = (lat, lon) => ({ x: R * lon * Math.PI / 180, y: R * Math.log(Math.tan(Math.PI / 4 + clamp(lat, -85, 85) * Math.PI / 360)) });
  const pad = n => String(n).padStart(2, '0');
  const stamp = () => { const d = new Date(); return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()); };
  const fmtDeg = (v, p, n) => { const a = Math.abs(v), r = Math.round(a); return (Math.abs(a - r) < 1e-6 ? String(r) : a.toFixed(2).replace('.', ',')) + '° ' + (v >= 0 ? p : n); };
  const strip = h => String(h || '').replace(/<[^>]*>/g, '').replace(/&copy;/g, '©').trim();
  const MAXSIDE = () => phone() ? 4096 : 12000, MAXPIX = () => phone() ? 12e6 : 90e6;

  /* ======================= 1. Fichiers : ZIP et PDF ======================= */
  const CRCT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRCT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function makeZip(files) {                     // fichiers stockés sans compression (le PNG est déjà compressé)
    const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
    files.forEach(f => {
      const nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
      h.setUint32(14, crc, true); h.setUint32(18, sz, true); h.setUint32(22, sz, true); h.setUint16(26, nm.length, true);
      parts.push(new Uint8Array(h.buffer), nm, f.data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true);
      c.setUint32(16, crc, true); c.setUint32(20, sz, true); c.setUint32(24, sz, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      cen.push(new Uint8Array(c.buffer), nm); off += 30 + nm.length + sz;
    });
    const cl = cen.reduce((a, p) => a + p.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cl, true); e.setUint32(16, off, true);
    return new Blob(parts.concat(cen, [new Uint8Array(e.buffer)]), { type: 'application/zip' });
  }
  function makePdf(jpg, wpx, hpx, wpt, hpt) {   // une page, une image JPEG pleine page
    const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
    const push = x => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); len += u.length; };
    const obj = (n, body) => { offs[n] = len; push(n + ' 0 obj\n' + body + '\nendobj\n'); };
    push('%PDF-1.4\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + wpt + ' ' + hpt + '] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
    offs[4] = len;
    push('4 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + wpx + ' /Height ' + hpx + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpg.length + ' >>\nstream\n');
    push(jpg); push('\nendstream\nendobj\n');
    const cs = 'q ' + wpt + ' 0 0 ' + hpt + ' 0 0 cm /Im0 Do Q';
    obj(5, '<< /Length ' + cs.length + ' >>\nstream\n' + cs + '\nendstream');
    const xr = len; let x = 'xref\n0 6\n0000000000 65535 f \n';
    for (let i = 1; i <= 5; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
    push(x + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xr + '\n%%EOF');
    return new Blob(parts, { type: 'application/pdf' });
  }
  const download = (blob, name) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  const toBlob = (cv, type, q) => new Promise((res, rej) => { try { cv.toBlob(b => b ? res(b) : rej(new Error('vide')), type, q); } catch (e) { rej(e); } });

  /* ======================= 2. Rendu de la carte sur un canvas ======================= */
  function tileUrl(l, x, y, z) {
    if (L.TileLayer.WMS && l instanceof L.TileLayer.WMS) { const c = L.point(x, y); c.z = z; return l.getTileUrl(c); }
    const o = l.options, sd = o.subdomains, s = sd ? sd[(x + y) % sd.length] : '';
    return L.Util.template(l._url, L.extend({ r: '', s: s }, o, { x: x, y: o.tms ? (Math.pow(2, z) - 1 - y) : y, z: z + (o.zoomOffset || 0) }));
  }
  const loadImg = url => new Promise(res => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });

  async function drawTiles(ctx, l, ex, W, st) {
    const k = W / (ex.x1 - ex.x0), mpp = 1 / k;
    const nat = l.options.maxNativeZoom != null ? l.options.maxNativeZoom : (l.options.maxZoom || 19);
    let z = clamp(Math.min(Math.ceil(Math.log2(WORLD / 256 / mpp)), nat), 0, 22);
    const rng = zz => { const n = Math.pow(2, zz), tw = WORLD / n; return { n: n, tw: tw, x0: Math.max(0, Math.floor((ex.x0 + HALF) / tw)), x1: Math.min(n - 1, Math.floor((ex.x1 + HALF) / tw)), y0: Math.max(0, Math.floor((HALF - ex.y1) / tw)), y1: Math.min(n - 1, Math.floor((HALF - ex.y0) / tw)) }; };
    let r = rng(z);
    while (z > 0 && (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1) > 1600) r = rng(--z);
    const jobs = [];
    for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) jobs.push([x, y]);
    st.total += jobs.length; st.zooms.push(z);
    let next = 0;
    const worker = async () => {
      while (next < jobs.length && !st.cancel) {
        const [x, y] = jobs[next++];
        const img = l.exportTile ? await l.exportTile(x, y, z) : await loadImg(tileUrl(l, x, y, z));
        if (img) {
          const left = (x * r.tw - HALF - ex.x0) * k, top = (ex.y1 - (HALF - y * r.tw)) * k;
          ctx.drawImage(img, Math.floor(left), Math.floor(top), Math.ceil(r.tw * k) + 1, Math.ceil(r.tw * k) + 1);
        } else st.missed++;
        st.done++; st.prog && st.prog(st.done / st.total);
      }
    };
    await Promise.all(Array.from({ length: 10 }, worker));
  }

  function paneZ(l) { const p = l.options && l.options.pane && map.getPane(l.options.pane); return p ? (+getComputedStyle(p).zIndex || 0) : 0; }
  function collect() {
    const out = [];
    map.eachLayer(l => {
      if (X.layer.hasLayer(l) || X.tmp.hasLayer(l) || (l.options && l.options.pane === 'cmp')) return;
      if ((l.options && l.options.opacity === 0)) return;
      const kind = l instanceof L.TileLayer ? 't' : l instanceof L.ImageOverlay ? 'i' : l instanceof L.Polyline ? 'p' : (l instanceof L.CircleMarker && !(l instanceof L.Circle)) ? 'c' : null;
      if (kind) out.push({ l: l, k: kind, z: paneZ(l) + (kind === 't' ? 0 : kind === 'i' ? 0.1 : kind === 'p' ? 0.2 : 0.3) });
    });
    return out.map((o, i) => (o.i = i, o)).sort((a, b) => a.z - b.z || a.i - b.i);
  }

  async function renderMap(ex, W, H, poly, st) {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d'), k = W / (ex.x1 - ex.x0), sc = Math.max(1, Math.min(W, H) / 900);
    const P = (lat, lon) => { const m = merc(lat, lon); return [(m.x - ex.x0) * k, (ex.y1 - m.y) * k]; };
    const polyPath = () => { ctx.beginPath(); poly.forEach((p, i) => { const q = P(p.lat, p.lng); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath(); };
    ctx.save();
    if (poly) polyPath(), ctx.clip();
    ctx.fillStyle = st.bg; ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingQuality = 'high';
    const layers = collect().filter(o => !st.only || st.only(o)), attrs = [];
    st.total = 0; st.done = 0; st.missed = 0; st.zooms = [];
    for (const o of layers) {
      if (st.cancel) break;
      const l = o.l, op = l.options.opacity != null ? l.options.opacity : 1;
      ctx.globalAlpha = op;
      if (o.k === 't') { await drawTiles(ctx, l, ex, W, st); if (l.options.attribution) attrs.push(strip(l.options.attribution)); }
      else if (o.k === 'i' && l._image && l._image.complete && l._image.naturalWidth) {
        const b = l.getBounds(), a = P(b.getNorth(), b.getWest()), c = P(b.getSouth(), b.getEast());
        ctx.drawImage(l._image, a[0], a[1], c[0] - a[0], c[1] - a[1]);
      } else if (o.k === 'p') {
        const rings = []; (function walk(a) { if (a.length && a[0].lat !== undefined) rings.push(a); else a.forEach(walk); })(l.getLatLngs());
        const isPoly = l instanceof L.Polygon, op2 = l.options;
        ctx.beginPath();
        rings.forEach(r => { r.forEach((p, i) => { const q = P(p.lat, p.lng); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); if (isPoly) ctx.closePath(); });
        if (isPoly && op2.fill !== false) { ctx.globalAlpha = op2.fillOpacity != null ? op2.fillOpacity : 0.2; ctx.fillStyle = op2.fillColor || op2.color || '#3388ff'; ctx.fill(); }
        if (op2.stroke !== false) { ctx.globalAlpha = op2.opacity != null ? op2.opacity : 1; ctx.strokeStyle = op2.color || '#3388ff'; ctx.lineWidth = (op2.weight || 3) * sc; ctx.lineJoin = 'round'; ctx.setLineDash([]); ctx.stroke(); }
      } else if (o.k === 'c') {
        const ll = l.getLatLng(), q = P(ll.lat, ll.lng), op2 = l.options;
        if (q[0] < -20 || q[1] < -20 || q[0] > W + 20 || q[1] > H + 20) continue;
        ctx.beginPath(); ctx.arc(q[0], q[1], (op2.radius || 4) * sc, 0, 7);
        ctx.globalAlpha = op2.fillOpacity != null ? op2.fillOpacity : 0.2; ctx.fillStyle = op2.fillColor || op2.color || '#3388ff'; ctx.fill();
        ctx.globalAlpha = 1; ctx.strokeStyle = op2.color || '#3388ff'; ctx.lineWidth = (op2.weight || 3) * sc; ctx.stroke();
        const tt = l.getTooltip && l.getTooltip();
        if (tt && tt.options.permanent && typeof tt.getContent() === 'string') {
          ctx.font = '600 ' + Math.round(12 * sc) + 'px sans-serif'; ctx.textBaseline = 'middle'; ctx.lineWidth = 3 * sc; ctx.strokeStyle = 'rgba(15,27,36,.9)'; ctx.fillStyle = '#fff';
          const tx = q[0] + (op2.radius + 5) * sc, txt = strip(tt.getContent()); ctx.strokeText(txt, tx, q[1]); ctx.fillText(txt, tx, q[1]);
        }
      }
    }
    ctx.restore();
    if (poly) { ctx.save(); polyPath(); ctx.lineWidth = 2.5 * sc; ctx.strokeStyle = '#e0a526'; ctx.stroke(); ctx.restore(); }
    return { canvas: cv, attrs: attrs.filter((a, i, arr) => a && arr.indexOf(a) === i), hasSpi: layers.some(o => o.k === 'i' && o.l.options.pane === 'spi') };
  }

  /* ======================= 3. Page de carte (PDF) ======================= */
  const PAPER = { A4: [297, 210], A3: [420, 297] };
  function pageLayout(ar, paper, dpi) {
    let [pw, ph] = PAPER[paper] || PAPER.A4; if (ar < 1) [pw, ph] = [ph, pw];
    const ml = 22, mt = 30, mb = 20, aw = pw - 2 * ml, ah = ph - mt - mb;
    let fw = aw, fh = aw / ar; if (fh > ah) { fh = ah; fw = ah * ar; }
    const k = dpi / 25.4;
    return { pw: pw, ph: ph, k: k, fx: ml + (aw - fw) / 2, fy: mt + (ah - fh) / 2, fw: fw, fh: fh, W: Math.round(pw * k), H: Math.round(ph * k), mw: Math.round(fw * k), mh: Math.round(fh * k) };
  }
  function niceStep(span) { const c = [0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]; return c.find(s => span / s <= 6) || 10; }

  function composePage(mapCv, ex, b, lay, meta) {
    const cv = document.createElement('canvas'); cv.width = lay.W; cv.height = lay.H;
    const g = cv.getContext('2d'), k = lay.k, mm = v => v * k, FONT = 'system-ui, "Segoe UI", sans-serif';
    g.fillStyle = '#fff'; g.fillRect(0, 0, lay.W, lay.H);
    g.fillStyle = '#0f1b24'; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    g.font = '700 ' + mm(8) + 'px ' + FONT; g.fillText(meta.title, mm(22), mm(15));
    g.fillStyle = '#5b6770'; g.font = mm(3.8) + 'px ' + FONT; g.fillText(meta.subtitle, mm(22), mm(22));
    g.fillStyle = '#e0a526'; g.fillRect(mm(22), mm(25), mm(lay.pw - 44), mm(0.6));
    const fx = Math.round(mm(lay.fx)), fy = Math.round(mm(lay.fy)), mw = lay.mw, mh = lay.mh;
    g.drawImage(mapCv, fx, fy, mw, mh);
    g.strokeStyle = '#0f1b24'; g.lineWidth = mm(0.3); g.strokeRect(fx, fy, mw, mh);
    // graduations
    const kk = mw / (ex.x1 - ex.x0);
    g.fillStyle = '#0f1b24'; g.font = mm(3) + 'px ' + FONT;
    const sx = niceStep(b.e - b.w), sy = niceStep(b.n - b.s);
    for (let lon = Math.ceil(b.w / sx) * sx; lon <= b.e + 1e-9; lon += sx) {
      const x = fx + (merc(0, lon).x - ex.x0) * kk; g.beginPath(); g.moveTo(x, fy); g.lineTo(x, fy - mm(2)); g.moveTo(x, fy + mh); g.lineTo(x, fy + mh + mm(2)); g.stroke();
      g.textAlign = 'center'; g.fillText(fmtDeg(lon, 'E', 'O'), x, fy - mm(3)); g.fillText(fmtDeg(lon, 'E', 'O'), x, fy + mh + mm(5.5));
    }
    for (let lat = Math.ceil(b.s / sy) * sy; lat <= b.n + 1e-9; lat += sy) {
      const y = fy + (ex.y1 - merc(lat, 0).y) * kk; g.beginPath(); g.moveTo(fx, y); g.lineTo(fx - mm(2), y); g.moveTo(fx + mw, y); g.lineTo(fx + mw + mm(2), y); g.stroke();
      g.textAlign = 'right'; g.fillText(fmtDeg(lat, 'N', 'S'), fx - mm(3), y + mm(1)); g.textAlign = 'left'; g.fillText(fmtDeg(lat, 'N', 'S'), fx + mw + mm(3), y + mm(1));
    }
    // barre d’échelle
    const gm = (ex.x1 - ex.x0) / mw * Math.cos((b.s + b.n) / 2 * Math.PI / 180);   // mètres au sol par pixel
    let km = 1; for (const c of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) if (c * 1000 / gm <= mw * 0.25) km = c;
    const bw = km * 1000 / gm, bx = fx + mm(4), by = fy + mh - mm(9);
    g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(bx - mm(2), by - mm(5), bw + mm(8), mm(12));
    g.fillStyle = '#0f1b24'; g.fillRect(bx, by, bw / 2, mm(1.6)); g.fillStyle = '#fff'; g.fillRect(bx + bw / 2, by, bw / 2, mm(1.6));
    g.strokeRect(bx, by, bw, mm(1.6)); g.fillStyle = '#0f1b24'; g.font = mm(2.8) + 'px ' + FONT; g.textAlign = 'left';
    g.fillText('0', bx, by - mm(1)); g.textAlign = 'right'; g.fillText(km + ' km', bx + bw, by - mm(1)); g.textAlign = 'left';
    // nord
    const nx = fx + mw - mm(8), ny = fy + mm(5);
    g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(nx - mm(5), ny - mm(3), mm(10), mm(14));
    g.fillStyle = '#0f1b24'; g.beginPath(); g.moveTo(nx, ny); g.lineTo(nx + mm(2.5), ny + mm(7)); g.lineTo(nx, ny + mm(5.5)); g.lineTo(nx - mm(2.5), ny + mm(7)); g.closePath(); g.fill();
    g.textAlign = 'center'; g.font = '700 ' + mm(3.4) + 'px ' + FONT; g.fillText('N', nx, ny + mm(11));
    // légende de l’indice
    if (meta.legend) {
      const lw = mm(62), lh = mm(15), lx = fx + mw - lw - mm(3), ly = fy + mh - lh - mm(3);
      g.fillStyle = 'rgba(255,255,255,.9)'; g.fillRect(lx, ly, lw, lh);
      const gr = g.createLinearGradient(lx + mm(3), 0, lx + lw - mm(3), 0);
      meta.legend.stops.forEach(s => gr.addColorStop(clamp((s[0] + 3) / 6, 0, 1), s[1]));
      g.fillStyle = gr; g.fillRect(lx + mm(3), ly + mm(5), lw - mm(6), mm(3));
      g.fillStyle = '#0f1b24'; g.font = '600 ' + mm(2.6) + 'px ' + FONT; g.textAlign = 'left'; g.fillText(meta.legend.label, lx + mm(3), ly + mm(3.8));
      g.font = mm(2.4) + 'px ' + FONT; g.fillStyle = '#8c4a1c'; g.fillText('plus sec', lx + mm(3), ly + mm(12.5));
      g.fillStyle = '#1d5f85'; g.textAlign = 'right'; g.fillText('plus humide', lx + lw - mm(3), ly + mm(12.5));
    }
    // crédits
    g.fillStyle = '#5b6770'; g.font = mm(2.6) + 'px ' + FONT; g.textAlign = 'left';
    const words = meta.credits.split(' '); let line = '', yy = mm(lay.ph - 11), maxw = mm(lay.pw - 44), n = 0;
    words.forEach(w => { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxw && n < 2) { g.fillText(line, mm(22), yy); yy += mm(3.5); line = w; n++; } else line = t; });
    g.fillText(line, mm(22), yy);
    return cv;
  }

  /* ======================= 4. Sélection de la zone ======================= */
  const X = { b: null, poly: null, tool: null, pts: [], layer: L.layerGroup().addTo(map), tmp: L.layerGroup().addTo(map), busy: false, cb: null };
  const SEL = { color: '#e0a526', weight: 2, dashArray: '6 4', fillOpacity: 0.08, interactive: false };
  function showSel() {
    X.layer.clearLayers();
    if (X.b) (X.poly ? L.polygon(X.poly, SEL) : L.rectangle([[X.b.s, X.b.w], [X.b.n, X.b.e]], SEL)).addTo(X.layer);
    $('#expClear').hidden = !X.b;
  }
  function setSel(b, poly) { X.b = b; X.poly = poly || null; showSel(); }
  const hint = (txt, done) => { $('#expHintTxt').textContent = txt; $('#expDone').hidden = !done; $('#expHint').hidden = !txt; };
  function stopTool() {
    X.tool = null; X.cb = null; X.pts = []; X.tmp.clearLayers(); S.toolBusy = false;
    map.doubleClickZoom.enable(); map.getContainer().style.cursor = ''; hint('');
  }
  const HINTS = { rect: 'Touchez un premier coin, puis le coin opposé.', poly: 'Touchez les sommets du polygone (3 minimum), puis « Terminer ».', line: 'Touchez les points de la ligne (2 minimum), puis « Terminer ».', point: 'Touchez la carte à l’endroit voulu.' };
  function startTool(kind, cb, txt) {
    stopTool(); X.tool = kind; X.cb = cb || null; S.toolBusy = true; map.doubleClickZoom.disable(); map.getContainer().style.cursor = 'crosshair';
    ['#left', '#right'].forEach(s => { if (phone() || innerWidth < 1100) $(s).classList.add('closed'); });
    hint(txt || HINTS[kind], kind === 'poly' || kind === 'line');
  }
  const bbox = pts => ({ w: Math.min.apply(0, pts.map(p => p.lng)), e: Math.max.apply(0, pts.map(p => p.lng)), s: Math.min.apply(0, pts.map(p => p.lat)), n: Math.max.apply(0, pts.map(p => p.lat)) });
  function finishPoly() {
    const line = X.tool === 'line';
    if (X.pts.length < (line ? 2 : 3)) { toast(line ? 'Une ligne a besoin d’au moins 2 points.' : 'Un polygone a besoin d’au moins 3 sommets.'); return; }
    const pts = X.pts.slice(), cb = X.cb; stopTool();
    if (cb) { cb({ kind: line ? 'line' : 'poly', b: bbox(pts), pts: pts }); return; }
    setSel(bbox(pts), pts); openDlg();
  }
  map.on('click', e => {
    if (!X.tool) return;
    X.pts.push(e.latlng);
    X.tmp.addLayer(L.circleMarker(e.latlng, { radius: 5, color: '#0f1b24', weight: 1.5, fillColor: '#e0a526', fillOpacity: 1, interactive: false }));
    if (X.tool === 'point') { const pts = X.pts.slice(), cb = X.cb; stopTool(); if (cb) cb({ kind: 'point', b: bbox(pts), pts: pts }); return; }
    if (X.tool === 'rect' && X.pts.length === 2) {
      const b = bbox(X.pts), cb = X.cb, pts = X.pts.slice(); stopTool();
      if (b.e - b.w < 1e-4 || b.n - b.s < 1e-4) { toast('Rectangle trop petit.'); return; }
      if (cb) { cb({ kind: 'rect', b: b, pts: [L.latLng(b.s, b.w), L.latLng(b.s, b.e), L.latLng(b.n, b.e), L.latLng(b.n, b.w)] }); return; }
      setSel(b, null); openDlg();
    } else if (X.tool === 'poly' || X.tool === 'line') {
      X.tmp.eachLayer(l => { if (l instanceof L.Polyline && !(l instanceof L.CircleMarker)) X.tmp.removeLayer(l); });
      if (X.pts.length > 1) L.polyline(X.pts, { color: '#e0a526', weight: 2, interactive: false }).addTo(X.tmp);
    }
  });
  map.on('mousemove', e => {
    if (X.tool !== 'rect' || X.pts.length !== 1) return;
    X.tmp.eachLayer(l => { if (l instanceof L.Rectangle) X.tmp.removeLayer(l); });
    L.rectangle([X.pts[0], e.latlng], SEL).addTo(X.tmp);
  });
  map.on('dblclick', () => { if ((X.tool === 'poly' && X.pts.length > 3) || (X.tool === 'line' && X.pts.length > 2)) { X.pts.pop(); finishPoly(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && X.tool) stopTool(); if (e.key === 'Enter' && (X.tool === 'poly' || X.tool === 'line')) finishPoly(); });
  $('#expDone').addEventListener('click', finishPoly);
  $('#expAbort').addEventListener('click', stopTool);

  const viewB = () => { const b = map.getBounds(); return { w: b.getWest(), e: b.getEast(), s: b.getSouth(), n: b.getNorth() }; };
  $('#expRect').addEventListener('click', () => startTool('rect'));
  $('#expPoly').addEventListener('click', () => startTool('poly'));
  $('#expCoord').addEventListener('click', () => { stopTool(); if (!X.b) setSel(viewB(), null); openDlg(); });
  $('#expView').addEventListener('click', () => { stopTool(); setSel(viewB(), null); openDlg(); });
  $('#expBasin').addEventListener('click', () => { stopTool(); setSel({ w: -9.5, e: -4.95, s: 31.2, n: 33.6 }, null); map.fitBounds([[31.2, -9.5], [33.6, -4.95]]); openDlg(); });
  $('#expMaroc').addEventListener('click', () => { stopTool(); setSel({ w: -17.1, e: -1.0, s: 21.0, n: 35.95 }, null); openDlg(); });
  $('#expClear').addEventListener('click', () => { stopTool(); setSel(null, null); });

  /* ======================= 5. Fenêtre d’export ======================= */
  const dlg = $('#expDialog'), F = { W: '#xW', E: '#xE', S: '#xS', N: '#xN' };
  const num = s => parseFloat(String(s).replace(',', '.'));
  const QIMG = [['2000', '2000 px (rapide)'], ['4000', '4000 px (détaillé)'], ['8000', '8000 px (très détaillé)'], ['12000', '12000 px (maximum)']];
  const QPDF = [['150', '150 dpi (léger)'], ['200', '200 dpi (standard)'], ['300', '300 dpi (impression)']];
  function readB() { return { w: num($(F.W).value), e: num($(F.E).value), s: num($(F.S).value), n: num($(F.N).value) }; }
  function validB(b) { return [b.w, b.e, b.s, b.n].every(isFinite) && b.w < b.e && b.s < b.n && b.w >= -180 && b.e <= 180 && b.s >= -85 && b.n <= 85; }
  function fillQ() {
    const pdf = $('#xFmt').value === 'pdf', cur = $('#xQ').value;
    $('#xQ').innerHTML = (pdf ? QPDF : QIMG).map(o => '<option value="' + o[0] + '">' + o[1] + '</option>').join('');
    $('#xQ').value = (pdf ? QPDF : QIMG).some(o => o[0] === cur) ? cur : (pdf ? '200' : (phone() ? '2000' : '4000'));
    $('#xQLbl').textContent = pdf ? 'Résolution de la page' : 'Taille de l’image (grand côté)';
    $('#xPaperRow').hidden = !pdf; $('#xTitle').closest('label').hidden = !pdf;
  }
  function plan() {
    const b = readB(); if (!validB(b)) return { err: 'Coordonnées invalides : ouest < est, sud < nord (en degrés décimaux).' };
    const a = merc(b.s, b.w), c = merc(b.n, b.e), ex = { x0: a.x, y0: a.y, x1: c.x, y1: c.y }, ar = (ex.x1 - ex.x0) / (ex.y1 - ex.y0);
    const fmt = $('#xFmt').value, q = +$('#xQ').value;
    let W, H, lay = null;
    if (fmt === 'pdf') { lay = pageLayout(ar, $('#xPaper').value, q); W = lay.mw; H = lay.mh; }
    else { W = ar >= 1 ? q : Math.round(q * ar); H = ar >= 1 ? Math.round(q / ar) : q; }
    const gm = (ex.x1 - ex.x0) / W * Math.cos((b.s + b.n) / 2 * Math.PI / 180);
    const pw = lay ? lay.W : W, ph = lay ? lay.H : H;
    let err = null;
    if (Math.max(pw, ph) > MAXSIDE() || pw * ph > MAXPIX()) err = 'Trop grand pour cet appareil : choisissez une taille plus petite.';
    return { b: b, ex: ex, ar: ar, fmt: fmt, W: W, H: H, lay: lay, gm: gm, err: err };
  }
  function info() {
    const p = plan(); $('#xGo').disabled = !!p.err;
    $('#xInfo').textContent = p.err ? p.err : p.W + ' × ' + p.H + ' px · ≈ ' + (p.gm < 10 ? p.gm.toFixed(1) : Math.round(p.gm)).toString().replace('.', ',') + ' m par pixel au sol. La netteté réelle dépend du fond choisi.';
  }
  function openDlg() {
    if (!X.b) setSel(viewB(), null);
    const b = X.b, d = v => (+v).toFixed(4);
    $(F.W).value = d(b.w); $(F.E).value = d(b.e); $(F.S).value = d(b.s); $(F.N).value = d(b.n);
    if (!$('#xTitle').value) $('#xTitle').value = 'Sécheresse au Maroc';
    fillQ(); info(); $('#xBar').hidden = true;
    if (dlg.showModal) { if (!dlg.open) dlg.showModal(); } else toast('Votre navigateur ne gère pas cette fenêtre.');
  }
  Object.keys(F).forEach(k => $(F[k]).addEventListener('input', () => { const b = readB(); if (validB(b)) { X.poly = null; setSel(b, null); } info(); }));
  ['#xFmt', '#xQ', '#xPaper'].forEach(s => $(s).addEventListener('change', () => { if (s === '#xFmt') fillQ(); info(); }));
  dlg.addEventListener('close', () => { if (X.busy) X.cancel = true; });

  async function run() {
    const p = plan(); if (p.err) { toast(p.err); return; }
    X.busy = true; const st = { bg: '#e9e4d8', prog: v => { $('#xBarI').style.width = Math.round(v * 100) + '%'; } };
    X.cancel = false; Object.defineProperty(st, 'cancel', { get: () => X.cancel });
    $('#xBar').hidden = false; $('#xBarI').style.width = '0'; $('#xGo').disabled = true; $('#xInfo').textContent = 'Téléchargement des tuiles…';
    try {
      const poly = X.poly && X.b && Math.abs(X.b.w - p.b.w) < 1e-3 && Math.abs(X.b.s - p.b.s) < 1e-3 ? X.poly : null;
      const png = p.fmt === 'zip' || p.fmt === 'png';
      st.bg = poly ? (png ? 'rgba(0,0,0,0)' : '#ffffff') : '#e9e4d8';
      const res = await renderMap(p.ex, p.W, p.H, poly, st);
      if (X.cancel) return;
      const base = 'carte_maroc_' + stamp();
      if (p.fmt === 'png') download(await toBlob(res.canvas, 'image/png'), base + '.png');
      else if (p.fmt === 'jpg') download(await toBlob(res.canvas, 'image/jpeg', 0.93), base + '.jpg');
      else if (p.fmt === 'zip') {
        const enc = new TextEncoder(), k = (p.ex.x1 - p.ex.x0) / p.W, k2 = (p.ex.y1 - p.ex.y0) / p.H;
        const wld = [k, 0, 0, -k2, p.ex.x0 + k / 2, p.ex.y1 - k2 / 2].map(v => v.toFixed(8)).join('\n') + '\n';
        const prj = 'PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1]]';
        const txt = 'Image géoréférencée — Sécheresse au Maroc\nSystème de coordonnées : EPSG:3857 (WGS 84 / Pseudo-Mercator)\nEmprise (degrés) : ouest ' + p.b.w.toFixed(5) + ', est ' + p.b.e.toFixed(5) + ', sud ' + p.b.s.toFixed(5) + ', nord ' + p.b.n.toFixed(5) + '\nTaille : ' + p.W + ' x ' + p.H + ' px\nMois de la frise : ' + (S.data ? A.longLabel(S.t) : '-') + '\nFond : ' + (A.BASES[S.baseId] ? A.BASES[S.baseId].label : S.baseId) + '\nCrédits : ' + res.attrs.join(' · ') + '\n\nDans QGIS : glissez le fichier .png dans le projet ; le fichier .pgw voisin le place automatiquement (choisissez EPSG:3857 si le système est demandé).\n';
        const pngBlob = await toBlob(res.canvas, 'image/png');
        download(makeZip([
          { name: base + '.png', data: new Uint8Array(await pngBlob.arrayBuffer()) },
          { name: base + '.pgw', data: enc.encode(wld) }, { name: base + '.prj', data: enc.encode(prj) }, { name: 'LISEZMOI.txt', data: enc.encode(txt) }
        ]), base + '.zip');
      } else {
        const l = p.lay, meta = {
          title: $('#xTitle').value.trim() || 'Sécheresse au Maroc',
          subtitle: (S.data ? A.longLabel(S.t) + ' · ' + A.INDICES[S.idx].short + ' · ' : '') + 'fond : ' + (A.BASES[S.baseId] ? A.BASES[S.baseId].label : S.baseId),
          credits: 'Crédits : ' + res.attrs.concat(res.hasSpi ? ['pluie NASA POWER'] : []).join(' · ') + ' · Export du ' + new Date().toLocaleDateString('fr-FR') + ' · EPSG:3857',
          legend: res.hasSpi ? { stops: A.STOPS, label: A.INDICES[S.idx].label } : null
        };
        const page = composePage(res.canvas, p.ex, p.b, l, meta);
        const jpg = new Uint8Array(await (await toBlob(page, 'image/jpeg', 0.92)).arrayBuffer());
        download(makePdf(jpg, l.W, l.H, Math.round(l.pw / 25.4 * 72), Math.round(l.ph / 25.4 * 72)), base + '.pdf');
      }
      toast(st.missed ? 'Export terminé (' + st.missed + ' tuile(s) manquante(s), zones vides).' : 'Export terminé.');
    } catch (err) {
      toast(err && err.name === 'SecurityError' ? 'Ce fond n’autorise pas l’export (CORS). Choisissez Esri, OpenStreetMap, Relief, NASA ou Sentinel.' : 'Export impossible : ' + (err && err.message || err));
    } finally { X.busy = false; $('#xGo').disabled = false; $('#xBar').hidden = true; info(); }
  }
  $('#xGo').addEventListener('click', run);

  A.drawTool = { start: startTool, stop: stopTool };
  A.exportKit = { renderMap: renderMap, makeZip: makeZip, makePdf: makePdf, pageLayout: pageLayout, composePage: composePage, merc: merc, plan: plan };
})();
