// El mismo despiece dirige la textura lejana y el relieve cercano. Los
// interiores se dibujan dentro del hueco, sin añadir locales transitables.
export function alzadoNave(f,g,relieve) {
  const d=f.casa, L=f.len, H=f.top+f.parapet-f.base;
  const {box,C,rs,ironP}=relieve||{};
  function rect(x,y,w,h,tone){
    if(!g)return;
    g.fillStyle=tone; g.fillRect(x,-y-h,w,h);
  }
  function liston(x,y,w,h,col,depth=.07,fine=false){
    rect(x,y,w,h,col);
    if(box)box(rs>0 ? x+w/2 : L-x-w/2,depth*.44,f.base+y+h/2,w,h,depth,C(col),fine);
  }
  function grad(x,y,w,h,...cols){
    if(!g)return;
    const c=g.createLinearGradient(0,-y-h,0,-y);
    cols.forEach((v,i)=>c.addColorStop(i/(cols.length-1),v));
    rect(x,y,w,h,c);
  }
  function ventana(x,y,w,h,reja,opaca=false){
    const dark=d.oficina ? '#583a34':'#434849';
    rect(x-.065,y-.06,w+.13,h+.155,'#615950');
    grad(x,y,w,h,...(opaca?['#858786','#ccd1ce','#b6bbba']:['#1a2636','#586779','#36434e','#272d30']));
    rect(x,y+h-.16,w,.16,'#11141957');
    rect(x+.03,y+.02,.05,h-.08,'#ffffff60');
    if(!opaca){
      const n=Math.max(2,Math.round(w/1.1));
      for(let i=1;i<n;i++)liston(x+w*i/n-.027,y,.054,h,dark,.043,true);
      if(h>1.6)rect(x,y+h-.39,w,.056,dark);
    }
    liston(x-.05,y-.08,w+.1,.085,'#cbc7b9',.15,true);
    if(reja){
      for(let i=.08;i<w;i+=.14)rect(x+i,y,.032,h,'#24262aaa');
      if(ironP)ironP(rs>0?x+w/2:L-x-w/2,.055,f.base+y,w,h,false,true);
    }
  }
  function aire(x,y) {
    rect(x-.03,y-.12,.87,.61,'#0004');
    rect(x,y,.81,.54,'#dedace');
    for(let i=0;i<7;i++)rect(x+.06,y+.06+i*.062,.54,.035,'#676b6c');
    rect(x+.68,y+.08,.09,.08,'#c34134');
    liston(x-.02,y+.53,.85,.042,'#cbc9c0',.32,true);
    for(const a of [0,.786])liston(x+a,y,.025,.53,'#babbb3',.31,true);
  }
  function porton(u,w,h,abierto,metal){
    const x=(u-w/2)*L, W=w*L, Y=h*H;
    rect(x-.11,-.04,W+.22,Y+.17,'#363532');
    if(abierto){
      grad(x,-.06,W,Y+.06,'#14181d','#3a3b40','#292c32','#797673');
      grad(x,.03,W,.52,'#36383b','#787574');
      rect(x+.33,.52,W-.66,.73,'#26282b');
      rect(x+.33,1.25,W-.66,.068,'#74453a');
      rect(x+.34,1.32,W-.68,Y*.28,'#4e4e4b');
      rect(x,.02,W,.1,'#73716b');
      for(const q of [0,1]){
        const a=x+W*q, v=q?-W*.19:W*.19;
        g?.beginPath();
        if(g){
          g.moveTo(a,0);g.lineTo(a+v,-.52);g.lineTo(a+v,-Y+.82);g.lineTo(a,-Y);
          g.fillStyle=q?'#464845':'#64615b';g.fill();
          g.beginPath();g.moveTo(a,0);g.lineTo(a+v,-.52);
          g.lineTo(a+v,-1.23);g.lineTo(a,-1.18);g.fillStyle=metal;g.fill();
        }
      }
      for(let k=0;k<3;k++)for(const p of [.27,.73])
        rect(x+W*(p+(p<.5?1:-1)*k*.047-.046),Y-.49-k*.29,W*(.114-k*.02),.055,'#b3baba');
      liston(x-.045,Y-.05,W+.09,.115,metal,1.08);
      liston(x,Y-.117,W,.067,'#30363a',1.04,true);
    }else{
      rect(x,-.13,W,Y+.13,metal);
      if(d.bandera && g){
        g.save();g.beginPath();g.rect(x,-Y,W,Y);g.clip();
        for(let i=0;i<5;i++){
          g.beginPath();g.moveTo(x+W*.04,-Y*.66);g.lineTo(x+W,-Y*(1.62-i*.44));
          g.lineTo(x+W,-Y*(1.44-i*.44));g.fillStyle='#efe6d6';g.fill();
        }
        g.beginPath();g.moveTo(x,-Y);g.lineTo(x+W*.25,-Y);g.lineTo(x+W*.42,-Y*.44);
        g.lineTo(x,-Y*.72);g.fillStyle='#384c57';g.fill();
        for(let j=0;j<4;j++)for(let i=0;i<5;i++)rect(x+.1+i*.192,Y-.16-j*.206,.071,.071,'#efe5d2');
        g.restore();
      }
      if(g)for(let a=.045;a<W-.045;a+=.122){
        rect(x+a,0,.033,Y,'#13181d55');rect(x+a+.035,0,.024,Y,'#ffffff2e');
      }
      grad(x,0,W,Y,'#0007','#0000','#0001','#0003');
      rect(x,Y*.634,W,.062,'#15182055');
      if(!d.dos){
        const p=x+(d.bandera?.44:.12)*W;
        rect(p,0,.92,2.1,d.bandera?'#191a1b':'#2423256b');
        if(!d.bandera)rect(p+.047,.02,.83,2.012,'#ffffff10');
        rect(p+.64,.99,.14,.047,'#a8a9a7');
      }
    }
    for(const a of [x-.09,x+W])liston(a,0,.09,Y+.07,'#4a5050',.08,true);
    liston(x-.09,Y,W+.18,.089,'#444a4a',.11,true);
  }
  rect(-.2,-1,L+.4,H+1,d.wall);
  rect(0,-.8,L,1.01,'#766e63');
  if(d.chapa || d.tipo==='chapa'){
    if(g)for(let a=.055;a<L;a+=.14){
      rect(a,0,.042,H,'#151f292c');rect(a+.044,0,.031,H,'#fff2');
    }
  }else if(g){
    for(let a=1.28;a<H;a+=1.28)rect(0,a,L,.019,'#51453828');
    for(let a=0;a<L;a+=.43)rect(a,H-.07-(a%1.1)*.52,.07,.63,'#3024180b');
  }
  grad(0,0,L,H,'#141a204d','#fff0','#fefaf003','#20191015');
  if(d.tipo==='mural'){
    // Los siete tramos de la esquina cóncava comparten las cotas del mural.
    rect(0,.15,L,2.55,'#8ba875');rect(0,2.7,L,1.08,'#8eb2c7');
    if(g)for(let i=0;i<20;i++){
      const x=i*1.23-d.offset;
      for(const [z,r,c] of [[4.7+Math.sin(i*2.7)*1.5,.36,'#eee8cf'],[2.2+Math.cos(i)*.45,.78,'#517f4e']]){
        g.beginPath();g.ellipse(x,-z,r*1.35,r,0,0,Math.PI*2);g.fillStyle=c;g.fill();
      }
    }
    if(d.offset>8 && d.offset<11)ventana(.04,.04,L-.08,2.67,false);
    return;
  }
  const perfil=d.oficina||d.tipo==='pilar'?'#d8b274':'#495458';
  liston(0,H-.175,L,.175,perfil,.14);
  if(d.tipo){
    if(d.tipo==='lateral')rect(0,H*.505,L,H*.46,'#e1d6be');
    if(d.tipo==='pilar')liston(0,.05,.54,H-.05,perfil,.19);
    return;
  }
  const [u,w,h]=d.porton;
  if(d.oficina){
    liston(0,0,.51,H,perfil,.17);
    liston(.51,H*.875,L-.51,.138,perfil,.152);
    if(d.oficinas)rect(.51,H*.48,L-.51,H*.393,'#e5deca');
    const W=d.doble?.334:.175;
    for(const a of [.284,.692])ventana((a-W/2)*L,H*.619,W*L,H*.15,d.reja);
    const tienda=d.escaparate==='tienda'||d.oficinas;
    ventana(L*.092,tienda?.045:.56,L*.337,tienda?2.16:1.75,d.reja,d.escaparate==='ciego');
    if(tienda)liston(L*.083,2.34,L*.356,.14,'#932e2f',.68);
    if(d.aire)for(let i=0;i<d.aire;i++)aire(L*.12+i*.91,H*.508);
    porton(u,w,h,d.escaparate==='abierto',d.metal);
    return;
  }
  liston(.01,0,.139,H,'#475354',.087);
  if(d.azul)rect(.14,.02,L-.14,.78,'#3265a2');
  if(d.dos){
    porton(.242,.37,h,false,d.metal);
    rect(.062*L,2.3,.36*L,.58,'#e9dfcf');
    liston(.062*L,2.86,.36*L,.065,'#e9dfcf',.135);
  }else if(d.esquina){
    for(const x of [.09,.211])for(const y of [.64,H*.59])ventana(x*L,y,1.42,1.43,true);
  }else{
    const end=(u-w/2)*L;
    for(const x of [.272,.689])ventana(x*end-.655,.875,1.31,1.27,true);
    if(d.aire)aire(.44,2.76);
    if(d.panel)for(let i=0;i<4;i++)for(let j=0;j<2;j++)rect(2+i*.55,4.59+j*.6,.48,.54,'#50779d');
  }
  if(d.materiales){
    for(const t of [.29,.71])liston(L*t,H-.18,.055,H*.29,'#474e53',.095,true);
    if(g){
      rect(.144*L,H*.769,.615*L,H*.134,'#e1e2d3');
      g.fillStyle='#50665e';g.font='bold 0.53px Arial';g.fillText('MATERIALES DE CONSTRUCCIÓN',.154*L,-H*.806,.59*L);
    }
  }
  porton(u,w,h,d.abierto,d.metal);
}
