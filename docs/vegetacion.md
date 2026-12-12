# Vegetación en la zona jugable

La delimitación de [muni.json](../public/data/muni.json) corresponde al recorte urbano elegido para el juego. El límite de 4,60 km² atraviesa algunas fincas. Más allá sigue viéndose la fotografía del suelo, aunque falten árboles 3D.

## Olivares

[olivar.json](../public/data/olivar.json) complementa el inventario general de [trees.json](../public/data/trees.json). La clave de cada lote es el identificador de recinto del [SIGPAC de la Junta de Andalucía](https://www.juntadeandalucia.es/organismos/agriculturapescaaguaydesarrollorural/servicios/sigpac/visor/paginas/sigpac-descarga-informacion-geografica-shapes-provincias.html). La campaña empleada es 2026, uso OV, [recintos de Sevilla por municipios](https://www.juntadeandalucia.es/ssdigitales/festa/agriculturapescaaguaydesarrollorural/2026/sp26_REC_MUN_41.zip). Se usan las teselas de la [ortofoto PNOA del IGN](https://pnoa.ign.es/web/portal/pnoa-imagen/ortofotos-pnoa-maxima-actualidad) del proyecto y el modelo digital de superficie normalizado de vegetación PNOA LiDAR.

- Hay 2.451 centros de copa en 24 recintos. El SIGPAC delimita el cultivo. La posición de cada copa procede del análisis de la ortofoto a 25 cm por píxel.
- 2.364 tienen una lectura de altura compatible en la celda LiDAR o su entorno. Las 87 restantes exigen contraste en la ortofoto y dos vecinos alineados. Se guardan con altura cero, por lo que su altura en pantalla queda estimada.
- Cada registro guarda `[x,z,radio,altura,perfil]` en metros locales y el código de tono, elongación y eje de [canopy.py](../tools/canopy.py). Las coordenadas usan ETRS89 / UTM 29N y el origen de town.json. El eje Z crece hacia el sur.
- Se sustituyen 1.156 detecciones antiguas por coordenada. Se descartan candidatos cercanos entre sí y se conservan árboles altos en linderos. El juego comprueba caminos, edificios, instalaciones y otros obstáculos antes de colocar cada árbol. Con el mapa actual quedan 2.448 de las 2.451 copas nuevas.
- El [encuadre de control al oeste](https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=758246.5,4134323,758371.5,4134417&WIDTH=500&HEIGHT=376&FORMAT=image/jpeg) mide 125 × 94 m y contiene 156 centros nuevos dentro de la parte jugable. La alineación procede de los contrastes de cada copa. No se completa con una cuadrícula.

Los vuelos se hicieron en fechas diferentes. Las sombras, copas contiguas y árboles jóvenes pueden ocasionar omisiones, fusiones y falsos positivos. Una copa proyectada desde arriba tampoco sitúa con precisión topográfica la base del tronco. La forma de las ramas y las hojas procede de modelos compartidos.

### Reproducción

Conservar el contorno urbano del proyecto, las teselas originales de suelo y los JSON de terreno y árboles. Extraer `sp26_REC_41070.shp` y los ficheros asociados del municipio de Palomares del Río. El ráster en UTM 30N es el MDSnV de 2,5 m de [fetch_muni.sh](../tools/fetch_muni.sh). Desde la raíz del proyecto y en un entorno de Python con las dependencias instaladas se puede regenerar el complemento.

```sh
python -m pip install numpy scipy pillow pyproj "shapely>=2.1" "pyshp>=3" tifffile imagecodecs
python tools/olivar.py data/raw_muni/sp26_REC_41070.shp --raster data/raw_muni/mdsn_v025.tif
```

El análisis se ejecuta fuera del juego. `PS_OUT` permite cambiar el directorio de datos y `PS_RAW` el de datos en bruto. El navegador solo necesita el JSON generado. Si no está disponible, utiliza el arbolado general.

## Parque de Las Moreras

Comparación de la [ortofoto actual del IGN](https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=760681,4134646,760789,4134722&WIDTH=864&HEIGHT=608&FORMAT=image/jpeg) y el [vuelo de 2022](https://www.ign.es/wms/pnoa-historico?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=PNOA2022&STYLES=&CRS=EPSG:25829&BBOX=760681,4134646,760789,4134722&WIDTH=864&HEIGHT=608&FORMAT=image/jpeg). El [detalle de la zona infantil](https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=760725.5,4134658,760757.5,4134676&WIDTH=768&HEIGHT=432&FORMAT=image/jpeg) y [el mismo encuadre en 2022](https://www.ign.es/wms/pnoa-historico?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=PNOA2022&STYLES=&CRS=EPSG:25829&BBOX=760725.5,4134658,760757.5,4134676&WIDTH=768&HEIGHT=432&FORMAT=image/jpeg) permiten distinguir los dos alcorques y la proyección desplazada de los penachos. La [referencia local del ombú](https://palomaressemueve.blogspot.com/2013/05/ombu-parque-moreras-palomares.html) ayuda a interpretar el tronco y la forma de la base.

El [inventario del parque](../src/moreras.js) sitúa 25 árboles y, aparte, el ombú. Las especies de hoja ancha, los radios y la separación de algunas copas se interpretan a partir de su silueta y la lectura de altura próxima. El pavimento y los juegos se dibujan en el mismo sistema local. Los dibujos, tonos y dimensiones de los aparatos son interpretaciones de la imagen aérea.

El ombú y la fuente tienen un perímetro físico propio. Los árboles de sustitución de las rotondas y el cementerio se excluyen antes de crear las mallas y los obstáculos genéricos. Se aplica el mismo criterio al polideportivo y a las detecciones confundidas con torres.

## Comprobaciones

```sh
node --test tests/olivar.test.js
node tests/run.js --only arranque,geometria,simulacion,juego
node tests/recorrido.js vegetacion --vegetacion --precompilar
```

El último comando usa 29 vistas y dos pasadas de 150 fotogramas por cada una de cinco rutas, en calidad media a 1280 × 720. Las capturas y los intervalos reales se guardan en `tests/out`. En celdas densas del olivar, los árboles cercanos conservan el follaje detallado y los lejanos comparten otra malla. En las demás celdas la distancia al tronco más cercano de cada grupo decide si se puede ahorrar el detalle de las hojas.
