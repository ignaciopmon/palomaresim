// Alzados de los locales, desde la acera. Referencias y discrepancias en
// docs/comercios.md. Los huecos siguen la notación de casas.js.
// rotulo: [ficha (1 shop, 2 shop2), centro, ancho, arranque, altura, vuelo].
// toldo: [centro, ancho, arranque, vuelo, caída, lona, segunda franja, faldón].
// El centro y ancho son fracciones de la cara. Las alturas se ajustan a la planta.
const cal='#f3efe7', metal='#e7e6df', hierro='#292729', ocre='#d49453', vino='#772e38';
const vidrio=(x,w,acabado='display',color=metal)=>['glass',x,w,.09,2.38,color,acabado];
const cierre=(x,w)=>['blind',x,w,.06,2.37,'#a5a5a4','steel'];
const local=(x,w,y=2.48,h=.55,slot=1)=>[slot,x,w,y,h];
const gris='#555a5c';
const balcon=(x,w=.141,col='#e9e6de')=>['blind',x,w,3.55,5.74,col,'french'];
const tres=(col)=>[balcon(.207,.146,col),['blind',.5,.154,3.55,5.74,col],balcon(.793,.146,col)];
const calle='Calle Juan Crisóstomo de Arriaga';
const terraza=(color= vino)=>[[.5,.928,2.89,2.72,.395,color,null,.45]];
function bloque(numero,at,wall,trim,bajos,otros={}) {
  const {altos=tres(), suelo=cal, ...extra}=otros;
  return {street:calle,numero,at,wall,trim,local:true,floors:2,
    plinth:[suelo,3.27],band:'#c6b39a',cornice:'#874435',rail:[.344,.656,3.54,.48],
    bays:[...bajos,...altos],...extra};
}
const coria='Avenida de Coria', rural='Calle Ignacio Gómez Millán';
const banco={street:rural,wall:'#d6c3a5',floors:2,plinth:[cal,3.39],baseStone:.44,local:true,
  cornice:cal,friso:'#1d7547',bays:[]};
const edificio43={street:coria,wall:cal,floors:2,local:true,cornice:ocre,band:ocre,
  plinth:['#b66f4d',4.39,'brick'],baseStone:.57};
const hueco=(x,w)=>['glass',x,w,.61,2.52,'#755347','arch'];
const wapa={street:coria,wall:cal,floors:2,local:true,plinth:['#827c77',.79,'stone'],
  band:'#923b32',cornice:'#993c33',cap:'brick'};

// Las escaleras descubiertas están entre dos fincas, a veces repartidas
// entre ambas. Los extremos son vértices de las huellas, no del parcelario.
export const escalerasArriaga=[
  [12,13,[-192.05,-204.15],[-192.37,-202.51]],
  [14,15,[-195.12,-188.42],[-195.29,-187.56]],
  [16,17,[-198.32,-172.06],[-198.48,-171.21]],
  [18,19,[-201.23,-157.21],[-201.4,-156.34]],
  [20,21,[-204.46,-140.7],[-204.61,-139.85]]
].map(([i,j,a,b])=>({ids:['04514'+i+'QB6305S','04514'+j+'QB6305S'],a,b}));

// Las dos paredes del hueco no dan a la calle. No generar escaparates,
// toldos ni balcones que atraviesen los peldaños.
const jambas=new Map(escalerasArriaga.flatMap(({ids,a,b})=>[[ids[0],a],[ids[1],b]]));
export function lateralEscalera(id,a,b){
  const p=jambas.get(id);
  if(!p || b[0]>p[0]+.04 || a[0]>p[0]+.04 || Math.abs(b[0]-a[0])<5)return false;
  return Math.hypot(p[0]-a[0],p[1]-a[1])<.04 || Math.hypot(p[0]-b[0],p[1]-b[1])<.04;
}

// Los dos tramos del 17 parten el balcón por el centro. La barandilla se
// emite de una sola pieza desde la mitad izquierda.
export const comercios = {
  '0451411QB6305S':[
    bloque(23,[-189.99,-214.66,101,6.766],'#e8e7df',cal,[vidrio(.277,.402,'entry'),vidrio(.73,.416)],{
      rotulos:[local(.275,.434)],cornice:'#eadac8'
    })
  ],
  '0451412QB6305S':[
    bloque(21,[-191.345,-207.745,101,7.327],'#dc906c','#f3d9a1',[cierre(.262,.416),cierre(.723,.423)],{
      ac:[.657,5.87],cornice:'#e6b987'
    })
  ],
  '0451413QB6305S':[
    bloque(19,[-193.055,-198.995,101,7.162],'#d88660','#f2d89e',[cierre(.278,.399),vidrio(.73,.399,'entry')],{
      suelo:'#ede1bf',ac:[.392,5.87],cornice:'#e6b987'
    })
  ],
  '0451414QB6305S':[
    bloque(17,[-194.77,-190.205,101,3.638],'#bd7258',cal,[vidrio(.554,.738,'entry')],{
      altos:[balcon(.423,.282),['blind',.91,.158,3.55,5.74,metal]],
      rail:[.68,1.30,3.54,.48],rotulos:[local(.552,.83,2.53,.516)],
      toldos:[[.551,.92,2.51,.95,.32,'#295781','#f9f4e3',.31]],cornice:'#e9d8bd'
    }),
    bloque(17,[-194.08,-193.735,101,3.556],'#bd7258',cal,[cierre(.447,.755)],{
      altos:[['blind',.09,.158,3.55,5.74,metal],balcon(.591,.28)],rail:null,cornice:'#e9d8bd'
    })
  ],
  '0451415QB6305S':[
    bloque(15,[-196.045,-183.72,101,7.827],'#dfa441','#af6040',[vidrio(.268,.399,'entry'),vidrio(.727,.397,'entry')],{
      altos:tres('#e3dfce'),ac:[.365,5.86],
      rotulos:[local(.268,.417,2.54,.58),local(.727,.417,2.54,.58,2)],
      toldos:[[.268,.416,2.54,1.09,.34,'#c93028',null,.258]]
    })
  ],
  '0451416QB6305S':[
    bloque(13,[-197.56,-175.97,101,7.966],'#e1ae96','#b5755e',[vidrio(.27,.406),cierre(.725,.418)],{
      suelo:'#ede7da',ac:[.632,5.86]
    })
  ],
  '0451417QB6305S':[
    bloque(11,[-199.185,-167.62,101,7.317],'#dda089','#f0ccb3',[vidrio(.257,.414,'cloth'),vidrio(.726,.422,'haberdashery')],{
      altos:tres('#dddcd4'),rotulos:[local(.735,.389,2.63,.439)],
      toldos:[[.256,.437,2.53,1.06,.38,'#236c56','#f3eade',.32],[.726,.449,2.53,1.06,.38,'#256f58','#faf2de',.32]]
    })
  ],
  '0451418QB6305S':[
    bloque(9,[-200.56,-160.62,101,6.95],'#c78468','#f1d7ac',[cierre(.285,.42),vidrio(.735,.41,'entry')],{
      altos:tres('#88503c'),suelo:'#d19b54',cornice:'#e0bd88'
    })
  ],
  '0451419QB6305S':[
    bloque(7,[-202.18,-152.34,101,8.151],'#efe1d0','#ebe3d6',[vidrio(.246,.219,'entry','#644431'),['glass',.69,.404,1.02,2.37,'#5b4034','cafe']],{
      suelo:'#795445',board:'panel',ac:[.375,5.61],cornice:'#e0ceb2',
      toldos:terraza(),rotulos:[[1,.5,.884,2.07,.409,2.739]],bar:true
    })
  ],
  '0451420QB6305S':[
    bloque(5,[-203.71,-144.52,101,7.786],'#eadec9','#5278ae',[cierre(.272,.392),cierre(.726,.398)],{
      toldos:terraza(),rotulos:[[1,.5,.886,2.07,.409,2.739]],cornice:'#d6c3a9',pots:true
    })
  ],
  '0451421QB6305S':[
    bloque(3,[-205.32,-136.235,101,7.368],'#ebdfce','#e2cfae',[['glass',.365,.394,.91,2.42,'#514434','cafe'],vidrio(.719,.204,'entry','#463635')],{
      toldos:terraza(),rotulos:[[1,.5,.885,2.07,.409,2.739]],cornice:'#d6c3a9',
      suelo:'#aa5245',planters:[.094,.903],condensers:[.084,.915],bar:true
    })
  ],
  '0451422QB6305S':[
    bloque(1,[-206.48,-130.32,101,4.687],'#eee5d9',cal,[vidrio(.403,.5,'entry','#a7aaab'),['atm',.818,.259,.095,2.34,'#31465b']],{
      altos:[['blind',.308,.225,3.55,5.74,metal],balcon(.755,.232)],
      rail:[.084,.523,3.54,.5],suelo:'#cecbc4',board:'panel',cornice:'#cdbb9f',rotulos:[local(.538,.865,2.46,.619)]
    })
  ],
  '0645601QB6304N':[
    {...edificio43,at:[-185.64,390.41,-92,4.603],bays:[
      hueco(.232,.4),['door',.648,.254,.05,2.31,cal,'bars'],balcon(.404,.254)
    ]},
    {...edificio43,at:[-185.59,399.455,-90,13.49],rotulos:[local(.795,.32,2.57,.493)],bays:[
      hueco(.116,.188),['door',.303,.079,.04,2.3,hierro,'bars'],hueco(.488,.162),
      ['glass',.687,.137,.09,2.43,metal,'entry'],hueco(.881,.158),
      balcon(.085,.108),['fanlight',.289,.146,3.52,5.776,metal],balcon(.486,.106),balcon(.839,.089)
    ],ledge:[.009,.61,3.24,.39]},
    {...edificio43,street:'Calle Virgen del Amparo',at:[-175.26,387.335,-4,20.977],
      rotulos:[local(.623,.334,2.552,.576,2)],bays:[
        hueco(.093,.131),hueco(.259,.113),['door',.383,.071,.04,2.38,hierro,'bars'],
        ['glass',.508,.112,.12,2.49,cal,'arch'],['glass',.658,.128,.09,2.49,cal,'entry'],
        hueco(.827,.134), ...[.091,.251,.409,.574,.729,.88].map(x=>balcon(x,.071))
      ]}
  ],
  '0648118QB6304N':[
    {...banco,at:[-146.315,110.975,-7,10.532],bays:[
      ['glass',.714,.334,.52,2.33,gris,'bank'],['blind',.786,.131,4.08,5.64,metal]
    ]},
    {...banco,at:[-140.425,110.29,-3,1.331]},
    {...banco,at:[-139.1,110.345,7,1.331]},
    {...banco,at:[-137.8,110.615,16,1.332]},
    {...banco,at:[-134.995,112.005,29,4.956],rail:[.235,.669,3.51,.423],
      rotulos:[local(.445,.73,2.619,.555)],bays:[
        ['glass',.266,.35,.377,2.3,gris,'bank'],vidrio(.61,.27,'entry',gris),
        ['atm',.878,.144,.757,1.838,'#a4a8a0'],['blind',.454,.227,3.51,5.58,metal]
      ]},
    {...banco,street:coria,at:[-134.84,117.53,115,9.529],
      copia:[.546,.433,2.619,.555],bays:[
        ['glass',.551,.334,.514,2.3,gris,'bank'],['glass',.82,.15,.514,2.3,gris,'bank'],
        ['blind',.68,.112,4.124,5.6,metal],['louvre',.856,.107,4.561,5.527,'#52514f']
      ]}
  ],
  '0648120QB6304N':[
    {...wapa,at:[-154.615,159.635,115,8.576],rotulos:[local(.233,.42,2.43,.492)],
      rail:[.073,.918,3.12,.366],bays:[
        ['blind',.25,.182,.79,2.272,'#838687','steel'],['blind',.525,.134,.038,2.308,'#848889','steel'],
        ['door',.772,.129,.124,2.401,'#49302a','panel'],
        ...[.255,.525,.77].map(x=>['blind',x,.13,3.174,5.373,metal]),
        ['grille',.94,.04,4.29,5.187,hierro]
      ]}
  ]
};

// Posición del marcador del juego según el mismo vano que recibe las letras.
export function ubicacionLocal(id,slot=1) {
  for(const d of comercios[id] || []){
    const sign=d.rotulos?.find(r=>r[0]===slot);
    if(!sign) continue;
    const [x,z,bearing,L]=d.at, a=bearing*Math.PI/180, u=(sign[1]-.5)*L;
    const out=(sign[5]||0)+.58;
    return [x-u*Math.cos(a)+out*Math.sin(a),z-u*Math.sin(a)-out*Math.cos(a)];
  }
}
