import * as THREE from 'three';
import { PISTA_GINES } from './parks.js';

// Fuente de los elementos, sus colores y disposición relativa, reportaje de 02/10/2024.
// https://www.palomaresdelrio.es/es/actualidad/noticias/Nuevo-Parque-Infantil-en-Palomares-del-Rio-Un-Espacio-Seguro-y-Divertido-para-los-Mas-Pequenos/
// Implantación sobre ground_7_6 (PNOA). Las alturas y los anchos se estiman a
// partir de las fotos. Todo se fusiona en la misma malla cercana de pintura.
const rgb=hex=>new THREE.Color(hex).toArray();
const blue=rgb(0x2068c9), yellow=rgb(0xf5c440), green=rgb(0x16b17e), lime=rgb(0x9aca45);
const silver=rgb(0xbfc4c8), dark=rgb(0x252731), wood=rgb(0x904933), red=rgb(0xde3432);
const orange=rgb(0xf28429), white=rgb(0xf6f5f0);
const sides=[-1,1];

export function buildGines(H,ms,gh,{frameAt,fm,support}) {
  const box=(M,x,y,z,w,h,d,c)=>H.box(ms,'pintura',M,x,y,z,w,h,d,c);
  const piece=(M,g,c)=>ms.geo('pintura',g,M,c);
  const origin=(F,u,v)=>fm(F,u,gh(...F.w(u,v)),v);
  const segment=(M,a,b,r,c)=>{
    const start=new THREE.Vector3(...a),end=new THREE.Vector3(...b);
    const dir=end.clone().sub(start),mid=start.lerp(end,.5);
    const m=new THREE.Matrix4().makeRotationFromQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),dir.clone().normalize()));
    m.setPosition(mid);
    box(H.mul(M,m),0,0,0,r,dir.length(),r,c);
  };
  const castle=frameAt(-362,699,.53);
  const base=origin(castle,0,0);
  // Cuatro torres. Los paneles y el remate dejan huecos entre almenas.
  function tower(u,v,h,flag) {
    const M=H.mul(base,H.tr(u,0,v));
    for (const a of sides) for (const b of sides) {
      box(M,a*.51,h/2-.1,b*.51,.085,h+.2,.085,silver);
      support(castle,u+a*.51-.04,v+b*.51,u+a*.51+.04,v+b*.51,h);
    }
    box(M,0,1.31,0,1.12,.1,1.12,silver);
    box(M,0,h-.19,0,1.12,.06,1.12,yellow);
    for(let k=0;k<4;k++) {
      const wall=H.mul(M,H.rotY(k*Math.PI/2));
      box(wall,0,h-.11,.545,1.1,.23,.05,yellow);
      box(wall,0,2.95,.545,1.1,.89,.05,blue);
      for(const x of [-.444,0,.444]){
        box(wall,x,h+.065,.545,.21,.135,.05,yellow);
        box(wall,x,3.46,.545,.21,.14,.05,blue);
      }
    }
    if(flag) {
      box(M,.5,h+.35,.5,.036,.69,.036,silver);
      box(M,.78,h+.5,.5,.55,.44,.038,flag);
    }
  }
  tower(-1.64,1.32,4.07,yellow); tower(-1.64,-1.32,4.03,green);
  tower(1.64,1.32,3.9,blue); tower(1.64,-1.32,3.92,null);
  // Tubo abierto. Los dos cilindros concéntricos orientan las normales a ambas caras.
  const tube=new THREE.CylinderGeometry(.445,.445,1.65,16,1,true).rotateX(Math.PI/2);
  const tubeM=H.mul(base,H.tr(-1.64,1.83,0));
  piece(tubeM,tube,lime);
  const lining=tube.clone();
  for(let i=0;i<lining.index.count;i+=3) {
    const t=lining.index.getX(i);
    lining.index.setX(i,lining.index.getX(i+1)); lining.index.setX(i+1,t);
  }
  lining.computeVertexNormals(); piece(tubeM,lining,rgb(0x6da530));
  for (const end of [-.79,0,.79])
    piece(H.mul(tubeM,H.tr(0,0,end)),new THREE.TorusGeometry(.446,.027,4,16),lime);
  // Puente elevado y panel amarillo con tres pasos en arco.
  box(base,1.64,1.31,0,1.04,.105,1.63,silver);
  for(const s of sides) {
    box(base,1.64+s*.51,1.77,0,.043,.05,1.66,silver);
    for(let k=1;k<7;k++)
      segment(base,[1.64+s*.51,1.35,-.84+k*.24],[1.64+s*.51,1.77,-.72+k*.24],.022,dark);
    box(base,s*1.64,1.76,1.86,.89,.79,.05,orange);
    box(base,s*1.64,1.76,-1.86,.89,.79,.05,red);
  }
  const arch=new THREE.Shape();
  arch.moveTo(-1.1,0);
  for(let j=0;j<3;j++) arch.quadraticCurveTo(-1.1+(j+.5)*2.2/3,.56,-1.1+(j+1)*2.2/3,0);
  arch.lineTo(1.1,.41); arch.lineTo(-1.1,.41); arch.closePath();
  piece(H.mul(base,H.tr(0,1.97,1.32)),new THREE.ExtrudeGeometry(arch,{depth:.07,bevelEnabled:false,curveSegments:5}),yellow);
  for(let k=-3;k<=3;k++) box(base,k*.334,2.444,1.35,.17,.13,.07,yellow);
  for (const s of sides) {
    for(let j=1;j<=5;j++) box(base,-.73,j*.228,s*1.32,.68,.039,.043,silver);
    box(base,-.39,.67,s*1.32,.055,1.34,.055,silver);
    support(castle,-1.1,s*1.32,-.37,s*1.32,1.4);
  }
  for(const s of sides) for(const end of sides) {
    const M=H.mul(base,H.tr(s*2.15,0,end*1.32),H.rotY(s<0?Math.PI:0));
    const bottom=gh(...castle.w(s*4.52,end*1.32))-gh(...castle.w(0,0))+.19;
    const c=s<0?blue:yellow, len=Math.hypot(2.06,1.36-bottom);
    const ramp=H.mul(M,H.tr(1.03,(1.36+bottom)/2,0),H.rotZ(Math.atan2(bottom-1.36,2.06)));
    box(ramp,0,0,0,len,.065,.63,c);
    for (const side of sides) box(ramp,0,.08,side*.327,len,.205,.048,c);
    box(M,2.325,bottom,0,.57,.07,.68,c);
    support(castle,s*2.15,end*1.32,s*4.74,end*1.32,1.3);
  }
  // Cesta circular suspendida, con travesaño metálico y tapas verdes.
  const swing=frameAt(-378,693,.52), S=origin(swing,0,0);
  box(S,0,2.35,0,3.73,.125,.125,silver);
  for (const s of sides) {
    for(const d of sides) {
      segment(S,[s*1.63,-.12,d*.95],[s*1.63,2.35,0],.13,wood);
      segment(S,[s*.84,2.32,0],[s*.41,.48,d*.37],.025,dark);
    }
    piece(H.mul(S,H.tr(s*1.85,2.36,0)),new THREE.CylinderGeometry(.204,.204,.085,14).rotateZ(Math.PI/2),green);
    support(swing,s*1.63,-.95,s*1.63,.95,2.36);
  }
  piece(H.mul(S,H.tr(0,.485,0)),new THREE.TorusGeometry(.56,.065,5,20).rotateX(Math.PI/2),dark);
  piece(H.mul(S,H.tr(0,.45,0)),new THREE.CylinderGeometry(.535,.41,.109,16),dark);
  support(swing,-.54,0,.54,0,.56);
  // Estructura de trepa con red y escalera.
  const climb=frameAt(-372,689,.55), N=origin(climb,0,0);
  for(const s of sides) {
    for(const e of sides) box(N,s*1.24,1.09,e*.79,.105,2.36,.105,wood);
    box(N,0,2.24,s*.79,2.58,.11,.11,wood);
    box(N,s*1.24,2.24,0,.08,.08,1.63,silver);
    support(climb,s*1.24,-.79,s*1.24,.79,2.22);
  }
  for(let i=-3;i<=3;i++) box(N,.31*i,1.24,.79,.021,1.93,.021,dark);
  for(let j=1;j<=7;j++){
    box(N,0,j*.274,.79,2.49,.018,.018,dark);
    box(N,-1.24,j*.274,0,.038,.038,1.6,silver);
  }
  support(climb,-1.24,.79,1.24,.79,2.24);

  // Pista multideporte: paneles bajos, fondos escalonados, portería retranqueada
  // y tablero con aro. Las aberturas laterales no tienen segmento de colisión.
  const {x,z,angle,halfLength:l,halfWidth:w}=PISTA_GINES;
  const F=frameAt(x,z,angle);
  const board=new THREE.Shape();
  board.moveTo(-.56,-.37); board.lineTo(.56,-.37); board.lineTo(.56,.13);
  board.quadraticCurveTo(.56,.37,.31,.37); board.lineTo(-.31,.37);
  board.quadraticCurveTo(-.56,.37,-.56,.13); board.closePath();
  const boardGeo=new THREE.ExtrudeGeometry(board,{depth:.07,bevelEnabled:false,curveSegments:5}).rotateY(Math.PI/2);
  for (const s of sides) {
    const rot=H.rotY(s>0?0:Math.PI);
    const M=H.mul(fm(F,0,gh(...F.w(s*l,0)),0),rot);
    for(const side of sides) {
      for(let j=0;j<3;j++) {
        const v=side*(2.03+j*1.17), h=j===0?1.88:.94;
        box(M,l,h/2,v,.07,h,1.13,j===1?blue:green);
        box(M,l,h/2-.05,v-side*.585,.085,h+.21,.085,silver);
        box(M,l,h,v,.09,.08,1.19,silver);
      }
      box(M,l,1.23,side*1.45,.105,2.59,.105,silver);
      box(M,l+.5,.97,side*1.45,1.01,2,.07,blue);
      box(M,l+.5,1.996,side*1.45,1.04,.08,.08,silver);
      box(M,l+1,.97,side*1.45,.085,2.13,.085,silver);
      support(F,s*l,side*1.45,s*l,side*w,1.88);
      support(F,s*l,side*1.45,s*(l+1),side*1.45,2);
    }
    box(M,l+1,.95,0,.08,2.09,2.91,blue);
    box(M,l+1,2.01,0,.095,.08,2.99,silver);
    box(M,l,2.54,0,.11,1.05,3.24,blue);
    box(M,l-.03,2,0,.11,.08,3.25,silver);
    piece(H.mul(M,H.tr(l-.13,3.35,0)),boardGeo,white);
    piece(H.mul(M,H.tr(l-.407,3.13,0)),new THREE.TorusGeometry(.24,.019,4,16).rotateX(Math.PI/2),silver);
    box(M,l-.17,3.1,0,.19,.085,.15,silver);
    support(F,s*(l+1),-1.45,s*(l+1),1.45,2);
    const rail=t=>[t,gh(...F.w(s*t,s*w))+.949,w], railFrame=H.mul(fm(F,0,0,0),rot);
    for(let j=0;j<10;j++) {
      const u=(j-4.5)*1.15;
      const panel=H.mul(fm(F,0,gh(...F.w(s*u,s*w)),0),rot);
      box(panel,u,.476,w,1.1,.875,.062,j%2?green:blue);
      box(panel,u-.575,.417,w,.065,1.16,.065,silver);
      if (j===9) box(panel,u+.575,.417,w,.065,1.16,.065,silver);
      segment(railFrame,rail(u-.575),rail(u+.575),.075,silver);
    }

    support(F,-5.75,s*w,5.75,s*w,.96);
  }
}
