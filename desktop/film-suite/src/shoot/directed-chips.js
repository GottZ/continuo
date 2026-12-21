import { catalogTakesAudioSwitch } from "../catalog/targets/derive-provider-target.js";
import { FixedValue, FormatField } from "../shared/ui/components/format.js";
// Migrated declarations: original text and comments preserved.
import { ASPECT_RATIOS, DURATION_MIN } from "../shared/util/constants.js";
import { FSH_SEED_MAX, FshSeedRow, FshSwitch, fshRow } from "./composer/fsh-prompt-max.js";
import { jsx, jsxs } from "react/jsx-runtime";


/** FLUX 3 (Nous): the same property rows over the classic FLUX state. The
 *  aspect options and the model-fixed resolution come from the catalog. */
function FshDirectedChips({ wb }) {
  const target = wb.selectedTarget
  const aspectControl = (target?.controls || []).find(control => control.id === 'aspect_ratio')
  const aspects = Array.isArray(aspectControl?.options) && aspectControl.options.length ? aspectControl.options : ASPECT_RATIOS
  const fixedResolution = target?.output?.resolution
  const seedInput = jsx('input', { type: 'text', className: 'fw-input', inputMode: 'numeric', 'aria-label': 'Seed', placeholder: 'Random', value: wb.seed, onChange: event => wb.setSeed(event.target.value.replace(/[^0-9]/g, '')) }, 'i')
  return jsxs('div', { className: 'fsh-chips', 'data-testid': 'fsh-flux-settings', children: [
    fshRow('a', 'Aspect', jsx(FormatField, { label: 'Aspect', value: wb.aspectRatio, onChange: wb.setAspectRatio, options: aspects.map(value => ({ id: value, label: value === 'auto' ? 'Auto' : value })) })),
    fshRow('d', 'Length', jsxs('select', { className: 'fw-select', 'aria-label': 'Length', value: wb.durationRaw || 'auto', onChange: event => wb.setDurationText(event.target.value === 'auto' ? '' : event.target.value), children: [
      // Keyframes need a real length. Until one is chosen the select says so instead of showing the first number while the state is still "auto".
      wb.mode === 'keyframes_to_video' ? (wb.durationRaw ? null : jsx('option', { value: 'auto', disabled: true, children: 'Length' }, 'auto')) : jsx('option', { value: 'auto', children: 'Auto' }, 'auto'),
      ...Array.from({ length: wb.durationCap - DURATION_MIN + 1 }, (_, i) => DURATION_MIN + i).map(n => jsx('option', { value: String(n), children: `${n} s` }, n))
    ] })),
    fixedResolution ? fshRow('r', 'Resolution', jsx(FixedValue, { text: String(fixedResolution), title: `${target?.display_label || target?.label || 'This model'} always renders at ${fixedResolution}` })) : null,
    jsx(FshSeedRow, { input: seedInput, value: wb.seed, min: 0, max: FSH_SEED_MAX, onChange: value => wb.setSeed(value) }, 'seed'),
    jsxs('div', { className: 'fsh-switches', children: [
      catalogTakesAudioSwitch(target) && jsx(FshSwitch, { label: 'Audio', checked: wb.audio, onChange: wb.setAudio }, 'a'),
      target?.capabilities?.grounding && jsx(FshSwitch, { label: 'Grounding', checked: wb.grounding, onChange: wb.setGrounding }, 'g')
    ] }, 'sw')
  ] })
}

export { FshDirectedChips };
