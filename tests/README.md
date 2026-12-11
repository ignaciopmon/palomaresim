# Batería de regresión

Comprueba que un cambio no empeora el juego. Cada ejecución copia `src/`, `public/`, `index.html` y
`vite.config.js` a un directorio temporal, compila ahí su propio `dist/`, lo sirve con un `vite preview` nuevo
en un puerto libre (5230+) y lo prueba con Chromium por software (un navegador a la vez). Nunca toca el `dist/`
del repositorio ni lee el árbol vivo después de copiarlo. Al acabar mata solo el `vite preview` que arrancó y
borra la copia (`--keep` la conserva).

| Comando | Grupos | Tiempo aprox. |
|---|---|---|
| `npm run test:quick` | build, arranque, geometria, simulacion | 1–2 min |
| `npm run test:full` | quick + trafico, autobus, juego | ver last.json |
| `npm run test:render` | build, render (renderer.info en 3 cámaras, media y baja), capturas (6 PNG) | lento: dibuja |

Opciones: `node tests/run.js --suite quick|full|render [--render] [--shots] [--only trafico,juego]
[--update-baseline] [--keep] [--trafico-secs 180] [--bus-secs 360]`.

Salida: una línea por prueba mientras corre, una tabla al final y `tests/out/last.json` (ignorado por git, igual
que `tests/out/shots/*.png`). Código de salida 1 si alguna prueba FALLA o la pestaña se cayó dos veces.

## Estados
- **PASA / FALLA**: número medido frente a su umbral (columna «UMBRAL»).
- **NO DISPONIBLE**: la API interna que usa la prueba ya no existe (se dice cuál); no cuenta como fallo, pero hay
  que adaptar la prueba en `tests/lib/groups.js`.
- **SIN BASE**: umbral relativo sin valor de referencia en `baseline.json`.
- **CAÍDA**: la pestaña de Chromium murió dos veces (falta de memoria en la máquina, otros navegadores), no un
  fallo del juego: repetir más tarde. Una sola caída se reintenta sola.

## Línea base y umbrales
`tests/baseline.json` guarda los valores de referencia (`values`) y, opcionalmente, umbrales por prueba (`tol`,
que sustituyen a los del código: `{"rel":0.15}`, `{"max":0}`, `{"slack":5}`…). Tipos de umbral:
absolutos (`= 0`, `≤`, `≥`), `rel` (no crecer más de X % sobre la base), `relMin` (no bajar), `band` (± X %).
Regenerar tras un cambio aceptado: `node tests/run.js --suite full --update-baseline` (y `--suite render` para
las de render). Solo se guardan los grupos que se ejecutaron.

Pruebas ruidosas (umbrales holgados, marcadas «(ruidosa)»): tiempos de compilación, carga y ms por paso (dependen
de la carga de la máquina), y en tráfico la fracción de tiempo parado, salidas de calzada y atascos (el tráfico
es aleatorio: varía mucho entre pasadas). Las de tráfico que no son ruidosas (vehículos en edificios, solapes,
fuera del término, NaN) son de cero absoluto.

## Qué cubre
1. **build**: `vite build` sin errores; tamaño de dist/, de assets y del JS principal (+15 %).
2. **arranque**: tiempo hasta `window.__game`, 0 `console.error` y 0 `pageerror`, sistemas que fallan en `init`,
   heap JS (+15 %), edificios/vías/parcelas (±15 %: detecta que el recorte al término deje de aplicarse),
   nº de sistemas.
3. **simulacion**: 900 pasos de 1/30 s (`step(dt,false)`) sin excepción, sin NaN en jugador/vehículos/peatones/
   patrullas, sin sistemas con error en `update`.
4. **trafico**: casco y Las Lomas, 3 min simulados cada una: vehículos en edificios, solapes, fuera del término
   (vías `k:'fuera'`), NaN, fracción parado, salidas de calzada, atascos > 30 s.
5. **autobus**: las líneas existen; cada bus, 6 min simulados con el jugador a bordo: paradas visitadas en orden,
   nunca dentro de un edificio ni fuera del término.
6. **juego**: choque a 60 km/h contra un muro (se para, no atraviesa, daños); atropello a 30 km/h (sin NaN, acaba
   en el suelo/herido); robo de un aparcado (acaba conduciéndolo); a pie a la Plaza de Andalucía por los peldaños
   (y ≈ 35,2) y contra el murete este (no entra).
6b. **informes** (en `full`; `tests/lib/informes.js`): lo que pidieron los primeros jugadores. Estrellas de lío
   (sin testigo no hay delito; el dueño denuncia tarde y solo marca el coche; +1 nivel al reconocerlo de cerca, una
   vez; avisos seguidos: un nivel como mucho y tiempo mínimo entre subidas; abandonar el coche despista),
   detención visible (alto, agente a pie, captura, fundido, hora, Jefatura) y huida, agentes a pie (uniforme,
   ronda, testigo con aviso al instante, se cansan), patrullas en calma (1) y refuerzos desde la Jefatura o las
   entradas, la Jefatura como base (icono del HUD, patrullas aparcadas), huella del autobús sin pisar isletas,
   tabla de daños farola/muro/aparcado a 10–100 km/h, vallas con reja (hTotal), capó/techo pisables y cámara
   (mismo giro a 60/25/12 fps, sin saltos, sensibilidad).
7. **geometria**: `counts.malColocados` de props-street, coches aparcados en edificios, `terrain.height` finito
   en ≥ 200 puntos del término, hitos con > 100 mallas, puntos de carril dentro de edificios o fuera del término.
8. **render** (`--render`): draw calls, triángulos (total y del pase de sombras, y su fracción sobre el pase
   principal), geometrías, texturas y programas en 3 cámaras fijas (+15 %), en calidad media (claves
   `render.<cámara>.*`) y baja (`render.baja.<cámara>.*`; otra lista con `--calidades baja,alta`).
9. **capturas** (`--shots`): 6 PNG en `tests/out/shots/` para mirarlas; no se comparan píxeles.

Ficheros: `run.js` (orquestador), `lib/snapshot.js` (copia, build, preview), `lib/browser.js` (Chromium, caídas),
`lib/report.js` (umbrales y tabla), `lib/groups.js` (pruebas 2–7), `lib/harness.page.js` (medidores que se
inyectan en la página), `lib/render.js` (8–9).
