# PalomareSim

Reconstrucción 3D jugable del centro real de **Palomares del Río** (Sevilla), generada a partir de datos oficiales.

## Arrancar

```bash
npm install
npm run dev
```

Controles: WASD/flechas mover · Mayús correr · F entrar/salir del coche · Espacio freno de mano · ratón cámara · M mapa · T avanzar hora.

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

Descarga a `data/raw/` lo que falte y regenera `public/data/`. Necesita Python 3 con `numpy pillow scipy shapely pyproj tifffile imagecodecs`. Catastro limita las peticiones por hora; si corta, se relanza más tarde y continúa.

## Licencias de los datos

Catastro (Dirección General del Catastro) · PNOA, MDT05 y LiDAR © Instituto Geográfico Nacional, CC-BY 4.0 (scne.es) · © OpenStreetMap contributors, ODbL.
