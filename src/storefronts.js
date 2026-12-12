// Las referencias de cada portal son las de public/data/survey/{casco,lomas,resto}.json.
// Los huecos se expresan de izquierda a derecha desde la acera, en fracciones del paño.
// Las notas identifican los elementos, no las cotas ni los tipos de letra exactos.
const FRONTS = {
  '0646703QB6304N': { // n8/sv/shp_2 y shp_3, esquina de Manuel Sanguino González
    bays:[['display',.19,.25],['display',.49,.25],['door',.789,.124]],
    frame:'#323b4c', fascia:.68, vinyl:'#cadce8', cornerShade:true
  },
  '0749525QB6304N': { // Cortinales, escaparates con vinilo azul
    bays:[['display',.222,.338],['door',.5,.123],['display',.778,.338]],
    frame:'#c8c9c6', fascia:.56, vinyl:'#2a6fb5'
  },
  '0749521QB6304N': { // n8/sv/shp_1
    bays:[['display',.275,.31],['door',.656,.239]], frame:'#ac9266', fascia:.67, shade:true
  },
  '0749526QB6304N': { // igl1_2
    bays: [['wood', .22, .21], ['bars', .54, .20], ['metal', .83, .14]],
    frame:'#60391f', awning:true
  },
  '0748814QB6304N': { // shp1_3
    bays: [['bars', .208, .225], ['bars', .792, .225]], frame:'#653a26', plaque:true
  },
  '0543305QB6304S': { // f7/sv/shop_5
    bays: [['display', .211, .317], ['door', .5, .195], ['display', .789, .317]],
    frame:'#573623', fascia:.915
  },
  '0748808QB6304N': { // f7/sv/shop_1
    bays: [['door', .233, .19], ['display', .616, .536]], frame:'#b9bdbb', fascia:.79, granite:true
  },
  '0649337QB6304N': { // shp1_0
    bays: [['display', .21, .29], ['door', .5, .173], ['display', .79, .29]],
    frame:'#c8c7c1', brick:true, fascia:.59
  }
};
export function storefront(id) { return FRONTS[id]; }

// Varios volúmenes del mismo conjunto comparten ficha. Solo la fachada documentada
// lleva letras. Los elementos con rótulo ilegible conservan su uso en el mapa.
const noLabel = new Set(['OV008189','OV008190','OV008638','OV008639','OV008640','OV008641','OV008642','OV013307',
  'OV010081' // «RR» es una anotación de baja confianza, sin rótulo legible.
]);
export function hasShopLabel(id, F) {
  return !!(F?.shop || F?.sign) && F.sign !== '' && !F.missing && !noLabel.has(id);
}

export function lettering(id, name, st) {
  const sub = st.sub?.(name);
  const a = { text:st.text(name), sub, bg:st.bg, fg:st.fg, font:'bold', lit:!st.terrace };
  switch (id) {
    case '0749521QB6304N': return {...a, font:'script', painted:true, lit:false};
    case '0749526QB6304N': return {...a, font:'serif', bg:'#2a2b2d', fabric:true};
    case '0748814QB6304N': return {...a, font:'script', icon:'wine'};
    case '0748858QB6304N': return name.startsWith('ASADOR') ?
      {...a, onCloth:true, bg:'#efe9d8', fg:'#694934', font:'serif', fabric:true, lit:false} :
      {...a, valance:'COMIDAS CASERAS', font:'serif'};
    case '0646703QB6304N': return {...a, icon:'tooth'};
    case '0748808QB6304N': return {...a, sub:'685 591 829'};
    case '0645601QB6304N': return name.startsWith("COKA'S") ?
      {...a, text:"COKA'S", sub:'belleza & bienestar', font:'serif'} : a;
    case '0649337QB6304N': return {...a, prefix:'Óptica', text:'PALOMARES VISIÓN'};
    case '0648120QB6304N': return {...a, font:'slanted'};
    case '0451417QB6305S': return {...a, font:'script',sub:undefined,lit:false};
    case '0451414QB6305S': return {...a,prefix:'PAPELERÍA',prefixColor:'#a23131',text:'Rayuela',font:'script',lit:false};
    case '0648118QB6304N': return {...a,icon:'wheat',font:'serif',bg:'#1d7547',fg:'#fff9da'};
    case '0748817QB6304N': return {...a, text:'ROVI', sub:'Cristalería y Aluminios'};
    case '0451415QB6305S': return name.startsWith('AUTOESCUELA') ?
      {...a,prefix:'AUTOESCUELA',text:'DOBLE M',font:'slanted'} : {...a,sub:undefined};
    case '0451422QB6305S': return {...a, font:'serif',icon:'star'};
    case '0451421QB6305S': return {...a,text:'CASA PEPÍN E HIJOS', font:'bold', fabric:true, lit:false};
    case '0451419QB6305S': case '0451420QB6305S':
      return {...a, font:'serif', fabric:true, lit:false};
    case 'OV008193': return {...a, fg:'#202425', bg:'#f1efe8', painted:true, lit:false};
    case 'OV011718': return {...a, text:'FARMACIA'};
    case 'OV008327': return {...a, multicolor:true};
    case 'OV008580': return {...a,taller:'rio',font:'slanted',lit:false};
    case 'OV008575': return {...a,taller:'luque',font:'slanted',bg:'#eec28f',fg:'#203e78',lit:false};
    case 'OV008923': return {...a, font:'slanted'};
    case 'OV010087': return {...a,taller:'toldos',lit:false};
    default: return a;
  }
}

// Una fila por altura, con margen para los mipmaps. Cada panel conserva su razón
// ancho/alto. Si crece el censo, reducir densidad antes de descartar un comercio.
export function packSigns(items, width=2048, height=1792) {
  for (let scale=1; scale>.05; scale*=.94) {
    const rects = items.map(({key, ratio, pixels, lit})=>{
      const h=Math.max(2,Math.round(scale*Math.min(pixels,1024/ratio)));
      return {key,lit,w:Math.max(2,Math.round(h*ratio)),h};
    }).sort((a,b)=>Number(b.lit)-Number(a.lit) || b.h-a.h || b.w-a.w);
    let x=0, y=0, row=0, split=0;
    for (const r of rects) {
      if (x+r.w+8>width || (rects[0].lit && !r.lit && !split && row)) {
        y+=row; x=row=0;
        if(!r.lit && !split) split=y;
      }
      r.x=x+4; r.y=y+4; x+=r.w+8; row=Math.max(row,r.h+8);
    }
    if (y+row<=height && rects.every(r=>r.w+8<=width)) return {rects, split:rects[0]?.lit ? split || y+row : 0};
  }
  throw Error('Atlas de comercios lleno');
}

const fonts = {
  bold:'bold 100px Arial, sans-serif', serif:'bold 100px Georgia, serif',
  script:'italic 100px "Segoe Script", "URW Chancery L", Georgia, cursive',
  slanted:'italic 900 100px Arial, sans-serif', light:'500 100px Arial, sans-serif'
};
// Las medidas de tinta incluyen ascendentes y tildes. Las letras no se estiran
// junto con la lona y las líneas secundarias conservan un margen bajo el texto.
function label(g, str, font, color, x,y,w,h, multicolor=false) {
  if (!str) return;
  g.save(); g.font=fonts[font]; g.textAlign='left'; g.textBaseline='alphabetic';
  const m=g.measureText(str), tw=m.actualBoundingBoxLeft+m.actualBoundingBoxRight;
  const th=m.actualBoundingBoxAscent+m.actualBoundingBoxDescent;
  const sy=Math.min(h/th, w/tw*1.16), sx=Math.min(sy,w/tw);
  g.translate(x+(w-tw*sx)*.5,y+(h-th*sy)*.5);
  g.scale(sx,sy); g.translate(m.actualBoundingBoxLeft,m.actualBoundingBoxAscent);
  if (multicolor) {
    let prev='';
    for(const c of str) {
      g.fillStyle=['#3277b5','#b93436','#37824d','#dc8622'][prev.length%4];
      g.fillText(c,g.measureText(prev).width,0); prev+=c;
    }
  } else {
    g.fillStyle=typeof color==='function' ? color(g,-m.actualBoundingBoxAscent,m.actualBoundingBoxDescent) : color;
    g.fillText(str,0,0);
  }
  g.restore();
}

function symbol(g, kind, color, x,y,size) {
  g.save(); g.translate(x,y); g.scale(size/100,size/100);
  g.fillStyle=color; g.strokeStyle=color; g.lineWidth=4;
  if(kind==='wheat'){
    g.fillStyle=g.strokeStyle='#eab845';
    for(let i=-1;i<=1;i++){
      g.save();g.translate(50,91);g.rotate(i*.5);
      g.fillRect(-2,-66,4,66);
      for(let j=0;j<3;j++)for(const dir of [-1,1]){
        g.beginPath();g.ellipse(dir*6,-31-j*13,4,10,-dir*.61,0,Math.PI*2);g.fill();
      }
      g.beginPath();g.ellipse(0,-71,4,10,0,0,Math.PI*2);g.fill();
      g.restore();
    }
  } else if (kind==='star'){
    g.fillStyle='#22a4d5';
    g.fill(new Path2D('M4 28 L42 38 L80 6 L60 42 L91 68 L55 56 L40 94 L40 53 Z'));
    for(const [x,y,r,c] of [[15,68,9,'#be3036'],[10,90,4,'#e6b82c']]){
      g.fillStyle=c;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill();
    }
  } else if (kind==='wine') {
    g.stroke(new Path2D('M26 6 L74 6 Q89 64 50 64 Q11 64 26 6 Z M50 64 V93 M29 94 H71'));
    g.fill(new Path2D('M27 29 Q40 22 51 30 T73 30 Q76 58 50 58 Q24 58 27 29'));
  } else if (kind==='tooth') {
    g.fill(new Path2D('M50 11 C18 -4 0 17 14 46 C23 65 22 95 35 95 C46 95 38 57 50 57 C62 57 54 95 65 95 C78 95 77 65 86 46 C98 20 85 -7 50 11'));
  }
  g.restore();
}

export function drawLabel(g,a,w,h) {
  g.fillStyle=a.bg; g.fillRect(-4,-4,w+8,h+8);
  if (a.fabric) {
    const sh=g.createLinearGradient(0,0,0,h);
    sh.addColorStop(0,'#0004'); sh.addColorStop(.24,'#ffffff0d'); sh.addColorStop(.94,'#0001'); sh.addColorStop(1,'#0005');
    g.fillStyle=sh; g.fillRect(0,0,w,h);
  } else if (!a.painted) {
    g.fillStyle='#ffffff33'; g.fillRect(0,0,w,1.6);
    g.fillStyle='#0003'; g.fillRect(0,h-2,w,2);
  }
  if(a.taller==='rio'){
    const ink='#283b55',blue=(ctx,top,bottom)=>{
      const grad=ctx.createLinearGradient(0,top,0,bottom);
      grad.addColorStop(0,'#83c2e9');grad.addColorStop(.54,'#529cd8');
      grad.addColorStop(.55,'#304f76');grad.addColorStop(1,'#192e50');
      return grad;
    };
    g.save();
    g.shadowColor='#17233773';g.shadowOffsetX=.0019*w;g.shadowOffsetY=.034*h;
    ['Chapa','Pintura','Mecánica'].forEach((s,i)=>
      label(g,s,'slanted',ink,(.01+i*.056)*w,(.094+i*.298)*h,.17*w,.223*h));
    for(let i=0;i<3;i++)label(g,'PAL'[i],'slanted',ink,.327*w,(.09+i*.302)*h,.039*w,.218*h);
    label(g,'RioCars','slanted',blue,.369*w,.072*h,.621*w,.84*h);
    g.restore();
    return;
  }
  if(a.taller==='luque'){
    g.save();g.translate(w*.076,h*.5);g.scale(w*.001,h*.0098);
    g.fillStyle='#242938';g.fill(new Path2D('M-25 -49 H47 Q76 -3 47 49 H-26 Z'));
    g.strokeStyle='#606573';g.lineWidth=2;
    for(let i=0;i<6;i++)g.stroke(new Path2D('M'+(-3+i*8)+' -48 q22 48 0 96'));
    for(const [r,tone] of [[47,'#2d3340'],[37,'#a8b0be'],[33,'#444a55'],[8,'#c7c9cd']]){
      g.beginPath();g.ellipse(-23,0,r*.58,r,-.12,0,2*Math.PI);g.fillStyle=tone;g.fill();
    }
    g.strokeStyle='#a1a8b5';g.lineWidth=3.1;
    for(let i=0;i<9;i++){
      const t=i*Math.PI*2/9;
      g.beginPath();g.moveTo(-23,0);g.lineTo(-23+18*Math.cos(t)+3*Math.sin(t),34*Math.sin(t));g.stroke();
    }
    g.restore();
    // Vista frontal de tres cuartos en el lado derecho de la lona.
    g.save();g.translate(.824*w,.105*h);g.scale(.161*w/100,.79*h/60);
    g.fillStyle='#233249';g.fill(new Path2D('M2 44 L9 30 L35 21 Q48 4 58 4 L83 4 L97 24 L99 41 L75 51 L12 54 Z'));
    g.fillStyle='#67758c';g.fill(new Path2D('M10 31 L33 21 L70 25 L47 36 Z M53 6 H77 L66 22 L37 19 Z M81 7 L92 22 H74 Z'));
    g.fillStyle='#f0e2c6';g.fill(new Path2D('M8 34 L19 37 L15 41 L6 39 Z M38 38 L57 33 L49 40 L37 42 Z'));
    for(const [x,y,r] of [[62,46,12],[92,39,9]])for(const k of [1,.65,.36]){
      g.fillStyle=k===.65?'#bec3ca':'#182133';g.beginPath();g.ellipse(x,y,r*k*.61,r*k,.12,0,Math.PI*2);g.fill();
    }
    g.restore();
    label(g,a.text,'slanted',a.fg,.15*w,.075*h,.66*w,.54*h);
    label(g,a.sub,'bold',a.fg,.15*w,.69*h,.66*w,.21*h);
    return;
  }
  if(a.taller==='toldos'){
    for(let i=0;i<3;i++){
      g.fillStyle=i===1?'#244880':'#b5292a';
      g.beginPath();
      const x=w*(.024+.036*i);
      g.moveTo(x,.19*h);g.lineTo(x+.027*w,.19*h);g.lineTo(x+.077*w,.81*h);g.lineTo(x+.05*w,.81*h);
      g.fill();
    }
    label(g,'TOLDOS','bold','#244880',.194*w,.25*h,.31*w,.54*h);
    label(g,'RAMÍREZ','bold','#b5292a',.524*w,.12*h,.445*w,.67*h);
    return;
  }
  let x=.04*w;
  if(a.icon) {symbol(g,a.icon,a.fg,x,h*.07,h*.86); x+=h*.93;}
  if(a.prefix) {
    const pw=(w-x)*.31;
    label(g,a.prefix,'light',a.prefixColor||a.fg,x,h*.32,pw,h*.42);
    x+=pw+.035*w;
  }
  const span=w*.96-x;
  label(g,a.text,a.font,a.fg,x,h*(a.sub ? .11:.18),span,h*(a.sub ? .47:.64),a.multicolor);
  if(a.sub) label(g,a.sub,'bold',a.fg,x,h*.695,span,h*.20);
}

// La carpintería y el vidrio comparten coordenadas con el relieve en facade3d.
export function baysOf(front) {
  return front.bays.map(([kind,center,width])=>({
    kind,center,width,bottom:kind==='bars' ? .91:kind==='display' ? .43:.07,
    top:kind==='bars'?2.17:2.31
  }));
}
// El azulejo ocupa 18 cm. Reservar también el relieve de los marcos.
export function numberOnWall(front, u, len) {
  const margin = (front.margin ?? (front.brick || front.granite ? .245 : .18)) / len;
  const edge=(front.edge ?? .12)/len;
  let best, start=edge;
  function gap(end) {
    if (end < start) return;
    const t=Math.max(start,Math.min(end,u));
    if (best===undefined || Math.abs(t-u)<Math.abs(best-u)) best=t;
  }
  for (const {center,width} of baysOf(front)) {
    gap(center-width/2-margin);
    start=Math.max(start,center+width/2+margin);
  }
  gap(1-edge);
  return best;
}

// Sugerir la actividad detrás del vidrio sin añadir geometría ni marcas.
function display(g,front,rect,rand) {
  if (front.vinyl) {
    rect(front.vinyl+'c8',0,.4,1,.46);
    for (const y of [.36,.885]) rect(front.vinyl,0,y,1,.014);
  } else if (front.brick) {
    for (const cx of [.27,.73]) {
      rect('#dce2dbb0',cx-.158,.36,.316,.48);
      rect('#f1ece2',cx-.173,.835,.346,.038);
      for (let j=0;j<4;j++) {
        const cy=.435+j*.107;
        g.strokeStyle=['#553933','#172431','#6e5456','#263b47'][j];
        g.lineWidth=.012;
        g.beginPath(); g.moveTo(cx-.027,cy); g.lineTo(cx+.027,cy); g.stroke();
        for (const side of [-1,1]) {
          g.beginPath(); g.ellipse(cx+side*.061,cy,.048,.03,0,0,Math.PI*2);
          g.fillStyle=j%2 ? '#20272cd4' : '#cdd5d4';
          g.fill(); g.stroke();
        }
      }
    }
  } else if (front.granite) {
    rect('#b8c2c3ad',0,.565,1,.41);
    rect('#dee1da',0,.56,1,.013);
    rect('#6c7679',0,.8,1,.04);
    for (const x of [.16,.33,.67,.84]) rect('#ced0cc',x,.565,.006,.235);
  } else {
    const colors=front.shade ? ['#d3a452','#a44838','#dac9a2','#707b59'] : ['#dce4dc','#82b0a7','#a1b4c1','#eddfc5'];
    for(let row=0;row<3;row++){
      const by=.89-row*.166;
      rect('#13191d',0,by,1,.025);
      for(let k=0;k<16;k++) {
        const size=.07+rand()*.05, x=k/16;
        const color=colors[Math.floor(rand()*colors.length)];
        rect(color+'ab',x,by-size,.054,size);
        rect('#f1e4c473',x,by-size*.66,.054,.021);
        if (row!==1) rect(color,x+.011,by-size-.017,.032,.017);
      }
    }
  }
  rect('#d7e7e6',.08,.085,.38,.012); rect('#d7e7e6',.54,.085,.38,.012);
}

export function drawFront(g, {front,F,len}, w,h) {
  let seed=3814;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const x=v=>v*w, y=v=>(3-v)*h/3.3;
  const rect=(color,l,t,bw,bh)=>{g.fillStyle=color; g.fillRect(l,t,bw,bh);};
  rect(F.wall,-4,-4,w+8,h+8);
  const z=y(F.plinthH||.8);
  rect(F.plinth,-4,z,w+8,h-z+4);
  if (F.plinthMat!=='pintado') {
    const tw=w*((front.brick||front.shade) ? .28:.36)/len, th=tw*((front.brick||front.shade) ? .36:.75);
    for(let j=0;z+j*th<h;j++) for(let i=-1;i*tw<w;i++){
      const l=(i+(j%2&&(front.brick||front.shade) ? .5:0))*tw;
      rect('rgba(42,32,28,'+rand()*.11+')',l,z+j*th,tw,th);
      rect('#fff4',l,z+j*th,tw,1); rect('#45301c3b',l,z+j*th,1,th);
    }
  }
  for(let i=0;i<w*h*.17;i++) rect(rand()<.5?'#30251712':'#fff2',rand()*w,rand()*h,1.3,1.3);
  const shade=g.createLinearGradient(0,0,0,h);
  shade.addColorStop(0,'#2f261c3a'); shade.addColorStop(.15,'#0000');
  shade.addColorStop(.8,'#0000'); shade.addColorStop(.94,'#42322033');
  rect(shade,0,0,w,h);
  for(const {kind,center,width,bottom,top} of baysOf(front)){
    const l=x(center-width/2), t=y(top), bw=x(width), bh=y(bottom)-t;
    const wood=kind==='wood', metal=kind==='metal', bars=kind==='bars';
    const color=wood?'#85502e':metal?'#262828':front.frame;
    const border=wood||metal ? .092:.046;
    g.save(); g.translate(l,t); g.scale(bw,bh);
    rect('#2f251c48',-.028,-.02,1.056,1.045);
    rect(color,0,0,1,1);
    if(!metal){
      const glass=g.createLinearGradient(0,0,.24,.92);
      glass.addColorStop(0,'#182326'); glass.addColorStop(.36,'#45545a');
      glass.addColorStop(.68,'#2a3539'); glass.addColorStop(1,'#151c21');
      const base=wood ? .64:.965;
      rect(glass,border,.044,1-border*2,base-.044);
      g.save();g.beginPath();g.rect(border,.044,1-border*2,base-.044);g.clip();
      if(kind==='display') display(g,front,rect,rand);
      for(let k=-1;k<11;k++) {
        const yy=.2+rand()*.27;
        rect('#8fa0ab25',k*.1,yy,.105,.36-yy+.26);
      }
      g.transform(1,0,-.38,1,0,0); rect('#d9edf214',.45,0,.2,1);rect('#d9edf219',.682,0,.038,1);
      g.restore();
      rect(color,0,.165,1,.028);
      if(wood||bars||kind==='display') rect(color,.485,0,.03,1);
    }
    if(wood||metal) for (let k=0;k<(wood?2:5);k++) {
      const by=.675-k*.177+(wood?k*.32:0);
      rect('#0004',.09,by,.82,.127); rect('#fff2',.11,by+.012,.78,.106);
    }
    g.restore();
  }
}
