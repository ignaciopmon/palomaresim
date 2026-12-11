import * as THREE from 'three';
import { CAMPO, GINES, COURT, GAMES, SKATING } from './parks.js';

// Detalles trazados sobre ground_8_7, ground_7_6 y ground_6_9 (PNOA).
// Cada zona se comparte entre las teselas que toca. El shader de terreno y
// acera lee la misma pintura en metros: no hay planos flotantes ni z-fighting.
function zone(x, z, width, depth, ppm, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width * ppm;
  canvas.height = depth * ppm;
  const g = canvas.getContext('2d');
  g.setTransform(ppm, 0, 0, ppm, -x * ppm, -z * ppm);
  g.lineJoin = g.lineCap = 'round';
  draw(g);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 4;
  return { texture, rect: new THREE.Vector4(x,z,width,depth) };
}

function ring(g, points, radius = 0) {
  g.beginPath();
  const last = points.at(-1), first = points[0];
  g.moveTo((last[0]+first[0])/2, (last[1]+first[1])/2);
  points.forEach(([x,z],i) => {
    const next = points[(i+1) % points.length];
    if (radius) g.arcTo(x,z,next[0],next[1],radius);
    else g.lineTo(x,z);
  });
  g.closePath();
}

function disk(g,x,z,r,color) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x,z,r,0,Math.PI*2);
  g.fill();
}

function moreras(g) {
  // Enlosado en damero de la plaza y explanada de albero de la fuente.
  ring(g, [[-10,63],[67,35],[77,69],[82,71],[82,91],[-10,94]]);
  g.clip();
  g.fillStyle = '#c9bca5';
  g.fillRect(-12,33,96,64);
  g.save();
  g.translate(32,64);
  g.rotate(-0.04);
  for (let j = -23; j < 23; j++) for (let i = -29; i < 34; i++) {
    g.fillStyle = (i+j)%2 ? '#c1ab96' : '#d6cbb6';
    g.fillRect(i*1.6,j*1.6,1.53,1.53);
  }
  g.restore();
  ring(g, [[33,45],[66,34],[74,62],[54,67],[35,65]],3);
  g.strokeStyle = '#a57c60'; g.lineWidth = 0.6; g.stroke();
  g.fillStyle = '#d6b883'; g.fill();
  disk(g,48.74,56.26,5.75,'#ad7557');
  disk(g,48.74,56.26,5.44,'#cfbda1');
  disk(g,48.74,56.26,4.7,'#705a43');
  // Dos franjas de loseta de caucho y círculos de juego.
  g.translate(41,83); g.rotate(-0.04);
  g.fillStyle = '#9b8778'; g.fillRect(-12,-7,24,14);
  g.fillStyle = '#749da9'; g.fillRect(-11.7,-6.7,23.4,6.7);
  g.fillStyle = '#be7960'; g.fillRect(-11.7,0,23.4,6.7);
  for (const [x,z,r,c] of [[-6,1,3.8,'#e1ba76'],[4,-1,4.6,'#769d8c'],[9,4,1.4,'#dbaf71']]) disk(g,x,z,r,c);
  g.fillStyle = 'rgba(58,38,27,0.2)';
  for (let x = -11; x < 12; x++) g.fillRect(x,-6.7,.045,13.4);
  for (let z = -6; z < 7; z++) g.fillRect(-11.7,z,23.4,.045);
}

function gines(g) {
  ring(g, [[-416,650],[-328,691],[-383,728],[-403,688]],3);
  g.clip();
  g.fillStyle = 'rgba(204,177,135,.86)'; g.fill();
  ring(g, SKATING);
  g.strokeStyle = '#a69987'; g.lineWidth = 0.8; g.stroke();
  g.fillStyle = '#c9c4b8'; g.fill();
  g.save();
  ring(g, GAMES, 3.2);
  g.strokeStyle = '#b4906e'; g.lineWidth = .55; g.stroke();
  g.fillStyle = '#749052'; g.fill(); g.clip();
  for (const [z,w,c] of [[699,3.2,'#439fb6'],[706,2.4,'#478baa']]) {
    g.beginPath(); g.moveTo(-386,z-3); g.bezierCurveTo(-379,z-4,-374,z+3,-361,z+6);
    g.strokeStyle = c; g.lineWidth = w; g.stroke();
  }
  for (const [x,z,r,c] of [[-372,689,3,'#b56341'],[-378,693,2.4,'#d39061'],[-362,700,4,'#dfc384']]) {
    disk(g,x,z,r,c); disk(g,x,z,r*.55,'#e1b979');
  }
  g.restore();
}

function rosado(g) {
  // Caminos de tierra alrededor del antiguo estanque y hacia las calles.
  for (const p of [
    [[-471,-517],[-468,-502],[-476,-478],[-469,-450],[-483,-423],[-493,-416]],
    [[-450,-526],[-435,-504],[-429,-488],[-435,-467],[-453,-461],[-469,-450]],
    [[-429,-488],[-430,-460],[-410,-445],[-402,-423]],
    [[-413,-454],[-435,-445],[-451,-439],[-429,-431],[-413,-404],[-392,-368]],
    [[-453,-461],[-456,-475],[-465,-494],[-461,-509],[-450,-526]],
  ]) {
    g.beginPath(); g.moveTo(...p[0]);
    for (let i=1; i<p.length-1; i++) g.arcTo(...p[i],...p[i+1],6);
    g.lineTo(...p.at(-1));
    g.strokeStyle = 'rgba(126,91,60,.45)'; g.lineWidth = 2.85; g.stroke();
    g.strokeStyle = '#d6bc8e'; g.lineWidth = 2.5; g.stroke();
  }
  g.save(); g.translate(-450,-487); g.rotate(.4);
  g.beginPath();
  for (let i=0; i<=48; i++) {
    const t = i*Math.PI/24;
    g.lineTo(9*Math.cos(t),5*Math.sin(t)*(1+.25*Math.sin(2*t)));
  }
  g.fillStyle = '#83a4ad'; g.fill(); g.strokeStyle = '#677e7b'; g.lineWidth = .7; g.stroke(); g.restore();
  // La pista está en diagonal. Las líneas se pintan con geometría fina.
  g.translate(COURT.x,COURT.z); g.rotate(COURT.angle);
  g.fillStyle = '#bcb1a3'; g.fillRect(-17.2,-8.6,34.4,17.2);
  g.fillStyle = '#b96755'; g.fillRect(-16,-7.5,32,15);
  g.fillStyle = '#995244';
  for (const s of [-1,1]) g.fillRect(s*15,-2.45,-s*5.8,4.9);
  disk(g,0,0,1.8,'#a25545');
}

function polideportivo(g) {
  g.translate(CAMPO.x,CAMPO.z);
  g.rotate(CAMPO.ang);
  const x = CAMPO.L/2, y = CAMPO.W/2;
  g.fillStyle = '#ad6957';
  g.fillRect(-x-3,-y-3.5,2*x+6,2*y+7);
  g.fillStyle = '#4d763b';
  g.fillRect(-x-1.6,-y-1.25,2*x+3.2,2*y+2.5);
  for (let i=0; i<16; i++) {
    g.fillStyle = i%2 ? '#538341' : '#598745';
    g.fillRect(-x+i*x/8,-y,x/8+.04,2*y);
  }
  g.lineWidth = .135;
  g.strokeStyle = '#ebe9d8';
  g.strokeRect(-x,-y,2*x,2*y);
  g.beginPath();
  g.moveTo(0,-y); g.lineTo(0,y);
  g.moveTo(9.15,0); g.arc(0,0,9.15,0,Math.PI*2);
  g.stroke();
  disk(g,0,0,.18,g.strokeStyle);
  const arc = Math.acos(5.5/9.15);
  for (let i=0; i<2; i++) {
    g.strokeRect(-x,-20.16,16.5,40.32);
    g.strokeRect(-x,-9.16,5.5,18.32);
    disk(g,11-x,0,.18,g.strokeStyle);
    g.beginPath(); g.arc(11-x,0,9.15,-arc,arc); g.stroke();
    for (const s of [-1,1]) {
      g.beginPath(); g.arc(-x,y*s,1,0,-s*Math.PI/2,s>0); g.stroke();
    }
    g.scale(-1,1);
  }
}

export function parkSurfaces(town) {
  const areas = town.areas || [], zones = [];
  if (areas.some(a => a.k === 'park' && /Moreras/i.test(a.n))) zones.push(zone(-12,33,96,64,12,moreras));
  if (areas.some(a => a.parcel === GINES)) zones.push(zone(-420,644,100,90,8,gines));
  if (areas.some(a => a.k === 'park' && /Rosado/i.test(a.n))) zones.push(zone(-500,-532,112,168,7,rosado));
  if (areas.some(a => a.k === 'pitch' && a.p.some(([x,z]) => Math.hypot(x+889,z-1233)<5))) {
    zones.push(zone(-932,1232,112,132,9,polideportivo));
  }
  return (x,z,size) => zones.find(({rect:r}) => r.x < x+size && r.x+r.z > x && r.y < z+size && r.y+r.w > z);
}
