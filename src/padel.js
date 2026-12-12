// Complejo de la Zarza Córdoba. Ejes locales de la alineación de Almensilla.
// Plano 02, sección S1 y pista tipo 03 del expediente municipal. El eje de
// la pista nororiental se ha girado según la ortofoto del recinto construido.
export const PADEL={x:-1292.57,z:406.86,angle:.47952};
// Contorno de las siete fincas de Huévar 45. Solo se usa en el plano
// y en la identificación al caminar, incluidas las zonas entre pistas.
export const clubPadel={
  k:'club_padel',n:'Palomares Pádel Club',
  p:[[-1291.16,372.15],[-1265.82,385.41],[-1264.64,383.14],[-1235.15,404.06],
    [-1246.34,420.85],[-1251.99,429.32],[-1258.75,439.47],[-1284.91,421.89],
    [-1285.09,421.77],[-1309.89,407.59],[-1305.27,398.83],[-1300.62,390.03],[-1295.89,381.09]]
};
// Centros de los paños de valla que dan a las dos calles. La normal
// apunta hacia la acera, donde queda libre la prolongación de cada paso.
export const accesosPadel=[
  {x:-1299.87,z:388.92,nx:-.884,nz:-.467,w:2.38},
  {x:-1245.66,z:419.57,nx:.832,nz:.555,w:2.88}
];
export function pasoPadel(x,z,margen=0){
  if(x < -1315 || x > -1232 || z < 372 || z > 436)return false;
  for(const a of accesosPadel){
    const dx=x-a.x,dz=z-a.z,d=dx*a.nx+dz*a.nz;
    if(d>=-3-margen && d<8+margen && Math.abs(dx*a.nz-dz*a.nx)<a.w/2+margen)return true;
  }
  return false;
}
export function vadosPadel(town){
  if(!town.areas?.some(q=>q.padel))return [];
  return accesosPadel.map(({x,z,nx,nz,w})=>{
    const a=w/2;
    return Object.assign([x-nz*a,z+nx*a,x+nz*a,z-nx*a],{tipo:'porton',nx,nz});
  });
}
const c=Math.cos(PADEL.angle), s=Math.sin(PADEL.angle);
export const puntoPadel=(u,v)=>[PADEL.x+c*u-s*v,PADEL.z+s*u+c*v];
export const pistasPadel=[
  [-2.32,-1.98], [10.26,-1.58], [21.72,-1.14], [34.08,.94],
  [10.05,-24.25,true], [34.87,-20.01]
];
export function ejesPadel(x,z){
  const u=x-PADEL.x,v=z-PADEL.z;
  return [c*u+s*v,c*v-s*u];
}

// Plataformas niveladas. El paso central cambia de dirección entre las
// dos filas de pistas. Misma función para las juntas de la malla y los pies.
export const SOLERA=[[-30.5,20.54,22.3],[-18,20.54,22.3],[-12,15.59,16.33],[9.16,15.59,16.33]];
export function cotaPadel(x,z,suelo=NaN){
  if(x < -1315 || x > -1232 || z < 369 || z > 441)return NaN;
  const [u,v]=ejesPadel(x,z);
  if(v < -30.5 || v > 11.46 || (v>9.16 && u<27.4))return NaN;
  if(u < -12.4)return u < -14.75 ? NaN : 48.34+(suelo-48.34)*(-12.4-u)/2.35;
  if(u > 42.6)return u > 45 ? NaN : 47.54+(suelo-47.54)*(u-42.6)/2.4;
  const t=Math.max(0,Math.min(1,(v+18)/6)), a=20.54-4.95*t,b=22.3-5.97*t;
  return 48.34-.8*Math.max(0,Math.min(1,(u-a)/(b-a)));
}
export function incluirPadel(town){
  if(!town.parcels?.some(q=>q.id==='9545924QB5394N')||town.areas.some(q=>q.padel))return;
  for(const [x,z,cross] of pistasPadel){
    const l=cross?10:5,w=cross?5:10;
    town.areas.push({k:'pitch',padel:true,p:[[-l,-w],[l,-w],[l,w],[-l,w]].map(([u,v])=>puntoPadel(x+u,z+v))});
  }
}
