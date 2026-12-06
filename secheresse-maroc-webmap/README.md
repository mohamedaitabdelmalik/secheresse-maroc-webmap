# Sécheresse · bassin de l’Oum Er-Rbia · webmapping

Carte web sans serveur : pluie réelle, indice de sécheresse (SPI), géométrie du bassin, barrages, périmètres irrigués, couches satellites et **séries d’images historiques** (machine à remonter le temps).
Projet du Groupe 4 : *Analyse et cartographie de la sécheresse dans le bassin de l’Oum Er-Rbia, Maroc (2000–2025)*.
Master Géomatique appliquée aux géosciences et à l’environnement, FSB Ben M’Sik, Université Hassan II de Casablanca. Encadrant : Pr. Mohammed EL HILALI.

## Machine à remonter le temps (nouveau)

Panneau « Couches », tout en haut. Trois archives d’images réelles, sans compte ni clé :

| Archive | Période | Résolution | Ce que vous voyez |
|---|---|---|---|
| **Esri World Imagery Wayback** | 2014 → aujourd’hui | haute (≈ 1 m ou mieux selon les zones) | Chaque version publiée par Esri. La liste est **filtrée sur l’endroit affiché** : seules les versions dont l’image change ici sont gardées (même principe que l’application Wayback d’Esri). Elle se met à jour quand vous déplacez la carte. |
| **Sentinel-2 sans nuages (EOX)** | 2016 → 2025 (pas de 2017) | 10 m | Une mosaïque par an. La plus lisible pour comparer d’une année à l’autre. |
| **NASA MODIS Terra (GIBS)** | 2000 → aujourd’hui | 250 m | Une image par an, au mois choisi (septembre par défaut, fin de l’été, niveau le plus bas des lacs). C’est la seule archive qui couvre toute la période d’étude 2000–2025. |

Fonctions : curseur et lecture en film, rideau avant / après avec les deux dates affichées sur la carte, option « Suivre la frise des pluies » (l’image suit le mois choisi en bas), et un menu de sites d’étude (lac d’Al Massira, Bin el Ouidane, Ahmed El Hansali, Hassan I, périmètres de Tadla). Choisir un site ouvre directement Sentinel-2 2018 contre 2024.

À dire à l’oral :

- Les dates Wayback sont des **dates de publication** Esri. La prise de vue peut être plus ancienne, de quelques mois à quelques années. Pour la date réelle, utilisez le Wayback d’Esri (livingatlas.arcgis.com/wayback).
- Une mosaïque Sentinel-2 mélange des images de plusieurs mois (surtout l’été). Elle ne donne pas le niveau d’eau d’un jour précis.
- À 250 m (MODIS), le lac d’Al Massira se voit, mais pas les parcelles. Un nuage sur l’image du 15 : changez de mois.
- Les images sont chargées en direct depuis les serveurs d’Esri, d’EOX et de la NASA : connexion Internet nécessaire, et l’image dépend de la disponibilité de ces serveurs.
- Le catalogue Wayback est lu en ligne. S’il est injoignable, une liste de secours (jusqu’en octobre 2024, `data/wayback.js`) prend le relais.
- Le Sentinel-2 2025 vient de la mosaïque EOX publiée en juin 2026.

## Ouvrir le projet

1. Connectez-vous à Internet (pluie et images satellites viennent de serveurs en ligne).
2. Double-cliquez sur `index.html`. Aucun serveur à installer.
3. Attendez environ 30 secondes : la frise charge la pluie NASA POWER (95 points). Les données restent 7 jours dans le navigateur : ouvrez la page une fois la veille de la soutenance.

## Ce qui a changé par rapport à la première version

| Avant | Maintenant |
|---|---|
| Contour du bassin : polygone schématique de 20 sommets | Contour vectorisé (376 sommets, ≈ 49 400 km² pour ≈ 48 000 km² annoncés) |
| Tadla : un rectangle indicatif | 3 périmètres irrigués réels (Tadla nord, Tadla, Tassaout) |
| Barrages : positions « indicatives » (Hassan I mal placé) | 4 barrages aux coordonnées documentées, coordonnées documentées |
| Vue et indicateurs sur tout le Maroc | Bassin par défaut (bascule « Tout le Maroc »), indice **découpé sur le contour** (maille ≈ 1 km) |
| 5 points de pluie dans le bassin | 18 points (grille densifiée à 0,5° à l’intérieur) |
| Période 2017 → | Période 2000 → (comme la présentation) |
| Onglet Projet : autre étude (pluie/NDVI Sentinel-2, H1–H3) | Onglet Projet : sujet, résultats, données et équipe de la présentation |
| Équipe et encadrant différents du PDF | Corrigés d’après la page de titre |

## Comment la géométrie a été obtenue

Sans accès aux fichiers QGIS/ABHOER, le contour est **dérivés des cartes de votre PDF** :

- **Contour** : union des cartes de la page 6 (limites ABHOER, graticule en degrés) et de la page 7 (carte géologique, graticule en degrés et minutes), chacune géoréférencée sur son graticule. La page 6 a des fuites dans le lobe nord-est, la page 7 laisse en blanc la bande « Agence » au nord-ouest : l’union corrige les deux.
- **Périmètres irrigués** : carte NDVI de la page 8, géoréférencée sur ses graticules.

Contrôles :

- les pages 6 et 7, indépendantes, se recoupent à 84 % (IoU), bords à 1–2 pixels près ;
- la côte du contour de la page 6 colle au trait de côte de référence à 0,5 km (médiane) ;
- les 3 périmètres sont entièrement dans le contour ; l’aire du contour est à 3 % de l’officiel.

**Précision attendue : environ 1 km. Ce n’est pas un jeu de données officiel.**
Pour la version finale : chargez vos couches QGIS/ArcGIS dans la section « Mes données » (shapefile .zip, GeoJSON, KML, GPX), ou remplacez le contenu de `data/basin.js`.

## Chiffres de la présentation à vérifier

- Longueur du fleuve : la diapositive 6 dit ≈ 600 km ; les sources publiques (Wikipedia, presse) donnent ≈ 550 km.
- Irrigation : la diapositive 6 dit plus de 400 000 ha ; la presse (Le360) cite plus de 335 000 ha.
- La longueur du tracé numérisé (≈ 430 km) est sous-estimée : les méandres sont lissés. Ne pas la citer.

## Structure

```
index.html          page, panneaux, onglet Projet
css/style.css       styles
data/data.js        contour du Maroc, villes, grille de 1°
data/wayback.js     liste de secours des versions Esri Wayback
data/basin.js       contour du bassin, périmètres irrigués, barrages, points de pluie du bassin
js/config.js        réglages (période 2000, vues)
js/drought.js       NASA POWER, SPI, anomalie, bilan hydrologique
js/app.js           carte et interface
js/extras.js        Mes données (SHP, GeoJSON…) et graphiques plein écran
js/vegetation.js    NDVI et NDWI (MODIS, import CSV GEE)
js/histoire.js      machine à remonter le temps (séries d’images, rideau, lecture)
docs/               aperçu de la géométrie
```

## Scénario de démonstration (5 minutes)

1. **Bassin** : la carte s’ouvre sur le contour et les barrages ; l’indice est découpé sur le bassin.
2. **Vue d’ensemble** : SPI moyen du bassin, frise 2000 → aujourd’hui, bouton « Aller au mois le plus sec ».
3. **Bilan par année hydrologique** : les années en rouge (moins de 80 % de la normale) à rapprocher du SPI-12 et du PDSI de la présentation.
4. **Lecture** ▶ puis SPI-3 contre SPI-12 (cultures pluviales, puis barrages et nappes).
5. **Machine à remonter le temps** : menu « site d’étude » → lac d’Al Massira (rideau Sentinel-2 2018 contre 2024), puis Esri Wayback pour le détail, puis MODIS en film de 2000 à aujourd’hui, avec « Suivre la frise des pluies » coché.
6. **Onglet Projet** : résultats, limites, géométrie contrôlée.

## Méthode

- Pluie mensuelle (mm) = PRECTOTCORR de NASA POWER × jours du mois. Grille de 1° sur le Maroc, plus 13 points à 0,5° dans le bassin (ils ne comptent pas dans la moyenne nationale).
- **SPI** (McKee et al., 1993) : cumul sur 1, 3, 6 ou 12 mois, loi gamma ajustée sur 1991–2020 par mois civil.
- **Anomalie %** : pluie du mois sur la normale 1991–2020, moins 1.
- Carte nationale : inverse de la distance (6 points). Carte du bassin : même méthode (5 points), mailles de ≈ 1 km, découpée sur le contour.
- Moyenne du bassin : points à l’intérieur du contour. Moyenne nationale : points à plus de 100 mm/an.
- Année hydrologique : septembre → août.

## Limites à dire à l’oral

- Pluie NASA POWER (0,5° à 1°), pas CHIRPS (réservé à Google Earth Engine) : les valeurs diffèrent un peu de la présentation, les grandes périodes sèches et humides se recoupent.
- Pas de PDSI, NDVI chiffré, GWSI ni SPEI ici : ils restent dans vos scripts GEE et vos diapositives.
- Si une image NASA est vide, la date est trop récente : choisissez une date plus ancienne.

## Correctif

- Les lignes masquées (année Sentinel-2, fond de droite du rideau) s’affichaient en permanence : corrigé dans `css/style.css`.

## Radar Sentinel-1 (Copernicus)

L'instance `maroc-radar` (Copernicus Data Space) est préconfigurée dans `js/config.js`, avec ses 9 couches (IW et EW, VV, VH, HH, HV, en dB et en linéaire). Choisissez « Sentinel-1 · radar SAR » dans les fonds de carte : l'image suit la frise (un mois de scènes). Bouton « Réglages Copernicus » pour changer de couche.
**Important :** dans le Configuration Utility, désactivez « Disable OGC requests », sinon le serveur refuse les images (la carte l'indique après quelques tuiles en erreur).

## Mes données (SHP, GeoJSON, KML, GPX)

Section « Mes données » du panneau gauche, ou glisser-déposer sur la carte : shapefile en `.zip` ou `.shp + .dbf + .prj` choisis ensemble (reprojection automatique avec le `.prj`), GeoJSON, KML, GPX. Couleur, zoom, retrait, export GeoJSON par couche ; clic sur un objet = ses attributs. Les bibliothèques shpjs et togeojson viennent de jsDelivr (réseau nécessaire).

## Graphiques en plein écran

Bouton ⤢ (ou double-clic) sur chaque graphique : fenêtre plein écran, enregistrement en PNG (titre et source inclus) ou en CSV (séparateur « ; »).

## Onglet Végétation : NDVI et NDWI

Cliquez sur la carte (ou choisissez un périmètre irrigué ou un barrage), ouvrez l'onglet « Végétation », puis « Charger NDVI et NDWI » : deux graphiques (plein écran et enregistrement PNG/CSV comme les autres).
- **Source en ligne** : service MODIS de l'ORNL DAAC, sans clé. NDVI = MOD13Q1 (250 m, 16 jours) ; NDWI = (vert − PIR)/(vert + PIR) calculé sur MOD09A1 (500 m, 8 jours). Moyenne sur ≈ 3 × 3 pixels. Période : 3, 5, 10 ans ou depuis 2000 (plus long : ≈ 10 valeurs par requête).
- **Secours GEE** : « Importer un CSV » accepte un export GEE avec colonnes `date`, `ndvi`, `ndwi` (valeurs brutes ×10 000 reconnues automatiquement).
- Limite : le service ORNL n'a pas pu être testé depuis l'environnement de développement (réseau fermé) ; le code a été validé contre une réponse simulée au format documenté.

Favicon : `favicon.svg`, `favicon-32.png`, `apple-touch-icon.png`.

## Nouveautés v6
- **Téléphone** : panneaux en feuilles du bas (bouton ✕), frise repliable (⌃/⌄), bouton « Ma position » (◎), boutons plus grands.
- **Export de zone** (panneau Couches → « Exporter une image ou une carte ») : rectangle, polygone, coordonnées, vue actuelle, bassin ou Maroc entier. Formats : PNG géoréférencé (ZIP avec .pgw/.prj pour QGIS, EPSG:3857), PNG, JPEG, carte PDF (titre, graduations, échelle, nord, légende, crédits).
- **Choisir n’importe quel mois** : sélecteurs « Aller au mois » dans la frise.
- **Nouveaux fonds** : Esri Clarity, Esri Firefly, VIIRS NOAA-20, Sentinel-2 L2A (suit le mois, nécessite la couche `s2layer` dans votre instance Copernicus) et « Mon fond satellite » (URL XYZ avec votre clé : MapTiler, Mapbox, etc.).
- L’export fonctionne avec les fonds qui autorisent le CORS (Esri, OSM, Relief, NASA, Sentinel, Carto). Un fond refusé affiche un message.

## Géologie (v6.1)
- **Relief ombré** : MNT ouvert AWS Terrain Tiles ; direction et hauteur du soleil réglables.
- **ASTER** : recherche de scènes (catalogue STAC Microsoft Planetary Computer, sans clé), choix des bandes B1 à B9, formules (`B4/B2`, `(B5+B7)/B6`…), min / max / gamma. Les adresses se règlent dans `js/config.js` (`aster`).
- **Failles** : extraction de linéaments (filtres de lignes sur 8 directions), rose des directions, export GeoJSON. Les lignes sont aussi reprises dans les exports PNG / PDF.
- Les détecteurs SWIR d’ASTER sont hors service depuis avril 2008 : pour les bandes B4 à B9, utilisez des scènes d’avant cette date.

## Nouveautés v7

| Fonction | Où | Remarque |
|---|---|---|
| **Statistiques d’une zone** | Couches → « Statistiques d’une zone », onglet **Zone** | Polygone, rectangle ou bassin : indice moyen du mois, part de la zone en sécheresse, tendance de la pluie (pente de Sen + test de Mann-Kendall), 2 graphiques, **fiche PDF d’une page**, CSV. |
| **Lien partageable** | Couches → « Partager et installer » | Vue, mois, indice, périmètre, fond, couches et zone dans l’adresse (`#v=…&t=…`). |
| **Application installable, hors ligne** | idem | `manifest.webmanifest` + `sw.js` : coque de l’application, bibliothèques et tuiles déjà vues en cache. **Demande HTTPS** (GitHub Pages, Netlify…) ; ne marche pas en ouvrant `index.html` depuis le disque. |
| **Hydrologie (MNT)** | Couches → « Hydrologie (MNT) » | Bassin versant d’un clic, réseau de drainage (seuil réglable), profil d’élévation (CSV), pente, courbure, TWI, recoupement failles × cours d’eau, et « sécheresse de ce bassin versant » (envoie le bassin à l’outil de zone). |
| **Sentinel-2 pour la minéralogie** | Géologie → « Capteur » | Rapports argiles, fer ferreux, oxydes, gossan, composite ; formules libres. Via Microsoft Planetary Computer. |
| **Densité de linéaments et rose par zone** | Géologie → 3 | Carte de chaleur (km/km²) et rose des directions d’une zone dessinée. |
| **Couche WMS / XYZ libre** | Géologie → 4 | Pour la carte géologique ou les indices miniers de votre organisme. |
| **Notes de terrain** | Couches → « Notes de terrain » | Texte, catégorie, photo, GPS ; stockées sur l’appareil ; export CSV / GeoJSON. |
| **Anomalie du NDVI** | Onglet Végétation | Écart au mois normal (période chargée). |

### Ce qui n’est pas fait (et pourquoi)
- **CHIRPS / pluie plus fine** : demande un petit serveur ou un cache, donc un hébergement actif ; NASA POWER reste la source.
- **Niveaux des barrages** : aucune série ouverte et stable en ligne, à saisir par vos soins (CSV) ; non intégrée.
- **Arabe / anglais (RTL)** : une traduction complète de l’interface est un chantier à part.
- **Humidité du sol** et **export time-lapse** : non intégrés.
- **Carte géologique du Maroc** : aucune adresse de service officielle vérifiée ; le formulaire WMS/XYZ permet de brancher la vôtre.

### Limites à connaître
- Les calculs hydrologiques se font sur le relief de la vue (≈ 1100 × 1100 pixels maximum) : zoomez sur le secteur voulu ; un bassin qui touche le bord de la vue est signalé.
- La grille de pluie est grossière (95 points) : pour une petite zone, la moyenne vient des 3 points les plus proches.
- Les tendances sont des diagnostics statistiques sur des données estimées, pas des mesures de station.
