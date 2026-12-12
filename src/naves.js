// La primera clave es el número de parcela de la manzana 96451 del Catastro.
// Cada paño se identifica por su centro, normal exterior y longitud. No usar la
// calle más próxima: en los chaflanes llevaría el cartel al testero de la nave.
// Portón [centro, ancho, dintel] y placa [centro, ancho, pie, alto] normalizados
// al alzado visto desde la acera, de izquierda a derecha y de abajo arriba.
const crema='#eee5cd', melon='#e9b786';
const taller=(wall,metal,porton,placa,extra)=>({wall,metal,porton,placa,...extra});
const oficina=(wall,escaparate,extra)=>({
  wall,metal:'#8c2928',porton:[.694,.43,.434],oficina:true,escaparate,...extra
});
const solares=[
  [4,'OV008581',[-1142.91,370.055,115.4,20.379],taller('#f1efe8','#93a3b2',[.67,.24,.71],[.67,.32,.768,.14],{esquina:true}),
    ['ciego',[-1146.525,351.95,7.34,4.85]],
    ['ciego',[-1154.115,362.53,-64.54,24.123]],
    ['ciego',[-1153.29,376.34,-154.09,13.364]]],
  [6,'OV008578',[-1159.515,402.705,123.75,12.761],oficina('#424549','cristal',{oficinas:true}),
    ['lateral',[-1155.305,396.015,115.65,3.073]],
    ['lateral',[-1164.49,387.96,34.1,23.792]]],
  [7,'OV008577',[-1165.845,412.19,123.67,10.046],oficina(crema,'tienda',{aire:2})],
  [8,'OV008570',[-1171.42,420.545,123.75,10.043],oficina(crema,'tienda',{reja:true,aire:3})],
  [9,'OV008573',[-1176.995,428.895,123.71,10.037],oficina(crema,'abierto')],
  [10,'OV008571',[-1182.565,437.245,123.71,10.037],oficina(crema,'abierto',{reja:true})],
  [11,'OV008572',[-1188.13,445.595,123.66,10.032],oficina(crema,'vidrio')],
  [12,'OV008558',[-1193.7,453.94,123.79,10.035],oficina(crema,'vidrio')],
  [13,'OV010084',[-1199.275,462.275,123.77,10.021],oficina(crema,'vidrio')],
  [14,'OV010085',[-1204.84,470.625,123.6,10.048],oficina(crema,'vidrio',{reja:true})],
  [15,'OV010091',[-1213.18,482.25,128.75,7.924],oficina(melon,'ciego',{doble:true}),
    ['pilar',[-1209.16,476.985,125.3,5.33]]],
  [16,'OV010090',[-1220.38,489.82,136.49,13.015],oficina(melon,'ciego',{doble:true})],
  [17,'OV010095',[-1228.74,497.755,136.49,10.037],oficina(melon,'ciego',{placa:[.69,.53,.487,.122]})],
  [18,'OV010094',[-1236.03,504.66,136.61,10.045],oficina(crema,'ciego',{reja:true})],
  [19,'OV010093',[-1243.32,511.565,136.49,10.037],oficina(crema,'ciego',{reja:true})],
  [20,'OV010092',[-1250.6,518.48,136.45,10.044],oficina(crema,'ciego')],
  [21,'OV010100',[-1258.625,526.1,136.51,12.089],oficina(crema,'ciego',{aire:1}),
    ['ciego',[-1285.985,528.05,-127.63,12.627]],
    ['mural',[-1281.01,532.03,137.68,3.03]],
    ['mural',[-1278.595,530.23,148.94,3.024]],
    ['mural',[-1275.87,528.945,160.55,3.033]],
    ['mural',[-1272.935,528.23,172.06,3.039]],
    ['mural',[-1269.925,528.12,-176.2,3.017]],
    ['mural',[-1266.95,528.625,-164.6,3.05]],
    ['mural',[-1264.245,529.645,-153.53,2.759]]],
  [23,'OV010098',[-1296.995,502.29,-44,11.719],taller('#345a9b','#355178',[.709,.376,.696],[.709,.393,.755,.177],{abierto:true,chapa:true,panel:true}),
    ['chapa',[-1295.525,514.705,-124.26,20.195]]],
  [24,'OV010099',[-1288.575,494.155,-44.03,11.697],taller('#c9c2a0','#54665e',[.735,.398,.692],[.502,.58,1.012,.12],{abierto:true,chapa:true,materiales:true})],
  [25,'OV010097',[-1280.715,486.645,-43.31,10.045],taller('#e0dfda','#af3d37',[.732,.446,.706],[.285,.368,.52,.148],{bandera:true})],
  [26,'OV010096',[-1273.405,479.76,-43.26,10.038],taller('#a6d196','#408154',[.727,.443,.69],[.35,.61,.725,.23],{abierto:true,aire:true})],
  [27,'OV010089',[-1266.1,472.875,-43.34,10.038],taller('#ecebe6','#444c50',[.726,.455,.702],[.37,.64,.765,.165])],
  [28,'OV010088',[-1258.785,465.975,-43.31,10.074],taller('#222325','#1d2829',[.713,.45,.676],[.71,.467,.718,.196],{aire:true})],
  [29,'OV010087',[-1250.51,459.01,-43.32,11.545],taller('#eeece5','#20376b',[.783,.369,.693],[.505,.887,.751,.173],{abierto:true,dos:true}),
    ['ciego',[-1244.9,452.935,-56.31,5.084]]],
  [30,'OV010086',[-1241.215,446.25,-56.29,10.145],taller('#373a40','#ad302c',[.722,.459,.706])],
  [31,'OV010083',[-1235.625,437.855,-56.39,10.026],taller('#738294','#476777',[.722,.456,.704])],
  [32,'OV010082',[-1230.065,429.515,-56.23,10.021],taller('#d8d8d4','#5a6066',[.721,.454,.696],[.488,.868,.738,.176])],
  [33,'OV010081',[-1223.945,420.34,-56.35,12.037],taller('#8a9a6a','#4c635b',[.776,.378,.702])],
  [34,'OV008574',[-1217.27,410.33,-56.26,12.026],taller('#242629','#282b30',[.773,.378,.702],[.514,.653,.737,.203])],
  [35,'OV008575',[-1210.6,400.325,-56.36,12.023],taller('#ecebe6','#1e5191',[.779,.384,.694],[.486,.836,.744,.173],{abierto:true,aire:true,azul:true})],
  [36,'OV008576',[-1204.49,391.15,-56.31,10.023],taller('#e9e7dd','#5894bc',[.768,.395,.694],null,{abierto:true,azul:true})],
  [37,'OV008580',[-1198.925,382.8,-56.33,10.046],taller('#e8e6e0','#4f86c6',[.648,.41,.69],[.49,.936,.752,.189],{abierto:true,aire:true,azul:true})],
  [38,'OV008579',[-1193.61,374.285,-59.73,10.039],taller('#e7e5df','#7aa5c0',[.694,.432,.704]),
    ['ciego',[-1182.71,375.62,34.11,20.219]]],
];

export const naves={}, vados=[];
for (const [numero,id,at,datos,...lados] of solares) {
  const ref='96451'+String(numero).padStart(2,'0')+'QB5394N';
  const d={nave:true,id,ref,numero,at,...datos};
  const faces=naves[id]=[d];
  let mural=0;
  for(const [tipo,at] of lados){
    faces.push({nave:true,ref,at,tipo,wall:d.wall,metal:d.metal,offset:mural});
    if(tipo==='mural')mural+=at[3];
  }
  const [x,z,grados,L]=at, a=grados*Math.PI/180, nx=Math.sin(a),nz=-Math.cos(a);
  const [u,w]=d.porton;
  const t=(u-.5)*L;
  vados.push({ref,x:x+nz*t,z:z-nx*t,nx,nz,width:w*L,datos:d});
}
export const patiosNave=new Map(vados.filter(v=>!v.datos.oficina && !v.datos.esquina).map(v=>[v.ref,v]));

// Proyección del portón sobre el lindero paralelo de Umbrete. Hay un patio
// de unos cinco metros entre ambos, y dos accesos contiguos en Toldos.
export function entradaNave(v,st) {
  const {A,B,t0,t1,n}=st;
  if(n[0]*v.nx+n[1]*v.nz<.96)return;
  const ux=B[0]-A[0], uz=B[1]-A[1], l=Math.hypot(ux,uz);
  const m=(t1-t0)*l;
  const center=((v.x-A[0])*ux+(v.z-A[1])*uz)/l-t0*l;
  if(center<0 || center>m || m<3.6)return;
  const width=Math.min(v.width+.46,m-.46);
  return {center:Math.max(width/2+.22,Math.min(m-width/2-.22,center)),width};
}

// La ortofoto PNOA sitúa el arbolado en la mediana de Puebla del Río.
// En los retranqueos hay vehículos y material, sin árboles en los talleres.
export function anteNave(x,z) {
  if(x < -1310 || x > -1128 || z < 343 || z > 547)return false;
  for(const {nx,nz,datos:{at:[a,b,,L],oficina,esquina}} of vados){
    const r=(x-a)*nx+(z-b)*nz;
    if(r>-.3 && r<(oficina || esquina ? 4.7:7.6) && Math.abs((x-a)*nz-(z-b)*nx)<L*.5+.15)return true;
  }
  return false;
}

// Reservar también las bocas que no tienen cancela física. Nunca añadir
// el vado virtual a la lista de obstáculos del jugador o de los peatones.
export function vadosNaves(town){
  const ids=new Set(town.buildings.map(b=>b.id));
  const out=[];
  for(const {nx,nz,width,x,z,datos:d} of vados){
    if(!ids.has(d.id))continue;
    const gap=d.oficina||d.esquina ? 0 : 5;
    const u=x+nx*gap, v=z+nz*gap, w=width/2;
    out.push(Object.assign([u-w*nz,v+w*nx,u+w*nz,v-w*nx],{nx,nz,tipo:'porton'}));
  }
  return out;
}

export function matchNave(id,x,z,nx,nz,len) {
  return naves[id]?.find(({at:[u,v,deg,L]})=>{
    const a=deg*Math.PI/180;
    return Math.abs(L-len)<.03 && Math.hypot(u-x,v-z)<.03 && nx*Math.sin(a)-nz*Math.cos(a)>.9999;
  });
}

// Bandas solares delineadas en PNOA-MA sobre la ventana de 116 m
// [759437,4134279,759553,4134395], a seis muestras por metro.
// Cada hilera va de izquierda a derecha por su eje. Algunas cruzan fincas.
const paneles=[
  [341,280,361],[335,291,375],[328,302,388],[320,312,401],[314,323,414],
  [303,334,312],[320,334,410],[296,344,335],[342,345,407],[288,355,346],
  [353,356,401],[281,366,360],[370,366,400],[271,377,373],[260,389,372],
  [261,400,280],[286,400,371],[254,411,295],[304,411,366],[249,422,310],
  [317,422,361],[241,432,321],[234,443,335],[242,454,332],[257,465,330],
  [276,475,326],[290,486,320],[532,252,576,242,11],[540,281,640,262,12],[573,304,619,297,6],
  [434,359,493,340,10],[470,386,530,369,10],[509,408,536,401,10]
];

// Recortar cada banda contra el polígono convexo de su nave para que
// siga las cotas LiDAR a ambos lados de la junta de las cubiertas.
export function solarNave(numero,ring,y,buf,lod){
  if(!(numero>=32 && numero<=35 || numero>=6 && numero<=9))return;
  const sense=Math.sign(ring.reduce((s,[x,z],i)=>{
    const [u,v]=ring.at(i-1);return s+u*z-v*x;
  },0));
  function draw(q,altura,color){
    for(let i=0;i<ring.length && q.length;i++){
      const [x,z]=ring.at(i-1), [u,v]=ring[i];
      const dist=([a,b])=>sense*((u-x)*(b-z)-(v-z)*(a-x));
      const next=[];
      let a=q.at(-1), da=dist(a);
      for(const b of q){
        const db=dist(b);
        if((da<0)!==(db<0)){
          const t=da/(da-db);
          next.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);
        }
        if(db>=0)next.push(b);
        a=b; da=db;
      }
      q=next;
    }
    if(q.length<3)return;
    const k=buf.pos.length/3;
    for(const [x,z] of q){
      buf.pos.push(x,altura,z);buf.nor.push(0,1,0);buf.col.push(...color);
    }
    for(let j=2;j<q.length;j++)buf.idx.push(k,k+j-1,k+j);
  }
  for(const [x,z,u,v=z,w=6] of paneles){
    if((numero>=32)!==(x<420))continue;
    const L=Math.hypot(u-x,v-z), dx=(u-x)/L, dz=(v-z)/L;
    const at=(a,b)=>[-1263+(x+a*dx-b*dz)/6,355+(z+a*dz+b*dx)/6];
    const band=(a,b,r)=>[at(a,-r),at(a,r),at(b,r),at(b,-r)];
    draw(band(0,L,w/2),y+.061,lod?[.062,.056,.075]:[.26,.27,.29]);
    if(lod)continue;
    const count=Math.max(1,Math.round(L/(w>8 ? 6.5:9.75)));
    for(let i=0;i<count;i++){
      draw(band(i*L/count+.19,(i+1)*L/count-.19,w/2-.22),y+.082,[.047,.042,.063]);
    }
  }
}
