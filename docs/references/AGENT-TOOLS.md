# Film Suite agent tools

## Contract

The `film-suite` Python plugin registers the `filmsuite` toolset through
`ctx.register_tool(..., is_async=True)`. Existing `continuo_image` and
`continuo_music` pane/analysis toolsets keep their names and behavior. Enable
the plugin and the desired toolset through Hermes' plugin/toolset settings;
no Hermes core edits or alternate provider implementation are required.

`backend/film-suite/agent_tools.py` owns the explicit route map. Each handler
performs an **in-process ASGI request to the existing backend route**. The body
is the tool arguments without reconstruction; GET arguments become query
parameters. Body schemas are generated from the route's Pydantic request
model, including aliases, bounds and nested definitions. Request validation,
root confinement, ownership, revision checks, idempotency, provider allowlists,
health gates and finite service errors therefore remain the UI's own guards.
The adapter never substitutes a provider implementation or a generation ledger.

Registration imports no backend. Hermes gives a plugin's import and `register()` one deadline (10 seconds by default)
and drops every tool of a plugin that passes it, and the backend takes seconds to import. So the body schemas are
generated ahead into `dashboard/routes/agent_tool_schemas.v1.json`: after a change to a route tool or to the request
model of its route run `python scripts/build-tool-schemas.py` and commit the file (`--check` only compares;
`tests/backend/test_register_without_backend.py` fails while it is behind). The backend loads on the first call that
needs it (every route tool), unless the dashboard has mounted it already, or on a thread of its own when a restart left
a local video take to resume (`generation/open_takes.py`). A backend that cannot load no longer keeps the plugin from
loading: each call then answers `agent_backend_unavailable`, and Hermes' log names the error and its place.

New video requests require `studio.generation-request/1`, a catalog provider
and target, and a stable `client_request_id`; the agent cannot fall through to
the legacy mode-only submission shortcut. Image submit requires an explicit
catalog `render_spec`. Catalog IDs and declared controls/media roles are data,
not model names or fixed roles in tool code. GMI's existing adapter still permits
only `wan3.0-video`; the tool does not broaden it.

Results are JSON strings:

```json
{"ok":true,"http_status":200,"data":{"state":"queued"}}
```

`data` is the backend response, unchanged. `ok` means that the call was accepted
without an HTTP/service failure, **not** that generation finished or a renderer
changed. Failed/moderated/quarantined job receipts and credit refusal return
`ok:false`, including HTTP-200 refusals. Examine `data` for terminal job state,
reason codes, `reason_detail`, revision and publication identity. Adapter faults
have a finite `error.code`; exception text, tokens and requests are not echoed.
Retry an uncertain submit only with its original operation/request ID.

## Tool list

All paths are relative to `/api/plugins/film-suite`; arguments are the route's
request JSON directly (not `{body: ...}`). GET tools use query arguments.

| Tool | Method | Existing route | Purpose / boundary |
| --- | --- | --- | --- |
| `continuo_projects_list` | GET | `/projects/recent` | List recent Film Suite projects. |
| `continuo_project_create` | POST | `/projects/create` | Create a project in an artist-selected directory; never choose or approve folders on their behalf. |
| `continuo_project_open` | POST | `/projects/open` | Open an artist-selected project directory. |
| `continuo_project_open_recent` | POST | `/projects/open-recent` | Open a project by its exact ID from the recent list. |
| `continuo_project_state` | POST | `/projects/state` | Read durable Shoot state, including media, controls, queue and takes. |
| `continuo_project_state_write` | PUT | `/projects/state` | Save complete Shoot state with expected_revision; preserve unrelated fields. Use for non-generating media selection/import and removal of held queue entries; never grant folder access or auto-drain a queue. |
| `continuo_models_catalog` | POST | `/models/catalog` | List model families, files, operations, controls, presets, media roles, limits and availability. check_classes=false skips the live class probe. |
| `continuo_targets_catalog` | GET | `/generation/catalog` | List provider/target IDs with capability-declared controls and input media roles. Copy IDs and controls, never infer model-specific defaults. |
| `continuo_target_health` | POST | `/generation/health` | Check a catalog target's readiness without generation. |
| `continuo_controls` | POST | `/generation/controls` | Read the control catalog studio.controls/1 per page/mode/target: every value's range or options, default, modes, dependencies, off-reason, the graph input it binds (measured from the compile) and the route field and tool argument that set it, or unreachable; plus the artist's workflows compared value by value. Read-only. |
| `continuo_video_submit` | POST | `/submit` | Submit one explicitly authorized video request using provider_id/target_id from the catalog and its controls/media roles in args. Use studio.generation-request/1 with a stable client_request_id; retries keep the same ID. Approved roots must be artist-approved. Credit/health errors are not success. |
| `continuo_video_poll` | POST | `/poll` | Poll one video job; may collect its output. Set expected_project_id explicitly (null for scratch); pending is not finished. |
| `continuo_video_cancel` | POST | `/cancel` | Cancel one explicitly authorized owned job; unsupported cancellation is returned unchanged. |
| `continuo_jobs_list` | POST | `/jobs/list` | List image/video jobs in one owner scope and its project's Deliver render jobs (module export: number, state, label, progress, reason; the rows of continuo_timeline_export_queue, whichever process started them; stop with continuo_timeline_export_cancel, render again with continuo_timeline_export_queue action again); the route may collect already-finished image results, never submit new work. |
| `continuo_media_list` | POST | `/media/list` | Browse media in artist-approved roots; does not approve directories or import files. |
| `continuo_media_feed` | POST | `/media/feed` | List scope-owned finished takes and pictures with their provenance and Keep status. |
| `continuo_media_probe` | POST | `/media/probe` | Inspect a local file under artist-approved roots before using it; no generation. |
| `continuo_media_prepare` | POST | `/media/prepare` | Prepare approved local media with the same validation as Shoot. |
| `continuo_media_trim` | POST | `/media/trim` | Derive a trimmed media file; preserve the original and lineage. |
| `continuo_media_frame` | POST | `/media/frame` | Extract a frame from approved local media; preserve the original. |
| `continuo_recipe_read` | POST | `/recipe/read` | Read a media file's recorded generation settings under approved roots. |
| `continuo_image_sources` | POST | `/image/sources/catalog` | List saved Image source contexts available to the project adoption flow. |
| `continuo_image_builder_catalog` | POST | `/projects/image-producer/catalog` | Read the UI's builder options and render-spec controls; models_catalog is the model capability authority. |
| `continuo_image_model_files` | POST | `/projects/image-producer/model-files` | List every model file the image engine can load per Krea 2 role (diffusion model, text encoder, VAE); catalog files are tagged. refresh=true re-reads the engine. |
| `continuo_image_loras` | POST | `/projects/image-producer/loras` | List every LoRA the image engine can load plus the builder catalog's, with trigger words, base model and Civitai state from local metadata. refresh=true re-reads the engine. |
| `continuo_image_lora_thumbs` | POST | `/projects/image-producer/lora-thumbs` | Read small preview pictures (data URLs) for up to 60 listed LoRA names. |
| `continuo_image_lora_info` | POST | `/projects/image-producer/lora-info` | Read one listed LoRA's detail (trigger words, base model, description, example pictures and prompts, Civitai link). fetch=true asks Civitai once by the file's SHA256 and caches the answer; only on the artist's request. |
| `continuo_image_contexts` | POST | `/projects/image-producer/contexts` | List kept pictures and context/work/revision IDs in the owner scope. |
| `continuo_image_submit` | POST | `/projects/image-producer/submit` | Submit one explicitly authorized image operation with a stable operation_id and catalog render_spec. Retry the same operation ID, never replace it after an uncertain result. |
| `continuo_image_picture` | POST | `/projects/image-producer/picture` | Read hash-verified bytes and metadata for an owned published picture; never substitute an arbitrary file. |
| `continuo_image_poll` | POST | `/projects/image-producer/status` | Poll/collect one owned image job; published is the durable result. |
| `continuo_image_cancel` | POST | `/projects/image-producer/cancel` | Stop one explicitly authorized owned image job that is still waiting or running; a finished job is returned unchanged. |
| `continuo_image_workflow_health` | POST | `/projects/image-producer/workflow-health` | Check whether a catalog Image target can run these controls and reference roles, without generating. |
| `continuo_image_workflow_submit` | POST | `/projects/image-producer/workflow-submit` | Submit one explicitly authorized catalog Image operation (create or edit) with descriptor controls and owned role-tagged references; stable operation_id. |
| `continuo_image_keep` | POST | `/projects/image-producer/keep` | Keep a finished owned picture under an artist-chosen name; quality judgments belong to the artist. |
| `continuo_image_import` | POST | `/projects/image-producer/import` | Make a picture the artist chose (a file under an artist-approved root, or pasted bytes) an owned published picture: PNG, JPEG, WebP or TIFF; the same bytes give the same job. A file the artist named in chat that lies outside: copy it into the project's media folder (project_folder/media, approved by default) and import it from there. Never pick files the artist did not name or approve folders on the artist's behalf. Does not generate. |
| `continuo_use_in_shoot` | POST | `/projects/image-producer/stage-opening-frame` | Prepare an owned picture for Use in Shoot. Returns a hash-verified path, not a fixed role or an applied UI selection; choose a catalog role in Shoot state or submission args. Does not generate. |
| `continuo_image_preview` | POST | `/image/preview` | Read one image job's current preview. |
| `continuo_image_preview_live` | GET | `/image/preview/live` | Read live sampling progress and preview of an owned image job. |
| `continuo_image_steps` | GET | `/image/steps` | Read persisted sampling history or an owned step frame. |
| `continuo_image_mask` | POST | `/image/mask-job` | Perform an explicitly authorized catalog mask operation using the same Image service. |
| `continuo_image_edit` | POST | `/image/edit` | Submit an explicitly authorized edit with catalog target, media roles and controls. Source ownership, mask and backend readiness guards still apply. |
| `continuo_image_edit_poll` | GET | `/image/edit/status` | Poll one owned image edit. |
| `continuo_image_edit_result` | GET | `/image/edit/result` | Read an owned edit result after completion. With composite "1" the answer holds composite (the whole picture with the edit pasted back: what the artist sees, not the work crop that the published job holds), patch, crop and proof (unmasked_identical, changed_outside_mask, changed_pixels, changed_bbox); variant picks the result, 0 first. |
| `continuo_image_edit_capabilities` | GET | `/image/edit/capabilities` | Read currently wired editing operations and per-family capabilities; do not promise unwired operations. |
| `continuo_film_image_inspect` | POST | `/projects/film-image/inspect` | Inspect a saved Film image binding in an opened project. |
| `continuo_film_image_preview` | POST | `/projects/film-image/preview` | Preview import of a kept picture into Film. Requires the existing verified host caller; never forge authentication or preview tokens. |
| `continuo_film_image_preview_cancel` | POST | `/projects/film-image/preview/cancel` | Withdraw a Film import preview using its exact original authority. |
| `continuo_film_image_prepare` | POST | `/projects/film-image/prepare` | Prepare a previewed picture import into Film using the original authority and revision. |
| `continuo_film_image_execute` | POST | `/projects/film-image/execute` | Execute a prepared picture import into Film; requires verified host caller and exact prepared operation, not invented IDs. |
| `continuo_film_image_status` | POST | `/projects/film-image/status` | Read the prepared/accepted Film image import operation. |
| `continuo_music_peaks` | POST | `/music/peaks` | Read waveform peaks for an approved music file. |
| `continuo_music_analysis` | POST | `/music/analyze` | Read or compute music analysis for an approved audio file through the UI service. |
| `continuo_music_evidence_import` | POST | `/music/evidence/import-v6` | Import already-cached music evidence; does not generate audio. |
| `continuo_music_evidence_read` | POST | `/music/evidence/read` | Read cached immutable music analysis by track/evidence hashes. |
| `continuo_music_interpretation_read` | POST | `/music/interpretation/read` | Read authored music timing/interpretation in the requested project scope. |
| `continuo_music_interpretation_write` | PUT | `/music/interpretation` | Write authored timing using expected_revision; preserve analysis evidence. |
| `continuo_music_map` | POST | `/music/map/resolve` | Read the resolved music map from evidence and project interpretation. |
| `continuo_music_map_preview` | POST | `/music/map/preview` | Preview a timing interpretation without overwriting it. |
| `continuo_music_waveform` | POST | `/music/waveform` | Read cached waveform evidence. |
| `continuo_styles_search` | POST | `/styles/search` | Search the style boards by words. |
| `continuo_styles_detail` | POST | `/styles/detail` | Read one board's style-only text; applying it changes only the style part of an Image prompt. |
| `continuo_styles_thumbs` | POST | `/styles/thumbs` | Read preview thumbnails for up to 60 boards (allowlisted host, then local cache). |
| `continuo_style_categories_read` | POST | `/styles/categories/read` | Read the artist's per-project style categories with their revision. |
| `continuo_style_categories_write` | POST | `/styles/categories/write` | Save the complete category list with expected_revision; only when the artist asks. |

## Examples (tool-call argument objects, not executed generations)

Read-only discovery:

```text
continuo_projects_list({})
continuo_models_catalog({"check_classes": false})
continuo_targets_catalog({})
continuo_image_edit_capabilities({})
```

Copy the exact project ID from `projects_list`, then open it:

```json
{"project_id":"prj_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
```

Pass that object to `continuo_project_open_recent`. The ID above is an
illustrative shape, not a known project. Follow with `continuo_project_state`
using `{"project_ref":{"project_id":"<the returned exact project id>"}}`.
Never repair, normalize or invent identifiers returned by another call.

For an **explicitly authorized** video, pass this shape to
`continuo_video_submit`; replace every placeholder with discovery/user data:

```json
{
  "schema":"studio.generation-request/1",
  "provider_id":"<catalog provider_id>",
  "target_id":"<catalog target_id>",
  "client_request_id":"<one stable id for this artist-authorized submission>",
  "args":{"prompt":"Literal artist prompt; all other controls and media roles come from the selected target"},
  "save_to":"<artist-selected output directory>",
  "requested_basename":"take.mp4",
  "approved_roots":["<already artist-approved root>"],
  "project_id":null,
  "project_ref":null
}
```

Use explicit null scope for scratch. For a project, supply both `project_id`
and `project_ref.project_id` with the same returned ID. Populate `args` only
with the selected target's declared controls and media inputs. Health, duration,
mode and role requirements depend on that target; this is not a universal model
request template. Poll/cancel by backend-owned job ID, not provider prompt ID:

```text
continuo_video_poll({"id":"<returned job id>","expected_project_id":null})
continuo_video_cancel({"id":"<returned job id>","expected_project_id":null})
```

Image example shape for `continuo_image_submit`:

```json
{
  "schema":"studio.image-producer-operation/1",
  "kind":"image_producer_submit",
  "owner_scope":"film_owner:scratch",
  "operation_id":"imgop_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "prompt":"Literal artist prompt",
  "seed":42,
  "width":1024,
  "height":1024,
  "render_spec":{"<fields from the chosen catalog render-spec schema>":"<values>"}
}
```

This is illustrative, not runnable: obtain the **complete** supported
`render_spec` from model/builder discovery, with matching seed/width/height and
batch request index. Use a fresh correctly formatted operation ID once, then
reuse it on retries. Use a saved context/work/revision basis only as a complete
triple. The service, not this adapter, decides which catalog operations are wired.

Poll, Keep and Use-in-Shoot share the original owner scope and published job ID:

```text
continuo_image_poll({"schema":"studio.image-producer-operation/1","kind":"image_producer_status","owner_scope":"film_owner:scratch","image_producer_job_id":"<returned imgjob id>"})
continuo_image_keep({"schema":"studio.image-producer-operation/1","kind":"image_producer_keep","owner_scope":"film_owner:scratch","image_producer_job_id":"<published imgjob id>","name":"Artist-chosen name"})
continuo_use_in_shoot({"schema":"studio.image-producer-operation/1","kind":"image_producer_stage_opening_frame","owner_scope":"film_owner:scratch","image_producer_job_id":"<published imgjob id>"})
```

Use-in-Shoot returns a hash-verified staged path. It does **not** force an opening
frame role, apply a renderer draft, or generate. Select a role allowed by the
current target when using that path in Shoot state or a later authorized submit.
For live pane selection read `continuo_image_state` / `continuo_music_state`
and use their existing acknowledged action tools; do not equate a backend state
write with a mounted renderer acknowledgement.

## Import and discard semantics — existing backend boundaries

- **Import a local media reference into a project:** browse/probe only under
  artist-approved roots, read the complete `continuo_project_state`, modify
  the appropriate existing reference field(s), then call
  `continuo_project_state_write` with the exact `project_ref`, read revision
  as `expected_revision`, and complete `state`. Read back the state afterwards.
  This is reference selection, not a copy-based Media Pool importer. Preserve
  all unrelated fields, literal prompts, queues, target identities and sequence.
- **Import a kept picture into Film:** use the existing
  `continuo_film_image_preview` → `prepare` → `execute` → `status` flow. Carry
  the exact source IDs, snapshot hash, target scope, operation intent, preview
  token, issued time and revision from one step to the next. No reconstructed
  token/identity or silent revision retry is allowed.
- **Discard a held Shoot queue item:** read state, remove only the requested
  `heldQueue` record, revisioned state-write, read back. No resubmission,
  cancellation of other jobs or deletion of paid output files is implied.
- **Delete a take:** one service for the artist and Hermes. The artist uses
  the right click on a take in the Video take strip or on a generated take in
  Media (Delete...). Hermes uses `continuo_suite_action` `delete_take
  {take_id}`: the open page shows the same confirmation (its own files, where
  the take is used, what stops it) and the artist confirms or cancels there.
  The answer is that decision: `ok` with `applied.outcome` `deleted` (with
  `applied.left`, files left in place, and `applied.notes`, the sentence for a
  file that is gone although its trash answered otherwise, as the confirmation
  shows them), `cancelled`, or a refusal with its reason (`take_in_cut`,
  `take_running`, `no_recycle_bin`, ...), answered at once when the
  confirmation can only show it; `pending` (`awaiting_artist`) while the
  artist has not decided; `suite_window_unavailable` without a connected page.
  The confirmation calls `POST /takes/delete`, which moves the take's own
  files to the trash of the computer they are on (the take file first; when it
  cannot go, nothing changes; never a delete) and then records the take as
  removed; it refuses a direct agent call (`artist_decision`). A take that
  plays at a place of a cut is refused; one that is only another take of a
  place (Swap take) can be deleted, stays listed there as deleted and can no
  longer be selected (`continuo_timeline_apply` refuses swapping it in, as the
  page does). Afterwards the existing reads (`continuo_jobs_list`, the Media
  feed, Cut) leave the take out; the ledger row stays.
- **Unkeep/delete a picture:** no backend/UI service exists on this baseline.
  Do not fake this with ledger/file deletion or claim support. Keep exists;
  the Media UI explicitly says unkeeping is not available yet.

The project-state route also enforces the metadata's approved-root snapshot;
state-write is not a folder-approval escape hatch. No agent tool exposes
`PUT /projects/metadata`. Folder approval and quality judgments remain human.

## Verified caller boundary for Film adoption

Film preview/prepare/execute/status require the existing verified Hosted or
Desktop caller principal. The adapter may reuse an **already-loaded**, loopback,
non-OAuth Hermes Desktop `web_server.app` mounted to the **same backend module**
and its operator-minted session token
through ASGI; the actual host middleware and caller resolver still authenticate
the request. It does not start/import the host, mint credentials, synthesize a
Session, accept caller identity from tool JSON, or bypass the resolver.

CLI-only, isolated-host, or remote/OAuth contexts without that verified app
fail closed with the existing `caller_identity_unavailable` boundary. The
in-process route wrappers are not a new remote authentication mechanism. Live
Desktop adoption and renderer synchronization are checked on a real install;
fixture proof is not a claim of live UI acceptance.

## Route coverage and verification

The parity test accounts for every mounted route: each agent route mapping must
exist with its exact method. Explicit exclusions are renderer-only state publish,
action-consume and acknowledgement endpoints (existing pane tools are the agent
entry points), binary thumbnail/poster responses, legacy provider health,
internal recipe stamp/backfill, and artist-owned project metadata/root approval.
Do not expose renderer acknowledgement endpoints: an agent cannot acknowledge
its own action on behalf of the artist's window.

`tests/backend/test_agent_route_tools.py` covers registration, schemas,
per-tool fixture dispatch, exact literal/nested control and role preservation,
errors/pending, mounted-route parity, revisioned project reference persistence,
backend reuse, authenticated Desktop dispatch and fail-closed caller identity.
`tests/backend/test_agent_tool_safety.py` uses the existing fake GMI transport
with real path/ledger/services to exercise credit refusal, idempotent replay,
Wan-only controls, invalid targets/roots and blocked legacy submission. No test
performs a live generation. Existing pane-tool compatibility assertions remain.

Run with scratch-only `HERMES_HOME` **and** `LOCALAPPDATA`, explicit
`HERMES_AGENT_ROOT`, and the supplied Hermes Python interpreter:

```text
python -m pytest tests/backend/test_agent_route_tools.py tests/backend/test_agent_tool_safety.py -q
python -m pytest tests/backend -q --ignore=tests/backend/test_baseline_import.py
```

`scripts/verify-baseline.py --refresh` adopts the plugin-root tool module as the explicit `agent_route_tools`
source; otherwise the installer's source-only root copy would omit it. A scratch-only refresh fixture verifies this
packaging contract without changing the checked-in baseline.
