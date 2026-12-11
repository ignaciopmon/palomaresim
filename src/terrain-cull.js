import * as THREE from 'three';

// Todas las teselas de 400 m tienen la misma topología. Compartir los índices
// de origen. Cada tesela conserva un único búfer de salida y una sola llamada.
const layouts = new Map();
function layout(seg,src) {
  if (layouts.has(seg)) return layouts.get(seg);
  const blocks = [], step = Math.ceil(seg/5);
  for (let j=0; j<seg; j+=step) for (let i=0; i<seg; i+=step) {
    const endX = Math.min(seg,i+step), endZ = Math.min(seg,j+step);
    const indices = new src.constructor((endX-i)*(endZ-j)*6);
    for (let z=j; z<endZ; z++) {
      indices.set(src.subarray((z*seg+i)*6,(z*seg+endX)*6),(z-j)*(endX-i)*6);
    }
    blocks.push({i,j,endX,endZ,indices});
  }
  // Mantener los faldones completos para que no se abran costuras con el relieve lejano.
  const data = { blocks, skirt:src.slice(6*seg*seg) };
  layouts.set(seg,data);
  return data;
}

export function terrainCuller(geometry,seg) {
  const {min,max} = geometry.boundingBox;
  const dx = (max.x-min.x)/seg, dz = (max.z-min.z)/seg;
  const ix = geometry.index.setUsage(THREE.DynamicDrawUsage);
  const {blocks,skirt} = layout(seg,ix.array);
  const boxes = blocks.map(({i,j,endX,endZ})=>new THREE.Box3(
    new THREE.Vector3(min.x+i*dx,min.y,min.z+j*dz),
    new THREE.Vector3(min.x+endX*dx,max.y,min.z+endZ*dz)));
  let prev = -1;
  return frustum => {
    let mask = 0;
    for (let i=0; i<boxes.length; i++) if (frustum.intersectsBox(boxes[i])) mask |= 1<<i;
    if (mask === prev) return;
    prev = mask;
    let n = 0;
    for (let i=0; i<blocks.length; i++) if (mask & (1<<i)) {
      const buf = blocks[i].indices;
      ix.array.set(buf,n);
      n += buf.length;
    }
    ix.array.set(skirt,n);
    n += skirt.length;
    geometry.setDrawRange(0,n);
    ix.clearUpdateRanges();
    ix.addUpdateRange(0,n);
    ix.needsUpdate = true;
  };
}
