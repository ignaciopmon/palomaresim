#!/usr/bin/env bash
# Descarga los datos de TODO el término municipal de Palomares del Río a data/raw_muni/
# Malla de 16×16 teselas de 400 m (6,4 km de lado) centrada en la Plaza de Andalucía; solo se bajan
# las teselas que tocan el término (tiles.json, generado desde el límite municipal de OSM).
#   - PNOA actual + vuelos 2019 y 2016 (IGN, CC-BY 4.0)   - MDT05 y LiDAR MDSn (IGN)
#   - OpenStreetMap (ODbL)   - Edificios: Overture Maps (fuente IGN/Catastro), con: overturemaps download
set -u
cd "$(dirname "$0")/../data/raw_muni"
X0=757500; Y0=4131550; S=400; PX=1600; UA='Mozilla/5.0'
get(){ local k; for k in 1 2 3 4; do
    curl -sS -m 120 -A "$UA" -o "$2.$$.tmp" "$1" && [ "$(stat -c%s "$2.$$.tmp")" -gt "${3:-8000}" ] && { mv "$2.$$.tmp" "$2"; echo "ok $2"; return 0; }
    sleep $((k*4)); done; rm -f "$2.$$.tmp"; echo "FAIL $2"; return 1; }
python3 -c "import json;[print(i,j) for i,j in json.load(open('tiles.json'))]" | while read i j; do
  x1=$((X0+i*S)); y1=$((Y0+j*S)); bb="$x1,$y1,$((x1+S)),$((y1+S))"
  # reutiliza lo ya descargado para el recorte de 2,4 km (índices desplazados 5 teselas)
  oi=$((i-5)); oj=$((j-5))
  for pre in ortho ortho2019 ortho2016; do
    [ -f ${pre}_${i}_${j}.jpg ] && continue
    if [ -f ../raw_full/${pre}_${oi}_${oj}.jpg ] && [ $oi -ge 0 ] && [ $oj -ge 0 ] && [ $oi -le 5 ] && [ $oj -le 5 ]; then cp ../raw_full/${pre}_${oi}_${oj}.jpg ${pre}_${i}_${j}.jpg; continue; fi
    case $pre in
      ortho) get "https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=$bb&WIDTH=$PX&HEIGHT=$PX&FORMAT=image/jpeg" ${pre}_${i}_${j}.jpg 30000;;
      *) get "https://www.ign.es/wms/pnoa-historico?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=PNOA${pre#ortho}&STYLES=&CRS=EPSG:25829&BBOX=$bb&WIDTH=$PX&HEIGHT=$PX&FORMAT=image/jpeg" ${pre}_${i}_${j}.jpg 30000;;
    esac
  done
done
[ -f overview.jpg ] || get "https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=$X0,$Y0,$((X0+6400)),$((Y0+6400))&WIDTH=3200&HEIGHT=3200&FORMAT=image/jpeg" overview.jpg 30000
[ -f dem.tif ] || get "https://servicios.idee.es/wcs-inspire/mdt?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=Elevacion4258_5&FORMAT=image/tiff&SUBSET=Lat(37.2924,37.3533)&SUBSET=Long(-6.0959,-6.0198)" dem.tif
for c in mdsn_e025 mdsn_v025; do
  [ -f $c.tif ] || get "https://wcs-mds.idee.es/mds?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=$c&FORMAT=image/tiff&SUBSET=x(225618,232470)&SUBSET=y(4131649,4138502)" $c.tif
done
q=0; for bb in "-6.0959,37.2924,-6.0578,37.3229" "-6.0578,37.2924,-6.0198,37.3229" "-6.0959,37.3229,-6.0578,37.3533" "-6.0578,37.3229,-6.0198,37.3533"; do
  [ -f map_$q.osm ] || get "https://api.openstreetmap.org/api/0.6/map?bbox=$bb" map_$q.osm 3000; q=$((q+1)); sleep 2
done
ls | wc -l
