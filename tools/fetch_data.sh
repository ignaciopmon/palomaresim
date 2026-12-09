#!/usr/bin/env bash
# Descarga los datos oficiales del centro de Palomares del Río a data/raw/
#  - Catastro INSPIRE (edificios + partes con nº de plantas, otras construcciones/piscinas,
#    parcelas catastrales y direcciones/portales)  EPSG:25829
#  - PNOA máxima actualidad (ortofoto, CC-BY 4.0 scne.es)
#  - OpenStreetMap (calles, plazas, árboles, equipamientos; ODbL)
set -u
cd "$(dirname "$0")/../data/raw"
X0=${X0:-760300}; Y0=${Y0:-4134350}; N=${N:-2}; S=${S:-400}; PX=${PX:-2000}
UA='Mozilla/5.0'
get(){ # url out
  local k; for k in 1 2 3 4 5; do
    curl -sS -m 80 -A "$UA" -o "$2.$$.tmp" "$1" && [ "$(stat -c%s "$2.$$.tmp")" -gt 2000 ] && mv "$2.$$.tmp" "$2" && echo "ok $2" && return 0
    sleep $((k*4))
  done; rm -f "$2.$$.tmp"; echo "FAIL $2"; return 1; }
# WFS del Catastro: inestable (respuestas vacías, cortes) y, si falla, devuelve un XML de
# excepción pequeño. Se valida que sea una FeatureCollection completa y sin excepción.
# Una tesela sin elementos es una FeatureCollection válida y pequeña (se acepta).
getwfs(){ # url out
  local k; for k in 1 2 3 4 5 6 7 8; do
    if curl -sS -m 60 --connect-timeout 15 -A "$UA" -o "$2.$$.tmp" "$1" \
       && grep -q '<gml:FeatureCollection\|<wfs:FeatureCollection\|<FeatureCollection' "$2.$$.tmp" \
       && tail -c 300 "$2.$$.tmp" | grep -q 'FeatureCollection>' \
       && ! grep -qi 'ExceptionReport\|ServiceException' "$2.$$.tmp"; then
      mv "$2.$$.tmp" "$2"; echo "ok $2 ($(stat -c%s "$2") bytes)"; return 0
    fi
    if [ -f "$2.$$.tmp" ] && grep -qi 'limite de peticiones' "$2.$$.tmp"; then   # HTTP 403: cupo horario por IP agotado
      rm -f "$2.$$.tmp"; echo "LIMITE $2: el Catastro ha denegado la petición (límite de peticiones por hora); reintenta más tarde"; return 2
    fi
    sleep $((k*3))
  done; rm -f "$2.$$.tmp"; echo "FAIL $2"; return 1; }
INS='https://ovc.catastro.meh.es/INSPIRE'
Q='service=wfs&version=2&request=getfeature'
WFS="$INS/wfsBU.aspx?$Q"
for i in $(seq 0 $((N-1))); do for j in $(seq 0 $((N-1))); do
  x1=$((X0+i*S)); y1=$((Y0+j*S)); x2=$((x1+S)); y2=$((y1+S))
  [ -f bu_${i}_${j}.gml ] || get "$WFS&typenames=BU.BUILDING&bbox=$x1,$y1,$x2,$y2&srsname=EPSG::25829" bu_${i}_${j}.gml
  [ -f bp_${i}_${j}.gml ] || get "$WFS&typenames=BU.BUILDINGPART&bbox=$x1,$y1,$x2,$y2&srsname=EPSG::25829" bp_${i}_${j}.gml
  BB="bbox=$x1,$y1,$x2,$y2&srsname=EPSG::25829"
  [ -f oc_${i}_${j}.gml ] || getwfs "$INS/wfsBU.aspx?$Q&typenames=BU.OTHERCONSTRUCTION&$BB" oc_${i}_${j}.gml   # piscinas
  [ -f cp_${i}_${j}.gml ] || getwfs "$INS/wfsCP.aspx?$Q&typenames=CP.CADASTRALPARCEL&$BB" cp_${i}_${j}.gml     # parcelas
  [ -f ad_${i}_${j}.gml ] || getwfs "$INS/wfsAD.aspx?$Q&typenames=AD.ADDRESS&$BB" ad_${i}_${j}.gml             # portales
  [ -f ortho_${i}_${j}.jpg ] || get "https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=$x1,$y1,$x2,$y2&WIDTH=$PX&HEIGHT=$PX&FORMAT=image/jpeg" ortho_${i}_${j}.jpg
done; done
[ -f map.osm ] || get 'https://api.openstreetmap.org/api/0.6/map?bbox=-6.075,37.308,-6.040,37.334' map.osm

# LiDAR PNOA: alturas normalizadas de edificación y vegetación (ETRS89 UTM30, malla 2.5 m)
for c in mdsn_e025 mdsn_v025; do
  [ -f $c.tif ] || get "https://wcs-mds.idee.es/mds?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=$c&FORMAT=image/tiff&SUBSET=x(228593,229495)&SUBSET=y(4134625,4135526)" $c.tif
done

# Ortofotos de otros años (para borrar vehículos del suelo por comparación entre vuelos)
for y in 2019 2016; do for i in $(seq 0 $((N-1))); do for j in $(seq 0 $((N-1))); do
  x1=$((X0+i*S)); y1=$((Y0+j*S))
  [ -f ortho${y}_${i}_${j}.jpg ] || get "https://www.ign.es/wms/pnoa-historico?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=PNOA$y&STYLES=&CRS=EPSG:25829&BBOX=$x1,$y1,$((x1+S)),$((y1+S))&WIDTH=$PX&HEIGHT=$PX&FORMAT=image/jpeg" ortho${y}_${i}_${j}.jpg
done; done; done
