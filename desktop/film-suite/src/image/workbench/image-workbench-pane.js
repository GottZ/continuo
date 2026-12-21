// Migrated declarations: original text and comments preserved.
import { IMAGE_PRESENTATION, imageProfileLabel } from "../../catalog/image-presentation.js";
import { IS_MAC, SUBMIT_KEYS } from "../../shared/util/constants.js";
import { IMAGE_BUILDER_AXES, IMAGE_SEGMENT_AXES, IMAGE_SEGMENT_TONE, joinWithAnd, wordCountLabel } from "../builder-model/status-poll-limit.js";
import { BuilderStrip, CompiledPromptView, IMAGE_WORKBENCH_CSS, savedAgo } from "../builder-ui/image-workbench-css.js";
import { ImageRunSpecs, KeptPictureList, KeptPictureView, imageStateLabel } from "../kept/kept-thumb-limit.js";
import { VaryOneSetting } from "../vary/vary-max-cells.js";
import { imageTakesAvoid } from "../model/fim-controls-open-key.js";
import { useImageWorkbench } from "./use-image-workbench.js";
import { Button, EmptyState, GlyphSpinner, Input, KbdGroup, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StatusDot, Textarea } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";


function ImageWorkbenchPane() {
  const w = useImageWorkbench()
  const {
    project,
    ownerScope,
    prompt,
    intent,
    setIntent,
    catalog,
    catalogIssue,
    selections,
    manualEdit,
    setManualEdit,
    manualPrompt,
    setManualPrompt,
    copiedPrompt,
    litAxis,
    setLitAxis,
    compiled,
    effectivePrompt,
    seed,
    setSeed,
    profile,
    setProfile,
    samplingOpen,
    setSamplingOpen,
    sampling,
    setSampling,
    loraStrengths,
    setLoraStrengths,
    selectedLoraOptions,
    renderSpec,
    imageBasis,
    setImageBasis,
    job,
    issue,
    busy,
    varyRunning,
    setVaryRunning,
    keepName,
    setKeepName,
    keeping,
    keptAs,
    opened,
    setOpened,
    openedPicture,
    setOpenedPicture,
    thumbs,
    basisChoices,
    keptRows,
    fetchPicture,
    openKept,
    continueFrom,
    restoreNote,
    setRestoreNote,
    restoreSettings,
    submitGeneration,
    keepResult,
    buildVariant,
    varyCurrent,
    keepJob,
    openVaryCell,
    startFresh,
    state,
    running,
    done,
    shownPicture,
    pickBuilderOption,
    copyCompiledPrompt,
    selectedLoras,
    axisOptions,
    axisValue,
    wordCount,
    presentAxes,
    agentNote,
    varyBridgeRef,
    scheduleBridgePublish,
    setMode,
    pickTemplate,
  } = w

  return jsxs('div', {
    ref: w.rootRef,
    className: 'iwb',
    'data-image-workbench': 'true',
    onKeyDown: event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault()
        submitGeneration()
      }
    },
    children: [
      jsx('style', { children: IMAGE_WORKBENCH_CSS }, 'css'),
      jsxs('div', {
        className: 'iwb-body',
        'data-testid': 'image-workbench-body',
        children: [
          jsxs('div', { className: 'iwb-top', children: [
            jsx('span', { className: 'iwb-label', children: 'Image' }, 'app'),
            jsx('span', { className: 'iwb-chip', title: project ? project.name || 'this project' : 'Nothing made here lands in a project', children: project ? `Project · ${project.name || 'this project'}` : 'No project' }, 'scope'),
            jsx('span', { className: 'iwb-grow' }, 'grow'),
            agentNote
              ? jsx('span', { className: 'iwb-agent' + (agentNote.refused ? ' is-refused' : ''), role: 'status', 'data-testid': 'agent-note', title: agentNote.title || agentNote.text, children: agentNote.text }, 'agent-' + agentNote.key)
              : jsx('span', { className: 'iwb-hint', children: `${imageProfileLabel(profile)} · ${sampling.steps} steps · CFG ${sampling.cfg}` }, 'model')
          ] }, 'top'),
          basisChoices.length
            ? jsxs('div', {
                className: 'iwb-field',
                children: [
                  jsx('span', { className: 'iwb-label', children: 'Based on' }),
                  jsxs(Select, {
                    value: imageBasis ? imageBasis.key : '',
                    onValueChange: key =>
                      setImageBasis(key ? basisChoices.find(c => c.key === key) || null : null),
                    children: [
                      jsx(SelectTrigger, {
                        size: 'sm',
                        children: jsx(SelectValue, { placeholder: 'Nothing — start fresh' })
                      }),
                      jsx(SelectContent, {
                        children: basisChoices.map(choice =>
                          jsx(SelectItem, {
                            value: choice.key,
                            children: choice.savedAt
                              ? `${choice.label} — ${savedAgo(choice.savedAt)}`
                              : choice.label
                          }, choice.key)
                        )
                      })
                    ]
                  })
                ]
              }, 'basis')
            : null,
          jsxs('div', { className: 'iwb-field', children: [
            jsxs('div', { className: 'iwb-row', children: [
              jsx('span', { className: 'iwb-label', children: 'Intent' }, 'label'),
              jsx('span', { className: 'iwb-grow' }, 'grow'),
              jsx('span', { className: 'iwb-hint', children: 'Kept word for word at the end of the prompt' }, 'hint')
            ] }, 'head'),
            jsx(Textarea, {
              value: intent,
              rows: 2,
              placeholder: 'What should the image communicate?',
              onChange: event => setIntent(event.target.value)
            }, 'intent')
          ] }, 'intent'),
          restoreNote
            ? jsxs('div', { className: 'iwb-info iwb-restore', role: 'status', 'data-testid': 'restore-note', children: [
                jsxs('span', { children: [jsx('b', { children: `Settings from ${restoreNote.label === 'this result' ? 'this result' : `“${restoreNote.label}”`}` }, 'b'), ': ' + restoreNote.restored.join(' · ') + '. Tiles not re-picked; the prompt is restored as text.'] }, 'ok'),
                restoreNote.notRecorded.length ? jsx('span', { className: 'iwb-missing', 'data-testid': 'restore-missing', children: `Not recorded: ${restoreNote.notRecorded.join(', ')} — current values kept.` }, 'missing') : null,
                restoreNote.notApplied.length ? jsx('span', { className: 'iwb-missing', children: `Not applied: ${restoreNote.notApplied.join(', ')}` }, 'na') : null,
                jsx('button', { type: 'button', className: 'iwb-cell-keep', style: { alignSelf: 'flex-start', marginTop: 3 }, onClick: () => setRestoreNote(null), children: 'Dismiss' }, 'x')
              ] }, 'restore-note')
            : null,
          catalog
            ? IMAGE_BUILDER_AXES.map(([axis, label]) => {
                const options = axisOptions(axis)
                if (!options.length) return null // w27-catalog: an axis with no tile is hidden (no empty row)
                return jsx(BuilderStrip, {
                  axis,
                  title: label,
                  options,
                  value: axisValue(axis, options),
                  isSelected: key => (axis === 'lora' ? (key === 'none' ? !selectedLoras.length : selectedLoras.includes(key)) : selections[axis] === key),
                  onPick: key => pickBuilderOption(axis, key)
                }, axis)
              })
            : jsx('div', { className: 'iwb-card iwb-note', children: catalogIssue || 'Loading image tiles…' }, 'loading'),
          jsxs('div', {
            className: 'iwb-card',
            'data-testid': 'compiled-card',
            children: [
              jsxs('div', { className: 'iwb-row', children: [
                jsx('span', { className: 'iwb-label', children: 'Prompt' }, 'title'),
                jsx('span', { className: 'iwb-chip', children: manualEdit ? `Manual · ${IMAGE_PRESENTATION.family.label} ${profile}` : `Compiled for ${IMAGE_PRESENTATION.family.label} ${profile}` }, 'model'),
                jsx('span', { className: 'iwb-count', 'data-testid': 'word-count', children: wordCountLabel(wordCount) }, 'word-count'),
                jsx('span', { className: 'iwb-grow' }, 'grow'),
                jsx(Button, { type: 'button', size: 'sm', variant: 'ghost', onClick: copyCompiledPrompt, disabled: !effectivePrompt, children: copiedPrompt ? 'Copied' : 'Copy' }, 'copy-prompt'),
                jsx(Button, { size: 'sm', variant: 'secondary', onClick: () => setMode(manualEdit ? 'builder' : 'manual'), children: manualEdit ? 'Use builder' : 'Edit manually' }, 'toggle-manual')
              ] }, 'head'),
              manualEdit ? null : jsxs('div', { className: 'iwb-legend', 'data-testid': 'prompt-legend', children: IMAGE_SEGMENT_AXES.filter(([axis]) => presentAxes.has(axis)).map(([axis, label]) => jsxs('button', {
                    type: 'button',
                    className: 'iwb-key' + (litAxis === axis ? ' is-lit' : ''),
                    style: { '--seg': IMAGE_SEGMENT_TONE[axis] },
                    'aria-label': `Highlight ${label} in the prompt`,
                    onMouseEnter: () => setLitAxis(axis),
                    onMouseLeave: () => setLitAxis(''),
                    onFocus: () => setLitAxis(axis),
                    onBlur: () => setLitAxis(''),
                    children: [jsx('i', {}, 'dot'), label]
                  }, axis)) }, 'legend'),
              manualEdit
                ? jsx(Textarea, { value: manualPrompt, rows: 9, placeholder: 'Edit the compiled prompt…', onChange: event => setManualPrompt(event.target.value) }, 'manual')
                : jsx(CompiledPromptView, { segments: compiled.segments, lit: litAxis, onLight: setLitAxis }, 'compiled'),
              manualEdit
                ? jsx('span', { className: 'iwb-note is-accent', children: manualPrompt === compiled.prompt ? 'Manual mode · unchanged from the builder' : 'Manual prompt differs from builder; your edits will be submitted.' }, 'manual-note')
                : null,

              !manualEdit && compiled.omitted.length
                ? jsxs('div', { className: 'iwb-omit', 'data-testid': 'prompt-omitted', children: [
                    jsx('b', { children: 'Omitted ' }, 'title'),
                    compiled.omitted.map(item => `${item.label}: ${item.option} → ${item.reason}`).join(' · ')
                  ] }, 'omitted')
                : null,
              !manualEdit && compiled.nousGirlWording.length
                ? jsxs('div', { className: 'iwb-warn', role: 'note', 'data-testid': 'nous-girl-wording', children: [
                    jsx('span', { 'aria-hidden': 'true', children: '⚠︎' }, 'icon'),
                    jsx('span', { children: `${joinWithAnd(compiled.nousGirlWording)} text ${compiled.nousGirlWording.length === 1 ? 'is' : 'are'} written for Nous Girl (she/her, hair)` }, 'text')
                  ] }, 'warn')
                : null,
              selectedLoras.length && profile === 'raw'
                ? jsx('div', { className: 'iwb-info', role: 'note', children: 'Style LoRAs were artist-judged stronger on Turbo; Raw applies ×0.6 to each selected card strength.' }, 'lora-note')
                : null
            ]
          }, 'compiled'),
          jsxs('div', {
        className: 'iwb-field',
        'data-testid': 'image-result',
        children: [
          jsx('span', { className: 'iwb-label', children: 'Result' }, 'result-label'),
          job
          ? jsxs('div', {
              className: 'flex flex-col gap-1 text-[0.6875rem]',
              children: [
                shownPicture
                  ? jsx('img', {
                      src: shownPicture.src,
                      alt: prompt.trim() || 'Generated image',
                      width: shownPicture.width,
                      height: shownPicture.height,
                      draggable: false,
                      className:
                        'mb-1 h-auto w-full rounded-[3px] border border-(--fw-line) bg-(--fw-row-sel) object-contain'
                    })
                  : done
                    ? jsx('div', {
                        className:
                          'mb-1 flex aspect-square w-full items-center justify-center rounded-[3px] border border-dashed border-(--fw-line) text-[0.6875rem] text-(--ui-text-quaternary)',
                        children: 'Bringing the picture in…'
                      })
                    : null,
                jsxs('div', {
                  className: 'flex items-center gap-2',
                  children: [
                    jsx(StatusDot, { state: done ? 'good' : running ? 'busy' : 'bad' }),
                    jsx('span', { className: 'text-(--ui-text-secondary)', children: imageStateLabel(state) }),
                    shownPicture && shownPicture.width
                      ? jsx('span', {
                          className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
                          children: `${shownPicture.width} × ${shownPicture.height}`
                        })
                      : null
                  ]
                }),
                job.failure_reason || job.quarantine_reason
                  ? jsx('span', {
                      className: 'text-[0.6875rem] text-destructive',
                      children: job.failure_reason || job.quarantine_reason
                    })
                  : null,
                // Naming is the step after the work, and only worth offering
                // once something exists that could be worth keeping.
                done
                  ? jsxs('div', {
                      className: 'mt-2 flex items-center gap-1',
                      children: [
                        jsx(Input, {
                          value: keepName,
                          placeholder: 'Name it to keep it…',
                          className: 'h-6 flex-1 text-[0.6875rem]',
                          onChange: event => setKeepName(event.target.value)
                        }),
                        jsx(Button, { type: 'button',
                          size: 'sm',
                          variant: 'secondary',
                          disabled: !keepName.trim() || keeping || !shownPicture,
                          onClick: keepResult,
                          children: keeping ? 'Keeping…' : 'Keep'
                        })
                      ]
                    })
                  : null,
                keptAs
                  ? jsx('span', {
                      className: 'text-[0.6875rem] text-(--ui-text-tertiary)',
                      children: `Kept as “${keptAs}”`
                    })
                  : null,
                shownPicture ? jsx(ImageRunSpecs, { prompt: prompt.trim(), spec: job.render_spec }) : null,
                shownPicture ? jsx(Button, { type: 'button', size: 'sm', variant: 'ghost', onClick: () => restoreSettings({ prompt: prompt.trim(), render_spec: job.render_spec }, 'this result'), children: 'Use these settings' }, 'restore-result') : null
              ]
            })
          : opened
            ? jsx(KeptPictureView, {
                row: opened,
                picture: openedPicture,
                onClose: () => {
                  setOpened(null)
                  setOpenedPicture(null)
                },
                onContinue: () => continueFrom(opened),
                onRestore: () => restoreSettings(opened, opened.label)
              })
            : keptRows.length
              ? null
              : jsx(EmptyState, { className: 'min-h-32', title: 'Nothing generated' }),
          !opened && keptRows.length
            ? jsx(KeptPictureList, { rows: keptRows, thumbs, activeKey: null, onOpen: openKept, onRestore: row => restoreSettings(row, row.label) })
            : null
        ]
      }, 'result'),
          catalog
            ? jsx(VaryOneSetting, {
                catalog,
                selectedLoraOptions,
                manualEdit,
                current: varyCurrent,
                buildVariant,
                ownerScope,
                fetchPicture,
                keepJob,
                onOpen: openVaryCell,
                blocked: busy || Boolean(running),
                onRunningChange: setVaryRunning,
                bridgeRef: varyBridgeRef,
                onBridgeChange: scheduleBridgePublish
              }, 'vary')
            : null
        ]
      }, 'body'),
      jsxs('details', {
        className: 'iwb-sampling',
        open: samplingOpen,
        onToggle: event => setSamplingOpen(event.currentTarget.open),
        'data-testid': 'sampling-controls',
        children: [
          jsx('summary', { children: `Sampling · ${profile === 'raw' ? 'Raw' : 'Turbo'} · ${sampling.steps} steps · CFG ${sampling.cfg}` }, 'summary'),
          jsxs('div', { className: 'iwb-sampling-grid', children: [
            jsxs('label', { children: ['Preset', jsx('select', { 'aria-label': 'Preset', value: profile, onChange: event => setProfile(event.target.value), children: ['turbo', 'raw'].map(value => jsx('option', { value, children: value === 'raw' ? 'Raw' : 'Turbo' }, value)) }, 'select')] }, 'profile'),
            ...[['Steps', 'steps', 1, 100, 1], ['CFG', 'cfg', 0.1, 20, 0.1]].map(([label, key, min, max, step]) => jsxs('label', { children: [label, jsx('input', { type: 'number', 'aria-label': label, min, max, step, value: sampling[key], onChange: event => { const n = Number(event.target.value); if (Number.isFinite(n) && n >= min && n <= max) setSampling(key, n) } }, 'input')] }, key)),
            ...[['Sampler', 'sampler', catalog?.sampling?.samplers || ['euler']], ['Scheduler', 'scheduler', catalog?.sampling?.schedulers || ['simple']]].map(([label, key, choices]) => jsxs('label', { children: [label, jsx('select', { 'aria-label': label, value: sampling[key], onChange: event => setSampling(key, event.target.value), children: choices.map(value => jsx('option', { value, children: value }, value)) }, 'select')] }, key)),
            jsxs('label', { children: ['Batch', jsx('select', { 'aria-label': 'Batch', value: '1', disabled: true, children: jsx('option', { value: '1', children: '1 image' }) }, 'select')] }, 'batch'),
            imageTakesAvoid(w.specV2, profile) ? jsxs('label', { style: { gridColumn: '1/-1' }, children: ['Negative prompt · empty by default', jsx('input', { style: { width: '100%' }, 'aria-label': 'Negative prompt', value: sampling.negative, onChange: event => setSampling('negative', event.target.value) }, 'input')] }, 'negative') : null,
            selectedLoraOptions.map(option => jsxs('label', { className: 'iwb-lora-control', children: [
              option.label,
              jsx('input', { type: 'range', style: { width: 150, height: 24 }, min: 0, max: 2, step: 0.05, 'aria-label': `${option.label} strength`, value: loraStrengths[option.key] ?? option.strength, onChange: event => setLoraStrengths(current => ({ ...current, [option.key]: Number(event.target.value) })) }, 'range'),
              jsx('input', { type: 'number', min: 0, max: 2, step: 0.05, 'aria-label': `${option.label} strength number`, value: loraStrengths[option.key] ?? option.strength, onChange: event => { const n = Number(event.target.value); if (Number.isFinite(n) && n >= 0 && n <= 2) setLoraStrengths(current => ({ ...current, [option.key]: n })) } }, 'number'),
                            profile === 'raw' ? jsx('span', { children: `× 0.6 = ${renderSpec.loras.find(item => item.file === option.file)?.strength}` }, 'effective') : null
            ] }, option.key)),
            jsx('div', { className: 'iwb-sampling-note', children: 'Batch capped at 1 until the single-picture publication path supports per-image Keep.' }, 'batch-note')
          ] }, 'grid')
        ]
      }, 'sampling'),
      issue
        ? jsx('div', { className: 'iwb-issue text-destructive', role: 'alert', children: issue }, 'issue')
        : null,
      // The action bar never scrolls away: Generate, seed and size stay in
      // view at any pane height.
      jsxs('div', {
        className: 'iwb-bar',
        'data-testid': 'image-action-bar',
        children: [
          jsxs(Button, { type: 'button',
            size: 'sm',
            disabled: busy || running || varyRunning || !effectivePrompt.trim(),
            onClick: submitGeneration,
            title: varyRunning ? 'A comparison is running — one run at a time' : IS_MAC ? 'Generate (⌘↵)' : 'Generate (Ctrl+Enter)',
            children: [running ? 'Generating…' : 'Generate', jsx(KbdGroup, { keys: SUBMIT_KEYS, size: 'sm', variant: 'inverted' }, 'kbd')]
          }, 'generate'),
          jsxs('label', {
            className: 'iwb-seed',
            children: [
              'Seed',
              jsx(Input, {
                value: String(seed),
                inputMode: 'numeric',
                'aria-label': 'Seed',
                className: 'h-6 w-20 text-[0.6875rem]',
                onChange: event => {
                  const next = Number.parseInt(event.target.value, 10)
                  setSeed(Number.isFinite(next) && next >= 0 ? next : 0)
                }
              })
            ]
          }, 'seed'),
          jsxs('span', { className: 'iwb-seed', children: ['Size', jsx('span', { className: 'iwb-chip', title: 'Fixed for this model', children: '1024 × 1024' }, 'v')] }, 'size'),
          jsx('span', { className: 'iwb-grow' }, 'grow'),
          running ? jsx(GlyphSpinner, { className: 'shrink-0 text-[0.6875rem]' }, 'spin') : null,
          job ? jsx(Button, { type: 'button', size: 'sm', variant: 'ghost', onClick: startFresh, children: 'New' }, 'new') : null
        ]
      }, 'bar')
    ]
  })
}

export { ImageWorkbenchPane };
