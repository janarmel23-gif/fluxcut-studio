// WebGL effect passes. Each pass: upload a 2D canvas as a texture, run a fragment shader,
// draw the result back into that canvas. Unpremultiplied alpha throughout.
import { canvas, hexToRgb, clamp } from '../core/util.js';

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
  wheels: `uniform vec3 lift, gammaC, gain; uniform float liftL, gammaL, gainL;
  void main(){ vec4 s=texture2D(src,uv); vec3 c=s.rgb; float L=luma(c);
    float ws=1.0-smoothstep(0.0,0.55,L), wh=smoothstep(0.45,1.0,L), wm=1.0-ws-wh;
    c += lift*ws*0.35 + liftL*ws*0.25;
    c += gammaC*max(wm,0.)*0.30 + gammaL*max(wm,0.)*0.25;
    c += gain*wh*0.30 + gainL*wh*0.30;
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
};

function init() {
  if (gl !== undefined) return !!gl;
  glc = canvas(2, 2);
  gl = glc.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: true, antialias: false });
  if (!gl) { console.warn('WebGL unavailable — GPU effects disabled'); gl = null; return false; }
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
export function gpuPass(type, c, p, data, time = 0) {
  if (!init() || !FS[type]) return;
  const w = c.width, h = c.height;
  if (glc.width !== w || glc.height !== h) { glc.width = w; glc.height = h; }
  const pr = program(type);
  gl.viewport(0, 0, w, h); gl.useProgram(pr.p);
  setupTex(pr.tex, 0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
  gl.uniform1i(U(pr, 'src'), 0); gl.uniform2f(U(pr, 'res'), w, h); gl.uniform1f(U(pr, 'time'), time);
  const f = (n, v) => gl.uniform1f(U(pr, n), v);
  switch (type) {
    case 'color': for (const k of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation', 'brightness']) f(k, p[k] ?? 0); break;
    case 'wheels':
      gl.uniform3fv(U(pr, 'lift'), hueVec(p.liftHue, p.liftAmt)); gl.uniform3fv(U(pr, 'gammaC'), hueVec(p.gammaHue, p.gammaAmt)); gl.uniform3fv(U(pr, 'gain'), hueVec(p.gainHue, p.gainAmt));
      f('liftL', p.liftLum / 100); f('gammaL', p.gammaLum / 100); f('gainL', p.gainLum / 100); break;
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
    case 'vignette': f('amount', p.amount / 100); f('size', 0.2 + (p.size / 100) * 0.9); f('softness', 0.05 + p.softness / 100); break;
    case 'grain': f('amount', p.amount / 100 * 0.5); f('size', p.size); break;
    case 'glitch': f('amount', p.amount); f('speed', p.speed); break;
    case 'spotlight': f('cx', p.x / 100); f('cy', p.y / 100); f('radius', p.radius / 100); f('feather', Math.max(0.001, p.feather / 100)); f('dim', p.dim / 100); break;
    case 'magnifier': f('cx', p.x / 100); f('cy', p.y / 100); f('radius', p.radius / 100); f('zoom', Math.max(1, p.zoom)); f('border', p.border / 720); break;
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

export function getLut(data) {
  const key = data.cube ? 'cube:' + data.cubeName + data.cube.length : 'p:' + (data.preset || 'tealOrange');
  let L = lutTex.get(key);
  if (L) return L;
  let size, table;
  if (data.cube) ({ size, table } = parseCube(data.cube));
  else {
    size = S; table = new Uint8Array(S * S * S * 4); const fn = look[data.preset] || look.tealOrange;
    for (let b = 0; b < S; b++) for (let g = 0; g < S; g++) for (let r = 0; r < S; r++) {
      const o = fn([r / (S - 1), g / (S - 1), b / (S - 1)]); const i = (b * S * S + g * S + r) * 4;
      table[i] = clamp(o[0], 0, 1) * 255; table[i + 1] = clamp(o[1], 0, 1) * 255; table[i + 2] = clamp(o[2], 0, 1) * 255; table[i + 3] = 255;
    }
  }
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
