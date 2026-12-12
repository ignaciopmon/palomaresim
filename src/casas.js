import { comercios } from './comercios.js';

// Alzados del centro vistos desde la calle. Fuente de cada ficha: fotografía pública
// de la fachada de la Dirección General del Catastro, consultada el 12/12/2026.
// https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=<id>
// Las fotografías no se distribuyen. No todas llevan fecha. Las que sí, se indican.
// No se deducen las alturas de los edificios de las fotos: las sigue dando el mapa.
// at = [centro X, centro Z, rumbo de la normal en grados, longitud del paño en m].
// Hueco = [tipo, centro y ancho relativos de izquierda a derecha, antepecho, dintel,
// color, acabado]. Las cotas verticales están estimadas sobre plantas de 3,2 m.
// rail = [inicio, fin, cota de suelo, vuelo]. El peto de la cubierta va aparte.
const cal = '#f2efe9', albero = '#c78a42', hierro = '#242627';
const sanSebastian = {
  street:'Calle San Sebastián', wall:cal, trim:albero, plinth:['#a68a69',.94,'stone'],
  posts:true, band:albero, cornice:albero
};
const terraza = { ...sanSebastian, floors:1, cap:'terrace', bays:[['grille',.5,.42,.76,2.38,'#b29a7a','hood']] };
const balcon = { ...sanSebastian, floors:2, aboveTerrace:true, posts:false, bays:[['door',.49,.31,3.2,5.46,'#48382e','bars']] };
const cochera = { ...sanSebastian, floors:2, plinth:['#d49a80',3.04], bays:[
  ['grille',.5,.25,4.36,5.48,'#98897c']
] };
const patio = { ...sanSebastian, posts:false, plinth:['#d49a80',3.04], bays:[] };
const machado = {street:'Calle Antonio Machado',wall:cal};
const colon = {street:'Plaza de Colón',wall:cal};
export const casas = {
  '0649327QB6304N':[
    { street:'Calle Cervantes',at:[-89.94,23.56,100,7.8],wall:cal,plinth:['#d7c6b1',.67,'stone'],
      cap:'brick',pipe:'both',bays:[
        ['grille',.19,.15,.8,2.42,'#e3ddd2','shutter'],['door',.475,.132,.07,2.38,'#663e2c','panel'],
        ['grille',.795,.155,.8,2.42,'#e3ddd2','shutter']
      ] }
  ],
  '0748825QB6304N':[
    {street:'Calle Iglesia',at:[-63.18,75.84,-21,4],floors:2,wall:cal,plinth:['#24232a',.67],
      bays:[['glass',.471,.553,.05,2.69,'#1b2b29'],['grille',.198,.209,4.13,5.5,'#433f3c'],['grille',.722,.237,4.13,5.5,'#433f3c']]}
  ],
  '0748828QB6304N':[
    {street:'Calle Iglesia',at:[-39.48,76.94,-22,3.3],wall:cal,plinth:['#9e563c',.48],bays:[['door',.5,.32,.05,2.25,'#363231','panel']]}
  ],
  '0748829QB6304N':[
    {street:'Calle Iglesia',at:[-38.51,66.09,-24,6.98],flat:true,wall:cal,plinth:['#d6c6af',.84,'stone'],
      bays:[['grille',.217,.14,.95,2.24,'#ae6038','shutter'],['door',.516,.15,.09,2.48,'#995129','brass'],
        ['grille',.79,.138,.95,2.24,'#ae6038','shutter']]}
  ],
  '0748832QB6304N':[
    {street:'Calle Velázquez',at:[-19.75,72.81,82,6.36],floors:2,wall:cal,plinth:['#c9bfb1',1.04,'stone'],
      band:'#e6e3dd',bays:[['grille',.225,.17,1.05,2.41,'#aa947b','shutter'],['door',.636,.16,.08,2.48,'#986d46','panel'],
        ['fanlight',.16,.241,4.19,5.96,'#e5e3db'],['fanlight',.419,.247,4.19,5.96,'#e5e3db'],['fanlight',.691,.26,4.19,5.96,'#e5e3db']]}
  ],
  '0749519QB6304N':[
    {street:'Callejón Clavel',at:[-17.32,4.1,-11,5.72],wall:cal,plinth:['#506471',1.02],
      bays:[['door',.17,.191,.03,2.57,'#302622','panel'],['grille',.794,.185,1.04,2.46,'#cfbda3','shutter']]}
  ],
  '0749528QB6304N':[
    {street:'Calle Iglesia',at:[-31.54,54.23,154,3.17],wall:cal,plinth:['#875039',.58],
      floors:2,rail:[.019,.981,3.06,.58],bays:[
        ['door',.53,.29,.145,2.4,'#81422c','panel'],['blind',.55,.29,3.17,5.38,'#dfdad0']]}
  ],
  '0749555QB6304N':[
    {street:'Callejón Clavel',date:'2014-02-10',at:[-11.41,2.88,-8,3.13],wall:cal,pipe:'left',
     bays:[['gate',.426,.65,.025,2.75,'#89352a','fold'],['grille',.87,.123,1.41,2.64,'#b9b1a6']]}
  ],
  '0749502QB6304N':[
    {...colon,date:'2010-10-05',at:[-56.81,-73.41,-9,7.77],floors:2,plinth:['#d6c6b4',.85,'stone'],
      upper:'#c3a078',band:albero,trim:albero,rail:[.18,.87,3.17,.52], cap:'iron',
      bays:[['grille',.22,.13,.95,2.41,'#c9c1ac','diamond'],['door',.51,.151,.06,2.46,'#75482b','panel'],
        ['grille',.796,.126,.95,2.41,'#c9c1ac','diamond'],['blind',.321,.14,3.24,5.39,'#9b795f'],['blind',.724,.14,3.24,5.39,'#9b795f']]}
  ],
  '0749503QB6304N':[
    {...colon,at:[-48.66,-74.8,-11,8.76],wall:'#8e3c31',trim:'#daa66d',plinth:['#7b382f',.94],
      bays:[['grille',.235,.108,1.01,2.36,'#d7c5ad','shutter'],['door',.512,.125,.09,2.46,'#332e29','panel'],
        ['grille',.786,.106,1.01,2.36,'#d7c5ad','shutter']]}
  ],
  '0749504QB6304N':[
    {...colon,at:[-39.99,-76.27,-9,6.15],floors:2,plinth:['#b0694b',.89,'brick'],
      rail:[.02,.985,3.06,.51],cornice:'#eae4d7',ac:[.762,2.75],bays:[
        ['grille',.162,.174,1.01,2.46,'#49443e'],['gate',.534,.261,.04,2.44,'#302b29'],
        ['door',.841,.126,.04,2.42,'#4e372b'],['blind',.176,.148,3.15,5.34,'#e6e2d9'],
        ['blind',.54,.136,3.15,5.34,'#e6e2d9'],['blind',.836,.131,3.15,5.34,'#e6e2d9']]}
  ],
  '0749546QB6304N':[
    {street:'Calle Cervantes',at:[-80.16,-16.91,-83,6.62],wall:cal,plinth:['#a75937',.96,'brick'],posts:true,
      cornice:albero,trim:albero,bays:[['grille',.204,.133,.44,2.51,'#d6b3a5','long'],
       ['door',.513,.141,.06,2.48,'#703c23','panel'],['grille',.795,.135,.44,2.51,'#d6b3a5','long']]}
  ],
  '0848301QB6304N':[
    {...terraza,at:[1.08,109.14,178,3.51]},
    {...balcon,at:[1.015,106.58,178,3.51]},
    {...cochera,aboveTerrace:true,at:[-2.43,104.275,178,3.24]},
    {...sanSebastian,cap:'porch',at:[-2.29,109.24,178,3.24],bays:[['gate',.502,.96,.04,2.99,'#312923','bars']]},
    {...patio,at:[-3.98,106.805,-92,4.97],plinth:['#b79b72',1.14,'stone']},
    {...sanSebastian,at:[-4.16,100.43,-92,7.78],floors:2,bays:[['grille',.264,.125,4.28,5.56,'#9a805e','hood']]}
  ],
  '0848302QB6304N':[
    {...terraza,at:[4.59,109.04,178,3.51]},
    {...balcon,at:[4.525,106.48,178,3.51]},
    {...patio,at:[6.315,107.71,88,2.56]},
    {...cochera,at:[7.83,103.98,178,3.24],panels:[3,3,1]}
  ],
  '0848303QB6304N':[
    {...terraza,at:[14.59,108.76,178,3.51]},
    {...balcon,at:[14.505,106.2,178,3.51],ac:[.18,5.59]},
    {...patio,at:[12.79,107.53,-92,2.56]},
    {...cochera,at:[11.06,103.89,178,3.23],panels:[3,3,3]}
  ],
  '0849413QB6304N':[
    {street:'Calle Murillo',at:[75.7,-16.88,75,7.38],wall:cal,trim:'#c28c57',plinth:['#bd7f5a',.91,'brick'],posts:true,floors:2,
      bays:[['door',.304,.136,.04,2.38,'#57392b'],['grille',.664,.105,1.01,2.14,'#968c78'],
        ['grille',.85,.098,1.01,2.14,'#968c78'],['grille',.14,.11,3.61,5.57,'#ad9d86','hood'],
        ['grille',.324,.08,4.28,5.52,'#b7b09c'],['grille',.7,.109,3.61,5.57,'#ad9d86','hood'],['grille',.898,.105,3.61,5.57,'#ad9d86','hood']]}
  ],
  '0849405QB6304N':[
    {...machado,at:[24.85,-79.08,4,5.95],wall:'#faeed6',plinth:['#55534f',.97,'stone'],cap:'turned',
      bays:[['gate',.313,.481,.025,2.95,hierro,'arch'],['grille',.812,.126,1.12,2.45,'#ad9474']]},
    {...machado,at:[20.38,-79.38,4,3],wall:'#faeed6',plinth:['#55534f',.97,'stone'],cap:'turned',
      bays:[['gate',.505,.784,.02,2.52,'#473831']]}
  ],
  '0851814QB6305S':[
    {...machado,at:[62.27,-82.07,-179,4.21],floors:2,wall:'#f7e1c4',plinth:['#a45636',.82,'brick'],
      upper:'#d6ae81',trim:'#b56643',rail:[.084,.928,3.05,.48],bays:[
        ['door',.226,.215,.08,2.49,'#312b25','panel'],['grille',.646,.22,.93,2.4,'#494337','pots'],['blind',.51,.265,3.12,5.29,'#e5e0dc']]}
  ],
  '0851818QB6305S':[
    {...machado,at:[35.25,-83.82,-177,4.15],floors:2,wall:'#e8dcd4',trim:'#ab876b',plinth:['#ae8264',1.03,'stone'],
      band:'#ab856d',bays:[['door',.278,.234,.16,2.35,'#824732'],['grille',.702,.249,1.53,2.49,'#b8a58d','pots'],['blind',.53,.336,4.17,5.27,'#f1ece0']]}
  ],
  '0851819QB6305S':[
    {...machado,at:[30.16,-84.06,-177,6.02],floors:2,wall:'#e8e1d6',wallStone:true,plinth:['#b0a79d',.87,'panel'],
      cap:'iron',ac:[.864,2.73],rail:[.041,.891,3.11,.45],bays:[
        ['door',.147,.149,.04,2.45,'#323a4a'],['grille',.601,.228,1.03,2.4,'#a29785'],
        ['louvre',.263,.188,3.19,5.51,'#323e4a'],['louvre',.681,.183,3.19,5.51,'#323e4a']]}
  ],
  '0851820QB6305S':[
    {...machado,at:[16.79,-84.87,-176,5.57],floors:2,trim:'#b68474',plinth:['#a88873',.91,'stone'],
      rail:[.09,.508,3.12,.46],bays:[['gate',.34,.514,.035,2.48,'#54423d'],['blind',.284,.322,3.19,5.53,'#dbd6cd'],['blind',.791,.222,4.19,5.5,'#e9dfd1']]},
    {...machado,at:[20.815,-84.61,-176,2.495],floors:2,trim:'#b68474',plinth:['#a88873',.91,'stone'],
      bays:[['door',.46,.499,.06,2.56,'#332e29','bars'],['blind',.51,.51,4.19,5.5,'#e9dfd1']]},
    {...machado,at:[24.61,-84.37,-176,5.11],floors:2,trim:'#b68474',plinth:['#a88873',.91,'stone'],
      rail:[.33,.823,3.12,.47],bays:[['blind',.516,.517,.95,2.47,'#777571','canopy'],['louvre',.579,.303,3.19,5.51,'#453a35']]}
  ]
};

export const alzados={...casas,...comercios};

// Solo casar una cara por posición, sentido y longitud, nunca todo el edificio.
export function matchCasa(id, x, z, nx, nz, len) {
  return alzados[id]?.find(({at:[cx,cz,deg,w]})=>{
    const a=deg*Math.PI/180;
    return Math.abs(w-len)<.09 && (cx-x)**2+(cz-z)**2<.09**2 && Math.sin(a)*nx-Math.cos(a)*nz>.999;
  });
}

// Cubiertas contrastadas en PNOA-MA (ETRS89 / UTM 29N). Solo cambia el cuerpo
// que comparte la arista del alzado, nunca los patios ni las naves traseras.
export function cubiertaCasa(id,ring) {
  if (!alzados[id]) return;
  for(let i=0; i<ring.length; i++){
    const [x,z]=ring[i], [u,v]=ring[(i+1)%ring.length], L=Math.hypot(u-x,v-z);
    if(L<.01) continue;
    const d=matchCasa(id,(x+u)/2,(z+v)/2,(v-z)/L,(x-u)/L,L);
    if (d?.cap || d?.flat) return d;
  }
}

// Los portones de los patios están en la alineación de parcela, separados
// de la pared de la vivienda. No duplicar la hoja en el fondo del patio.
export const puertasPatio = {
  '0748828QB6304N':{at:[-43.425,68.24,-22.54,3.76],type:'bars'},
  '0848302QB6304N':{at:[7.97,108.945,178.41,3.24],type:'arched',pillar:true},
  '0848303QB6304N':{at:[11.21,108.855,178.41,3.24],type:'arched'}
};
