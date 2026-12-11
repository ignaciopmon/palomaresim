// Suelo «modelado»: materiales procedurales (texture arrays generados por tools/ground_materials.py) elegidos
// por la clasificación de cada tesela (tools/ground_classes.py: gcls_i_j.png) y teñidos con el color real del
// sitio a baja frecuencia (gtint_i_j.jpg, σ ≈ 3 m). En espacios abiertos se retiene la textura del vuelo.
import * as THREE from 'three';

// orden = clases de tools/ground_classes.py = capas de tools/ground_materials.py
export const GCLASS = ['tierra', 'asfalto', 'adoquin', 'acera', 'losas', 'albero', 'cesped', 'jardin', 'cultivo', 'olivar',
  'camino', 'pista', 'piscina', 'patio', 'matorral', 'bordillo'];
//                     tie  asf  ado  ace  los  alb  ces  jar  cul  oli  cam  pis  pis  pat  mat  bor
const ROT = /* giro */ [1, 1, 0, 0, 0, 1, 1, 1, 0, 1, 1, 1, 0, 0, 1, 0];
const RGH = /* rug. */[.95, .88, .72, .82, .7, .95, .97, .97, 1, .97, .95, .62, .08, .62, .97, .7];
const NST = /* rel. */[1, 1.2, 1.4, 1.1, 1.1, .7, 1, 1, 1, 1, 1.1, .4, .3, 1, 1, 1];
const ABS = /* color real (0..1) */[.95, .75, .55, .5, .6, .9, .9, .9, .95, .95, .9, .95, .2, .6, .95, .35];
const TS = /* tinte local */[.9, .55, .5, .45, .55, .9, 1, 1, 1, 1, .9, 1, .2, .6, 1, .4];
// piezas con tono propio (ancho, alto, desfase de hilada) en m
const UNIT = { 2: [0.125, 0.125, 0.0625], 3: [0.2, 0.2, 0], 4: [0.6, 0.4, 0.3], 13: [1, 1, 0] };

const f1 = a => `float[16](${a.map(v => (+v).toFixed(3)).join(',')})`;

async function loadImg(url) {
  const im = new Image(); im.crossOrigin = 'anonymous'; im.src = url; await im.decode(); return im;
}
function arrayTex(im, size, layers, srgb, aniso) {
  const c = document.createElement('canvas'); c.width = size; c.height = size * layers;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
  const data = new Uint8Array(g.getImageData(0, 0, size, size * layers).data.buffer);
  const t = new THREE.DataArrayTexture(data, size, size, layers);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

export async function loadGround(DATA, renderer) {
  const [gm, gc] = await Promise.all([fetch(DATA + '/gmat.json').then(r => r.ok ? r.json() : null), fetch(DATA + '/gclass.json').then(r => r.ok ? r.json() : null)]).catch(() => [null, null]);
  if (!gm || !gc || gm.layers.length !== 16) return null;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const [ia, inn] = await Promise.all([loadImg(DATA + '/gmat_albedo.jpg'), loadImg(DATA + '/gmat_normal.jpg')]);
  const S = gm.size, L = gm.layers.length;
  const alb = arrayTex(ia, S, L, true, aniso), nrm = arrayTex(inn, S, L, false, aniso);
  const lin = v => Math.pow(v, 2.2);
  // color real medio de cada clase (ortofoto) ÷ color medio del material, en lineal
  const kRef = gm.layers.map((l, c) => {
    const r = gc.refs[c]; const v = new THREE.Vector3(1, 1, 1);
    if (r) for (let k = 0; k < 3; k++) v.setComponent(k, Math.min(2.2, Math.max(0.45, Math.pow(lin(r[k]) / lin(l.mean[k]), ABS[c]))));
    return v;
  });
  const SCL = gm.layers.map(l => l.m);
  // uGQ (por calidad, src/lod.js): x..y = tramo en que el detalle del suelo se funde con la ortofoto; z = hasta dónde
  // se toma la segunda muestra anti-repetición (cada una son 2 lecturas de textura más por material)
  const shared = { uGAlb: { value: alb }, uGNrm: { value: nrm }, uGK: { value: kRef }, uGQ: { value: new THREE.Vector3(70, 190, 120) } };

  const unitCode = Object.entries(UNIT).map(([c, u]) => `if (c == ${c}) U = vec3(${u.map(v => v.toFixed(4)).join(',')});`).join(' else ');
  const common = /* glsl */`
uniform mediump sampler2DArray uGAlb, uGNrm;
uniform vec3 uGK[16];
uniform vec3 uGQ; float gCamD = 0.;
const float G_SCL[16] = ${f1(SCL)};
const float G_ROT[16] = ${f1(ROT)};
const float G_RGH[16] = ${f1(RGH)};
const float G_NST[16] = ${f1(NST)};
const float G_TS[16] = ${f1(TS)};
float gHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y); }
// giro del adoquín (cos, sen): hiladas perpendiculares al eje de su calle (por vértice, ver terrain.js)
vec2 gCob = vec2(1., 0.);
vec2 gRotC(vec2 v) { return vec2(gCob.x * v.x - gCob.y * v.y, gCob.y * v.x + gCob.x * v.y); }
// material c en el punto w (m): albedo lineal; nrm = inclinación (x, z) en el plano del suelo; cav = cavidad
vec3 gMat(int c, vec2 w, vec2 dx, vec2 dy, float mac, out vec2 nrm, out float cav) {
  bool rc = c == 2;
  if (rc) { w = gRotC(w); dx = gRotC(dx); dy = gRotC(dy); }
  float sc = 1.0 / G_SCL[c]; float L = float(c);
  vec4 a = textureGrad(uGAlb, vec3(w * sc, L), dx * sc, dy * sc);
  vec4 n = textureGrad(uGNrm, vec3(w * sc, L), dx * sc, dy * sc);
  vec2 nn = n.rg * 2. - 1.;
  if (G_ROT[c] > .5 && gCamD < uGQ.z) { // segunda muestra girada y a otra escala: sin repetición visible
    const mat2 R = mat2(.8, .6, -.6, .8); float s2 = sc * .73;
    vec2 uv2 = R * (w * s2) + vec2(.37, .11);
    vec4 a2 = textureGrad(uGAlb, vec3(uv2, L), R * dx * s2, R * dy * s2);
    vec4 n2 = textureGrad(uGNrm, vec3(uv2, L), R * dx * s2, R * dy * s2);
    float k = smoothstep(.3, .7, mac) * (1. - smoothstep(uGQ.z * .6, uGQ.z, gCamD));
    a = mix(a, a2, k); nn = mix(nn, transpose(R) * (n2.rg * 2. - 1.), k); n.b = mix(n.b, n2.b, k);
  }
  vec3 U = vec3(0.); ${unitCode}
  if (U.x > 0.) {                    // tono propio de cada pieza (baldosa, adoquín, losa)
    float row = floor(w.y / U.y); float col = floor((w.x + mod(row, 2.) * U.z) / U.x);
    float variation = gHash(vec2(col,row)+L*17.31)-.5;
    a.rgb *= 1. + variation * (rc ? vec3(.38,.31,.23) : vec3(.24));
    // Juntas de piedra gastadas y con arena, sin retícula negra a distancia.
    if (rc) a.rgb = mix(a.rgb,vec3(.42,.37,.31),.21);
  }
  if (rc) nn = vec2(gCob.x * nn.x + gCob.y * nn.y, -gCob.y * nn.x + gCob.x * nn.y);
  nrm = nn * G_NST[c]; cav = n.b;
  return a.rgb * uGK[c];
}
bool gRoadSide(int c) { return c == 1 || c == 2 || c == 15; }
`;
  // fragmento: tras <map_fragment>. diffuseColor.rgb trae la ortofoto (lejos)
  const frag = /* glsl */`
#ifdef GROUND
{
  vec2 w = vGWp.xz;
  vec2 dwx = dFdx(w), dwy = dFdy(w);
  float pf = max(length(dwx), length(dwy));
  float camD = length(cameraPosition - vGWp);
  float fFar = smoothstep(uGQ.x, uGQ.y, camD); gCamD = camD;
  vec2 local = w - uParkRect.xy;
  bool parkTile = all(greaterThanEqual(local, vec2(0.))) && all(lessThan(local, uParkRect.zw));
  // En un campo de 105 m se veía el césped cerca y la ortofoto a media pista.
  // Fundir solo el área pintada, a partir de la longitud de una diagonal.
  vec4 paint = vec4(0.);
  if (parkTile && camD < 200.) {
    vec2 scale = 1. / uParkRect.zw;
    paint = textureGrad(uPark, local * scale, dwx * scale, dwy * scale);
    fFar = mix(fFar, smoothstep(128.,200.,camD),paint.a);
  }
  if (uHi > .5 && fFar < .999) {
    { float l = length(vCob); if (l > .01) gCob = vCob / l; }
    float N = uClsN;
    vec2 pc = (w - uTile.xy) * (N / uTile.z) - .5;
    vec2 fl = floor(pc), f = pc - fl; ivec2 i0 = ivec2(fl), mx = ivec2(int(N) - 1);
    vec4 t00 = texelFetch(uCls, clamp(i0, ivec2(0), mx), 0), t10 = texelFetch(uCls, clamp(i0 + ivec2(1, 0), ivec2(0), mx), 0);
    vec4 t01 = texelFetch(uCls, clamp(i0 + ivec2(0, 1), ivec2(0), mx), 0), t11 = texelFetch(uCls, clamp(i0 + ivec2(1, 1), ivec2(0), mx), 0);
    int c00 = int(t00.r * 15.9375 + .01), c10 = int(t10.r * 15.9375 + .01), c01 = int(t01.r * 15.9375 + .01), c11 = int(t11.r * 15.9375 + .01);
    float w00 = (1. - f.x) * (1. - f.y), w10 = f.x * (1. - f.y), w01 = (1. - f.x) * f.y, w11 = f.x * f.y;
    float s00 = w00 + (c10 == c00 ? w10 : 0.) + (c01 == c00 ? w01 : 0.) + (c11 == c00 ? w11 : 0.);
    float s10 = w10 + (c00 == c10 ? w00 : 0.) + (c01 == c10 ? w01 : 0.) + (c11 == c10 ? w11 : 0.);
    float s01 = w01 + (c00 == c01 ? w00 : 0.) + (c10 == c01 ? w10 : 0.) + (c11 == c01 ? w11 : 0.);
    float s11 = w11 + (c00 == c11 ? w00 : 0.) + (c10 == c11 ? w10 : 0.) + (c01 == c11 ? w01 : 0.);
    int cA = c00; float sA = s00;
    if (s10 > sA) { cA = c10; sA = s10; } if (s01 > sA) { cA = c01; sA = s01; } if (s11 > sA) { cA = c11; sA = s11; }
    int cB = cA; float sB = 0.;
    if (c00 != cA && s00 > sB) { cB = c00; sB = s00; } if (c10 != cA && s10 > sB) { cB = c10; sB = s10; }
    if (c01 != cA && s01 > sB) { cB = c01; sB = s01; } if (c11 != cA && s11 > sB) { cB = c11; sB = s11; }
    float al = smoothstep(.4, .6, sA / max(sA + sB, 1e-4));       // peso de A
    vec2 uvc = (pc + .5) / N;
    vec4 cs = textureGrad(uCls, uvc, dwx * (N / uTile.z) / N, dwy * (N / uTile.z) / N);
    float sdf = (cs.b * 255. - 128.) / 127.;
    float aa = max(pf * .7, .003);
    // borde calzada / acera: exacto, por la distancia con signo
    if (gRoadSide(cA) != gRoadSide(cB) && abs(sdf) < .95 && sB > 0.) {
      float road = 1. - smoothstep(-aa, aa, sdf);
      al = gRoadSide(cA) ? road : 1. - road;
    }
    float mac = gNoise(w / 7.3) * .65 + gNoise(w / 23.) * .35;
    vec2 nA, nB; float kA, kB;
    vec3 aA = gMat(cA, w, dwx, dwy, mac, nA, kA);
    vec3 aB = aA; nB = nA; kB = kA;
    if (al < .995) aB = gMat(cB, w, dwx, dwy, mac, nB, kB);
    float rA = G_RGH[cA], rB = G_RGH[cB];
    #ifdef RAISED
    // canto de granito del bordillo (≈ 13 cm) sobre la acera elevada
    if (vRaise > .03 && sdf > -.02 && sdf < .2) {
      float cb = (1. - smoothstep(.13 - aa, .13 + aa, sdf));
      vec2 nC; float kC; vec3 aC = gMat(15, w, dwx, dwy, mac, nC, kC);
      aA = mix(aA, aC, cb); nA = mix(nA, nC, cb); rA = mix(rA, .7, cb);
      aB = mix(aB, aC, cb); nB = mix(nB, nC, cb); rB = mix(rB, .7, cb);
    }
    // baldosa roja (ficha de la calle) y bordillo pintado de amarillo: por vértice, sin lecturas de textura
    if (vSw.x > .01) { vec3 rk = mix(vec3(1.), vec3(1.32, .62, .52), vSw.x); if (cA == 3) aA *= rk; if (cB == 3) aB *= rk; }
    if (vSw.y > .5 && vRaise > .03 && sdf > -.02 && sdf < .2) {
      float cy = (1. - smoothstep(.13 - aa, .13 + aa, sdf)) * (.85 + .15 * gNoise(w * 7.));
      vec3 yp = vec3(.62, .36, .025);
      aA = mix(aA, yp, cy); aB = mix(aB, yp, cy);
    }
    #endif
    // tinte de baja frecuencia: el color real del sitio (asfalto viejo/nuevo, albero rojizo, césped seco…)
    vec4 tint = textureGrad(uTint, (w - uTile.xy) / uTile.z, dwx / uTile.z, dwy / uTile.z);
    vec3 tr = pow(clamp(tint.rgb * 2., .3, 2.), vec3(2.2));
    aA *= mix(vec3(1.), tr, G_TS[cA]); aB *= mix(vec3(1.), tr, G_TS[cB]);
    vec3 alb = mix(aB, aA, al);
    // Conservar los límites de siembras, solados de patio, pistas y jardines del
    // PNOA. La muestra ya se leyó en map_fragment. Evitar duplicar coches en la vía.
    if (cA >= 4 && cA < 15 && cA != 12) {
      float cover = cA == 11 ? .78 : (cA == 8 || cA == 9) ? .56 : cA == 13 ? .39 : .27;
      vec3 site = max(diffuseColor.rgb, .32 * alb);
      alb = mix(alb, site, cover * al);
    }
    vec2 nrm = mix(nB, nA, al); float rough = mix(rB, rA, al), cav = mix(kB, kA, al);
    // rigola y sombra de contacto junto al bordillo
    if (sdf < 0. && sdf > -.9 && camD < 70.) {
      float edge = -sdf, dust = gNoise(w*3.2);
      float channel = 1.-smoothstep(.18-aa,.22+aa,edge);
      float joint = 1.-smoothstep(.005,.019+aa,abs(edge-.21));
      float border = 1.-smoothstep(.0,.6+.23*dust,edge);
      alb = mix(alb,vec3(.25,.22,.185),(.09+.26*dust)*border);
      alb *= (1.-.39*(1.-smoothstep(.0,.22,edge))+.09*channel-.22*joint);
    }
    // pintura vial: blanca o amarilla, mate, con desgaste
    float psd = (cs.g * 255. - 128.) / 254.;          // distancia con signo al borde de la marca (m)
    // Un mismo paso de acera a acera, recortado al asfalto. La fase de las
    // barras sale del centro y no depende del píxel de la ortofoto ni del sentido.
    bool zebra = false;
    if (sdf < 0. && (cA == 1 || cA == 2 || cB == 1 || cB == 2)) {
      vec4 crossInfo = textureLod(uCross,uvc,0.);
      float halfRoad = length(crossInfo.zw);
      if (halfRoad > 1.) {
        vec2 d = w-uTile.xy-crossInfo.xy, axis = crossInfo.zw/halfRoad;
        float u = abs(dot(d,axis)), v = abs(dot(d,vec2(-axis.y,axis.x)));
        if (u < 5.85 && v < halfRoad+1.65) {
          float period = (halfRoad-.18)/max(1.,floor(halfRoad));
          float bar = (abs(fract(v/period)-.5)-.25)*period;
          psd = max(max(bar, u-1.92), max(v-halfRoad+.18, sdf+.15));
          zebra = true;
        }
      }
    }
    if (psd < aa + .01) {
      vec2 pn = pc + .5; ivec2 ni = clamp(ivec2(floor(pn)), ivec2(0), mx);
      float raw = texelFetch(uCls, ni, 0).r * 255.;
      bool yel = !zebra && mod(floor(raw + .5), 16.) >= 7.5;
      float pa = 1. - smoothstep(-aa, aa, psd + .004);
      pa *= .8 + .2 * smoothstep(.15, .75, gNoise(w * 2.3) * .6 + gNoise(w * 9.1) * .4 + (1. - cav) * .3);
      vec3 pc3 = yel ? vec3(.72, .46, .06) : vec3(.70, .70, .68);
      alb = mix(alb, pc3 * (.94 + .06 * gNoise(w * 31.)), pa);
      rough = mix(rough, .55, pa); nrm *= 1. - .65 * pa;
    }
    // piscinas y fuentes: agua con ondas y cáusticas
    float fw = (cA == 12 ? al : 0.) + (cB == 12 ? 1. - al : 0.);
    if (fw > .01) {
      vec2 q = w * 5.4;
      float c1 = sin(q.x * 1.7 + uTime * 1.3 + sin(q.y * 1.1 + uTime * .7) * 1.4);
      float c2 = sin(q.y * 2.1 - uTime * 1.1 + sin(q.x * .9 - uTime * .5) * 1.6);
      float ca = pow(max(0., 1. - abs(c1 + c2) * .86), 4.) * (1.-smoothstep(12.,52.,camD));
      float depth = smoothstep(.35,1.,fw);
      vec3 water = mix(vec3(.09,.31,.32),vec3(.017,.20,.25),depth*(.4+.6*mac));
      water = mix(water, diffuseColor.rgb, .58 * smoothstep(.02,.12,diffuseColor.b - diffuseColor.r));
      water += ca*vec3(.075,.12,.12)+.026*sin(q.x*.6+q.y*.3+uTime);
      alb = mix(alb, water, fw); rough = mix(rough, .17, fw); nrm = mix(nrm,vec2(c1,c2)*.076,fw);
    }
    if (paint.a > .0) {
      float grain = .76 + .25 * mac + .16 * cav + .12 * gNoise(w * 24.);
      alb = mix(alb, paint.rgb * grain, paint.a);
      rough = mix(rough, .87, paint.a);
      nrm *= 1. - .55 * paint.a;
    }
    diffuseColor.rgb = mix(alb * tint.a, diffuseColor.rgb, fFar);
    gPert = vec3(nrm.x, 0., nrm.y) * (1. - fFar);
    gRough = mix(rough + cav * .06, 1., fFar);
  }
}
#endif
`;
  // parches de shader para un material de suelo (terreno o acera elevada)
  function patch(sh, uni, raised) {
    Object.assign(sh.uniforms, shared, uni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vGWp; attribute vec2 aCob; varying vec2 vCob;
#ifdef RAISED
attribute float aRaise; varying float vRaise; attribute vec2 aSw; varying vec2 vSw;
#endif`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vGWp = (modelMatrix * vec4(transformed, 1.0)).xyz; vCob = aCob;
#ifdef RAISED
vRaise = aRaise; vSw = aSw;
{ // la acera se ve 12 cm más alta, pero su profundidad es la del suelo (+3 mm): lo que está apoyado en el
  // terreno (peatones, tapas, mobiliario) no queda hundido en ella.
  vec3 n = normalize(objectNormal); float r = max(aRaise - .003, 0.);
  float a = dot(n, cameraPosition - vGWp);
  if (a > .05 && r > 0.) { float t = min((a + r) / a, 40.); gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + (vGWp - cameraPosition) * t, 1.); }
}
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uCls, uTint; uniform vec3 uTile; uniform float uHi, uTime, uClsN; varying vec3 vGWp; varying vec2 vCob;
uniform sampler2D uPark; uniform vec4 uParkRect;
uniform highp sampler2D uCross;
#ifdef RAISED
varying float vRaise; varying vec2 vSw;
#endif
${common}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
vec3 gPert = vec3(0.); float gRough = 1.;
${frag}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= gRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(gPert, 0.)).xyz);');
  }
  // bordillo (caras verticales y chaflán): granito de la capa 15
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, vertexColors: true });
  curbMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, shared);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aCuv; varying vec2 vCuv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCuv = aCuv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform mediump sampler2DArray uGAlb, uGNrm; uniform vec3 uGK[16]; varying vec2 vCuv;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
vec4 gC = texture(uGAlb, vec3(vCuv, 15.)); vec4 gN = texture(uGNrm, vec3(vCuv, 15.));
diffuseColor.rgb *= gC.rgb * uGK[15] * (0.92 + 0.16 * fract(sin(floor(vCuv.x * 2.) * 12.9898) * 43758.5)) * (0.85 + 0.15 * gN.b);`);
  };
  curbMat.customProgramCacheKey = () => 'gcurb';
  return { patch, curbMat, shared, cobble: gc.cobbleRoads || [] };
}
