# PalomareSim

Reconstrucción 3D jugable de **Palomares del Río** (Sevilla), generada a partir de datos oficiales. El mapa cubre 2,4 × 2,4 km centrados en la Plaza de Andalucía; los edificios en 3D cubren de momento el centro (800 × 800 m) y se amplían según Catastro permite descargar.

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
| Huellas y plantas de los edificios, parcelas, piscinas, portales | Sede Electrónica del Catastro (INSPIRE) |
| Alturas reales de edificios y árboles | LiDAR PNOA, modelos MDSn de edificación y vegetación (IGN) |
| Relieve | MDT05 (IGN) |
| Suelo y tejados | Ortofoto PNOA máxima actualidad; vuelos 2019 y 2016 para borrar vehículos |
| Calles, nombres, plazas, equipamientos | OpenStreetMap |
| Iglesia, Ayuntamiento, Hacienda Ulloa, fuentes, Cruz de Ugena | Modelado a mano sobre huella real y fotografías |

No son reales (son verosímiles): el alzado de cada fachada, la especie de cada árbol, las farolas y bancos.

## Regenerar los datos

```bash
npm run data
```

Descarga a `data/raw_full/` lo que falte y regenera `public/data/` (pueblo completo). `npm run data:centro` genera solo el centro. Necesita Python 3 con `numpy pillow scipy shapely pyproj tifffile imagecodecs`. Catastro limita las peticiones por hora; si corta, se relanza más tarde y continúa.

## Licencias de los datos

Catastro (Dirección General del Catastro) · PNOA, MDT05 y LiDAR © Instituto Geográfico Nacional, CC-BY 4.0 (scne.es) · © OpenStreetMap contributors, ODbL.
