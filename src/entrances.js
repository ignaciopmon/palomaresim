// AD.Address de Catastro distingue una entrada de un punto de parcela.
// Solo proyectamos perpendicularmente sobre paños cercanos, sin desplazar el
// portal a lo largo de la calle para hacerlo caber ni doblar una esquina.
export function matchEntrances(faces, addresses, limit = .6) {
  const size = 12, grid = new Map(), nearest = new Map();
  const cell = v => Math.floor(v / size);
  const key = (i,j) => i * 65536 + j;
  for (const a of addresses || []) {
    if (a.k !== 'e' || !a.p) continue;
    const k = key(cell(a.p[0]),cell(a.p[1]));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(a);
  }
  for (const f of faces) {
    if (f.len < 2.5 || f.b?.surveyMissing) continue;
    const [x,z] = f.a, [x1,z1] = f.c;
    const ux = (x1-x)/f.len, uz = (z1-z)/f.len;
    for (let i=cell(Math.min(x,x1)-limit); i<=cell(Math.max(x,x1)+limit); i++) {
      for (let j=cell(Math.min(z,z1)-limit); j<=cell(Math.max(z,z1)+limit); j++) {
        const points = grid.get(key(i,j));
        if (!points) continue;
        for (const a of points) {
          const dx = a.p[0]-x, dz = a.p[1]-z;
          const t = dx*ux + dz*uz, d = Math.abs(dx*uz - dz*ux);
          if (d > limit || t < 0 || t > f.len) continue;
          const prev = nearest.get(a);
          if (!prev || d < prev.d) nearest.set(a,{f,t,d,a});
        }
      }
    }
  }
  // Una textura periódica no puede representar dos entradas independientes.
  // Tampoco se reasigna un punto de esquina al edificio contiguo.
  const byFace = new Map();
  for (const m of nearest.values()) {
    if (byFace.has(m.f)) byFace.set(m.f, null);
    else byFace.set(m.f, m);
  }
  return byFace;
}

// El centro del paso peatonal debe seguir en t incluso cuando comparte un
// frente con el portón. Dejar sitio para los dos pilares de los extremos.
export function gateLayout(length,t,paired) {
  const margin = .7, walk = 1, total = walk + .45 + 2.9;
  if (Math.min(t,length-t) < margin + walk/2) return null;
  if (paired && Math.max(t,length-t) >= total - walk/2 + margin) {
    const carFirst = t > length/2;
    return { center: t + (carFirst ? -1 : 1)*(total-walk)/2, width:total, carFirst };
  }
  return { center:t, width:walk, carFirst:null };
}

// Prolongar el hueco del portón hacia la calzada. Se consulta una sola vez
// al repartir el aparcamiento. La longitud del coche puede invadir el paso
// aunque el centro quede varios metros a un lado.
export function drivewayIndex(segments = []) {
  const cells = new Map(), cell = x => Math.floor(x/16);
  for (const s of segments) {
    if (s.tipo !== 'porton' || s.nx == null) continue;
    const depth = 2.5;
    const g = {x:(s[0]+s[2])/2+depth*s.nx, z:(s[1]+s[3])/2+depth*s.nz,
      nx:s.nx,nz:s.nz,w:Math.hypot(s[2]-s[0],s[3]-s[1])/2,depth};
    const radius = Math.hypot(g.depth,g.w)+4;
    for (let i=cell(g.x-radius);i<=cell(g.x+radius);i++) for (let j=cell(g.z-radius);j<=cell(g.z+radius);j++) {
      const k = i*65536+j;
      if (!cells.has(k)) cells.set(k,[]);
      cells.get(k).push(g);
    }
  }
  return ({x,z,heading},length,width) => {
    const gates = cells.get(cell(x)*65536+cell(z));
    if (!gates) return false;
    const fx=Math.sin(heading), fz=-Math.cos(heading), hl=length/2, hw=width/2;
    for (const {x:gx,z:gz,nx,nz,w,depth} of gates) {
      // Ejes separadores de las dos cajas orientadas en el plano horizontal.
      const dx=x-gx, dz=z-gz, cos=Math.abs(nx*fx+nz*fz), sin=Math.abs(nx*fz-nz*fx);
      if (Math.abs(dx*nx+dz*nz) >= depth + hl*cos + hw*sin) continue;
      if (Math.abs(dx*nz-dz*nx) >= w + hl*sin + hw*cos) continue;
      if (Math.abs(dx*fx+dz*fz) >= hl + depth*cos + w*sin) continue;
      if (Math.abs(dx*fz-dz*fx) >= hw + depth*sin + w*cos) continue;
      return true;
    }
    return false;
  };
}
