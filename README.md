# PalomareSim

Reconstrucción 3D jugable de **Palomares del Río** (Sevilla), generada a partir de datos oficiales. El contorno de [la zona jugable](public/data/muni.json) abarca 4,60 km² en una malla de terreno de 6,4 × 6,4 km centrada en la Plaza de Andalucía.

## Arrancar

```bash
npm install
npm run dev
```

Controles: WASD/flechas mover · Mayús correr · F entrar/salir del coche · Espacio freno de mano · H claxon · ratón cámara · M mapa · J encargos · T avanzar hora · G calidad gráfica · N sonido · R desatascar · F1 ayuda.

Cámara libre para capturas: `/?cam=x,altura,z,tx,talt,tz` (metros locales; origen en la Plaza de Andalucía, x = Este, z = Sur).

## De dónde sale cada cosa

| Elemento | Fuente |
|---|---|
| Huellas y plantas de los edificios | Centro: Sede Electrónica del Catastro (INSPIRE). Resto del término: Overture Maps (fuente Instituto Geográfico Nacional) |
| Parcelas, piscinas y portales (solo centro, de momento) | Sede Electrónica del Catastro (INSPIRE) |
| Olivares y arbolado de Las Moreras | [Inventario, límites, fuentes y reproducción](docs/vegetacion.md) |
| Alturas de edificios y árboles | LiDAR PNOA, modelos MDSn de edificación y vegetación (IGN) |
| Relieve | MDT05 (IGN) |
| Suelo y tejados | Ortofoto PNOA máxima actualidad; vuelos 2019 y 2016 para borrar vehículos |
| Calles, nombres, plazas, equipamientos | OpenStreetMap |
| Iglesia, Ayuntamiento, Hacienda Ulloa, fuentes, Cruz de Ugena | Modelado a mano sobre huella real y fotografías |
| Frentes de viviendas del casco | [Alzados por referencia catastral](src/casas.js) y fotos de fachada del Catastro. Cubiertas y patios contrastados con la ortofoto del IGN en los tramos indicados |
| Escaparates, toldos y rótulos | [Fichas del proyecto](public/data/survey), [frentes comerciales](src/storefronts.js) y [fuentes por portal de Arriaga y Coria](docs/comercios.md) |
| Polígono, portales y piscinas | [Catastro municipal y contraste con LiDAR](docs/catastro.md). 50 paños de 33 naves de Umbrete y Puebla del Río, 217 edificios con alturas diferenciadas y 916 entradas adicionales |
| Juegos de la calle Gines | [Fotografías del Ayuntamiento](https://www.palomaresdelrio.es/es/actualidad/noticias/Nuevo-Parque-Infantil-en-Palomares-del-Rio-Un-Espacio-Seguro-y-Divertido-para-los-Mas-Pequenos/) y ortofoto del IGN |

Las fotos catastrales pueden mostrar un estado anterior del edificio. Algunas son de 2010 o 2014. El juego conserva los datos del alzado y genera su textura localmente. Para consultar la foto se usa la referencia de 14 caracteres, como en [esta casa de la plaza de Colón](https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=0749503QB6304N).

La posición relativa de puertas y ventanas, los colores y las tipografías se estiman a partir de las referencias. Los frentes sin datos individuales se generan con perfiles de la zona. La especie de cada árbol, el mobiliario y los modelos de peatones y coches también se interpretan. Las matrículas son ficticias.

### Comprobar el detalle

Con el servidor local en marcha, abre estas rutas para revisar el mismo encuadre a mediodía.

| Vista | Ruta |
|---|---|
| Cocheras y terrazas de San Sebastián | `/?hora=13&cam=10.2,2.1,116.5,12.19,2.8,108.79` |
| Cubiertas y paneles solares | `/?hora=13&cam=9.4,16,112.3,9.47,6.1,101.4` |
| Portón y balaustrada de Antonio Machado | `/?hora=13&cam=23.77,1.95,-83.86,23.45,1.9,-79.17` |
| Cancela del patio de Iglesia | `/?hora=13&cam=-45.93,1.83,63.68,-43.1,1.63,68.85` |
| Dos locales en Arriaga 15 | `/?hora=13&cam=-190.1,1.92,-182.8,-196,2.09,-183.7` |
| Escalera entre Arriaga 19 y 21 | `/?hora=13&cam=-187.84,1.85,-202.36,-192.21,1.63,-203.33` |
| Las Moreras y la fuente | `/?hora=13&cam=37,58,68,35,0,64` |
| Alcorques y juegos de Las Moreras | `/?hora=13&cam=54,2.4,76,45,2,81` |
| Olivares del oeste | `/?hora=13&cam=-2341,11,408,-2401,4,375` |
| Esquina de Caja Rural | `/?hora=13&cam=-126,2.2,107,-136,2.4,115` |

Las pruebas de `node --test tests/*.test.js` verifican las referencias y las dimensiones de los elementos. Con Chromium disponible, `node tests/run.js --only arranque,geometria,simulacion,juego` comprueba también los alzados cargados, las colisiones y los accesos a parques. Para medir solo los tres recorridos en GPU se puede ejecutar `node tests/recorrido.js revision --solo-rutas`. Los resultados se guardan en `tests/out/revision.json`. Para repetir dos pasadas de las cuatro rutas comerciales y capturar los locales y escaleras, usa `node tests/recorrido.js locales --comercios`. Las cinco rutas y las 29 vistas de vegetación se ejecutan con `node tests/recorrido.js vegetacion --vegetacion --precompilar`. Con `--solo-rutas` se omiten las capturas.

## Regenerar los datos

```bash
npm run data
```

Descarga a `data/raw_muni/` lo que falte y regenera `public/data/` (término municipal completo). Los edificios de Overture se bajan con `overturemaps download --type=building -f geojson --bbox=-6.0950,37.2930,-6.0200,37.3530 -o data/raw_muni/ov_buildings.geojson`. Necesita Python 3 con `numpy pillow scipy shapely pyproj tifffile imagecodecs`. Catastro limita las peticiones por hora; si corta, se relanza más tarde y continúa.

## Licencias de los datos

Catastro (Dirección General del Catastro) · PNOA, MDT05 y LiDAR © Instituto Geográfico Nacional, CC-BY 4.0 (scne.es) · © OpenStreetMap contributors, ODbL.

## Publicar como web estática

`npm run build` genera `dist/` (≈ 116 MB, ≈ 520 ficheros): `index.html`, `assets/` (código, ≈ 1,1 MB; ≈ 0,4 MB con gzip) y `data/` (copiado tal cual de `public/data/`). La base es relativa (`base: './'` en `vite.config.js`) y los datos se piden como `data/…`, así que la misma carpeta sirve en la raíz de un dominio o en una subruta (`https://usuario.github.io/palomaresim/`). Ningún fichero pasa de 10 MB (el mayor es `data/heights.bin`, que solo se usa si falta `heights.u16` y se puede borrar de `public/data/`), así que se cumplen los límites de GitHub Pages (1 GB de sitio, 100 MB por fichero) y de Cloudflare Pages (25 MB por fichero, 20 000 ficheros).

Probar la compilación en local: `npm run build && npm run preview` (o `npx serve dist`). Medir la carga: abrir con `?perf=1` y mirar la consola (tabla por fase).

**Vercel**: *Add New → Project*, importar el repositorio de GitHub. Framework preset *Vite* (Build command `npm run build`, Output directory `dist`). No hace falta nada más; Vercel comprime con brotli/gzip los `.json`, `.js` y `.css`.

**Cloudflare Pages**: *Workers & Pages → Create → Pages → Connect to Git*, elegir el repositorio. Framework preset *Vite* (o a mano: build `npm run build`, output `dist`). Comprime con brotli automáticamente. Alternativa sin Git: `npx wrangler pages deploy dist`.

**GitHub Pages**: en el repositorio, *Settings → Pages → Source: GitHub Actions*, y añadir `.github/workflows/pages.yml`:

```yaml
name: pages
on: { push: { branches: [main] }, workflow_dispatch: {} }
permissions: { contents: read, pages: write, id-token: write }
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: { name: github-pages, url: '${{ steps.d.outputs.page_url }}' }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm ci && npm run build
      - uses: actions/upload-pages-artifact@v3
        with: { path: dist }
      - id: d
        uses: actions/deploy-pages@v4
```

GitHub Pages sirve con gzip los `.json/.js/.css`, pero fija `Cache-Control: max-age=600` para todo (no se puede cambiar).

### Qué se descarga antes de jugar

Código (≈ 0,4 MB gzip: `three` en su propio fichero, sistemas de juego en ficheros aparte), `town.json` (6,5 MB; ≈ 1,9 MB con gzip, ≈ 1,6 MB con brotli), `trees.json` (1,8 MB; 0,44 MB gzip), `heights.u16` (5 MB, binario, apenas comprime), `overview.jpg` (1,3 MB), materiales del suelo (`gmat_*.jpg`, 2,3 MB), los fichajes de calles (`survey/*.json`, 0,7 MB) y las teselas de ortofoto cercanas a la plaza. En total, unos 20 MB en la primera visita (≈ 15 MB con compresión); el resto de teselas (`ground_*`, `gcls_*`, `gtint_*`, `gwalk_*`, ≈ 90 MB) llega bajo demanda al moverse.

### Cabeceras y caché recomendadas

- `assets/*` llevan hash en el nombre: `Cache-Control: public, max-age=31536000, immutable`.
- `data/*`: `Cache-Control: public, max-age=86400` (cambian al regenerar datos, sin hash en el nombre).
- `index.html`: `Cache-Control: no-cache`.
- Compresión para `.json`, `.js`, `.css` y también `.bin`/`.u16` si el hosting lo permite (Cloudflare/Vercel deciden por tipo MIME; los binarios se sirven sin comprimir).

En Cloudflare Pages se ponen con un fichero `public/_headers`; en Vercel, con `headers` en `vercel.json`:

```
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/data/*
  Cache-Control: public, max-age=86400
```

### Requisitos estimados

- Navegador con **WebGL 2** (Chrome/Edge/Firefox recientes, Safari 15+). Sin WebGL 2 la pantalla de carga lo explica.
- Memoria: el juego usa ≈ 0,8 GB de heap JS más la memoria de la GPU; recomendable **8 GB de RAM**.
- Gráficos: integrada reciente (Intel Iris Xe / Radeon Vega) en calidad *baja*; dedicada de gama media (GTX 1050 / RX 560 o mejor) para *media*/*alta*.
- La primera vez el juego mide los fps durante unos segundos y, si no llega a 30, baja a calidad *baja* (y lo recuerda). **G** cambia de calidad en cualquier momento; `?calidad=baja|media|alta` la fuerza.
- Calidad baja: resolución interna al 80 %, sombras de 2048² sin suavizado, sin antialiasing ni postprocesado, distancia de dibujo 1,8 km (niebla más cercana), edificios con detalle hasta 340 m (en vez de 520 m) y sin relieve 3D de fachadas.
