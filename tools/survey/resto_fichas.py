import json
o = json.load(open('obs_base.json'))
B = {}
def F(ids, **kw):
    for i in (ids if isinstance(ids, list) else [ids]):
        B[i] = dict(kw)

# ---------------- comercios / servicios (pois de OSM + rótulos vistos) ----------------
F('OV002785', shop='repost', shopKind='otro', signColor='#ffffff', signBg='#c8282d', wall='#f1efe8', floors=1, roofEdge='peto', conf=2,
  note='t0 (ene 2025). OSM: «Estación de Servicio Beffa Ponta». Marquesina blanca con franja gris oscuro y letras blancas «repost»; tótem rojo y gris; tienda/caseta blanca de 1 planta; valla metálica gris. En 2008 era BP.')
F('OV002786', shop='Venta San Diego', shopKind='bar', conf=0,
  note='t1, u2, u3: no se llega a ver el edificio (arbolado/ángulo). Google lo rotula «Cafetería Restaurante San Diego» junto a la gasolinera. Sin datos de fachada.')
F('OV010075', shop='Cash Fresh · Horno San Tomás', shopKind='tienda', signColor='#ffffff', signBg='#3a3d40', wall='#b5654a', wallMat='ladrillo', wall2='#e8dcc0',
  floors=2, roofEdge='peto', windows='aluminio_oscuro', conf=2,
  note='t2, s184. Av. del Aljarafe 2. Edificio comercial de 2 plantas: planta baja de ladrillo rojo visto con escaparates, franja alta crema con ventanas oscuras; '
       'en el extremo este fachada blanca con banda gris oscuro y letras blancas «SAN TOMÁS» (obrador/cafetería; OSM «San tomás»); supermercado rotulado «CASH FRESH» en Google (OSM «Mas»); '
       'también un local «MAS FORMA». Mapa: 3 plantas → en realidad 2. Aparcamiento en batería delante.')
F('OV010076', shop='', conf=1, note='caseta de transformador blanca con puertas marrones junto al edificio comercial (s184)')
F('OV010115', shop='Cash Barea', shopKind='tienda', signColor='#c8332b', signBg='#ffffff', wall='#dcdcd8', wall2='#8a8e90', floors=1, roofEdge='peto', conf=3,
  fence=dict(type='reja_sobre_murete', color='#2a2a2a', baseColor='#a0a09a', h=2.0, hedge=False, gate='chapa', gateColor='#8a8e90'),
  note='t8, s118. Nave de panel liso blanco-gris con franja superior gris; gran rótulo «BAREA» en rojo sobre óvalo blanco (con «Cash»); valla negra sobre muro gris. Trasera hacia C/ Azafrán: muro de hormigón gris liso.')
F('OV010074', shop='IES Palomares', shopKind='otro', wall='#e6e6e2', wall2='#b8b8b4', floors=2, roofEdge='peto', windows='aluminio_oscuro', conf=2,
  fence=dict(type='reja_sobre_murete', color='#8a8e90', baseColor='#a0a09a', h=2.2, hedge=False, gate='chapa', gateColor='#8a8e90'),
  note='s189. Instituto de 2-3 plantas de paneles prefabricados de hormigón blanco/gris claro, caja de escalera blanca; valla de malla metálica gris sobre muro de bloque gris.')
F(['OV010053', 'OV010055', 'OV010056', 'OV010057', 'OV010058', 'OV010059', 'OV010073'], shop='CEIP Ágora', shopKind='otro', wall='#f1efe8', floors=1, roofEdge='peto', conf=2,
  fence=dict(type='reja_sobre_murete', color='#f1efe8', baseColor='#f1efe8', h=2.0, hedge=False, gate='forja', gateColor='#f1efe8'),
  note='t9 (C/ Manzanilla 19). Pabellones blancos de 1 planta con porches de chapa de colores (rojo, azul, verde, amarillo); valla de barrotes blancos sobre murete blanco; toldos en el patio.')
F('OV008923', shop='Dia', shopKind='tienda', signColor='#e2231a', signBg='#ffffff', wall='#4a4d52', floors=1, roofEdge='peto', conf=2,
  note='t3 (ago 2022). OSM «Maxi Dia». Nave de chapa gris oscuro con cartel blanco «Dia» en rojo; murete gris.')
F(['OV011718', 'OV011716'], shop='Farmacia', shopKind='farmacia', signColor='#ffffff', signBg='#2e8b3a', wall='#f1efe8', wallMat='encalado', floors=1, roofEdge='alero_teja',
  grilles='forja', conf=3,
  note='s9, t4 (Ctra. Coria 12). Edificio blanco encalado alargado de 1 planta con rejas; letrero verde «FARMACIA» y cruz verde; buzón de Correos amarillo delante. Mapa: 2 plantas en OV011718 → 1.')
F('OV013283', shop='ERG', shopKind='otro', signColor='#1f4fa0', signBg='#ffffff', wall='#f1efe8', floors=1, roofEdge='peto', conf=2,
  note='t5, v7. OSM «ERG Canges Palomares». Marquesina blanca con franja azul y logotipo rojo-azul, surtidores y tienda; cañaveral alrededor.')
F('OV013286', conf=1, note='v7: parte del área de la gasolinera ERG (tienda/lavado)')
F('OV011015', shop='Polideportivo Municipal', shopKind='otro', wall='#f1efe8', wall2='#2f62b0', floors=1, roofEdge='peto', conf=1,
  fence=dict(type='malla', color='#2f6a3a', h=2.0, hedge=False, gate='chapa', gateColor='#8a8e90'),
  note='t6, s16. Portada de bloque gris con placa y muro blanco; el pabellón es una nave blanca con franja azul tras malla verde de simple torsión; mucho arbolado.')
F('OV011020', conf=0, note='t14: gran edificio del mapa (1952 m²) en C/ Cruz del Cura; desde la calle solo se ve arbolado, malla verde y una caseta blanca')
F('OV009644', shop='Los Olmos', shopKind='otro', conf=0,
  note='t7 (Ctra. Mairena–Almensilla 53; Google: Mairena del Aljarafe). OSM: residencia «Los Olmos». Solo se ve la portada blanca encalada con verja y muro blanco; arboleda densa; el edificio no se ve.')
F('OV009524', shop='CEI Petete', shopKind='otro', wall='#f1efe8', floors=1, roofEdge='alero_teja', roof='#a8573a', conf=2,
  fence=dict(type='tapia', color='#e6c04a', h=1.8, hedge=False, gate='chapa', gateColor='#2f62b0'),
  note='t10 (C/ Guadiamar 51). Guardería en casa blanca de 1 planta con teja; tapia amarilla con paños de chapa grecada roja, verde, azul y amarilla; puerta de chapa azul; cartel ilustrado.')
F('OV009489', shop='CEI Hippo', shopKind='otro', wall='#f1efe8', floors=1, roofEdge='peto', conf=1,
  note='t11 (C/ Zafairón 128). Módulo blanco cúbico de 1 planta tras malla; no se ve rótulo.')
F('OV014044', shop='Club Deportivo Estévez Sports', shopKind='otro', wall='#f1efe8', floors=1, roofEdge='peto', conf=2,
  fence=dict(type='tapia', color='#d6c39a', h=2.0, hedge=False, gate='forja', gateColor='#2a2a2a'),
  note='t12-t13 (SE-657, Gelves). Tapia de bloque crema con pilares y verja; caseta prefabricada blanca/azul; pistas con malla y toldo verde; cipreses.')
F('OV014045', shop='', shopKind='otro', conf=1, note='caseta prefabricada del club Estévez Sports (t13)')
F('OV009017', shop='Panadería y Alimentación', shopKind='tienda', signColor='#b03030', signBg='#f4f2ec', wall='#d8b07a', wallMat='ladrillo_amarillo', floors=1,
  roofEdge='peto', door='aluminio', doorColor='#5a4030', grilles='forja', conf=3,
  note='s204 (C/ Ignacio Gómez Millán 59, esquina). Local de 1 planta de ladrillo amarillo visto con cenefa de azulejo azul; puertas de aluminio marrón con rejas de forja; '
       'rótulo en marquesina blanca con letras rojas «PANADERIA Y ALIMENTACION» en las dos caras. No está en OSM.')
F('OV008956', shop='Asador El Huerto del Portugués', shopKind='bar', wall='#d8b07a', floors=2, conf=1,
  fence=dict(type='tapia', color='#d4a08a', baseColor='#d8b07a', h=2.0, hedge=False, gate='chapa', gateColor='#8a4a3a'),
  note='s207 (C/ I. Gómez Millán 34). Google sitúa aquí el asador; no se ve rótulo. Tapia de ladrillo amarillo visto con paños rosa-salmón, gran portón de chapa marrón-rojizo; '
       'edificio de ladrillo/ocre con arcos y balaustrada en la azotea; pinos grandes.')
F('OV011347', shop='Confitería Calvo', shopKind='tienda', conf=0,
  note='u0-u1: Google sitúa «Confitería Calvo» en C/ Juan Ramón Jiménez 140, pero desde la calle solo se ve una casa de 1 planta tras tapia de ladrillo rojo con paños almagra y portón marrón; ningún rótulo (obrador doméstico).')
F('OV002586', shop='Kora Olives', shopKind='taller', signColor='#c8282d', signBg='#ffffff', wall='#b5654a', wallMat='ladrillo', wall2='#f1efe8', floors=1, conf=2,
  fence=dict(type='reja_sobre_murete', color='#3f7a4a', baseColor='#d8c49a', h=1.8, hedge=False, gate='forja', gateColor='#f1efe8'),
  note='t20 (A-8058, Coria). Fábrica de aceitunas: cuerpo de oficinas de 2 plantas de ladrillo rojo visto con ventanas recercadas en blanco y portada blanca con rótulo «kora» rojo + «Olives» verde; '
       'naves de panel blanco detrás; valla de malla verde sobre murete con pilares de bloque crema; olivos y palmeras.')
F(['OV013291', 'OV013292'], shop='Panificadora Lepanto', shopKind='taller', signColor='#ffffff', signBg='#c8282d', wall='#f1efe8', wall2='#c8282d', floors=2, roofEdge='peto', conf=3,
  note='p0, s259, p39. Nave con banda roja superior y letras blancas «PANIFICADORA LEPANTO»; fachada blanca con franjas rojas y ventanas.')
F('OV013326', shop='La Jungla', shopKind='otro', signColor='#2a2a2a', signBg='#f1efe8', wall='#d8bf7a', floors=3, windows='aluminio_oscuro', roofEdge='peto', conf=2,
  note='p3, p43 (C/ Formación 8). Edificio de 3 plantas de revoco ocre-amarillo con ventanales de aluminio azul oscuro; en el bajo salón de celebraciones infantil «LA JUNGLA» '
       '(vinilos de selva verdes y gorila) y «…PARQUE DE BOLAS». Mapa: 4 plantas → 3.')
F('OV013311', shop='Roca', shopKind='otro', signColor='#6a6a6a', signBg='#e0bf5a', wall='#e0bf5a', floors=3, roofEdge='peto', windows='aluminio_oscuro', conf=2,
  note='p12, s267. Edificio de oficinas de 3 plantas ocre-amarillo con torre cilíndrica y ventanas azul oscuro; letras grises «Roca».')
F('OV013306', shop='J.C.T.', shopKind='taller', signColor='#8a5a2a', signBg='#f0e6c8', wall='#f1efe8', floors=2, garageColor='#c8302a', conf=3,
  note='p13, s255 (C/ Tecnología 20-23). Nave de panel blanco con logotipo ovalado «J.C.T.» marrón-ocre sobre crema; portones rojos; palmeras delante.')
F('OV013307', shop='Funestre…', shopKind='taller', signColor='#3a5aa0', signBg='#f1efe8', wall='#f1efe8', floors=2, conf=1,
  note='p13, s255: nave blanca contigua con rótulo parcial «…NESTRE» (azul/gris); no legible entero.')
F('OV014366', shop='CC servicios', shopKind='taller', signColor='#8a8e90', signBg='#c8c8c4', wall='#c8c8c4', wall2='#3a6db0', floors=2, conf=2,
  note='p14 (C/ Tecnología 9). Nave de panel gris-plata con banda de ventanas azules y rótulo gris «CC servicios». OSM pone aquí «Klix» (muebles), que no vi.')
F('OV014368', shop='Tien 21 · euronics · MILAR', shopKind='tienda', signColor='#ffffff', signBg='#1f4fa0', wall='#f1efe8', floors=1, conf=3,
  note='p32 (C/ Tecnología 1). Nave de panel blanco con banda superior de rótulos: «Tien 21» (azul), «euronics» (blanco sobre azul), «MILAR» (blanco sobre negro); murete blanco con valla gris.')
F('OV014348', shop='Vulco Neumáticos y Mecánica', shopKind='taller', signColor='#ffffff', signBg='#1f2a5a', wall='#d8c49a', wall2='#1f2a5a', floors=2, conf=3,
  fence=dict(type='reja_sobre_murete', color='#2f4fa8', baseColor='#dcc8a0', h=2.0, hedge=False, gate='chapa', gateColor='#2f4fa8'),
  note='p21 (C/ Prosperidad 5). Nave con banda superior azul marino y rótulo blanco «vulco» + «NEUMÁTICOS Y MECÁNICA».')
F('OV014372', shop='Pasión Caravanas & Autocaravanas', shopKind='taller', signColor='#3a8a8a', signBg='#f1efe8', wall='#d8c49a', wall2='#8a9a9c', floors=2, conf=3,
  note='p24 (Av. de la Industria 5). Nave de bloque crema con chapa gris arriba; gran lona-rótulo «Pasión – CARAVANAS & AUTOCARAVANAS – Alquiler, Venta, Reparación» en verde agua sobre blanco; autocaravanas aparcadas.')
F('OV014371', shop='distribuciones mylar', shopKind='otro', signColor='#ffffff', signBg='#1f2a4a', wall='#1f2a4a', wall2='#d02a2a', floors=3, roofEdge='peto', conf=3,
  note='p25, s257. Edificio de oficinas de 3 plantas revestido de panel azul marino con antepechos de panel rojo; rótulo blanco «distribuciones mylar» y logo rojo circular; bajo de bloque crema. Mapa: 2 plantas → 3.')
F('OV014367', shop='BodyFit Center', shopKind='otro', signColor='#ffffff', signBg='#3a3e44', wall='#3a3e44', floors=2, conf=1,
  note='s257: edificio gris oscuro con letras blancas «…FIT» y muro cortina; Google lo rotula «BodyFit Center».')
F('OV013309', shop='Auto Cabas', shopKind='otro', signColor='#ffffff', signBg='#5a4a8a', wall='#e6e6e2', floors=4, roofEdge='peto', conf=2,
  note='p27, s266 (C/ Formación 6 / Prosperidad). Edificio de oficinas de 4 plantas de revoco blanco-gris con bandas de ventanas; bajos acristalados con vinilos «Cabas» blancos sobre morado y rótulo gris «AUTO Cabas» (concesionario).')
F('OV013316', shop='Tarragó · Kora Aluminios', shopKind='taller', signColor='#ffffff', signBg='#1f2a5a', wall='#d8c49a', wall2='#c03030', floors=2, garageColor='#c03030', conf=2,
  fence=dict(type='reja_sobre_murete', color='#c03030', baseColor='#dcc8a0', h=2.0, hedge=False, gate='forja', gateColor='#c03030'),
  note='p11 (Av. de la Industria 14). Nave de bloque crema con banda roja, puerta seccional y verja rojas; carteles de marcas y «TARRAGÓ»; cartel azul marino «KORA ALUMINIOS» sobre el murete.')
F('OV013345', shop='AND & OR', shopKind='otro', signColor='#2a4a8a', signBg='#c4c4c0', wall='#c4c4c0', floors=2, roofEdge='peto', conf=2,
  fence=dict(type='reja_sobre_murete', color='#8a8e90', baseColor='#c9c6bc', h=1.8, hedge=False, gate='forja', gateColor='#8a8e90'),
  note='p16, p20, s261, s264 (Av. de Europa 10 / C/ Suiza). Sede de panel gris claro con ventanas verticales estrechas, esquina curva, bandas de plaqueta negra; rótulo azul en lo alto y letras «AND & OR» en la entrada de vidrio con marco espejo.')
F('OV013319', shop='Oficina de Expedición', shopKind='otro', signColor='#ffffff', signBg='#6a6ab0', wall='#c8c8c4', floors=1, conf=2,
  fence=dict(type='reja_sobre_murete', color='#2f4fa8', baseColor='#e0c88a', h=2.0, hedge=False, gate='forja', gateColor='#2f4fa8'),
  note='p8, p45, s260 (C/ Artesanía 2-5). Nave larga de panel gris claro con zócalo de bloque crema y verjas azul marino; cartel «OFICINA DE EXPEDICIÓN» y logotipo rojo arriba (parcial, ilegible): almacén de distribución.')
F('OV013320', wall='#c8c8c4', floors=2, conf=1, note='misma nave/almacén que OV013319 (verjas azules, zócalo crema)')
F('OV014358', shop='Layher Infraestructuras', shopKind='otro', signColor='#ffffff', signBg='#7a8a9a', wall='#d8c49a', wall2='#7a8a9a', floors=2, conf=2,
  note='p5 (C/ Tecnología 2). Nave de bloque beige con chapa gris-azulada arriba y letras blancas «Layher» + «INFRAESTR…».')
F('OV014359', wall='#d8c49a', wall2='#3a6db0', floors=2, garageColor='#3a6db0', conf=2, note='p5: nave de bloque beige con chapa azul arriba y portones azules; sin rótulo')
F('OV014350', shop='Francisco Fernández · Red NuevoTaller', shopKind='taller', signColor='#2a2a2a', signBg='#f1efe8', wall='#efe6d2', wall2='#3a6db0', floors=2, conf=2,
  note='p5, p6 (C/ Progreso 57). Nave de bloque blanco-crema con chapa azul arriba; rótulo grande en letras negras «FRANCISCO FERNÁNDEZ» y debajo «RED NUEVOTALLER» en rojo; taller mecánico.')
F(['OV013350', 'OV013349'], shop='Alquiler y venta de autocaravanas', shopKind='taller', signColor='#2a4a9a', signBg='#3a5f8f', wall='#3a5f8f', floors=2, conf=2,
  fence=dict(type='reja_sobre_murete', color='#2f4fa8', baseColor='#d4806a', h=1.8, hedge=False, gate='forja', gateColor='#2f4fa8'),
  note='s178 (C/ Italia 84). Nave de 2 plantas de chapa azul con escaparate abajo y franja de plaqueta de ladrillo; rótulo azul desvaído «ALQUILER Y VENTA AUTOCARAVANAS» + web; verja azul, pilares rosa-salmón.')

# ---------------- singulares ----------------
F('LIDAR00020', floors=3, wall='#a8a8a0', conf=2,
  note='s263 (C/ Tecnología 7): ESTRUCTURA DE HORMIGÓN SIN TERMINAR de 2-3 plantas (pilares y forjados desnudos, esperas de hierro); mapa: 5 plantas residencial → no hay edificio acabado.')
F(['OV014336', 'OV014328'], floors=5, wall='#9a9a92', conf=2,
  note='t17, t19 (borde de la SE-660, Gelves): esqueletos de bloques de viviendas abandonados sin terminar (uno de ladrillo rojo visto, otro de hormigón gris) de 4-5 plantas con grafitis; solar con cañas delante.')
F('OV014335', floors=4, wall='#f1efe8', plinth='#e6e6e2', plinthMat='plaqueta', windows='aluminio_blanco', conf=1,
  note='t18: bloque residencial blanco de 3-4 plantas (mapa 5), ventanas de aluminio blanco, aparatos de aire; acera gris con franja roja.')
F('OV014376', wall='#f1efe8', wall2='#7a7a78', floors=5, conf=2, note='v9, s179: bloques de viviendas modernos blancos con cuerpos de plaqueta marrón-gris y terrazas; valla de barrotes/malla gris')
F('OV000701', wall='#f0eee6', wallMat='encalado', plinth='#9a3b2a', plinthMat='pintado', plinthH=1.0, floors=2, conf=1,
  note='t15, s182 (2012, término de Coria): cortijo/hacienda con fachada-tapia encalada muy larga y zócalo almagra, remates blancos en azoteas; el mapa le da 4 plantas, a la vista parece de 1-2.')
F('OV007534', wall='#b8402e', floors=1, conf=1,
  fence=dict(type='reja_sobre_murete', color='#2a2a2a', baseColor='#b8402e', h=1.6, hedge=False, gate='forja', gateColor='#2a2a2a'),
  note='s311, s312 (Av. de Coria 64 / Loma Verdejana): recinto con muro almagra de remate ondulado y celosía blanca, escalinata y cancela de forja; edificio almagra con cubierta inclinada; sin rótulo visible (posible equipamiento).')
F('OV002068', wall='#f1efe8', trim='#3d6fae', floors=2, conf=2, note='t21 (Coria): adosados blancos con recercados azules y rejas negras; el mapa da 3 plantas a la manzana (petos de azotea)')

# ---------------- discrepancias ----------------
F('LIDAR00061', missing=True, conf=1,
  note='s296 y w1 (2025-2026): campo de hierba alta con una valla publicitaria; no se ve ningún edificio en esa posición (probable falso positivo LIDAR).')

o['buildings'] = B
json.dump(o, open('obs.json', 'w'), ensure_ascii=False, indent=1)
print('fichas', len(B))
