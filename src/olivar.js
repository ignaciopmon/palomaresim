// Las coordenadas de la detección original son su clave. No usar el índice:
// los distintos recortes del mapa alteran tanto el orden como el número.
export function integrarOlivares(base, datos) {
  if (!datos?.olivar || !base) return base;
  const clave=(x,z)=>Math.round(x*100)*1000000+Math.round(z*100);
  const retirar=new Set(datos.retirar.map(([x,z])=>clave(x,z)));
  const nuevas=[];
  for (const lote of Object.values(datos.olivar)) {
    for (const [x,z,r,h,perfil] of lote) {
      retirar.add(clave(x,z));
      nuevas.push([x,z,r,h,perfil,'olivar']);
    }
  }
  // Colocar primero los centros medidos antes de desplazar una detección
  // de la calzada. No desplazar los olivos para rellenar una alineación.
  return nuevas.concat(base.filter(([x,z])=>!retirar.has(clave(x,z))));
}

// Dos lotes por celda densa. Las matrices originales siguen disponibles
// para las colisiones. No asignar un objeto Three por árbol o fotograma.
export function repartirOlivos(lote,x,z,radio) {
  if (lote.radio===radio && (x-lote.x)**2+(z-lote.z)**2<16) return;
  lote.x=x; lote.z=z; lote.radio=radio;
  const {mesh,compacto,reg,ids}=lote;
  const m=reg.instanceMatrix.array, c=reg.instanceColor.array;
  mesh.count=compacto.count=0;
  for(let i=0;i<ids.length;i++){
    const id=ids[i], p=id*16;
    const dst=(m[p+12]-x)**2+(m[p+14]-z)**2<radio*radio ? mesh : compacto;
    const j=dst.count++;
    const mat=dst.instanceMatrix.array, color=dst.instanceColor.array;
    for(let k=0;k<16;k++)mat[j*16+k]=m[p+k];
    for(let k=0;k<3;k++)color[j*3+k]=c[id*3+k];
  }
  mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true;
  compacto.instanceMatrix.needsUpdate=compacto.instanceColor.needsUpdate=true;
}
