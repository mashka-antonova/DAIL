import { useLayoutEffect, useRef } from 'react'

// Adapted from the approved work/dail-start.html. Coordinates are CSS pixels.
function ctxFor(c: HTMLCanvasElement) {
  const w = c.clientWidth,
    h = c.clientHeight
  if (!w || !h) return null
  const d = Math.min(3, Math.max(2, window.devicePixelRatio || 1))
  c.width = Math.round(w * d)
  c.height = Math.round(h * d)
  const g = c.getContext('2d')
  if (!g) return null
  g.scale(d, d)
  return { g, w, h }
}

const patterns = {
  petals: ['--lilac', '--thumb-ink'],
  wave: ['--pop', '--wave-ink'],
  rings: ['--mint', '--ring-ink'],
} as const
type Pattern = keyof typeof patterns
function drawThumbnail(canvas: HTMLCanvasElement, pattern: Pattern) {
  const ctx = ctxFor(canvas)
  if (!ctx) return
  const { g, w, h } = ctx
  const style = getComputedStyle(canvas)
  const [paper, ink] = patterns[pattern]
  g.fillStyle = style.getPropertyValue(paper).trim()
  g.fillRect(0, 0, w, h)
  g.strokeStyle = style.getPropertyValue(ink).trim()
  g.lineWidth = 0.85
  for (let m = 0; m < 14; m++) {
    g.beginPath()
    if (pattern === 'wave') {
      g.moveTo(-2, 33 - 2.6 * m)
      g.bezierCurveTo(22, 51 - 2 * m, 26, -22 + 2.7 * m, 55, 3 + m * 2.7)
    } else if (pattern === 'rings') {
      g.arc(w * 0.28, h * 0.7, 2 + m * 2.4, 0, Math.PI * 2)
    } else
      g.ellipse(
        w * 0.5,
        h * 0.5,
        h * (0.18 + 0.019 * m),
        h * (0.69 - 0.018 * m),
        0.2 + m * 0.135,
        0,
        Math.PI * 2,
      )
    g.stroke()
  }
}

function drawMountains(sky: HTMLCanvasElement, dark: boolean) {
  const ctx = ctxFor(sky)
  if (!ctx) return
  const style = getComputedStyle(sky)
  const token = (name: string) => style.getPropertyValue(name).trim()
  const apricot = token('--pop')
  const palette = {
    orbit: token('--orbit'),
    'disc-top': token('--disc-top'),
    'disc-bottom': token('--disc-bottom'),
    'noise-light': token('--noise-light'),
    'noise-dark': token('--noise-dark'),
    'sky-speck': token('--sky-speck'),
    star: token('--star'),
    ridge: token('--ridge'),
    'ridge-grain': token('--ridge-grain'),
    peak: token('--peak'),
    slope: token('--slope'),
    foot: token('--foot'),
    'mesh-rows': token('--mesh-rows'),
    'mesh-columns': token('--mesh-columns'),
    'front-top': token('--front-top'),
    'front-bottom': token('--front-bottom'),
    'front-lines': token('--front-lines'),
    marker: token('--marker'),
  }
  const { g, w, h } = ctx
  let seed = 145
  const rng = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const bg = token('--bg'),
    line = token('--mesh')
  const small = sky.closest('#dail-solstice')!.clientWidth < 521
  function curve(x: number, z: number, end = false) {
    const peak = (p: number, r: number) => Math.exp(-((x - p) * (x - p)) / (r * r))
    if (end) return 0.62 - 0.26 * peak(0.85, 0.13) - 0.14 * peak(0.39, 0.115) + 0.035 * Math.sin(x * 17)
    return (
      0.69 +
      z * 0.455 -
      0.34 * peak(0.52 - 0.12 * z, 0.12 + 0.07 * z) * (1 - z * 0.25) -
      0.32 * peak(0.91 + 0.14 * z, 0.155) -
      0.15 * peak(0.15 + z * 0.16, 0.1) -
      0.16 * peak(0.82 - 0.36 * z, 0.16) * Math.sin(z * 3.1) +
      0.035 * Math.sin(16 * x + z * 9) +
      0.013 * Math.cos(23 * x - z * 12)
    )
  }
  function dot(x: number, y: number, r: number, color: string | CanvasGradient) {
    g.fillStyle = color
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fill()
  }
  const cx = w * 0.699,
    cy = h * 0.347,
    r = Math.min(w * 0.116, h * 0.232)
  const halog = g.createRadialGradient(cx, cy, 1, cx, cy, r * 1.68)
  halog.addColorStop(0, apricot + (dark ? '23' : '32'))
  halog.addColorStop(1, apricot + '00')
  g.fillStyle = halog
  g.fillRect(0, 0, w, h)
  const star = (x: number, y: number, size: number, color: string) => {
    g.fillStyle = color
    g.beginPath()
    g.moveTo(x - size, y)
    g.quadraticCurveTo(x, y, x, y - size * 1.3)
    g.quadraticCurveTo(x, y, x + size, y)
    g.quadraticCurveTo(x, y, x, y + size * 1.3)
    g.quadraticCurveTo(x, y, x - size, y)
    g.fill()
  }
  for (let i = 0; i < (dark ? 84 : 36); i++) {
    const x = 0.14 + rng() * 0.86,
      y = 0.05 + rng() * 0.56
    g.globalAlpha = 0.16 + rng() * 0.62
    dot(w * x, y * h, rng() * 0.78 + 0.23, palette['sky-speck'])
  }
  g.globalAlpha = 1
  g.strokeStyle = palette['orbit']
  g.lineWidth = 0.75
  g.beginPath()
  g.ellipse(cx, cy, r * 1.19, r * 1.19, 0, 0, Math.PI * 2)
  g.stroke()
  g.beginPath()
  g.ellipse(cx - w * 0.039, cy + h * 0.055, r * 2.85, r * 0.7, -0.31, 0, Math.PI * 2)
  g.stroke()
  const disc = g.createLinearGradient(cx, cy - r, cx, cy + r)
  disc.addColorStop(0, palette['disc-top'])
  disc.addColorStop(1, palette['disc-bottom'])
  dot(cx, cy, r, disc)
  g.save()
  g.beginPath()
  g.arc(cx, cy, r, 0, Math.PI * 2)
  g.clip()
  for (let i = 0; i < r * r * 1.4; i++) {
    g.fillStyle = rng() > 0.5 ? palette['noise-light'] : palette['noise-dark']
    g.fillRect(cx + (rng() * 2 - 1) * r, cy + (rng() * 2 - 1) * r, 0.75, 0.75)
  }
  g.restore()
  if (dark) {
    g.save()
    g.beginPath()
    g.arc(cx, cy, r + 0.35, 0, Math.PI * 2)
    g.clip()
    dot(cx - r * 0.38, cy - r * 0.22, r * 0.91, bg)
    g.restore()
  }
  star(0.29 * w, 0.31 * h, 4, line)
  star(0.49 * w, 0.158 * h, 5, palette['star'])
  star(w * 0.892, h * 0.23, 6, apricot)
  star(0.802 * w, 0.09 * h, 2.4, line)
  function path(z: number, end = false) {
    g.beginPath()
    for (let x = 0; x <= w + 2; x += 2) g.lineTo(x, curve(x / w, z, end) * h)
  }
  path(0, true)
  g.lineTo(w, h)
  g.lineTo(0, h)
  g.closePath()
  g.fillStyle = palette['ridge']
  g.fill()
  for (let j = 0; j < w * 1.85; j++) {
    const x = rng(),
      y = curve(x, 0, true)
    g.fillStyle = palette['ridge-grain']
    g.fillRect(w * x, h * (y + rng() * 0.16), 0.95, 0.95)
  }
  const top = g.createLinearGradient(0, 0.27 * h, 0, h)
  top.addColorStop(0, palette['peak'])
  top.addColorStop(0.58, palette['slope'])
  top.addColorStop(1, palette['foot'])
  path(0)
  g.lineTo(w, h)
  g.lineTo(0, h)
  g.closePath()
  g.fillStyle = top
  g.fill()
  for (let j = 0; j < 52; j++) {
    const z = j / 51
    path(z)
    g.lineWidth = j === 0 ? 1.15 : 0.73
    g.strokeStyle = palette['mesh-rows']
    g.stroke()
  }
  for (let x = 0; x < w + 10; x += 8.7) {
    g.beginPath()
    for (let j = 0; j < 62; j++) {
      const z = j / 61
      const a = x / w + (x / w - 0.57) * z * 0.53 - 0.049 * z
      g.lineTo(a * w, curve(a, z) * h)
    }
    g.lineWidth = 0.48
    g.strokeStyle = palette['mesh-columns']
    g.stroke()
  }
  const range = g.createLinearGradient(0, h * 0.66, 0, h)
  range.addColorStop(0, palette['front-top'])
  range.addColorStop(1, palette['front-bottom'])
  g.beginPath()
  const front = (x: number) =>
    0.855 +
    0.081 * Math.sin((x - 0.48) * 9) +
    0.053 * Math.cos(x * 13) -
    0.18 * Math.exp(-Math.pow((x - 0.986) / 0.17, 2))
  for (let x = 0; x <= w + 1; x++) g.lineTo(x, h * front(x / w))
  g.lineTo(w, h)
  g.lineTo(0, h)
  g.closePath()
  g.fillStyle = range
  g.fill()
  for (let i = 0; i < 29; i++) {
    g.beginPath()
    for (let x = 0; x <= w + 2; x += 2) g.lineTo(x, h * (front(x / w + 0.003 * i) + i * 0.012))
    g.strokeStyle = palette['front-lines']
    g.lineWidth = 0.8
    g.stroke()
  }
  for (let i = 0; i < 4; i++) {
    const x = [0.208, 0.514, 0.764, 0.924][i]!,
      y = curve(x, 0)
    const dy = h * [0.12, 0.1, 0.16, 0.085][i]!
    g.beginPath()
    g.setLineDash([2, 3])
    g.moveTo(x * w, y * h + 2)
    g.lineTo(x * w, y * h - dy)
    g.lineWidth = 0.85
    g.strokeStyle = line
    g.stroke()
    g.setLineDash([])
    dot(x * w, y * h, 2.3, palette['marker'])
    dot(x * w, y * h - dy, 3.8, bg)
    dot(x * w, y * h - dy, 2.6, i % 2 ? apricot : line)
  }
  g.globalCompositeOperation = 'destination-in'
  const fade = g.createLinearGradient(0, 0, w, 0)
  fade.addColorStop(0, '#0000')
  fade.addColorStop(small ? 0.25 : 0.12, '#0001')
  fade.addColorStop(small ? 0.49 : 0.38, '#000')
  g.fillStyle = fade
  g.fillRect(0, 0, w, h)
  const bottom = g.createLinearGradient(0, h - 40, 0, h)
  bottom.addColorStop(0, '#000')
  bottom.addColorStop(1, '#0000')
  g.fillStyle = bottom
  g.fillRect(0, 0, w, h)
  g.globalCompositeOperation = 'source-over'
}

export function Artwork({
  kind,
  dark,
  pattern = 'petals',
}: {
  kind: 'mountains' | 'thumb'
  dark: boolean
  pattern?: Pattern
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current!
    const paint = () =>
      kind === 'thumb' ? drawThumbnail(canvas, pattern) : drawMountains(canvas, dark)
    const observer = new ResizeObserver(paint)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [dark, kind, pattern])
  return <canvas className={kind} aria-hidden="true" ref={ref} />
}
