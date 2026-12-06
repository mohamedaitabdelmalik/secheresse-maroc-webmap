/* Sécheresse au Maroc · application cartographique (Leaflet, sans serveur) */
'use strict';
(function () {
  const GEO = window.GEO, DR = window.Drought, CFG = window.CONFIG;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const FULL = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  /* ======================================================================
     1. Outils généraux
     ====================================================================== */
  let toastTimer;
  function toast(msg, ms) {
    const el = $('#toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 5000);
  }
  const iso = d => d.toISOString().slice(0, 10);
  const signed = (v, dec) => isNaN(v) ? '–' : (v < 0 ? '−' : '+') + Math.abs(v).toFixed(dec).replace('.', ',');
  const pctTxt = v => isNaN(v) ? '–' : (v < 0 ? '−' : '+') + Math.round(Math.abs(v)) + ' %';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const longLabel = t => FULL[DR.monthOf(t)] + ' ' + DR.yearOf(t);

  /* ======================================================================
     2. Palette de l’indice (brun = sec, bleu = humide)
     ====================================================================== */
  const STOPS = [
    [-3, '#4a1205'], [-2, '#8c2d04'], [-1.5, '#cc4c02'], [-1, '#ec7014'], [-0.5, '#f7c27a'],
    [0, '#f3ecd7'], [0.5, '#cfe8dc'], [1, '#7fcdbb'], [1.5, '#2a9d8f'], [2, '#1d6fa5'], [3, '#0b2f6b']
  ];
  const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const LUT = new Uint8Array(256 * 3), LUTCSS = [];
  (function buildLut() {
    for (let i = 0; i < 256; i++) {
      const v = -3 + 6 * i / 255;
      let k = 0; while (k < STOPS.length - 2 && v > STOPS[k + 1][0]) k++;
      const [v0, c0] = STOPS[k], [v1, c1] = STOPS[k + 1];
      const f = clamp((v - v0) / (v1 - v0), 0, 1), a = hex(c0), b = hex(c1);
      const rgb = a.map((x, j) => Math.round(x + (b[j] - x) * f));
      LUT.set(rgb, i * 3);
      LUTCSS.push('rgb(' + rgb.join(',') + ')');
    }
  })();
  const lutIndex = s => Math.round((clamp(s, -3, 3) + 3) / 6 * 255);

  const INDICES = {
    spi1: { label: 'SPI-1 · pluie du mois', short: 'SPI-1', pct: false },
    spi3: { label: 'SPI-3 · saison, cultures pluviales', short: 'SPI-3', pct: false },
    spi6: { label: 'SPI-6 · réserves du sol, débits', short: 'SPI-6', pct: false },
    spi12: { label: 'SPI-12 · barrages et nappes', short: 'SPI-12', pct: false },
    pct: { label: 'Anomalie de pluie du mois (%)', short: 'Anomalie', pct: true }
  };
  const toScale = (id, v) => INDICES[id].pct ? v / 40 : v;
  const colorOf = (id, v) => isNaN(v) ? '#555c61' : LUTCSS[lutIndex(toScale(id, v))];
  const valTxt = (id, v) => INDICES[id].pct ? pctTxt(v) : signed(v, 1);
  const classOf = (id, v) => INDICES[id].pct ? DR.pctClass(v) : DR.spiClass(v);

  /* ======================================================================
     3. État
     ====================================================================== */
  const S = {
    data: null, t: 0, idx: 'spi3', nat: null, studyStart: 0, scope: 'basin',
    baseId: 'clarity', baseLayer: null,
    cmpOn: false, cmpLayer: null, frac: 0.5,
    sel: null, selRing: null, playing: false, timer: null
  };
  try {
    const saved = JSON.parse(localStorage.getItem('sech-maroc-s1') || 'null');
    if (saved && saved.url && saved.layer) CFG.sentinelHub = saved;
  } catch (e) { /* stockage indisponible */ }
  const hasS1 = () => !!(CFG.sentinelHub.url && CFG.sentinelHub.layer);

  /* ======================================================================
     4. Carte et panes
     ====================================================================== */
  const map = L.map('map', {
    center: CFG.view.center, zoom: CFG.view.zoom, minZoom: 4, maxZoom: 19,
    zoomSnap: 0.25, zoomControl: false, attributionControl: false,
    maxBounds: [[8, -34], [46, 14]], maxBoundsViscosity: 0.8
  });
  L.control.zoom({ position: 'topright', zoomInTitle: 'Zoom avant', zoomOutTitle: 'Zoom arrière' }).addTo(map);
  L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(map);
  const attrib = L.control.attribution({ prefix: false, position: 'bottomright' }).addTo(map);
  $('#dock').appendChild(attrib.getContainer());   // les crédits restent lisibles, sous la frise

  const zoomClass = () => map.getContainer().classList.toggle('z-low', map.getZoom() < 7);
  map.on('zoomend', zoomClass); zoomClass();
  map.createPane('cmp').style.zIndex = 250;
  map.createPane('sat').style.zIndex = 260;
  map.createPane('spi').style.zIndex = 300;

  /* ======================================================================
     5. Fonds de carte
     ====================================================================== */
  const tile = (url, o) => L.tileLayer(url, Object.assign({ maxZoom: 19, crossOrigin: false }, o));

  const dated = new Set();   // couches dont l’image dépend de la date
  const GIBS_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/{layer}/default/{time}/{matrix}/{z}/{y}/{x}.{ext}';
  const GIBS = {
    modis: { layer: 'MODIS_Terra_CorrectedReflectance_TrueColor', matrix: 'GoogleMapsCompatible_Level9', ext: 'jpg', max: 9, kind: 'day' },
    aqua: { layer: 'MODIS_Aqua_CorrectedReflectance_TrueColor', matrix: 'GoogleMapsCompatible_Level9', ext: 'jpg', max: 9, kind: 'day' },
    hls: { layer: 'HLS_S30_Nadir_BRDF_Adjusted_Reflectance', matrix: 'GoogleMapsCompatible_Level12', ext: 'png', max: 12, kind: 'day', alts: [
      { layer: 'HLS_S30_Nadir_BRDF_Adjusted_Reflectance', matrix: 'GoogleMapsCompatible_Level13', ext: 'png', max: 13, kind: 'day' }] },
    noaa20: { layer: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', matrix: 'GoogleMapsCompatible_Level9', ext: 'jpg', max: 9, kind: 'day' },
    viirs: { layer: 'VIIRS_SNPP_CorrectedReflectance_TrueColor', matrix: 'GoogleMapsCompatible_Level9', ext: 'jpg', max: 9, kind: 'day' },
    /* Les couches « NRT » (temps quasi réel) ne couvrent que les derniers mois : pour une date plus ancienne on bascule sur la couche d’archive. */
    ndvi: { layer: 'MODIS_Terra_NDVI_8Day', matrix: 'GoogleMapsCompatible_Level9', ext: 'png', max: 9, kind: '8day', recentDays: 150, alts: [
      { layer: 'MODIS_Terra_L3_NDVI_16Day', matrix: 'GoogleMapsCompatible_Level9', ext: 'png', max: 9, kind: '16day' },
      { layer: 'MODIS_Terra_L3_NDVI_16Day', matrix: 'GoogleMapsCompatible_Level8', ext: 'png', max: 8, kind: '16day' }] },
    lst: { layer: 'MODIS_Terra_Land_Surface_Temp_Day', matrix: 'GoogleMapsCompatible_Level7', ext: 'png', max: 7, kind: 'day', recentDays: 150, alts: [
      { layer: 'MODIS_Terra_L3_Land_Surface_Temp_Daily_Day', matrix: 'GoogleMapsCompatible_Level7', ext: 'png', max: 7, kind: 'day' },
      { layer: 'MODIS_Terra_L3_Land_Surface_Temp_Daily_Day', matrix: 'GoogleMapsCompatible_Level8', ext: 'png', max: 8, kind: 'day' }] },
    snow: { layer: 'MODIS_Terra_NDSI_Snow_Cover', matrix: 'GoogleMapsCompatible_Level8', ext: 'png', max: 8, kind: 'day', alts: [
      { layer: 'MODIS_Aqua_NDSI_Snow_Cover', matrix: 'GoogleMapsCompatible_Level8', ext: 'png', max: 8, kind: 'day' }] }
  };

  function effectiveDate() {
    const sync = $('#gibsSync').checked;
    if (sync && S.data) return new Date(Date.UTC(DR.yearOf(S.t), DR.monthOf(S.t), 15));
    const v = $('#gibsDate').value;
    return v ? new Date(v + 'T12:00:00Z') : new Date(Date.now() - 5 * 864e5);
  }
  function gibsTime(kind, d) {
    const lag = kind === '8day' ? 18 : 3;
    const max = Date.now() - lag * 864e5;
    d = new Date(Math.min(d.getTime(), max));
    if (kind === '8day') {          // composites de 8 jours, recalés au 1er janvier de chaque année
      const y = d.getUTCFullYear();
      const doy = Math.floor((d - Date.UTC(y, 0, 1)) / 864e5);
      return iso(new Date(Date.UTC(y, 0, 1 + Math.floor(doy / 8) * 8)));
    }
    if (kind === '16day') {         // composites de 16 jours
      const y = d.getUTCFullYear();
      const doy = Math.floor((d - Date.UTC(y, 0, 1)) / 864e5);
      return iso(new Date(Date.UTC(y, 0, 1 + Math.floor(doy / 16) * 16)));
    }
    return iso(d);
  }
  function track(layer, upd) {
    layer._upd = upd;
    dated.add(layer);
    layer.on('add', () => dated.add(layer));
    layer.on('remove', () => dated.delete(layer));
    return layer;
  }
  function gibsLayer(key, pane, extra) {
    const g0 = GIBS[key], cands = [g0].concat(g0.alts || []);
    let order = [0], pos = 0, errs = 0, warned = false;
    const orderFor = d => {          // dates anciennes : archive d’abord ; dates récentes : temps quasi réel d’abord
      if (cands.length < 2) return [0];
      const old = g0.recentDays && (Date.now() - d.getTime()) / 864e5 > g0.recentDays;
      const rest = cands.map((c, i) => i).filter(i => i > 0);
      return old ? rest.concat([0]) : [0].concat(rest);
    };
    const l = tile(GIBS_URL, Object.assign({ pane: pane, maxZoom: 15, attribution: 'Imagerie © NASA GIBS / EOSDIS' }, extra));
    const apply = d => {
      const g = cands[order[pos]];
      Object.assign(l.options, { layer: g.layer, matrix: g.matrix, ext: g.ext, maxNativeZoom: g.max, time: gibsTime(g.kind, d) });
    };
    const first = effectiveDate();
    order = orderFor(first); apply(first);
    l.on('tileload', () => { errs = 0; });
    l.on('tileerror', () => {          // aucune clé n’est nécessaire : une erreur veut dire « pas d’image pour cette date / cette couche »
      if (++errs !== 6) return;
      errs = 0;
      if (pos < order.length - 1) { pos++; apply(effectiveDate()); l.redraw(); }
      else if (!warned) { warned = true; toast('NASA n’a pas d’image pour cette date (MODIS commence en 2000 ; Terra a cessé d’observer le 1er décembre 2026). Choisissez une autre date ou un autre mois.'); }
    });
    return track(l, d => { order = orderFor(d); pos = 0; errs = 0; warned = false; apply(d); l.redraw(); });
  }
  function monthRange(d) {
    const y = d.getUTCFullYear(), m = d.getUTCMonth();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const p = n => String(n).padStart(2, '0');
    return y + '-' + p(m + 1) + '-01/' + y + '-' + p(m + 1) + '-' + p(last);
  }
  const darkBase = pane => tile('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    { pane: pane, maxNativeZoom: 16, maxZoom: 19, attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors' });

  const BASES = {
    dark: { label: 'Plan sombre', sub: 'Fond neutre pour les indices', tag: 'Plan', sw: 'dark', mk: darkBase },
    osm: {
      label: 'OpenStreetMap', sub: 'Routes, villes, noms', tag: 'Plan', sw: 'osm',
      mk: p => tile('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { pane: p, attribution: '© OpenStreetMap' })
    },
    topo: {
      label: 'Relief · OpenTopoMap', sub: 'Atlas, vallées, oueds', tag: 'Relief', sw: 'topo',
      mk: p => tile('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { subdomains: 'abc', maxZoom: 17, pane: p, attribution: '© OpenStreetMap · © OpenTopoMap' })
    },
    esri: {
      label: 'Esri World Imagery', sub: 'Haute résolution, sans date', tag: 'Optique', sw: 'esri',
      mk: p => tile('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { pane: p, attribution: 'Esri, Maxar, Earthstar Geographics' })
    },
    modis: { label: 'MODIS Terra · image du jour', sub: '250 m, suit la date', tag: 'Optique', sw: 'modis', mk: p => gibsLayer('modis', p) },
    aqua: { label: 'MODIS Aqua · image du jour', sub: '250 m, passage de l’après-midi', tag: 'Optique', sw: 'modis', mk: p => gibsLayer('aqua', p) },
    viirs: { label: 'VIIRS · image du jour', sub: 'Suomi NPP, suit la date', tag: 'Optique', sw: 'viirs', mk: p => gibsLayer('viirs', p) },
    clarity: {
      label: 'Esri · World Imagery Clarity', sub: 'Très haute résolution, plus net', tag: 'HR', sw: 'esri',
      mk: p => tile('https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { pane: p, maxNativeZoom: 19, maxZoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics' })
    },
    firefly: {
      label: 'Esri · World Imagery Firefly', sub: 'Très haute résolution, contrastée', tag: 'HR', sw: 'firefly',
      mk: p => tile('https://fly.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Firefly/MapServer/tile/{z}/{y}/{x}', { pane: p, maxNativeZoom: 19, maxZoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics' })
    },
    noaa20: { label: 'VIIRS NOAA-20 · image du jour', sub: '250 m, second satellite VIIRS', tag: 'Optique', sw: 'viirs', mk: p => gibsLayer('noaa20', p) },
    hls: { label: 'Sentinel-2 · HLS (NASA, sans clé)', sub: '30 m, passages du jour choisi', tag: 'HR', sw: 's2', mk: p => gibsLayer('hls', p, { maxZoom: 17 }) },
    s2l2a: {
      label: 'Sentinel-2 L2A · mois choisi', sub: '10 m, Copernicus, suit la frise', tag: 'Optique', sw: 's2',
      mk: p => {
        const o = { layers: CFG.sentinelHub.s2layer || '1_TRUE_COLOR', format: 'image/jpeg', transparent: false, version: '1.3.0', maxcc: 30, maxZoom: 18, pane: p, attribution: 'Contient des données Copernicus Sentinel-2 modifiées' };
        if (S.data) o.time = monthRange(effectiveDate());
        const l = L.tileLayer.wms(CFG.sentinelHub.url, o);
        let errs = 0;
        l.on('tileload', () => { errs = 0; });
        l.on('tileerror', () => { if (++errs === 6) toast('Votre instance Copernicus n’a pas cette couche Sentinel-2. Choisissez « Sentinel-2 · HLS (NASA) », sans clé, ou ajoutez une couche L2A dans le Configuration Utility puis son nom dans « Réglages Copernicus ».'); });
        return track(l, d => { l.setParams({ time: monthRange(d) }); });
      }
    },
    s1: {
      label: 'Sentinel-1 · radar SAR', sub: 'Voit à travers les nuages', tag: 'Radar', sw: 's1',
      mk: p => {
        const o = {
          layers: CFG.sentinelHub.layer, format: 'image/png', transparent: false, version: '1.3.0',
          maxZoom: 17, pane: p, attribution: 'Contient des données Copernicus Sentinel-1 modifiées'
        };
        if (S.data) o.time = monthRange(effectiveDate());
        const l = L.tileLayer.wms(CFG.sentinelHub.url, o);
        let errs = 0;
        l.on('tileload', () => { errs = 0; });
        l.on('tileerror', () => { if (++errs === 6) toast('Copernicus ne répond pas. Dans le Configuration Utility, désactivez « Disable OGC requests », enregistrez, puis vérifiez le nom de la couche (bouton « Réglages Copernicus »).', 9000); });
        return track(l, d => { l.setParams({ time: monthRange(d) }); });
      }
    },
    ndvi: {
      label: 'NASA · végétation NDVI', hidden: true,
      mk: p => L.layerGroup([darkBase(p), gibsLayer('ndvi', p)])
    },
    lst: {
      label: 'NASA · température de surface', hidden: true,
      mk: p => L.layerGroup([darkBase(p), gibsLayer('lst', p)])
    },
    snow: {
      label: 'NASA · couverture de neige', hidden: true,
      mk: p => L.layerGroup([darkBase(p), gibsLayer('snow', p)])
    }
  };
  CFG.s2Years.forEach(yr => {
    BASES['s2-' + yr] = {
      label: 'Sentinel-2 · optique ' + yr, hidden: true,
      mk: p => tile('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-' + yr + '_3857/default/g/{z}/{y}/{x}.jpg', {
        maxNativeZoom: 13, maxZoom: 16, pane: p,
        attribution: '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> par EOX IT Services GmbH (contient des données Copernicus Sentinel ' + yr + ' modifiées)'
      })
    };
  });
  const S2_ID = () => 's2-' + $('#s2year').value;
  const MAIN_BASES = [
    { id: 's2', label: 'Sentinel-2 · optique 10 m', sub: 'Mosaïque annuelle sans nuages', tag: 'Optique', sw: 's2' },
    'dark', 'clarity', 'esri', 'firefly', 'hls', 's2l2a', 's1', 'modis', 'noaa20', 'viirs', 'topo', 'osm'
  ];

  function eachLeaf(layer, fn) {
    if (layer.eachLayer && !layer.getContainer) layer.eachLayer(l => eachLeaf(l, fn));
    else fn(layer);
  }

  function selectBase(id) {
    if ((id === 's1' || id === 's2l2a') && !hasS1()) { openS1(); return false; }
    if (S.baseLayer) map.removeLayer(S.baseLayer);
    S.baseId = id;
    S.baseLayer = BASES[id].mk('tilePane');
    S.baseLayer.addTo(map);
    renderBaseList();
    updateDateBox();
    if (window.TM && TM.baseChanged) TM.baseChanged();
    return true;
  }

  function renderBaseList() {
    const box = $('#baseList');
    box.innerHTML = '';
    MAIN_BASES.forEach(b => {
      const id = typeof b === 'string' ? b : b.id;
      const def = typeof b === 'string' ? BASES[b] : b;
      const on = id === 's2' ? S.baseId.indexOf('s2-') === 0 : S.baseId === id;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'base' + (on ? ' on' : '');
      el.setAttribute('aria-pressed', on);
      el.innerHTML = '<span class="sw sw-' + def.sw + '"></span><span><b>' + def.label + '</b><small>' + def.sub + '</small></span><span class="tag">' + def.tag + '</span>';
      el.addEventListener('click', () => selectBase(id === 's2' ? S2_ID() : id));
      box.appendChild(el);
    });
    $('#s2yearRow').hidden = S.baseId.indexOf('s2-') !== 0;
  }

  function needsDate() {
    return ['modis', 'aqua', 'viirs', 'noaa20', 'hls', 's1', 's2l2a'].indexOf(S.baseId) >= 0 || (OV.ndvi && map.hasLayer(OV.ndvi.layer)) ||
      (OV.lst && map.hasLayer(OV.lst.layer)) || (OV.snow && map.hasLayer(OV.snow.layer));
  }
  function updateDateBox() { $('#dateBox').hidden = !needsDate(); refreshDateLabel(); }

  let dateTimer;
  function updateDated(now) {
    clearTimeout(dateTimer);
    const run = () => { const d = effectiveDate(); dated.forEach(l => l._upd(d)); refreshDateLabel(); };
    if (now) run(); else dateTimer = setTimeout(run, 350);
  }
  function refreshDateLabel() {
    const el = $('#gibsLbl');
    if (!needsDate()) { el.textContent = ''; return; }
    const d = effectiveDate();
    const kind = (OV.ndvi && map.hasLayer(OV.ndvi.layer)) ? '8day' : 'day';
    el.textContent = 'Image NASA du ' + gibsTime(kind, d).split('-').reverse().join('/');
    if ($('#gibsSync').checked) $('#gibsDate').value = gibsTime('day', d);
  }

  /* ======================================================================
     6. Couches vectorielles et raster
     ====================================================================== */
  const OV = {};          // id -> { layer, opacity? }

  /* --- contour du Maroc, toujours visible --- */
  L.geoJSON(GEO.MOROCCO, { style: { color: '#ffffff', weight: 1.3, opacity: .85, fill: false }, interactive: false }).addTo(map);

  /* --- voile sombre hors du Maroc --- */
  (function () {
    const world = [[0, -50], [0, 30], [60, 30], [60, -50]];
    const holes = [];
    GEO.MOROCCO.geometry.coordinates.forEach(poly => holes.push(poly[0].map(c => [c[1], c[0]])));
    OV.dim = { layer: L.polygon([world].concat(holes), { stroke: false, fillColor: '#091117', fillOpacity: .6, interactive: false }) };
  })();

  /* --- bassin de l’Oum Er-Rbia : géométrie vectorisée à partir des cartes du projet (data/basin.js) --- */
  const BD = window.BASIN_DATA;
  const BASIN_RING = BD.basin.geometry.coordinates[0];
  function inPoly(lon, lat) {
    let c = false;
    for (let i = 0, j = BASIN_RING.length - 1; i < BASIN_RING.length; j = i++) {
      const xi = BASIN_RING[i][0], yi = BASIN_RING[i][1], xj = BASIN_RING[j][0], yj = BASIN_RING[j][1];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  const basinGJ = L.geoJSON(BD.basin, { style: { color: '#e0a526', weight: 2.2, fillColor: '#e0a526', fillOpacity: .04 }, interactive: false });
  basinGJ.bindTooltip('Bassin de l’Oum Er-Rbia · ≈ ' + Math.round(BD.meta.basinAreaKm2 / 1000) + ' 000 km²', { permanent: true, direction: 'center', className: 'city-label basin-label' });
  const BASIN_BOUNDS = basinGJ.getBounds();
  OV.basin = { layer: L.layerGroup([basinGJ]) };

  /* --- périmètres irrigués (carte NDVI de la présentation) --- */
  OV.perims = {
    layer: L.geoJSON(BD.perimeters, {
      style: { color: '#3fb6a8', weight: 1.5, fillColor: '#3fb6a8', fillOpacity: .22 },
      onEachFeature: (f, l) => l.bindTooltip(f.properties.name + ' · ≈ ' + f.properties.area_km2 + ' km²', { permanent: true, direction: 'center', className: 'city-label basin-label' })
    })
  };

  /* --- barrages (coordonnées documentées) --- */
  OV.dams = {
    layer: L.layerGroup(BD.dams.map(d =>
      L.marker([d.lat, d.lng], { icon: L.divIcon({ className: '', html: '<div class="dam-icon"></div>', iconSize: [12, 12] }), keyboard: false })
        .bindTooltip('<b>Barrage ' + d.name + '</b><br>' + d.river + '<br><small>Source : ' + d.src + '</small>')))
  };

  /* --- villes (on complète avec quelques villes du bassin) --- */
  [['Khouribga', 32.881, -6.906, 'Béni Mellal-Khénifra', 200000], ['Settat', 33.001, -7.616, 'Casablanca-Settat', 140000],
   ['Fquih Ben Salah', 32.499, -6.690, 'Béni Mellal-Khénifra', 100000], ['Azilal', 31.962, -6.572, 'Béni Mellal-Khénifra', 35000],
   ['Oued Zem', 32.863, -6.573, 'Béni Mellal-Khénifra', 95000]].forEach(c => {
    if (!GEO.CITIES.features.some(f => f.properties.name === c[0]))
      GEO.CITIES.features.push({ type: 'Feature', properties: { name: c[0], region: c[3], pop: c[4] }, geometry: { type: 'Point', coordinates: [c[2], c[1]] } });
  });

  /* --- villes --- */
  (function () {
    const group = L.layerGroup();
    GEO.CITIES.features.forEach(f => {
      const [lon, lat] = f.geometry.coordinates, p = f.properties;
      const big = p.pop >= 400000;
      const m = L.circleMarker([lat, lon], {
        radius: p.pop > 1000000 ? 6 : big ? 5 : 3.5, color: '#0f1b24', weight: 1.5, fillColor: '#fff', fillOpacity: 1, bubblingMouseEvents: false
      });
      m.bindTooltip(p.name, { permanent: big, direction: 'right', offset: [6, 0], className: 'city-label' });
      if (!big) m.bindTooltip(p.name + ' · ' + p.region, { direction: 'top' });
      m.on('click', () => { if (!M.mode && !S.toolBusy) selectNearest(L.latLng(lat, lon), p.name); });
      group.addLayer(m);
    });
    OV.cities = { layer: group };
  })();

  /* --- couches NASA GIBS en superposition --- */
  OV.ndvi = { layer: gibsLayer('ndvi', 'sat'), opacity: 0.85 };
  OV.lst = { layer: gibsLayer('lst', 'sat'), opacity: 0.8 };
  OV.snow = { layer: gibsLayer('snow', 'sat'), opacity: 0.9 };

  /* --- raster de l’indice (interpolation pondérée par l’inverse de la distance) --- */
  const R = { W: 360, latMax: 36.0, latMin: 20.6, lonMin: -17.2, lonMax: -0.9, K: 6, ready: false };
  const merc = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  R.yMax = merc(R.latMax); R.yMin = merc(R.latMin);
  R.H = Math.round(R.W * (R.yMax - R.yMin) / ((R.lonMax - R.lonMin) * Math.PI / 180));
  const lonToX = lon => (lon - R.lonMin) / (R.lonMax - R.lonMin) * R.W;
  const latToY = lat => (R.yMax - merc(lat)) / (R.yMax - R.yMin) * R.H;
  const yToLat = y => (2 * Math.atan(Math.exp(R.yMax - (y / R.H) * (R.yMax - R.yMin))) - Math.PI / 2) * 180 / Math.PI;

  R.canvas = document.createElement('canvas');
  R.canvas.width = R.W; R.canvas.height = R.H;
  R.ctx = R.canvas.getContext('2d');
  const blank = R.canvas.toDataURL();
  const spiOverlay = L.imageOverlay(blank, [[R.latMin, R.lonMin], [R.latMax, R.lonMax]], { pane: 'spi', opacity: 0.88, interactive: false });
  OV.spi = { layer: spiOverlay, opacity: 0.88 };

  /* --- raster de l’indice découpé exactement sur le contour du bassin (maille ≈ 1 km) --- */
  const BR = { W: 480, latMax: 33.6, latMin: 31.2, lonMin: -9.5, lonMax: -4.95, K: 5, ready: false };
  BR.yMax = merc(BR.latMax); BR.yMin = merc(BR.latMin);
  BR.H = Math.round(BR.W * (BR.yMax - BR.yMin) / ((BR.lonMax - BR.lonMin) * Math.PI / 180));
  BR.canvas = document.createElement('canvas'); BR.canvas.width = BR.W; BR.canvas.height = BR.H;
  BR.ctx = BR.canvas.getContext('2d');
  const basinOverlay = L.imageOverlay(blank, [[BR.latMin, BR.lonMin], [BR.latMax, BR.lonMax]], { pane: 'spi', opacity: 0.92, interactive: false });
  OV.spib = { layer: basinOverlay, opacity: 0.92 };

  function buildRaster(points) {
    // masque du Maroc : on dessine le polygone dans un canevas et on lit la transparence
    const m = document.createElement('canvas'); m.width = R.W; m.height = R.H;
    const c = m.getContext('2d');
    c.fillStyle = '#000'; c.beginPath();
    GEO.MOROCCO.geometry.coordinates.forEach(poly => poly.forEach(ring => {
      ring.forEach((pt, i) => { const x = lonToX(pt[0]), y = latToY(pt[1]); i ? c.lineTo(x, y) : c.moveTo(x, y); });
      c.closePath();
    }));
    c.fill('evenodd');
    const alpha = c.getImageData(0, 0, R.W, R.H).data;
    const px = [];
    for (let i = 0; i < R.W * R.H; i++) if (alpha[i * 4 + 3] > 6) px.push(i);
    const K = R.K, n = px.length;
    R.px = Int32Array.from(px);
    R.al = new Uint8Array(n);
    R.nb = new Int16Array(n * K);
    R.wt = new Float32Array(n * K);
    const d2 = new Float32Array(K), id = new Int16Array(K);
    for (let q = 0; q < n; q++) {
      const p = px[q], x = p % R.W, y = (p - x) / R.W;
      const lat = yToLat(y + 0.5), lon = R.lonMin + (x + 0.5) / R.W * (R.lonMax - R.lonMin);
      const cl = Math.cos(lat * Math.PI / 180);
      d2.fill(1e9); id.fill(0);
      for (let j = 0; j < points.length; j++) {
        const dx = (lon - points[j].lon) * cl, dy = lat - points[j].lat, d = dx * dx + dy * dy;
        if (d < d2[K - 1]) {
          let k = K - 1;
          while (k > 0 && d2[k - 1] > d) { d2[k] = d2[k - 1]; id[k] = id[k - 1]; k--; }
          d2[k] = d; id[k] = j;
        }
      }
      for (let k = 0; k < K; k++) { R.nb[q * K + k] = id[k]; R.wt[q * K + k] = 1 / (d2[k] + 0.15); }
      R.al[q] = alpha[p * 4 + 3];
    }
    R.fac = Float32Array.from(points.map(p => clamp(p.normalAnnual / 120, 0.22, 1)));   // zones très arides : indice peu fiable, rendu estompé
    R.img = R.ctx.createImageData(R.W, R.H);
    R.ready = true;
  }

  function buildBasinRaster(points) {
    const W = BR.W, H = BR.H, K = BR.K;
    const xOf = lon => (lon - BR.lonMin) / (BR.lonMax - BR.lonMin) * W;
    const yOf = lat => (BR.yMax - merc(lat)) / (BR.yMax - BR.yMin) * H;
    const m = document.createElement('canvas'); m.width = W; m.height = H;
    const c = m.getContext('2d');
    c.fillStyle = '#000'; c.beginPath();
    BASIN_RING.forEach((pt, i) => { const x = xOf(pt[0]), y = yOf(pt[1]); i ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.closePath(); c.fill();
    const alpha = c.getImageData(0, 0, W, H).data;
    const px = [];
    for (let i = 0; i < W * H; i++) if (alpha[i * 4 + 3] > 6) px.push(i);
    const n = px.length;
    BR.cand = points.filter(p => p.lat > 30 && p.lat < 35 && p.lon > -11 && p.lon < -3.5);
    BR.px = Int32Array.from(px);
    BR.al = new Uint8Array(n); BR.nb = new Int16Array(n * K); BR.wt = new Float32Array(n * K);
    const d2 = new Float32Array(K), id = new Int16Array(K);
    for (let q = 0; q < n; q++) {
      const p = px[q], x = p % W, y = (p - x) / W;
      const lat = (2 * Math.atan(Math.exp(BR.yMax - ((y + 0.5) / H) * (BR.yMax - BR.yMin))) - Math.PI / 2) * 180 / Math.PI;
      const lon = BR.lonMin + (x + 0.5) / W * (BR.lonMax - BR.lonMin);
      const cl = Math.cos(lat * Math.PI / 180);
      d2.fill(1e9); id.fill(0);
      for (let j = 0; j < BR.cand.length; j++) {
        const dx = (lon - BR.cand[j].lon) * cl, dy = lat - BR.cand[j].lat, d = dx * dx + dy * dy;
        if (d < d2[K - 1]) {
          let k = K - 1;
          while (k > 0 && d2[k - 1] > d) { d2[k] = d2[k - 1]; id[k] = id[k - 1]; k--; }
          d2[k] = d; id[k] = j;
        }
      }
      for (let k = 0; k < K; k++) { BR.nb[q * K + k] = id[k]; BR.wt[q * K + k] = 1 / (d2[k] + 0.08); }
      BR.al[q] = alpha[p * 4 + 3];
    }
    BR.img = BR.ctx.createImageData(W, H);
    BR.ready = true;
  }
  function paintBasinSpi() {
    if (!BR.ready) return;
    const id = S.idx, t = S.t, K = BR.K, data = BR.img.data;
    const vals = new Float32Array(BR.cand.length);
    for (let i = 0; i < vals.length; i++) vals[i] = BR.cand[i].ind[id][t];
    data.fill(0);
    for (let q = 0; q < BR.px.length; q++) {
      let num = 0, den = 0;
      for (let k = 0; k < K; k++) {
        const v = vals[BR.nb[q * K + k]], w = BR.wt[q * K + k];
        if (v === v) { num += w * v; den += w; }
      }
      if (den === 0) continue;
      const li = lutIndex(toScale(id, num / den)) * 3, o = BR.px[q] * 4;
      data[o] = LUT[li]; data[o + 1] = LUT[li + 1]; data[o + 2] = LUT[li + 2]; data[o + 3] = BR.al[q];
    }
    BR.ctx.putImageData(BR.img, 0, 0);
    basinOverlay.setUrl(BR.canvas.toDataURL('image/png'));
  }

  let paintQueued = false;
  function paintSpi() {
    if (!R.ready || paintQueued) return;
    paintQueued = true;
    requestAnimationFrame(() => {
      paintQueued = false;
      const pts = S.data.points, id = S.idx, t = S.t, K = R.K;
      const vals = new Float32Array(pts.length);
      for (let i = 0; i < pts.length; i++) vals[i] = pts[i].ind[id][t];
      const data = R.img.data;
      data.fill(0);
      for (let q = 0; q < R.px.length; q++) {
        let num = 0, den = 0, fa = 0, fw = 0;
        for (let k = 0; k < K; k++) {
          const j = R.nb[q * K + k], w = R.wt[q * K + k];
          fa += w * R.fac[j]; fw += w;
          const v = vals[j];
          if (v === v) { num += w * v; den += w; }
        }
        if (den === 0) continue;
        const li = lutIndex(toScale(id, num / den)) * 3, o = R.px[q] * 4;
        data[o] = LUT[li]; data[o + 1] = LUT[li + 1]; data[o + 2] = LUT[li + 2]; data[o + 3] = R.al[q] * (fa / fw);
      }
      R.ctx.putImageData(R.img, 0, 0);
      spiOverlay.setUrl(R.canvas.toDataURL('image/png'));
      paintBasinSpi();
    });
  }

  /* --- points de mesure (grille de 1°) --- */
  OV.pts = { layer: L.layerGroup() };
  const markers = [];
  function buildPoints() {
    S.data.points.forEach((p, i) => {
      const m = L.circleMarker([p.lat, p.lon], { radius: 5, color: '#0f1b24', weight: 1.2, fillOpacity: 1, bubblingMouseEvents: false });
      m.bindTooltip(() => {
        const v = p.ind[S.idx][S.t];
        return '<b>' + placeName(p) + '</b><br>' + INDICES[S.idx].short + ' : ' + valTxt(S.idx, v) + '<br>' + classOf(S.idx, v);
      }, { direction: 'top' });
      m.on('click', () => { if (!M.mode) selectPoint(p, L.latLng(p.lat, p.lon)); });
      OV.pts.layer.addLayer(m);
      markers.push(m);
    });
  }
  function styleMarkers() {
    if (!markers.length) return;
    S.data.points.forEach((p, i) => markers[i].setStyle({ fillColor: colorOf(S.idx, p.ind[S.idx][S.t]) }));
  }

  /* ======================================================================
     7. Panneau des couches
     ====================================================================== */
  const LAYER_UI = [
    { id: 'spi', title: 'Indice de sécheresse · Maroc', sub: 'Interpolé, suit la frise. Zones pâles : très peu de pluie, indice peu fiable', on: true, slider: true },
    { id: 'spib', title: 'Indice découpé sur le bassin', sub: 'Maille ≈ 1 km, épouse le contour du bassin ; grille de pluie densifiée à 0,5°', on: true, slider: true },
    { id: 'pts', title: 'Points de mesure', sub: 'Grille de 1° (0,5° dans le bassin), cliquez pour analyser', on: false },
    { id: 'basin', title: 'Contour du bassin Oum Er-Rbia', sub: 'Vectorisé sur vos cartes, ≈ 49 000 km²', on: true },
    { id: 'perims', title: 'Périmètres irrigués', sub: 'Tadla (2 blocs) et Tassaout, carte NDVI 2024', on: true },
    { id: 'dams', title: 'Grands barrages', sub: 'Al Massira, Bin el Ouidane, Ahmed El Hansali, Hassan I', on: true },
    { id: 'ndvi', title: 'Végétation NDVI (MODIS)', sub: 'Composites de 8 jours', on: false, slider: true },
    { id: 'lst', title: 'Température de surface', sub: 'MODIS, de jour', on: false, slider: true },
    { id: 'snow', title: 'Neige (MODIS)', sub: 'Réserve d’eau de l’Atlas', on: false, slider: true },
    { id: 'cities', title: 'Villes', sub: '', on: true },
    { id: 'dim', title: 'Estomper hors du Maroc', sub: '', on: true }
  ];
  function buildLayerPanel() {
    const box = $('#layerList');
    LAYER_UI.forEach(u => {
      const o = OV[u.id];
      const row = document.createElement('div');
      row.className = 'layer';
      row.innerHTML = '<label class="check"><input type="checkbox" ' + (u.on ? 'checked' : '') + '> ' + u.title + '</label>' +
        (u.sub ? '<small>' + u.sub + '</small>' : '') +
        (u.slider ? '<input type="range" min="0.1" max="1" step="0.05" value="' + o.opacity + '" aria-label="Transparence : ' + u.title + '">' : '');
      const cb = row.querySelector('input[type=checkbox]');
      cb.addEventListener('change', () => {
        cb.checked ? o.layer.addTo(map) : map.removeLayer(o.layer);
        updateDateBox();
      });
      const rg = row.querySelector('input[type=range]');
      if (rg) rg.addEventListener('input', () => o.layer.setOpacity(+rg.value));
      box.appendChild(row);
      if (u.on) o.layer.addTo(map);
    });
  }

  /* ======================================================================
     8. Frise temporelle, légende, indicateurs
     ====================================================================== */
  const slider = $('#slider');

  function buildLegend() {
    const id = S.idx, pct = INDICES[id].pct;
    const ramp = STOPS.map(s => s[1] + ' ' + ((s[0] + 3) / 6 * 100).toFixed(1) + '%').join(',');
    const lbls = [-3, -2, -1, 0, 1, 2, 3].map(v => '<span>' + (pct ? (v === 0 ? '0' : signed(v * 40, 0)) : (v === 0 ? '0' : signed(v, 0))) + '</span>').join('');
    $('#legend').innerHTML = '<div class="ramp" style="--ramp:' + ramp + '"></div><div class="lbls">' + lbls + '</div>' +
      '<div class="ends"><em>plus sec</em><em>plus humide</em></div>';
  }

  function drawStripes() {
    if (!S.nat) return;
    const cv = $('#stripes'), dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return;
    cv.width = w * dpr; cv.height = h * dpr;
    const c = cv.getContext('2d');
    c.scale(dpr, dpr);
    const N = S.data.N, cw = w / N;
    for (let t = 0; t < N; t++) {
      const v = S.nat.mean[t];
      c.fillStyle = isNaN(v) ? '#2a3a45' : LUTCSS[lutIndex(toScale(S.idx, v) * 1.6)];   // contraste renforcé pour la moyenne nationale
      c.fillRect(Math.floor(t * cw), 0, Math.ceil(cw) + 0.5, h);
    }
    // repère du début de la période du projet
    const x = S.studyStart * cw;
    c.strokeStyle = 'rgba(255,255,255,.9)'; c.setLineDash([3, 3]); c.lineWidth = 1;
    c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke();
    layoutTicks();
  }

  function layoutTicks() {
    if (!S.data) return;
    const track = $('.track'), box = $('#ticks'), N = S.data.N;
    box.style.marginLeft = track.offsetLeft + 'px';
    box.style.width = track.offsetWidth + 'px';
    box.innerHTML = '';
    const step = window.innerWidth < 720 ? 10 : 5;
    for (let y = 1995; y <= DR.yearOf(N - 1); y += step) {
      const sp = document.createElement('span');
      sp.textContent = y;
      sp.style.left = ((DR.idxOf(y, 1) + 0.5) / N * 100) + '%';
      box.appendChild(sp);
    }
    const sp = document.createElement('span');
    sp.textContent = 'projet'; sp.style.left = ((S.studyStart) / N * 100) + '%'; sp.style.color = '#fff';
    box.appendChild(sp);
  }

  const scopeName = () => S.scope === 'basin' ? 'bassin de l’Oum Er-Rbia' : 'Maroc';
  const scopePts = () => S.scope === 'basin' ? S.data.points.filter(p => p.inBasin) : S.data.points.filter(p => !p.extra && p.normalAnnual >= 100);
  const computeNat = () => S.scope === 'basin'
    ? DR.national(S.data, S.idx, { filter: p => p.inBasin, min: 3 })
    : DR.national(S.data, S.idx);

  function recomputeNational() {
    S.nat = computeNat();
    $('#natTitle').textContent = 'Indice moyen · ' + scopeName() + ', depuis ' + FULL[S.data ? DR.monthOf(S.studyStart) : 0] + ' ' + DR.yearOf(S.studyStart);
    // mois le plus sec de la période du projet
    let best = -1, bv = Infinity;
    for (let t = S.studyStart; t < S.data.N; t++) { const v = S.nat.mean[t]; if (!isNaN(v) && v < bv) { bv = v; best = t; } }
    S.driest = best;
    $('#natNote').textContent = best >= 0 ?
      'Mois le plus sec depuis ' + FULL[DR.monthOf(S.studyStart)] + ' ' + DR.yearOf(S.studyStart) + ' : ' + longLabel(best) + ' (' + INDICES[S.idx].short + ' moyen ' + valTxt(S.idx, bv) + ').' : '';
    drawStripes();
    updateNatChart();
  }

  function setT(t, fromSlider) {
    S.t = clamp(t, 0, S.data.N - 1);
    if (!fromSlider) slider.value = S.t;
    $('#monthLbl').textContent = longLabel(S.t);
    paintSpi();
    styleMarkers();
    updateKpis();
    updateSelection();
    if (dated.size) updateDated(false);
    refreshDateLabel();
    if (window.TM && TM.onTime) TM.onTime(DR.yearOf(S.t), DR.monthOf(S.t));
  }

  function setIndex(id) {
    S.idx = id;
    buildLegend();
    if (S.data) { recomputeNational(); paintSpi(); styleMarkers(); updateKpis(); updateSelection(true); }
  }

  function placeName(p) {
    let best = null, bd = 0.8;
    GEO.CITIES.features.forEach(f => {
      const d = Math.hypot(f.geometry.coordinates[0] - p.lon, f.geometry.coordinates[1] - p.lat);
      if (d < bd) { bd = d; best = f.properties.name; }
    });
    return best ? 'Près de ' + best : Math.abs(p.lat).toFixed(1) + '° N, ' + Math.abs(p.lon).toFixed(1) + '° O';
  }

  function updateKpis() {
    if (!S.data) return;
    const id = S.idx, t = S.t, m = S.nat.mean[t], sh = S.nat.share[t];
    $('#kVal').textContent = valTxt(id, m);
    $('#kClass').textContent = classOf(id, m);
    $('.kpi-main').style.setProperty('--kcolor', colorOf(id, m));
    $('#kLabel').textContent = INDICES[id].short + ' moyen · ' + scopeName() + ', ' + longLabel(t);
    $('#kShare').textContent = isNaN(sh) ? '–' : Math.round(sh) + ' %';
    $('#kShare').nextElementSibling.textContent = INDICES[id].pct ? 'des points à −30 % ou moins' : 'des points en sécheresse (SPI ≤ −1)';
    let lo = null, hi = null;
    scopePts().forEach(p => {
      const v = p.ind[id][t];
      if (isNaN(v)) return;
      if (!lo || v < lo.v) lo = { p, v };
      if (!hi || v > hi.v) hi = { p, v };
    });
    $('#kDry').textContent = lo ? valTxt(id, lo.v) : '–';
    $('#kDry').nextElementSibling.textContent = lo ? 'le plus sec · ' + placeName(lo.p).replace('Près de ', '') : 'point le plus sec';
    $('#kWet').textContent = hi ? valTxt(id, hi.v) : '–';
    $('#kWet').nextElementSibling.textContent = hi ? 'le plus humide · ' + placeName(hi.p).replace('Près de ', '') : 'point le plus humide';
  }

  /* ======================================================================
     9. Graphiques et analyse d’un point
     ====================================================================== */
  const charts = {};
  const haveChart = typeof Chart !== 'undefined';
  if (haveChart) {
    Chart.defaults.color = '#9fb4bf';
    Chart.defaults.font.family = '"IBM Plex Sans", "Segoe UI", system-ui, sans-serif';
    Chart.defaults.font.size = 11;
    Chart.defaults.borderColor = 'rgba(255,255,255,.07)';
  }
  const range = () => { const a = []; for (let t = S.studyStart; t < S.data.N; t++) a.push(t); return a; };
  const yearTick = (labels) => function (v) { const t = labels[v]; return DR.monthOf(t) === 0 && DR.yearOf(t) % 2 === 0 ? DR.yearOf(t) : ''; };
  const tipTitle = labels => items => longLabel(labels[items[0].dataIndex]);

  function updateNatChart() {
    if (!haveChart) return;
    const labels = range();
    const vals = labels.map(t => { const v = S.nat.mean[t]; return isNaN(v) ? null : toScale(S.idx, v); });
    const real = labels.map(t => S.nat.mean[t]);
    if (charts.nat) charts.nat.destroy();
    charts.nat = new Chart($('#chNat'), {
      type: 'line',
      data: {
        labels: labels.map(t => t),
        datasets: [
          { data: real.map(v => isNaN(v) ? null : v), borderColor: '#efe4cb', borderWidth: 1.6, pointRadius: 0, tension: .25,
            fill: { target: 'origin', above: 'rgba(63,182,168,.30)', below: 'rgba(200,80,30,.40)' } },
          { data: labels.map(() => null), borderWidth: 0, pointRadius: 6, pointBackgroundColor: '#fff', pointBorderColor: '#0f1b24', pointBorderWidth: 2 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: tipTitle(labels), label: c => INDICES[S.idx].short + ' : ' + valTxt(S.idx, c.parsed.y) } } },
        scales: {
          x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, callback: yearTick(labels) } },
          y: { suggestedMin: INDICES[S.idx].pct ? -80 : -2.5, suggestedMax: INDICES[S.idx].pct ? 80 : 2.5 }
        }
      }
    });
    updateNatMarker();
  }
  function updateNatMarker() {
    if (!charts.nat) return;
    const ds = charts.nat.data.datasets[1], base = charts.nat.data.datasets[0].data;
    ds.data = ds.data.map(() => null);
    const i = S.t - S.studyStart;
    if (i >= 0 && i < ds.data.length) ds.data[i] = base[i];
    charts.nat.update('none');
  }

  function selectNearest(latlng, name) {
    if (!S.data) { toast('Les données de pluie ne sont pas encore chargées.'); return; }
    let best = null, bd = Infinity;
    S.data.points.forEach(p => {
      const d = Math.hypot((p.lon - latlng.lng) * Math.cos(latlng.lat * Math.PI / 180), p.lat - latlng.lat);
      if (d < bd) { bd = d; best = p; }
    });
    if (!best || bd > 1.6) { toast('Ce lieu est hors de la zone couverte par les données de pluie.'); return; }
    selectPoint(best, latlng, name);
  }

  function selectPoint(p, latlng, name) {
    S.sel = p; S.selName = name || placeName(p).replace('Près de ', 'Près de ');
    if (S.selRing) map.removeLayer(S.selRing);
    S.selRing = L.circleMarker(latlng, { radius: 12, color: '#fff', weight: 2.5, fill: false, interactive: false }).addTo(map);
    showTab('t-point');
    $('#right').classList.remove('closed');
    $('#pointEmpty').hidden = true;
    $('#pointBody').hidden = false;
    $('#pName').textContent = name ? name : latlng.lat.toFixed(2) + '° N, ' + Math.abs(latlng.lng).toFixed(2) + '° O';
    $('#pCoord').textContent = 'Données du point de grille NASA POWER le plus proche : ' + p.lat.toFixed(1) + '° N, ' + Math.abs(p.lon).toFixed(1) + '° O' + (p.inBasin ? ' (dans le bassin de l’Oum Er-Rbia).' : '.');
    $('#pNormal').textContent = Math.round(p.normalAnnual) + ' mm';
    buildPointCharts();
    updateSelection(true);
  }

  function buildPointCharts() {
    if (!haveChart || !S.sel) return;
    const p = S.sel, labels = range();
    if (charts.pt) charts.pt.destroy();
    charts.pt = new Chart($('#chPoint'), {
      data: {
        labels: labels.slice(),
        datasets: [
          { type: 'bar', label: 'Pluie (mm)', data: labels.map(t => p.P[t]), backgroundColor: 'rgba(239,228,203,.55)', yAxisID: 'y', order: 3 },
          { type: 'line', label: 'Normale du mois (mm)', data: labels.map(t => p.normalMonth[DR.monthOf(t)]), borderColor: 'rgba(255,255,255,.5)', borderDash: [4, 3], borderWidth: 1.2, pointRadius: 0, yAxisID: 'y', order: 2 },
          { type: 'line', label: INDICES[S.idx].short, data: labels.map(t => { const v = p.ind[S.idx][t]; return isNaN(v) ? null : v; }), borderColor: '#e0a526', borderWidth: 2, pointRadius: 0, tension: .25, yAxisID: 'y2', order: 1 },
          { type: 'line', label: 'Mois choisi', data: labels.map(() => null), borderWidth: 0, pointRadius: 6, pointBackgroundColor: '#fff', pointBorderColor: '#0f1b24', pointBorderWidth: 2, yAxisID: 'y2', order: 0 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: true, labels: { boxWidth: 10, filter: i => i.datasetIndex < 3 } }, tooltip: { filter: i => i.datasetIndex < 3, callbacks: { title: tipTitle(labels) } } },
        scales: {
          x: { grid: { display: false }, ticks: { autoSkip: false, maxRotation: 0, callback: yearTick(labels) } },
          y: { beginAtZero: true, title: { display: true, text: 'mm' } },
          y2: { position: 'right', grid: { display: false }, suggestedMin: INDICES[S.idx].pct ? -100 : -3, suggestedMax: INDICES[S.idx].pct ? 200 : 3 }
        }
      }
    });
    // bilan par année hydrologique complète (septembre → août)
    const hyL = [], hyV = [], hyC = [];
    for (let y = DR.yearOf(S.studyStart); ; y++) {
      const a = DR.idxOf(y, 9), b = DR.idxOf(y + 1, 8);
      if (b >= S.data.N) break;
      let s = 0, ok = true;
      for (let t = a; t <= b; t++) { if (p.P[t] == null) { ok = false; break; } s += p.P[t]; }
      if (!ok) continue;
      hyL.push(y + '-' + String(y + 1).slice(2)); hyV.push(Math.round(s));
      const r = s / p.normalAnnual;
      hyC.push(r < 0.8 ? '#c8501e' : r > 1.2 ? '#3fb6a8' : 'rgba(239,228,203,.7)');
    }
    if (charts.hy) charts.hy.destroy();
    charts.hy = new Chart($('#chHy'), {
      data: {
        labels: hyL,
        datasets: [
          { type: 'bar', label: 'Cumul (mm)', data: hyV, backgroundColor: hyC },
          { type: 'line', label: 'Normale 1991–2020', data: hyL.map(() => Math.round(p.normalAnnual)), borderColor: '#fff', borderDash: [4, 3], borderWidth: 1.3, pointRadius: 0 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { labels: { boxWidth: 10 } } },
        scales: { x: { grid: { display: false } }, y: { beginAtZero: true } }
      }
    });
  }

  function updateSelection(rebuild) {
    updateNatMarker();
    if (!S.sel || !S.data) return;
    const p = S.sel, id = S.idx, t = S.t;
    if (rebuild) buildPointCharts();
    if (charts.pt) {
      const ds = charts.pt.data.datasets[3];
      ds.data = ds.data.map(() => null);
      const i = t - S.studyStart, v = p.ind[id][t];
      if (i >= 0 && i < ds.data.length && !isNaN(v)) ds.data[i] = v;
      charts.pt.update('none');
    }
    const v = p.ind[id][t];
    $('#pNow').textContent = valTxt(id, v);
    $('#pNowLbl').textContent = INDICES[id].short + ' en ' + DR.label(t);
    $('#pClass').textContent = classOf(id, v);
    // année hydrologique en cours à la date choisie
    const hy = DR.monthOf(t) >= 8 ? DR.yearOf(t) : DR.yearOf(t) - 1;
    let s = 0, n = 0, ok = true;
    for (let u = DR.idxOf(hy, 9); u <= t; u++) {
      if (p.P[u] == null) { ok = false; break; }
      s += p.P[u]; n += p.normalMonth[DR.monthOf(u)];
    }
    $('#pHy').textContent = ok && n >= 3 ? Math.round(s) + ' mm · ' + Math.round(100 * s / n) + ' %' : '–';
  }

  function buildBasinHydro() {
    const pts = S.data.points.filter(p => p.inBasin);
    S.hy = DR.hydroYears(S.data, pts, DR.yearOf(S.studyStart));
    if (!haveChart || !S.hy.length) return;
    const hy = S.hy;
    if (charts.hyB) charts.hyB.destroy();
    charts.hyB = new Chart($('#chHyB'), {
      data: {
        labels: hy.map(h => h.label),
        datasets: [
          { type: 'bar', label: 'Pluie moyenne du bassin (mm)', data: hy.map(h => Math.round(h.mm)),
            backgroundColor: hy.map(h => h.ratio < 0.8 ? '#c8501e' : h.ratio > 1.2 ? '#3fb6a8' : 'rgba(239,228,203,.7)') },
          { type: 'line', label: 'Normale 1991–2020', data: hy.map(h => Math.round(h.normal)), borderColor: '#fff', borderDash: [4, 3], borderWidth: 1.3, pointRadius: 0 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { labels: { boxWidth: 10 } }, tooltip: { callbacks: { afterBody: it => { const h = hy[it[0].dataIndex]; return h ? Math.round(h.ratio * 100) + ' % de la normale' : ''; } } } },
        scales: { x: { grid: { display: false }, ticks: { maxRotation: 90, minRotation: 90, autoSkip: true, font: { size: 9 } } }, y: { beginAtZero: true } }
      }
    });
    const dry = hy.slice().sort((a, b) => a.ratio - b.ratio).slice(0, 3);
    $('#hyNote').textContent = 'Années hydrologiques (sept.→août) les plus sèches, d’après ' + pts.length + ' points de pluie dans le bassin : ' +
      dry.map(h => h.label + ' (' + Math.round(h.ratio * 100) + ' % de la normale)').join(', ') + '.';
  }

  function setScope(sc) {
    S.scope = sc;
    $$('#scopeSeg button').forEach(b => { const on = b.dataset.scope === sc; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    if (S.data) { recomputeNational(); updateKpis(); }
    sc === 'basin' ? fitBasin() : fitMaroc();
  }
  $$('#scopeSeg button').forEach(b => b.addEventListener('click', () => setScope(b.dataset.scope)));

  /* ======================================================================
     10. Onglets, panneaux
     ====================================================================== */
  function showTab(id) {
    $$('.tab').forEach(b => { const on = b.dataset.tab === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    $$('.tabpane').forEach(p => p.classList.toggle('on', p.id === id));
  }
  $$('.tab').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#btnLeft').addEventListener('click', () => { $('#left').classList.toggle('closed'); if (innerWidth < 1100) $('#right').classList.add('closed'); });
  $('#btnRight').addEventListener('click', () => { $('#right').classList.toggle('closed'); if (innerWidth < 1100) $('#left').classList.add('closed'); });
  if (innerWidth < 1100) { $('#left').classList.add('closed'); $('#right').classList.add('closed'); }

  /* ======================================================================
     11. Comparaison par rideau
     ====================================================================== */
  const handle = $('.swipe-handle');
  function clipCmp() {
    if (!S.cmpOn || !S.cmpLayer) return;
    const nw = map.containerPointToLayerPoint([0, 0]), se = map.containerPointToLayerPoint(map.getSize());
    const x = nw.x + (se.x - nw.x) * S.frac;
    const rect = 'rect(' + nw.y + 'px,' + se.x + 'px,' + se.y + 'px,' + x + 'px)';
    eachLeaf(S.cmpLayer, l => { const c = l.getContainer && l.getContainer(); if (c) c.style.clip = rect; });
    handle.style.left = (S.frac * 100) + '%';
  }
  map.on('move zoom viewreset resize', clipCmp);

  function buildCmp(id) {
    if (S.cmpLayer) { map.removeLayer(S.cmpLayer); S.cmpLayer = null; }
    if ((id === 's1' || id === 's2l2a') && !hasS1()) { openS1(); return; }
    S.cmpLayer = BASES[id].mk('cmp');
    S.cmpLayer.addTo(map);
    setTimeout(clipCmp, 0); setTimeout(clipCmp, 250);
    updateDateBox();
  }
  function setCompare(on, noBuild) {
    S.cmpOn = on;
    $('#swipe').hidden = !on;
    $('#cmpRow').hidden = !on;
    if (on) { if (!noBuild) buildCmp($('#cmpSel').value); }
    else if (S.cmpLayer) { map.removeLayer(S.cmpLayer); S.cmpLayer = null; }
  }
  (function buildCmpSelect() {
    const sel = $('#cmpSel');
    Object.keys(BASES).forEach(id => sel.add(new Option(BASES[id].label, id)));
    sel.value = 's2-' + CFG.s2Years[CFG.s2Years.length - 2];
    sel.addEventListener('change', () => buildCmp(sel.value));
  })();
  $('#cmpOn').addEventListener('change', e => setCompare(e.target.checked));
  let dragging = false;
  handle.addEventListener('pointerdown', e => { dragging = true; handle.setPointerCapture(e.pointerId); e.preventDefault(); });
  handle.addEventListener('pointermove', e => {
    if (!dragging) return;
    const r = $('#swipe').getBoundingClientRect();
    S.frac = clamp((e.clientX - r.left) / r.width, 0.03, 0.97); clipCmp();
  });
  handle.addEventListener('pointerup', () => { dragging = false; });
  handle.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { S.frac = clamp(S.frac - 0.03, 0.03, 0.97); clipCmp(); }
    if (e.key === 'ArrowRight') { S.frac = clamp(S.frac + 0.03, 0.03, 0.97); clipCmp(); }
  });

  /* Utilisé par la « machine à remonter le temps » (js/histoire.js) : met une couche à gauche (fond)
     ou à droite (rideau). L’ancienne image reste visible jusqu’à ce que la nouvelle soit chargée. */
  function putLayer(slot, layer) {
    const prev = slot === 'base' ? S.baseLayer : S.cmpLayer;
    if (slot === 'base') { S.baseLayer = layer; S.baseId = 'tm'; } else { S.cmpLayer = layer; }
    layer.addTo(map);
    if (slot === 'cmp') clipCmp();
    let done = false;
    const drop = () => {
      if (done) return; done = true;
      if (prev && prev !== layer) map.removeLayer(prev);
      if (slot === 'cmp') clipCmp();
    };
    layer.once('load', drop);
    setTimeout(drop, 3000);
    if (slot === 'base') { renderBaseList(); updateDateBox(); }
  }

  /* ======================================================================
     12. Mesures
     ====================================================================== */
  const M = { mode: null, pts: [], shape: null, dots: L.layerGroup().addTo(map) };
  const rad = Math.PI / 180;
  const geoArea = ll => {
    let a = 0; const n = ll.length;
    for (let i = 0; i < n; i++) { const p = ll[i], q = ll[(i + 1) % n]; a += (q.lng - p.lng) * rad * (2 + Math.sin(p.lat * rad) + Math.sin(q.lat * rad)); }
    return Math.abs(a * 6378137 * 6378137 / 2);
  };
  const fmtLen = m => m >= 1000 ? (m / 1000).toFixed(2).replace('.', ',') + ' km' : Math.round(m) + ' m';
  const fmtArea = a => a >= 1e6 ? (a / 1e6).toFixed(2).replace('.', ',') + ' km²' : (a / 1e4).toFixed(2).replace('.', ',') + ' ha';

  function measureStart(mode) {
    measureStop(true);
    M.mode = mode; M.pts = [];
    map.doubleClickZoom.disable();
    map.getContainer().style.cursor = 'crosshair';
    $('#btnDist').classList.toggle('on', mode === 'dist');
    $('#btnArea').classList.toggle('on', mode === 'area');
    $('#measureOut').textContent = 'Cliquez pour ajouter des points. Double-clic pour terminer.';
  }
  function measureStop(silent) {
    M.mode = null;
    map.doubleClickZoom.enable();
    map.getContainer().style.cursor = '';
    $('#btnDist').classList.remove('on'); $('#btnArea').classList.remove('on');
    if (!silent && !M.pts.length) $('#measureOut').textContent = 'Choisissez un outil puis cliquez sur la carte.';
  }
  function measureClear() { if (M.shape) map.removeLayer(M.shape); M.shape = null; M.dots.clearLayers(); }
  function measureUpdate() {
    if (M.shape) map.removeLayer(M.shape);
    const st = { color: '#e0a526', weight: 3, fillColor: '#e0a526', fillOpacity: .2, interactive: false };
    if (M.mode === 'area' && M.pts.length > 2) M.shape = L.polygon(M.pts, st).addTo(map);
    else M.shape = L.polyline(M.pts, st).addTo(map);
    if (M.mode === 'dist') {
      let d = 0; for (let i = 1; i < M.pts.length; i++) d += M.pts[i - 1].distanceTo(M.pts[i]);
      $('#measureOut').textContent = 'Distance : ' + fmtLen(d);
    } else {
      $('#measureOut').textContent = M.pts.length > 2 ? 'Surface : ' + fmtArea(geoArea(M.pts)) : 'Ajoutez au moins 3 points.';
    }
  }
  $('#btnDist').addEventListener('click', () => { measureClear(); measureStart('dist'); });
  $('#btnArea').addEventListener('click', () => { measureClear(); measureStart('area'); });
  $('#btnStop').addEventListener('click', () => { measureStop(); });
  map.on('dblclick', () => { if (M.mode) { M.pts.pop(); measureUpdate(); measureStop(true); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && M.mode) measureStop(); });

  /* clic sur la carte : mesure ou analyse du point le plus proche */
  map.on('click', e => {
    if (S.toolBusy) return;
    if (M.mode) {
      M.pts.push(e.latlng);
      M.dots.addLayer(L.circleMarker(e.latlng, { radius: 4, color: '#0f1b24', weight: 1, fillColor: '#e0a526', fillOpacity: 1, interactive: false }));
      measureUpdate();
      return;
    }
    selectNearest(e.latlng);
  });

  /* ======================================================================
     13. Sentinel-1 : fenêtre de configuration
     ====================================================================== */
  const dlg = $('#s1Dialog');
  function openS1() {
    const sel = $('#s1Layer'), cur = CFG.sentinelHub.layer || '';
    if (!sel.options.length) {
      (CFG.sentinelLayers || []).forEach(l => sel.add(new Option(l[1] + '  ·  ' + l[0], l[0])));
      sel.add(new Option('Autre couche (saisir l’identifiant)…', '__other'));
    }
    $('#s1Url').value = CFG.sentinelHub.url || ''; $('#s2LayerIn').value = CFG.sentinelHub.s2layer || '';
    const known = Array.prototype.some.call(sel.options, o => o.value === cur);
    sel.value = known ? cur : '__other'; $('#s1Other').value = known ? '' : cur;
    $('#s1OtherRow').hidden = sel.value !== '__other';
    if (dlg.showModal) dlg.showModal(); else toast('Votre navigateur ne gère pas cette fenêtre : renseignez sentinelHub dans js/config.js.');
  }
  $('#s1Layer').addEventListener('change', () => { $('#s1OtherRow').hidden = $('#s1Layer').value !== '__other'; });
  $('#btnS1Cfg').addEventListener('click', openS1);
  $('#s1Save').addEventListener('click', e => {
    const url = $('#s1Url').value.trim(), layer = $('#s1Layer').value === '__other' ? $('#s1Other').value.trim() : $('#s1Layer').value;
    if (!/^https?:\/\//.test(url) || !layer) { e.preventDefault(); toast('Renseignez l’adresse WMS (https://…) et le nom de la couche.'); return; }
    CFG.sentinelHub = { url: url, layer: layer, s2layer: $('#s2LayerIn').value.trim() };
    try { localStorage.setItem('sech-maroc-s1', JSON.stringify(CFG.sentinelHub)); } catch (err) { /* ignoré */ }
    setTimeout(() => { selectBase('s1'); if (S.cmpOn && $('#cmpSel').value === 's1') buildCmp('s1'); }, 0);
  });

  /* ======================================================================
     14. Outils divers
     ====================================================================== */
  function fitMaroc() {
    const wide = innerWidth >= 1100;
    map.fitBounds([[21.0, -17.1], [35.95, -1.0]], wide
      ? { paddingTopLeft: [320, 70], paddingBottomRight: [385, 215], animate: true }
      : { paddingTopLeft: [10, 80], paddingBottomRight: [10, ($('#dock') ? $('#dock').offsetHeight : 240) + 30], animate: true });
  }
  function fitBasin() {
    const wide = innerWidth >= 1100;
    map.fitBounds(BASIN_BOUNDS, wide
      ? { paddingTopLeft: [320, 70], paddingBottomRight: [385, 215], animate: true }
      : { paddingTopLeft: [10, 80], paddingBottomRight: [10, ($('#dock') ? $('#dock').offsetHeight : 240) + 30], animate: true });
  }
  $('#btnMaroc').addEventListener('click', fitMaroc);
  $('#btnBasin').addEventListener('click', fitBasin);
  $('#btnPrint').addEventListener('click', () => window.print());

  (function citySelect() {
    const sel = $('#citySel');
    GEO.CITIES.features.map(f => f.properties.name).sort((a, b) => a.localeCompare(b, 'fr')).forEach(n => sel.add(new Option(n, n)));
    sel.addEventListener('change', () => {
      const f = GEO.CITIES.features.find(x => x.properties.name === sel.value);
      if (!f) return;
      const ll = L.latLng(f.geometry.coordinates[1], f.geometry.coordinates[0]);
      map.flyTo(ll, 9, { duration: 1.2 });
      if (S.data) selectNearest(ll, f.properties.name);
    });
  })();

  $('#btnCsv').addEventListener('click', () => {
    if (!S.data) { toast('Les données ne sont pas encore chargées.'); return; }
    const id = S.idx, rows = ['date,latitude,longitude,pluie_mm,' + id];
    S.data.points.forEach(p => {
      for (let t = 0; t < S.data.N; t++) {
        const v = p.ind[id][t];
        rows.push(DR.yearOf(t) + '-' + String(DR.monthOf(t) + 1).padStart(2, '0') + ',' + p.lat + ',' + p.lon + ',' + (p.P[t] == null ? '' : p.P[t]) + ',' + (isNaN(v) ? '' : v.toFixed(2)));
      }
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'secheresse_maroc_' + id + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  });

  /* ======================================================================
     15. Chargement des données et mise en route
     ====================================================================== */
  const idxSel = $('#idxSel');
  Object.keys(INDICES).forEach(k => idxSel.add(new Option(INDICES[k].label, k)));
  idxSel.value = S.idx;
  idxSel.addEventListener('change', () => setIndex(idxSel.value));

  CFG.s2Years.forEach(y => $('#s2year').add(new Option(y, y)));
  $('#s2year').value = CFG.s2Years[CFG.s2Years.length - 2];
  $('#s2year').addEventListener('change', () => selectBase(S2_ID()));

  $('#gibsDate').max = iso(new Date());
  $('#gibsDate').value = iso(new Date(Date.now() - 5 * 864e5));
  $('#gibsSync').addEventListener('change', () => updateDated(true));
  $('#gibsDate').addEventListener('change', () => { $('#gibsSync').checked = false; updateDated(true); });

  function play(on) {
    S.playing = on;
    $('#btnPlay').textContent = on ? '❚❚' : '▶';
    $('#btnPlay').setAttribute('aria-label', on ? 'Pause' : 'Lecture');
    clearInterval(S.timer);
    if (on) {
      if (S.t < S.studyStart || S.t >= S.data.N - 1) setT(S.studyStart);
      S.timer = setInterval(() => { if (S.t >= S.data.N - 1) { play(false); return; } setT(S.t + 1); }, 450);
    }
  }
  $('#btnPlay').addEventListener('click', () => play(!S.playing));
  $('#btnPrev').addEventListener('click', () => { play(false); setT(S.t - 1); });
  $('#btnNext').addEventListener('click', () => { play(false); setT(S.t + 1); });
  slider.addEventListener('input', () => { if (S.playing) play(false); setT(+slider.value, true); });
  $('#btnDriest').addEventListener('click', () => { if (S.driest >= 0) { play(false); setT(S.driest); } });
  window.addEventListener('resize', () => { drawStripes(); });

  function ready(res) {
    const N = S.data.N;
    S.studyStart = Math.max(0, DR.idxOf(CFG.studyStart.year, CFG.studyStart.month));
    slider.max = N - 1;
    ['#slider', '#btnPlay', '#btnPrev', '#btnNext'].forEach(s => { $(s).disabled = false; });
    buildRaster(S.data.points);
    buildPoints();
    S.data.points.forEach(p => { p.inBasin = inPoly(p.lon, p.lat); });
    buildBasinRaster(S.data.points);
    S.nat = computeNat();
    buildBasinHydro();
    S.t = N - 1;
    recomputeNational();
    setT(S.t);
    const n = S.data.points.length;
    $('#loadBar').parentElement.style.display = 'none';
    $('#loadTxt').textContent = 'Pluie : NASA POWER, ' + n + ' points, jusqu’en ' + DR.label(N - 1) + '. Normale 1991–2020.' +
      (res.fromCache ? ' (copie locale)' : '');
    $('#btnRetry').textContent = 'Actualiser'; $('#btnRetry').hidden = false;
    if (res.failed > 0) toast(res.failed + ' point(s) de la grille n’ont pas pu être chargés. L’interpolation les remplace.');
  }

  /* grille nationale de 1° + points supplémentaires (0,5°) à l’intérieur du bassin, signalés par un 3e élément = 1 */
  const GRID = GEO.GRID.concat(BD.grid.filter(g => !GEO.GRID.some(h => h[0] === g[0] && h[1] === g[1])).map(g => [g[0], g[1], 1]));

  async function loadData(force) {
    $('#loading').hidden = false;
    $('#btnRetry').hidden = true;
    $('#loadBar').parentElement.style.display = '';
    $('#loadTxt').textContent = 'Chargement des pluies NASA POWER…';
    if (force) DR.clearCache();
    try {
      const res = await DR.loadAll(GRID, (d, n) => {
        $('#loadBar').style.width = (100 * d / n) + '%';
        $('#loadTxt').textContent = 'Chargement des pluies NASA POWER · ' + d + ' / ' + n + ' points';
      }, force);
      if (Object.keys(res.pts).length < GRID.length * 0.5) throw new Error('trop peu de points');
      S.data = DR.build(GRID, res.pts);
      ready(res);
    } catch (e) {
      console.error(e);
      $('#loadTxt').textContent = 'Pluies indisponibles : vérifiez la connexion Internet. Les fonds satellites restent utilisables.';
      $('#btnRetry').textContent = 'Réessayer'; $('#btnRetry').hidden = false;
      toast('Impossible de joindre NASA POWER. Vérifiez la connexion, puis cliquez sur Réessayer.');
    }
  }
  $('#btnRetry').addEventListener('click', () => loadData(true));

  buildLegend();
  buildLayerPanel();
  selectBase('clarity');
  fitBasin();
  loadData(false);

  window.__app = { BASES, STOPS, CFG, effectiveDate, hasS1, S, charts, toast, longLabel, scopeName, INDICES, DR, openS1: () => openS1(), map, setT, setIndex, selectBase, setCompare, setScope, putLayer };   // pratique pour déboguer dans la console
})();
