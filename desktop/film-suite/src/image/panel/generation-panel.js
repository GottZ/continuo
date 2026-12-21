// Lane panel: the Generate tab's Generation section (local image engine path).
// Item 5: Steps and CFG are number fields only; the label scrubs (drag left/right,
// Shift x10) and double-click resets, like Photoshop's scrubby labels.
// Item 7: the seed mode is a small menu beside New seed, no row of its own.
// Item 8: Steps | CFG and MP | Batch share a row (two columns); Item 9: the
// aspect lock ends the Size row, Swap sits between W and H. Item 3/E5: MP is a
// number field (two decimals, catalog bounds at this aspect).
import { jsx, jsxs } from "react/jsx-runtime";
import { useEffect, useLayoutEffect, useRef, useState } from "../../shared/util/react.js";
import { FieldRow } from "../../shared/ui/components/workstation.js";
import { FORMAT_CUSTOM, FormatField, SizeFields } from "../../shared/ui/components/format.js";
import { FwIcon } from "../../shared/ui/icons.js";
import { FwButton, FwNumber, FwSelect } from "../../shared/ui/primitives/slider.js";
import { imageTakesAvoid, imageDimsAt, imageFormats, imageMegapixels, imageMpRange, imageMpReach, imageMpValue, imageRandomSeed, imageRunDims, imageSizePreset, IMAGE_MODEL_FALLBACK, imagePresetValues, IMAGE_RUN_SIZE_DEFAULT, IMAGE_SEED_DEFAULT } from "../model/fim-controls-open-key.js";

const SEED_MODES = [['fixed', 'lock', 'Fixed'], ['increment', 'seed-inc', 'Increment'], ['decrement', 'seed-dec', 'Decrement'], ['random', 'shuffle', 'Random']]
const SEED_MODE_TITLE = { fixed: 'Fixed: every run uses this seed', increment: 'Increment: +1 per picture after each run', decrement: 'Decrement: −1 per picture after each run', random: 'Random each run' }

/** A row label that scrubs its number: drag sideways, Shift x10; double-click resets. */
function ScrubLabel({ text, value, step, min, max, integer, onChange, onReset, forId, second = false }) {
  const drag = useRef(null)
  const clamp = n => { const v = Math.min(max, Math.max(min, Number(n.toFixed(4)))); return integer ? Math.round(v) : v }
  return jsx('span', {
    className: second ? 'fw-lbl fw-lbl2 fw-scrub' : 'fw-lbl fw-scrub', 'data-scrub': forId, title: `${text} · Reset (double-click)`,
    onPointerDown: event => { if (event.button !== 0) return; event.preventDefault(); if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, v: Number(value) || 0 } },
    onPointerMove: event => { const d = drag.current; if (!d) return; const px = event.clientX - d.x; const n = clamp(d.v + Math.trunc(px / 4) * step * (event.shiftKey ? 10 : 1)); if (n !== value) onChange(n) },
    onPointerUp: () => { drag.current = null }, onPointerCancel: () => { drag.current = null },
    onDoubleClick: onReset, children: text
  })
}

/** Seed after each run: the current mode's icon opens a small menu (Fixed, Increment, Decrement, Random). */
function SeedModeMenu({ mode, onPick }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(null)
  const btnRef = useRef(null), listRef = useRef(null)
  const cur = SEED_MODES.find(m => m[0] === mode) || SEED_MODES[3]
  const show = () => { const r = btnRef.current.getBoundingClientRect(); setAt({ right: Math.round(window.innerWidth - r.right), top: Math.round(r.bottom + 4) }); setOpen(true) }
  useLayoutEffect(() => { if (open && listRef.current) { const on = listRef.current.querySelector('[aria-checked="true"]'); if (on) on.focus({ preventScroll: true }) } }, [open])
  useEffect(() => {
    if (!open) return undefined
    const away = event => { if (!listRef.current || listRef.current.contains(event.target) || btnRef.current.contains(event.target)) return; setOpen(false) }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [open])
  const pick = id => { onPick(id); setOpen(false); if (btnRef.current) btnRef.current.focus({ preventScroll: true }) }
  return [
    jsxs('button', { ref: btnRef, type: 'button', className: 'fw-btn fw-btn-secondary fw-seed-mm', 'data-testid': 'fw-seed-mode', 'data-mode': cur[0], 'aria-haspopup': 'menu', 'aria-expanded': open,
      'aria-label': `Seed after each run: ${cur[2]}`, title: SEED_MODE_TITLE[cur[0]], onClick: () => (open ? setOpen(false) : show()),
      onDoubleClick: () => pick(IMAGE_SEED_DEFAULT.mode),
      children: [jsx(FwIcon, { name: cur[1] }, 'i'), jsx(FwIcon, { name: 'chev', className: 'fw-seed-mm-chev' }, 'c')] }, 'mm'),
    open ? jsx('div', { ref: listRef, className: 'fw-menu fw-seed-menu', role: 'menu', 'aria-label': 'Seed after each run', 'data-testid': 'fw-seed-menu', style: { position: 'fixed', right: at.right + 'px', top: at.top + 'px' },
      onKeyDown: event => {
        const items = [...listRef.current.querySelectorAll('button')], i = items.indexOf(document.activeElement)
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); const n = items[(i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]; if (n) n.focus() }
        else if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); setOpen(false); btnRef.current.focus() }
      },
      children: SEED_MODES.map(([id, icon, label]) => jsxs('button', { type: 'button', role: 'menuitemradio', className: 'fw-menu-i', 'aria-checked': id === cur[0], 'data-mode': id, title: SEED_MODE_TITLE[id], onClick: () => pick(id), children: [
        jsx(FwIcon, { name: icon }, 'i'), jsx('span', { className: 'fw-grow', children: label }, 'l'), jsx('span', { className: 'fw-zoom-chk', 'aria-hidden': 'true', children: id === cur[0] ? jsx(FwIcon, { name: 'check' }) : null }, 'c')
      ] }, id)) }, 'menu') : null
  ]
}

const label = text => jsx('span', { className: 'fw-lbl', children: text }, 'l')
const lbl2 = (text, props = {}) => jsx('span', { className: 'fw-lbl fw-lbl2', ...props, children: text }, 'l2')

// The panel's size handlers (also what the agent's set_size calls).
function generationSize(w) {
  const spec = w.specV2
  const setSize = (width, height) => { const d = imageRunDims(spec, { format: FORMAT_CUSTOM, width, height }); const preset = imageSizePreset(spec, d.width, d.height); w.setRunSize(preset ? { format: preset.format, mp: preset.mp, width: d.width, height: d.height } : { format: FORMAT_CUSTOM, width: d.width, height: d.height }) }
  // A5: a custom size keeps its aspect and moves to the target.
  const setMp = mp => { if (w.runSize.format === FORMAT_CUSTOM) { const d = imageDimsAt(spec, w.sizeNow.width / w.sizeNow.height, mp); setSize(d.width, d.height) } w.setRunSize({ mp }) }
  const mpNow = w.runSize.format === FORMAT_CUSTOM ? imageMpValue(w.sizeNow.width, w.sizeNow.height) : w.runSize.mp
  // The MP bound follows the aspect: the format's ratio, or the custom size's.
  const ratioOf = format => { const m = /^(\d+):(\d+)$/.exec(format || ''); return m ? Number(m[1]) / Number(m[2]) : w.sizeNow.width / w.sizeNow.height }
  const reachFor = format => imageMpReach(spec, ratioOf(format))
  const range = imageMpRange(spec), reach = reachFor(w.runSize.format)
  return { setSize, setMp, mpNow, range, reach, reachFor }
}

/** The Generation rows of the local engine (render spec v2 when offered). */
function generationRows({ w, sampling, setSampling, catalog, seed, seedShown = seed, setSeed, aspectLock, setAspectLock, size, profile }) {
  // Double-click on a label resets to the preset's value (the model catalog's, else the local default).
  const defaults = { ...IMAGE_MODEL_FALLBACK[profile === 'raw' ? 'raw' : 'turbo'].values, ...imagePresetValues(w.modelCatalog, profile, catalog) }
  const num = (key, text, min, max, step, integer, second = false) => [
    jsx(ScrubLabel, { text, value: sampling[key], step, min, max, integer, second, forId: key, onChange: n => setSampling(key, n), onReset: () => setSampling(key, defaults[key]) }, 'l' + key),
    jsx(FwNumber, { label: text, value: sampling[key], min, max, step, integer, steppers: false, spin: true, onCommit: n => setSampling(key, n) }, 'n' + key)
  ]
  const choices = key => (catalog && catalog.sampling && catalog.sampling[key]) || (key === 'samplers' ? ['euler'] : ['simple'])
  const rows = [
    jsx(FieldRow, { className: 'fw-prow fw-p2', 'data-testid': 'fw-row-steps-cfg', children: [...num('steps', 'Steps', 1, 100, 1, true), ...num('cfg', 'CFG', 0.1, 20, 0.1, false, true)] }, 'steps'),
    ...[['Sampler', 'sampler', 'samplers'], ['Scheduler', 'scheduler', 'schedulers']].map(([text, key, list]) =>
      jsx(FieldRow, { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', onDoubleClick: () => setSampling(key, defaults[key]), children: text }, 'l'), jsx('div', { className: 'fw-pctl', children: jsx(FwSelect, { label: text, value: sampling[key], options: choices(list), onChange: value => setSampling(key, value) }) }, 'c')] }, key)),
    jsx(FieldRow, { className: 'fw-prow', children: [label('Seed'), jsxs('div', { className: 'fw-pctl fw-seed', children: [
      jsx('input', { type: 'text', className: 'fw-input', inputMode: 'numeric', 'aria-label': 'Seed', 'data-testid': 'fw-seed', 'data-next': String(seed), title: seedShown === seed ? 'The seed of the next run' : `Seed of this picture · next run ${seed}`, value: String(seedShown), onChange: event => { const n = Number.parseInt(event.target.value, 10); setSeed(Number.isSafeInteger(n) && n >= 0 ? n : 0) } }, 'i'),
      jsx(FwButton, { icon: 'dice', title: 'New seed', 'aria-label': 'New seed', 'data-testid': 'fw-seed-roll', onClick: () => setSeed(imageRandomSeed(seed)) }, 'r'),
      jsx(SeedModeMenu, { mode: w.seedMode, onPick: w.setSeedMode }, 'mm')
    ] }, 'c')] }, 'seed')
  ]
  const spec = w.specV2
  if (!spec) return [...rows, jsx(FieldRow, { className: 'fw-prow', children: [label('Size'), jsx('div', { className: 'fw-pctl', 'data-testid': 'fw-size-readout', children: jsx(SizeFields, { width: 1024, height: 1024, min: 1024, max: 1024, step: 16, disabled: true, title: 'This image engine renders 1024 × 1024 only', onChange: () => {} }) }, 'c')] }, 'size')]
  const resetSize = () => w.setRunSize({ format: IMAGE_RUN_SIZE_DEFAULT.format, mp: IMAGE_RUN_SIZE_DEFAULT.mp })
  return [...rows,
    jsx(FieldRow, { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', onDoubleClick: resetSize, children: 'Format' }, 'l'), jsx('div', { className: 'fw-pctl', children: jsx(FormatField, {
      label: 'Format', value: w.runSize.format, options: imageFormats(spec).map(id => ({ id, label: id })), sizeFields: false,
      onChange: value => (value === FORMAT_CUSTOM ? w.setRunSize({ format: FORMAT_CUSTOM, width: w.sizeNow.width, height: w.sizeNow.height }) : w.setRunSize({ format: value })),
      size: { width: w.sizeNow.width, height: w.sizeNow.height, min: spec.size.min_px, max: spec.size.max_px, step: spec.size.step, onCustom: size.setSize }
    }) }, 'c')] }, 'format'),
    jsx(FieldRow, { className: 'fw-prow', title: `${imageMegapixels(w.sizeNow.width, w.sizeNow.height)} · steps of ${spec.size.step} px, ${spec.size.min_px}–${spec.size.max_px} px, at most ${imageMegapixels(spec.size.max_pixels, 1)}`, children: [jsx('span', { className: 'fw-lbl', onDoubleClick: resetSize, children: 'Size' }, 'l'), jsx('div', { className: 'fw-pctl', 'data-testid': 'fw-size-readout', 'data-mp': imageMegapixels(w.sizeNow.width, w.sizeNow.height), children: jsx(SizeFields, {
      width: w.sizeNow.width, height: w.sizeNow.height, min: spec.size.min_px, max: spec.size.max_px, step: spec.size.step, lock: aspectLock, onChange: size.setSize,
      between: [jsx(FwButton, { variant: 'ghost', className: 'fw-size-tool', icon: 'swap', 'aria-label': 'Swap width and height', title: 'Swap width and height', 'data-testid': 'fw-size-swap', onClick: () => size.setSize(w.sizeNow.height, w.sizeNow.width) }, 's')],
      after: jsx(FwButton, { variant: 'ghost', className: 'fw-size-tool fw-size-lock', icon: aspectLock ? 'link' : 'unlink', 'aria-pressed': aspectLock, 'aria-label': 'Keep aspect', 'data-testid': 'fw-aspect-lock', title: aspectLock ? 'Aspect locked' : 'Aspect free', onClick: () => setAspectLock(!aspectLock) }, 'lk')
    }) }, 'c')] }, 'size'),
    jsx(FieldRow, { className: 'fw-prow fw-p2', title: w.runSize.batch > 1 ? `Seeds ${seed}–${seed + w.runSize.batch - 1}` : undefined, children: [
      jsx('span', { className: 'fw-lbl', onDoubleClick: () => size.setMp(1), children: 'MP' }, 'l'),
      jsx(FwNumber, { label: 'Megapixels', testid: 'fw-mp', value: size.mpNow, min: size.range.min, max: size.reach, step: 0.1, steppers: false, spin: true, format: n => Number(n).toFixed(2), onCommit: size.setMp }, 'mp'),
      lbl2('Batch', { onDoubleClick: () => w.setRunSize({ batch: 1 }) }),
      jsx(FwNumber, { label: 'Batch', testid: 'fw-batch', value: w.runSize.batch, min: spec.batch.min, max: spec.batch.max, integer: true, steppers: false, spin: true, onCommit: n => w.setRunSize({ batch: n }) }, 'n')
    ] }, 'batch'),
    imageTakesAvoid(w.specV2, profile) ? jsxs('label', { className: 'fw-field', children: [label('Negative prompt'), jsx('input', { type: 'text', className: 'fw-input', 'aria-label': 'Negative prompt', placeholder: 'None', value: sampling.negative, onChange: event => setSampling('negative', event.target.value) }, 'i')] }, 'neg') : null
  ]
}

const GENERATION_CSS = `
.fw-prow.fw-p2{grid-template-columns:68px minmax(0,1fr) 40px minmax(0,1fr)}
.fw-prow.fw-p2>.fw-num{width:auto;min-width:0}
.fw-lbl2{padding-left:2px}
.fw-scrub{cursor:ew-resize;user-select:none;touch-action:none}
.fw-scrub:hover{color:var(--fw-t1)}
.fw-pctl.fw-seed{gap:4px}
.fw-pctl.fw-seed>.fw-input{flex:1 1 auto;width:auto;min-width:0;text-align:right;font-variant-numeric:tabular-nums}
.fw-pctl.fw-seed>.fw-btn{flex:none;width:28px;padding:0}
.fw .fw-pctl.fw-seed>.fw-seed-mm{width:40px;gap:2px;padding:0 4px 0 6px}
.fw-seed-mm .fw-ic{width:16px;height:16px}
.fw .fw-seed-mm .fw-seed-mm-chev{width:12px;height:12px;color:var(--fw-t3)}
.fw-seed-menu{z-index:90;min-width:168px}
.fw-seed-menu .fw-menu-i .fw-ic{width:16px;height:16px;flex:none}
.fw-menu-i[aria-checked=true]{color:var(--fw-t1)}
.fw-wh:has(.fw-size-lock){gap:2px}
.fw .fw-wh>.fw-size-lock{margin-left:2px}
`

export { GENERATION_CSS, generationRows, generationSize, SEED_MODES, SeedModeMenu }
