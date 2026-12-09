#!/usr/bin/env bash
# Descarga los datos oficiales del centro de Palomares del Río a data/raw/
#  - Catastro INSPIRE (edificios + partes con nº de plantas)  EPSG:25829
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
  done; echo "FAIL $2"; return 1; }
WFS='https://ovc.catastro.meh.es/INSPIRE/wfsBU.aspx?service=wfs&version=2&request=getfeature'
for i in $(seq 0 $((N-1))); do for j in $(seq 0 $((N-1))); do
  x1=$((X0+i*S)); y1=$((Y0+j*S)); x2=$((x1+S)); y2=$((y1+S))
  [ -f bu_${i}_${j}.gml ] || get "$WFS&typenames=BU.BUILDING&bbox=$x1,$y1,$x2,$y2&srsname=EPSG::25829" bu_${i}_${j}.gml
  [ -f bp_${i}_${j}.gml ] || get "$WFS&typenames=BU.BUILDINGPART&bbox=$x1,$y1,$x2,$y2&srsname=EPSG::25829" bp_${i}_${j}.gml
  [ -f ortho_${i}_${j}.jpg ] || get "https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=$x1,$y1,$x2,$y2&WIDTH=$PX&HEIGHT=$PX&FORMAT=image/jpeg" ortho_${i}_${j}.jpg
done; done
[ -f map.osm ] || get 'https://api.openstreetmap.org/api/0.6/map?bbox=-6.075,37.308,-6.040,37.334' map.osm
