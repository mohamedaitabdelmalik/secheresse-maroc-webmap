/* ==========================================================================
   Confort téléphone + choix d’un mois précis + fond satellite personnalisé.
   ========================================================================== */
(function () {
  'use strict';
  const A = window.__app;
  if (!A || !window.L) return;
  const $ = s => document.querySelector(s);
  const map = A.map, S = A.S, DR = A.DR;
  const phone = () => window.matchMedia('(max-width: 720px)').matches;
  const FULL = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  /* --- panneaux : bouton de fermeture, et la carte les referme sur téléphone --- */
  [['#left', '#btnLeft'], ['#right', '#btnRight']].forEach(([p, b]) => {
    const el = $(p); if (!el) return;
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'sheet-close'; x.setAttribute('aria-label', 'Fermer le panneau'); x.textContent = '✕';
    x.addEventListener('click', () => el.classList.add('closed'));
    el.insertBefore(x, el.firstChild);
  });
  map.on('click', () => { if (phone() && !S.toolBusy) ['#left', '#right'].forEach(p => $(p).classList.add('closed')); });

  /* --- frise repliable --- */
  const dock = $('#dock');
  if (dock) {
    const t = document.createElement('button');
    t.type = 'button'; t.className = 'dock-toggle'; t.setAttribute('aria-label', 'Réduire ou agrandir la frise');
    dock.appendChild(t);
    const set = c => {
      dock.classList.toggle('compact', c); t.textContent = c ? '⌃' : '⌄';
      try { localStorage.setItem('sech-maroc-dock', c ? '1' : '0'); } catch (e) { /* ignoré */ }
      setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
    };
    let saved = null; try { saved = localStorage.getItem('sech-maroc-dock'); } catch (e) { /* ignoré */ }
    set(saved === null ? phone() : saved === '1');
    t.addEventListener('click', () => set(!dock.classList.contains('compact')));
  }

  /* --- bouton « Ma position » --- */
  const Loc = L.Control.extend({
    options: { position: 'topright' },
    onAdd: function () {
      const c = L.DomUtil.create('div', 'leaflet-bar loc-ctl'), a = L.DomUtil.create('a', '', c);
      a.href = '#'; a.title = 'Ma position'; a.setAttribute('role', 'button'); a.textContent = '◎';
      L.DomEvent.disableClickPropagation(c);
      L.DomEvent.on(a, 'click', e => {
        L.DomEvent.preventDefault(e);
        if (!navigator.geolocation) { A.toast('La localisation n’est pas disponible sur cet appareil.'); return; }
        navigator.geolocation.getCurrentPosition(pos => {
          const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
          if (this._m) map.removeLayer(this._m);
          this._m = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2f7fc0', fillOpacity: 1, interactive: false }).addTo(map);
          map.setView(ll, Math.max(map.getZoom(), 12));
        }, () => A.toast('Position refusée ou introuvable.'), { enableHighAccuracy: true, timeout: 12000 });
      });
      return c;
    }
  });
  new Loc().addTo(map);

  /* --- choisir n’importe quel mois --- */
  const gm = $('#goMonth'), gy = $('#goYear'), lbl = $('#monthLbl');
  let built = false;
  function buildMonthPicker() {
    if (built || !S.data) return;
    built = true;
    gm.innerHTML = FULL.map((m, i) => '<option value="' + (i + 1) + '">' + m + '</option>').join('');
    const y0 = DR.yearOf(0), y1 = DR.yearOf(S.data.N - 1);
    let o = ''; for (let y = y1; y >= y0; y--) o += '<option value="' + y + '">' + y + '</option>';
    gy.innerHTML = o;
  }
  function syncPicker() {
    buildMonthPicker(); if (!built) return;
    gm.value = DR.monthOf(S.t) + 1; gy.value = DR.yearOf(S.t);
  }
  function goPicker() {
    if (!S.data) return;
    const idx = Math.max(0, Math.min(S.data.N - 1, DR.idxOf(+gy.value, +gm.value)));
    A.setT(idx);
    if (DR.idxOf(+gy.value, +gm.value) > S.data.N - 1) A.toast('Dernier mois disponible : ' + A.longLabel(S.data.N - 1) + '.');
  }
  gm.addEventListener('change', goPicker); gy.addEventListener('change', goPicker);
  new MutationObserver(syncPicker).observe(lbl, { childList: true, characterData: true, subtree: true });
  syncPicker();

  /* --- mon fond satellite (URL XYZ, par exemple MapTiler, Mapbox ou Maxar avec votre clé) --- */
  const inp = $('#customUrl');
  try { inp.value = localStorage.getItem('sech-maroc-custom') || ''; } catch (e) { /* ignoré */ }
  A.BASES.custom = {
    label: 'Mon fond personnalisé', hidden: true,
    mk: p => L.tileLayer(inp.value.trim(), { pane: p, maxZoom: 22, maxNativeZoom: 20, crossOrigin: 'anonymous', attribution: 'Fond personnalisé' })
  };
  $('#customGo').addEventListener('click', () => {
    const u = inp.value.trim();
    if (!/^https?:\/\/.*\{z\}.*\{x\}.*\{y\}|^https?:\/\/.*\{z\}.*\{y\}.*\{x\}/.test(u)) { A.toast('L’adresse doit contenir {z}, {x} et {y}.'); return; }
    try { localStorage.setItem('sech-maroc-custom', u); } catch (e) { /* ignoré */ }
    A.selectBase('custom');
  });
})();
