# Datos municipales y fachadas del polígono

## Alcance

Se mantiene el recorte urbano de `muni.json`. La revisión añade un complemento a `town.json`, sin cambiar las referencias de las fichas, las misiones o los hitos. Se carga en paralelo con los árboles, antes de recortar el municipio y preparar la geometría. No hace falta conectar con el Catastro al jugar.

- **217 edificios** de Overture se desglosan en 500 cuerpos. Las partes sobre rasante de Catastro deben pertenecer a la misma finca. Su unión admite una diferencia de superficie del 0,6 % y una distancia de Hausdorff de 16 cm respecto al plano de partida. Se conservan las fichas individuales y los bloques divididos a mano. Los niveles superior e inferior deben mostrar un salto de al menos 1,5 m en el modelo de edificios del IGN. Los 468 cuerpos con muestras suficientes utilizan la mediana de la altura normalizada. Para los otros 32, el juego conserva la regla de altura por plantas de Catastro. El color y tipo de cubierta se clasifican por cuerpo con la ortofoto del proyecto.
- **916 entradas** nuevas llevan calle, número y posición de acceso. Solo se admiten registros de tipo `Entrance` con calle identificada en el mapa. Se excluyen números repetidos y puntos a menos de medio metro de los ya incluidos. Las placas visibles dependen de que haya un soporte adecuado en la fachada o el cerramiento.
- **1.543 piscinas** se suman a las 126 del inventario y se conservan otras dos áreas de natación. Se excluyen 128 coincidencias con datos previos y 15 conflictos con edificios. Las posiciones se comparten con el minimapa, la navegación de peatones y las exclusiones de arbolado. El agua se clasifica al generar el terreno, en la misma malla de 25 cm del resto de materiales. La cartografía no informa de si cada piscina está llena, vacía o tapada.

## Umbrete y Puebla del Río

[Los 33 edificios](../src/naves.js) se identifican con la parcela de la manzana 96451, las aristas exteriores del juego y las fotografías públicas. Cada registro conserva el número de parcela, el identificador de edificio y el centro, orientación y longitud de cada paño. La referencia de una nave se forma con `96451`, el número de dos cifras y `QB5394N`. Algunos ejemplos son [RioCars](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=9645137QB5394N), [Toldos Ramírez](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=9645129QB5394N) y [T&D](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=9645125QB5394N).

Las imágenes de fachada pueden mostrar otro ocupante. En ese caso prevalece la actividad identificada en las fichas del proyecto. Las proporciones de los huecos, las tipografías, el color y los interiores visibles por las puertas son interpretaciones. Se ha descartado el texto «RR» de la parcela 33 por falta de una imagen legible. Solo una de las fachadas del Centro Integral lleva la placa. Los portones abiertos muestran el interior de forma visual y no permiten entrar en el edificio. En los patios abiertos se interrumpe el muro y se mantiene el espacio de entrada libre de coches aparcados.

La ortofoto [PNOA Máxima Actualidad del IGN](https://pnoa.ign.es/web/portal/pnoa-imagen/ortofotos-pnoa-maxima-actualidad) sitúa la vegetación de la mediana y las bandas solares de las cubiertas. Las filas de paneles se delinearon sobre una ventana de 116 m en UTM 29N y se recortan contra la huella de cada nave. El detalle se integra en las mallas del edificio. Las 50 fachadas y laterales tienen un atlas independiente a 24 píxeles por metro. El atlas de los rótulos se comparte con el resto del pueblo. No se distribuyen las fotografías de los inmuebles.

En RioCars se reproducen las iniciales en vertical y el cambio de azul en las letras. En [Neumáticos Luque](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=9645135QB5394N) se utiliza el fondo ocre de la foto, con la rueda y el coche dibujados en el atlas. La línea inferior muestra la actividad de la ficha en lugar de los números de teléfono de la foto histórica. En Toldos Ramírez se conserva la combinación de rojo y azul de la ficha y se repite el nombre en la lona de la puerta izquierda.

El aparcamiento guarda las poses completas para la física y elige las instancias de dibujo por distancia y encuadre. Cada modelo usa una esfera que contiene todas sus piezas, incluidas las ruedas y los retrovisores. El filtro conserva las instancias cercanas que pueden proyectar sombra en cada actualización del mapa de sombras.

## Pistas de pádel

El nombre **Palomares Pádel Club**, la dirección de Huévar 45 y el número de pistas al aire libre se han contrastado en [Padelmesh](https://padelmesh.com/es/es/palomares-del-rio/clubs/palomares-padel-club) y [Padellands](https://padellands.com/pistas-de-padel/palomares-padel-club/). El plano del juego muestra las pistas en azul y utiliza el contorno conjunto de las parcelas para identificar el club, incluida la zona de paso.

Las [seis pistas](../src/padel.js) se sitúan en los solares 08, 09, 10, 23, 24, 25 y 26 de la manzana 95459. La planta, la sección y la pista tipo del [expediente municipal de septiembre de 2023](https://transparencia.palomaresdelrio.es/export/sites/palomaresdelrio/es/transparencia/.galleries/IND-52-/CALIFICACION-AMBIENTAL-COMPLEJO-DEPORTIVO-PISTAS-DE-PADEL-EN-CALLES-HUEVAR-DEL-ALJARAFE-Y-UMBRETE/26-09-2023-Anexo-Ambiental-Padel-CalleUmbrete_Censurado.pdf) dan las dimensiones de 20 × 10 m, los accesos, la caseta y los niveles de 48,34 y 47,54 m. Se utiliza la [ortofoto del IGN](https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&CRS=EPSG:25829&BBOX=759373,4134277,759487,4134395&WIDTH=798&HEIGHT=826&FORMAT=image/jpeg) para orientar la pista del noreste según la obra ejecutada. La posición de los postes, los materiales, la forma de las rampas y el desgaste de la arena son interpretaciones. Se han retirado 2.906 celdas que la clasificación del suelo trataba como agua dentro del recinto.

La malla y las colisiones comparten el trazado de cada fondo, de las puertas laterales y de la red. El acceso desde cada acera reserva espacio en el aparcamiento y en la colocación del mobiliario. La prueba de geometría recorre tres segmentos de diez metros por entrada. El juego incluye el recinto transitable, sin simulación de partidos.

## Medición en el equipo de desarrollo

Comparación del 12 de diciembre entre `origin/main` en `bd489c4` y la revisión local, antes del último cambio de nombre y color en el minimapa. Chromium con AMD Radeon, calidad media, 1280 × 720, a las 13 h del juego, con los sombreadores precompilados. Dos pasadas de 150 fotogramas por ruta y versión, alternando el orden en la segunda pasada. Se mide el intervalo real entre fotogramas tras calentar cada escena. El percentil 95 (P95) indica el tiempo máximo del 95 % más rápido.

| Recorrido | FPS en main | FPS locales | P95 en main (ms) | P95 local (ms) |
|---|---:|---:|---:|---:|
| Umbrete | 40,2 | 40,2 | 34,7 | 36,1 |
| Puebla del Río | 48,7 | 54,7 | 28,2 | 24,4 |
| Viviendas | 43,1 | 43,5 | 28,9 | 28,0 |
| Piscinas | 36,7 | 36,8 | 33,2 | 34,5 |
| Parque del Rosado | 41,8 | 44,4 | 29,5 | 29,2 |
| Total | 41,7 | 43,2 | 32,1 | 32,2 |

Las dos versiones tuvieron un intervalo superior a 50 ms en 1.500 fotogramas. Los triángulos por fotograma bajaron de 753.617 a 682.045 de media. El P95 de Umbrete y piscinas subió pese a reducirse la geometría. Es una medición local, con variación entre pasadas. La prueba independiente de arranque de la revisión final tardó 15,7 s en solitario y 19,2 s mientras se capturaba otra sesión. El límite de regresión sigue en 19 s.

## Reproducción

Descargas de la [Dirección General del Catastro, INSPIRE](https://www.catastro.hacienda.gob.es/webinspire/) utilizadas el 12 de diciembre de 2026. Guardar los dos ZIP municipales completos con los siguientes nombres en una carpeta de trabajo, junto a la cobertura de edificios obtenida con [fetch_muni.sh](../tools/fetch_muni.sh).

| Archivo | Fuente | SHA-256 de la descarga utilizada |
| --- | --- | --- |
| BU.zip | [Edificios, partes y piscinas](https://www.catastro.hacienda.gob.es/INSPIRE/Buildings/41/41070-PALOMARES%20DEL%20RIO/A.ES.SDGC.BU.41070.zip) | `dc504e478b4fdd064e98d642637a90a051f36f54548ca568ac9283bd85e815aa` |
| AD.zip | [Direcciones](https://www.catastro.hacienda.gob.es/INSPIRE/Addresses/41/41070-PALOMARES%20DEL%20RIO/A.ES.SDGC.AD.41070.zip) | `6da65ea64598b11ded988184b1372636056aa8bce292f0177916dc5efbe96131` |
| mdsn_e025.tif | [IGN, modelo de superficies normalizado de edificios](https://wcs-mds.idee.es/mds?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=mdsn_e025&FORMAT=image/tiff&SUBSET=x%28225618,232470%29&SUBSET=y%284131649,4138502%29) | Malla de 2,5 m |

Con Python, NumPy, Shapely 2.1, Pillow, pyproj y tifffile, desde la raíz del proyecto y después de generar los datos y las clases de suelo originales, ejecutar lo siguiente.

```sh
python tools/catastro.py data/raw_muni --suelo
node --test tests/*.test.js
node tests/run.js --only arranque,geometria,simulacion,juego
node tests/recorrido.js barrios --catastro --precompilar
```

El primer paso escribe `public/data/catastro.json`. Con `--suelo` también actualiza el índice del material en las teselas `gcls`. Conserva los bits de marcas viales y las distancias al bordillo. Si cambia el inventario de partida, volver a generar las teselas base antes de aplicar el nuevo complemento. En la prueba de GPU, `--solo-rutas` omite las capturas y conserva las dos pasadas de los cinco recorridos.
