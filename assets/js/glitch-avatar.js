/*
 * glitch-avatar.js - live WebGL "cyber glitch" animation for the blog avatar.
 *
 * BOOMERANG mode (default): original -> glitch in -> the same frames in reverse -> original,
 * forever, like a boomerang video. Set BOOMERANG = false for the classic loop
 * (original -> glitch in -> cyber glitch "alive" -> back).
 * The effect runs in a fragment shader on the GPU, using the normal avatar image
 * as a texture, so the page only downloads one small JPG + this script.
 *
 * Falls back to the plain image when WebGL is not available or the visitor
 * has "reduce motion" turned on in their system settings.
 */
(function () {
  "use strict";

  // ---- timeline (seconds) ----
  var BOOMERANG = true;
  var HALF = 1.4;            // boomerang: seconds for one direction (glitch in OR out)
  var PEAK = 1.3;            // boomerang: glitch strength at the turning point
  var HOLD = 1.6, TRANS = 0.7, ALIVE = 2.2;   // classic loop timings

  // ---- cropping (for photos that are not square) ----
  // The photo is cut into a centered square ("cover"), never squashed.
  // FOCUS_Y: where the square sits on a tall photo, 0 = top, 0.5 = middle, 1 = bottom.
  // Portraits usually have the face in the upper part, so 0.4 works well.
  var FOCUS_Y = 0.4;
  var CYCLE = HOLD + TRANS + ALIVE + TRANS;

  var VERT = [
    "attribute vec2 a_pos;",
    "varying vec2 v_uv;",
    "void main() {",
    "  v_uv = a_pos * 0.5 + 0.5;",
    "  gl_Position = vec4(a_pos, 0.0, 1.0);",
    "}"
  ].join("\n");

  var FRAG = [
    "precision highp float;",
    "varying vec2 v_uv;",
    "uniform sampler2D u_tex;",
    "uniform float u_time;   // seconds",
    "uniform float u_mix;    // 0 = original colors, 1 = cyber colors",
    "uniform float u_amount; // glitch strength",
    "uniform float u_seed;   // changes ~15x per second -> choppy digital look",
    "uniform float u_px;     // canvas size in pixels",
    "uniform vec2 u_crop;    // size of the visible square inside the photo (0..1)",
    "uniform vec2 u_offset;  // where that square starts inside the photo (0..1)",
    "",
    "const vec3 CYAN = vec3(0.0, 0.941, 1.0);",
    "const vec3 MAG  = vec3(1.0, 0.0, 0.831);",
    "",
    "float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
    "vec3 screen(vec3 a, vec3 b) { return 1.0 - (1.0 - a) * (1.0 - b); }",
    "",
    "// brightness that also works with strongly colored light (e.g. red neon)",
    "float lum(vec3 c) { return pow(smoothstep(0.04, 0.95, max(c.r, max(c.g, c.b))), 1.25); }",
    "",
    "// neon color filter: deep blue -> purple -> magenta -> pink -> cyan -> white",
    "vec3 grade(float l) {",
    "  float t = clamp(l, 0.0, 1.0) * 5.0;",
    "  vec3 c0 = vec3(0.020, 0.004, 0.059), c1 = vec3(0.102, 0.043, 0.302);",
    "  vec3 c2 = vec3(0.604, 0.063, 0.690), c3 = vec3(1.0, 0.169, 0.839);",
    "  vec3 c4 = vec3(0.133, 0.902, 1.0),   c5 = vec3(0.910, 0.992, 1.0);",
    "  if (t < 1.0) return mix(c0, c1, t);",
    "  if (t < 2.0) return mix(c1, c2, t - 1.0);",
    "  if (t < 3.0) return mix(c2, c3, t - 2.0);",
    "  if (t < 4.0) return mix(c3, c4, t - 3.0);",
    "  return mix(c4, c5, t - 4.0);",
    "}",
    "",
    "vec3 tex(vec2 uv) { return texture2D(u_tex, clamp(uv, u_offset, u_offset + u_crop)).rgb; }",
    "",
    "void main() {",
    "  // crop: show a square part of the photo instead of squashing all of it",
    "  vec2 uv = u_offset + v_uv * u_crop;",
    "  float a = u_amount;",
    "",
    "  // 1. horizontal tears: some rows slide sideways",
    "  float band = floor((1.0 - uv.y) * 45.0);",
    "  if (hash(vec2(band, u_seed)) < 0.13 * a)",
    "    uv.x += (hash(vec2(band, u_seed + 1.7)) - 0.5) * 0.24 * a;",
    "",
    "  // 2. digital blocks: random rectangles get moved / recolored / inverted",
    "  vec2 cell = floor(vec2(uv.x * 6.0, (1.0 - uv.y) * 20.0));",
    "  float blockOn = step(1.0 - 0.07 * a, hash(cell + u_seed * 3.1));",
    "  float kind = hash(cell + u_seed * 5.3 + 9.0);",
    "  uv.x += blockOn * step(kind, 0.4) * (hash(cell + 2.0) - 0.5) * 0.25;",
    "",
    "  // 3. colors: original -> neon grade",
    "  vec3 orig = tex(uv);",
    "  vec3 col = mix(orig, grade(lum(orig)), u_mix);",
    "",
    "  // 4. cyan / magenta split: two tinted ghost copies left and right",
    "  float sh = 0.03 * a;",
    "  col = screen(col, lum(tex(uv - vec2(sh, 0.0))) * CYAN * 0.55 * a);",
    "  col = screen(col, lum(tex(uv + vec2(sh, 0.0))) * MAG  * 0.55 * a);",
    "",
    "  // block recolor / invert",
    "  if (blockOn > 0.5 && kind > 0.4) {",
    "    if (kind < 0.75) col = screen(col * 0.4, (kind < 0.57 ? CYAN : MAG) * 0.8);",
    "    else col = 1.0 - col;",
    "  }",
    "",
    "  // 5. scrolling scanlines + bright scan bar moving down",
    "  float row = floor((1.0 - v_uv.y) * u_px * 0.5 + u_time * 24.0);",
    "  if (mod(row, 3.0) < 1.0) col *= 1.0 - 0.4 * u_mix;",
    "  float barY = fract(u_time * 0.4) * 1.4 - 0.2;",
    "  float d = ((1.0 - v_uv.y) - barY) / 0.025;",
    "  col = screen(col, exp(-d * d) * CYAN * 0.35 * u_mix);",
    "",
    "  // 6. film grain",
    "  col += (hash(gl_FragCoord.xy + u_seed * 13.0) - 0.5) * 0.11 * u_mix;",
    "",
    "  // round avatar: soft circle edge, transparent corners",
    "  float r = length(v_uv - 0.5);",
    "  float alpha = 1.0 - smoothstep(0.5 - 1.5 / u_px, 0.5, r);",
    "  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);",
    "}"
  ].join("\n");

  function smooth(t) { t = Math.min(Math.max(t, 0), 1); return t * t * (3 - 2 * t); }
  function rand(n) { var x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); }

  // glitch strength + color mix at time t (seconds)
  function timeline(t) {
    var c = t % CYCLE, step = Math.floor(t * 20), p, flick;
    if (c < HOLD) return { mix: 0, amount: 0 };
    c -= HOLD;
    if (c < TRANS) {                                   // glitch takes over (flickery)
      p = smooth(c / TRANS); flick = step % 3 === 0 ? 1 : 0.55;
      return { mix: p, amount: p * flick };
    }
    c -= TRANS;
    if (c < ALIVE) {                                   // cyber glitch alive
      var pulse = 0.55 + 0.25 * Math.sin(c / ALIVE * Math.PI * 6);
      var spike = rand(step) < 0.12 ? 1.8 : 1.0;
      return { mix: 1, amount: Math.min(pulse * spike, 1.5) };
    }
    c -= ALIVE;                                        // back to the original
    p = 1 - smooth(c / TRANS); flick = step % 3 === 0 ? 1 : 0.55;
    return { mix: p, amount: p * flick };
  }

  // boomerang: position goes 0 -> 1 -> 0 -> 1 ... and everything (randomness, scanlines)
  // is driven by that position, so the way back is an exact mirror of the way in
  function boomerang(t) {
    var c = t % (2 * HALF);
    var x = c < HALF ? c / HALF : 2 - c / HALF;        // 0..1..0 triangle wave
    var p = smooth(x);
    var clock = x * HALF;                              // "video time" that rewinds
    var flick = Math.floor(clock * 20) % 3 === 0 ? 1 : 0.6;
    return { mix: p, amount: p * flick * PEAK, clock: clock };
  }

  function compile(gl, type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  function start(img) {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    var canvas = document.createElement("canvas");
    var gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true });
    if (!gl) return;                                   // no WebGL -> keep the normal image

    var prog;
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (e) { console.warn("glitch-avatar:", e); return; }
    gl.useProgram(prog);

    // full-screen quad
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    // the avatar image becomes a texture
    var texObj = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texObj);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    } catch (e) { console.warn("glitch-avatar: cannot use image", e); return; }

    var U = {};
    ["u_time", "u_mix", "u_amount", "u_seed", "u_px", "u_crop", "u_offset"].forEach(function (n) {
      U[n] = gl.getUniformLocation(prog, n);
    });

    // "cover" crop: the largest centered square of the photo (texture is flipped: y=1 is the top)
    var aspect = img.naturalWidth / img.naturalHeight;
    if (aspect >= 1) {                                 // wide photo: cut the sides
      gl.uniform2f(U.u_crop, 1 / aspect, 1);
      gl.uniform2f(U.u_offset, (1 - 1 / aspect) / 2, 0);
    } else {                                           // tall photo: cut top/bottom around FOCUS_Y
      var top = Math.min(Math.max(FOCUS_Y - aspect / 2, 0), 1 - aspect);
      gl.uniform2f(U.u_crop, 1, aspect);
      gl.uniform2f(U.u_offset, 0, 1 - top - aspect);
    }

    // put the canvas exactly where the image was
    canvas.className = img.className;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", img.alt || "avatar");
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.borderRadius = "50%";
    img.style.display = "none";
    img.parentNode.insertBefore(canvas, img);

    function resize() {
      var box = (img.parentNode.getBoundingClientRect && img.parentNode.getBoundingClientRect()) || { width: 112 };
      var px = Math.max(64, Math.round((box.width || 112) * (window.devicePixelRatio || 1)));
      if (canvas.width !== px) { canvas.width = canvas.height = px; gl.viewport(0, 0, px, px); }
      return px;
    }

    var t0 = performance.now();
    function frame(now) {
      requestAnimationFrame(frame);
      if (document.hidden) return;
      var t = (now - t0) / 1000;
      var s = BOOMERANG ? boomerang(t) : timeline(t);
      var clock = BOOMERANG ? s.clock : t;
      gl.uniform1f(U.u_time, clock);
      gl.uniform1f(U.u_mix, s.mix);
      gl.uniform1f(U.u_amount, s.amount);
      gl.uniform1f(U.u_seed, Math.floor(clock * 15));
      gl.uniform1f(U.u_px, resize());
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    requestAnimationFrame(frame);
  }

  function init() {
    // Chirpy puts the sidebar avatar inside <a id="avatar">; data-glitch-avatar works anywhere
    var img = document.querySelector("img[data-glitch-avatar]") || document.querySelector("#avatar img");
    if (!img) return;
    img.style.objectFit = "cover";                     // no squashing even without WebGL
    if (img.complete && img.naturalWidth) start(img);
    else img.addEventListener("load", function () { start(img); }, { once: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();