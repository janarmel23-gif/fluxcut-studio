// WebGL effect passes. Each pass: upload a 2D canvas as a texture, run a fragment shader,
// draw the result back into that canvas. Unpremultiplied alpha throughout.
import { canvas, hexToRgb, clamp, scratch } from '../core/util.js';
import { curveTable } from './curves.js';
import { cpuPass } from './cpufx.js';
import { CST_GLSL, cstConfig, glMat3 } from './colorspace.js';

let gl, glc, quad;
const progs = {};
const lutTex = new Map(); // key -> {tex, size}

const VS = `attribute vec2 p; varying vec2 uv; void main(){ uv = p*0.5+0.5; uv.y = 1.0-uv.y; gl_Position = vec4(p,0.,1.); }`;
const HEAD = `precision highp float; varying vec2 uv; uniform sampler2D src; uniform vec2 res; uniform float time;
float luma(vec3 c){ return dot(c, vec3(0.2126,0.7152,0.0722)); }
vec3 rgb2hsv(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); float e=1.0e-10; return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)),d/(q.x+e),q.x); }
vec3 hsv2rgb(vec3 c){ vec4 K=vec4(1.,2./3.,1./3.,3.); vec3 p=abs(fract(c.xxx+K.xyz)*6.-K.www); return c.z*mix(K.xxx,clamp(p-K.xxx,0.,1.),c.y); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
`;

const FS = {
  color: `uniform float exposure,contrast,highlights,shadows,whites,blacks,temperature,tint,vibrance,saturation,brightness;
  void main(){ vec4 s=texture2D(src,uv); vec3 c=s.rgb;
    c *= pow(2.0, exposure);
    c += brightness*0.004;
    c.r *= 1.0 + temperature*0.0035; c.b *= 1.0 - temperature*0.0035; c.g *= 1.0 - tint*0.003;
    float L = luma(c);
    c += c * shadows*0.008 * (1.0-smoothstep(0.0,0.5,L));
    c += c * highlights*0.006 * smoothstep(0.45,1.0,L);
    c = mix(vec3(blacks*-0.0025), vec3(1.0+whites*0.004), c) ;
    c = (c-0.5)*(1.0+contrast*0.01)+0.5;
    L = luma(c);
    float sat = max(c.r,max(c.g,c.b)) - min(c.r,min(c.g,c.b));
    c = mix(vec3(L), c, 1.0 + vibrance*0.01*(1.0-sat));
    c = mix(vec3(luma(c)), c, saturation*0.01);
    gl_FragColor = vec4(clamp(c,0.,1.), s.a); }`,
  wheels: `uniform vec3 lift, gammaC, gain, offset; uniform float liftL, gammaL, gainL, offsetL;
  void main(){ vec4 s=texture2D(src,uv); vec3 c=s.rgb; float L=luma(c);
    float ws=1.0-smoothstep(0.0,0.55,L), wh=smoothstep(0.45,1.0,L), wm=1.0-ws-wh;
    c += lift*ws*0.35 + liftL*ws*0.25;
    c += gammaC*max(wm,0.)*0.30 + gammaL*max(wm,0.)*0.25;
    c += gain*wh*0.30 + gainL*wh*0.30;
    c += offset*0.25 + offsetL*0.25;
    gl_FragColor=vec4(clamp(c,0.,1.),s.a); }`,
  hsl: `uniform float hH[6], hS[6], hL[6];
  void main(){ vec4 s=texture2D(src,uv); vec3 hsv=rgb2hsv(s.rgb); float h=hsv.x*6.0;
    float dh=0., ds=0., dl=0.;
    for(int i=0;i<6;i++){ float d=abs(h-float(i)); d=min(d,6.0-d); float w=max(0.,1.0-d); w=w*w*(3.-2.*w);
      dh+=hH[i]*w; ds+=hS[i]*w; dl+=hL[i]*w; }
    hsv.x=fract(hsv.x+dh/360.); hsv.y=clamp(hsv.y*(1.+ds*0.01),0.,1.); hsv.z=clamp(hsv.z*(1.+dl*0.006*hsv.y),0.,1.);
    gl_FragColor=vec4(hsv2rgb(hsv),s.a); }`,
  lut: `uniform sampler2D lut; uniform float size, intensity;
  vec3 sampleLut(vec3 c){ float b=c.b*(size-1.0); float b0=floor(b), b1=min(b0+1.0,size-1.0);
    vec2 o=vec2(c.r*(size-1.0)+0.5, c.g*(size-1.0)+0.5);
    vec3 x0=texture2D(lut, vec2((b0*size+o.x)/(size*size), o.y/size)).rgb;
    vec3 x1=texture2D(lut, vec2((b1*size+o.x)/(size*size), o.y/size)).rgb;
    return mix(x0,x1,b-b0); }
  void main(){ vec4 s=texture2D(src,uv); vec3 g=sampleLut(clamp(s.rgb,0.,1.)); gl_FragColor=vec4(mix(s.rgb,g,intensity),s.a); }`,
  chromaKey: `uniform vec3 key; uniform float similarity, smoothness, spill;
  vec2 uvc(vec3 c){ return vec2(-0.169*c.r-0.331*c.g+0.5*c.b, 0.5*c.r-0.419*c.g-0.081*c.b); }
  void main(){ vec4 s=texture2D(src,uv); float d=distance(uvc(s.rgb), uvc(key));
    float a=smoothstep(similarity, similarity+smoothness+0.0001, d);
    float sp=pow(clamp((d-similarity)/max(spill,0.0001),0.,1.),1.5);
    vec3 c=mix(vec3(luma(s.rgb)), s.rgb, sp);
    gl_FragColor=vec4(c, s.a*a); }`,
  // Enhance, pass 1: edge-preserving (bilateral) smoothing — melts compression blocks and noise, keeps real edges.
  // stp spreads the 5×5 taps to match how much the detail was enlarged (blocks of a 480p source are ~18 px at 1080p).
  enhanceClean: `uniform float strength, stp;
  void main(){ vec2 px=stp/res; vec4 c0=texture2D(src,uv); float sig=0.025+0.11*strength; float is2=1.0/(2.0*sig*sig);
    vec3 acc=vec3(0.); float ws=0.;
    for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 o=vec2(float(i),float(j)); vec4 s=texture2D(src,uv+o*px); vec3 d=s.rgb-c0.rgb;
      float w=exp(-dot(o,o)*0.22-dot(d,d)*is2)*(s.a+0.002); acc+=s.rgb*w; ws+=w; }
    gl_FragColor=vec4(mix(c0.rgb,acc/max(ws,1e-5),clamp(strength*1.25,0.,1.)),c0.a); }`,
  // Denoise in each frame (v2.4, was a CPU pixel loop): blur a 5×5 neighbourhood, then keep the blur only where it differs
  // little from the pixel (grain) and the original where it differs a lot (edges): an edge-aware surface blur.
  surfaceDenoise: `uniform float amount, radius, thr;
  void main(){ vec4 c0=texture2D(src,uv); vec2 px=vec2(radius*0.5)/res; vec3 acc=vec3(0.); float ws=0.;
    for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 o=vec2(float(i),float(j)); float g=exp(-dot(o,o)*0.35); acc+=texture2D(src,uv+o*px).rgb*g; ws+=g; }
    vec3 b=acc/ws; float d=abs(dot(c0.rgb-b,vec3(0.299,0.587,0.114))); float q=clamp(1.0-d/thr,0.,1.);
    gl_FragColor=vec4(mix(c0.rgb,b,amount*q*q),c0.a); }`,
  // Enhance, pass 2: contrast-adaptive sharpening (after AMD FidelityFX CAS): strong on soft detail, gentle on edges, no halos
  enhanceSharp: `uniform float amount, stp;
  void main(){ vec2 px=stp/res; vec4 e4=texture2D(src,uv); vec3 e=e4.rgb;
    vec3 b=texture2D(src,uv-vec2(0.,px.y)).rgb, d=texture2D(src,uv-vec2(px.x,0.)).rgb, f=texture2D(src,uv+vec2(px.x,0.)).rgb, hh=texture2D(src,uv+vec2(0.,px.y)).rgb;
    vec3 mn=min(min(min(d,e),min(f,b)),hh), mx=max(max(max(d,e),max(f,b)),hh);
    vec3 amp=sqrt(clamp(min(mn,1.0-mx)/max(mx,vec3(1e-4)),0.,1.));
    vec3 w=amp*(-1.0/mix(8.0,4.2,clamp(amount,0.,1.)));
    vec3 r=(b*w+d*w+f*w+hh*w+e)/(1.0+4.0*w);
    gl_FragColor=vec4(clamp(r,0.,1.),e4.a); }`,
  // Color Space Transform: HDR (HLG / PQ) and camera log → Rec.709 (math in colorspace.js)
  cst: CST_GLSL,
  sharpen: `uniform float amount;
  void main(){ vec2 px=1.0/res; vec4 s=texture2D(src,uv);
    vec3 b=texture2D(src,uv+vec2(px.x,0)).rgb+texture2D(src,uv-vec2(px.x,0)).rgb+texture2D(src,uv+vec2(0,px.y)).rgb+texture2D(src,uv-vec2(0,px.y)).rgb;
    vec3 c=s.rgb + (s.rgb*4.0-b)*amount*0.01; gl_FragColor=vec4(clamp(c,0.,1.),s.a); }`,
  vignette: `uniform float amount,size,softness;
  void main(){ vec4 s=texture2D(src,uv); vec2 d=(uv-0.5)*vec2(res.x/res.y,1.0); float r=length(d)/0.85;
    float m=smoothstep(size, size+softness, r); vec3 c = amount>0. ? s.rgb*(1.0-m*amount) : mix(s.rgb, vec3(1.), m*-amount);
    gl_FragColor=vec4(c,s.a); }`,
  grain: `uniform float amount, size;
  void main(){ vec4 s=texture2D(src,uv); vec2 p=floor(uv*res/size); float n=hash(p+fract(time*7.31)*100.)-0.5;
    float L=luma(s.rgb); vec3 c=s.rgb+n*amount*(0.6-abs(L-0.5)); gl_FragColor=vec4(clamp(c,0.,1.),s.a); }`,
  glitch: `uniform float amount, speed;
  void main(){ float t=floor(time*speed); float band=floor(uv.y*24.0); float r=hash(vec2(band,t));
    float off=(r>0.75? (hash(vec2(t,band*3.1))-0.5)*amount*0.004*20.0 : 0.0);
    vec2 u=uv+vec2(off,0.); float sp=amount*0.0008;
    vec4 cr=texture2D(src,u+vec2(sp,0.)), cg=texture2D(src,u), cb=texture2D(src,u-vec2(sp,0.));
    gl_FragColor=vec4(cr.r,cg.g,cb.b,max(cg.a,max(cr.a,cb.a))); }`,
  spotlight: `uniform float cx, cy, radius, feather, dim;
  void main(){ vec4 s=texture2D(src,uv); vec2 d=(uv-vec2(cx,cy))*vec2(res.x/res.y,1.0);
    float m=smoothstep(radius, radius+feather, length(d)); gl_FragColor=vec4(s.rgb*(1.0-dim*m), s.a); }`,
  magnifier: `uniform float cx, cy, radius, zoom, border;
  void main(){ vec4 s0=texture2D(src,uv); if (radius < 0.002) { gl_FragColor=s0; return; }
    vec2 c=vec2(cx,cy); float r=length((uv-c)*vec2(res.x/res.y,1.0));
    vec4 s = r < radius ? texture2D(src, c+(uv-c)/zoom) : s0;
    float edge = border > 0.0 ? smoothstep(radius-border, radius-border*0.4, r)*(1.0-smoothstep(radius, radius+border*0.3, r)) : 0.0;
    float shadow = step(radius, r)*(1.0-smoothstep(radius, radius+0.04, r))*0.45;
    vec3 col = mix(s.rgb*(1.0-shadow), vec3(1.0), edge); gl_FragColor=vec4(col, max(s.a, edge)); }`,
  // RGB + Hue-vs curves from a 256×8 lookup texture (see curves.js)
  curves: `uniform sampler2D ctex; uniform float amount;
  float cv(float row, float x){ return texture2D(ctex, vec2((clamp(x,0.,1.)*255.0+0.5)/256.0, (row+0.5)/8.0)).r; }
  void main(){ vec4 s=texture2D(src,uv); vec3 c=clamp(s.rgb,0.,1.);
    c = vec3(cv(1., cv(0., c.r)), cv(2., cv(0., c.g)), cv(3., cv(0., c.b)));
    vec3 hsv = rgb2hsv(c); float L = luma(c);
    float hh = cv(4., hsv.x) - 0.5, hs = cv(5., hsv.x) * 2.0, hl = cv(6., hsv.x) - 0.5, ls = cv(7., L) * 2.0;
    hsv.x = fract(hsv.x + hh); hsv.z = clamp(hsv.z * (1.0 + hl * 2.0 * hsv.y), 0., 1.); hsv.y = clamp(hsv.y * hs * ls, 0., 1.);
    gl_FragColor = vec4(mix(s.rgb, hsv2rgb(hsv), amount), s.a); }`,
  // HSL qualifier (secondary correction): select a colour range, correct only inside it
  qualifier: `uniform float hc, hw, smin, smax, lmin, lmax, soft, showMatte, invert, hueShift, satAdj, lumAdj, expo, outSat;
  float band(float x, float lo, float hi, float s){ return smoothstep(lo - s - 0.0001, lo, x) * (1.0 - smoothstep(hi, hi + s + 0.0001, x)); }
  void main(){ vec4 s=texture2D(src,uv); vec3 hsv=rgb2hsv(s.rgb); float L=luma(s.rgb);
    float dh=abs(hsv.x-hc); dh=min(dh,1.0-dh);
    float m=(1.0-smoothstep(hw, hw+soft+0.0001, dh)) * band(hsv.y, smin, smax, soft) * band(L, lmin, lmax, soft);
    if (invert > 0.5) m = 1.0 - m;
    if (showMatte > 0.5) { gl_FragColor = vec4(vec3(m), s.a); return; }
    vec3 h2 = hsv; h2.x = fract(h2.x + hueShift); h2.y = clamp(h2.y * satAdj, 0., 1.); h2.z = clamp(h2.z * lumAdj, 0., 1.);
    vec3 inside = clamp(hsv2rgb(h2) * pow(2.0, expo), 0., 1.);
    vec3 outside = mix(vec3(L), s.rgb, outSat);
    gl_FragColor = vec4(mix(outside, inside, m), s.a); }`,
  // four-corner pin: projective warp through the inverse homography
  cornerPin: `uniform mat3 Hinv;
  void main(){ vec3 q = Hinv * vec3(uv, 1.0); if (q.z <= 0.0) { gl_FragColor = vec4(0.); return; }
    vec2 t = q.xy / q.z; float e = min(min(t.x, t.y), min(1.0 - t.x, 1.0 - t.y));
    if (e < -0.002) { gl_FragColor = vec4(0.); return; }
    vec4 c = texture2D(src, clamp(t, 0., 1.)); c.a *= smoothstep(-0.002, 0.002, e); gl_FragColor = c; }`,
  // luminance → alpha (luma mattes)
  lumaKey: `uniform float invert;
  void main(){ vec4 s=texture2D(src,uv); float l=luma(s.rgb); if (invert > 0.5) l = 1.0 - l; gl_FragColor=vec4(s.rgb, s.a*l); }`,
  // depth effects (depth map on unit 2: white = near)
  depthBlur: `uniform sampler2D depth; uniform float focus, range, amount;
  void main(){ float d=texture2D(depth,uv).r; float coc=clamp(abs(d-focus)/max(range,0.001),0.,1.)*amount;
    vec4 acc=vec4(0.); float ws=0.;
    for(int i=0;i<32;i++){ float a=float(i)*2.39996; float r=sqrt((float(i)+0.5)/32.0)*coc; vec2 o=vec2(cos(a),sin(a))*r/res;
      float dd=texture2D(depth,uv+o).r; float w=1.0 - smoothstep(0.0, 0.25, (d-dd)*step(0.0, focus-d)); // keep sharp near objects from bleeding
      acc+=texture2D(src,uv+o)*w; ws+=w; }
    gl_FragColor = ws > 0.0 ? acc/ws : texture2D(src,uv); }`,
  depthFog: `uniform sampler2D depth; uniform vec3 fogColor; uniform float start, end, density;
  void main(){ vec4 s=texture2D(src,uv); float far=1.0-texture2D(depth,uv).r; float f=smoothstep(start,end+0.0001,far)*density;
    gl_FragColor=vec4(mix(s.rgb,fogColor,f), s.a); }`,
  parallax: `uniform sampler2D depth; uniform vec2 shift; uniform float zoom, focus;
  void main(){ vec2 p=(uv-0.5)/zoom+0.5; vec2 q=p;
    for(int i=0;i<4;i++){ float d=texture2D(depth,q).r; q=p-shift*(d-focus); }
    gl_FragColor=texture2D(src, clamp(q,0.,1.)); }`,
  // optical-flow frame interpolation: A warped forward, B backward, blended
  interp: `uniform sampler2D srcB, flow; uniform float frac; uniform vec2 range;
  void main(){ vec2 f=(texture2D(flow,uv).rg-0.5)*range;
    vec4 a=texture2D(src, uv - f*frac), b=texture2D(srcB, uv + f*(1.0-frac));
    gl_FragColor=mix(a,b,frac); }`,
};

let lostAt = 0;
/** Forget every GL object: they all die with the context. */
function resetGL() {
  gl = undefined; glc = null; quad = null; lostAt = performance.now();
  for (const k of Object.keys(progs)) delete progs[k];
  lutTex.clear(); curveTexs.clear();
}
function init() {
  // the GPU process can crash (driver reset, "Context was lost"): rebuild instead of breaking playback,
  // retrying at most every 2 s while the browser is still recovering
  if (gl && gl.isContextLost()) resetGL();
  if (gl !== undefined) return !!gl;
  if (lostAt && performance.now() - lostAt < 2000) return false;
  glc = canvas(2, 2);
  gl = glc.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: true, antialias: false });
  if (!gl || gl.isContextLost()) { if (!lostAt) console.warn('WebGL unavailable — GPU effects disabled'); gl = lostAt ? undefined : null; if (lostAt) lostAt = performance.now(); return false; }
  glc.addEventListener?.('webglcontextlost', (e) => { e.preventDefault(); console.warn('WebGL context lost — rebuilding GPU effects'); resetGL(); });
  quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  return true;
}

function program(name) {
  if (progs[name]) return progs[name];
  const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(name + ': ' + gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, HEAD + FS[name]));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const tex = gl.createTexture();
  progs[name] = { p, tex, loc: {} };
  return progs[name];
}
function U(pr, n) { return (pr.loc[n] ??= gl.getUniformLocation(pr.p, n)); }

function setupTex(tex, unit, filter = gl.LINEAR) {
  gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
}

const hueVec = (hue, amt) => { const a = (hue * Math.PI) / 180, m = amt / 100; return [Math.cos(a) * m, Math.cos(a - 2.094) * m, Math.cos(a + 2.094) * m]; };

/** Apply GPU effect `type` to canvas `c` in place. p = evaluated params, data = static data. */
/** Detail spread for the enhance passes: k × how many output pixels one pixel of real detail covers. */
export const enhanceStep = (p, data, k) => Math.max(1, (p.__up || 1) * (data?.srcScale || 1) * k);
/** Clean-up plan for a strength: wider taps and more passes as it rises (heavy blocks need 2–3 passes to melt). */
export const enhanceClean = (p) => ({ passes: p.clean >= 70 ? 3 : p.clean >= 35 ? 2 : 1, k: 0.7 + 0.7 * (p.clean / 100) });
export function gpuPass(type, c, p, data, time = 0) {
  if (type === 'enhance') { // clean (1–3 passes), then restore detail
    if (p.clean > 0) for (let n = enhanceClean(p).passes; n > 0; n--) gpuPass('enhanceClean', c, p, data, time);
    if (p.detail > 0) gpuPass('enhanceSharp', c, p, data, time);
    return;
  }
  try { return gpuPassRaw(type, c, p, data, time); } catch (e) { if (lostNow()) return; throw e; }
}
/** True (and state reset) when an error came from the context dying mid-pass. */
function lostNow() { if (gl && gl.isContextLost()) { resetGL(); return true; } return false; }
function gpuPassRaw(type, c, p, data, time) {
  if (!FS[type]) return;
  if (!init()) { cpuPass(type, c, p, data, time); return; } // no graphics card / WebGL: same effect on the CPU
  const w = c.width, h = c.height;
  if (glc.width !== w || glc.height !== h) { glc.width = w; glc.height = h; }
  const pr = program(type);
  gl.viewport(0, 0, w, h); gl.useProgram(pr.p);
  setupTex(pr.tex, 0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
  gl.uniform1i(U(pr, 'src'), 0); gl.uniform2f(U(pr, 'res'), w, h); gl.uniform1f(U(pr, 'time'), time);
  const f = (n, v) => gl.uniform1f(U(pr, n), v);
  switch (type) {
    case 'surfaceDenoise': f('amount', p.amount); f('radius', p.radius); f('thr', p.thr); break;
    case 'color': for (const k of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation', 'brightness']) f(k, p[k] ?? 0); break;
    case 'wheels':
      gl.uniform3fv(U(pr, 'lift'), hueVec(p.liftHue, p.liftAmt)); gl.uniform3fv(U(pr, 'gammaC'), hueVec(p.gammaHue, p.gammaAmt)); gl.uniform3fv(U(pr, 'gain'), hueVec(p.gainHue, p.gainAmt));
      f('liftL', p.liftLum / 100); f('gammaL', p.gammaLum / 100); f('gainL', p.gainLum / 100);
      gl.uniform3fv(U(pr, 'offset'), hueVec(p.offsetHue ?? 0, p.offsetAmt ?? 0)); f('offsetL', (p.offsetLum ?? 0) / 100); break;
    case 'hsl': {
      const bands = ['red', 'yellow', 'green', 'cyan', 'blue', 'magenta'];
      gl.uniform1fv(U(pr, 'hH'), bands.map((b) => p[b + 'H'])); gl.uniform1fv(U(pr, 'hS'), bands.map((b) => p[b + 'S'])); gl.uniform1fv(U(pr, 'hL'), bands.map((b) => p[b + 'L'])); break;
    }
    case 'lut': {
      const L = getLut(data); setupTex(L.tex, 1); gl.uniform1i(U(pr, 'lut'), 1); f('size', L.size); f('intensity', (p.intensity ?? 100) / 100); break;
    }
    case 'chromaKey': {
      const k = hexToRgb(data.color || '#00ff00').map((x) => x / 255); gl.uniform3fv(U(pr, 'key'), k);
      f('similarity', (p.similarity / 100) * 0.4); f('smoothness', (p.smoothness / 100) * 0.3); f('spill', 0.0001 + (1 - p.spill / 100) * 0.3); break;
    }
    case 'sharpen': f('amount', p.amount); break;
    case 'cst': { const k = cstConfig(data, p); f('srcK', k.src); f('tmK', k.tm); f('expo', k.expo); f('sat', k.sat); f('peak', k.peak); gl.uniformMatrix3fv(U(pr, 'gam'), false, glMat3(k.mat)); break; }
    case 'enhanceClean': f('strength', p.clean / 100); f('stp', enhanceStep(p, data, enhanceClean(p).k)); break;
    case 'enhanceSharp': f('amount', p.detail / 100); f('stp', enhanceStep(p, data, 0.5)); break;
    case 'vignette': f('amount', p.amount / 100); f('size', 0.2 + (p.size / 100) * 0.9); f('softness', 0.05 + p.softness / 100); break;
    case 'grain': f('amount', p.amount / 100 * 0.5); f('size', p.size); break;
    case 'glitch': f('amount', p.amount); f('speed', p.speed); break;
    case 'spotlight': f('cx', p.x / 100); f('cy', p.y / 100); f('radius', p.radius / 100); f('feather', Math.max(0.001, p.feather / 100)); f('dim', p.dim / 100); break;
    case 'magnifier': f('cx', p.x / 100); f('cy', p.y / 100); f('radius', p.radius / 100); f('zoom', Math.max(1, p.zoom)); f('border', p.border / 720); break;
    case 'curves': { const t = curveTex(data.curves); setupTex(t, 1); gl.uniform1i(U(pr, 'ctex'), 1); f('amount', (p.amount ?? 100) / 100); break; }
    case 'qualifier': {
      f('hc', ((p.hue % 360) + 360) % 360 / 360); f('hw', p.hueWidth / 720); f('smin', p.satMin / 100); f('smax', p.satMax / 100); f('lmin', p.lumMin / 100); f('lmax', p.lumMax / 100);
      f('soft', p.softness / 100 * 0.25); f('showMatte', data.showMatte ? 1 : 0); f('invert', data.invert ? 1 : 0);
      f('hueShift', p.hueShift / 360); f('satAdj', p.saturation / 100); f('lumAdj', 1 + p.lightness / 100); f('expo', p.exposure); f('outSat', p.outsideSat / 100); break;
    }
    case 'cornerPin': gl.uniformMatrix3fv(U(pr, 'Hinv'), false, cornerPinInverse(p)); break;
    case 'lumaKey': f('invert', p.invert ? 1 : 0); break;
    case 'depthBlur': case 'depthFog': case 'parallax': {
      if (!p.__depth) return; // no depth map yet
      const dt = pr.texD ||= gl.createTexture(); setupTex(dt, 2); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p.__depth); gl.uniform1i(U(pr, 'depth'), 2);
      if (type === 'depthBlur') { f('focus', p.focus / 100); f('range', Math.max(0.01, p.range / 100)); f('amount', p.amount * (p.__pxScale || 1)); }
      else if (type === 'depthFog') { gl.uniform3fv(U(pr, 'fogColor'), hexToRgb(data.color || '#c8d2dc').map((x) => x / 255)); f('start', p.start / 100); f('end', p.end / 100); f('density', p.density / 100); }
      else { const a = (p.angle * Math.PI) / 180, ph = Math.sin(2 * Math.PI * (p.speed || 0) * time + (p.phase || 0)); gl.uniform2f(U(pr, 'shift'), Math.cos(a) * p.amount / 100 * ph, Math.sin(a) * p.amount / 100 * ph); f('zoom', 1 + p.zoom / 100); f('focus', p.focus / 100); }
      break;
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  const loc = gl.getAttribLocation(pr.p, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const ctx = c.getContext('2d'); ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'copy'; ctx.globalAlpha = 1; ctx.filter = 'none';
  ctx.drawImage(glc, 0, 0); ctx.restore();
}

// ── LUTs ─────────────────────────────────────────────────────────────
const S = 17;
const look = {
  tealOrange: ([r, g, b]) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; const w = l; return [r + (0.12 * w - 0.06 * (1 - w)), g + 0.02 * w - 0.01, b - 0.12 * w + 0.1 * (1 - w)]; },
  filmWarm: ([r, g, b]) => { const c = (x) => 0.04 + 0.92 * (x * x * (3 - 2 * x)); return [c(r) * 1.06, c(g) * 1.0, c(b) * 0.88]; },
  coolNight: ([r, g, b]) => [r * 0.8, g * 0.92, Math.min(1, b * 1.15 + 0.04)],
  bleach: ([r, g, b]) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; const s = (x) => x * x * (3 - 2 * x); return [s(0.5 * r + 0.5 * l), s(0.5 * g + 0.5 * l), s(0.5 * b + 0.5 * l)]; },
  vintage: ([r, g, b]) => [0.1 + r * 0.85, 0.08 + g * 0.8, 0.12 + b * 0.65],
  mono: ([r, g, b]) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; const s = l * l * (3 - 2 * l); return [s, s, s]; },
  crossProcess: ([r, g, b]) => [r * r * (3 - 2 * r), Math.pow(g, 0.85), b * 0.7 + 0.15],
  moody: ([r, g, b]) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; return [r * 0.85 + l * 0.1, g * 0.95 + 0.02, b * 0.85 + l * 0.08]; },
  golden: ([r, g, b]) => [Math.min(1, r * 1.12 + 0.03), g * 1.03 + 0.01, b * 0.78],
  cyber: ([r, g, b]) => { const l = 0.3 * r + 0.59 * g + 0.11 * b; return [r * 0.9 + 0.25 * l * (1 - l) * 2, g * 0.75, Math.min(1, b * 1.2 + 0.1 * (1 - l))]; },
};

const lutKey = (data) => data.cube ? 'cube:' + data.cubeName + data.cube.length : 'p:' + (data.preset || 'tealOrange');
const lutTables = new Map();
/** The LUT as a plain table (index (b*size*size + g*size + r)*4) — used by the GPU texture and the CPU path. */
export function lutTable(data) {
  const key = lutKey(data); let T = lutTables.get(key); if (T) return T;
  let size, table;
  if (data.cube) ({ size, table } = parseCube(data.cube));
  else {
    size = S; table = new Uint8Array(S * S * S * 4); const fn = look[data.preset] || look.tealOrange;
    for (let b = 0; b < S; b++) for (let g = 0; g < S; g++) for (let r = 0; r < S; r++) {
      const o = fn([r / (S - 1), g / (S - 1), b / (S - 1)]); const i = (b * S * S + g * S + r) * 4;
      table[i] = clamp(o[0], 0, 1) * 255; table[i + 1] = clamp(o[1], 0, 1) * 255; table[i + 2] = clamp(o[2], 0, 1) * 255; table[i + 3] = 255;
    }
  }
  T = { size, table }; lutTables.set(key, T); if (lutTables.size > 16) lutTables.delete(lutTables.keys().next().value);
  return T;
}
export function getLut(data) {
  const key = lutKey(data);
  let L = lutTex.get(key);
  if (L) return L;
  const { size, table } = lutTable(data);
  // Tiled layout: width = size*size (blue slices side by side), height = size
  const px = new Uint8Array(size * size * size * 4);
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const si = (b * size * size + g * size + r) * 4, di = (g * size * size + b * size + r) * 4;
    px[di] = table[si]; px[di + 1] = table[si + 1]; px[di + 2] = table[si + 2]; px[di + 3] = 255;
  }
  const tex = gl.createTexture(); setupTex(tex, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size * size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  L = { tex, size }; lutTex.set(key, L); return L;
}

export function parseCube(text) {
  let size = 0; const vals = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim(); if (!l || l[0] === '#') continue;
    if (l.startsWith('LUT_3D_SIZE')) size = parseInt(l.split(/\s+/)[1]);
    else if (/^[-\d.]/.test(l)) { const p = l.split(/\s+/).map(Number); if (p.length >= 3) vals.push(p); }
  }
  if (!size || vals.length < size ** 3) throw new Error('Invalid .cube LUT');
  const table = new Uint8Array(size ** 3 * 4);
  vals.slice(0, size ** 3).forEach((v, i) => { table[i * 4] = clamp(v[0], 0, 1) * 255; table[i * 4 + 1] = clamp(v[1], 0, 1) * 255; table[i * 4 + 2] = clamp(v[2], 0, 1) * 255; table[i * 4 + 3] = 255; });
  return { size, table };
}

export const gpuAvailable = () => init();

// ── curves / corner pin / interpolation helpers ─────────────────────
const curveTexs = new Map();
function curveTex(curves) {
  const key = JSON.stringify(curves || null);
  let t = curveTexs.get(key); if (t) return t;
  t = gl.createTexture(); setupTex(t, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveTable(curves || undefined));
  curveTexs.set(key, t);
  if (curveTexs.size > 24) { const [k, old] = curveTexs.entries().next().value; gl.deleteTexture(old); curveTexs.delete(k); }
  return t;
}

/** Homography taking the unit square to quad p0..p3 (TL, TR, BR, BL), row-major 3×3. */
export function squareToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  if (Math.abs(dx3) < 1e-12 && Math.abs(dy3) < 1e-12) return [x1 - x0, x2 - x1, x0, y1 - y0, y2 - y1, y0, 0, 0, 1];
  const den = dx1 * dy2 - dx2 * dy1 || 1e-12, g = (dx3 * dy2 - dx2 * dy3) / den, h = (dx1 * dy3 - dx3 * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}
/** Column-major inverse homography for the cornerPin shader (params in % of the frame). */
export function cornerPinInverse(p) {
  const H = squareToQuad([[p.tlX / 100, p.tlY / 100], [p.trX / 100, p.trY / 100], [p.brX / 100, p.brY / 100], [p.blX / 100, p.blY / 100]]);
  const m = invert3(H);
  return new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
}

/** Motion-compensated in-between of A and B (flow: fw×fh normalised vectors). Returns a canvas. */
export function gpuInterp(A, B, flow, fw, fh, frac) {
  try { return gpuInterpRaw(A, B, flow, fw, fh, frac); } catch (e) { if (lostNow()) return null; throw e; }
}
function gpuInterpRaw(A, B, flow, fw, fh, frac) {
  if (!init()) return null;
  const w = A.width, h = A.height;
  if (glc.width !== w || glc.height !== h) { glc.width = w; glc.height = h; }
  const pr = program('interp');
  gl.viewport(0, 0, w, h); gl.useProgram(pr.p);
  setupTex(pr.tex, 0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, A);
  const tb = pr.texB ||= gl.createTexture(); setupTex(tb, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, B);
  let mx = 0.002; for (let i = 0; i < flow.length; i++) mx = Math.max(mx, Math.abs(flow[i]));
  const range = mx * 2.2, px = new Uint8Array(fw * fh * 4);
  for (let i = 0, j = 0; i < flow.length; i += 2, j += 4) { px[j] = clamp(Math.round((flow[i] / range + 0.5) * 255), 0, 255); px[j + 1] = clamp(Math.round((flow[i + 1] / range + 0.5) * 255), 0, 255); px[j + 3] = 255; }
  const tf = pr.texF ||= gl.createTexture(); setupTex(tf, 2); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.uniform1i(U(pr, 'src'), 0); gl.uniform1i(U(pr, 'srcB'), 1); gl.uniform1i(U(pr, 'flow'), 2);
  gl.uniform2f(U(pr, 'res'), w, h); gl.uniform1f(U(pr, 'frac'), frac); gl.uniform2f(U(pr, 'range'), range, range);
  drawQuad(pr);
  const out = scratch('interpOut', w, h); out._ctx.drawImage(glc, 0, 0); return out;
}
function drawQuad(pr) {
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  const loc = gl.getAttribLocation(pr.p, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
