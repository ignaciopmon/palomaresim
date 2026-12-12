import * as THREE from 'three';

// Una sola textura para cuatro llantas y 40 matrículas ficticias. En los aparcados
// se fusionan ambas piezas en el lote que ya se usaba para las dos matrículas.
const alphabet='BCDFGHJKLMNPRSTVWXYZ';
export function plateText(i) {
  if (!i) return '4271 KBN';
  const n=(7919*i+1317)%10000;
  return String(n).padStart(4,'0')+' '+alphabet[8+i%6]+alphabet[(7*i+2)%20]+alphabet[(3*i+9)%20];
}
function paintPlate(g, i) {
  g.save(); g.translate(256*(i%4),260+64*Math.floor(i/4));
  g.fillStyle='#f4f4f0'; g.fillRect(0,-4,256,64);
  g.fillStyle='#173b93'; g.fillRect(4,0,29,56);
  g.fillStyle='#ffdc45';
  for(let k=0;k<12;k++) {
    const a=k*Math.PI/6;
    g.fillRect(17+Math.cos(a)*9,16+Math.sin(a)*9,2,2);
  }
  g.fillStyle='#fff'; g.font='bold 14px Arial'; g.textAlign='center'; g.fillText('E',18,47);
  g.strokeStyle='#24282c'; g.lineWidth=2; g.strokeRect(4,1,248,54);
  g.fillStyle='#121519'; g.font='bold 43px "DejaVu Sans Mono", monospace';
  g.fillText(plateText(i),142,43,199);
  g.restore();
}
function alloy(g, i) {
  g.save(); g.translate(i*256+128,128);
  const circle=(r,color,x=0,y=0)=>{
    g.fillStyle=color; g.beginPath(); g.arc(x,y,r,0,Math.PI*2); g.fill();
  };
  const silver=g.createLinearGradient(-94,-96,80,86);
  ['#777b83','#e5e7ea','#93969d','#e3e5e7','#a4a8ae'].forEach((c,j)=>silver.addColorStop(j*.25,c));
  circle(126,'#24262b'); circle(121,silver); circle(111,'#696e75'); circle(106,'#15171a');
  circle(91,'#424347');
  for(let r=47;r<=90;r+=5) {g.strokeStyle='#626467';g.lineWidth=.85;g.beginPath();g.arc(0,0,r,0,2*Math.PI);g.stroke();}
  const n=[5,7,10,6][i];
  for(let j=0;j<n;j++){
    g.rotate(Math.PI*2/n);
    const s=i===2?6:11;
    g.beginPath();g.moveTo(-14,-18); g.lineTo(-s-2,-112);g.lineTo(s+2,-112);g.lineTo(14,-18);g.closePath();
    g.lineWidth=6;g.strokeStyle='#242629';g.stroke(); g.fillStyle=silver;g.fill();
    g.beginPath();g.moveTo(-12,-34);g.lineTo(-s,-109);g.lineWidth=2;g.strokeStyle='#fff9';g.stroke();
    if(i===1||i===3){g.beginPath();g.moveTo(0,-48);g.lineTo(-6,-106);g.lineTo(6,-106);g.closePath();g.fillStyle='#26282c';g.fill();}
  }
  circle(36,'#484d54');circle(34,silver);
  for(let j=0;j<5;j++) {
    g.rotate(Math.PI*.4); circle(5.6,'#33363b',0,25); circle(3,'#93979b',0,25);
  }
  circle(16,'#686d73');circle(14,'#2c3037');circle(10,silver);
  g.restore();
}
let atlas, material;
export function vehicleDetails() {
  if (material) return material;
  if(!atlas && typeof document!=='undefined') {
    const c=document.createElement('canvas'); c.width=c.height=1024;
    const g=c.getContext('2d');
    for(let i=0;i<4;i++) alloy(g,i);
    for(let i=0;i<40;i++) paintPlate(g,i);
    // Últimas dos filas: reflectores y rejilla del frontal.
    drawLenses(g);
    atlas=new THREE.CanvasTexture(c); atlas.colorSpace=THREE.SRGBColorSpace; atlas.anisotropy=4;
  }
  const m=new THREE.MeshStandardMaterial({map:atlas||null,roughness:.43,metalness:.18});
  m.onBeforeCompile=shader=>{
    const decl='#ifdef USE_INSTANCING\nattribute float vehicleId;\n#endif\n';
    // El jugador conserva la fila 0. El tráfico usa el id del vehículo.
    // Los aparcados usan su índice original incluso después de compactar la vista.
    shader.vertexShader=decl+shader.vertexShader.replace('#include <uv_vertex>',`
      #include <uv_vertex>
      #if defined(USE_MAP) && defined(USE_INSTANCING)
        float variant = vehicleId;
        if (vMapUv.y > 0.75) {
          vMapUv.x += mod(variant,4.)*.25;
        } else if (vMapUv.y > 0.125) {
          float id = 1. + mod(variant,39.);
          vMapUv += vec2(mod(id,4.)*.25, -floor(id*.25)*.0625);
        }
      #endif
    `);
  };
  m.customProgramCacheKey=()=> 'vehicle-detail-1';
  material=m;
  return m;
}
export function plateUV(geo) {
  const uv=geo.attributes.uv;
  for(let i=0;i<uv.count;i++) uv.setXY(i,(4+248*uv.getX(i))/1024,(708+56*uv.getY(i))/1024);
  return geo;
}
// Se proyecta antes de transformar la rueda al eje X del vehículo.
export function rimUV(geo, radius) {
  const {position:p,uv}=geo.attributes;
  for(let i=0;i<p.count;i++) uv.setXY(i,.125+.118*p.getX(i)/radius,.875+.118*p.getZ(i)/radius);
  return geo;
}

function drawLenses(g) {
  g.save(); g.translate(0,896);
  g.fillStyle='#212631'; g.fillRect(0,0,1024,128);
  for(let k=0;k<2;k++) {
    g.save();g.translate(256*k,0);
    const bg=g.createLinearGradient(0,0,0,128);
    (k?['#891711','#fc4333','#a30c0c','#69100c']:['#465761','#ced4db','#657481','#c5c6c3']).forEach((c,j)=>bg.addColorStop(j/3,c));
    g.fillStyle=bg;g.fillRect(4,4,248,120);
    if(k) {
      for(let i=12;i<246;i+=12)for(let y=24;y<115;y+=18){
        g.fillStyle='#57060a';g.fillRect(i,y,10,14);g.fillStyle='#f84c31';g.fillRect(i+1,y+1,8,7);
      }
    } else for(const x of [70,167]) {
      const r=g.createRadialGradient(x,65,0,x,65,45);
      ['#f0fcff','#607d93','#243945','#a9bbc1','#f0f3f5','#303c49'].forEach((c,j)=>r.addColorStop(j/5,c));
      g.fillStyle=r;g.beginPath();g.arc(x,65,45,0,Math.PI*2);g.fill();
      g.fillStyle='#fff9';g.fillRect(x-12,44,15,7);
    }
    g.fillStyle=k?'#ffd6bc':'#f3a347';g.fillRect(221,24,28,76);
    g.fillStyle='#ffffffbd';g.fillRect(8,10,230,6);
    g.restore();
  }
  g.fillStyle='#111416';g.fillRect(512,0,512,128);
  for(let y=7;y<128;y+=20) {
    g.fillStyle='#44484c';g.fillRect(512,y,512,8);g.fillStyle='#878c90';g.fillRect(512,y,512,2);
  }
  g.restore();
}

export function lightUV(geo, slot) {
  geo.computeBoundingBox();
  const {min,max}=geo.boundingBox, p=geo.attributes.position;
  const uv=new THREE.BufferAttribute(new Float32Array(p.count*2),2);
  for(let i=0;i<p.count;i++) {

    const edge = Math.abs(geo.attributes.normal.getZ(i))<.5;
    const u=(p.getX(i)-min.x)/(max.x-min.x), v=(p.getY(i)-min.y)/(max.y-min.y);
    if(edge) {uv.setXY(i,.51,.003); continue;}
    uv.setXY(i,(256*slot+4+u*(slot===2?504:248))/1024,(4+120*v)/1024);
  }
  geo.setAttribute('uv',uv);
  return geo;
}
