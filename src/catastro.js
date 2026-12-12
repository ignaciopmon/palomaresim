// El fichero complementa únicamente el recorte de Palomares. Mantener el
// identificador del juego y el orden común a geometría, alturas y cubiertas.
export function integrarCatastro(town, catalogo, lidar, roofs) {
  if(!catalogo)return;
  town.pools.push(...catalogo.pools);
  town.addresses.push(...catalogo.addresses);
  for(const b of town.buildings){
    const ficha=catalogo.buildings[b.id];
    if(!ficha)continue;
    b.cat=ficha.ref;
    b.parts=ficha.parts.map(({p,f})=>({p,f}));
    lidar[b.id]=ficha.parts.map(q=>q.height);
    roofs[b.id]=ficha.parts.map(q=>q.roof);
  }
}
