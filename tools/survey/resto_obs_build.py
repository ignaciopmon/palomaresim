# Construye obs.json (zonas, perfiles, calles, fichas) a partir de lo anotado en notes.txt
import json
W = '#f1efe8'      # blanco encalado / pintura blanca
CREMA = '#ecd9b0'
ALMAGRA = '#b8473d'
OCRE = '#e0b860'
SALMON = '#d48a6c'
LROJO = '#b5654a'   # ladrillo rojo visto
LAMAR = '#d8b07a'   # ladrillo amarillo/beis visto
ANTR = '#3e4246'    # antracita
VERDE = '#2f4a3a'   # chapa verde oscuro
MARRON = '#4a3a30'
NEGRO = '#2a2a2a'
GRISC = '#c9c6bc'
TEJA = '#a8573a'
TEJA2 = '#8e5a44'
BLOQ = '#e2d6bc'    # bloque split crema

zones = {}
profiles = {}
streets = {}
buildings = {}

def Z(k, name, kind, seen, note):
    zones[k] = dict(name=name, kind=kind, seen=seen, note=note)

# ---------------------------------------------------------------- flores
Z('flores', 'Urbanización de las calles de flores (Isla, Amapolas, Pensamientos, Rosas, Lirios…)', 'chalets', 24,
  'Parcelación antigua de chalets y casas de 1 planta (algunas de 2) muy heterogénea, con mucha vegetación: setos de ciprés altos, pinos y palmeras. '
  'Las casas son casi siempre blancas encaladas con tejado de teja árabe; lo que domina la calle son las tapias, cada una distinta: ladrillo amarillo o rojo visto con celosía, tapia blanca lisa, cañizo o chapa verde. '
  'Calles asfaltadas estrechas con acera gris corta y faroles clásicos negros; algún solar vacío en los bordes.')
profiles['flores'] = dict(
    n=20, uniform=False,
    wall=[[W, 12], [CREMA, 2], [SALMON, 1], [ALMAGRA, 1], [OCRE, 1], [LAMAR, 1]],
    wall2=[[OCRE, 2], [TEJA, 1], [None, 6]],
    wallMat=[['encalado', 10], ['pintura', 5], ['ladrillo_amarillo', 1], ['ladrillo', 1]],
    plinth=[[None, 6], ['#d9a240', 1], ['#9e8f7a', 1]], plinthMat=[['pintado', 3], ['piedra', 1]], plinthH=0.5,
    trim=[[None, 6], [OCRE, 2], [TEJA, 1]],
    floors=[[1, 8], [2, 2]],
    door=[['madera', 4], ['metal', 3], ['aluminio', 2]], doorColor=[['#5a3f2c', 3], [VERDE, 2], [W, 1]],
    garage=0.3, garageColor=[[VERDE, 2], ['#8a8e90', 2], [W, 1]],
    windows=[['aluminio_blanco', 5], ['madera', 3], ['aluminio_oscuro', 1]],
    shutters=[['persiana', 4], ['ninguna', 4], ['contraventana', 1]], shutterColor=[[W, 3], [VERDE, 1]],
    grilles=[['forja', 6], ['plana', 2], ['ninguna', 2]],
    balcony=[['ninguno', 8], ['obra', 1], ['forja', 1]],
    roofEdge=[['alero_teja', 9], ['peto', 1]], roof=[[TEJA, 6], [TEJA2, 4]], porch=0.35,
    fence=dict(type=[['tapia', 8], ['reja_sobre_murete', 6], ['seto', 4], ['malla', 1]],
               color=[[W, 6], [LAMAR, 3], [LROJO, 2], ['#d8b070', 1], [VERDE, 2], ['#7a5a3a', 1], ['#b9ab95', 1]],
               baseColor=[[LAMAR, 3], [LROJO, 2], [W, 2], ['#9e8f7a', 1]], h=1.9, hedge=0.55,
               gate=[['chapa', 7], ['forja', 3], ['madera', 1]], gateColor=[[VERDE, 5], ['#5a3f2c', 2], ['#2a3a5a', 1], [W, 1]]),
    garden=[['arbolado', 6], ['cesped', 2], ['tierra', 2]],
    note='s0-s23: muestra de 20 parcelas. Tapias de ladrillo amarillo visto con celosía de hormigón o de ladrillo calado y pilares rematados, '
         'tapias blancas lisas de 2 m (a veces sobre zócalo de mampostería), muretes de ladrillo rojo en espiga con seto de ciprés encima, cañizo/estacas; '
         'cancelas casi siempre de chapa verde oscuro. Alguna casa almagra o salmón y algún chalet de 2 plantas con porche de arcos.')
profiles['flores/Calle Isla'] = dict(n=4, uniform=False, wall=[[W, 3], [CREMA, 1]], floors=[[1, 3], [2, 1]],
    fence=dict(type=[['tapia', 2], ['seto', 2], ['malla', 1]], color=[[LAMAR, 2], [W, 2], [VERDE, 1]], h=2.0, hedge=0.7,
               gate=[['chapa', 2], ['forja', 1]], gateColor=[[VERDE, 2], ['#5a3f2c', 1]]),
    garden=[['arbolado', 3]], note='Calle Isla (eje largo): setos densos, tapia de ladrillo amarillo de 2 m con pilastras; en el extremo oeste solares vacíos (s19).')
streets['Calle Isla'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=1.2, trees='árboles de parcela que vuelcan a la calle', lamps='farol_clasico', parking='línea',
    note='calle estrecha; aceras cortas; tramo oeste con solares')
streets['Avenida de los Pensamientos'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=1.5, trees='ninguno', lamps='farol_clasico', parking='línea', note='')
streets['Avenida de las Rosas'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=1.5, trees='ninguno', lamps='farol_clasico', parking='línea', note='tapias blancas con albardilla de teja y muretes de ladrillo en espiga con seto')
streets['Carretera de Coria'] = dict(pavement='asfalto', sidewalk='baldosa_roja', sidewalkW=2.0, trees='algún árbol suelto; cuneta de tierra con pirules al sur', lamps='farola_alta', parking='ninguno',
    note='frente a la zona de flores, farmacia y descampados; al sur (zona aves) es carretera sin acera con cuneta')

# ---------------------------------------------------------------- poetas
Z('poetas', 'Calles de poetas (Hermanos Machado, Juan Ramón Jiménez, Vicente Aleixandre, Lorca, Bécquer…)', 'chalets', 16,
  'Parcelación antigua de casas de 1 planta encaladas, con tejado de teja árabe y porches, tras tapias encaladas o de ladrillo visto; mucha vegetación y setos. '
  'Muy parecida a la zona de flores pero con más casas bajas tradicionales y tapias blancas encaladas con cancelas de chapa verde o marrón.')
profiles['poetas'] = dict(
    n=14, uniform=False,
    wall=[[W, 12], [CREMA, 2], ['#b7b7b2', 1]], wall2=[[OCRE, 1], [None, 6]],
    wallMat=[['encalado', 12], ['pintura', 2], ['ladrillo', 1]],
    plinth=[[None, 4], ['#9a6a4a', 1], [OCRE, 1]], plinthMat=[['azulejo', 1], ['pintado', 2]], plinthH=0.6,
    trim=[[None, 5], [OCRE, 2], [TEJA, 1]],
    floors=[[1, 12], [2, 2]],
    door=[['madera', 4], ['metal', 3]], doorColor=[['#5a3f2c', 3], [VERDE, 2]],
    garage=0.25, garageColor=[['#7a5a3a', 2], [VERDE, 1], [ANTR, 1]],
    windows=[['aluminio_blanco', 4], ['madera', 3]], shutters=[['persiana', 3], ['ninguna', 3]], shutterColor=[[W, 2]],
    grilles=[['forja', 7], ['ninguna', 1]], balcony=[['ninguno', 9]],
    roofEdge=[['alero_teja', 10]], roof=[[TEJA, 6], [TEJA2, 4]], porch=0.5,
    fence=dict(type=[['tapia', 8], ['reja_sobre_murete', 4], ['seto', 3]],
               color=[[W, 8], [LROJO, 2], [LAMAR, 2], ['#dcb45a', 1], ['#8faa8a', 1], ['#7a5a3a', 1]],
               baseColor=[[W, 2], [LROJO, 2], [LAMAR, 2]], h=1.8, hedge=0.5,
               gate=[['chapa', 7], ['forja', 2], ['madera', 1]], gateColor=[[VERDE, 4], ['#5a3f2c', 4], [ANTR, 1]]),
    garden=[['arbolado', 5], ['tierra', 2]],
    note='s134-s149: tapias encaladas blancas de 1,5-2 m (a veces con seto de ciprés recortado encima), muretes de ladrillo rojo/amarillo visto con celosía calada de ladrillo o bloque blanco; '
         'casas de 1 planta encaladas con porche de arcos de ladrillo, zócalo de azulejo marrón en las más viejas, tejado de teja árabe.')

# ---------------------------------------------------------------- estrellas
Z('estrellas', 'Calles de las estrellas (Osa Mayor, Cruz del Sur, Vía Láctea, Estrella Polar, Aurora Boreal…)', 'chalets', 18,
  'Parcelación de chalets de 1 planta (algunos de 2) en parcelas grandes con mucho arbolado, al sur de la zona de flores junto a la carretera de Coria. '
  'Casas blancas o en tonos ocre con tejado de teja; tapias variadas de ladrillo visto (amarillo o rojo) con celosía o reja, tapias blancas lisas y setos de ciprés. '
  'No vi rótulo de urbanización en Google.')
profiles['estrellas'] = dict(
    n=16, uniform=False,
    wall=[[W, 10], ['#d8a640', 2], [CREMA, 2], ['#d9c3a0', 1]], wall2=[[None, 5], [OCRE, 1]],
    wallMat=[['encalado', 7], ['pintura', 5], ['ladrillo_amarillo', 1]],
    plinth=[[None, 5], [LROJO, 1]], plinthMat=[['ladrillo', 1]], plinthH=0.5,
    trim=[[None, 5], [OCRE, 2]],
    floors=[[1, 11], [2, 4]],
    door=[['madera', 3], ['metal', 3]], doorColor=[['#5a3f2c', 2], ['#2f6a3a', 2], [ANTR, 1]],
    garage=0.3, garageColor=[[ANTR, 2], ['#2f8a8a', 1], ['#9a3a32', 1]],
    windows=[['aluminio_blanco', 4], ['madera', 2], ['pvc', 1]], shutters=[['persiana', 3], ['contraventana', 1], ['ninguna', 2]], shutterColor=[[W, 2], ['#2f6a3a', 1]],
    grilles=[['forja', 6], ['ninguna', 2]], balcony=[['ninguno', 8], ['forja', 1]],
    roofEdge=[['alero_teja', 10]], roof=[[TEJA, 6], [TEJA2, 4]], porch=0.4,
    fence=dict(type=[['reja_sobre_murete', 6], ['tapia', 7], ['seto', 3]],
               color=[[W, 5], [LAMAR, 4], ['#9a3a32', 2], [NEGRO, 2], ['#2f5a3a', 2], ['#7a5a3a', 1]],
               baseColor=[[LAMAR, 4], [LROJO, 2], ['#e3d3aa', 2], [W, 1]], h=1.8, hedge=0.45,
               gate=[['chapa', 6], ['forja', 3], ['madera', 1]], gateColor=[[ANTR, 3], ['#9a3a32', 2], ['#2f5a3a', 2], ['#5a3f2c', 1]]),
    garden=[['arbolado', 6], ['cesped', 1], ['tierra', 1]],
    note='s96-s113: murete de ladrillo amarillo (a veces en espiga) con reja negra o celosía de ladrillo terracota; tapias almagra/burdeos con puertas del mismo color; '
         'tapias blancas de 2 m; tapias de bloque crema o arena con remate de teja; empalizadas de madera.')
streets['Calle Cruz del Sur'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=1.2, trees='árboles grandes de parcela', lamps='farol_clasico', parking='línea', note='tendido eléctrico en postes de madera')
streets['Calle Osa Mayor'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=1.2, trees='pinos y árboles de parcela', lamps='farol_clasico', parking='línea', note='postes de madera con cables')

# ---------------------------------------------------------------- aves
Z('aves', 'Calles de aves (Colibrí, Alondra, Ruiseñor, Mirlo) junto a la carretera de Coria', 'chalets', 10,
  'Pequeña parcelación de chalets de 1 planta en el triángulo entre la carretera de Coria y Cruz del Sur. '
  'Tapias de ladrillo amarillo visto con reja o cañizo, tapias blancas, setos altos; casas blancas con tejado de teja; algunas cocheras con pérgola metálica.')
profiles['aves'] = dict(
    n=9, uniform=False,
    wall=[[W, 7], [CREMA, 2]], wallMat=[['encalado', 5], ['pintura', 4]],
    floors=[[1, 8], [2, 1]], roofEdge=[['alero_teja', 8]], roof=[[TEJA, 5], [TEJA2, 3]], porch=0.3,
    windows=[['aluminio_blanco', 3], ['madera', 1]], grilles=[['forja', 4], ['ninguna', 1]], shutters=[['persiana', 3], ['ninguna', 1]],
    door=[['madera', 2], ['metal', 2]], doorColor=[['#5a3f2c', 2], [ANTR, 1]], garage=0.35, garageColor=[['#8a6a60', 1], ['#8a8e90', 1]],
    fence=dict(type=[['reja_sobre_murete', 4], ['tapia', 4], ['seto', 2]],
               color=[[LAMAR, 3], [W, 3], [NEGRO, 1], ['#7a5a3a', 1], ['#e0d2b0', 1], ['#d6b48a', 1]],
               baseColor=[[LAMAR, 3], [W, 1], ['#5a4a40', 1]], h=1.8, hedge=0.5,
               gate=[['chapa', 4], ['forja', 2]], gateColor=[['#8a6a60', 1], ['#8a8e90', 1], [NEGRO, 2]]),
    garden=[['arbolado', 4], ['tierra', 1]],
    note='s222-s231; algún aplacado de pizarra/piedra marrón en tapias nuevas; empalizada de PVC blanca sobre tapia; cuneta con pirules en la carretera.')

# ---------------------------------------------------------------- haciendas
Z('haciendas', 'Calles Hacienda Santa María / de Regla / San Rafael, Laurel, Pimienta, Azafrán, Canela', 'mixto', 20,
  'Zona mixta al oeste: los ensanches nuevos (Hacienda de Regla, Hacienda Santa María, Laurel, Canela, Las Canelas) son viviendas modernas blancas de 1-2 plantas con cubierta plana, '
  'carpintería antracita y tapia blanca baja con lamas horizontales o verticales gris antracita; quedan pareados más antiguos almagra/rosa con teja y, en Pimienta y Azafrán, '
  'casas viejas de parcela con tapias de bloque blanco o ladrillo amarillo. Algunas parcelas en obra y solares.')
profiles['haciendas'] = dict(
    n=18, uniform=False,
    wall=[[W, 12], [ALMAGRA, 2], ['#d0605a', 1], [OCRE, 1], [CREMA, 1]],
    wallMat=[['pintura', 12], ['encalado', 3], ['monocapa', 2]],
    plinth=[[None, 8], ['#c9c6bc', 1]], plinthMat=[['pintado', 1]], plinthH=0.3,
    trim=[[None, 8], [ALMAGRA, 1]],
    floors=[[2, 10], [1, 7]],
    door=[['aluminio', 6], ['metal', 3], ['madera', 1]], doorColor=[[ANTR, 7], ['#5a3f2c', 1], [W, 1]],
    garage=0.45, garageColor=[[ANTR, 6], [W, 1]],
    windows=[['aluminio_oscuro', 7], ['aluminio_blanco', 4]], shutters=[['ninguna', 6], ['persiana', 4]], shutterColor=[[ANTR, 3], [W, 2]],
    grilles=[['ninguna', 7], ['plana', 2], ['forja', 2]], balcony=[['ninguno', 6], ['vidrio', 3], ['obra', 1]],
    roofEdge=[['peto', 9], ['alero_teja', 6]], roof=[[TEJA, 4], ['#bdbdb5', 4]], porch=0.15,
    fence=dict(type=[['reja_sobre_murete', 9], ['tapia', 6], ['seto', 2]],
               color=[[ANTR, 8], [W, 6], ['#8a8e90', 2], ['#c9805c', 1], [LAMAR, 1]],
               baseColor=[[W, 9], [GRISC, 1]], h=1.8, hedge=0.25,
               gate=[['chapa', 9], ['madera', 1]], gateColor=[[ANTR, 8], ['#a83a2e', 1], [W, 1]]),
    garden=[['pavimento', 4], ['cesped', 2], ['tierra', 2], ['arbolado', 2]],
    note='s114-s133: el patrón más repetido (Hacienda de Regla, Hacienda Sta. María, Laurel, Canela, Las Canelas) es tapia blanca de ~1,2 m con lamas antracita encima hasta 1,8 m '
         'y puerta antracita; casas blancas modernas de volúmenes con barandilla de vidrio. Naranjos jóvenes en aceras grises anchas.')
profiles['haciendas/Calle Pimienta'] = dict(n=3, uniform=False, wall=[[W, 3]], floors=[[1, 3]], roofEdge=[['alero_teja', 3]], roof=[[TEJA, 2]], trim=[[ALMAGRA, 1], [None, 2]],
    fence=dict(type=[['tapia', 1], ['reja_sobre_murete', 1], ['seto', 1]], color=[['#a83a2e', 1], [LAMAR, 1], ['#bfbfbf', 1]], baseColor=[[LAMAR, 1]], h=1.8, hedge=0.4,
               gate=[['chapa', 2], ['madera', 1]], gateColor=[['#a83a2e', 1], ['#7a6a5a', 1]]),
    note='casas viejas de 1 planta encaladas con cornisa almagra; murete de ladrillo amarillo con chapa roja; sin acera en tramos')
profiles['haciendas/Calle Azafrán'] = dict(n=4, uniform=False, wall=[[W, 2]], floors=[[1, 2]],
    fence=dict(type=[['tapia', 4]], color=[[W, 3], ['#cfcfcb', 1]], h=2.0, hedge=0.3, gate=[['madera', 1], ['chapa', 1]], gateColor=[['#5a3f2c', 1], [ANTR, 1]]),
    note='tapias de bloque blanco pintado de 2 m con pilastras; muro gris liso de la trasera del Cash Barea')
profiles['haciendas/Calle Hacienda de San Rafael'] = dict(n=2, uniform=False, wall=[[ALMAGRA, 1], ['#d9a29a', 1]], floors=[[2, 2]], roofEdge=[['alero_teja', 2]],
    fence=dict(type=[['tapia', 2]], color=[['#d0605a', 2]], h=1.2, hedge=0.8, gate=[['chapa', 2]], gateColor=[[VERDE, 2]]),
    note='pareados almagra y rosa con tapia rosa-almagra baja y seto')
streets['Calle Hacienda de Regla'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=2.5, trees='naranjos jóvenes en alcorque', lamps='farol_clasico', parking='línea', note='urbanización reciente; solares y obras')
streets['Calle Laurel'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=2.0, trees='alguno suelto', lamps='farol_clasico', parking='línea', note='')
streets['Calle Pimienta'] = dict(pavement='asfalto', sidewalk='ninguna', sidewalkW=0, trees='vegetación de parcela', lamps='farol_clasico', parking='ninguno', note='calle vieja sin acera en tramos')

# ---------------------------------------------------------------- olivas
Z('olivas', 'Calles Gordal, Verdial y Manzanilla (oeste, junto al CEIP Ágora)', 'pareados', 10,
  'Promoción de viviendas pareadas de 2 plantas muy repetitivas, en dos modelos: uno de cubierta plana con terrazas, pintado almagra con bandas horizontales crema/blancas y barandillas negras; '
  'y otro crema-amarillo pálido con tejado de teja, contraventanas verdes y esquinas de piedra. Tapia baja de bloque crema o blanco con celosía/lamas encima, seto. '
  'Calles rectas con acera gris; olivar y solares en los bordes. Varias calles interiores sin Street View.')
profiles['olivas'] = dict(
    n=7, uniform=False,
    wall=[[ALMAGRA, 4], ['#ecd6a4', 4], [W, 1]], wall2=[['#efe4cc', 4], [None, 4]],
    wallMat=[['pintura', 8]], plinth=[[None, 3], ['#9e8f7a', 1]], plinthMat=[['piedra', 1]], plinthH=0.4,
    trim=[['#efe4cc', 4], [None, 3]],
    floors=[[2, 8]],
    door=[['aluminio', 3], ['madera', 2]], doorColor=[['#5a3f2c', 2], [VERDE, 2]], garage=0.4, garageColor=[['#5a3f2c', 1], [VERDE, 1]],
    windows=[['aluminio_blanco', 5], ['madera', 2]], shutters=[['persiana', 4], ['contraventana', 3]], shutterColor=[[W, 2], ['#3f5a44', 3]],
    grilles=[['ninguna', 4], ['plana', 2]], balcony=[['obra', 4], ['forja', 3]],
    roofEdge=[['peto', 4], ['alero_teja', 4]], roof=[[TEJA, 4]], porch=0.2,
    fence=dict(type=[['reja_sobre_murete', 7], ['seto', 1]], color=[['#7a5a3a', 3], [NEGRO, 2], ['#3f5a44', 2]],
               baseColor=[['#d9cfb8', 4], [W, 3]], h=1.8, hedge=0.4,
               gate=[['chapa', 6]], gateColor=[['#7a5a3a', 2], [NEGRO, 2], ['#3f5a44', 2]]),
    garden=[['cesped', 3], ['pavimento', 2], ['arbolado', 2]],
    note='s162-s170. Modelo A (Manzanilla, Verdial 63, Gordal 52): almagra #c05442 con antepechos corridos crema, azotea con pérgola, toldos rayados rojo-blanco. '
         'Modelo B (Verdial 37, Gordal 54): crema #ecd8b0, teja, contraventanas verde oscuro, pérgola de cochera; tapia blanca/crema con rejilla verde o negra.')

# ---------------------------------------------------------------- aljarafe_oeste
Z('aljarafe_oeste', 'Av. del Aljarafe oeste: Cash Fresh/San Tomás, Cash Barea e IES Palomares', 'mixto', 6,
  'Pequeño grupo de equipamientos y comercios grandes al final de la Av. del Aljarafe: edificio comercial de ladrillo rojo y crema (supermercado Cash Fresh, obrador San Tomás), '
  'la nave del Cash Barea y el IES Palomares. Fichas individuales en buildings.')
profiles['aljarafe_oeste'] = dict(n=3, uniform=False, wall=[[LROJO, 1], ['#dcdcd8', 1], [W, 1]], floors=[[2, 2], [1, 1]], roofEdge=[['peto', 3]],
    fence=dict(type=[['reja_sobre_murete', 2]], color=[[NEGRO, 1], ['#8a8e90', 1]], baseColor=[['#a0a09a', 2]], h=2.0, hedge=0.0, gate=[['chapa', 1]], gateColor=[['#8a8e90', 1]]),
    note='ver fichas individuales')

# ---------------------------------------------------------------- rios
Z('rios', 'Calles de ríos (Guadaira, Guadalquivir, Guadalete, Guadalmedina, Genil, Zafairón…) – Urb. Las Escobanas', 'chalets', 20,
  'Urbanización de chalets y pareados de 1-2 plantas en parcela media (Google la rotula Urb. Las Escobanas al sur y La Virreina al este). '
  'Casas blancas o crema con tejado de teja; muchas tapias con balaustrada blanca sobre murete almagra/rosa, tapias de bloque crema sobre zócalo almagra, tapias blancas lisas y setos altos. '
  'Aceras grises con franja roja, faroles clásicos, naranjos en alcorque; solares vacíos con malla en el borde de Zafairón.')
profiles['rios'] = dict(
    n=17, uniform=False,
    wall=[[W, 10], [CREMA, 3], [ALMAGRA, 2], ['#e8c070', 1]], wall2=[[ALMAGRA, 2], [None, 6]],
    wallMat=[['pintura', 9], ['encalado', 5]],
    plinth=[[None, 5], [ALMAGRA, 1]], plinthMat=[['pintado', 1]], plinthH=0.5,
    trim=[[None, 5], [ALMAGRA, 2], [OCRE, 1]],
    floors=[[2, 9], [1, 6]],
    door=[['madera', 3], ['metal', 3], ['aluminio', 2]], doorColor=[['#5a3f2c', 3], [W, 1], [VERDE, 1]],
    garage=0.4, garageColor=[[W, 2], ['#5a3f2c', 2], [ANTR, 1]],
    windows=[['aluminio_blanco', 6], ['madera', 2]], shutters=[['persiana', 6], ['ninguna', 2]], shutterColor=[[W, 4]],
    grilles=[['forja', 6], ['ninguna', 2]], balcony=[['obra', 3], ['forja', 2], ['ninguno', 4]],
    roofEdge=[['alero_teja', 10], ['cornisa', 1]], roof=[[TEJA, 6], [TEJA2, 3]], porch=0.3,
    fence=dict(type=[['tapia', 8], ['reja_sobre_murete', 6], ['seto', 4], ['malla', 1]],
               color=[[W, 7], ['#e3cfa0', 2], ['#d4a45a', 1], ['#d98a68', 1], [VERDE, 1], ['#5a3f2c', 1]],
               baseColor=[['#9e3a30', 3], ['#a84a3a', 2], ['#d9a29a', 1], [W, 2], ['#8a8a84', 1]], h=1.7, hedge=0.5,
               gate=[['chapa', 7], ['forja', 2]], gateColor=[['#5a3f2c', 3], [VERDE, 2], ['#8a8e90', 2], ['#b08a60', 1]]),
    garden=[['arbolado', 5], ['cesped', 2]],
    note='s40-s59: rasgo típico = murete almagra o rosa con balaustrada blanca de hormigón (Guadalete, Guadalbullón, Genil), pilares de ladrillo amarillo con remate de teja; '
         'tapias de bloque crema sobre zócalo almagra; tapias blancas de bloque split sobre mampostería; setos de ciprés muy altos; cocheras con cubierta curva de chapa.')
streets['Calle Guadalete'] = dict(pavement='asfalto', sidewalk='baldosa_roja', sidewalkW=1.8, trees='naranjos', lamps='farol_clasico', parking='línea', note='acera gris con franja de baldosa roja')
streets['Calle Zafairón'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=1.5, trees='ninguno', lamps='farol_clasico', parking='línea', note='borde norte con solares vallados con malla')

# ---------------------------------------------------------------- diamantino
Z('diamantino', 'Calles Diamantino García, Pablo Iglesias, José Díaz, Manuel Azaña (Urb. Las Escobanas este)', 'pareados', 10,
  'Promociones de pareados y chalets de 2 plantas, sobre todo almagra-rojo, rosa y crema con tejado de teja; valla típica de murete de bloque crema con chapa grecada verde o malla electrosoldada verde con tela. '
  'Aceras grises con bordillo amarillo en esquinas; pistas deportivas valladas junto a la carretera de Almensilla.')
profiles['diamantino'] = dict(
    n=9, uniform=False,
    wall=[[ALMAGRA, 4], [CREMA, 2], ['#e6c88a', 2], [W, 2], ['#d9a29a', 1]], wall2=[[W, 2], [None, 4]],
    wallMat=[['pintura', 10]], trim=[[W, 3], [None, 3]],
    floors=[[2, 9], [1, 1]],
    door=[['madera', 2], ['aluminio', 2]], doorColor=[['#5a3f2c', 2], [W, 1]], garage=0.3, garageColor=[[NEGRO, 1], ['#8a8e90', 1]],
    windows=[['aluminio_blanco', 6]], shutters=[['persiana', 4], ['contraventana', 1]], shutterColor=[[W, 4]],
    grilles=[['forja', 3], ['plana', 2]], balcony=[['forja', 2], ['obra', 2], ['ninguno', 2]],
    roofEdge=[['alero_teja', 9]], roof=[[TEJA, 6]], porch=0.3,
    fence=dict(type=[['reja_sobre_murete', 8], ['seto', 2], ['tapia', 1]],
               color=[[VERDE, 4], ['#4a6a4a', 2], ['#7a6a5a', 2], [W, 1]],
               baseColor=[[BLOQ, 5], [W, 2], ['#a8302a', 1]], h=1.8, hedge=0.4,
               gate=[['chapa', 6]], gateColor=[[VERDE, 2], [NEGRO, 2], ['#7a6a5a', 2]]),
    garden=[['arbolado', 2], ['cesped', 2], ['pavimento', 1]],
    note='s268-s277 (y s85).')

# ---------------------------------------------------------------- musicos (La Virreina)
Z('musicos', 'Urb. La Virreina (calles de músicos: Joaquín Turina, Enrique Granados, Isaac Albéniz, Manuel de Falla, Joaquín Rodrigo…)', 'pareados', 18,
  'Urbanización de pareados y chalets de 2 plantas. Muy característico: pareados almagra-rojo con impostas y recercados blancos y alero de teja, tras tapia de bloque split crema '
  'con reja o chapa gris; mezclados con chalets blancos y casas modernas blancas de cubierta plana. Tapias también de piedra o ladrillo en espiga con setos altos de ciprés.')
profiles['musicos'] = dict(
    n=16, uniform=False,
    wall=[[ALMAGRA, 6], [W, 6], [CREMA, 3], ['#e6d3ae', 1]], wall2=[[W, 5], [None, 5]],
    wallMat=[['pintura', 12], ['encalado', 2]],
    trim=[[W, 6], [None, 5]],
    floors=[[2, 12], [1, 2]],
    door=[['madera', 4], ['aluminio', 3]], doorColor=[['#5a3f2c', 3], [W, 2], [ANTR, 1]],
    garage=0.45, garageColor=[['#8a8e90', 3], ['#5a3f2c', 2], [ANTR, 2], ['#b07a50', 1]],
    windows=[['aluminio_blanco', 8], ['aluminio_oscuro', 2]], shutters=[['persiana', 8], ['ninguna', 2]], shutterColor=[[W, 6]],
    grilles=[['forja', 6], ['plana', 2], ['ninguna', 2]], balcony=[['obra', 3], ['forja', 2], ['ninguno', 4]],
    roofEdge=[['alero_teja', 10], ['peto', 3]], roof=[[TEJA, 7], [TEJA2, 2]], porch=0.3,
    fence=dict(type=[['reja_sobre_murete', 8], ['tapia', 6], ['seto', 4]],
               color=[['#8a8e90', 4], [W, 3], ['#dccaa0', 2], ['#7a6a5a', 2], [NEGRO, 1], [ANTR, 1]],
               baseColor=[[BLOQ, 7], ['#7a6a60', 2], ['#d8b07a', 2], [W, 1]], h=1.7, hedge=0.45,
               gate=[['chapa', 8], ['madera', 1], ['forja', 1]], gateColor=[['#8a8e90', 4], ['#5a3f2c', 2], [ANTR, 2], ['#a8402e', 1]]),
    garden=[['arbolado', 3], ['cesped', 2], ['pavimento', 2]],
    note='s78-s95 (+s176, s201). Pareados almagra #b8473d con imposta y recercados blancos, rejas blancas; tapias de bloque split crema con paños de chapa lamas gris o reja; '
         'tapias de mampostería de piedra (E. Granados), ladrillo rústico con portada en arco y teja (J. Turina 6), casas modernas blancas de cubierta plana (I. Albéniz 6, J. Rodrigo 54).')
profiles['musicos/Calle Nuestro Padre Jesús de las Penas'] = dict(n=4, uniform=True, wall=[['#c0473d', 1]], wall2=[[W, 1]], trim=[[W, 1]], floors=[[2, 1]], roofEdge=[['alero_teja', 1]], roof=[[TEJA, 1]],
    windows=[['aluminio_blanco', 1]], shutters=[['persiana', 1]], shutterColor=[[W, 1]], grilles=[['forja', 1]], balcony=[['obra', 1]],
    fence=dict(type=[['reja_sobre_murete', 1]], color=[['#8a8e90', 1]], baseColor=[[BLOQ, 1]], h=1.7, hedge=0.2, gate=[['chapa', 1]], gateColor=[['#8a8e90', 1]]),
    note='promoción de pareados almagra idénticos (La Virreina): impostas blancas, alero teja; tapia de bloque split blanco-crema con paños de chapa lamas gris')
streets['Calle Joaquín Turina'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=1.8, trees='árboles sueltos', lamps='farol_clasico', parking='línea', note='')
streets['Calle Nuestro Padre Jesús de las Penas'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=2.0, trees='palmeras sueltas', lamps='farol_clasico', parking='línea', note='frente continuo de pareados almagra')

# ---------------------------------------------------------------- sorozabal
Z('sorozabal', 'Calles Pablo Sorozábal, Joaquín Rodrigo, Emilio Arrieta, Ruperto Chapí (norte)', 'chalets', 12,
  'Chalets de 1-2 plantas blancos o crema con tejado de teja en el borde norte del pueblo. Valla muy característica: murete de ladrillo beis en espiga (≈1 m) con reja de forja verde/gris y seto de ciprés alto encima; '
  'también tapias blancas encaladas con seto, tapias crema de remate ondulado y murete de piedra con reja. Aceras de baldosa roja.')
profiles['sorozabal'] = dict(
    n=11, uniform=False,
    wall=[[W, 8], ['#e8c0a0', 2], [CREMA, 2], ['#e0b65a', 1]], wallMat=[['pintura', 7], ['encalado', 5]],
    floors=[[2, 6], [1, 5]], roofEdge=[['alero_teja', 10]], roof=[[TEJA, 6], [TEJA2, 2]], porch=0.3,
    trim=[[None, 6], [OCRE, 1]],
    door=[['madera', 3], ['metal', 3]], doorColor=[['#5a3f2c', 2], [VERDE, 2], [ANTR, 1]],
    garage=0.35, garageColor=[['#2f62b0', 1], ['#8a8e90', 2], [VERDE, 1]],
    windows=[['aluminio_blanco', 6]], shutters=[['persiana', 5]], shutterColor=[[W, 4]], grilles=[['forja', 6]], balcony=[['ninguno', 5], ['obra', 2], ['forja', 1]],
    fence=dict(type=[['reja_sobre_murete', 7], ['tapia', 5], ['seto', 4]],
               color=[[VERDE, 3], ['#9a9c98', 2], [W, 4], ['#e3d0b4', 1], ['#2f5a40', 1]],
               baseColor=[['#d9b896', 5], [W, 3], ['#8a7a6a', 1]], h=1.7, hedge=0.7,
               gate=[['chapa', 6], ['forja', 2]], gateColor=[['#8a8e90', 3], [VERDE, 2], ['#7fc8c0', 1]]),
    garden=[['arbolado', 4], ['cesped', 2]],
    note='s210-s221.')
streets['Calle Pablo Sorozabal'] = dict(pavement='asfalto', sidewalk='baldosa_roja', sidewalkW=1.5, trees='ninguno', lamps='farol_clasico', parking='línea', note='')
streets['Calle Emilio Arreta'] = dict(pavement='asfalto', sidewalk='baldosa_roja', sidewalkW=1.5, trees='ninguno', lamps='farol_clasico', parking='línea', note='postes de madera con cables')

# ---------------------------------------------------------------- cuatrovientos
Z('cuatrovientos', 'Calles Cuatrovientos, Ignacio Gómez Millán, Triana, Obispo M. González (Urb. Las Escobanas – borde oeste del casco)', 'mixto', 14,
  'Zona antigua y heterogénea entre el casco y las urbanizaciones: casas de pueblo de 1-2 plantas encaladas con zócalo de ladrillo o plaqueta y recercados almagra (Cuatrovientos), '
  'chalets de parcela tras tapias de ladrillo visto, rosa o mampostería de piedra oscura, setos altos; calles estrechas, algunas sin acera. Una tienda de barrio (Panadería y Alimentación).')
profiles['cuatrovientos'] = dict(
    n=13, uniform=False,
    wall=[[W, 10], [LAMAR, 1], ['#d8a08a', 1], [CREMA, 1]], wallMat=[['encalado', 9], ['pintura', 2], ['ladrillo_amarillo', 1]],
    plinth=[[LROJO, 3], [ALMAGRA, 2], [None, 4]], plinthMat=[['ladrillo', 3], ['pintado', 2], ['plaqueta', 1]], plinthH=0.8,
    trim=[[ALMAGRA, 2], [None, 6]],
    floors=[[1, 8], [2, 5]],
    door=[['madera', 4], ['metal', 3]], doorColor=[['#5a3f2c', 3], [NEGRO, 2], ['#c09a40', 1]],
    garage=0.3, garageColor=[[NEGRO, 2], ['#7a3a2a', 1], [VERDE, 1]],
    windows=[['aluminio_blanco', 4], ['madera', 3]], shutters=[['persiana', 3], ['ninguna', 3]], shutterColor=[[W, 2]],
    grilles=[['forja', 8]], balcony=[['ninguno', 6], ['forja', 2]],
    roofEdge=[['alero_teja', 7], ['peto', 2]], roof=[[TEJA, 4], [TEJA2, 4]], porch=0.15,
    fence=dict(type=[['tapia', 7], ['reja_sobre_murete', 4], ['seto', 3]],
               color=[[W, 5], [LAMAR, 3], ['#d8a08a', 2], [VERDE, 1], ['#4a4a44', 1]],
               baseColor=[[LAMAR, 3], [LROJO, 2], [W, 1]], h=1.8, hedge=0.4,
               gate=[['chapa', 6], ['forja', 2]], gateColor=[[NEGRO, 2], ['#7a3a2a', 2], [VERDE, 2], ['#8a8e90', 1]]),
    garden=[['arbolado', 4], ['tierra', 2], ['pavimento', 1]],
    note='s196-s209.')
streets['Calle Ignacio Gómez Millan'] = dict(pavement='asfalto', sidewalk='ninguna', sidewalkW=0.5, trees='pinos grandes de parcela', lamps='farol_clasico', parking='ninguno', note='calle estrecha con tapias a ambos lados; grafitis')
streets['Calle Cuatrovientos'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=1.0, trees='ninguno', lamps='farola_alta', parking='línea', note='casas de pueblo en hilera, cableado aéreo')

# ---------------------------------------------------------------- verdejana
Z('verdejana', 'Calles Loma Verdejana, Andalucía y Pdte. Rodríguez de la Borbolla (sureste del casco)', 'adosados', 6,
  'Promoción de adosados de 2 plantas blancos con recercados, impostas y cornisa almagra y alero de teja, zócalo de plaqueta; cancelas y vallas de lamas verticales gris oscuro. '
  'En la esquina de Av. de Coria un recinto con muro almagra de remate ondulado y celosía blanca.')
profiles['verdejana'] = dict(
    n=6, uniform=True,
    wall=[[W, 1]], wall2=[[ALMAGRA, 1]], wallMat=[['pintura', 1]],
    plinth=[['#a05a40', 1]], plinthMat=[['plaqueta', 1]], plinthH=0.7, trim=[[ALMAGRA, 1]],
    floors=[[2, 1]], door=[['madera', 1]], doorColor=[['#5a3f2c', 1]], garage=0.2, garageColor=[['#4a4a48', 1]],
    windows=[['aluminio_blanco', 1]], shutters=[['persiana', 1]], shutterColor=[[W, 1]], grilles=[['forja', 1]], balcony=[['forja', 1]],
    roofEdge=[['alero_teja', 1]], roof=[[TEJA, 1]], porch=0.3,
    fence=dict(type=[['reja_sobre_murete', 1]], color=[['#4a4a48', 1]], baseColor=[[W, 1]], h=1.6, hedge=0.2, gate=[['chapa', 1]], gateColor=[['#4a4a48', 1]]),
    garden=[['pavimento', 1]], note='s310-s315; pérgolas de madera en las entradas; C/ Andalucía 8 es casa de pueblo encalada con portada de azulejo')

# ---------------------------------------------------------------- zorrero
Z('zorrero', 'Urb. Vista del Aljarafe (C/ Arroyo Zorrero, Arroyo Río Pudio) y carretera de Almensilla', 'chalets', 12,
  'Parcelación de chalets de 1 planta muy arbolada (pinos, palmeras) al oeste. Casas blancas con tejado de teja; tapias blancas encaladas con zócalo de ladrillo rojo, murete de mampostería con empalizada de madera, '
  'celosía de bloque calado pintada de rojo, malla con tela de ocultación. Algunas calles con acera de adoquín rojo.')
profiles['zorrero'] = dict(
    n=9, uniform=False, wall=[[W, 8], [CREMA, 1]], wallMat=[['encalado', 8]],
    floors=[[1, 8], [2, 1]], roofEdge=[['alero_teja', 8]], roof=[[TEJA, 5], ['#6a6a6a', 1]], porch=0.4,
    door=[['madera', 3], ['metal', 2]], doorColor=[['#5a3f2c', 3]], garage=0.2, garageColor=[['#8a2a2a', 1], [ANTR, 1]],
    windows=[['aluminio_blanco', 3], ['madera', 2]], grilles=[['forja', 4]], shutters=[['persiana', 2], ['ninguna', 2]],
    fence=dict(type=[['tapia', 5], ['reja_sobre_murete', 3], ['malla', 2], ['seto', 1]],
               color=[[W, 5], ['#b8423a', 1], ['#7a5a3a', 2], [NEGRO, 1], ['#8a6a4a', 1]],
               baseColor=[[LROJO, 2], ['#8a8478', 2], [W, 1]], h=1.8, hedge=0.4,
               gate=[['chapa', 4], ['forja', 1], ['madera', 1]], gateColor=[['#8a2a2a', 2], ['#5a3f2c', 2], [ANTR, 1]]),
    garden=[['arbolado', 6], ['tierra', 2]], note='s150-s161.')

# ---------------------------------------------------------------- riopudio
Z('riopudio', 'Parcelaciones de Riopudio (calles numeradas 1–11, Cañada Real de las Islas; Google: Almensilla)', 'rural', 16,
  'Parcelación rural de casas de 1 planta en parcelas grandes, muy heterogénea: casas encaladas o crema con teja, casas prefabricadas, casetas con cubierta de chapa. '
  'Tapias de bloque de hormigón sin enfoscar (gris o crema), tapias pintadas mostaza, muretes de ladrillo con malla y tela verde, mallas de simple torsión; calles de tierra u hormigón. '
  'Buena parte solo tiene Street View de 2008–2014.')
profiles['riopudio'] = dict(
    n=14, uniform=False, wall=[[W, 7], [CREMA, 3], [OCRE, 2], ['#c9c9c4', 1]], wallMat=[['encalado', 6], ['pintura', 5], ['monocapa', 1]],
    floors=[[1, 12], [2, 2]], roofEdge=[['alero_teja', 8], ['peto', 2]], roof=[[TEJA, 6], ['#8a8e90', 3]], porch=0.3,
    trim=[[None, 6], [OCRE, 1], ['#6a4a30', 1]],
    door=[['metal', 4], ['madera', 3]], doorColor=[[NEGRO, 2], ['#5a3f2c', 2], ['#2f6a3a', 1]], garage=0.15, garageColor=[[NEGRO, 1]],
    windows=[['aluminio_blanco', 4], ['madera', 2]], grilles=[['forja', 4], ['ninguna', 2]], shutters=[['ninguna', 3], ['persiana', 2]],
    fence=dict(type=[['tapia', 8], ['malla', 4], ['reja_sobre_murete', 3]],
               color=[['#a8a8a0', 3], ['#d9cdb0', 2], ['#c9a43a', 2], [W, 2], ['#4a6a4a', 3], [NEGRO, 1]],
               baseColor=[[LROJO, 2], [LAMAR, 2], ['#e0d0b0', 1]], h=2.0, hedge=0.3,
               gate=[['chapa', 7], ['forja', 1]], gateColor=[[NEGRO, 3], ['#8a8e90', 2], ['#6a2a2a', 1], ['#5a3f2c', 1]]),
    garden=[['tierra', 6], ['arbolado', 4], ['cesped', 1]],
    note='s24-s39. Tapias de bloque visto gris o crema de 2 m son lo más frecuente; churrería con letrero pintado en C/ 11.')

# ---------------------------------------------------------------- sur_corredor
Z('sur_corredor', 'Camino La Manta / Villa Albur (parcelación al sur, junto al corredor verde)', 'rural', 8,
  'Parcelas rurales con casas de 1-2 plantas entre olivares y caminos de tierra; tapias amarillo-ocre o almagra con zócalo de ladrillo en espiga, tapias encaladas, bloque crema, mallas.')
profiles['sur_corredor'] = dict(
    n=5, uniform=False, wall=[[W, 3], ['#e0b050', 2], [CREMA, 1]], wallMat=[['encalado', 3], ['pintura', 3]],
    floors=[[1, 3], [2, 2]], roofEdge=[['alero_teja', 3], ['peto', 2]], roof=[[TEJA, 3]],
    fence=dict(type=[['tapia', 4], ['reja_sobre_murete', 2], ['malla', 1]],
               color=[['#e0b050', 2], [W, 2], ['#d9bf80', 1], ['#4a6a4a', 1]], baseColor=[['#9a3a30', 2], [LROJO, 1]], h=2.0, hedge=0.3,
               gate=[['chapa', 3], ['forja', 2]], gateColor=[[NEGRO, 2], ['#a0a0a0', 1]]),
    garden=[['tierra', 4], ['arbolado', 2]], note='s244-s251; caminos de tierra, olivar.')
streets['Camino La Manta'] = dict(pavement='tierra', sidewalk='ninguna', sidewalkW=0, trees='olivos y cipreses', lamps='ninguna', parking='ninguno', note='')

# ---------------------------------------------------------------- rural_oeste (La Señora)
Z('rural_oeste', 'Urb. La Señora y carretera Mairena–Almensilla (Google: Mairena del Aljarafe)', 'rural', 10,
  'Parcelación de chalets de 1 planta muy arbolada (1979 según una placa), con caminos asfaltados estrechos entre tapias: muretes de ladrillo amarillo visto con celosía de bloque blanco calado o reja, '
  'tapias de bloque crema altas con concertina, portadas de pilares de ladrillo; olivares y fincas de eventos junto a la carretera.')
profiles['rural_oeste'] = dict(
    n=7, uniform=False, wall=[[W, 4], [LAMAR, 2], [CREMA, 1]], wallMat=[['encalado', 4], ['ladrillo_amarillo', 2]],
    floors=[[1, 6], [2, 1]], roofEdge=[['alero_teja', 6]], roof=[[TEJA, 5]], porch=0.3,
    door=[['madera', 2], ['metal', 2]], windows=[['aluminio_blanco', 2], ['madera', 2]], grilles=[['forja', 4]],
    fence=dict(type=[['reja_sobre_murete', 5], ['tapia', 4], ['seto', 2]],
               color=[[W, 3], [NEGRO, 2], ['#e2c98a', 2], ['#8a8e90', 1]], baseColor=[[LAMAR, 5], [W, 1]], h=2.0, hedge=0.4,
               gate=[['chapa', 4], ['forja', 2]], gateColor=[['#8a8e90', 3], [NEGRO, 2], ['#7a5a3a', 1]]),
    garden=[['arbolado', 5], ['tierra', 2]], note='s186-s195.')

# ---------------------------------------------------------------- jardinillo
Z('jardinillo', 'Urb. Java / Camino del Jardinillo (C/ Jardín, Las Tuyas, Av. del Almendral; Google: Mairena del Aljarafe)', 'chalets', 10,
  'Chalets de 1-2 plantas en parcela grande al norte, muy arbolados, sobre un talud junto a la SE-655. Casas blancas o ocre con tejado de teja; tapias de ladrillo rojo visto (a veces en espiga con paños blancos de remate curvo), '
  'tapias blancas con cañizo, ocre con chapa negra, aplacados de piedra; setos altos.')
profiles['jardinillo'] = dict(
    n=8, uniform=False, wall=[[W, 5], ['#e0a850', 1], [LAMAR, 1]], wallMat=[['pintura', 4], ['encalado', 2], ['ladrillo_amarillo', 1]],
    floors=[[2, 4], [1, 4]], roofEdge=[['alero_teja', 7]], roof=[[TEJA, 5]], porch=0.3,
    windows=[['aluminio_blanco', 3], ['madera', 2]], grilles=[['forja', 4]], shutters=[['persiana', 2], ['ninguna', 2]],
    fence=dict(type=[['tapia', 5], ['seto', 3], ['reja_sobre_murete', 1]],
               color=[[LROJO, 3], [W, 3], ['#dcb86a', 1], ['#7a5a3a', 1], ['#cfc8bc', 1]], baseColor=[[LROJO, 2], [W, 2]], h=2.0, hedge=0.5,
               gate=[['chapa', 5]], gateColor=[[NEGRO, 3], ['#8a8e90', 2]]),
    garden=[['arbolado', 5]], note='s286-s295.')

# ---------------------------------------------------------------- valle_verde
Z('valle_verde', 'C/ Valle Verde, Los Bejaranos, Cañada de la Viña (junto al Hotel Simón Verde; Google: Mairena del Aljarafe)', 'chalets', 6,
  'Pequeña urbanización de chalets de 1-2 plantas: blancos con teja (alguno con entramado de madera), uno amarillo-albero con pilares almagra, uno terracota con almenas; '
  'tapias blancas, de ladrillo rojo visto y setos de ciprés.')
profiles['valle_verde'] = dict(
    n=6, uniform=False, wall=[[W, 4], ['#e8c050', 1], ['#c0704a', 1]], wallMat=[['pintura', 5]], floors=[[2, 4], [1, 2]],
    roofEdge=[['alero_teja', 5], ['peto', 1]], roof=[[TEJA, 5]], garage=0.4, garageColor=[[W, 1], ['#2f62b0', 1]],
    fence=dict(type=[['tapia', 4], ['reja_sobre_murete', 2]], color=[[W, 3], [LROJO, 2], ['#e8c050', 1]], baseColor=[[LROJO, 1], ['#b05030', 1]], h=1.9, hedge=0.4,
               gate=[['chapa', 4]], gateColor=[[VERDE, 1], ['#8a8e90', 2]]),
    garden=[['arbolado', 3], ['cesped', 1]], note='s316-s321.')

# ---------------------------------------------------------------- ctra_mairena
Z('ctra_mairena', 'Carretera Mairena–Palomares (SE-3303), diseminado norte (Google: Mairena del Aljarafe)', 'rural', 6,
  'Casas rurales y naves sueltas a lo largo de la SE-3303: casas viejas encaladas de 1 planta (una con pilastras y recercados amarillo albero), cuadras con vallas de madera, '
  'naves de chapa y bloque, casetas con malla y caravanas; mucho arbolado.')
profiles['ctra_mairena'] = dict(
    n=5, uniform=False, wall=[[W, 4], [LROJO, 1]], wallMat=[['encalado', 4], ['ladrillo', 1]], trim=[['#e0b040', 1], [None, 3]],
    floors=[[1, 5]], roofEdge=[['alero_teja', 2], ['peto', 2]], roof=[['#9a9a92', 2], [TEJA, 2]],
    fence=dict(type=[['malla', 3], ['tapia', 1]], color=[['#4a7a5a', 2], [W, 1]], h=1.8, hedge=0.2, gate=[['chapa', 2], ['madera', 1]], gateColor=[['#8a8e90', 1]]),
    garden=[['tierra', 4], ['arbolado', 2]], note='s304-s309.')

# ---------------------------------------------------------------- carramolos
Z('carramolos', 'Los Carramolos / diseminado junto a la SE-40 (sur)', 'rural', 0,
  'SIN Street View utilizable (seen = 2 vistas desde la autovía, sin casas): los caminos interiores no tienen panorama; desde la SE-40 solo se ven las pantallas acústicas blancas con grafitis (s279, s281). '
  'Por el catastro son casetas y casas rurales de 1 planta en parcelas pequeñas y alguna nave; perfil genérico rural NO verificado.')
profiles['carramolos'] = dict(n=0, uniform=False, note='sin cobertura; no inventar: usar el perfil rural genérico del juego')

# ---------------------------------------------------------------- puebla_rio_ctra
Z('puebla_rio_ctra', 'Entorno de la carretera Sevilla–La Puebla (SE-660) junto a la SE-40, "Finca Gandía"', 'industrial', 4,
  'Llanura con solares de hierba alta, palmeras washingtonia alineadas y naves sueltas de panel gris/blanco y bloque; un recinto con valla de barrotes azul. '
  'La mitad de las vistas no tienen panorama; los edificios grandes del catastro no se pudieron ver de cerca.')
profiles['puebla_rio_ctra'] = dict(n=3, uniform=False, wall=[['#cfcfcb', 2], ['#5a5e62', 1]], floors=[[1, 2], [2, 1]], roofEdge=[['peto', 3]],
    fence=dict(type=[['reja_sobre_murete', 1], ['malla', 1]], color=[['#2a2a7a', 1], ['#4a7a5a', 1]], h=2.0, hedge=0.0, gate=[['chapa', 1]], gateColor=[['#2a2a7a', 1]]),
    garden=[['tierra', 3]], note='s296-s303; cobertura parcial')

# ---------------------------------------------------------------- poligono
Z('poligono', 'Polígono El Limón (Sector SUZ-12: Av. de la Industria, C/ Tecnología, Formación, Artesanía, Progreso, Alemania, Francia, Suiza, Portugal, Bélgica…)', 'industrial', 75,
  'Polígono industrial de naves de 1-2 plantas: la mitad sur (Tecnología, Progreso, Artesanía; Google lo sitúa en Gelves) con naves de bloque split crema o beige y chapa azul o verde arriba, '
  'y la parte norte (Alemania, Suiza, Portugal, Bélgica) con naves de revoco gris claro o panel gris liso con pilastras azules. Edificios de oficinas de 3-4 plantas en Formación/Prosperidad. '
  'Frentes con murete de bloque crema y verja (azul, gris o roja), acera de baldosa roja/gris, muchas furgonetas aparcadas; algunos solares sin edificar y una estructura de hormigón abandonada.')
profiles['poligono'] = dict(
    n=60, uniform=False,
    wall=[['#d8c49a', 6], ['#c8c8c4', 6], ['#cfcac2', 3], [W, 3], ['#bdb3a0', 2], ['#e0bf5a', 1]],
    wall2=[['#3a6db0', 4], ['#8a9a9c', 3], ['#3f7a4a', 1], ['#9a3c2c', 1], [None, 4]],
    wallMat=[['monocapa', 6], ['pintura', 4]],
    floors=[[1, 5], [2, 5], [3, 1]],
    door=[['metal', 6], ['aluminio', 3]], doorColor=[['#2f62b0', 4], ['#8a8e90', 4], ['#c03030', 1], [W, 1]],
    garage=0.9, garageColor=[['#8a8e90', 5], ['#2f62b0', 3], [W, 2], ['#c8302a', 1]],
    windows=[['aluminio_blanco', 4], ['aluminio_oscuro', 3]], shutters=[['ninguna', 1]], grilles=[['plana', 3], ['ninguna', 3]],
    balcony=[['ninguno', 1]], roofEdge=[['peto', 1]], roof=[['#a0a4a6', 1]], porch=0.0,
    fence=dict(type=[['reja_sobre_murete', 8], ['ninguna', 4]], color=[['#2f4fa8', 4], ['#8a8e90', 4], ['#c03030', 1], [NEGRO, 1], [VERDE, 1]],
               baseColor=[['#dcc8a0', 7], [W, 1]], h=2.0, hedge=0.0, gate=[['chapa', 5], ['forja', 3]], gateColor=[['#2f4fa8', 3], ['#8a8e90', 4], ['#c03030', 1]]),
    garden=[['pavimento', 6], ['tierra', 2]],
    note='p0-p53 + s252-s267. Solo los rótulos vistos van en fichas; la mayoría de naves no tienen rótulo.')
streets['Avenida de la Industria'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=2.0, trees='ninguno', lamps='farola_alta', parking='batería', note='aparcamiento frente a las naves')
streets['Calle de la Tecnologia'] = dict(pavement='asfalto', sidewalk='baldosa_roja', sidewalkW=2.0, trees='alguna palmera', lamps='farola_alta', parking='línea', note='')
streets['Calle Formacion'] = dict(pavement='asfalto', sidewalk='baldosa_roja', sidewalkW=2.5, trees='palmeras sueltas', lamps='farola_alta', parking='línea', note='edificios de oficinas de 3-4 plantas')
streets['Calle Bélgica'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=2.0, trees='jacarandas', lamps='farola_alta', parking='línea', note='')

# ---------------------------------------------------------------- gelves_norte
Z('gelves_norte', 'Borde de Gelves (Av. América, Av. México, C/ Ibiza, Menorca, Miguel Hernández, Brasil; Google: Gelves)', 'adosados', 14,
  'Barrio de adosados de 2 plantas en promociones: blancos con cornisa/recercados grises o terracota, y amarillo-ocre o crema alternados, alero de teja y frontones; '
  'tapia baja con reja negra o lamas blancas. Chalets blancos con teja y buganvillas en Av. América/México. En el borde de la SE-660 hay bloques nuevos de 4-5 plantas y esqueletos de bloques abandonados.')
profiles['gelves_norte'] = dict(
    n=12, uniform=False,
    wall=[[W, 8], ['#e8b860', 3], [CREMA, 2], ['#ecc98a', 1]], wall2=[['#8a8a88', 1], [None, 4]],
    wallMat=[['pintura', 10]], trim=[['#8a8a88', 2], [TEJA, 2], [OCRE, 1], [None, 3]],
    plinth=[[LROJO, 1], [None, 3]], plinthMat=[['ladrillo', 1]], plinthH=0.6,
    floors=[[2, 10]], door=[['madera', 3], ['aluminio', 2]], doorColor=[['#5a3f2c', 3], [VERDE, 1]],
    garage=0.3, garageColor=[['#5a3f2c', 2], ['#8a8e90', 1]],
    windows=[['aluminio_blanco', 8]], shutters=[['persiana', 6]], shutterColor=[[W, 5]], grilles=[['forja', 7]], balcony=[['forja', 4], ['obra', 2], ['ninguno', 2]],
    roofEdge=[['alero_teja', 8]], roof=[[TEJA, 7]], porch=0.2,
    fence=dict(type=[['reja_sobre_murete', 6], ['tapia', 5], ['seto', 2]], color=[[NEGRO, 3], [W, 4], ['#ecc98a', 1]],
               baseColor=[[W, 4], [LROJO, 1]], h=1.6, hedge=0.3, gate=[['chapa', 5], ['forja', 2]], gateColor=[[VERDE, 2], ['#5a3f2c', 2], [NEGRO, 2]]),
    garden=[['pavimento', 3], ['arbolado', 2]], note='s232-s243 + t17-t19, s179.')

# ---------------------------------------------------------------- hasekura (Coria)
Z('hasekura', 'Coria del Río norte (C/ Hasekura Tsunenaga, Averroes, Íberos, Hermenegildo, Reyes Católicos, Publio C. Escipión; Google: Coria del Río)', 'adosados', 18,
  'Barrio de adosados de 2 plantas de promoción (fuera del término de Palomares). Fachadas blancas con recercados y cornisas terracota o almagra, o crema con cornisas marrón chocolate, '
  'y adosados enteros terracota/salmón; alero de teja, rejas y balcones de forja; delante, tapia baja con cerramiento de lamas o chapa negra/verde/marrón y pérgolas. '
  'Al este chalets blancos con torreón tras tapias blancas; al sur la fábrica de aceitunas Kora.')
profiles['hasekura'] = dict(
    n=16, uniform=False,
    wall=[[W, 9], ['#e8d8b8', 2], ['#c9705a', 2], ['#d9a29a', 1], ['#f0dcae', 1]],
    wall2=[[TEJA, 4], ['#5a3a2a', 1], [None, 4]],
    wallMat=[['pintura', 12]], trim=[['#b5533a', 5], ['#5a3a2a', 1], ['#3d6fae', 1], [None, 3]],
    plinth=[['#a07050', 2], [None, 5]], plinthMat=[['plaqueta', 2]], plinthH=0.6,
    floors=[[2, 14], [1, 1]],
    door=[['madera', 5], ['aluminio', 2]], doorColor=[['#5a3f2c', 4], [W, 1]], garage=0.3, garageColor=[[W, 2], ['#5a3f2c', 1]],
    windows=[['aluminio_blanco', 9], ['aluminio_oscuro', 1]], shutters=[['persiana', 8]], shutterColor=[[W, 7]],
    grilles=[['forja', 8], ['plana', 2]], balcony=[['forja', 6], ['obra', 2], ['ninguno', 2]],
    roofEdge=[['alero_teja', 9], ['peto', 3]], roof=[[TEJA, 8]], porch=0.2,
    fence=dict(type=[['reja_sobre_murete', 9], ['tapia', 5]],
               color=[[NEGRO, 4], ['#4a3a30', 4], [VERDE, 2], [W, 3], ['#c9705a', 1]],
               baseColor=[[W, 5], ['#c9705a', 2], ['#8a7060', 1]], h=1.7, hedge=0.2,
               gate=[['chapa', 8], ['madera', 2]], gateColor=[[NEGRO, 4], ['#4a3a30', 3], [W, 2], [VERDE, 1]]),
    garden=[['pavimento', 6], ['arbolado', 1]],
    note='s60-s77 + t21. Muy repetitivo: tapia de ~1,6 m con paños de lamas verticales oscuras y pérgola sobre la entrada.')
streets['Calle Hasekura Tsunenaga'] = dict(pavement='asfalto', sidewalk='baldosa_gris', sidewalkW=2.0, trees='adelfas en mediana; árboles jóvenes', lamps='farola_alta', parking='línea', note='')
streets['Carretera de Sevilla a La Puebla del Río'] = dict(pavement='asfalto', sidewalk='ninguna', sidewalkW=0, trees='seto continuo de adelfas en el borde', lamps='farola_alta', parking='ninguno', note='SE-661/A-8058 junto a Coria; bionda metálica')

# ---------------------------------------------------------------- diseminado
Z('diseminado', 'Diseminado (resto del término y del mapa)', 'rural', 22,
  'Edificios sueltos fuera de las urbanizaciones: casas rurales encaladas, naves agrícolas o industriales junto a las carreteras, gasolineras, ventas y algunos bloques del borde de Gelves y Coria. '
  'Mucho de ello son fichas individuales; el resto no tiene un patrón común (cortijos encalados con zócalo almagra, naves de chapa).')
profiles['diseminado'] = dict(
    n=10, uniform=False, wall=[[W, 6], ['#cfcfcb', 2], [CREMA, 1]], wallMat=[['encalado', 5], ['monocapa', 2]],
    plinth=[['#9a3b2a', 1], [None, 3]], plinthMat=[['pintado', 1]], plinthH=0.8,
    floors=[[1, 8], [2, 2]], roofEdge=[['alero_teja', 3], ['peto', 3]], roof=[[TEJA, 3], ['#9a9a92', 2]],
    fence=dict(type=[['tapia', 3], ['malla', 3], ['ninguna', 2]], color=[[W, 3], ['#4a7a5a', 2]], h=2.0, hedge=0.2,
               gate=[['chapa', 3]], gateColor=[['#8a8e90', 2], [VERDE, 1]]),
    garden=[['tierra', 5], ['arbolado', 2]], note='heterogéneo; ver fichas')

json.dump(dict(zones=zones, profiles=profiles, streets=streets, buildings=buildings), open('obs_base.json', 'w'), ensure_ascii=False, indent=1)
print(len(zones), len(profiles), len(streets))
