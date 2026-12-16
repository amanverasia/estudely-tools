import { ValidationError } from '../lib/errors'
import type { Point } from './data-csv'
import { renderPng } from './data-png'

function shorten(ctx: CanvasRenderingContext2D, label: string, width: number) {
  const chars = Array.from(label.slice(0, 256).replace(/\s+/g, ' '))
  if (label.length <= 256 && ctx.measureText(chars.join('')).width <= width) return chars.join('')
  while (chars.length && ctx.measureText(`${chars.join('')}…`).width > width) chars.pop()
  return `${chars.join('')}…`
}

function tick(value: number) {
  if (Math.abs(value) >= 1e10) return value.toExponential(3)
  const short = String(Number(value.toPrecision(5)))
  return short.length > 10 ? value.toExponential(3) : short
}

export function drawChart(points: Point[], title: string, kind: 'bar' | 'line', signal: AbortSignal) {
  if (points.length > (kind === 'bar' ? 80 : 1000)) {
    throw new ValidationError('Choose at most 80 values for bars or 1,000 for a line. Filter rows in Clean CSV first.')
  }
  const width = Math.max(1200, Math.min(3200, 240 + 144 * points.length))
  const height = 800, left = 184, right = width - 60, top = 112, bottom = 604
  const step = (right - left) / points.length
  const x = (i: number) => left + (i + 0.5) * step
  const values = points.map(p => p.value)
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values) || (min === 0 ? 1 : 0)
  // Normalise first so an extreme signed range cannot overflow the scale.
  const scale = Math.max(-min, max)
  const y = (v: number) => top + (max / scale - v / scale) / (max / scale - min / scale) * (bottom - top)
  const zero = y(0)
  return renderPng(width, height, signal, ctx => {
    ctx.fillStyle = '#1c1b19'
    ctx.font = 'bold 36px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(shorten(ctx, title, width - 100), width / 2, 48)

    ctx.font = '22px sans-serif'
    ctx.textAlign = 'right'
    function grid(value: number) {
      const pos = y(value)
      ctx.fillStyle = value === 0 ? '#6b665c' : '#d8d2c4'
      ctx.fillRect(left, pos, right - left, value === 0 ? 3 : 2)
      ctx.fillStyle = '#1c1b19'
      ctx.fillText(tick(value), left - 16, pos)
    }
    grid(0)
    for (let i = 0; i <= 5; i++) {
      const v = min * (1 - i / 5) + max * (i / 5)
      if (Math.abs(y(v) - zero) > 32) grid(v)
    }

    if (kind === 'line') {
      ctx.strokeStyle = '#2b4c7e'
      ctx.lineWidth = 5
      ctx.lineJoin = 'round'
      ctx.beginPath()
      points.forEach(({ value }, i) => ctx.lineTo(x(i), y(value)))
      ctx.stroke()
    }
    const bar = Math.min(120, step * 0.66)
    const stride = Math.ceil(90 / step)
    for (const [i, point] of points.entries()) {
      const pos = y(point.value)
      ctx.fillStyle = point.value < 0 ? '#c2410c' : '#2b4c7e'
      if (kind === 'bar') {
        ctx.fillRect(x(i) - bar / 2, Math.min(pos, zero), bar, Math.max(2, Math.abs(pos - zero)))
      } else if (step >= 14) {
        ctx.beginPath()
        ctx.arc(x(i), pos, 7, 0, Math.PI * 2)
        ctx.fill()
      }
      // Sample labels, never values. Leave room for the final category.
      const remaining = points.length - 1 - i
      if (remaining && (i % stride !== 0 || remaining < stride)) continue
      ctx.fillStyle = '#1c1b19'
      ctx.textAlign = 'center'
      const number = tick(point.value)
      if (step > ctx.measureText(number).width + 20) ctx.fillText(number, x(i), pos + (point.value < 0 ? 28 : -24))
      const label = shorten(ctx, point.label, 166)
      ctx.save()
      ctx.translate(x(i), bottom + 62)
      if (ctx.measureText(label).width > step - 16) {
        ctx.rotate(-Math.PI / 4)
        ctx.textAlign = 'right'
      }
      ctx.fillText(label, 0, 0)
      ctx.restore()
    }
  })
}
