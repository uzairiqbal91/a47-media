'use client'

/**
 * A47 New Direction · Stage mesh: "Mesh drift" behind every charcoal stage. Replaces the dot ripple from
 * #1312 (ENG-949). Fish's pick, 7 Oct. A47 only: in Live, `.stage-mesh` is
 * `display: none`, so nothing mounts and the stage stays flat.
 *
 * Use: the first child of a `.stage-surface` / `.stage-deep-surface` (those set `isolation: isolate`, so the
 * layer's `z-index: -1` sits on the stage colour and under the content). On a stage that scrolls itself,
 * put the scroll on an inner element, as PowerStudioLanding does. On a stage taller than the screen (a long
 * Library) the canvas is one screen tall and follows the visible part as you scroll. CSS `sticky` can't do
 * it, because the stages are `overflow-hidden`.
 *
 * Look: the 21st.dev Shader Builder's "Mesh drift" fragment shader, verbatim, in a plain WebGL1 context.
 * Four soft blobs orbit and blend in OKLab, warped a little by fBm, with a touch of vignette and grain.
 * Changes from the builder's recipe, all through uniforms:
 *   - Colours come from our tokens, not the builder's violets. Low → high: the stage's own colour (the
 *     parent's computed background, so Charcoal #242424, or #0B0B0B on the Home hero), two steps toward
 *     slate, then `--stage-mesh` (slate #5C6670). The brightest point is slate, so text/on-stage keeps
 *     about 5.6:1 over it.
 *   - Contrast 1, brightness 0, saturation 1, hue 0 (builder: 0.89, 0.05, 1.24, 25°). Those were tuned for
 *     the violets and would lift the charcoal off the stage colour and tint the slate.
 *   - Cursor off: an animated background only.
 *   - Half resolution instead of devicePixelRatio 2: the blobs are soft, and it saves 3/4 of the GPU work.
 *   Motion (speed 15), zoom, intensity, warp, drift, vignette, blur and grain are as built.
 *
 * Budget: at most 30 fps (rAF timestamps, frames under 1000/30 ms are skipped). It stops when off screen
 * or in a hidden tab, and frees its WebGL context on unmount (browsers keep about 16).
 *
 * Pause: with `prefers-reduced-motion: reduce`, or on battery at 20% or less, time stops and the loop
 * stops. The frame on screen stays as it is: no black, no fallback. Resizing redraws that same frame.
 * No browser exposes the OS battery-saver switch itself. 20% unplugged is when macOS Low Power, Windows
 * Battery Saver and Android Battery Saver turn on by default. Browsers without `navigator.getBattery`
 * (Safari, Firefox) only use the motion check.
 *
 * No WebGL, or a lost context: the canvas stays transparent and the flat stage colour shows.
 */

import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

type Rgb = [number, number, number]

const MAX_FPS = 30
const FRAME_MS = 1000 / MAX_FPS
const RENDER_SCALE = 0.5
/** Seconds into the drift for the first frame. Also the frozen frame when motion is reduced from the start. */
const START_TIME = 24
/** Battery level at or under which, unplugged, we treat the device as saving power. */
const LOW_BATTERY = 0.2

const VERTEX = `attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}`

const FRAGMENT = `// "Mesh drift" — made with the 21st.dev Shader Builder
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec3 u_colors[8];
// Seven packed vectors + eight colour vectors = 15 fragment uniform vectors,
// one below WebGL1's guaranteed minimum. Macros preserve the public u_* API.
uniform vec4 u_scene;      // resolution.xy, time, colour count
uniform vec4 u_shape;      // scale, intensity, paramA, warp
uniform vec4 u_surface;    // detail, contrast, brightness, saturation
uniform vec4 u_finish;     // hue, vignette, blur, grain
uniform vec4 u_transform;  // seed, rotation, drift, OKLab toggle
uniform vec4 u_space;      // offset.xy, pointer.xy
uniform vec4 u_cursor;

#define u_resolution u_scene.xy
#define u_time u_scene.z
#define u_colorCount u_scene.w
#define u_scale u_shape.x
#define u_intensity u_shape.y
#define u_paramA u_shape.z
#define u_warp u_shape.w
#define u_detail u_surface.x
#define u_contrast u_surface.y
#define u_brightness u_surface.z
#define u_saturation u_surface.w
#define u_hue u_finish.x
#define u_vignette u_finish.y
#define u_blur u_finish.z
#define u_grain u_finish.w
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define u_seed u_transform.x
#else
// Keep hash inputs inside mediump's guaranteed ±2^14 range.
#define u_seed mod(u_transform.x, 31.0)
#endif
#define u_rotate u_transform.y
#define u_drift u_transform.z
#define u_oklab u_transform.w
#define u_offset u_space.xy
#define u_mouse u_space.zw
#define u_cursorPresence u_cursor.x
#define u_cursorEffect u_cursor.y
#define u_cursorStrength u_cursor.z
#define u_cursorRadius u_cursor.w

float hash21(vec2 p) {
#ifndef GL_FRAGMENT_PRECISION_HIGH
  p = mod(p, 31.0);
#endif
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

// Even, un-structured white noise for film grain (Dave Hoskins hash12). The
// multiply hash above is fine for value noise but shows a faint axis-aligned
// mesh at integer fragment coords, which reads as a net over flat areas.
float grainHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
#ifndef GL_FRAGMENT_PRECISION_HIGH
  p = mod(p, 31.0);
#endif
  float n = sin(dot(p, vec2(41.0, 289.0)));
  return fract(vec2(15731.743, 7892.321) * n);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.0, 9.2);
    a *= 0.5;
  }
  return v;
}

// --- OKLab colour mixing (perceptual), gated by u_oklab -----------------------
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)),
    step(0.04045, c));
}
vec3 linearToSrgb(vec3 c) {
  // max() guards the sRGB branch: out-of-gamut OKLab interpolations can send a
  // channel negative, and pow(negative, …) is NaN which mix()/step() would
  // then propagate. The linear branch clips such channels to 0 downstream.
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
    step(0.0031308, c));
}
vec3 linToOklab(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  l = pow(max(l, 0.0), 1.0 / 3.0);
  m = pow(max(m, 0.0), 1.0 / 3.0);
  s = pow(max(s, 0.0), 1.0 / 3.0);
  return vec3(
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s);
}
vec3 oklabToLin(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  return vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}
vec3 mixColour(vec3 a, vec3 b, float t) {
  if (u_oklab > 0.5) {
    vec3 la = linToOklab(srgbToLinear(a));
    vec3 lb = linToOklab(srgbToLinear(b));
    return clamp(linearToSrgb(oklabToLin(mix(la, lb, t))), 0.0, 1.0);
  }
  return mix(a, b, t);
}

// Mix through the recipe colours; x is clamped to 0..1. WebGL1 forbids
// dynamic uniform indexing in fragment shaders, hence the constant loop.
vec3 palette(float x) {
  float n = max(u_colorCount - 1.0, 1.0);
  float f = clamp(x, 0.0, 1.0) * n;
  vec3 col = u_colors[0];
  for (int i = 0; i < 7; i++) {
    if (float(i) < n)
      col = mixColour(col, u_colors[i + 1],
        smoothstep(0.0, 1.0, clamp(f - float(i), 0.0, 1.0)));
  }
  return col;
}

vec3 hueRotate(vec3 col, float a) {
  const mat3 toYIQ = mat3(0.299, 0.596, 0.211,
                          0.587, -0.274, -0.523,
                          0.114, -0.322, 0.312);
  const mat3 toRGB = mat3(1.0, 1.0, 1.0,
                          0.956, -0.272, -1.106,
                          0.621, -0.647, 1.703);
  vec3 yiq = toYIQ * col;
  float ca = cos(a), sa = sin(a);
  yiq = vec3(yiq.x, yiq.y * ca - yiq.z * sa, yiq.y * sa + yiq.z * ca);
  return toRGB * yiq;
}

vec3 shade(vec2 uv, vec2 p, float t) {
  vec3 acc = u_colors[0] * 0.15;
  float total = 0.15;
  for (int i = 0; i < 8; i++) {
    if (float(i) >= u_colorCount) break;
    float fi = float(i);
    vec2 c = vec2(
      sin(t * (0.21 + fi * 0.071) + fi * 2.4 + u_seed),
      cos(t * (0.17 + fi * 0.093) + fi * 1.7)) * (0.45 + u_intensity * 0.35);
    float w = exp(-dot(p - c, p - c) * 6.0);
    acc += u_colors[i] * w;
    total += w;
  }
  return acc / total;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  vec2 screenUv = uv;
  vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution.xy)
    / min(u_resolution.x, u_resolution.y);
  float cursorMask = 0.0;

  // Cursor modes 1–3 are local distortions. Push shifts the same screen-space
  // coordinates before field transforms, so Zoom/Rotate don't change its feel.
  if (u_cursorPresence > 0.001) {
    // u_mouse is normalized to -1..1 in canvas space. Convert it to the same
    // aspect-corrected screen space as p so effects stay under the cursor.
    vec2 cursor = (0.5 * u_mouse * u_resolution.xy)
      / min(u_resolution.x, u_resolution.y);
    vec2 cursorDelta = p - cursor;
    if (u_cursorEffect < 0.5) {
      p += cursor * u_cursorPresence * u_cursorStrength * 0.55;
    } else {
      float cursorDistance = length(cursorDelta);
      vec2 cursorDirection = cursorDelta / max(cursorDistance, 0.0001);
      cursorMask = u_cursorPresence
        * (1.0 - smoothstep(0.0, u_cursorRadius, cursorDistance));
      if (u_cursorEffect < 1.5) {
        p -= cursorDirection * cursorMask * u_cursorStrength * 0.24;
      } else if (u_cursorEffect < 2.5) {
        float cursorAngle = cursorMask * u_cursorStrength * 2.2;
        float cc = cos(cursorAngle), cs = sin(cursorAngle);
        p = cursor + mat2(cc, -cs, cs, cc) * cursorDelta;
      } else if (u_cursorEffect < 3.5) {
        float ripple = sin(
          cursorDistance / max(u_cursorRadius, 0.001) * 18.0 - u_time * 5.0);
        p -= cursorDirection * ripple * cursorMask * u_cursorStrength * 0.07;
      }
    }
  }

  // Keep presets that read uv (rather than p) in the same warped space.
  uv = p * min(u_resolution.x, u_resolution.y) / u_resolution.xy + 0.5;
  p *= u_scale;
  // Field transform: rotate, pan, pointer push, slow drift.
  if (abs(u_rotate) > 0.0001) {
    float cr = cos(u_rotate), sr = sin(u_rotate);
    p = mat2(cr, -sr, sr, cr) * p;
  }
  p += u_offset;
  if (u_drift > 0.0001)
    p += u_drift * vec2(sin(u_time * 0.31), cos(u_time * 0.23));
  // Organic domain warp.
  if (u_warp > 0.0) {
    p += u_warp * (vec2(
      fbm(p * u_detail + u_seed),
      fbm(p * u_detail + vec2(5.2, 1.3))) - 0.5);
  }
  // Shade, with an optional soft 5-tap blur.
  vec3 col;
  if (u_blur > 0.0) {
    float e = u_blur;
    float pe = e * u_scale;
    vec2 uvE = vec2(e) * min(u_resolution.x, u_resolution.y) / u_resolution.xy;
    col  = shade(uv, p, u_time) * 0.36;
    col += shade(uv + vec2(uvE.x, 0.0), p + vec2(pe, 0.0), u_time) * 0.16;
    col += shade(uv - vec2(uvE.x, 0.0), p - vec2(pe, 0.0), u_time) * 0.16;
    col += shade(uv + vec2(0.0, uvE.y), p + vec2(0.0, pe), u_time) * 0.16;
    col += shade(uv - vec2(0.0, uvE.y), p - vec2(0.0, pe), u_time) * 0.16;
  } else {
    col = shade(uv, p, u_time);
  }
  // Post: contrast, saturation, hue, brightness, vignette, grain.
  if (abs(u_contrast - 1.0) > 0.0001)
    col = (col - 0.5) * u_contrast + 0.5;
  if (abs(u_saturation - 1.0) > 0.0001) {
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(luma), col, u_saturation);
  }
  if (abs(u_hue) > 0.0001)
    col = hueRotate(col, u_hue);
  if (abs(u_brightness) > 0.0001)
    col += u_brightness;
  if (u_vignette > 0.0001) {
    float vd = length(screenUv - 0.5) * 1.41421356;
    col *= 1.0 - u_vignette * smoothstep(0.35, 1.0, vd);
  }
  if (u_cursorPresence > 0.001 && u_cursorEffect > 3.5)
    col += (vec3(0.18) + col * 0.12) * cursorMask * u_cursorStrength;
  if (u_grain > 0.0001)
    col += (grainHash(
      gl_FragCoord.xy + vec2(u_seed * 17.0, u_seed * 31.0)) - 0.5) * u_grain;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`

type BatteryManager = EventTarget & { charging: boolean; level: number }

function readRgb(css: string): Rgb | null {
  const parts = css.match(/[\d.]+/g)
  if (!parts || parts.length < 3) return null
  return [Number(parts[0]) / 255, Number(parts[1]) / 255, Number(parts[2]) / 255]
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[stage-mesh]', gl.getShaderInfoLog(shader))
    gl.deleteShader(shader)
    return null
  }
  return shader
}

/** Mounts the mesh into `layer` and returns the cleanup. */
function mountStageMesh(layer: HTMLElement): () => void {
  if (getComputedStyle(layer).display === 'none') return () => {}

  // A fresh canvas per mount: a context that was freed with loseContext() can't be reused,
  // and React's dev double-mount would otherwise get it back.
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
  })
  if (!gl) return () => {}

  let sceneUniform: WebGLUniformLocation | null = null
  let ready = false

  const setup = () => {
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX)
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
    if (!vertex || !fragment) return false
    const program = gl.createProgram()
    if (!program) return false
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    gl.deleteShader(vertex)
    gl.deleteShader(fragment)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('[stage-mesh]', gl.getProgramInfoLog(program))
      return false
    }
    gl.useProgram(program)

    const position = gl.getAttribLocation(program, 'a_position')
    if (position < 0) return false
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)

    const at = (name: string) => gl.getUniformLocation(program, name)
    // Colours from the tokens: the stage's background and the layer's `color` (--stage-mesh).
    const base = readRgb(getComputedStyle(layer.parentElement ?? layer).backgroundColor) ?? [0.141, 0.141, 0.141]
    const slate = readRgb(getComputedStyle(layer).color) ?? [0.361, 0.4, 0.439]
    const colors = new Float32Array(8 * 3)
    ;[base, mixRgb(base, slate, 0.3), mixRgb(base, slate, 0.65), slate].forEach((rgb, i) => colors.set(rgb, i * 3))
    gl.uniform3fv(at('u_colors'), colors)
    // Builder values (scale, intensity, paramA, warp), as built.
    gl.uniform4f(at('u_shape'), 1.22, 0.84, 0.52, 0.14)
    // Detail as built; contrast 1, brightness 0, saturation 1 (see the header).
    gl.uniform4f(at('u_surface'), 2.78, 1.0, 0.0, 1.0)
    // Hue 0 (see the header); vignette, blur, grain as built.
    gl.uniform4f(at('u_finish'), 0.0, 0.05, 0.008, 0.04)
    // Seed, rotation, drift, OKLab on, as built.
    gl.uniform4f(at('u_transform'), 5379.0, 3.74, 0.15, 1.0)
    // Offset as built; no pointer.
    gl.uniform4f(at('u_space'), -0.22, -0.12, 0.0, 0.0)
    // Cursor presence 0.
    gl.uniform4f(at('u_cursor'), 0.0, 2.0, 0.77, 0.45)
    sceneUniform = at('u_scene')
    ready = true
    sizeCanvas()
    return true
  }

  // Canvas box in CSS px: the whole stage, or on a tall stage one screen that follows the visible part.
  let canvasTop = 0
  let canvasHeight = 0
  let tall = false

  const sizeCanvas = () => {
    const stageHeight = layer.clientHeight
    tall = stageHeight > window.innerHeight
    canvasHeight = tall ? window.innerHeight : stageHeight
    canvas.style.height = `${canvasHeight}px`
    const width = Math.max(1, Math.round(layer.clientWidth * RENDER_SCALE))
    const height = Math.max(1, Math.round(canvasHeight * RENDER_SCALE))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    if (ready) gl.viewport(0, 0, width, height)
    follow(true)
  }

  /** Tall stages: keep the canvas over the visible part. The picture is screen-composed, so no redraw. */
  const follow = (force = false) => {
    let top = 0
    if (tall) {
      const rect = layer.getBoundingClientRect()
      top = Math.round(Math.min(Math.max(0, -rect.top), rect.height - canvasHeight))
    }
    if (top === canvasTop && !force) return
    canvasTop = top
    canvas.style.transform = `translateY(${top}px)`
  }

  let time = START_TIME
  let contextLost = false
  let reducedMotion = false
  let batterySaver = false
  let onScreen = false
  let pageVisible = !document.hidden
  let raf = 0
  let lastFrameAt = 0
  let drawnAtTime = Number.NaN

  const draw = () => {
    if (!ready || contextLost) return
    // Speed 15: the builder feeds seconds × 0.39. Four colours.
    gl.uniform4f(sceneUniform, canvas.width, canvas.height, time * 0.39, 4.0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    drawnAtTime = time
    if (!canvas.dataset.ready) canvas.dataset.ready = ''
  }

  const frozen = () => reducedMotion || batterySaver
  const visible = () => onScreen && pageVisible && !contextLost

  const tick = (now: number) => {
    raf = 0
    if (frozen() || !visible()) return
    raf = requestAnimationFrame(tick)
    if (!lastFrameAt) {
      lastFrameAt = now
      draw()
      return
    }
    const elapsed = now - lastFrameAt
    if (elapsed < FRAME_MS) return
    // Carry the remainder so the average stays at 30 on 60, 90, 120 and 144 Hz screens.
    lastFrameAt = now - (elapsed % FRAME_MS)
    time += Math.min(elapsed, 100) / 1000
    draw()
  }

  const update = () => {
    if (!frozen() && visible()) {
      if (!raf) {
        lastFrameAt = 0
        raf = requestAnimationFrame(tick)
      }
      return
    }
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
    // Frozen: time stays where it is. Paint that frame once if this canvas hasn't shown it yet.
    if (visible() && drawnAtTime !== time) draw()
  }

  if (!setup()) return () => {}
  layer.appendChild(canvas)

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const onMotion = () => {
    reducedMotion = motion.matches
    update()
  }
  reducedMotion = motion.matches
  motion.addEventListener('change', onMotion)

  let disposed = false
  let battery: BatteryManager | null = null
  const onBattery = () => {
    if (!battery) return
    batterySaver = !battery.charging && battery.level <= LOW_BATTERY
    update()
  }
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> }
  nav.getBattery?.()
    .then((manager) => {
      if (disposed) return
      battery = manager
      manager.addEventListener('levelchange', onBattery)
      manager.addEventListener('chargingchange', onBattery)
      onBattery()
    })
    .catch(() => {})

  const onVisibility = () => {
    pageVisible = !document.hidden
    update()
  }
  document.addEventListener('visibilitychange', onVisibility)

  const intersection = new IntersectionObserver(([entry]) => {
    onScreen = entry?.isIntersecting ?? false
    if (onScreen) follow()
    update()
  })
  intersection.observe(layer)

  const onResize = () => {
    sizeCanvas()
    // A resize clears the canvas: paint the current frame again, moving or frozen.
    if (visible()) draw()
  }
  const resize = new ResizeObserver(onResize)
  resize.observe(layer)
  window.addEventListener('resize', onResize)

  // Any scrolling ancestor (capture catches them all). Cheap unless the stage is taller than the screen.
  const onScroll = () => {
    if (tall && visible()) follow()
  }
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })

  const onLost = (event: Event) => {
    event.preventDefault()
    contextLost = true
    ready = false
    update()
  }
  const onRestored = () => {
    contextLost = false
    drawnAtTime = Number.NaN
    if (setup()) update()
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)

  return () => {
    disposed = true
    if (raf) cancelAnimationFrame(raf)
    motion.removeEventListener('change', onMotion)
    battery?.removeEventListener('levelchange', onBattery)
    battery?.removeEventListener('chargingchange', onBattery)
    document.removeEventListener('visibilitychange', onVisibility)
    intersection.disconnect()
    resize.disconnect()
    window.removeEventListener('resize', onResize)
    window.removeEventListener('scroll', onScroll, { capture: true })
    canvas.removeEventListener('webglcontextlost', onLost)
    canvas.removeEventListener('webglcontextrestored', onRestored)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    canvas.remove()
  }
}

export function StageMesh({ className }: { className?: string }) {
  const layerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    // Decoration only: if the browser's WebGL (or a test DOM's fake canvas) can't run it, the stage stays flat.
    try {
      return mountStageMesh(layer)
    } catch (error) {
      console.warn('[stage-mesh]', error)
    }
  }, [])

  return <div ref={layerRef} aria-hidden="true" className={cn('stage-mesh', className)} />
}
