// Fluted glass adapted from the supplied React Bits PromptBar shader.
const VERTEX = `#version 300 es
out vec2 uv;
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform float time;
uniform float power;
const vec3 accent = vec3(0.46, 0.45, 0.51);
out vec4 fragColor;

float grain(vec2 p) {
  return fract(52.982 * fract(dot(p, vec2(0.06711,0.00584))));
}

void main(){
  float t = time * 0.75;
  float x = uv.x;
  float y = uv.y;
  float edge = pow(abs(x * 2.0 - 1.0), 3.0);
  float z = y / (0.27 + edge * 0.5 + power * 0.10);
  float flute = fract(uv.x * 64.0 + y * (2.9 * x - 1.45)) - 0.5;
  float lens = flute / sqrt(0.35 - flute * flute);
  float a = x * 7.0 + 1.25 * sin(x * 3.2 + t) + 0.15 * lens;
  float v = z * 2.3 - a - 0.95 * sin(1.7 * a - t - z) + sin(t) * 2.2;
  float f = 0.5 + 0.5 * cos(v * 2.0);
  float shine = pow(f, 7.0) * (0.4 + 0.3 * cos(a + 1.6 * t));
  float light = 0.23 + f * 0.72 + shine + 0.085 * lens;
  light *= exp(-z * 1.72) * (1.4 + power * 0.84);
  float bloom = smoothstep(0.64, 2.1, light);
  vec3 c = mix(accent * vec3(0.58,0.32,0.9), accent, smoothstep(0.0,0.6,light));
  c = mix(c, vec3(0.88,0.82,1.0), bloom);
  float alpha = (1.0 - exp(-light * 1.35)) * (1.0 - smoothstep(0.18, 0.79, y));
  alpha *= 1.0 - 0.56 * smoothstep(0.055, 0.25, y);
  alpha += (grain(gl_FragCoord.xy)-0.5) * 0.12 * smoothstep(0.0,0.18,alpha);
  fragColor = vec4(c, clamp(alpha,0.0,1.0));
}`;

// Reuse one context across effort changes. No drawing or text reads outside Ultra.
export function createUltraLight(canvas, input) {
  let gl, program, time, power, frame = 0;
  let active = false, visible = false, last = 0, t = 0, charge = 0, energy = 0;

  function init() {
    gl = canvas.getContext('webgl2', {premultipliedAlpha:false, antialias:false, depth:false});
    if (!gl) return;
    const next = gl.createProgram();
    if (!next) return;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      if (!shader) { gl.deleteProgram(next); return; }
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(next, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(next);
    if (!gl.getProgramParameter(next, gl.LINK_STATUS)) { gl.deleteProgram(next); return; }
    program = next;
    gl.useProgram(program);
    time = gl.getUniformLocation(program, 'time');
    power = gl.getUniformLocation(program, 'power');
  }

  function draw(now) {
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
    last = now;
    charge *= Math.exp(-3.2 * dt);
    energy += (charge - energy) * (1 - Math.exp(-12 * dt));
    t += dt * (0.52 + energy * 0.82);
    gl.uniform1f(time, t);
    gl.uniform1f(power, energy);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    frame = requestAnimationFrame(draw);
  }

  function sync() {
    cancelAnimationFrame(frame);
    last = 0;
    if (active && visible && !document.hidden) {
      if (!gl) init();
      if (program) frame = requestAnimationFrame(draw);
    }
    canvas.toggleAttribute('data-ready', Boolean(program));
  }
  function excite() {
    if (active) charge = Math.min(1, charge + 0.38);
  }
  function lost(event) {
    event.preventDefault();
    program = null;
    sync();
  }
  function restore() {
    gl = null;
    sync();
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(canvas);
  document.addEventListener('visibilitychange', sync);
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restore);
  input.addEventListener('input', excite);
  return {
    update(ultra, reduced) {
      const run = ultra && !reduced;
      if (active === run) return;
      active = run;
      energy = 0;
      charge = run ? 1 : 0;
      sync();
    },
    dispose() {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restore);
      input.removeEventListener('input', excite);
      cancelAnimationFrame(frame);
      if (program) { gl.useProgram(null); gl.deleteProgram(program); }
    }
  };
}
