// Se pinta una sola vez en el atlas de alzados. El marco, la repisa, el cierre
// y el rótulo utilizan las mismas medidas. Ninguna pieza requiere animación.
export function pintarLocal(g,b,rect,rand) {
  const {kind,bottom:y,top,w,color,finish}=b, x=b.x-w/2,h=top-y;
  const panel=(a,v,an,al,c)=>rect(x+a*w,y+v*h,an*w,al*h,c);
  if(kind==='atm'){
    panel(.12,.282,.76,.478,'#6c777d');
    panel(.17,.327,.66,.368,'#132127');
    panel(.226,.483,.396,.169,'#60939a');
    panel(.272,.392,.457,.037,'#849998');
    panel(.678,.589,.098,.048,'#819679');
    return;
  }
  const fondo=g.createLinearGradient(x,-top,x+.22*w,-y);
  fondo.addColorStop(0,'#1b262a');fondo.addColorStop(.24,'#354243');
  fondo.addColorStop(.67,'#222829');fondo.addColorStop(1,'#41352e');
  panel(0,0,1,1,fondo);
  // Mostrador e interior en penumbra. El reflejo y el marco se superponen al final.
  if(finish==='cloth'||finish==='haberdashery'){
    const tonos=['#d6b7a3','#a34340','#87adb1','#9dada1','#d8ccba','#716f77'];
    if(finish==='cloth'){
      panel(.04,.576,.92,.014,'#ae917b');
      for(let j=0;j<12;j++){
        const c=tonos[j%tonos.length],u=.055+j*.074;
        panel(u,.19,.076,.305+rand()*.064,c);panel(u+.052,.19,.018,.314,'#1b10182d');
        panel(u+.034,.54,.007,.039,'#c7af94');
      }
    }else{
      for(let i=0;i<4;i++){
        panel(.53,.15+i*.136,.464,.018,'#b79e7e');
        for(let j=0;j<7;j++)panel(.545+j*.062,.167+i*.136,.051,.041+.072*rand(),tonos[(j+i*3)%tonos.length]);
      }
    }
    panel(0,0,1,.135,'#d7c6ad');
  } else if (finish==='bank'){
    for(let i=0;i<2;i++){
      panel(.06+i*.5,.11,.375,.744,'#acae9e');
      panel(.075+i*.5,.198,.345,.633,i?'#387577':'#4b6471');
      panel(.116+i*.5,.733,.219,.016,'#c2d7cf');
    }
  } else if(finish==='cafe'){
    panel(.03,.07,.935,.134,'#987456');
    for(let i=0;i<11;i++){
      const u=.111+i*.075;
      panel(u,.204,.039,.127+rand()*.039,i%2?'#586745':'#8c6545');
      panel(u+.011,.351,.017,.065,'#787953');
    }
  } else {
    panel(.04,.829,.522,.012,'#e3cf9d8c');panel(.67,.817,.27,.014,'#fae0aa67');
    panel(.047,.154,.369,.127,'#795b46');panel(.09,.286,.215,.07,'#b18d70');
  }
  const reflejo=g.createLinearGradient(0,-top,0,-y);
  reflejo.addColorStop(0,'#91bacb80');reflejo.addColorStop(.39,'#97b3bc4f');
  reflejo.addColorStop(.42,'#e1d7b730');reflejo.addColorStop(.78,'#60787929');reflejo.addColorStop(1,'#39363638');
  panel(0,0,1,1,reflejo);
  for(const u of [.067,.427,.665]){
    const a=x+u*w;
    g.beginPath();g.moveTo(a,-top);g.lineTo(a+w*.137,-top);
    g.lineTo(a-.25*h+w*.137,-y);g.lineTo(a-.25*h,-y);
    g.fillStyle='#cedfee12';g.fill();
  }
  for(const a of [x,x+w-.066,b.x-.028]){
    rect(a,y,.06,h,color);rect(a+.047,y,.015,h,'#332e2b80');
  }
  rect(x,y,w,.08,color);rect(x,top-.073,w,.073,color);
  if(finish==='entry'||finish==='haberdashery'){
    panel(0,.761,1,.028,color);
    panel(.442,.362,.011,.198,'#c9bda9');panel(.549,.362,.011,.198,'#c9bda9');
    panel(.061,.55,.106,.114,'#e7e4da92');
  }
  if(finish==='arch'){
    for(let u=x+.096;u<x+w;u+=.112)rect(u,y,.015,h,'#423934a8');
    panel(0,.645,1,.027,color);
  }
}

// En los toldos de terraza el faldón coincide con el plano de las letras.
// Las barras se dibujan en el mismo lote de instancias que la carpintería.
export function relieveLocal(d,{at,Y,len,box,C,quad,P,tiles,top:roof}) {
  const steel=C('#4a4741'),silver=C('#b5b3aa'),white=C('#e8e4d8');
  if(d.friso){
    // Un mismo dintel en los seis paños, incluso donde sube la acera.
    const green=C(d.friso),mid=roof-3.52;
    box(len/2,.073,mid,len+.052,.76,.148,green);
    box(len/2,.156,mid-.327,len+.061,.029,.012,C('#e7c764'));
    box(len/2,.091,mid+.407,len+.069,.069,.195,white);
  }
  if(d.ledge){
    const [l,r,y,depth]=d.ledge;
    box(at((l+r)*len/2),depth/2,Y(y),(r-l)*len,.153,depth,C(d.cornice));
  }
  for(const [u,w,y,depth,drop,col,stripe,skirt] of d.toldos||[]){
    const t=at(u*len), width=w*len, n=stripe?Math.round(width/.196):1;
    const top=Y(y), edge=Y(y-drop), hem=Y(y-drop-skirt);
    const c=C(col), second=stripe&&C(stripe);
    const point=(v,dist,h)=>P(t+(v-.5)*width,dist,h);
    for(let i=0;i<n;i++){
      const a=i/n,b=(i+1)/n,tint=(i%2 && stripe)?second:c;
      quad(tiles,point(a,.028,top),point(b,.028,top),point(b,depth,edge),point(a,depth,edge),tint);
      quad(tiles,point(a,depth,edge),point(b,depth,edge),point(b,depth,hem),point(a,depth,hem),tint);
      if(stripe){
        const half=width/(n*2);
        for(let j=0;j<4;j++){
          const wave=k=>point((i+k/4)/n,depth,hem-.73*half*Math.sin(Math.PI*k/4));
          quad(tiles,point((i+j/4)/n,depth,hem),point((i+(j+1)/4)/n,depth,hem),wave(j+1),wave(j),tint);
        }
      }
    }
    box(t,.064,top+.033,width+.042,.068,.142,steel);
    box(t,depth,edge,width+.047,.037,.046,white);
    for(const s of [-1,1]){
      const arm=t+s*(width*.5-.077);
      box(arm,depth/2,(top+edge)/2-.039,.041,.046,Math.hypot(depth,top-edge),silver,false,Math.atan2(top-edge,depth));
      if(depth>2){
        box(arm,depth-.12,(edge+Y(.016))/2,.064,edge-Y(.016),.065,steel);
        box(arm,depth-.12,Y(.075),.136,.16,.135,steel);
      }
    }
  }
  for(const [kind,u,w,lo,hi,color,finish] of d.bays){
    const t=at(u*len), bottom=Y(lo),top=Y(hi);
    if(kind==='atm'){
      box(t,.134,bottom+(top-bottom)*.294,len*w*.777,.065,.285,silver);
      box(t,.089,top+.038,len*w+.083,.123,.219,C(color));
    }
    if(kind==='glass'&&finish!=='arch'){
      box(t,.036,(top+bottom)/2,.046,top-bottom,.078,C(color));
      if(lo>.25)box(t,.057,bottom-.021,len*w+.096,.081,.169,silver);
    }
    if(finish==='steel')box(t,.041,bottom+.036,len*w,.072,.089,steel);
  }
  for(const u of d.condensers||[]){
    const t=at(u*len),y=Y(2.333);
    box(t,.201,y,.711,1.224,.412,white);
    for(const dir of [-1,1]){
      box(t,.419,y+dir*.277,.439,.451,.026,steel,true);
      for(let i=-2;i<=2;i++)box(t,.441,y+dir*.277+i*.074,.462,.021,.027,silver,true);
    }
  }
  // Macetas murales y en el balcón de los números 3 y 5.
  for(const u of d.pots ? [.386,.62] : d.planters||[]){
    const t=at(u*len),base=Y(d.pots?3.567:.06),out=d.pots ? .309 : .358, r=d.pots ? .135 : .214;
    box(t,out,base+r,r*1.74,2*r,r*1.74,C('#a66a44'));
    box(t,out,base+2*r,2*r,.061,2*r,C('#c78b5f'));
    if(!d.pots)box(t,out,base+.682,.054,.538,.054,C('#60442c'));
    const y=base+(d.pots ? .443 : 1.04);
    // Follaje de perfil redondeado en el lote de tejas, sin otro material.
    for(let j=0;j<3;j++){
      const rad=r*(1.22-j*.159),tint=C(['#34532c','#547338','#768e43'][j]);
      const p=a=>P(t+rad*Math.sin(a),out+rad*Math.cos(a),y+(j-1)*r*.52);
      const q=a=>P(t+rad*.77*Math.sin(a),out+rad*.77*Math.cos(a),y+(j+.1)*r*.52);
      for(let i=0;i<8;i++){
        const a=i*Math.PI/4,b=a+Math.PI/4;
        quad(tiles,p(a),p(b),q(b),q(a),tint);
        if(j===2)quad(tiles,q(a),q(b),P(t,out,y+1.53*r),P(t,out,y+1.53*r),tint);
      }
    }
  }
}
