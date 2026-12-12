// Marco del modelo: +X a la derecha y -Z hacia delante. Con 'YXZ', la
// rotación positiva en Z eleva las ruedas derechas. Las cuatro muestras se
// toman bajo los neumáticos, incluso en los vehículos con ejes asimétricos.
// El llamador reutiliza out para no crear objetos al animar el tráfico.
export function vehicleContact(out, height, x, z, heading, {fz,rz,track}) {
  const fx = Math.sin(heading), fzDir = -Math.cos(heading);
  const dx = -fzDir*track*.5, dz = fx*track*.5;
  const xf=x+fx*fz, zf=z+fzDir*fz, xb=x+fx*rz, zb=z+fzDir*rz;
  const fl=height(xf-dx,zf-dz), bl=height(xb-dx,zb-dz);
  const fr=track ? height(xf+dx,zf+dz) : fl, br=track ? height(xb+dx,zb+dz) : bl;
  const slope=(fl+fr-bl-br)*.5/(fz-rz);
  out.pitch=Math.atan(slope);
  out.roll=track ? Math.atan2(fr+br-fl-bl,2*track*Math.sqrt(1+slope*slope)) : 0;
  out.y=(fl+fr)*.5-slope*fz;
  return out;
}
