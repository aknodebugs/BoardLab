// Attrappe von Browser und Grafikkarte, damit sich die 3D-Ansicht ohne Fenster prüfen lässt. Zeichenbefehle laufen ins Leere,
// aber three.js zählt Puffer, Texturen und Programme wie in echt (renderer.info), und jedes Programm nennt die Uniforms, die in
// seinem Shader wirklich stehen – nur so werden Texturen „hochgeladen" und ein Speicherleck fällt auf.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

/** Präprozessor für GLSL: Zeilen in abgeschalteten #if-Zweigen entfallen */
function preprocess(src: string): string {
  const def = new Map<string, string>(), out: string[] = [], stack: { on: boolean; done: boolean; outer: boolean }[] = []
  let on = true
  const val = (e: string): boolean => {
    const s = e.replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g, (_m, a, b) => def.has(a ?? b) ? '1' : '0').replace(/[A-Za-z_]\w*/g, n => { const v = def.get(n) ?? '0'; return /^-?[\d.]+$/.test(v) ? v : '0' })
    try { return !!new Function('return (' + s + ')')() } catch { return false }
  }
  for (const line of src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').split('\n')) {
    const m = line.match(/^\s*#\s*(\w+)\s*(.*)$/)
    if (!m) { if (on) out.push(line); continue }
    const [, cmd, rest] = m
    if (cmd === 'if' || cmd === 'ifdef' || cmd === 'ifndef') { const v = cmd === 'if' ? val(rest) : def.has(rest.trim()) === (cmd === 'ifdef'); stack.push({ on: v, done: v, outer: on }); on = on && v }
    else if (cmd === 'elif') { const s = stack[stack.length - 1]; s.on = !s.done && val(rest); s.done ||= s.on; on = s.outer && s.on }
    else if (cmd === 'else') { const s = stack[stack.length - 1]; s.on = !s.done; s.done = true; on = s.outer && s.on }
    else if (cmd === 'endif') on = stack.pop()!.outer
    else if (on && cmd === 'define') { const d = rest.match(/^(\w+)(?:\([^)]*\))?\s*(.*)$/); if (d) def.set(d[1], d[2].trim()) } else if (on && cmd === 'undef') def.delete(rest.trim())
  }
  return out.join('\n')
}
const TYPES: Record<string, number> = { float: 0x1406, vec2: 0x8b50, vec3: 0x8b51, vec4: 0x8b52, mat3: 0x8b5b, mat4: 0x8b5c, int: 0x1404, bool: 0x8b56, ivec2: 0x8b53, sampler2D: 0x8b5e, samplerCube: 0x8b60, sampler2DShadow: 0x8b62, usampler2D: 0x8dd2, isampler2D: 0x8dca, sampler2DArray: 0x8dc1, sampler3D: 0x8b5f }
/** Uniforms einfacher Typen, die im Shader stehen und benutzt werden */
function uniforms(src: string): { name: string; type: number; size: number }[] {
  const s = preprocess(src), out = new Map<string, { name: string; type: number; size: number }>()
  for (const m of s.matchAll(/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*(?:\[\s*(\d+)\s*\])?\s*;/g)) {
    const type = TYPES[m[1]]
    if (type === undefined || (s.match(new RegExp('\\b' + m[2] + '\\b', 'g')) ?? []).length < 2) continue
    out.set(m[2], { name: m[3] ? m[2] + '[0]' : m[2], type, size: m[3] ? +m[3] : 1 })
  }
  return [...out.values()]
}

/** WebGL 2 ohne Grafikkarte */
export function fakeGl(canvas: Any): Any {
  const consts = new Map<string, number>(), fns = new Map<string, Any>()
  let next = 0x10000
  const num = (n: string) => { let v = consts.get(n); if (v === undefined) consts.set(n, v = next += 64); return v }
  const limits: Record<string, Any> = { VERSION: 'WebGL 2.0', SHADING_LANGUAGE_VERSION: 'WebGL GLSL ES 3.00', MAX_TEXTURE_IMAGE_UNITS: 16, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 16, MAX_COMBINED_TEXTURE_IMAGE_UNITS: 32, MAX_TEXTURE_SIZE: 8192, MAX_CUBE_MAP_TEXTURE_SIZE: 8192, MAX_VERTEX_ATTRIBS: 16, MAX_VERTEX_UNIFORM_VECTORS: 4096, MAX_FRAGMENT_UNIFORM_VECTORS: 1024, MAX_VARYING_VECTORS: 30, MAX_SAMPLES: 4 }
  const own: Record<string, Any> = {
    canvas, drawingBufferColorSpace: 'srgb', unpackColorSpace: 'srgb',
    getContextAttributes: () => ({ alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false }),
    getParameter: (p: number) => { for (const [k, v] of Object.entries(limits)) if (consts.get(k) === p) return v; if (p === consts.get('SCISSOR_BOX') || p === consts.get('VIEWPORT')) return [0, 0, canvas.width, canvas.height]; return 0 },
    getExtension: (n: string) => /anisotropic|half_float|color_buffer|multi_draw|texture_float|timer/i.test(n) ? new Proxy({}, { get: (_t, k: string) => /^[A-Z0-9_]+$/.test(k) ? num(k) : () => {} }) : null,
    getSupportedExtensions: () => [], isContextLost: () => false, getError: () => 0,
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    createShader: () => ({ src: '' }), shaderSource: (s: Any, src: string) => { s.src = src }, getShaderParameter: () => true, getShaderInfoLog: () => '', getShaderSource: (s: Any) => s.src,
    createProgram: () => ({ shaders: [] as Any[] }), attachShader: (p: Any, s: Any) => { p.shaders.push(s.src) },
    linkProgram: (p: Any) => { const m = new Map<string, Any>(); for (const s of p.shaders) for (const u of uniforms(s)) m.set(u.name, u); p.uniforms = [...m.values()] },
    getProgramParameter: (p: Any, w: number) => w === num('ACTIVE_UNIFORMS') ? p.uniforms.length : w === num('ACTIVE_ATTRIBUTES') ? 0 : true, getProgramInfoLog: () => '',
    getActiveUniform: (p: Any, i: number) => p.uniforms[i], getUniformLocation: (_p: Any, name: string) => ({ name }), getAttribLocation: () => 0,
    checkFramebufferStatus: () => num('FRAMEBUFFER_COMPLETE'), getUniformBlockIndex: () => 0
  }
  return new Proxy(own, {
    get(t, k: string) {
      if (k in t) return t[k]
      if (typeof k !== 'string') return undefined
      if (/^[A-Z][A-Z0-9_]*$/.test(k)) return num(k)
      let f = fns.get(k)
      if (!f) fns.set(k, f = /^create|^fence/.test(k) ? () => ({}) : () => undefined)
      return f
    },
    has: () => true
  })
}

/** Zeichenfläche 2D: nimmt alles an; geschriebene Texte stehen in ctx.texts */
function fake2d(canvas: Any): Any {
  const own: Record<string, Any> = { canvas, texts: [] as string[], measureText: (s: string) => ({ width: String(s).length * 6.6 }), createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }), getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), fillText: (s: string) => { own.texts.push(s) } }
  const noop = () => undefined
  return new Proxy(own, { get: (t, k: string) => k in t ? t[k] : noop, set: (t, k: string, v) => { t[k] = v; return true } })
}

export interface FakePage {
  host: Any
  /** Fenstergröße der Ansicht ändern (Größe ist beim nächsten resize() gültig) */
  size(w: number, h: number): void
  /** Bedienleiste über der Ansicht: Klasse oder data-inset und Rechteck in Bildpunkten */
  bars: { cls?: string; inset?: string; rect: { left: number; top: number; right: number; bottom: number } }[]
  /** ein Bild weiter (alle wartenden requestAnimationFrame) */
  frame(ms?: number): void
  /** noch laufende Zeitgeber aus window.setTimeout */
  timers(): number
}
/** Browser-Attrappe einrichten: document, window, requestAnimationFrame … Liefert die Bühne für den Viewer. */
export function fakePage(w = 1000, h = 700): FakePage {
  const G = globalThis as Any
  const listeners = () => {
    const m = new Map<string, Set<Any>>()
    return { addEventListener: (t: string, f: Any) => { let s = m.get(t); if (!s) m.set(t, s = new Set()); s.add(f) }, removeEventListener: (t: string, f: Any) => { m.get(t)?.delete(f) }, fire: (t: string, e: Any = {}) => { for (const f of [...m.get(t) ?? []]) f({ type: t, preventDefault() {}, stopPropagation() {}, ...e }) }, count: () => [...m.values()].reduce((s, x) => s + x.size, 0) }
  }
  const box = { w, h }, rect = () => ({ left: 0, top: 0, right: box.w, bottom: box.h, width: box.w, height: box.h, x: 0, y: 0 })
  const doc: Any = { ...listeners(), documentElement: { dataset: { theme: 'dark' }, style: {} }, querySelector: () => null }
  const element = (tag: string): Any => {
    const kids: Any[] = [], e: Any = { ...listeners(), tagName: tag.toUpperCase(), style: {}, dataset: {}, ownerDocument: doc, children: kids, appendChild: (c: Any) => { kids.push(c); c.parentElement = e; return c }, remove() { const l = e.parentElement?.children as Any[] | undefined; if (l) l.splice(l.indexOf(e), 1); e.parentElement = null }, setAttribute() {}, getRootNode: () => doc, getBoundingClientRect: rect, setPointerCapture() {}, releasePointerCapture() {}, get clientWidth() { return box.w }, get clientHeight() { return box.h } }
    if (tag === 'canvas') {
      let gl: Any, d2: Any
      Object.assign(e, { width: 300, height: 150, getContext: (k: string) => k === '2d' ? d2 ??= fake2d(e) : gl ??= fakeGl(e), toDataURL: () => 'data:image/png;base64,AA==', toBlob: (f: Any) => f(new Blob([`${e.width}x${e.height}`])) })
    }
    return e
  }
  doc.createElement = element; doc.createElementNS = (_n: string, t: string) => element(t)
  const live = new Set<unknown>(), set = globalThis.setTimeout, clear = globalThis.clearTimeout
  let queue: Any[] = [], now = 0
  G.document = doc; G.window = G.self = G
  G.devicePixelRatio = 1
  G.setTimeout = (f: Any, ms?: number, ...a: Any[]) => { const id: Any = set(() => { live.delete(id); f(...a) }, ms); id.unref?.(); live.add(id); return id }
  G.clearTimeout = (id: Any) => { live.delete(id); clear(id) }
  G.requestAnimationFrame = (f: Any) => { queue.push(f); return queue.length }
  G.cancelAnimationFrame = () => {}
  G.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} }
  G.Path2D = class { moveTo() {} lineTo() {} closePath() {} arc() {} addPath() {} }
  const page: FakePage = {
    host: element('div'), bars: [], size: (a, b) => { box.w = a; box.h = b },
    frame: (ms = 16) => { now += ms; const q = queue; queue = []; for (const f of q) f(now) },
    timers: () => live.size
  }
  const parent = element('div'); parent.appendChild(page.host)
  parent.querySelectorAll = () => page.bars.map(b => ({ dataset: b.inset ? { inset: b.inset } : {}, classList: { contains: (c: string) => c === b.cls }, getBoundingClientRect: () => ({ ...b.rect, width: b.rect.right - b.rect.left, height: b.rect.bottom - b.rect.top }) }))
  return page
}
