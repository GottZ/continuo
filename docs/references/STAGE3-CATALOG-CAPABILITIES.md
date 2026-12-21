# Stage 3 — Catalog capabilities

Authority: `docs/plans/FILM-SUITE-ARCHITECTURE.md`, Principle and target 1. Source: `backend/film-suite/dashboard/generation/registry.py`; public endpoint: `POST /generation/catalog`.

A model is an adapter plus a catalog entry. Shoot selects presentation, controls, feature editors, admission hints and cancellation from descriptors, not provider/model names. The additive presentation version is **1**; the envelope remains `studio.generation-catalog/1`.

## Descriptor fields

### Provider

| Field | Values / purpose |
|---|---|
| `id`, `label` | Stable backend identity and public name. |
| `descriptor_version` | `1`, emitted by the registry. |
| `location` | `local` or `cloud`; determines upload/privacy presentation. |
| `icon` | `pc` or `cloud`. |
| `display_label` | Artist-facing provider name, defaults to `label`. |
| `selector_kind` | `model` or `recipe`; the renderer calls the latter selector “Workflow”. |
| `endpoint_label` | Optional existing public loopback label; not a credentials/configuration channel. |
| `targets` | Registered target projections. |

### Target

| Field | Values / purpose |
|---|---|
| `id`, `label`, `input_kind` | Stable target identity, public name and declared input modality. |
| `descriptor_version` | `1`. |
| `capabilities` | Closed boolean map: `keyframes`, `continuation`, `version`, `generated_audio`, `grounding`, `cancel`. Omitted flags become `false`. |
| `controls` | Ordered typed controls; enriched with public presentation metadata. |
| `media_roles` | Image/keyframe/video/audio controls projected as roles, plus optional descriptor-only roles for historical directed inputs. Each has `id`, `kind`, limits/required flag and metadata. |
| `output` | Existing output kind, resolution, audio policy and optional FPS. |
| `admission` | Existing `max_active_studio_jobs` and `min_submit_interval_seconds`. Backend admission remains authoritative. |
| `max_active` | Derived from `admission.max_active_studio_jobs` (default 1), not an independent setting. |
| `cost` | `{kind: free\|per_second\|unknown, label?, full_label?}`; declared text, not a billing quote. |
| `eta_label` | Optional declared time hint; not measured job progress. |
| `cancel_notice` | Optional finite provider-specific explanation when cancellation is unsupported. |
| `health_policy` | Existing `static_only` or absent; static checks do not prove inference. |
| `form_kind` | `controls` (default) or `directed` (existing multi-mode form/editor). |
| `state_binding` | `catalog` (default, per-target draft), `directed_v1` or `sampling_v1` (existing project-state bindings). These are persistence/transport compatibility contracts, not model identities. |
| `request_contract` | `versioned` (default) or `legacy`; preserves the existing submit boundary. |
| `mode` | `text_to_video`, `image_to_video`, `keyframes_to_video`, `video_continuation`, `references_to_video`. |
| `display_label` | Optional target presentation name. |

`TargetSpec.descriptor` accepts `control_metadata`, keyed by control id. It is merged into public `controls`/`media_roles`, not emitted as a separate map. Metadata keys: `label`, `page_label` (page/Classic wording distinction), `summary_format` (`{label}`/`{value}`, or `null` to omit), `max_length`, `placeholder`, `option_labels`, `role_label`, `summary_strip_annotation`. These are presentation metadata, not arbitrary renderer instructions.

Control kinds are `textarea`, `integer`, `select`, `boolean`, `image`, `keyframes`, `video`, `audio`, `informational`. Existing execution fields are `id`, `kind`, `required`, `min`, `max`, `step`, `options`, `default`, `prompt_policy`. Ordinary catalog controls render by supported kind; specialized keyframe/continuation editors are enabled by capabilities. `informational` is declarative, not a submitted value. New input kinds or request semantics require a separate contract change; the zero-UI-change path applies to already-supported inputs.

Presentation descriptors are validated, frozen at registration and freshly projected. They **never enter execution capability snapshots** returned by `resolve()`. Historical snapshot hashes and submitted bodies stay unchanged. Credentials, private paths, workflows and executable code do not belong in public descriptors.

## Current declarations

| Provider / target | Presentation and binding | Enabled features | Media / admission / cost |
|---|---|---|---|
| `flux3-managed` (Nous), four FLUX 3 modes | cloud/cloud icon/model selector; `directed`, `directed_v1`, `legacy`; mode per target | all: version, generated audio, grounding; keyframe target: keyframes; continuation target: continuation; cancel false | text: none; opening: one image; keyframes: up to 10; continuation: one clip. Max active 1, interval 63 s; cost unknown. |
| `comfyui-local`, `minimax-h3-t2v` | This PC, local/pc icon/recipe selector; `controls`, `sampling_v1`, `versioned` | generated audio, cancel | no media input; prompt, duration 4–15 s, seed, aspect, megapixels from controls. Max active 1, no interval; cost unknown. |
| `gmi-cloud`, `wan3-video` | GMI Cloud, cloud/cloud icon/model selector; `controls`, `catalog`, `versioned` | generated audio; cancel false | first/last frame (1 each), reference pictures (10), reference clips (5), input clip (1), sound (1). Max active 2, no interval; declared free promo, about 3–6 min. Adapter's hosted model id remains exactly `wan3.0-video`. |

Unsupported feature flags remain false. FLUX cancellation is not advertised: the existing backend refuses it with `cancel_unsupported`, and the previous renderer offered no cancel action. Wan's page rewrite switch remains “Rewrite prompt for the model”; Classic retains “Let Wan rewrite the prompt”, both declared in metadata.

## The sole historical migration owner

`desktop/film-suite/src/catalog/legacy-state-migration.js` is the **only renderer product module allowed to name FLUX** (or other historical models). It owns absent-identity defaults, legacy mode-to-target mapping, old draft kind tags, queue/remembered-job restoration, historical submission classification and historical display-label fallbacks. It does not supply the selected model's current feature flags.

Do not spread old provider comparisons into UI code, routes or new storage keys. Existing serialized tags/keys and generated bundle compatibility are preserved; plugin rename/storage migration is a later architecture stage. The lexical guard exempts comments, intrinsic HTML `h3` syntax and explicit test hooks; it does not allow model-specific visible copy elsewhere.

## Add a model (8 steps, no UI code)

1. Implement its backend adapter using the existing provider-neutral request/status/health/delivery contracts; keep credentials, remote schemas and hosted model ids inside the adapter boundary.
2. Register/wire that adapter in the backend composition/dispatch boundary. Keep provider-specific transport inside the adapter; do not add renderer branches.
3. Add a provider/`TargetSpec` catalog entry in `generation/registry.py` with stable ids, output/admission/health policy and supported typed controls/media limits.
4. Supply provider presentation and target descriptors, control labels/summaries, honest capability flags, cost/ETA and cancellation policy. For a new ordinary model use `controls`, `catalog`, `versioned`; do not reuse historical bindings merely because a model resembles an old one.
5. Add adapter/catalog tests for input validation, health, frozen request identity, cancellation policy, public projections and delivery; retain existing snapshot-byte guards.
6. Build with `node tools/build.cjs`, then `node tools/build.cjs --check`. Exercise `catalog-only-model`, `model-agnostic` and `submit-equivalence` with the generated plugin path.
7. Run full `bash checks/run-bundle-parity.sh`; refresh `scripts/verify-baseline.py --refresh`, run the full backend suite and verify the repository baseline. Commit the baseline last.
8. Install only with artist authorization, then perform the explicitly authorized real model take as a separate live acceptance gate. Harness tests alone are not an installed inference claim.

## Proofs

- `checks/submit-equivalence.cjs`: deterministic mounted old renderer **and its original catalog** from `fdf12bc`, versus current renderer/catalog; complete `/submit` body bytes and visible controls/media/features for four FLUX modes, H3 sampling and Wan references. Feeding the old renderer the enriched catalog would corrupt its fallback-label comparison.
- `checks/catalog-only-model.cjs`: unseen provider/target supplied only as catalog data; controls/defaults/ranges, media role, keyframe editor, cost/ETA and owned-job cancellation.
- `checks/model-agnostic.cjs`: parsed source-token guard plus mutation probes, no model-copy allowlist.
- `tests/backend/test_catalog_descriptors.py`: additive public metadata, unchanged execution capabilities, immutable/fresh projection and directed media roles.
- `checks/run-bundle-parity.sh`: runs each selected check once against `plugin.js`; `node tools/build.cjs --check` proves the bundle matches the sources. The three Stage 3 proofs are part of the default inventory.

No install, live upload or real generation is part of this Stage 3 verification run.
