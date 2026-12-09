#!/usr/bin/env bash
# Descarga los datos oficiales de Palomares del Río a data/raw/  (ETRS89 UTM 29N, EPSG:25829)
#   Recorte: 2,4 × 2,4 km centrado en la Plaza de Andalucía, en N×N teselas de S metros.
#   - PNOA máxima actualidad + vuelos 2019 y 2016 (ortofoto, IGN, CC-BY 4.0)
#   - MDT05 (relieve) y LiDAR MDSn de edificación y vegetación (IGN)
#   - Catastro INSPIRE: edificios, partes, parcelas, piscinas y portales (en bloques de 1200 m)
#   - OpenStreetMap (ODbL)
# Es idempotente: solo pide lo que falta. Catastro limita las peticiones por hora: si corta, relanzar más tarde.
set -u
cd "$(dirname "$0")/../data/${RAW:-raw_full}"
X0=${X0:-759500}; Y0=${Y0:-4133550}; N=${N:-6}; S=${S:-400}; PX=${PX:-1600}
UA='Mozilla/5.0'
LIMITE=0
get(){ # url out [min_bytes]
  local k
  for k in 1 2 3 4; do
    curl -sS -m 120 -A "$UA" -o "$2.$$.tmp" "$1" || { sleep $((k*4)); continue; }
    if grep -q 'limite de peticiones' "$2.$$.tmp" 2>/dev/null; then rm -f "$2.$$.tmp"; echo "LIMITE $2 (Catastro: límite horario)"; LIMITE=1; return 2; fi
    if [ "$(stat -c%s "$2.$$.tmp")" -gt "${3:-8000}" ]; then mv "$2.$$.tmp" "$2"; echo "ok $2"; return 0; fi
    sleep $((k*4))
  done; rm -f "$2.$$.tmp"; echo "FAIL $2"; return 1; }
gml_ok(){ grep -q 'FeatureCollection' "$1" && ! grep -q 'ExceptionReport' "$1"; }

# --- IGN: ortofotos
for i in $(seq 0 $((N-1))); do for j in $(seq 0 $((N-1))); do
  x1=$((X0+i*S)); y1=$((Y0+j*S)); bb="$x1,$y1,$((x1+S)),$((y1+S))"
  [ -f ortho_${i}_${j}.jpg ] || get "https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=$bb&WIDTH=$PX&HEIGHT=$PX&FORMAT=image/jpeg" ortho_${i}_${j}.jpg 30000
  for y in 2019 2016; do
    [ -f ortho${y}_${i}_${j}.jpg ] || get "https://www.ign.es/wms/pnoa-historico?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=PNOA$y&STYLES=&CRS=EPSG:25829&BBOX=$bb&WIDTH=$PX&HEIGHT=$PX&FORMAT=image/jpeg" ortho${y}_${i}_${j}.jpg 30000
  done
done; done
# --- IGN: relieve y LiDAR (cajas con margen, calculadas para el recorte por defecto)
[ -f dem.tif ] || get "https://servicios.idee.es/wcs-inspire/mdt?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=Elevacion4258_5&FORMAT=image/tiff&SUBSET=Lat(37.3110,37.3347)&SUBSET=Long(-6.0725,-6.0432)" dem.tif
for c in mdsn_e025 mdsn_v025; do
  [ -f $c.tif ] || get "https://wcs-mds.idee.es/mds?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=$c&FORMAT=image/tiff&SUBSET=x(227744,230344)&SUBSET=y(4133775,4136375)" $c.tif
done
# --- OpenStreetMap
[ -f map.osm ] || get 'https://api.openstreetmap.org/api/0.6/map?bbox=-6.0760,37.3090,-6.0400,37.3365' map.osm
# --- Catastro (bloques de 1200 m; cada bloque < 4 km²)
B=1200; NB=$(( (N*S + B - 1) / B ))
for t in "bu:wfsBU:BU.BUILDING" "bp:wfsBU:BU.BUILDINGPART" "cp:wfsCP:CP.CADASTRALPARCEL" "oc:wfsBU:BU.OTHERCONSTRUCTION" "ad:wfsAD:AD.ADDRESS"; do
  IFS=: read pre svc tn <<< "$t"
  for i in $(seq 0 $((NB-1))); do for j in $(seq 0 $((NB-1))); do
    [ $LIMITE = 1 ] && break 3
    f=${pre}_${i}_${j}.gml; x1=$((X0+i*B)); y1=$((Y0+j*B))
    [ -f $f ] && continue
    get "https://ovc.catastro.meh.es/INSPIRE/$svc.aspx?service=wfs&version=2&request=getfeature&typenames=$tn&bbox=$x1,$y1,$((x1+B)),$((y1+B))&srsname=EPSG::25829" $f 300 && { gml_ok $f || { echo "INVALIDO $f"; mv $f $f.bad; }; }
    sleep 3
  done; done
done
ls | wc -l
