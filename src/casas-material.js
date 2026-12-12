import * as THREE from 'three';
import { pintarLocal, relieveLocal } from './comercios-material.js';
import { alzadoNave } from './naves-material.js';

export function escalaCasa(f){
  return Math.min((f.top-f.base)/(3.2*(f.casa.floors||1)),1.16);
}

// Misma escala para los huecos pintados, los cercos, las rejas y los balcones.
// El dintel de una casa de una planta nunca se estira hasta la altura del peto.
export function dimensionesCasa(f) {
  const d=f.casa, H=f.top-f.base, scale=escalaCasa(f);
  const bays=d.bays.map(([kind,center,width,y0,y1,color,finish])=>({
    kind,center,width,x:center*f.len,w:width*f.len,bottom:y0*scale,top:y1*scale,color,finish
  }));
  return {d,H,scale,len:f.len,bays};
}

// MaxRects. Reservar un margen de cuatro texeles por lado. Al poder usar
// también los huecos verticales, la esquina curva cabe en la misma textura.
export function distribuirAlzados(list,W=2048,limit=2048) {
  escala: for(let k=1;k>.1;k*=.96){
    const rects=list.map((f,key)=>{
      const pixels=k*(f.casa.nave ? 24 : f.casa.local ? 35 : 44);
      return {key,w:Math.round(f.len*pixels),h:Math.round((f.top+f.parapet-f.bottom)*pixels)};
    }).sort((a,b)=>b.h-a.h||b.w-a.w);
    let gaps=[{x:0,y:0,w:W,h:limit-limit%8}], height=0;
    for(const r of rects){
      const w=r.w+8,h=r.h+8;
      const gap=gaps.filter(q=>q.w>=w && q.h>=h)
        .sort((a,b)=>a.w*a.h-b.w*b.h||a.y-b.y||a.x-b.x)[0];
      if(!gap)continue escala;
      const {x,y}=gap, next=[];
      r.x=x+4; r.y=y+4;
      height=Math.max(height,y+h);
      // Recortar todos los huecos que tocaba esta pieza, no solo el elegido.
      for(const q of gaps){
        const R=q.x+q.w,B=q.y+q.h;
        if(q.x>=x+w || q.y>=y+h || R<=x || B<=y){next.push(q);continue;}
        if(q.x<x)next.push({...q,w:x-q.x});
        if(q.y<y)next.push({...q,h:y-q.y});
        if(R>x+w)next.push({...q,x:x+w,w:R-x-w});
        if(B>y+h)next.push({...q,y:y+h,h:B-y-h});
      }
      // Descartar los contenidos en otro mayor y conservar el primer duplicado.
      gaps=next.filter((q,i)=>!next.some((s,j)=>
        (j<i || s.w>q.w || s.h>q.h) && s.x<=q.x && s.y<=q.y &&
        s.x+s.w>=q.x+q.w && s.y+s.h>=q.y+q.h));
    }
    return {rects,H:Math.ceil(height/8)*8};
  }
  throw Error('Atlas de alzados lleno');
}

// La textura de todos los frentes se calcula una sola vez. Las teselas y los
// niveles de detalle comparten material y mantienen las mismas UV al volver.
export function materialCasas(faces,naves=false) {
  const list=faces.filter(f=>f.casa && !!f.casa.nave===naves);
  if (!list.length || typeof document==='undefined') return null;
  const W=2048,{rects,H}=distribuirAlzados(list,W),canvas=document.createElement('canvas');
  canvas.width=W; canvas.height=H;
  const g=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  for(const {key,x,y,w,h} of rects) {
    const f=list[key], above=f.top+f.parapet-f.base, height=above+f.base-f.bottom;
    g.save();
    g.beginPath(); g.rect(x-4,y-4,w+8,h+8); g.clip();
    g.translate(x,y+above*h/height); g.scale(w/f.len,h/height);
    if(naves)alzadoNave(f,g);
    else paint(g,dimensionesCasa(f),key);
    g.restore();
    const left=x/W, right=(x+w)/W, top=1-y/H, bottom=1-(y+h)/H;
    const forward=(f.c[0]-f.a[0])*f.nz-(f.c[1]-f.a[1])*f.nx>0;
    const a=forward?left:right, b=forward?right:left;
    f.casaUV=[a,bottom,b,bottom,b,top,a,top];
  }
  // Dibujar el atlas sobre sí mismo obliga a algunos navegadores a copiarlo
  // entero en cada borde. Leer una vez y extender las filas ya pintadas.
  const pixels=g.getImageData(0,0,W,H);
  extenderBordes(new Uint32Array(pixels.data.buffer),W,rects);
  g.putImageData(pixels,0,0);
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace; map.anisotropy=4;
  const mat=new THREE.MeshStandardMaterial({map,roughness:.82});
  mat.name=naves?'naves-poligono':'casas-centro';
  return mat;
}

export function extenderBordes(pixeles,ancho,rects) {
  for(const {x,y,w,h} of rects) {
    for(let fila=y;fila<y+h;fila++) {
      const i=fila*ancho+x;
      pixeles.fill(pixeles[i],i-4,i);
      pixeles.fill(pixeles[i+w-1],i+w,i+w+4);
    }
    const a=y*ancho+x-4, b=a+(h-1)*ancho;
    for(let d=ancho;d<=ancho*4;d+=ancho) {
      pixeles.copyWithin(a-d,a,a+w+8);
      pixeles.copyWithin(b+d,b,b+w+8);
    }
  }
}

function paint(g,{d,H,scale,len,bays},seed) {
  // Coordenadas locales en metros, vistas desde la acera, y=0 en el umbral.
  let s=9127+seed*97;
  const rand=()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);
  const rect=(x,y,w,h,c)=>{
    g.fillStyle=c; g.fillRect(x,-y-h,w,h);
  };
  const path=(x,y,w,h,arch)=>{
    g.beginPath();
    if(arch) {
      const r=arch==='segment'?h*.11:Math.min(w/2,h*.54);
      g.moveTo(x,-y);g.lineTo(x,-y-h+r);
      g.ellipse(x+w/2,-y-h+r,w/2,r,0,Math.PI,2*Math.PI);
      g.lineTo(x+w,-y); g.closePath();
    } else g.rect(x,-y-h,w,h);
  };
  const mortar=(low,high,color,style)=>{
    const brick=style==='brick', panel=style==='panel';
    const bw=brick ? .29 : panel ? .64 : .52, bh=brick ? .104 : panel?high-low:.34;
    rect(0,low,len,high-low,color);
    if(!style)return;
    for(let i=0,y=high;i<240 && y>low+.001;i++,y-=bh) {
      const z=Math.max(low,y-bh);
      rect(0,y-.014,len,.014,brick?'#e4d9b786':'#51463655');
      for(let x=brick&&i%2?-bw/2:0;x<len;x+=bw){
        rect(x,z,.012,y-z,brick?'#ece3cc99':'#51463645');
        rect(x+.012,z,bw-.012,y-z-.014,rand()>.51?'#65342119':'#fff7e812');
        if(panel) {
          rect(x,z,.055,y-z,'#ebe5d7');rect(x,z,bw,.055,'#ebe5d7');rect(x,y-.05,bw,.05,'#ebe5d7');
        }
      }
    }
  };
  const shadow=(x,y,w,h)=>{
    const shade=g.createLinearGradient(0,-y,0,-y+h);
    shade.addColorStop(0,'#1c1c22a0');shade.addColorStop(.4,'#1c1c223f');shade.addColorStop(1,'#1c1c2200');
    rect(x,y-h,w,h,shade);
  };
  const course=3.12*scale;
  rect(-1,-10,len+2,H+14,d.wall);
  if(d.wallStone)mortar(.1,H+.8,d.wall,'stone');
  if(d.upper)mortar(course,H+.85,d.upper,'brick');
  if(d.plinth) {
    const [color,h,style=d.board]=d.plinth, y=h*scale;
    mortar(-.4,y,color,style); rect(0,-8,len,7.605,color);
    rect(0,y-.043,len,.025,'#fff5cf51'); rect(0,y-.018,len,.018,'#291e1880');
  }
  if(d.baseStone)mortar(-.4,d.baseStone*scale,'#c7c3ba','stone');
  if(d.posts) for(const x of [0,len-.22])rect(x,0,.22,H+.8,d.trim);
  if(d.band) rect(0,course-.084,len,.12,d.band);
  if(d.cap==='brick')mortar(H-.55,H,d.upper||'#b58d60','brick');
  if(d.cornice) rect(0,H-.22,len,.22,d.cornice);
  for(let i=0;i<len*H*35;i++) {
    const x=rand()*len, y=rand()*(H+.8);
    rect(x,y,.012+rand()*.035,.02+rand()*.037,rand()>.5?'#65230912':'#fffbe717');
  }
  for(const b of bays){
    const {w,x:cx,kind,bottom:y,top,color,finish}=b,h=top-y,x=cx-w*.5;
    const arch=kind==='fanlight'?'fan':/^(arch|segment)$/.test(finish)?finish:false;
    const frame=d.trim && !d.posts && kind!=='gate' && !(d.upper&&y>course) && !(d.local&&y<course) ? .126:.034;
    path(x-frame,y-frame,w+2*frame,h+2*frame,arch);
    g.fillStyle=frame>.1?d.trim:'#6c584b69';g.fill();
    g.save(); path(x,y,w,h,arch);g.clip();
    rect(x,y,w,h,color);
    if(d.local && (kind==='glass'||kind==='atm')){
      pintarLocal(g,b,rect,rand);
    }else if(kind==='glass'||kind==='fanlight'){
      const glass=g.createLinearGradient(x,-top,x+w*.4,-y);
      glass.addColorStop(0,'#293943');glass.addColorStop(.45,'#607478');glass.addColorStop(1,'#293432');
      rect(x,y,w,h,glass);
      for(let i=0;i<3;i++){
        g.fillStyle='#fffbec12';g.beginPath();g.moveTo(x+i*w*.44,-top);
        g.lineTo(x+i*w*.44+w*.14,-top);g.lineTo(x+i*w*.44-w*.18,-y);g.lineTo(x+i*w*.44-w*.32,-y);g.fill();
      }
      rect(x,y,.065,h,color);rect(x+w-.065,y,.065,h,color);rect(cx-.028,y,.056,h,color);
      rect(x,y,w,.08,color); rect(x,top-(arch?w/2:.48),w,.065,color);
      if(arch) {
        g.strokeStyle=color; g.lineWidth=.043;
        for(const a of [-.85,.85]) {
          g.beginPath();g.moveTo(cx,-top+w/2);g.lineTo(cx+Math.sin(a)*w/2,-top+w/2-Math.cos(a)*w/2);g.stroke();
        }
      } else {
        rect(x,y+1,w,.1,color);rect(cx-.1,y+.86,.026,.29,'#c7c3b9');
      }
    } else if(kind==='door'||kind==='gate') {
      const fold=finish==='fold', barred=finish==='bars'||arch;
      const n=fold?4:kind==='gate'?2:2;
      if(barred) {
        const pos=y+h*(arch==='arch' ? .47 : .36);
        rect(x,pos,w,top-pos,'#151921');
        for(let u=x+.04;u<x+w;u+=.098)rect(u,pos,.029,top-pos,'#414440');
        rect(x,pos,w,.066,'#14171a');
      }
      for(let i=0;i<n;i++){
        const a=x+i*w/n,span=w/n;
        rect(a,y,.03,h,'#07040b79'); rect(a+.03,y,.009,h,'#f1cca04c');
        if(fold||finish==='panel'){
          const row=(l,r)=>{
            rect(a+.048,y+l*h,span-.09,(r-l)*h,'#0000006e');
            rect(a+.06,y+l*h+.012,span-.115,(r-l)*h-.026,'#fff0c333');
            rect(a+.083,y+l*h+.038,span-.16,(r-l)*h-.075,color);
          };
          row(.04,.31); row(.34,fold ? .78 : .95);
          if(fold){
            rect(a+.046,y+.818*h,span-.087,.147*h,'#192129');
            rect(a+.046,y+.889*h,span-.087,.025,color);
          }
        } else if(!barred) {
          for(let j=1;j<5;j++) rect(a+j*span/5,y,.014,h,'#0e061057');
        }
        if(finish==='brass') {
          rect(a,y,span,.53,'#bf985b');
          for(let k=0;k<4;k++){g.fillStyle='#bf985b';g.beginPath();g.arc(a+span*(k+.5)/4,-y-.53,span/8,0,Math.PI*2);g.fill();}
        }
      }
      rect(cx-.015,y,.03,h,'#1c191a');
      if(finish==='brass')for(const a of [cx-w*.25,cx+w*.25]){
        g.beginPath();g.arc(a,-y-h*.665,.056,0,2*Math.PI);g.fillStyle='#4a2a19';g.fill();
      }
      if(kind==='door') rect(cx+.085,y+.92,.078,.062,'#d7bb79');
    } else {
      const shutter=kind!=='grille'||/^(shutter|long|pots)$/.test(finish);
      if(shutter){
        const louvre=kind==='louvre',pitch=louvre ? .065 : .048;
        for(let t=top;t>y;t-=pitch){
          rect(x,t-pitch,w,.014,louvre?'#0c1827cf':'#43302947');
          rect(x,t-pitch+.014,w,.011,'#f5f2e93d');
        }
        if(louvre){rect(cx-.033,y,.066,h,color);rect(x,y+h/2,w,.075,color);}
      } else {
        rect(x,y,w,h,'#242f36aa');rect(cx-.027,y,.054,h,color);rect(x,y+h*.54,w,.035,color);
      }
      if(finish==='diamond'){
        g.strokeStyle='#211d1c';g.lineWidth=.022;
        for(let u=x-h;u<x+w+h;u+=.22)for(const dir of [-1,1]){
          g.beginPath();g.moveTo(u,-y);g.lineTo(u+dir*h*.62,-top);g.stroke();
        }
      }
    }
    shadow(x,top,w,.26);
    rect(x,y,.047,h,'#12101465');rect(x+w-.041,y,.041,h,'#12101456');
    g.restore();
  }
  if(d.rail)shadow(d.rail[0]*len,d.rail[2]*scale,len*(d.rail[1]-d.rail[0]),.41);
  shadow(0,H,len,.27);
  const fog=g.createLinearGradient(0,0,0,-.48);
  fog.addColorStop(0,'#40322845');fog.addColorStop(1,'#40322800');rect(0,0,len,.48,fog);
}

// Se emiten las piezas en los lotes de fachada existentes. El mapa ya incorpora
// el color y los huecos en la pared, incluso lejos de cámara o con relieve=0.
export function relieveCasa(f,{box,C,ironP,rs,frame,threshold,P,tiles,quad}) {
  const {d,H,scale,len,bays}=dimensionesCasa(f);
  const at=x=>rs>0?x:len-x;
  const Y=y=>f.base+y*scale;
  const plaster=C(d.wall), gold=C(d.trim||d.wall), black=C('#252629');
  const ledge=C('#c4b8aa'), floor=C('#b58d71');
  for(const {x,w,kind,top,bottom,color,finish} of bays){
    const t=at(x), y=f.base+bottom, h=top-bottom, end=y+h;
    const opening=kind==='grille'||kind==='blind'||kind==='louvre';
    const arch=finish==='arch'||finish==='segment'||kind==='fanlight';
    const trim=d.trim && !d.posts && kind!=='gate' && !(d.upper&&bottom>3.1*scale) && !(d.local&&bottom<3.12*scale);
    if (!arch && (trim||kind!=='gate')) frame(t,y,w,h,trim ? .115 : .045,.057,trim?gold:plaster,opening);
    if(finish==='french'){
      const barHeight=Math.min(1.05,h*.5);
      ironP(t,.124,y,w+.032,barHeight,false,true);
      box(t,.124,y+barHeight,w+.092,.043,.041,black);
      box(t,.07,y-.03,w+.148,.066,.153,ledge);
    } else if (kind==='grille') {
      if(finish!=='diamond')ironP(t,.129,y-.012,w+.055,h+.05,false,finish==='shutter'||finish==='pots');
      box(t,.089,y-.032,w+.19,.064,.186,ledge);
      if(finish==='hood'){
        box(t,.117,end+.116,w+.32,.105,.28,gold,false,.44);
        box(t,.087,end+.024,w+.26,.069,.195,gold);
      }
      if(finish==='pots'){
        for(let i=0;i<3;i++){
          const u=t+(i-1)*w*.26;
          box(u,.087,y+.12,.18,.19,.156,C('#ad5031'),true);
          box(u,.081,y+.27,.23,.158,.185,C('#547139'),true);
          box(u,.101,y+.389,.089,.092,.094,C(i%2?'#eaead9':'#c43146'),true);
        }
      }
    } else if (kind==='fanlight'){
      box(t,.034,y-.04,w+.05,.08,.105,plaster);
      box(t,.031,y+h*.45,.042,h*.9,.066,C(color),true);
    } else if(kind==='door'||kind==='glass'||kind==='gate') {
      if(bottom<.5) threshold(t,y,w+.08,.176,ledge);
      else box(t,.066,y-.033,w+.08,.066,.176,ledge);
      if(kind==='door'||(kind==='glass'&&(!d.local||finish==='entry')))box(t+rs*.104,.072,y+.942,.054,.129,.087,C('#b68d4d'),true);
      if(arch) {
        const rise=finish==='arch'?Math.min(w/2,h*.54):h*.11;
        for(const sign of [-1,1])box(t+sign*(w/2+.033),.044,y+(h-rise)*.5,.075,h-rise,.09,plaster);
        const arc=(a,r,out)=>P(t+Math.cos(a)*(w/2+r),out,end-rise+Math.sin(a)*(rise+r));
        const shade=C('#beac92');
        for(let i=0;i<24;i++){
          const a=i*Math.PI/24, b=(i+1)*Math.PI/24;
          quad(tiles,arc(a,0,.088),arc(b,0,.088),arc(b,.064,.088),arc(a,.064,.088),plaster);
          quad(tiles,arc(a,0,.004),arc(b,0,.004),arc(b,0,.088),arc(a,0,.088),shade);
        }
        if(finish==='arch' && kind==='gate'){
          const enamel=C('#274361'), cream=C('#e6dfc7');
          for(const s of [-1,1]){
            const u=t+s*(w/2+.033);
            box(u,.091,y+.606,.079,1.21,.009,cream);
            for(let j=0;j<13;j++){
              const v=y+.066+j*.089;
              quad(tiles,P(u-.036,.098,v),P(u,.098,v+.039),P(u+.036,.098,v),P(u,.098,v-.039),enamel);
            }
          }
        }
      }
    }
    if(finish==='canopy'){
      const n=Math.max(2,Math.round(w/.18));
      for(let j=0;j<n;j++){
        const u=t+(j+.5-n/2)*w/n, c=C(j%2?'#b59a79':'#e7ddc9');
        box(u,.28,end+.13,w/n,.04,.62,c,false,.42);
        box(u,.552,end-.094,w/n,.208,.039,c);
      }
    }
  }
  if(d.rail) {
    const [left,right,h,depth]=d.rail, y=Y(h), t=at((left+right)*len/2), w=(right-left)*len;
    box(t,depth*.5,y-.06,w,.15,depth+.065,floor);
    box(t,depth*.5,y-.11,w+.076,.069,depth+.109,plaster,true);
    ironP(t,depth,y,w,.985);
    for(const s of [-1,1]){
      ironP(t+s*w/2,depth*.5,y,depth,.985,true);
      box(t+s*w/2,depth,y+.493,.044,1,.044,black,true);
    }
    box(t,depth,y+.994,w+.06,.045,.055,black);
  }
  if(d.local)relieveLocal(d,{at,Y,len,scale,box,C,quad,P,tiles,top:f.top});
  if(d.ac){
    const [u,h]=d.ac,t=at(u*len),y=Y(h);
    box(t,.18,y,.7,.42,.33,C('#d4cfc5'));
    box(t-.094,.351,y,.34,.34,.016,C('#55565b'),true);
    for(let i=-3;i<=3;i++)box(t-.094,.37,y+i*.046,.36,.012,.02,ledge,true);
  }
  if(d.pipe){
    for(const t of d.pipe==='both'?[.13,len-.13]:[at(.118)]){
      box(t,.068,f.base+H/2,.077,H,.09,C('#c9c4ba'));
      for(let y=.4;y<H;y+=1.55)box(t,.071,f.base+y,.097,.043,.115,C('#747475'),true);
    }
  }
  if(d.posts) for(const t of [.11,len-.11])box(t,.022,f.base+H/2,.22,H,.059,gold);
  if(d.band&&d.floors>1)box(len/2,.058,Y(3.04),len,.106,.13,C(d.band));
  const top=f.top+f.parapet;
  const corn=C(d.cornice||d.wall);
  if(d.panels){
    // PNOA-MA. Dos campos separados por la medianera. Se respeta el hueco
    // junto al último panel transversal. Inclinación estimada hacia el sur.
    const rim=C('#a6a7a5'), glass=C('#30364b'), foot=C('#636573');
    for (const [j,count] of d.panels.entries()) {
      const wide=count===1, w=wide ? 1.75 : .879, depth=wide ? .82 : 1.52;
      const out=-5.72+j*1.65-(wide ? .35 : 0), y=f.top+.41;
      for (let k=0;k<count;k++){
        const t=at(len/2+(k-1)*.924+(wide ? .44 : 0));
        box(t,out,y,w,.065,depth,rim,false,.18);
        box(t,out+.008,y+.038,w-.055,.017,depth-.08,glass,false,.18);
        box(t,out-depth*.36,y-.15,w*.77,.544,.044,foot,true);
        box(t,out+depth*.36,y-.251,w*.77,.308,.038,foot,true);
      }
    }
  }
  box(len/2,.056,f.top-.084,len+.025,.148,.132,corn);
  if(d.cornice)box(len/2,.094,f.top-.031,len+.069,.065,.201,corn);
  if(d.cap==='turned'){
    const n=Math.round(len/2.5), clay=C('#bd7850');
    // Perfil de revolución en el lote ya usado para los tejaroces.
    function torno(t,y,profile,col){
      let prev;
      for(const [h,r] of profile){
        const row=[];
        for(let i=0;i<8;i++){
          const a=Math.PI*i/4;
          row.push(P(t+r*Math.cos(a),-.069+r*Math.sin(a),y+h));
        }
        if(prev)for(let i=0;i<8;i++){
          const j=(i+1)%8;
          quad(tiles,prev[i],prev[j],row[j],row[i],col);
        }
        prev=row;
      }
    }
    for(let i=0;i<=n;i++){
      const t=.123+i*(len-.246)/n;
      box(t,-.069,top+.402,.239,.82,.22,plaster);
      box(t,-.069,top+.82,.27,.046,.255,plaster);
      torno(t,top+.84,[[0,.054],[.055,.046],[.125,.076],[.226,.009]],black);
    }
    box(len/2,.085,f.top-.055,len,.069,.226,clay);
    const count=Math.floor(len/.2);
    for(let i=0;i<count;i++)box((i+.5)*len/count,.094,f.top+.007,.102,.069,.26,clay,true,.35);
    for(let i=0;i<n;i++){
      const w=(len-.246)/n, t=.123+w*(i+.5);
      box(t,-.024,top+.736,w,.1,.19,plaster);
      const num=Math.round((w-.24)/.208);
      for(let j=0;j<num;j++){
        const u=t+(w-.24)*((j+.5)/num-.5);
        torno(u,top,[[.02,.08],[.1,.08],[.13,.052],[.25,.079],[.51,.037],[.578,.064],[.61,.043],[.65,.074],[.7,.074]],clay);
      }
    }
  } else if(d.cap==='porch'){
    box(len/2,.106,top,len+.06,.117,.42,C('#bf7a4d'),false,.146);
  } else if(d.cap==='terrace'){
    const y=top+.036, depth=2.56;
    ironP(len/2,-.067,y,len,.84,false,true);
    box(len/2,-.067,y+.84,len,.042,.05,black);
    const u=at(f.b.id==='0848302QB6304N' ? len-.125 : .125);
    ironP(u,-depth/2,y,depth,.84,true,true);
    box(u,-.079,y+.478,.226,.955,.234,plaster);
    box(u,-.079,y+.972,.28,.044,.27,gold);
    box(u,-.079,y+1.068,.108,.174,.108,C('#22314d'));
  } else if(d.cap) {
    const y=top+.045;
    ironP(len/2,-.048,y,len,.56,false,true);
    box(len/2,-.048,y+.56,len,.041,.05,black);
    for(const t of [.103,len/2,len-.103]) box(t,-.038,y+.31,.184,.662,.222,d.cap==='brick'?floor:plaster);
  }
}
