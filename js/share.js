/* ==========================================================================
   Lien partageable (vue, mois, indice, périmètre, fond, couches, zone) + application installable hors ligne.
   - L’état est écrit dans l’adresse (#v=…&t=…) ; un lien rouvre exactement la même carte.
   - sw.js met l’application et les tuiles déjà vues en cache ; manifest.webmanifest permet l’installation.
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app;
  if (!A || !window.L) return;
  const map = A.map, S = A.S, DR = A.DR, toast = A.toast;
  const $ = s => document.querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const hillOn = () => $('#hillOn');
  const layerBoxes = () => Array.from(document.querySelectorAll('#layerList input[type=checkbox]'));

  /* ---------- écrire l’état ---------- */
  function encode() {
    const c = map.getCenter(), q = [];
    q.push('v=' + c.lat.toFixed(4) + ',' + c.lng.toFixed(4) + ',' + map.getZoom());
    if (S.data) q.push('t=' + DR.yearOf(S.t) + '-' + pad(DR.monthOf(S.t) + 1));
    q.push('i=' + S.idx, 's=' + S.scope, 'b=' + encodeURIComponent(S.baseId));
    q.push('l=' + layerBoxes().map(b => b.checked ? 1 : 0).join(''));
    if (hillOn() && hillOn().checked) q.push('h=1');
    const Z = A.zoneKit && A.zoneKit.state;
    if (Z && Z.ring && Z.res && Z.ring.length <= 60) q.push('z=' + Z.ring.map(p => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(';'));
    return q.join('&');
  }
  let timer = null;
  function keep() { clearTimeout(timer); timer = setTimeout(() => { try { history.replaceState(null, '', '#' + encode()); } catch (e) { /* file:// ou iframe */ } }, 500); }
  function link() { return location.href.split('#')[0] + '#' + encode(); }

  /* ---------- lire l’état ---------- */
  function parse(h) {
    const o = {}; String(h || '').replace(/^#/, '').split('&').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)); });
    return o;
  }
  function applyView(o) {
    if (o.v) { const a = o.v.split(',').map(Number); if (a.length === 3 && a.every(isFinite)) map.setView([a[0], a[1]], a[2], { animate: false }); }
    if (o.s && (o.s === 'basin' || o.s === 'maroc') && A.setScope) A.setScope(o.s);
    if (o.b && A.BASES[o.b] && o.b !== S.baseId) A.selectBase(o.b);
    if (o.l) layerBoxes().forEach((b, i) => { const want = o.l[i] === '1'; if (b.checked !== want) { b.checked = want; b.dispatchEvent(new Event('change')); } });
    if (o.h === '1' && hillOn() && !hillOn().checked) { hillOn().checked = true; hillOn().dispatchEvent(new Event('change')); }
  }
  function applyData(o) {
    if (o.i && A.INDICES[o.i] && o.i !== S.idx) { A.setIndex(o.i); const sel = $('#idxSel'); if (sel) sel.value = o.i; }
    if (o.t) { const m = /^(\d{4})-(\d{2})$/.exec(o.t); if (m) { const t = DR.idxOf ? DR.idxOf(+m[1], +m[2]) : (+m[1] - 1991) * 12 + (+m[2] - 1); if (t >= 0 && t < S.data.N) A.setT(t); } }
    if (o.z && A.zoneKit) {
      const ring = o.z.split(';').map(s => s.split(',').map(Number)).filter(a => a.length === 2 && a.every(isFinite));
      if (ring.length >= 3) A.zoneKit.show(ring);
    }
  }
  const init = parse(location.hash);
  if (init.v || init.t || init.l) {
    applyView(init);
    const wait = setInterval(() => { if (S.data) { clearInterval(wait); applyData(init); keep(); } }, 300);
    setTimeout(() => clearInterval(wait), 60000);
  }
  map.on('moveend', keep);
  ['click', 'change', 'input'].forEach(ev => document.addEventListener(ev, e => { if (e.target && e.target.closest && e.target.closest('#left, #right, #dock')) keep(); }, true));
  setInterval(keep, 4000);

  /* ---------- boutons ---------- */
  async function share() {
    const u = link(), data = { title: 'Sécheresse · Oum Er-Rbia', text: 'Carte de la sécheresse, ' + (S.data ? A.longLabel(S.t) : ''), url: u };
    try { history.replaceState(null, '', '#' + encode()); } catch (e) { /* rien */ }
    if (navigator.share && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) { try { await navigator.share(data); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(u); toast('Lien copié : il rouvre la même vue, le même mois et les mêmes couches.'); }
    catch (e) { window.prompt('Copiez ce lien :', u); }
  }
  $('#shareBtn').addEventListener('click', share);

  let deferred = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installBtn').hidden = false; });
  window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; toast('Application installée.'); });
  $('#installBtn').addEventListener('click', async () => { if (!deferred) return; deferred.prompt(); try { await deferred.userChoice; } catch (e) { /* rien */ } deferred = null; $('#installBtn').hidden = true; });
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) && !window.navigator.standalone;
  if (ios) $('#installNote').textContent = 'Sur iPhone : bouton Partager de Safari, puis « Sur l’écran d’accueil ».';
  const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  if (standalone) $('#installNote').textContent = 'Application installée. Les tuiles déjà vues restent disponibles sans réseau.';

  /* ---------- hors ligne ---------- */
  const net = () => { const el = $('#netBadge'); if (el) el.hidden = navigator.onLine; };
  window.addEventListener('online', () => { net(); toast('Connexion rétablie.'); });
  window.addEventListener('offline', () => { net(); toast('Hors ligne : les zones déjà consultées restent affichées.'); });
  net();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    if (!$('#installNote').textContent) $('#installNote').textContent = 'Prête pour le hors ligne : ouvrez une fois, avec du réseau, les zones qui vous intéressent ; elles resteront disponibles sans connexion.';
  } else if (location.protocol === 'file:') {
    $('#installNote').textContent = 'Le mode hors ligne et l’installation demandent un hébergement HTTPS (GitHub Pages, Netlify…).';
  }
  A.shareKit = { encode: encode, parse: parse, link: link };
})();
