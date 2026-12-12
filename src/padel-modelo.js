import * as THREE from 'three';
import { PADEL, pistasPadel, SOLERA, cotaPadel, puntoPadel } from './padel.js';

const color=hex=>new THREE.Color(hex).toArray();
const acero=color(0x26374a), cal=color(0xe4e1d4), borde=color(0x94938a), arena=color(0x819374);

function pavimento(){
  // El mismo atlas sirve para las pistas y los pasos. La arena clara se
  // acumula en los fondos y a los lados, como en la ortofoto del recinto.
  const W=256, a=new Uint8Array(W*W*2*4);
  let seed=137;
  for(let i=0;i<a.length;i+=4){
    seed=Math.imul(seed,1664525)+1013904223|0;
    const grain=176+(seed>>>26);
    const x=(i/4%W+.5)/W,y=(Math.floor(i/4/W)+.5)/W;
    let sand=0;
    if(y>=1){
      const u=x*20-10,v=(y-1)*10-5;
      const wave=Math.sin(u*1.72+Math.sin(v*1.6))*.16+Math.cos(v*3.6+u*.44)*.12;
      sand=Math.max(0,Math.min(1,.08+wave+.42*Math.pow(x*2-1,4)+
        .56*Math.pow(v/5,6)+.25*Math.exp(-((Math.abs(u)-7)**2)*.7)));
    }
    a[i]=Math.min(255,grain+80*sand);
    a[i+1]=Math.min(255,grain+44*sand);
    a[i+2]=grain*(1-.33*sand);
    a[i+3]=255;
  }
  const t=new THREE.DataTexture(a,W,W*2);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.generateMipmaps=true;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;
  t.needsUpdate=true;
  return new THREE.MeshStandardMaterial({map:t,roughness:.89,vertexColors:true});
}

export function buildPadel(H,far,near,ground,mats,{frameAt,fm,support,segRect}){
  const {x,z,angle}=PADEL, base=frameAt(x,z,angle);
  const close=near(x+19,z,174);
  mats.padel=pavimento();
  mats.cristalPadel=new THREE.MeshStandardMaterial({color:0x829eaa,roughness:.17,
    transparent:true,opacity:.22,depthWrite:false,forceSinglePass:true,side:THREE.DoubleSide});
  const vertex=(F,u,v,y)=>{
    const [x,z]=F.w(u,v);
    return [x,y??ground(x,z)+.02,z];
  };
  const top=(M,p,col,cancha=false)=>M.quad('padel',...p,
    cancha?[[0,.503],[1,.503],[1,.997],[0,.997]]:[[0,.002],[1,.002],[1,.498],[0,.498]],[0,1,0],col);
  const roof=(F,x0,x1,z0,z1,h,col)=>top(far,[[x0,z0],[x1,z0],[x1,z1],[x0,z1]]
    .map(([u,v])=>vertex(F,u,v,h)),col);
  const A=48.34,B=47.54;
  const P=(u,v,h)=>vertex(base,u,v,h);
  for(let i=1;i<SOLERA.length;i++){
    const [a,l,r]=SOLERA[i-1],[b,L,R]=SOLERA[i];
    top(far,[P(-12.4,a,A),P(l,a,A),P(L,b,A),P(-12.4,b,A)],arena);
    top(far,[P(r,a,B),P(42.6,a,B),P(42.6,b,B),P(R,b,B)],arena);
    top(far,[P(l,a,A),P(r,a,B),P(R,b,B),P(L,b,A)],borde);
  }
  roof(base,27.4,42.6,9.16,11.46,B,arena);
  for(const [u,e,h,end] of [[-12.4,-14.75,A,9.16],[42.6,45,B,11.46]]){
    const n=Math.ceil((end+30.5)/1.4);
    for(let i=0;i<n;i++){
      const a=i*(end+30.5)/n-30.5,b=(i+1)*(end+30.5)/n-30.5;
      top(far,[P(u,a,h),P(e,a),P(e,b),P(u,b,h)],arena);
    }
  }
  function faldon(u,v,x,z,h,k=h){
    const a=P(u,v,h),b=P(x,z,k);
    far.quad('pintura',a,b,[b[0],k-2.6,b[2]],[a[0],h-2.6,a[2]],null,null,borde);
    support(base,u,v,x,z,1.65);
    const L=Math.hypot(u-x,v-z);
    close.quad('malla',a,b,[b[0],k+1.65,b[2]],[a[0],h+1.65,a[2]],
      [[0,0],[L*6,0],[L*6,9.9],[0,9.9]]);
    const m=Math.ceil(L/3);
    for(let i=0;i<=m;i++){
      const t=i/m;
      H.box(close,'pintura',fm(base,u+(x-u)*t,h+(k-h)*t,v+(z-v)*t),0,.825,0,.063,1.65,.063,acero);
    }
  }
  faldon(42.6,-30.5,22.3,-30.5,B);
  faldon(22.3,-30.5,20.54,-30.5,B,A);
  faldon(20.54,-30.5,-12.4,-30.5,A);
  faldon(-12.4,9.16,15.59,9.16,A);
  faldon(15.59,9.16,16.33,9.16,A,B);
  faldon(16.33,9.16,27.4,9.16,B);
  faldon(27.4,9.16,27.4,11.46,B);
  faldon(27.4,11.46,42.6,11.46,B);

  for(const [index,[u,v,lateral]] of pistasPadel.entries()){
    const [cx,cz]=puntoPadel(u,v), F=frameAt(cx,cz,angle+(lateral?0:Math.PI/2));
    const y=cotaPadel(cx,cz)+.028, M=fm(F,0,y,0);
    const pos=(u,v,h)=>vertex(F,u,v,y+h);
    const bar=(u,h,v,l,b,w,col=acero)=>H.box(close,'pintura',M,u,h,v,l,b,w,col);
    const panel=(type,u,v,x,z,h0,h1)=>{
      const w=Math.hypot(x-u,z-v)*6, h=(h1-h0)*6;
      close.quad(type,pos(u,v,h0),pos(x,z,h0),pos(x,z,h1),pos(u,v,h1),[[0,0],[w,0],[w,h],[0,h]]);
    };
    top(far,[pos(-10,-5,0),pos(10,-5,0),pos(10,5,0),pos(-10,5,0)],
      color(index===4?0x58759b:0x697fa8),true);
    // Paños azules junto a las puertas visibles en PNOA. No se prolongan
    // sobre la rampa central ni sobre el estrecho pasillo entre 3 y 4.
    for(const dir of [[1,-1],[],[],[-1],[1],[-1,1]][index]){
      const width=index===0&&dir<0 ? 2.54 : 2.65;
      roof(F,-1.86,1.86,5*dir,(5+width)*dir,y-.007,color(0x415b84));
    }
    roof(F,-7.2,7.2,-.025,.025,y+.012,cal);
    for(const dir of [-1,1]){
      const x=dir*10,v=dir*5;
      roof(F,dir*7-.025,dir*7+.025,-5,5,y+.012,cal);
      support(F,x,-5,x,5,4);
      panel('cristalPadel',x,-5,x,5,0,3);
      panel('malla',x,-5,x,5,3,4);
      for(const h of [.07,3,4])bar(x,h,0,.068,.074,10);
      for(let j=-5;j<=5;j+=2)bar(x,2,j,.088,4,.088);
      // Laterales escalonados, puerta central de dos metros en cada lado.
      panel('malla',-1,v,1,v,2,4);
      bar(0,2,v,2,.07,.07);
      bar(0,4,v,20,.074,.07);
      for(const sign of [-1,1]){
        support(F,sign,v,sign*10,v,4);
        for(const [a,b,H] of [[8,10,3],[6,8,2],[1,6,0]]){
          if(H)panel('cristalPadel',sign*a,v,sign*b,v,0,H);
          panel('malla',sign*a,v,sign*b,v,H,4);
          bar((a+b)*.5*sign,H+.035,v,b-a,.067,.067);
        }
        for(const U of [1,3.5,6,8])bar(sign*U,2,v,.088,4,.088);
        bar(sign*6,4.52,v,.094,3.96,.094);
        bar(sign*6,6.51,v,.57,.13,.43);
        bar(sign*6,6.43,v,.48,.034,.34,cal);
      }
    }
    support(F,0,-5,0,5,.92);
    panel('malla',0,-5,0,5,.035,.9);
    bar(0,.902,0,.048,.045,10,cal);
  }

  // Caseta prefabricada de oficina y aseos. Fachada de 4 m y fondo de 7,5 m.
  const m=fm(base,-5,A,-24.39);
  segRect(base,-5,-24.39,2,3.75);
  H.box(far,'pintura',m,0,1.47,0,4,2.94,7.5,color(0xe7ded2));
  H.box(far,'pintura',m,0,2.99,0,4.28,.17,7.78,color(0x9f7158));
  for(const a of [-1.04,1.04]){
    H.box(close,'pintura',m,a,1.06,3.772,.91,2.12,.06,acero);
    H.box(close,'pintura',m,a,1.43,3.818,.73,.96,.04,color(0x728a92));
  }
  H.box(close,'pintura',m,2.02,1.53,.1,.06,1.07,2.13,acero);
}
