// Stage F3a: renderClassicCreate; preserve call position and hook order.
import { CatalogMediaSlots, CatalogSettings, catalogTakesAudioSwitch, providerLabelFromCatalog } from "../../../catalog/targets/derive-provider-target.js";
import { formatMusicTime } from "../../../music/transport/format-music-time.js";
import { Field, GroupLabel, Slider, ToggleRow } from "../../../shared/ui/primitives/slider.js";
import { dropHasMedia } from "../../../shared/ui/thumbnails/media-stream-url.js";
import { ASPECT_RATIOS, DURATION_MIN, MODES, MODE_OPTIONS, SUBMIT_KEYS } from "../../../shared/util/constants.js";
import { basename } from "../../../shared/util/paths/is-url.js";
import { ContinuationTimeline } from "../../continuation/continuation-timeline.js";
import { AssetField } from "../../keyframes/asset-field.js";
import { ProjectOutputValue } from "../../../project/settings/project-output.js";
import { KeyframeEditor } from "../../keyframes/keyframe-editor.js";
import { catalogRatioKey } from "../../../catalog/targets/catalog-keyframes.js";
import { Button, GlyphSpinner, Input, KbdGroup, SegmentedControl, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea, Tip, cn, icons } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";

export function renderClassicCreate(ctx) {
return jsxs('div', {
        className: cn('flex min-h-0 flex-1 flex-col', ctx.tab !== 'create' && 'hidden'),
        children: [
          jsxs('div', {
            className: 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3',
            children: [
              // -- mode ---------------------------------------------------
              !ctx.targetIsCatalog
                ? jsxs('div', {
                    className: 'flex flex-col gap-1.5',
                    children: [
                      jsx(SegmentedControl, {
                        className: 'w-full',
                        value: ctx.mode,
                        onChange: ctx.selectWorkMode,
                        options: MODE_OPTIONS
                      }),
                      jsx('p', {
                        className: 'text-[0.6875rem] leading-snug text-(--ui-text-quaternary)',
                        children: MODES[ctx.mode].detail
                      })
                    ]
                  })
                : null,

              // -- catalog target controls (H3, GMI Cloud …) ---------------
              // ONE renderer for every non-FLUX target, shared with the page:
              // each control's kind (textarea / integer / select / boolean /
              // image / video / audio) picks the field, and every bound,
              // option and default comes from the control record.
              ctx.targetIsCatalog && ctx.selectedTarget
                ? jsxs('div', {
                    className: 'flex flex-col gap-2',
                    children: [
                      jsx(Field, {
                        id: 'film-suite-catalog-prompt',
                        label: 'Prompt',
                        hint: ctx.catalogValue('prompt_extend') === true ? 'The model may rewrite this prompt (Settings).' : undefined,
                        title: ctx.catalogValue('prompt_extend') === true ? undefined : 'Sent word for word',
                        children: jsx(Textarea, {
                          id: 'film-suite-catalog-prompt',
                          size: 'sm',
                          rows: 4,
                          value: ctx.catalogPrompt,
                          onChange: event => ctx.setCatalogPrompt(event.target.value),
                          placeholder: 'Describe the clip',
                          'aria-label': 'Prompt'
                        })
                      }),
                      jsx(CatalogMediaSlots, { wb: ctx.wb, target: ctx.selectedTarget, providerLabel: providerLabelFromCatalog(ctx.catalog, ctx.selectedProviderId) }),
                      jsx(CatalogSettings, { wb: ctx.wb, target: ctx.selectedTarget }),
                      ctx.selectedTarget.output && ctx.selectedTarget.output.audio === 'required_generated'
                        ? jsx('p', {
                            className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
                            children: 'Native generated audio'
                          })
                        : null
                    ]
                  })
                : null,

              // -- recipe restore ----------------------------------------
              !ctx.targetIsCatalog &&
                jsxs('div', {
                role: 'button',
                tabIndex: 0,
                'aria-label': 'Recipe from an MP4',
                onDragOver: event => {
                  if (!dropHasMedia(event)) return
                  event.preventDefault()
                  ctx.setRecipeDropOver(true)
                },
                onDragLeave: () => ctx.setRecipeDropOver(false),
                onDrop: ctx.restoreFromDrop,
                className: cn(
                  'flex items-center gap-2 rounded-[4px] border border-dashed px-2 py-1.5 text-[0.6875rem] transition-colors',
                  ctx.recipeDropOver
                    ? 'border-(--ui-accent) bg-(--chrome-action-hover) text-(--ui-text-secondary)'
                    : 'border-transparent text-(--ui-text-quaternary)'
                ),
                children: [
                  jsx(icons.Upload, { className: 'size-3 shrink-0' }),
                  jsx('span', {
                    className: 'min-w-0 truncate',
                    children: ctx.recipeDropOver
                      ? 'Release to restore the exact recipe'
                      : ''
                  })
                ]
              }),

              // -- prompt -------------------------------------------------
              !ctx.targetIsCatalog &&
                jsx(Field, {
                id: 'film-suite-prompt',
                label: 'Prompt',
                hint: 'Sent verbatim — no rewriting. Cover subject, action, camera, light, and sound when they matter.',
                children: jsx(Textarea, {
                  id: 'film-suite-prompt',
                  ref: ctx.promptRef,
                  value: ctx.prompt,
                  onChange: event => ctx.setPrompt(event.target.value),
                  rows: 6,
                  placeholder: 'Describe the shot…',
                  className: 'resize-y leading-relaxed'
                })
              }),

              ctx.musicAnalysis && ctx.musicSelection
                ? jsxs('div', {
                    className: 'flex flex-col gap-1 rounded border border-(--fw-line) p-2',
                    children: [
                      jsxs('div', {
                        className: 'flex items-center gap-2',
                        children: [
                          jsx(GroupLabel, { label: 'Music selection' }),
                          jsx(Button, {
                            type: 'button',
                            variant: 'text',
                            size: 'micro',
                            onClick: () => ctx.setTab('music'),
                            children: 'Edit in Music'
                          })
                        ]
                      }),
                      jsxs('span', {
                        className: 'text-[0.6875rem] tabular-nums text-(--ui-text-quaternary)',
                        children: [
                          `${formatMusicTime(ctx.musicSelection.start, true)} → ${formatMusicTime(ctx.musicSelection.end, true)}`,
                          ` · ${Math.round(ctx.musicSelection.end - ctx.musicSelection.start)} s generated`,
                          ` · ${basename(ctx.musicTrack)}`
                        ]
                      })
                    ]
                  })
                : null,

              !ctx.targetIsCatalog && ctx.mode === 'image_to_video'
                ? jsx(AssetField, {
                    id: 'film-suite-image',
                    label: 'Opening frame',
                    hint: 'PNG · JPEG · WebP · 10 MB',
                    kind: 'image',
                    value: ctx.image,
                    onChange: ctx.setImage,
                    onNotice: text => ctx.note(text, 'warn')
                  })
                : null,

              ctx.selectedTarget?.capabilities?.keyframes && ctx.wb.keyframesControl
                ? jsx(KeyframeEditor, {
                    value: ctx.keyframes,
                    onChange: ctx.setKeyframes,
                    maxFrame: ctx.wb.catalogMaxFrame,
                    invalidIds: ctx.wb.catalogInvalidKeyframeIds,
                    onNotice: text => ctx.note(text, 'warn'),
                    aspectRatio: catalogRatioKey(ctx.catalogValue('aspect_ratio')),
                    onAspectRatio: () => {},
                    durationCap: 15,
                    onDuration: seconds => ctx.wb.setCatalogValue('duration_seconds', String(seconds)),
                    fitNote: ctx.wb.keyframesControl.note || 'fitted by the model',
                    roles: ctx.selectedTarget.mode === 'keyframes_to_video' ? 'ends' : 'guides'
                  })
                : ctx.selectedTarget?.capabilities?.keyframes
                ? jsx(KeyframeEditor, {
                    value: ctx.keyframes,
                    onChange: ctx.setKeyframes,
                    maxFrame: ctx.maxFrame,
                    invalidIds: ctx.invalidKeyframeIds,
                    onNotice: text => ctx.note(text, 'warn'),
                    aspectRatio: ctx.aspectRatio,
                    onAspectRatio: ctx.setAspectRatio,
                    durationCap: ctx.durationCap,
                    onDuration: seconds => ctx.setDurationText(String(seconds))
                  })
                : null,

              ctx.selectedTarget?.capabilities?.continuation
                ? jsxs('div', {
                    className: 'flex flex-col gap-2',
                    children: [
                      jsx(AssetField, {
                        id: 'film-suite-video',
                        label: 'Source clip',
                        hint: 'MP4 · 50 MB · 15 s',
                        kind: 'video',
                        value: ctx.video,
                        onChange: value => {
                          ctx.setContinuationVideo(value)
                          ctx.setContinuationRange(null)
                          ctx.setParent(null)
                          ctx.setContinuationPreflight(null)
                          ctx.setPreviewAsset(null)
                        },
                        onNotice: text => ctx.note(text, 'warn')
                      }),
                      ctx.video
                        ? jsx(ContinuationTimeline, {
                            source: ctx.video,
                            approvedRoots: ctx.approvedRoots,
                            preparing: ctx.preparingSelection,
                            playing: ctx.preparingPlayback,
                            onPrepare: range => void ctx.prepareSelectedContinuation(range),
                            onPlay: range => void ctx.playContinuationSelection(range),
                            onRangeChange: ctx.setContinuationRange
                          })
                        : null
                    ]
                  })
                : null,

              // -- shape --------------------------------------------------
              !ctx.targetIsCatalog &&
                jsxs('div', {
                className: 'flex gap-2',
                children: [
                  jsx(Field, {
                    id: 'film-suite-aspect',
                    label: 'Aspect ratio',
                    className: 'w-24 shrink-0',
                    children: jsxs(Select, {
                      value: ctx.aspectRatio,
                      onValueChange: ctx.setAspectRatio,
                      children: [
                        jsx(SelectTrigger, { id: 'film-suite-aspect', size: 'sm', children: jsx(SelectValue, {}) }),
                        jsx(SelectContent, {
                          children: ASPECT_RATIOS.map(value =>
                            jsx(SelectItem, { value, children: value === 'auto' ? 'Auto' : value }, value)
                          )
                        })
                      ]
                    })
                  }),
                  // Length is a slider because it is a range you feel out, not
                  // a number you know in advance — and because the keyframe
                  // track should not have to double as a duration control.
                  jsx(Field, {
                    id: 'film-suite-duration',
                    label: 'Duration',
                    className: 'flex-1',
                    children: jsxs('div', {
                      className: 'flex items-center gap-2',
                      children: [
                        jsx(Slider, {
                          id: 'film-suite-duration',
                          min: DURATION_MIN,
                          max: ctx.durationCap,
                          value: ctx.durationSeconds,
                          onChange: seconds => ctx.setDurationText(String(seconds)),
                          ariaLabel: 'Clip length in seconds'
                        }),
                        // Auto is a real choice everywhere except keyframes,
                        // where a pinned index needs a length the service has
                        // already committed to.
                        ctx.mode === 'keyframes_to_video'
                          ? jsx('span', {
                              className:
                                'w-10 shrink-0 text-right text-[0.6875rem] tabular-nums text-(--ui-text-tertiary)',
                              children: `${ctx.durationSeconds === null ? DURATION_MIN : ctx.durationSeconds}s`
                            })
                          : jsx(Tip, {
                              label: ctx.durationRaw ? 'Hand the length back to the model' : 'The model picks the length',
                              children: jsx('button', {
                                type: 'button',
                                onClick: () => ctx.setDurationText(ctx.durationRaw ? '' : String(DURATION_MIN)),
                                className:
                                  'w-10 shrink-0 text-right text-[0.6875rem] tabular-nums text-(--ui-text-tertiary) hover:text-(--ui-text-secondary)',
                                children: ctx.durationRaw ? `${ctx.durationSeconds}s` : 'Auto'
                              })
                            })
                      ]
                    })
                  })
                ]
              }),

              // -- output -------------------------------------------------
              jsxs('div', {
                className: 'flex flex-col gap-1.5',
                children: [
                  // Lane p13-prj item 2a (PRJ-001, VID-061): in a project the output folder is the project's (Project
                  // settings), shown read-only here; Video keeps no folder field or Browse of its own. Without a project
                  // (Loose work) the classic pane keeps its folder as before.
                  ctx.wb && ctx.wb.activeProject ? jsx(GroupLabel, { label: 'Output' }) : jsx(GroupLabel, {
                    label: 'Output',
                    action: jsxs(Button, {
                      type: 'button',
                      variant: 'text',
                      size: 'micro',
                      onClick: ctx.browseFolder,
                      children: [jsx(icons.FolderOpen, {}), 'Folder']
                    })
                  }),
                  ctx.wb && ctx.wb.activeProject ? jsx(ProjectOutputValue, { project: ctx.wb.activeProject, out: ctx.wb.projectOutput, testid: 'film-suite-project-output',
                    className: 'truncate text-[0.6875rem] text-(--ui-text-secondary)' }) : jsxs('div', {
                    className: 'flex gap-2',
                    children: [
                      jsx(Input, {
                        id: 'film-suite-folder',
                        size: 'sm',
                        value: ctx.outputFolder,
                        onChange: event => ctx.setOutputFolder(event.target.value),
                        placeholder: 'Downloads',
                        'aria-label': 'Output folder',
                        containerClassName: 'min-w-0 flex-1'
                      }),
                      jsx(Input, {
                        id: 'film-suite-filename',
                        size: 'sm',
                        value: ctx.filename,
                        onChange: event => ctx.setFilename(event.target.value),
                        placeholder: 'shot-01.mp4',
                        'aria-label': 'File name',
                        containerClassName: 'w-32 shrink-0'
                      })
                    ]
                  }),
                  ctx.wb && ctx.wb.activeProject ? null : jsx('p', {
                    className: 'truncate text-[0.6875rem] text-(--ui-text-quaternary)',
                    children: ctx.outputPath || 'Saved to Downloads when no folder is set.'
                  })
                ]
              }),

              // -- advanced ------------------------------------------------
              !ctx.targetIsCatalog &&
                jsxs('div', {
                className: 'flex flex-col gap-2 border-t border-(--fw-line) pt-2',
                children: [
                  jsxs(Button, {
                    type: 'button',
                    variant: 'ghost',
                    size: 'micro',
                    onClick: () => ctx.setAdvanced(open => !open),
                    className: 'self-start',
                    children: [jsx(ctx.advanced ? icons.ChevronDown : icons.ChevronRight, {}), 'Advanced']
                  }),
                  ctx.advanced
                    ? jsxs('div', {
                        className: 'flex flex-col gap-3',
                        children: [
                          jsxs('div', {
                            className: 'grid grid-cols-2 gap-2',
                            children: [
                              jsx(Field, {
                                id: 'film-suite-seed',
                                label: 'Seed',
                                hint: 'Blank is random.',
                                children: jsx(Input, {
                                  id: 'film-suite-seed',
                                  type: 'number',
                                  size: 'sm',
                                  min: 0,
                                  max: 4294967295,
                                  step: 1,
                                  value: ctx.seed,
                                  onChange: event => ctx.setSeed(event.target.value),
                                  placeholder: 'Random'
                                })
                              }),
                              ctx.selectedTarget?.capabilities?.version && jsx(Field, {
                                id: 'film-suite-version',
                                label: 'Model version',
                                hint: 'Blank is latest.',
                                children: jsx(Input, {
                                  id: 'film-suite-version',
                                  size: 'sm',
                                  value: ctx.version,
                                  onChange: event => ctx.setVersion(event.target.value),
                                  placeholder: 'Latest'
                                })
                              })
                            ]
                          }),
                          catalogTakesAudioSwitch(ctx.selectedTarget) && jsx(ToggleRow, {
                            id: 'film-suite-audio',
                            label: 'Synchronized audio',
                            hint: 'Generate sound with the clip.',
                            checked: ctx.audio,
                            onChange: ctx.setAudio
                          }),
                          ctx.selectedTarget?.capabilities?.grounding && jsx(ToggleRow, {
                            id: 'film-suite-grounding',
                            label: 'Grounding pass',
                            hint: 'Allow the managed research pass.',
                            checked: ctx.grounding,
                            onChange: ctx.setGrounding
                          }),
                          jsx('p', {
                            className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
                            children: 'Resolution is fixed at 720p by the service.'
                          })
                        ]
                      })
                    : null
                ]
              })
            ]
          }),

          // -- footer: one status line and the only paid action ------------
          jsxs('footer', {
            className: 'flex shrink-0 items-center gap-2 border-t border-(--fw-line) px-2.5 py-2',
            children: [
              ctx.preparingSource || ctx.submitting
                ? jsx(GlyphSpinner, {
                    ariaLabel: ctx.preparingSource ? 'Preparing continuation source' : 'Submitting',
                    className: 'shrink-0 text-[0.6875rem]'
                  })
                : null,
              jsx('p', {
                // Wraps to two lines instead of truncating: a refusal like
                // the one-per-minute submission limit is unreadable cut off
                // mid-sentence, and it is exactly what the user must read.
                className: cn('line-clamp-2 min-w-0 flex-1 text-[0.6875rem] leading-snug', ctx.footerTone),
                children: ctx.targetUnavailable ? 'Target unavailable' : ctx.footerText
              }),
              ctx.continuationPreflight
                ? jsx(Button, {
                    type: 'button',
                    variant: 'ghost',
                    size: 'sm',
                    disabled: ctx.preparingContinuation,
                    onClick: () => void ctx.prepareContinuation(),
                    children: ctx.preparingContinuation ? 'Preparing…' : 'Trim last 15 s'
                  })
                : null,
              jsxs(Button, {
                type: 'submit',
                size: 'sm',
                // Queueing is the point: a submission already going out is
                // no reason to refuse the next one.
                disabled: ctx.generateDisabled,
                children: ['Generate', jsx(KbdGroup, { keys: SUBMIT_KEYS, size: 'sm', variant: 'inverted' })]
              })
            ]
          })
        ]
      });
}
