// Video page, Sampling > Noise schedule (lane w46-b, VID-181): the sigma curve of the run drawn as points at step × sigma.
// The scheduler's own curve (POST /generation/h3/controls {steps, scheduler, sigma_shift_video}: the answer's curve, the
// same read as the agent tool continuo_h3_controls) is the ghost behind it and the curve a drawing starts from. A point
// moves up and down only (x is its step), always between its neighbours, so the curve keeps falling; the last point is 0.
// Arrow keys move the selected point by 0.01 (Shift 0.05). Match puts the scheduler's curve back. The drawn values go to
// /submit as args.sigmas (steps + 1 values).
import { FwButton } from "../../shared/ui/primitives/slider.js";
import { rest } from "../../shared/api/runtime.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { FshSwitch } from "../composer/fsh-prompt-max.js";
import { jsx, jsxs } from "react/jsx-runtime";

const W = 280, H = 120, PAD = 8
const GAP = 0.000001 * 10 // one step of the backend's 6 decimals, ten times, so rounding never makes two points equal
const round6 = v => Math.round(v * 1e6) / 1e6
const xOf = (i, n) => PAD + (n <= 1 ? 0 : (i / (n - 1)) * (W - 2 * PAD))
const yOf = v => PAD + (1 - v) * (H - 2 * PAD)
const pathOf = (pts, n) => pts.map((v, i) => `${i ? 'L' : 'M'}${xOf(i, n).toFixed(1)} ${yOf(v).toFixed(1)}`).join('')

/** Move point i to v, kept strictly between its neighbours; the last point stays 0, the first at most 1. */
function placeSigma(pts, i, v) {
  if (i === pts.length - 1) return pts
  const hi = i === 0 ? 1 : pts[i - 1] - GAP, lo = pts[i + 1] + GAP
  const next = pts.slice(); next[i] = round6(Math.min(hi, Math.max(lo, v)))
  return next
}

// One read per (steps, scheduler, shift) per page.
const curveCache = new Map()
function useSchedulerCurve(extension, steps, scheduler, shift) {
  const key = `${extension}|${steps}|${scheduler}|${shift}`
  const [curve, setCurve] = useState(() => curveCache.get(key) || null)
  useEffect(() => {
    if (curveCache.has(key)) { setCurve(curveCache.get(key)); return undefined }
    setCurve(null)
    if (!extension || !Number.isInteger(steps) || steps < 1 || !scheduler || !rest) return undefined
    let live = true
    rest(`/generation/${extension}/controls`, { method: 'POST', body: { steps, scheduler, sigma_shift_video: shift }, timeoutMs: 30_000 })
      .then(out => { const s = out && out.curve && Array.isArray(out.curve.sigmas) ? out.curve.sigmas : null; if (s) { curveCache.set(key, s); if (live) setCurve(s) } })
      .catch(() => {})
    return () => { live = false }
  }, [key])
  return curve
}

/** Why Generate cannot send the drawn curve, or ''. */
function curveBlocker(args) {
  if (!args || !Array.isArray(args.sigmas)) return ''
  const steps = Number(args.steps)
  return Number.isInteger(steps) && args.sigmas.length !== steps + 1 ? `The noise schedule has ${args.sigmas.length - 1} steps; Steps is ${steps}` : ''
}

function FshSigmaCurve({ control, value, extension, steps, scheduler, shift, setValue }) {
  const ghost = useSchedulerCurve(extension, steps, scheduler, shift)
  const drawn = Array.isArray(value) ? value : null
  const [sel, setSel] = useState(-1)
  const svgRef = useRef(null), dragRef = useRef(-1)
  const n = drawn ? drawn.length : ghost ? ghost.length : 0
  const fits = drawn && ghost && drawn.length === ghost.length
  const set = next => setValue('sigmas', next)
  const valueAt = event => { const r = svgRef.current.getBoundingClientRect(); const y = ((event.clientY - r.top) / r.height) * H; return 1 - (y - PAD) / (H - 2 * PAD) }
  const nearest = event => { const r = svgRef.current.getBoundingClientRect(); const x = ((event.clientX - r.left) / r.width) * W; let best = -1, d = Infinity; for (let i = 0; i < n - 1; i++) { const e = Math.abs(xOf(i, n) - x); if (e < d) { d = e; best = i } } return best }
  const down = event => { if (!drawn) return; const i = nearest(event); if (i < 0) return; dragRef.current = i; setSel(i); svgRef.current.focus(); event.currentTarget.setPointerCapture && event.currentTarget.setPointerCapture(event.pointerId); set(placeSigma(drawn, i, valueAt(event))) }
  const move = event => { if (dragRef.current >= 0 && drawn) set(placeSigma(drawn, dragRef.current, valueAt(event))) }
  const up = () => { dragRef.current = -1 }
  const key = event => {
    if (!drawn || sel < 0) return
    const step = event.shiftKey ? 0.05 : 0.01
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); set(placeSigma(drawn, sel, drawn[sel] + (event.key === 'ArrowUp' ? step : -step))) }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setSel(Math.max(0, Math.min(n - 2, sel + (event.key === 'ArrowRight' ? 1 : -1)))) }
  }
  const read = drawn && sel >= 0 ? `Step ${sel} · ${drawn[sel].toFixed(3)}` : ''
  return jsxs('div', { className: 'fsh-curve', 'data-testid': 'fsh-curve', children: [
    jsxs('div', { className: 'fsh-curve-top', children: [
      jsx(FshSwitch, { label: 'Drawn', testid: 'fsh-curve-on', checked: Boolean(drawn), onChange: on => set(on ? (ghost ? ghost.slice() : undefined) : undefined) }, 'sw'),
      jsx(FwButton, { 'data-testid': 'fsh-curve-match', disabled: !drawn || !ghost, disabledReason: !ghost ? 'Match · scheduler curve not read' : !drawn ? 'Match · The schedule is not drawn' : undefined,
        title: `Match: the ${scheduler || 'scheduler'} curve for ${steps} steps`, onClick: () => set(ghost.slice()), children: 'Match' }, 'm')
    ] }, 't'),
    jsxs('svg', { ref: svgRef, className: 'fsh-curve-svg', 'data-testid': 'fsh-curve-svg', viewBox: `0 0 ${W} ${H}`, role: 'img', tabIndex: 0, 'aria-label': `Noise schedule${read ? ': ' + read : ''}`,
      onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up, onKeyDown: key, children: [
        jsx('rect', { x: PAD, y: PAD, width: W - 2 * PAD, height: H - 2 * PAD, className: 'fsh-curve-bg' }, 'bg'),
        ghost ? jsx('path', { d: pathOf(ghost, ghost.length), className: 'fsh-curve-ghost', 'data-testid': 'fsh-curve-ghost' }, 'g') : null,
        drawn ? jsx('path', { d: pathOf(drawn, n), className: 'fsh-curve-line' }, 'l') : null,
        ...(drawn ? drawn.map((v, i) => jsx('circle', { cx: xOf(i, n), cy: yOf(v), r: i === sel ? 4 : 3, className: i === sel ? 'fsh-curve-pt is-sel' : 'fsh-curve-pt', 'data-testid': 'fsh-curve-pt', 'data-step': i, 'data-sigma': String(v) }, 'p' + i)) : [])
      ] }, 'svg'),
    jsx('span', { className: 'fsh-curve-read', 'data-testid': 'fsh-curve-read', children: drawn && !fits && ghost ? `${drawn.length - 1} drawn steps · Steps ${steps}` : read || (drawn ? `${n - 1} steps` : `${scheduler || ''} curve`) }, 'r')
  ] })
}

const CURVE_CSS = `
.fsh-curve-row{display:grid;gap:2px;min-width:0;margin-top:6px}
.fsh-curve{display:grid;gap:4px;min-width:0}
.fsh-curve-top{display:flex;gap:6px;align-items:center;justify-content:space-between}
.fsh-curve-svg{width:100%;height:auto;aspect-ratio:${W} / ${H};display:block;touch-action:none;cursor:ns-resize;border-radius:var(--fw-r1)}
.fsh-curve-svg:focus-visible{outline:2px solid var(--dt-ring,var(--fw-accent));outline-offset:1px}
.fsh-curve-bg{fill:var(--fw-s0);stroke:var(--fw-line)}
.fsh-curve-ghost{fill:none;stroke:var(--fw-t2);stroke-dasharray:4 3;stroke-width:1.5}
.fsh-curve-line{fill:none;stroke:var(--fw-t1);stroke-width:1.5}
.fsh-curve-pt{fill:var(--fw-s3);stroke:var(--fw-t1);stroke-width:1}
.fsh-curve-pt.is-sel{fill:var(--fw-t1)}
.fsh-curve-read{color:var(--fw-t2);font-variant-numeric:tabular-nums}
`

export { CURVE_CSS, FshSigmaCurve, curveBlocker, placeSigma };
