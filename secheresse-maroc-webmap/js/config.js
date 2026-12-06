/* Configuration : tout ce qui se règle se trouve ici. */
window.CONFIG = {
  /* Pluie mensuelle NASA POWER (aucune clé nécessaire) */
  power: {
    url: 'https://power.larc.nasa.gov/api/temporal/monthly/point',
    parameter: 'PRECTOTCORR',          // précipitations corrigées, mm/jour
    startYear: 1991,
    refStart: 1991, refEnd: 2020,       // normale de référence, comme dans le projet GEE
    concurrency: 5,
    cacheDays: 7
  },
  /* Début de la période d’étude du projet : 2000 → 2025 (présentation du Groupe 4) */
  studyStart: { year: 2000, month: 1 },
  /* Années disponibles pour les mosaïques Sentinel-2 sans nuages (EOX ; il n’y a pas de mosaïque 2017) */
  s2Years: [2016, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025],
  /* Radar Sentinel-1 : instance Copernicus Data Space (Configuration Utility « maroc-radar »).
     Dans le Configuration Utility, « Disable OGC requests » doit être désactivé, sinon le serveur refuse les images. */
  sentinelHub: {
    url: 'https://sh.dataspace.copernicus.eu/ogc/wms/3878ead1-d83f-481b-89e4-7227055761d8',
    layer: 'IW_VV_DB'
  },
  /* Couches de l’instance : [identifiant, nom affiché] */
  sentinelLayers: [
    ['IW_VV_DB', 'IW · VV [dB gamma0]'],
    ['IW_VV', 'IW · VV [linéaire gamma0]'],
    ['IW-VV-DB-GAMMA0', 'IW · VV [dB gamma0] (variante)'],
    ['IW-VH-DB', 'IW · VH [dB gamma0]'],
    ['IW_VH', 'IW · VH [linéaire gamma0]'],
    ['EW_HH_DB', 'EW · HH [dB gamma0]'],
    ['EW_HH', 'EW · HH [linéaire gamma0]'],
    ['EW_HV_DB', 'EW · HV [dB gamma0]'],
    ['EW_HV', 'EW · HV [linéaire gamma0]']
  ],
  /* Images ASTER (archives ouvertes, sans clé) : catalogue STAC et serveur de tuiles Microsoft Planetary Computer */
  aster: {
    stac: 'https://planetarycomputer.microsoft.com/api/stac/v1',
    tiler: 'https://planetarycomputer.microsoft.com/api/data/v1',
    collection: 'aster-l1t'
  },
  /* Vue initiale */
  view: { center: [29.6, -8.6], zoom: 5 },
  basin: { center: [32.5, -7.2], zoom: 8 }
};
