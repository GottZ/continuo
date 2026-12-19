"""F5 routes remain exact plus two declared generic Image routes; AST stays frozen."""
from pathlib import Path
import ast
import hashlib
import json
from unittest import mock

from tests.backend.helpers import load_repository_plugin_api, repository_root, run_async


def test_route_surface_matches_c599f7f():
    """The frozen F5 surface is exact; later packages add exactly the pinned routes below."""
    api = load_repository_plugin_api()
    expected = json.loads(Path(__file__).with_name('route_surface_c599f7f.json').read_text(encoding='utf-8'))
    actual = sorted([method, route.path] for route in api.router.routes for method in route.methods)
    additions = [
        # Lane w38-sdk run 4: verified Desktop cold-start bootstrap.
        ['POST', '/projects/image-producer/session'],
        ['POST', '/projects/image-producer/workflow-health'], ['POST', '/projects/image-producer/workflow-submit'],
        ['POST', '/styles/categories/read'], ['POST', '/styles/categories/write'],
        ['POST', '/styles/detail'], ['POST', '/styles/search'], ['POST', '/styles/thumbs'],
        # WP1 job truth: Generate's Stop.
        ['POST', '/projects/image-producer/cancel'],
        # WP6 M2: the live model file list per role.
        ['POST', '/projects/image-producer/model-files'],
        # WP7: the LoRA library (list, preview pictures, detail + Civitai).
        ['POST', '/projects/image-producer/loras'], ['POST', '/projects/image-producer/lora-thumbs'],
        ['POST', '/projects/image-producer/lora-info'],
        # Weg A1 push events: confirms event mode and broadcasts ``hello``.
        ['POST', '/events/ping'],
        # Agent view_edit: the renderer hands over the shown Edit picture.
        ['POST', '/image/bridge/view'],
        # AI masks K20: which AI kinds the engine can run (read-only object_info).
        ['GET', '/image/mask-capabilities'],
        # Picture as version: a picture the Suite composed (Accept as version, Expand) is published.
        ['POST', '/image/compose'],
        # Relight stage 1: the MoGe-2 normal map the live-light shader reads.
        ['POST', '/image/geometry-job'],
        # Import: a picture from disk or the clipboard becomes an owned published picture.
        ['POST', '/projects/image-producer/import'],
        # Media marks: rating, reject, clip keep and tags of results (many items per write).
        ['POST', '/media/marks/read'], ['POST', '/media/marks/write'],
        # Timeline T0 (lane fs-tl): the edit document, its verbs, history and used refs.
        ['POST', '/projects/timeline/read'], ['POST', '/projects/timeline/write'],
        ['POST', '/projects/timeline/apply'], ['POST', '/projects/timeline/revisions'],
        ['POST', '/projects/timeline/refs'],
        # Timeline export (lane fs-tlx): film / FCPXML / EDL job with status and cancel.
        ['POST', '/projects/timeline/export'], ['POST', '/projects/timeline/export/cancel'],
        ['POST', '/projects/timeline/export/status'],
        # Deliver sheet (lane fs-t3): Show in folder for a finished export job.
        ['POST', '/projects/timeline/export/reveal'],
        # Own footage (lane fs-t4): files of the approved folders become file:<sha256> cut sources.
        ['POST', '/projects/timeline/footage/add'],
        # Sound tracks (lane fs-a2): sound files of the approved folders become file:<sha256> sources.
        ['POST', '/projects/timeline/audio/add'],
        # Sound UI (lane fs-a3): waveform peaks + preview sound of one cut source (read-only).
        ['POST', '/projects/timeline/peaks'],
        # H3 sound (lane fs-h3aud): the read-only sound check Shoot and the agent share.
        ['POST', '/generation/sound/check'],
        # Media knows sound files (lane fs-msnd): the read-only waveform of one sound file / generated sound.
        ['POST', '/media/peaks'],
        # Script (lane script): the screenplay document studio.script/1, one route per hand action.
        ['POST', '/projects/script/read'], ['POST', '/projects/script/revisions'], ['POST', '/projects/script/scene/add'],
        ['POST', '/projects/script/scene/write'], ['POST', '/projects/script/scene/omit'], ['POST', '/projects/script/scene/delete'],
        ['POST', '/projects/script/move'], ['POST', '/projects/script/aside'], ['POST', '/projects/script/break/add'],
        ['POST', '/projects/script/break/rename'], ['POST', '/projects/script/break/remove'], ['POST', '/projects/script/card/place'],
        ['POST', '/projects/script/numbers'], ['POST', '/projects/script/title-page'], ['POST', '/projects/script/write'],
        ['POST', '/projects/script/import'], ['POST', '/projects/script/export'],
        # Image edits kept with the scope (lane img-persist): develop values + History per picture.
        ['POST', '/image/edits/read'], ['POST', '/image/edits/write'],
        # H3 continuation (lane fs-obvb): a take's sidecar facts, offers and lineage (read-only).
        ['POST', '/generation/take/lineage'],
        # Image output (lane w1-imgout): SeedVR2 upscale, picture export, restore by drop, catalog batch/LoRAs.
        ['POST', '/image/upscale'],
        ['GET', '/image/upscale/capabilities'],
        ['POST', '/image/export'],
        ['GET', '/image/export/options'],
        ['POST', '/image/recipe/read'],
        # Continuo frame (lane w1-frame): the Jobs popover's GPU line and the frame's page bridge.
        ['GET', '/system/gpu'], ['POST', '/suite/bridge/state'], ['POST', '/suite/bridge/actions'], ['POST', '/suite/bridge/ack'],
        # Song analysis only on trigger (lane fs-inout): open without analysing; analyse start / status / stop.
        ['POST', '/music/open'], ['POST', '/music/analyse/start'], ['POST', '/music/analyse/status'],
        ['POST', '/music/analyse/stop'],
        # Control layers (lane fs-ctrl): extract, job status/stop, list and the hand-off of one layer.
        ['POST', '/media/control/extract'], ['POST', '/media/control/status'], ['POST', '/media/control/stop'],
        ['POST', '/media/control/list'], ['POST', '/media/control/use'],
        # H3 freeze check (lane w1-h3): a finished take's stored act / hold_end verdict (read-only).
        ['POST', '/generation/take/freeze-check'],
        # H3 finishing (lane w1-h3): latent upscale + RIFE 48 fps on a finished take, a new linked take.
        ['POST', '/generation/take/finish'],
        # Video upscale (lane w23-vsr, VID-153): RelayVSR on a finished take (a new linked take) and its settings.
        ['POST', '/generation/take/upscale'], ['POST', '/generation/take/upscale/settings'],
        # Audio page, Create (lane fs-voice): voices, lines, speak a line x N, takes, loudness, add to cut.
        ['POST', '/voice/state/read'], ['POST', '/voice/state/write'], ['POST', '/voice/import'],
        ['POST', '/voice/transcribe'], ['POST', '/voice/targets'], ['POST', '/voice/generate'],
        ['POST', '/voice/takes'], ['POST', '/voice/take/set'], ['POST', '/voice/match'],
        ['POST', '/voice/take/sound'], ['POST', '/voice/take/to-cut'],
        # Deliver (lane w2-cutdel): check before render (offline / rate / VFR) and the render queue.
        ['POST', '/projects/timeline/export/check'], ['POST', '/projects/timeline/export/queue'],
        # H3 inspector controls (lane w2-h3ctl): options, live availability and render proof (read-only).
        ['POST', '/generation/h3/controls'],
        # Image Box (lane w2-imgbox): Find (a local detector proposes boxes) and the final prompt of a box edit.
        ['POST', '/image/box/find'], ['POST', '/image/box/prompt'],
        # Audio page stems (lane w3-audio): separate on the local engine (job start / status / stop), read, listen, add to Media.
        ['POST', '/audio/stems/start'], ['POST', '/audio/stems/status'], ['POST', '/audio/stems/stop'],
        ['POST', '/audio/stems/read'], ['POST', '/audio/stems/sound'], ['POST', '/audio/stems/to-media'],
        # Audio page effects: a saved VST3 chain by name on the local engine (job start / status / stop), the chain list
        # and readiness from the node pack's own route, read, listen (result or source for A/B), add to Media.
        ['POST', '/audio/effects/chains'], ['POST', '/audio/effects/read'], ['POST', '/audio/effects/start'],
        ['POST', '/audio/effects/status'], ['POST', '/audio/effects/stop'], ['POST', '/audio/effects/sound'],
        ['POST', '/audio/effects/to-media'],
        # Audio page effects, chain builder: the engine's plugins, one chain's stages, saving a chain by plugin names.
        ['POST', '/audio/effects/plugins'], ['POST', '/audio/effects/chain'], ['POST', '/audio/effects/chain/save'],
        ['POST', '/audio/effects/stage/knobs'],
        # Audio page takes (lane w4-audio): a recording as a take of a line.
        ['POST', '/voice/take/import'], ['POST', '/voice/take/words'], ['POST', '/voice/take/recut'],
        ['POST', '/voice/history/read'], ['POST', '/voice/history/add'],
        # Take A/B review (lane w5-review): comparisons, frame notes, decisions; file QC of a written movie (Deliver).
        ['POST', '/projects/review/start'], ['POST', '/projects/review/read'], ['POST', '/projects/review/note'],
        ['POST', '/projects/review/decide'], ['POST', '/projects/timeline/qc'],
        # Model sources (lane w5-backend item 5): read-only, what a workflow's model files need on this machine.
        ['GET', '/models/missing'],
        # Song map (lane w6-song): one clock, measured tracks (studio.song-map/1): job start / status, read.
        ['POST', '/music/song-map/start'], ['GET', '/music/song-map/status'], ['GET', '/music/song-map'],
        # Scene analysis (lane w6-scene): engine job + studio.scene-map/1 (agent tools continuo_scene_analyse / _read).
        ['POST', '/scene/analyse'], ['POST', '/scene/map'], ['GET', '/scene/map'],
        # Shot chain (lane w9-chain): video steps (studio.video-step/1) and their support check.
        ['GET', '/generation/video-steps'], ['POST', '/generation/video-step/support'],
        # Shot chain (lane w9-chain): the chain document studio.shot-chain/1 (list, read with status, apply verbs).
        ['POST', '/projects/chain/list'], ['POST', '/projects/chain/read'], ['POST', '/projects/chain/apply'],
        # Shot chain plan + shoot (lane w9-chain item 3).
        ['POST', '/projects/chain/plan'], ['POST', '/projects/chain/shoot'],
        # Camera transfer (lane w9-chain item 4): guide vs take kept on the take; the single-clip measure.
        ['POST', '/projects/chain/measure'], ['POST', '/scene/camera'],
        # Script History Undo/Restore (lane w10-script item 3).
        ['POST', '/projects/script/restore'],
        # Script page size US Letter / A4 (lane p5-scr, charter decision 4).
        ['POST', '/projects/script/page-size'],
        # Loose-work approved folders (lane p5-prj): the page-only writer of the server-side list (not a route tool).
        ['PUT', '/projects/loose/folders'],
        # Dismiss failed jobs (lane p5c-frm, frame decision 3): Dismiss / Clear failed; agent tool continuo_jobs_dismiss.
        ['POST', '/jobs/dismiss'],
        # Project output folder (lane p5c-frm, Project decision 2): Project settings only, refused for Hermes (not a tool).
        ['PUT', '/projects/settings/output'],
        # One naming rule (lane p6-name, Project decision 10 + 9): the template and the display name; agent tools
        # continuo_project_naming_write and continuo_project_rename.
        ['PUT', '/projects/settings/naming'], ['POST', '/projects/rename'],
        # Song IN-OUT stored per project (lane p12-aud item 3, AUD-010): read and write (clear = no start/end).
        ['POST', '/music/range/read'], ['POST', '/music/range'],
        # Use as reference… (lane p13-med item 3, MED-023): a name on media = one reference; agent tools
        # continuo_references_read and continuo_reference_use.
        ['POST', '/projects/references/read'], ['POST', '/projects/references/use'],
        # Hermes' changes under review in the sheet (lane w14-scr, SCR-071): read / accept; agent tool continuo_script_review.
        ['POST', '/projects/script/review'],
        # Local music generation (lane w16-mus, AUD-068/069/073): targets, generate, takes; agent tools continuo_music_gen_*.
        ['POST', '/music/gen/targets'], ['POST', '/music/gen/generate'], ['POST', '/music/gen/takes'],
        # Dependency readiness on a fresh machine (lane w19-g1fresh, BCK-007/AUD-050/IMG-100); agent tool continuo_dependencies.
        ['GET', '/dependencies'],
        # Use in Cut (lane w19-g7hermes, CUT-071): the Audio page's button as one route; agent tool continuo_use_in_cut.
        ['POST', '/projects/timeline/use-in-cut'],
        # Planning layer (lane w20-plan item 2): the shot record; agent tools continuo_shot_plan_read / _write.
        ['POST', '/projects/shot-plan/read'], ['POST', '/projects/shot-plan/write'],
        # Planning layer (lane w20-plan item 6): elements with versions; agent tools continuo_elements_read / _write.
        ['POST', '/projects/elements/read'], ['POST', '/projects/elements/write'],
        # Previz stage 1 (lane w20-plan2): one set per scene; agent tools continuo_previz_read/_write/_camera/_figure/_block_scene/_review.
        ['POST', '/projects/previz/read'], ['POST', '/projects/previz/write'], ['POST', '/projects/previz/camera'], ['POST', '/projects/previz/figure'],
        ['POST', '/projects/previz/block'], ['POST', '/projects/previz/review'], ['POST', '/projects/previz/clip'],
        # Sample film (lane w21-pkg, BCK-212): Start's Sample film tile; agent tool continuo_project_sample.
        ['POST', '/projects/sample/open'],
        # Subtitles (lane w23-subs, CUT-173/CUT-011): the cut's track ST1; agent tools continuo_subtitles_* (frame: renderer only).
        ['POST', '/projects/subtitles/read'], ['POST', '/projects/subtitles/apply'], ['POST', '/projects/subtitles/transcribe'],
        ['POST', '/projects/subtitles/transcribe/status'], ['POST', '/projects/subtitles/export'], ['POST', '/projects/subtitles/frame'],
        # Folder grants taken back (lane w41-safe, MED-102): the page reports the host's grants; page only.
        ['PUT', '/projects/folder-grants'],
        # Engine settings (lane w41-settings item 2, HER-091): one read and one write path for the settings page, the
        # automatic form and the agent tools continuo_settings_read / _write (Hermes' own writer).
        ['GET', '/settings'], ['PUT', '/settings'],
        # Test the connection (lane w41-settings item 3): an unsaved address asked for /system_stats; agent loopback only.
        ['POST', '/settings/test'],
        # Model choices (MOD-059): each model role of a target and the files that fit it, or why not; agent tool
        # continuo_model_choices. Read-only.
        ['POST', '/models/choices'],
        # Take length (VID-214): what a video target renders for a wanted length, from its own rules; agent tool
        # continuo_take_length. Read-only.
        ['POST', '/generation/take-length'],
        # Control catalog (GEM-245, lane l130-catalog): studio.controls/1, every control value of Video, Image, Audio and
        # Cut with its graph input, route field and tool argument; agent tool continuo_controls. Read-only.
        ['POST', '/generation/controls'],
        # Delete a take (the Video take strip, Media): what it would do, the artist's delete once the page moved the
        # take's files to the OS trash, and the removed ids of a scope. No agent tool: the artist's decision.
        ['POST', '/takes/delete/plan'], ['POST', '/takes/delete'], ['POST', '/takes/removed'],
        # Model downloads from the Image picker: what a family lacks and the downloads (read), start (a click on the page
        # only, never an agent call) and stop; ComfyUI on this computer gets the files from Continuo itself.
        ['GET', '/models/download'], ['POST', '/models/download/start'], ['POST', '/models/download/stop'],
    ]
    assert all(pair not in expected for pair in additions)
    assert actual == sorted(expected + additions)
    assert len(actual) == len({tuple(pair) for pair in actual})


def test_api_is_thin_area_composition():
    dashboard = repository_root() / 'backend/film-suite/dashboard'
    assert len((dashboard / 'plugin_api.py').read_text(encoding='utf-8').splitlines()) < 400
    for area in ('generation', 'projects', 'media', 'image', 'music', 'shared'):
        assert (dashboard / 'routes' / area / '__init__.py').is_file()
    for source in (dashboard / 'routes').rglob('*.py'):
        assert len(source.read_text(encoding='utf-8').splitlines()) <= 800, source
        assert b'\r\n' not in source.read_bytes(), source


def test_extracted_declarations_are_ast_identical_to_generic_image_admission():
    """Exact additive admission freeze, not an exemption from declaration identity.

    Keep all original HTTP routes and both new routes, with all 533 declarations
    frozen byte-for-AST, including the sent-prompt receipt and workflow policy.
    Historical Turbo/Raw body equivalence guards unchanged producer semantics.
    """
    dashboard = repository_root() / 'backend/film-suite/dashboard'
    facade = ast.parse((dashboard / 'plugin_api.py').read_text(encoding='utf-8'))
    declarations = []
    for statement in facade.body:
        if (isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call)
                and isinstance(statement.value.func, ast.Name)
                and statement.value.func.id == '_load_route_area'):
            relative = ast.literal_eval(statement.value.args[0])
            unit = ast.parse((dashboard / 'routes' / relative).read_text(encoding='utf-8'))
            # Lane w38-sdk run 4: preserve the existing frozen declarations exactly;
            # this renderer-only session route is pinned separately by the surface test.
            assert sum(isinstance(n, ast.AsyncFunctionDef) and n.name == 'image_producer_session' for n in unit.body) == (1 if relative == 'image/workflow_1.py' else 0)
            declarations.extend(node for node in unit.body if not (
                isinstance(node, ast.ImportFrom) and node.module == '__future__'
                or isinstance(node, ast.AsyncFunctionDef) and node.name == 'image_producer_session'
            ))
    def canonical_value(value):
        if isinstance(value, ast.AST):
            return [type(value).__name__, {
                name: canonical_value(field) for name, field in ast.iter_fields(value)
                if name != 'type_params' or field
            }]
        if isinstance(value, list):
            return [canonical_value(item) for item in value]
        if isinstance(value, bytes):
            return ['bytes', value.hex()]
        if value is Ellipsis:
            return ['ellipsis']
        return value
    canonical = json.dumps(canonical_value(ast.Module(body=declarations, type_ignores=[])), sort_keys=True)
    # WP1 job truth: +10 declarations (jobs/list reconcile, cancel route + request model).
    # WP6 M2: +9 (model-files route, request model, live-list cache/admission helpers).
    # WP7: +21 (LoRA library loader, 3 routes + request models, list/row/admission helpers);
    # producer submit also asks _image_lora_admit for non-catalog LoRAs.
    # Ledger perf: +2 (_image_scope_services, _image_window: /jobs/list reads the ledger once).
    # Weg A1 push events: +15 (shared/events_1.py: event helper load, image/Shoot
    # announce helpers + their bounded memo, /events/ping, start-up hello;
    # preview bootstrap: prompt->job map + on_change listener; lifecycle: /poll and
    # /cancel bodies moved unchanged into _poll_route/_cancel_route so the
    # receipt is announced in one place). Image routes call the announce helpers.
    # LoRA info fixes: _image_lora_row reads civitai_state() (a pre-v2 Civitai
    # record reads as not asked); count unchanged.
    # E6: the render-spec route reports lora_max from krea2_render_spec.LORA_MAX
    # instead of a literal 4; count unchanged.
    # Agent view_edit: +2 (ImageBridgeViewRequest, the /image/bridge/view route).
    # AI masks K20: +1 (the /image/mask-capabilities route).
    # Generative edit failures: +2 (_EDIT_FAILURE_TEXT and _edit_failure_text, a
    # readable sentence per failed variant); the engine check also names an
    # uninstalled edit workflow.
    # Fill/Remove split: the edit route passes the operation as the neutral mode
    # (Fill exact, Remove grown); count unchanged.
    # Generative Stop: a stopped variant reads "Stopped" (its state is the
    # reason, it carries no code); count unchanged.
    # Picture as version: +9 (_COMPOSE_B64_MAX, _COMPOSE_WAIT_SECONDS, _COMPOSE_DONE, _compose_revision_home,
    # _compose_module, ImageComposeRequest, _compose_same_pixels, _compose_check_png and the
    # /image/compose route that publishes a composed picture through a passthrough job).
    # Edit model choice (FLUX.3 Klein beside Qwen): +2 (_EDIT_FAMILY_MODULES, _edit_family_adapter);
    # the engine check loads the adapter of the requested target and skips a file role the
    # family has none of (Klein: no LoRA); the edit route passes the target id to it.
    # Outpaint: +1 (_edit_png_size); the edit request's mask is optional (Outpaint takes none), the
    # route puts the picture on the larger canvas and the result route rebuilds that canvas.
    # FLUX.2 Klein edit (the fast edit model): count unchanged, _EDIT_FAMILY_MODULES names its adapter;
    # a family without a prompt enhancer file skips that role in the engine check.
    # Relight stage 1: +6 (_load_geometry_jobs_module, _geometry_jobs_module, _IMAGE_GEOMETRY_JOBS,
    # _image_geometry_service, ImageGeometryJobRequest and the /image/geometry-job route on the
    # mask job machinery: one cached MoGe-2 normal map per picture). /image/edit takes an optional
    # Relight `base` (the live-lit picture the model renders from); same declaration count.
    # Lane generative: + _compose_has_alpha (/image/compose keeps a transparent picture's alpha);
    # /image/edit takes a base for every operation but Outpaint (the pixels below a layer).
    # Lane composite (A-02): Outpaint takes a base too - the shown frame (crop + visible layers) at
    # its own size, which the canvas extends; no new route, count unchanged.
    # Import (lane import, item 3): +2 (ImageImportRequest and the /projects/image-producer/import
    # route; decoding, snapshot and the ledger drive live in generation/image_import.py).
    # Media library (lane fs-media): +25. Feed view: _MEDIA_WINDOW, _image_media_window,
    # _video_media_window, _merge_media_mark, _media_time, _media_order_key, _media_matches,
    # _media_cursor, _media_after_cursor, _media_view (MediaFeedRequest gains kind/mark/
    # min_rating/include_rejected/query/sort/before; both ledger readers report their window).
    # Marks: _MEDIA_MARKS_SCHEMA, _MEDIA_MARK_ITEM, _MEDIA_MARKS_MAX, _MEDIA_MARKS_LOCK,
    # MediaMarkChange, MediaMarksReadRequest, MediaMarksWriteRequest, _media_marks_project,
    # _media_marks_scratch_file, _media_marks_read, _media_mark_apply, _media_marks_write,
    # _media_marks_failure and the /media/marks/read and /media/marks/write routes.
    # Timeline T0 (lane fs-tl): +18 (projects/timeline_1.py: `import copy`, _TIMELINE_LABEL_MAX,
    # five request models, _timeline_module/_timeline_error/_timeline_lookups/_timeline_sources/
    # _timeline_enrich/_timeline_current and the five routes /projects/timeline/read, /write,
    # /apply, /revisions, /refs over ProjectStore's timeline methods and dashboard/timeline).
    # Timeline export (lane fs-tlx): +12 (projects/timeline_export_1.py: package-name, wait-cap and
    # job-state constants, the lazy package loader, the job-service accessor, three request models,
    # the path-free answer helper and the export, status and cancel routes). Export kinds:
    # film | fcpxml | fcp7 | edl | otio (artist decision: as flexible as possible).
    # Integration fs/int (lanes merged onto the owner's 616): 616 + fs-media +25, fs-tl +18, fs-tlx +12 = 671.
    # Timeline wiring (fs-int): +4 (_timeline_music_file, _timeline_music_refs and _timeline_facts in
    # projects/timeline_1.py: the pinned song resolves to the Music cache's playback file and read/refs
    # carry stream_url; _timeline_export_bound_resolver in projects/timeline_export_1.py: an export
    # without named files resolves through the project's resolver). write/apply announce
    # timeline.changed; count 671 -> 675.
    # Export status (lane fs-tlx2, X1): the export answer passes the exporter's one verification
    # summary for every kind instead of copying FCPXML-only keys (otio/fcp7 raised KeyError and
    # reported "failed"); count unchanged 675, body of projects_timeline_export changed.
    # Deliver sheet (lane fs-t3): +4 in projects/timeline_export_1.py (TimelineExportRange: the IN-OUT
    # range; TimelineExportRevealRequest, _timeline_export_open_folder and the /export/reveal route:
    # Show in folder by job id); the export request gains range and folder; count 675 -> 679.
    # H3 DownloadDigest (lane fs-h3b0): +1 (shared/bootstrap_1.py module global _bounded_download_module;
    # _load_private_operations_module retains the bounded_download module it imported and
    # generation/bootstrap_1.py binds the Comfy client/provider to it, so DownloadDigest is one class
    # and mark_downloaded accepts real Comfy digests instead of output_invalid); count 675 -> 676.
    # H3 sampling v2 (lane fs-h3b0): +1 (generation/bootstrap_1.py _comfy_sampling_v2_profile cache);
    # _comfy_assets(target_id) serves minimax-h3-t2v or its versioned projection minimax-h3-t2v-sampling-v2
    # (workflow_manifest.project_sampling_v2, same pinned graph); managed submit, V4 poll and health pass
    # the request/row target id. Unknown ids still get v1 and are refused by the manifest-id check; count 676 -> 677.
    # H3 conditioning targets (lane fs-h3b3): +15. generation/bootstrap_1.py: _load_h3_conditioning_module,
    # _h3c_module, _h3m_module, _comfy_h3_profiles, _h3_media_upload, _comfy_static_health (health dispatch by
    # target); generation/managed_media_1.py: _h3_is_conditioning, _h3_prepare_request, _v4_identity_args,
    # _h3_prepare_fresh, _h3_upload_and_compile, _h3_facts_root, _h3_public_facts, _h3_is_take, _h3_measure_take.
    # _comfy_assets serves minimax-h3-frames-v1 / -references-v1 from their own pinned graphs; managed submit
    # pre-fits media before the ledger, uploads to ComfyUI temp/ after health and submits the compiled graph;
    # the V4 poll measures motion_activity once per published H3 take; receipts and /jobs/list carry the take
    # facts; /generation/health and submit use _comfy_static_health; count 677 -> 692.
    # Local take ids (lane fs-ids): +5. media/feed_1.py _shoot_take (one take by id with its file, either
    # contract: a Contract-4 row's file comes from its private operation record, re-verified) serves
    # /media/feed/poster and the timeline resolver's video_job; recipe_routes_1.py _v4_take_file and
    # _stamp_v4_take (/recipe/stamp of a V4 take writes only the sidecar of the file the backend
    # published for that job id, so a Downloads take needs no approved root). The poster and marks
    # patterns use generation/take_ids.py (32-hex or dashed), loaded by path through
    # _load_take_ids_module/_take_ids_module (not a generation package member: the loader's module
    # tree stays pinned by test_route_loader); count 692 -> 697.
    # H3 runtime policy (lane fs-pin): +3 in generation/managed_media_1.py. _h3_runtime_records (this
    # install's runtimes a published take passed, read for /generation/health and submit),
    # _h3_note_runtime (a fresh H3 take's runtime + runtime_tested go into its take facts after health)
    # and _h3_verify_runtime (the first published take on an untested runtime is checked: frames, fps,
    # audio, poster; passing records the runtime as tested). _comfy_static_health passes the records and
    # the provider's runtime_policy; _receipt_from_job adds reason_text to a failed take on an untested
    # runtime ("<reason>. Engine version <v> is not tested with this model yet."). No route and no agent
    # tool added; count 697 -> 700.
    # Own footage (lane fs-t4): +8 in the new projects/timeline_footage_1.py (_TIMELINE_FOOTAGE_MAX,
    # TimelineFootageAddRequest, _timeline_footage_index/_roots/_lookup/_public/_add and the route
    # /projects/timeline/footage/add: files of the approved folders become file:<sha256> sources);
    # _timeline_lookups in projects/timeline_1.py gains the footage lookup; count 679 -> 687.
    # Sound tracks A1-A3 (lane fs-a2): +9 in the new projects/timeline_audio_1.py (_TIMELINE_AUDIO_MAX,
    # TimelineAudioPlace, TimelineAudioAddRequest, _timeline_audio_index/_public/_register/_place/_add
    # and the route /projects/timeline/audio/add: sound files of the approved folders become
    # file:<sha256> sources, probed + loudness-measured once, Add to cut on A1-A3 in one revision);
    # +2 in projects/timeline_1.py (_timeline_sound_info, _timeline_rate_of: place_audio without
    # media_info gets it from the resolver; _timeline_enrich takes the current state); 687 -> 698.
    # The film export answer carries the manifest's audio block (loudness before/after, stems format);
    # count unchanged 698, body of projects_timeline_export changed.
    # Sound UI (lane fs-a3): +8 in the new projects/timeline_peaks_1.py (_TIMELINE_PEAKS_MAX_SECONDS,
    # _TIMELINE_PEAKS_SOUND_MAX_BYTES, TimelinePeaksRequest, _timeline_peaks_source/_decode/_flac,
    # _timeline_peaks and the read-only route /projects/timeline/peaks: waveform peaks of one cut
    # source and, for the preview mix, its sound as FLAC); 698 -> 706.
    # H3 sound (lane fs-h3aud): no declaration added or removed; one body changed. managed_submit_1.py
    # submit writes the compiled prompt_sent (the artist's prompt plus the <Audio N> role lines h3_conditioning
    # adds for reference audio) into the take facts instead of the raw prompt arg; without sound both are equal.
    # No other declaration changed; count stays 700 for that change.
    # H3 sound check (lane fs-h3aud): +6 in the new generation/h3_sound_1.py (loaded after managed_media_1.py):
    # _H3_SOUND_SCALARS, _H3_SOUND_KEYS, H3SoundCheckRequest, _H3_SOUND_WORDS (plain refusal texts), _h3_sound_problem and the read-only route
    # POST /generation/sound/check (agent tool continuo_h3_sound_check); count 700 -> 706.
    # H3 sound wording (lane fs-h3aud2): no declaration added or removed; two bodies changed. _h3_sound_problem
    # takes the measured total and says by how much it is over ("Voice and music are 4.4 s too long"), and
    # h3_sound_check passes it (the typed spans when validate_args refuses). Count stays 706.
    # Integration integrate/b (+ fs/tlpkg5, fs/h3aud-pkg): 731 + 6 (H3 sound check) = 737.
    # Media knows sound files (lane fs-msnd): +2 in shared/constants_1.py (the timeline core is loaded and
    # MEDIA_EXTENSIONS gains kind "audio" for footage.AUDIO_SUFFIXES: one suffix list for Media and
    # audio/add); +15 in the new media/sound_1.py (MEDIA_LIST_SOUND_PROBE_BUDGET_S/_MAX,
    # MEDIA_SOUND_HASH_MAX_BYTES, MEDIA_PEAKS_CACHE_MAX_ENTRIES, MEDIA_PEAKS_CACHE, _MEDIA_PEAKS_LOCK,
    # _MEDIA_SOUND_WORDS, MediaPeaksRequest, _media_sound_header/_facts/_cached/_fill, _media_peaks_of,
    # _media_peaks_source and the read-only route /media/peaks); +1 in media/feed_1.py
    # (_media_take_is_sound: a take whose file is a sound file is kind audio). Bodies changed:
    # _scan_media_roots (sound facts within their own budget, summary.sounds_unread), media_probe (a
    # sound file answers its sound facts), MediaFeedRequest.kind / _merge_media_mark / _media_view
    # (kind audio, kept, counts), _MEDIA_MARK_ITEM + MediaMarkChange (file:<sha256> ids); 737 -> 755.
    # msnd-5: _media_peaks_source reads a Contract-3 take's project from its frozen request (as the
    # resolver); body changed, count stays 755.
    # Script (lane script, item 2): +41 in the new projects/script_1.py (loaded after timeline_peaks_1.py):
    # _SCRIPT_PACKAGE_NAME, _script_module (dashboard/script loaded by path), _script_error (409 for
    # *_conflict), _script_view, 18 request models (read, revisions, the change base, place, one per verb,
    # title entry), _script_store, _script_place, _SCRIPT_LABELS, _script_change and the 15 routes
    # /projects/script/read, /revisions, /scene/add, /scene/write, /scene/omit, /scene/delete, /move,
    # /aside, /break/add, /break/rename, /break/remove, /card/place, /numbers, /title-page, /write; 755 -> 796.
    # Script interchange (lane script, item 3): +4 in projects/script_1.py (ScriptImportRequest,
    # ScriptExportRequest and the routes /projects/script/import and /export: Fountain and FDX in and out,
    # exports into <project>/exports/script/); _script_module also loads script/fdx.py; 796 -> 800.
    # Image edits kept with the scope (lane img-persist): +12 in the new image/edits_1.py
    # (_load_image_edits_store_module, _image_edits_store, ImageEditsReadRequest, ImageEditsWriteRequest,
    # _image_edits_scratch_folder, _image_edits_in_scope, _image_edits_read, _image_edits_write,
    # _IMAGE_EDITS_STATUS, _image_edits_failure and the routes /image/edits/read and /image/edits/write over
    # generation/image_edits_store.py: studio.image-edits/1, one file per picture with expected_revision,
    # a project's state/image-edits/ or the profile's private plugin data); 800 -> 812 (merged after lane script).
    # H3 continuation (lane fs-obvb): +3 in routes/generation/bootstrap_1.py (_h3x_module, _h3_mctx_module,
    # _h3x_profiles; _h3x_upload/_h3x_release are one assignment each: +2), +8 in managed_media_1.py
    # (_h3x_is_continuation, _h3x_prepare_request/_prepare_fresh/_stage_and_compile/_release_paths/
    # _release_after, _h3_collect_sidecar, _h3x_relative_update), +5 in the new generation/h3_lineage_1.py
    # (_H3_LINEAGE_LIMIT, _H3_LINEAGE_RELATIONS, H3TakeLineageRequest, _h3_lineage_entry and the read-only
    # route /generation/take/lineage). Bodies changed: V4_ROUTE_REASON_MESSAGES (no_sidecar, pair_broken),
    # _comfy_assets / _comfy_static_health (the three continuation targets), _v4_identity_args, _v4_submit_route
    # (continuation prepare / stage / compile), _h3_measure_take (relative motion), poll (staged copies are
    # released when the job is over), _v4_poll_route (the take's sidecar is kept beside it); 755 -> 773.
    # place_with_parent (lane fs-obvb): _timeline_enrich in projects/timeline_1.py also fills the take of a
    # place_with_parent op from the resolver; body changed, count stays 773. Merged after the script and img-persist lanes: 812 -> 830.
    # Image output (lane w1-imgout), item 1 Upscale: +8 in the new image/upscale_1.py (_UPSCALE_ENGINE_PROBE,
    # _UPSCALE_ENGINE_TTL_SECONDS, _upscale_module, ImageUpscaleRequest, _upscale_engine_health, _upscale_answer and the
    # routes /image/upscale and /image/upscale/capabilities over generation/image_upscale.py: the local SeedVR2 7B makes a
    # new published picture of the source's work); _job_render_spec answers None for an upscale (body changed); 812 -> 820.
    # Item 2 Export: +11 in the new image/export_1.py (_IMAGE_EXPORT_NAME_RE, _IMAGE_EXPORT_NEEDS_PROJECT, _image_export_module,
    # ImageExportSize, ImageExportRequest, ImageRecipeReadRequest, _image_export_parent, _image_export_write and the routes
    # /image/export, /image/export/options, /image/recipe/read over generation/image_export.py: PNG/JPEG/WebP/TIFF into
    # <project>/exports/images/ with the studio.image-recipe/1 in the file, read back from a dropped file); 820 -> 831.
    # Item 3 Batch and LoRAs for every catalog target: +2 in image/workflow_1.py (_image_workflow_run_module and
    # _image_workflow_loras: shape, the target's LoRA support, the live list and the family rule); ImageWorkflowSubmitRequest gains
    # batch and loras, ImageWorkflowHealthRequest loras, workflow-submit fans a batch out into N ledger jobs (seed + i) over
    # generation/image_workflow_run.py (bodies changed); 831 -> 833.
    # Continuo frame (lane w1-frame): +18 in the new shared/frame_1.py (loaded after media/sound_1.py):
    # _SUITE_BRIDGE_PATH/_SPEC + its guard, suite_bridge + its exec (routes/shared/suite_bridge.py by path),
    # _gpu_run and GET /system/gpu (nvidia-smi name,memory.used,memory.total; 3 s timeout, cached 2 s;
    # available=false without a GPU), _suite_bridge_store, _suite_bridge_error, SuiteBridgeValidationRoute,
    # suite_bridge_router, the 3 request models and the routes /suite/bridge/state|actions|ack (the page
    # bridge continuo_suite_state/_action read and act through), router.include_router; 812 -> 830.
    # Song analysis only on trigger (lane fs-inout): +15 in the new music/analysis_jobs_1.py (loaded after analysis_1.py):
    # _MUSIC_JOBS, _MUSIC_JOBS_LOCK, _MUSIC_JOBS_KEEP, MusicOpenRequest, MusicAnalyseStartRequest, MusicAnalyseJobRequest,
    # _music_proxy_peaks, _music_open_sync, the route /music/open (length, peaks and proxy without analysing; a stored
    # analysis of the same content hash is reused), _music_job_public, _music_job_run, _music_analyse_start_sync and the
    # routes /music/analyse/start, /status, /stop (a job with progress, stage and Stop; engine beat_this|librosa);
    # agent tools continuo_music_open / _analyse_start / _analyse_status / _analyse_stop; 755 -> 770.
    # Control layers (lane fs-ctrl): +23 in the new media/control_1.py (_CONTROL_PACKAGE_NAME, _CONTROL_SCHEMA,
    # _CONTROL_SOURCE_PATTERN, _CONTROL_ITEM_PATTERN, _CONTROL_SERVICE, _control_package/_extract/_service, the request
    # models ControlExtractRequest/ControlJobRequest/ControlListRequest/ControlUseRequest, _control_error/_store/_source/
    # _public_item/_failure/_job_answer and the routes /media/control/extract, /status, /stop, /list, /use). The work
    # lives in the new package dashboard/control (camera.py, extract.py), loaded on first use. No existing declaration
    # changed; 755 -> 778.
    # Dialogue ducking (lane fs-duck): +2 in the new projects/timeline_duck_1.py (_timeline_speech_cache_dir,
    # _timeline_duck_speech: auto_duck without speech gets the regions of every audible key-role source from
    # the local speech detector, cached per content sha256); _timeline_enrich in projects/timeline_1.py
    # routes auto_duck there (body changed). No new route; continuo_timeline_apply lists the new verbs.
    # 755 -> 757. TimelineExportRequest gains music_dry (audio/music-dry.wav: the music stem without the
    # volume automation) and projects_timeline_export passes it; bodies changed, count stays 757.
    # H3 freeze check (lane w1-h3): +1 in generation/h3_lineage_1.py (the read-only route
    # /generation/take/freeze-check, agent tool continuo_take_freeze_check). Body changed: _h3_measure_take
    # stores freeze_check (act + hold_end, fs-cam2 RESULT §3.5) once per published take; 830 -> 831.
    # H3 camera field (lane w1-h3): +1 in generation/managed_media_1.py (_h3_identity_with_camera: the normalized
    # camera and the server-compiled prompt join the durable identity only when camera is sent). Body changed:
    # _h3_prepare_request; 831 -> 832.
    # H3 finishing (lane w1-h3): +2 in routes/generation/bootstrap_1.py (_h3f_module, _h3f_profile), +7 in the new
    # generation/h3_finish_1.py (H3TakeFinishRequest, _h3f_is_finish, _h3f_source, _h3f_prepare_request,
    # _h3f_prepare_fresh, _h3f_stage_and_compile and the route /generation/take/finish, agent tool
    # continuo_take_finish). Bodies changed: _comfy_assets / _comfy_static_health (the pinned
    # minimax-h3-finish-v1 target), _v4_identity_args, _v4_submit_route (finish prepare / stage / compile, finish
    # take facts), _h3_verify_runtime (a finished take's own fps), _h3x_release_after (staged source released); 832 -> 841.
    # Audio page, Create (lane fs-voice): +61 in the new voice/voice_1.py (loaded last): the voice module
    # loader, state dir, request models, _voice_error/_project/_home, the take FIFO (_VOICE_QUEUE, one
    # worker thread, one active ledger row on connection local-voice), _voice_plan/_run_one/_generate,
    # _voice_takes/_take_set/_match/_take_sound/_to_cut and the 11 routes /voice/state/read|write,
    # /voice/import, /voice/transcribe, /voice/targets, /voice/generate, /voice/takes, /voice/take/set,
    # /voice/match, /voice/take/sound, /voice/take/to-cut (one agent tool each). Bodies changed in
    # generation/model_catalog_1.py: ModelCatalogRequest gains ``kinds`` (voice families only when asked)
    # and models_catalog passes it. 755 -> 816. Merged by the owner onto f9fda3e (after w1-h3): 920 -> 981.
    # Deliver (lane w2-cutdel): +1 in projects/timeline_export_1.py (TimelineExportLoudness: target_lufs /
    # ceiling_dbtp); TimelineExportRequest gains the master qualities prores_422hq / prores_4444 / dnxhr_hqx and
    # loudness, _timeline_export_package loads export_check, projects_timeline_export passes loudness, keys on
    # it, labels the job for the queue and answers result.master (bodies changed). +4 in the new
    # projects/timeline_deliver_1.py (TimelineExportCheckRequest, TimelineExportQueueRequest and the routes
    # /projects/timeline/export/check and /projects/timeline/export/queue, agent tools
    # continuo_timeline_export_check / continuo_timeline_export_queue). 981 -> 986.
    # H3 inspector controls (lane w2-h3ctl): +17 in the new generation/h3_controls_1.py (loaded last): _h3k_module,
    # H3ControlsRequest, _h3k_object_info, _h3k_lora_family, _h3k_admit (live classes + listed MiniMax H3 LoRAs before
    # the ledger), _h3k_fans_out, _h3k_take_basename, _H3K_PENDING(_MAX), _h3k_submit_batch (Generate x N: one durable
    # request per take, seed + i, the next take when the previous one ended), _H3K_ENDED, _h3k_previous_ended,
    # _read_client_row_by_job, _h3k_advance_after, _h3k_take_facts, _h3k_live_problems and the read-only route
    # /generation/h3/controls (agent tool continuo_h3_controls). Bodies changed: _h3_prepare_fresh (admission),
    # _v4_submit_route (count fan-out, control refusal, controls/batch take facts), poll (advances a waiting batch).
    # 981 -> 998.
    # Image Box (lane w2-imgbox): +9 in the new image/box_1.py (loaded last): _load_box_module, _box_find_module,
    # _IMAGE_BOX_FIND, _BOX_WAIT_MS_MAX, _image_box_selection (a box edit's selection: Box -> mask, or FLUX.3 Klein's
    # paste-back area), ImageBoxFindRequest, the route /image/box/find (SAM3 text detection, generation/image_box_find.py),
    # ImageBoxPromptRequest and the route /image/box/prompt (the final prompt without running). Bodies changed in
    # image/edit_1.py: _EDIT_FAMILY_MODULES names the box adapter, ImageEditRequest gains ``boxes``, image_edit_submit takes
    # its selection from the boxes, prepares with contract.neutral_for (FLUX.2 Klein Fill/Remove on the original crop)
    # and box_cover, and puts native boxes into the edit snapshot; _EDIT_FAILURE_TEXT is reflowed (same entries). 981 -> 990.
    # Script page Write (lane w2-script): no new declaration. Bodies changed in projects/script_1.py:
    # _script_change and projects_script_import announce script.changed (film_events.script_changed, the
    # touched scene ids from dashboard/script/ops.touched); ScriptExportRequest.format gains "pdf" and
    # projects_script_export writes it through dashboard/script/pdf.py (pages.py layout). Count stays 981.
    # Start screen counts (media/feed): +3 (_feed_project_is_recent, _image_feed_root, _image_feed_handoff):
    # a recent project not yet opened in this session reads its pictures through the root's read-only
    # owner view (read_project_media); _image_media_for_scope and image_producer_picture (the tile's cover) use them. 1012 -> 1015.
    # Audio page stems (lane w3-audio): +26 in the new audio/stems_1.py (loaded last): _audio_stems_load, _audio_stems_module,
    # _AUDIO_STEMS_JOBS/_LOCK/_KEEP, the request models AudioStemsRequest/JobRequest/SoundRequest/ToMediaRequest, _audio_stems_dir/
    # _error/_source, _sha256_file_hex, _audio_stems_public/_comfy/_health/_run/_start_sync/_sound_sync/_to_media_sync and the routes
    # /audio/stems/start, /status, /stop, /read, /sound, /to-media (one agent tool each). The work lives in the new
    # generation/audio_stems.py and the pinned graphs workflows/audio-stems-v1. No existing declaration changed; 1015 -> 1041.
    # Generate x N on its own (lane w3-gen): +6 in generation/h3_controls_1.py (_H3K_RUNNERS, _H3K_RUNNER_POLL_SECONDS,
    # _H3K_RUNNER_MAX_SECONDS, _h3k_start_runner, _h3k_active_take, _h3k_run_batch: one runner task per waiting batch
    # polls its active take like the page and submits the next take when it ended). Body changed: _h3k_submit_batch
    # starts the runner. 1015 -> 1021.
    # Box Move carries the object (lane w3-gen): +1 in image/box_1.py (_image_box_move: SAM3 object mask inside the
    # Move box, the object's own pixels placed at the target in the base the model sees, Remove at the source + Keep at
    # the landing box, paste-back only over the source and a narrow ring). Body changed: _image_box_selection routes a
    # native Move there. 1021 -> 1022.
    # Deliver page (lane w3-deliver): no new declaration. Bodies changed in projects/timeline_export_1.py:
    # TimelineExportRequest gains ``name`` (Deliver's Name field, 1..60 characters); projects_timeline_export
    # keys on it, passes it to export_package (folder and files <name>-<kind>-<date-time>/<name>.<ext>) and
    # labels the queue row with it. Count stays 1015.
    # Box Move second attempt (lane w4-move): +1 in image/box_1.py (_image_box_move_remove: the Move's Remove pass as
    # its own FLUX.3 Klein job on the original picture's crop, Remove at the source box + Keep boxes, pasted back
    # seam-free (move_blend) only over the object grown by two rings). Body changed: _image_box_move takes the single best SAM3
    # instance, prefills the object's place smoothly for the Remove pass (move_prefill), carries the object onto the
    # Remove result and makes the edit a ring (+ ground) pass. 1048 -> 1049.
    # Audio page takes (lane w4-audio item 2): +6 in the new audio/takes_1.py (loaded last): _VOICE_RECORDING_TARGET,
    # _VOICE_LOCAL_PROVIDER, VoiceTakeImportRequest, _voice_publish_take (a finished sound file in the line's folder ->
    # one published ledger row + recipe + the take in the voice state), _voice_take_import and the route
    # /voice/take/import (agent tool continuo_voice_take_import). No existing declaration changed; 1048 -> 1054.
    # Word timings per take (lane w4-audio item 3): +5 in audio/takes_1.py (_voice_takecut_module = voice/takecut.py,
    # VoiceTakeWordsRequest, _voice_take_file, _voice_take_words and the route /voice/take/words, agent tool
    # continuo_voice_take_words). Body changed in voice/voice_1.py: _voice_takes lists words, source, recut_of and
    # pauses of each take. 1054 -> 1059.
    # Re-cut pauses + History per project (lane w4-audio item 5): +12 in audio/takes_1.py (_VOICE_RECUT_TARGET,
    # _VOICE_HISTORY_MAX/_LOCK, VoiceTakeRecutRequest, VoiceHistoryAddRequest, _voice_history_path/_read/_add,
    # _voice_take_recut and the routes /voice/take/recut, /voice/history/read, /voice/history/add, one agent tool each).
    # Body changed: _voice_take_import adds a History line. 1059 -> 1071.
    # Box Limit as a hard mask (lane w4-image item 2): +2 in image/box_1.py (_image_box_limit, _image_box_limited);
    # the merge helper did not recount because w4-image left this file untouched. 1072 -> 1074.
    # Take A/B review (lane w5-review item 1): +16 in the new projects/review_1.py (_REVIEW_MODULE_NAME, _review_module,
    # _review_store, ReviewTake, ReviewStartRequest, ReviewReadRequest, ReviewNoteRequest, ReviewDecideRequest,
    # _review_error, _review_take_file, _review_project, _review_call and the routes /projects/review/start|read|note|decide,
    # one agent tool each). File QC (lane w5-review item 2): +8 in the new projects/timeline_qc_1.py (_QC_MODULE_NAME,
    # _QC_CACHE, _QC_CACHE_MAX, _qc_module, TimelineQcRequest, _qc_job_file, _qc_measure and the route /projects/timeline/qc,
    # agent tool continuo_timeline_qc). No existing declaration changed; 1074 -> 1098.
    # Box Move round 3 (lane w5-image item 2): bodies changed in image/box_1.py (_image_box_move asks SAM3 for the
    # occluders next to the object and records the generated pixels; _image_box_move_remove keeps the occluders and
    # keeps them out of the prefill).
    # No declaration added. 1074 -> 1074.
    # Shot pictures + legacy tag migration (lane w5-script item 2): +3 in projects/script_1.py (_LEGACY_SHOT_TAG_RE,
    # _SHOT_TAG_RE, _script_shot_marks); body changed: projects_script_read answers derived.shot_pictures, the scene
    # add/write requests take shots. No new route. 1074 -> 1077.
    # Job authors (lane w5-backend item 1): +11 in the new generation/job_authors_1.py (loaded last): the import
    # contextvars, _FILM_CALLER (agent_tools sets "hermes" around its in-process dispatch), _JOB_AUTHORS_MAX/_LOCK,
    # _film_caller, _job_authors_path/_connect/_note/_read/_note_shoot/_apply. Bodies changed: shared/events_1.py
    # _announce_image_jobs and _announce_shoot_job note a NEW job's author; generation/jobs_1.py jobs_list answers by. 1074 -> 1085.
    # shoot.changed (lane w5-backend item 2): no new declaration. Body changed in projects/state_1.py: projects_state_write
    # announces film_events.shoot_changed(project, _film_caller()) after a write landed (a refused write announces nothing).
    # Count stays 1085.
    # One recipe envelope (lane w5-backend item 3): +1 in generation/recipe_1.py (_STUDIO_RECIPE_PROVIDERS = comfyui-local,
    # local-voice). Body changed: _recipe_envelope sends both through _studio_recipe_envelope (recorded and re-cut voice takes get
    # studio.recipe/1 like every other take; no second format). 1085 -> 1086.
    # Exact bin counts (lane w5-backend item 4): +5 in media/feed_1.py (_MEDIA_IMPORT_TARGET_ID, _MEDIA_JOB_WINDOW, _media_item_bin,
    # _media_bin_jobs, _media_bin_counts): every feed item carries bin (kept | imported | rejected | None) and the feed answers
    # bin_counts over the whole window (running / failed from the job ledgers; failed = not sent again). Body changed: media_feed. 1086 -> 1091.
    # Model sources (lane w5-backend item 5): +8 in the new generation/model_sources_1.py (loaded last): _MODEL_SOURCES_PATH
    # (workflows/model-sources.json), _MODEL_HASH_LOCK, _model_sources, _models_root, _model_hash_cache_path, _model_file_sha256,
    # _models_missing and the route GET /models/missing (agent tool continuo_models_missing). No existing declaration changed. 1091 -> 1099.
    # Installed model sources (owner, w5 merge pass): +1 _HERE_MS; _MODEL_SOURCES_PATH now falls back to the installed
    # dashboard's workflows/ (the unit runs in plugin_api's namespace, so __file__ is dashboard/plugin_api.py). 1126 -> 1127.
    # Song map (lane w6-song item 3): +18 in the new music/song_map_1.py (loaded last): _song_map_load, _song_map_module,
    # _SONG_MAP_JOBS/_LOCK/_KEEP, SongMapStartRequest, _song_map_cache_dir/_lyrics/_stems/_grid/_public/_run/_start_sync/_read_sync,
    # _SONG_MAP_JOB_RE and the routes POST /music/song-map/start, GET /music/song-map/status, GET /music/song-map (agent tools
    # continuo_song_map_start / continuo_song_map_read). No existing declaration changed. 1127 -> 1145.
    # Scene analysis (lane w6-scene item 3): +19 in the new scene/scene_1.py (loaded last): _SCENE_ENGINE_NAME, _SCENE_JOBS,
    # _SCENE_JOBS_LOCK, _SCENE_JOBS_KEEP, _scene_engine, SceneAnalyseRequest, SceneMapRequest, _scene_error, _SceneError,
    # _scene_cache_dir, _scene_file, _scene_cached, _scene_job_run, _scene_analyse_sync, _scene_public, _scene_map_sync and the
    # routes POST /scene/analyse, POST /scene/map (agent tools continuo_scene_analyse / continuo_scene_read) and GET /scene/map
    # (the page's job poll). No existing declaration changed. 1127 -> 1146.
    # Move completion job (lane w6-move item 2, owner decision c): +1 _image_box_move_complete in image/box_1.py (the hidden part
    # and the ground under a moved object, FLUX.2 Klein's local Add path on a crop around the target box); body changed:
    # _image_box_move runs it between the Remove pass and the ring pass. No new route. 1127 -> 1128.
    # Move render round 1 fixes (lane w6-move item 3): body changed in image/box_1.py (_image_box_move_remove takes the ghost out with move_unghost); count unchanged 1128.
    # Lane w6-link: +13. generation/recipe_1.py (shot in the Image recipe, item 1): _IMAGE_SHOT_ID_RE, _IMAGE_JOB_ID_RE,
    # _IMAGE_RECIPE_PROVIDER, _image_job_recipes_dir, _image_job_recipe_write, _image_job_recipe_read, _image_job_shot,
    # _image_keep_assign_shot (Keep marks the kept picture shot:<id>). generation/model_sources_1.py (item 5,
    # extra_model_paths.yaml): _MODEL_FOLDER_ALIASES, _EXTRA_PATHS_MAX_BYTES, _extra_model_paths, _model_folder_roots,
    # _model_file_path. Bodies changed: image producer submit/status/keep and workflow-submit (optional shot_id in,
    # shot_id out), _models_root (FILM_SUITE_COMFY_ROOT), _models_missing. No new route. 1127 -> 1140.
    # One ComfyUI root (lane w7-rest item 3): no new declaration. Bodies changed: _MODEL_CATALOG_COMFY_ROOT in
    # generation/model_catalog_bootstrap_1.py is None (the catalog reads FILM_SUITE_COMFY_ROOT per request through
    # generation/comfy_root.py) and _models_root in generation/model_sources_1.py takes the root from the same helper.
    # Count stays 1178.
    # Agent timeline edits (lane w8-agent): +1 in projects/timeline_1.py, _TIMELINE_REASON_MAX. Bodies changed:
    # TimelineReadRequest (detail full|summary), TimelineWriteRequest (reason), TimelineApplyRequest (reason,
    # request_id), projects_timeline_read (summary via document.summary_of), projects_timeline_write (reason),
    # projects_timeline_apply (request_id: replay of a kept answer, request_id_reused; reason). No new route. 1178 -> 1179.
    # Video steps (lane w9-chain item 1): +8 in the new generation/video_steps_1.py (loaded last): _VIDEO_STEPS_NAME,
    # _video_steps_module, VideoStepSupportRequest, _video_steps_source, _video_steps_evidence, _video_step_support and the
    # routes GET /generation/video-steps, POST /generation/video-step/support (agent tools continuo_video_steps /
    # continuo_video_step_support). No existing declaration changed. 1179 -> 1187.
    # Shot chain document (lane w9-chain item 2): +27 in the new projects/chain_1.py (loaded last): the imports contextlib,
    # secrets, _CHAIN_LABEL_MAX, _CHAIN_DEFAULT_FPS, ChainListRequest, ChainReadRequest, ChainApplyRequest, _chain_doc,
    # _chain_error, _chain_project, _chain_roots, _chain_step_manifest, _chain_fps, _chain_sha256, _chain_json, _chain_env,
    # _chain_support_body, _chain_status, _chain_envelope, _chain_list_sync, _chain_read_sync, _chain_apply_sync,
    # _chain_replay, _chain_record_take and the routes /projects/chain/list|read|apply (agent tools continuo_chain_list /
    # _read / _apply). No existing declaration changed. 1187 -> 1214.
    # Shot chain plan + shoot (lane w9-chain item 3): +8 appended to projects/chain_1.py: ChainPlanRequest, ChainShootRequest,
    # _chain_submit_args, _chain_plan_sync, _chain_public_plan, _chain_submit (the /submit route in-process) and the routes
    # /projects/chain/plan, /projects/chain/shoot (agent tools continuo_chain_plan / _shoot). Bodies changed in the same new
    # file: _chain_env (a guide must lie inside the manifest's approved roots), _chain_record_take (planned chain, newest
    # revision). 1214 -> 1222.
    # Camera transfer (lane w9-chain item 4): +8 appended to scene/scene_1.py (_CAMERA_FLOW_NAME, _CAMERA_CACHE,
    # _CAMERA_CACHE_KEEP, _camera_flow, SceneCameraRequest, _camera_take_file, _camera_measure, _scene_camera_sync) and the
    # route /scene/camera (agent tool continuo_scene_camera); +3 appended to projects/chain_1.py (ChainMeasureRequest,
    # _chain_measure_sync) and the route /projects/chain/measure (agent tool continuo_chain_measure). No existing
    # declaration changed. 1222 -> 1234.
    # Real-run fix (lane w9-chain item 5): +2 in projects/chain_1.py (_CHAIN_PICTURES_FOLDER, _chain_picture_file): a mark's
    # picture is written once by content hash into <first approved folder>/Shot chain pictures/, because the local video
    # submit refuses media inside HERMES_HOME (where Image stages pictures). Body changed: _chain_env.stage. 1234 -> 1236.
    # Owner at the w9 merge: the H3 submit accepts Image's backend-staged folder (prepared/opening-frames) as the GMI
    # submit already did (h3_media.resolve_media staged_root; validate_staged_input), so the copy into the artist's
    # folder is gone again: -2 (_CHAIN_PICTURES_FOLDER, _chain_picture_file), bodies changed: _chain_env.stage,
    # _h3_prepare_request, _h3x_prepare_request, the sound check. 1236 -> 1234.
    # Script History (lane w10-script item 3): +2 appended to projects/script_1.py (ScriptRestoreRequest and the route
    # /projects/script/restore, agent tool continuo_script_restore); _SCRIPT_LABELS gains "restore" (body changed).
    # 1234 -> 1236.
    # Export = what Edit shows (lane w11-image M-43): +4 in image/export_1.py (ImageExportPixels, _IMAGE_EXPORT_HAS_EDITS,
    # _image_export_saved_develop, _image_export_pixels); ImageExportRequest gains pixels + original and /image/export
    # writes the shown pixels, or refuses export_has_edits for a picture with saved edits (bodies changed). 1236 -> 1240.
    # Named refusals (lane w11-backend item 1, M-2): +3 appended to generation/health_scope_1.py (_V4_PROJECT_MESSAGES,
    # _V4_PROJECT_CODE_MESSAGES, _v4_named); body changed: _v4_exception (ProjectError by its fixed boundary text,
    # H3ConditioningError / H3MediaError pass their fixed sentences), _v4_submit_route (hard-coded refusals named);
    # +2 in shared/validation_1.py (_NAMED_FIELD_PATHS, _named_field_error), body changed: FiniteValidationRoute
    # (/media/feed and /media/marks/read name the wrong field). 1236 -> 1241.
    # Video job causes (lane w11-backend item 3, M-35 backend half): +13 in the new generation/job_causes_1.py
    # (_JOB_CAUSES_MAX, _JOB_CAUSE_MAX_CHARS, _JOB_CAUSES_LOCK, _JOB_CAUSE_PATHLIKE, _JOB_CAUSE_PREFIXES, _job_causes_path,
    # _job_causes_connect, _job_cause_text, _job_causes_write, _job_cause_note, _job_refusal_note, _job_causes_read,
    # _job_refusals_for_scope); bodies changed: _video_jobs_for_scope (recorded cause, else the reason's sentence;
    # refused submits listed), submit (notes a refusal), _v4_submit_route (H3 compile refusals keep their cause).
    # 1241 -> 1254.
    # Moved / copied project (lane w11-backend item 2, M-3): +1 appended to projects/routes_1.py (_rebase_project_footage:
    # the private footage/sound index follows the project); body changed: projects_open (re-bases the index when the
    # store re-based the project). The manifest/Shoot re-base itself lives in studio_core/project_store.py. 1254 -> 1255.
    # w11-backend full-suite fix: _job_causes_path (generation/job_causes_1.py) keeps the causes beside the Shoot ledger
    # (as the H3 take facts) instead of under LOCALAPPDATA; body changed only. 1255 -> 1255.
    # Song = one representation (lane w11-cut M-99): +2 appended to projects/timeline_1.py (_TIMELINE_SONG_FACTS and
    # _timeline_song_or_footage: a song clip file:<sha256> resolves through the project's folders, else the Music
    # analysis cache's playback WAV of that recording); _timeline_lookups wraps the footage lookup and
    # projects/timeline_export_1.py binds named music files to file:<sha256> too (bodies changed). 1236 -> 1238.
    # Refusal reason as its own field (lane w11-fixb item 3): +2 in generation/health_scope_1.py (_SUBMIT_REASON_PLAIN,
    # _submit_reason_text: the reason of a /submit refusal without its generic prefix, never a path); bodies changed:
    # submit (answers reason_text beside error), _job_refusal_note (stores the bare reason). 1261 -> 1263.
    # Lane p0-be: refusal/error texts in fact form (no instruction, no 'first', no 'try again'); only string
    # literals changed in health_scope_1, h3_sound_1, comfy_catalog_1, lifecycle_1, box_1, export_1, import_1,
    # producer_1, control_1, feed_1, preparation_1, analysis_1, bridge_1, chain_1, script_1, timeline_audio_1,
    # timeline_deliver_1, timeline_export_1, timeline_footage_1, timeline_qc_1, scene_1, errors_1, voice_1,
    # stems_1. No declaration added or removed: count unchanged 1263.
    # Lane p3fix-va item 6 (P3S-12): routes/shared/errors_1.py adds _MODULE_NAME_RE and _missing_module (a missing
    # module in the cause chain is answered as image_dependency_missing "<module> not installed"). No route. 1263 -> 1265;
    # _image_film_error_response body changed (the pass-through before the blanket fallback): sha 94a4e9ae.. -> 701cd5d2..
    # Lane p5-vid (VID-020): submit (lifecycle_1), generation_health (comfy_catalog_1), _v4_submit_route
    # (managed_submit_1) and _gmi_submit_route (gmi_submit_1) refuse a paid video target first (paid_target_not_offered).
    # No route or declaration added or removed: count unchanged 1265; bodies changed: sha 701cd5d2.. -> 63604efb..
    # Lane p5-scr (charter decision 4): +2 in projects/script_1.py (ScriptPageSizeRequest and the route
    # /projects/script/page-size: US Letter / A4 for the editor, the PDF and derived.pages); _SCRIPT_LABELS
    # gains page_size (body changed). 1265 -> 1267.
    # Lane p5-prj (HER-012, BCK-001): approved folders are decided by the backend. routes/shared/paths_1.py appends +9
    # (_approved_roots_spec, _approved_roots_module, its exec_module call, _FolderNotApproved, _folder_refusal,
    # _loose_work_folders, _manifest_roots_of, _recent_projects_roots, _request_roots); new projects/loose_1.py +2
    # (LooseFoldersWriteRequest, projects_loose_folders: PUT /projects/loose/folders). Bodies changed: every route that
    # took request.approved_roots now calls _request_roots once (media, music, generation, audio stems, image import /
    # recipe read, scene camera); projects_metadata and projects_create refuse caller hermes; request models gain
    # project_ref. 1265 -> 1276; sha 701cd5d2.. -> dbf11b82..
    # Lane p5b-bck (BCK-027/034): +6 in generation/model_sources_1.py (_MODEL_HASH_INLINE_BYTES, _MODEL_HASH_PENDING,
    # _MODEL_HASH_POOL, _model_hash_pool, _model_hash_background, _model_file_sha256_ready): a read answers from the
    # hash cache, a large unhashed weight file is 'unverified' and hashed once on a private one-worker pool; body
    # changed: _models_missing. Lane p5b-bck (BCK-032): FiniteValidationRoute (shared/validation_1.py) matches the
    # named-field routes under the desktop mount prefix too (body changed). No route added. 1278 -> 1284; sha 18b409a8.. -> fa1926b2..
    # Lane p5b-prj (charter decision 4): no route or declaration added; bodies changed: media_prepare hands its
    # project_ref to the internal trim, recipe_backfill to its read/stamp, music_song_map_read takes ?project_id=.
    # Count unchanged 1278; sha 18b409a8.. -> b7d91db9..
    # Lane p5c-frm (FRM-015/016, frame decision 3): new generation/jobs_dismiss_1.py +12 (_JOBS_DISMISSED_MAX,
    # _JOBS_DISMISSED_SCHEMA, _JOBS_DISMISSED_LOCK, _JOB_ID_PATTERN, JobsDismissRequest, _jobs_dismissed_path,
    # _jobs_dismissed_list, _jobs_dismissed_read, _jobs_dismissed_add, _jobs_mark_dismissed, _jobs_dismiss_refusal,
    # jobs_dismiss: POST /jobs/dismiss, agent tool continuo_jobs_dismiss). Body changed: jobs_list answers dismissed +
    # counts. 1284 -> 1296; sha 7fab7d20.. -> c7c971d5..
    # Owner merge (integrate-b): p5c-frm item 1b changed the bodies of jobs_list / jobs_dismiss (list leaves
    # dismissed out, answers counts) and p5c-voc changed five message texts (bootstrap_1, lifecycle_1, image/edit_1,
    # shared/events_1, shared/responses_1: "Film Suite"/"FLUX 3" -> Continuo / model-neutral). No declaration added;
    # count 1296; sha c7c971d5.. -> 557373a6..
    # Lane p5d-med item 1 (CUT-079): no route or declaration added; bodies changed: _timeline_footage_index passes
    # relink_probe (a project from another home relinks pictures, clips and sounds by sha256 inside its approved
    # folders), _timeline_footage_lookup keeps one index per read. Count 1296; sha 557373a6.. -> 8a245574..
    # Lane p5d-med item 3 (MED-045): media/routes_1.py +6 (MEDIA_POSTER_AT, _media_poster_dir, _media_poster_file,
    # _media_poster_render, _media_poster, _media_wave_from_peaks): /media/thumb answers a clip's poster frame (disk
    # cache) and a sound's waveform from stored peaks; body changed: media_thumb. 1296 -> 1302; sha 8a245574.. -> 61fc8681..
    # Lane p5d-frm item 2 (PRJ-001, Project decision 2 and its write-sites line; the held-back p5c-frm 2a, then
    # corrected): new projects/settings_1.py (_project_output_resolve, _project_output_dir, _project_state_output,
    # _project_output_public, _project_output_name, ProjectOutputWriteRequest, projects_settings_output: PUT
    # /projects/settings/output, the /projects/state read wrapper + its rebinding, _manifest_roots_of extension);
    # bodies changed: _v4_destination (no save_to = the project output folder), stems/voice/chain write under it.
    # 1296 -> 1309; sha 557373a6.. -> 47075137..
    # Then corrected (the write-sites line): settings_1.py +10 (_project_output_existing, _project_media_dir,
    # _project_media_existing, _with_output_root, the _timeline_footage_roots and _request_roots extensions + their
    # before-names: the output folder and <project>/media are folders of the project for Cut and every project
    # request); state_1.py +1 (_state_output_changed: Hermes cannot change the legacy outputFolder); bodies changed:
    # projects_state_write, projects_timeline_export (default Location = the output folder), _voice_home (imports
    # keep the first approved folder), voice +1 (_voice_import_home). 1309 -> 1319; sha 47075137.. -> fce7c1a6..
    # Item 3 (Project settings): the /projects/state wrapper also answers project_folder + approved_roots (body
    # changed). Count 1319; sha fce7c1a6.. -> 59794b58..
    # Lane p5e-frm item 5 (FRM-029/031, frame decision 10): new projects/recent_cover_1.py +17 (RECENT_COUNT_* budgets,
    # _RECENT_KINDS, the bounded media walk, scene count, project facts, the wrapped GET /projects/recent answering
    # item_count + cover, and projects/create, /open, /open-recent wrapped to announce media.changed for the new scope).
    # Count 1325 -> 1342; sha 4848050f.. -> fe3fc145..
    # Lane p6-name (Project decisions 9 + 10): settings_1.py +7 (_naming, _project_result_name, _scope_project,
    # _image_result_names_reserve, _image_result_names, _image_keep_to_output, _image_keep_file); new
    # projects/naming_1.py +12 (ProjectNamingWriteRequest, ProjectRenameRequest, _project_naming_public, _project_changed,
    # PUT /projects/settings/naming, POST /projects/rename, the /projects/state wrapper + its rebinding answering
    # name_template/name_example); chain_1.py +1 (_chain_take_name); voice_1.py +1 (_voice_project_name); bodies changed:
    # _v4_destination, _voice_plan, _voice_run_one, _audio_stems_to_media_sync, image_producer_submit/keep (+ the keep
    # request's file_name), _image_jobs_for_scope/_video_jobs_for_scope/jobs_list (result_name), _chain_submit_args,
    # _chain_plan_sync. Count 1342 -> 1361; sha fe3fc145.. -> a1402139..
    # Owner after backend 145: _v4_destination refuses a typed non-MP4 name again before naming it (managed_media_1)
    # and the rename refusal states the fact (naming_1); declarations unchanged in number. sha a1402139.. -> 7bf69a6a..
    # Lane p7-jobs item 1 (VID-102): jobs_dismiss_1.py +1 (_JOBS_DISMISSABLE: failed and cancelled are cleared alike);
    # bodies changed: _image_jobs_for_scope (a cancel_unknown quarantine lists cancelled), _jobs_mark_dismissed and
    # jobs_dismiss (cancelled rows are dismissable, never counted). Count 1361 -> 1362; sha 7bf69a6a.. -> adf6961f..
    # Lane p7-cut item 3 (VID-099): projects/timeline_1.py +1 (_timeline_shot_link: take clips of the project's Video shot
    # carry its slot); bodies changed: projects_timeline_read, projects_timeline_apply. 1361 -> 1362; sha 7bf69a6a.. -> 627739f2..
    # Lane p7-cut item 4 (PRJ-015): body changed: projects_timeline_export (no typed name = the project rule's name, page
    # deliver, for the package folder and the film). Count 1362; sha 627739f2.. -> 53629fa8..
    # Lane p7-vid item 4 (VID-097, Continue from a chosen frame): V4_ROUTE_REASON_MESSAGES gains source_frame_out_of_range
    # (bootstrap_1, body changed); declarations unchanged in number. sha 7bf69a6a.. -> 5927f01b..
    # Owner after p7-cut (PRJ-015): body changed: projects_timeline_export_check (package_name + package_stamp, the rule's
    # next deliver name, reserving nothing, for Deliver's Writes line). Count 1363; sha 1e1bc2e3.. -> abe3bf95..
    # Lane p8-cut item 1 (CUT-104, VID-106): +3 in media/feed_1.py, _PROJECT_TAKE_RECIPE_MAX, _project_take (a take of a
    # copied project resolves from its own Video state: ready row, savedPath inside the project or its approved folders,
    # recipe job_id, sidecar self_id) and _shoot_take_ledger (the base ledger read). Bodies changed: _shoot_take (optional
    # project_id; a ledger row wins), media_feed_poster, _timeline_lookups, control/sound/scene callers pass their project.
    # 1363 -> 1366; sha abe3bf95.. -> f4d1a245..
    # Lane p8-cutb item 1 (CUT-104, VID-106; project charter, last line): +4 in media/feed_1.py, _TAKE_SHA (sha256 per
    # (path, size, mtime)), _take_sha256, _take_sidecar_ok, _recipe_take (no Video-state row: the recipe in output/ or an
    # approved folder, depth 1, max 500, job_id + published_file_sha256 = sha256 of <stem>.mp4). Bodies changed: _shoot_take
    # (docstring), _project_take (no row -> _recipe_take; checks folded). 1366 -> 1370; sha f4d1a245.. -> fbfa31c6..
    # Owner after p9-vid (open question 1): generation/managed_media_1.py _v4_destination's manifest side carries the
    # project's own output/ and media/ folders like _request_roots does, so an explicit project save_to is admitted and
    # only a foreign root diverges. Body changed: _v4_destination. 1370 unchanged; sha fbfa31c6.. -> eb24a510..
    # Lane p10-vid item 1 (VID-116): bootstrap_1.py +1 (V4_REFUSALS_BEFORE_A_JOB: a refused OUT is no job of the list);
    # bodies changed: _v4_submit_route (managed_submit_1: a refused OUT answers with its bound before the ledger) and
    # submit (lifecycle_1: no refusal note for it). 1370 -> 1371; sha eb24a510.. -> 9cddf334..
    # Lane p10-img item 1 (IMG-008/016, charter image owner decision 1): image/edit_1.py image_edit body changed (the
    # snapshot edit carries strength below 100 % on a family that takes it). 1370 unchanged; sha eb24a510.. -> 97881ccc..
    # Lane p10-imgb item 2 (no seam at a hard selection edge): image/edit_1.py image_edit_result body changed (stitch
    # gets seam= for the area edits fill/replace/remove/restyle). 1371 unchanged; sha 4f91933b.. -> 955d4928..
    # Lane p11-med item 1 (MED-053): media/routes_1.py +1 (_media_folder_ref: the path-free folder:<32 hex> ref of a
    # folder file, sha256 of normcase(path)|size|mtime_ns, no file read); body changed: _scan_media_roots (each asset
    # carries ref). shared/suite_bridge.py (_MEDIA_ITEM_RE, media_select message) is loaded by path. 1371 -> 1372; sha 955d4928.. -> d7b2ebe0..
    # Lane p11-med item 4 (HER-049): generation/job_causes_1.py _job_refusal_note body changed (the refused job's author
    # is the caller, _job_authors_note with _FILM_CALLER: a Hermes refusal lists by hermes). 1372 unchanged; sha d7b2ebe0.. -> 8c64f343..
    # Lane p12-shl item 1 (BCK-023): generation/health_scope_1.py +3 (_V4_DESTINATION_CODES replaces the message map,
    # _V4_PROJECT_REFUSAL_CODES, _V4_PROJECT_CODE_REFUSALS, _V4_SUBMIT_PREFIX; _SUBMIT_REASON_PLAIN removed;
    # _V4_DESTINATION_MESSAGES now derived from the codes); bodies changed: _v4_named (takes a refusal code),
    # _submit_reason_text, _v4_exception, _v4_submit_route (managed_submit_1: codes per cause). 1372 -> 1375; sha 8c64f343.. -> 23ded7c2..
    # Lane p12-shl item 2 (GEM-053): job_causes_1.py +1 (_job_reason_code: the finite code a row may name); bodies changed:
    # _job_causes_connect (reason_code column), _job_causes_write, _job_refusal_note, _job_refusals_for_scope (the
    # refusal's code), jobs_1 _image_jobs_for_scope / _video_jobs_for_scope (reason_code per row; a ready take whose
    # published file is gone is failed output_missing, one stat). 1375 -> 1376; sha 23ded7c2.. -> 939b942c..
    # Lane p12-med item 2 (BCK-001): shared/paths_1.py _request_roots body changed (one definition: the server's list,
    # media routes read it whole with server_list=True and refuse a path outside it by name); projects/settings_1.py -2
    # (the _request_roots_before_output alias and its F811 redefinition). media/*_1.py bodies changed (server_list=True).
    # 1372 -> 1370; sha 8c64f343.. -> e842ae13..
    # Lane p12-aud item 1 (AUD-003/059, charter audio owner decisions 4 and 10): music/analysis_jobs_1.py +1
    # (_music_open_paths: sha256 + cache paths without the analysis engine); bodies changed: _music_proxy_peaks (stdlib
    # buckets without numpy), _music_open_sync (engine_error -> analysis_error, no stored-analysis lookup), music_open (a
    # missing engine never blocks opening), music_peaks (analysis_1.py: no stored analysis -> the proxy's peaks),
    # _confined_music_path and _ensure_music_proxy (cache_1.py: work before the engine loads). 1372 -> 1373; sha 8c64f343.. -> a1a669f2..
    # Lane p12-aud item 3 (AUD-010): new music/range_1.py +11 (_MUSIC_RANGES_SCHEMA, _MUSIC_RANGES_MAX, _MUSIC_RANGES_LOCK,
    # MusicRangeReadRequest, MusicRangeWriteRequest, _music_ranges_path, _music_ranges_load, _music_range_read_sync,
    # _music_range_write_sync and the routes /music/range/read, /music/range: <project>/state/music-ranges.json per
    # song sha256, atomic replace, OUT before IN refused music_range_invalid). 1373 -> 1384; sha a1a669f2.. -> 449516b9..
    # Lane p12-cut item 2 (CUT-021): projects/timeline_export_1.py +1 (_timeline_export_song_links: a song bound to the
    # analysis cache's playback WAV links the cache entry's source_path when it still hashes the same); bodies changed:
    # _timeline_export_bound_resolver (links + songs_changed), export start (a changed song is a plan warning).
    # 1372 -> 1373; sha 8c64f343.. -> 2ac2b23f..
    # Lane p12-cut item 4 (CUT-006): projects/timeline_export_1.py +2 (_timeline_export_jobs_for: the queue with the
    # project's stored jobs read back from state/export-queue.json; _timeline_export_settings: a job's path-free
    # settings); bodies changed: export start (stores request + settings), timeline_deliver_1.py queue route (reads the
    # store, action again). 1373 -> 1375; sha 2ac2b23f.. -> ff7dfd4c..
    # Lane p12-cutb item 1 (CUT-043): projects/timeline_duck_1.py +4 (_TIMELINE_DUCK_NOTICES, _TIMELINE_DUCK_NOTICE,
    # _timeline_reduck: the music ducks under the edited dialogue in the same revision, _timeline_ducking_state: the
    # read's per-track switch + notice); bodies changed: projects_timeline_read (ducking), projects_timeline_apply
    # (re-duck before the write), timeline_audio_1.py _timeline_audio_place (re-duck). 1375 -> 1379; sha ff7dfd4c.. -> cba4886a..
    # Lane p12-cutb item 3 (owner answer 4): projects/timeline_export_1.py _timeline_export_song_links links the current
    # file also when it changed since the analysis; export start names it ("The song changed since it was analysed; beats
    # may be off"). 1379 unchanged; sha cba4886a.. -> 1fb1076c..
    # Lane p12-cutb (bench finding): timeline_duck_1.py _timeline_reduck / _timeline_ducking_state load ops before
    # ops_volume (import cycle in a fresh process). 1379 unchanged; sha 1fb1076c.. -> 5a7e6018..
    # Lane p12-cutc (CUT-043): timeline_duck_1.py +2 (_TIMELINE_DUCK_LOG: a detection failure's traceback goes to the
    # backend log; _timeline_duck_standing_notice: the read names the notice from the state after a restart); bodies
    # changed: _timeline_reduck (any detection failure = the speech_failed notice, the edit lands),
    # _timeline_ducking_state (stored notice or the standing one). 1379 -> 1381; sha 5a7e6018.. -> 0a6a851b..
    # Lane p13-med item 2 (VID-100): media/routes_1.py +2 (_MEDIA_TAKE_RECIPE_MAX, _media_folder_take_id: a folder clip whose own
    # <stem>.flux3.json names a studio: id is listed with take_id); body changed: _scan_media_roots. Item 3 (MED-023):
    # new projects/references_1.py +21 (threading import, _REFERENCES_* constants + lock, ReferenceItem, ReferencesReadRequest,
    # ReferenceUseRequest, _ReferenceRefusal, _reference_name, _references_file/_document/_project/_public, _reference_use,
    # _references_answer, POST /projects/references/read and /use). 1395 -> 1418; sha e88b0f13.. -> 74b36e17..
    # Lane p13-img (IMG-129/131/133): image/edit_1.py bodies changed: image_edit_submit passes the latent-mask step to
    # prepare, stores its snapshot/record fragments and answers a missing / failing LaMa engine with its own status
    # (inpaint_engine_missing 503, inpaint_engine_failed 502); image_edit_result stitches through the latent mask and
    # reports it in the proof. 1395 unchanged; sha e88b0f13.. -> d32c4004..
    # Lane p13-img (IMG-130): image_edit_submit records Strength with its family curve (contract.strength_fields).
    # 1395 unchanged; sha d32c4004.. -> 67ffebb8..
    # Lane p13-aud item 1 (HER-001): the music routes resolve with the server's list like Media (server_list=True in
    # music/analysis_1.py music_analyze/music_peaks, music/analysis_jobs_1.py music_open/_music_analyse_start_sync,
    # music/song_map_1.py, audio/stems_1.py); bodies changed. 1395 unchanged; sha e88b0f13.. -> 430d8653..
    # Lane p13b-cut item 3: shared/validation_1.py _NAMED_FIELD_PATHS gains /projects/timeline/export and
    # /projects/timeline/export/status (wait_ms over 20000 names its field). 1418 unchanged; sha f682b2ac.. -> 2c66082b..
    # Lane p13b-med item 1 (MED-017): generation/recipe_routes_1.py +2 (_published_take_entry, _stamp_published_take: the
    # backend writes a project take's recipe sidecar at publication); body changed: lifecycle_1.py _v4_deliver_ready
    # (calls it after finalize_ready_receipt). 1418 -> 1420; sha f682b2ac.. -> f42d4bfd..
    # Lane p13b-aud item 2 (maintainer decision): /music/open takes the engine named in the select and answers that
    # engine's stored result only (music/analysis_jobs_1.py MusicOpenRequest.engine, _music_open_sync, music_open);
    # the cache eviction groups <sha>.<engine>.json with its entry (music/cache_1.py). 1418 unchanged; sha f682b2ac.. -> c5e701c0..
    # Lane p13b-aud item 2 (bench song-a.mp3): /music/evidence/import-v6 takes the shown engine (music/models_1.py
    # MusicEvidenceImportRequest.engine, music/evidence_1.py _music_legacy_cache_file). 1418 unchanged; sha c5e701c0.. -> e5bae0b7..
    # Lane p13-prj item 1 (PRJ-018): generation/managed_media_1.py +2 (_SAVE_TO_FILE_SUFFIXES, _sent_root_identity);
    # bodies changed: _v4_destination (narrowed request roots must be a subset of the manifest's reachable roots;
    # folders_changed only for a sent list the project no longer holds; a file save_to raises 'save_to is not a
    # folder'), managed_submit_1.py submit (save_to_not_folder). 1395 -> 1397; sha e88b0f13.. -> 5fb3698c..
    # Lane p13-prj item 3 (PRJ-019): projects/settings_1.py +10 (_projects_open_before_folders,
    # _projects_open_recent_before_folders, _project_folders_answer, _projects_open_with_folders,
    # _projects_open_recent_with_folders, two __name__ pins, projects_open, projects_open_recent, the endpoint loop:
    # /projects/open and /open-recent answer folders [{path, state online|offline}]); body changed:
    # _projects_state_with_output (offline_roots). 1397 -> 1407; sha 5fb3698c.. -> 011ada89..
    # Lane p13-prjb findings 1 + 3 (cold review p13-prj): bodies changed: projects_metadata and projects_settings_output
    # (project_folder_offline names the offline folder), _v4_destination (the folder boundary runs before any disk
    # access on save_to; a network spelling in either slash form is refused by its text). 1407 unchanged;
    # sha 011ada89.. -> cc2c44ab..
    # Lane p13-prjb finding 4 (Minor 2): body changed: shared/paths_1.py _request_roots (the project's offline folders
    # are dropped from a sent list before narrowing). 1407 unchanged; sha cc2c44ab.. -> a702ee70..
    # Lane p13-prjc finding 1 (second cold review p13-prj Minor 1): shared/paths_1.py +7 (_RebasePending,
    # _ServerRoots, _rebase_pending_of, _rebase_pending_hit, _rebase_pending_refusal, _request_roots_before_rebase,
    # _request_roots: a write at a pending re-base's old place is refused project_rebase_pending), projects/settings_1.py
    # +2 (_confined_output_path_before_rebase, _confined_output_path: the media trim destination), generation/
    # managed_submit_1.py +2 (_v4_exception_before_rebase, _v4_exception: the named refusal); body changed:
    # _v4_destination. 1407 -> 1418; sha a702ee70.. -> d003313c..
    # Lane p13-prjc finding 1 (output folder): projects/settings_1.py +2 (_project_output_dir_before_rebase,
    # _project_output_dir: making the output folder at a pending re-base's old place is refused). 1418 -> 1420;
    # sha d003313c.. -> c46b058b..
    # Lane p13-prjc finding 2 (Minor 2): shared/paths_1.py +1 (_sent_without_offline); body changed: _v4_destination
    # (the stale-list check reads the sent list after this project's offline folders are dropped). 1420 -> 1421;
    # sha c46b058b.. -> 6a908b6c..
    # Lane p13-prjc finding 1 (one definition, test_p12_med_server_roots): the narrowing body is renamed
    # _request_roots_narrowed and the one _request_roots carries the blocked roots (no alias, no F811 redefinition).
    # 1421 -> 1420; sha 6a908b6c.. -> 469054e2..
    # Lane w14-shell item 3 (GEM-063): new generation/job_names_1.py +6 (_job_workflow_labels, _job_workflow_label,
    # _jobs_list_before_names, _jobs_list_with_names, jobs_list facade, the route endpoint loop). 1445 -> 1451;
    # sha 5569900a.. -> bd4fff63..
    # Lane w14-scr (SCR-071): projects/script_1.py +2 (ScriptReviewRequest, projects_script_review: POST
    # /projects/script/review, agent tool continuo_hermes_changes) +1 ScriptReviewUndo (undo [{scene, text}]: one
    # artist revision "Undo Hermes change"). 1445 -> 1448; sha 434b81ba.. -> a103551e..
    # Lane w15-scr item 1 (SCR-072): projects/script_1.py +1 (_script_by: an agent call is Hermes' revision, whatever by
    # it claims); bodies changed: _script_change, projects_script_import, projects_script_restore, projects_script_review
    # (who = _script_by); class changed: ScriptReviewRequest gains by (the page bridge names Hermes). 1454 -> 1455.
    # Lane w16-mus (AUD-068/069/073, AUD-071): new music/generate_1.py +38 (module loader, targets/runner modules, take FIFO
    # + locks + progress, request models, _MusicGenError, _music_gen_error/_state_dir/_read/_update/_project/_engine_facts,
    # the three routes /music/gen/targets|generate|takes, _music_gen_generate/_set/_run_one/_worker/_wake_worker,
    # _MusicGenWatch, _music_gen_sleep/_progress/_comfy/_loudness/_prompt_text/_takes). 1455 -> 1493.
    # Lane w17-acre item 3 (MED-056): music/generate_1.py +1 (_music_gen_seconds_by_job: studio job id -> measured seconds
    # of each finished music take); body changed: media/feed_1.py _video_media_for_scope (a music take's settings carry
    # its measured duration_seconds). 1493 -> 1494.
    # Lane w18-amapc item 1 (AUD-139): +2 in music/song_map_1.py (_song_map_words_run, _song_map_words_migration: the
    # read starts the words-only cache migration of a map stored before word recognition); bodies changed:
    # _song_map_public (kind), _song_map_read_sync (starts or joins the words job). 1494 -> 1496.
    # Lane w19-g1fresh (BCK-007, AUD-050, IMG-100): new shared/dependencies_1.py +12 (_DEPENDENCY_NAME_RE,
    # _declared_plugin_requirements, _requirement_module, _module_importable, _film_suite_dependencies, _dependency_fact,
    # _DEPENDENCY_TEXTS, GET /dependencies, _music_error + _image_film_error_response append-only overrides with their
    # _before_ aliases); body changed: audio/stems_1.py _audio_stems_load (drops a half module). 1496 -> 1508.
    # Lane w19-g7hermes item 5 (CUT-071): new projects/use_in_cut_1.py +6 (UseInCutRange, UseInCutSong, UseInCutRequest,
    # _use_in_cut_error, _use_in_cut_song_op, the route /projects/timeline/use-in-cut). 1496 -> 1502.
    # Lane w19-g7hermes item 6 (HER-046): image/producer_models_1.py +2 (_image_producer_root_before_w19, and
    # _image_producer_root again: a Hermes call opens the scope's project like /projects/open-recent). 1502 -> 1504.
    # Lane w20-dlv items 4-5 (HER-031, GEM-056, HER-047): +1 in projects/timeline_export_1.py (_timeline_export_jobs_knowing:
    # status / Stop by job id bind the recent projects' queue stores), +2 in generation/jobs_1.py (_EXPORT_JOB_STATE_VIEW,
    # _export_jobs_for_scope: /jobs/list holds the project's Deliver render jobs). 1496 -> 1499.
    # Lane w20-dlv item 6 (CUT-006): +2 in projects/timeline_export_1.py (_timeline_export_stored, _timeline_export_done_folder:
    # Show in folder and the file check of a done job after a restart / from Hermes' process; body of timeline_qc_1._qc_job_file). 1499 -> 1501.
    # Lane w20-img item 1 (IMG-046): generation/jobs_1.py +2 (_RUN_MEMBER_RE, _image_runs_folded: a Generate x N run
    # lists as ONE image job with run = {size, settled, failed}); body changed: _image_jobs_for_scope.
    # image/producer_models_1.py +1 (_image_run_members_cancel: Stop on the run's row stops every member; body changed:
    # producer_1.py image_producer_cancel). 1496 -> 1499.
    # Lane w20-cat item 3 (BCK-204, catalog rules 9/11): the paid providers move into generation/paid/ behind one
    # optional loader (generation/paid_loader.py). shared/bootstrap_1.py: the find_spec If (1) becomes _paid_loader_spec,
    # its guard, _paid_loader, exec, _PAID_PRESENT, flux3 (6); generation/bootstrap_1.py: the vendor/provider specs,
    # guards and exec blocks become flux3_provider, MODES, _flux3_provider_module, _FLUX3_PROVIDER_SPEC;
    # _load_gmi_provider_module goes (_gmi_module stays); _gmi_api_key reads through paid/. 1496 -> 1489.
    # Lane w20-cat item 5 (CATALOG.md #23): shared/constants_1.py +3 (_ffmpeg_locate_spec, _ffmpeg_locate and its exec:
    # ffmpeg/ffprobe from the env override, PATH, <SystemDrive>\ffmpeg\bin); FFMPEG_PATH/FFPROBE_PATH values changed;
    # body changed: music/cache_1.py proxy command (FFMPEG_PATH fallback). 1489 -> 1492.
    # Lane w20-plan item 2: new planning/plan_1.py +16 (threading import, _PLANNING_PACKAGE_NAME, _PLANNING_LOCK,
    # _planning_module, ShotPlanReadRequest, ShotPlanWriteRequest, _planning_project/_file/_load/_save, _shot_plan_marked,
    # _shot_plan_read, _shot_plan_write, _planning_answer, the routes /projects/shot-plan/read|write). 1496 -> 1512.
    # Lane w20-plan item 6: planning/plan_1.py +8 (ElementsReadRequest, ElementsWriteRequest, _elements_seed_sources,
    # _elements_read, _elements_write, _elements_answer, the routes /projects/elements/read|write). 1512 -> 1520.
    # Lane w20-plan2: new planning/previz_1.py +31 (7 request models, _previz_now/_docs/_cameras/_save/_answer/_out/
    # _hermes/_read/_write/_camera/_figure/_scene_rows/_scene_of_shot/_block/_review/_clip/_announce, 7 routes). 1520 -> 1551.
    # Lane w20-plan2 (architecture review finding 2): plan_1.py -5 +1: the threading import, _PLANNING_LOCK,
    # _planning_file/_load/_save go (planning/store.py owns the files under ProjectStore's lock); _planning_open comes.
    # 1551 -> 1547.
    # Merge of w20/plan onto integrate/b: both sets of additions (1520 + 51 = 1571).
    # Lane w21-pkg item 4 (BCK-212): new projects/sample_1.py +8 (_SAMPLE_DIR, _SAMPLE_COPY_MAX, ProjectSampleOpenRequest,
    # _sample_error, _sample_manifest, _sample_target, _sample_copy, the route /projects/sample/open). 1520 -> 1528.
    # Merge of w21/pkg onto integrate/b.
    # Lane w21-rel item 4 (AUD-145): music/generate_1.py +3 (_MUSIC_GEN_REQUESTS_KEEP, _music_gen_request_digest,
    # _music_gen_replay); voice/voice_1.py +8 (_VOICE_REQUESTS_LOCK, _VOICE_REQUESTS_KEEP, _voice_requests_path,
    # _voice_requests_read, _voice_requests_write, _voice_request_digest, _voice_replay, _voice_generate_batch);
    # classes changed: MusicGenGenerateRequest / VoiceGenerateRequest gain request_id; bodies changed:
    # _music_gen_generate, _voice_generate (a receipt before queueing). 1520 -> 1531.
    # Merge of w21/rel onto integrate/b.
    # Lane w22-cut item 1 (CUT-177): shared/constants_1.py +1 (MEDIA_STILL_MAX_SIZE); class changed: MediaThumbRequest
    # gains ref (path optional); bodies changed: media_thumb (a folder still by ref at viewer size), _request_roots_narrowed
    # (a path is checked against the project's server list, not the narrowed sent folder). 1590 -> 1591.
    # Lane w22-cut item 3 (CUT-176): projects/timeline_export_1.py +1 (_timeline_export_store_ok); body changed:
    # _timeline_export_jobs_for (binds the queue store only in an existing folder whose manifest names the project). 1591 -> 1592.
    # Lane w22-cut item 4 (CUT-006 polish): projects/timeline_deliver_1.py +1 (_timeline_export_files_missing); body
    # changed: projects_timeline_export_queue (a done row reads files_missing). 1592 -> 1593.
    # Lane w22-dlv items 2-3 (BCK-213, BCK-214): projects/sample_1.py +8 (_FFMPEG_FIX, _tool_runs, _missing_media_tools,
    # _sample_tools_error, _sample_rollback, _sample_build, _sample_plan, _sample_pictures); bodies changed:
    # projects_sample_open (ffmpeg/ffprobe preflight, rollback of a failed build), shared/dependencies_1.py
    # film_suite_dependencies (tools, missing_tools, tools_fix). 1590 -> 1598.
    # Merge of w22/dlv onto integrate/b: 1593 + 8 = 1601.
    # Owner merge W-22 (BCK-216): shared/dependencies_1.py +1 (_IMPORT_NAMES: pillow imports as PIL); body changed:
    # _requirement_module. 1601 -> 1602.
    # Lane w23-vsr (VID-153): +2 in routes/generation/bootstrap_1.py (_vsr_module, _vsr_profile), +12 in the new
    # generation/video_upscale_1.py (VideoUpscaleRequest, VideoUpscaleSettingsRequest, _VSR_SETTING_FIELDS, _vsr_is_upscale,
    # _vsr_project_directory, _vsr_source, _vsr_prepare_request, _vsr_ram_free, _vsr_prepare_fresh, _vsr_upload_and_compile and
    # the routes /generation/take/upscale and /generation/take/upscale/settings, agent tools continuo_video_upscale /
    # continuo_video_upscale_settings). Bodies changed: _comfy_assets / _comfy_static_health (the pinned
    # relayvsr-video-upscale-v1 target), V4_ROUTE_REASON_MESSAGES (vsr_memory), _v4_identity_args, _v4_submit_route
    # (upscale prepare / memory guard / upload / compile, upscale take facts). 1602 -> 1616.
    # Lane w23-first item 1 (BCK-216): projects/sample_1.py +8 (_sample_accept_proposals, _SAMPLE_LANDING_FILE,
    # _projects_open_recent_before_landing, _sample_landing_take, _projects_open_recent_landing, its __name__,
    # projects_open_recent, the route-endpoint loop); bodies changed: _sample_copy, projects_sample_open, _sample_plan,
    # _sample_pictures. 1602 -> 1610.
    # Owner merge W-23: 1602 + 14 (w23-vsr) + 8 (w23-first) = 1624; w23-bins and w23-img add none.
    # Lane w23-subs (CUT-173/CUT-011): new projects/subtitles_1.py +34 (_SUBTITLES_JOBS, _SUBTITLES_JOBS_LOCK,
    # _SUBTITLES_WAIT_MS_MAX, _SUBTITLES_ASR_LOCK, _subtitles_module, 7 request models, _subtitles_refusal/_cut/_cut_facts/
    # _store/_answer/_announce/_asr_cache/_transcribe_file/_words_of/_sources/_record_words/_dedupe/_transcribe_work/
    # _job_public/_entry_for_export/_for_export, 6 routes). 1602 -> 1636.
    # Owner merge W-23 (subs onto integrate/b): 1624 + 34 (w23-subs) = 1658.
    # Lane w24-models items 2+4: image/model_files_1.py +2 (_image_model_availability, _image_model_missing:
    # the named model_file_missing refusal at submit, ComfyUI's view of a file), image/loras_1.py +1 (_image_lora_path:
    # a LoRA in an extra_model_paths folder). 1658 -> 1661.
    # Lane w24-models item 3: projects/routes_1.py +5 (_MODULE_IDENTITY_CODES, _module_root_or_state, _module_state,
    # _module_open, _with_modules: a project opens when the Image/Film root fails; the module is named). 1661 -> 1666.
    # Lane w24-models item 2: image/model_files_1.py +1 (_image_model_files_local: the picker's files from ComfyUI's folders
    # while the engine is down). 1666 -> 1667.
    # Changed by w24-rest (AUD-066): music/song_map_1.py +2 (_song_map_draft_text, _song_map_write_draft: the recognizer's
    # lines become the transcription draft). 1658 -> 1660.
    # Changed by w24-rest (VID-030/035): new media/take_file_1.py +2 (_V4_TAKE_FILES, _media_take_has_file: a V4 take's
    # file as the player resolves it); body changed: _video_media_for_scope (has_file). 1660 -> 1662.
    # Changed by w24-rest (previz label): planning/previz_1.py +2 (_previz_figure_label, _previz_shot_number); body changed:
    # _previz_figure (the Undo line names figure, pose and shot). 1662 -> 1664.
    # Changed by w24-rest (Jobs parity): new generation/jobs_audio_1.py +7 (_AUDIO_JOB_STATE, _AUDIO_JOB_TABLES,
    # _audio_jobs_for_scope, _jobs_list_before_w24_rest_audio, _jobs_list_with_audio, jobs_list, the route swap loop):
    # /jobs/list lists the Audio runs. 1664 -> 1671.
    # Owner merge W-24 (models + rest): 1658 + 9 (models) + 13 (rest) -> 1680
    # Changed by w25-cutfix (Media still dupes): media/routes_1.py +3 (_MEDIA_PICTURE_SHA, _MEDIA_PICTURE_SHA_MAX_BYTES,
    # _media_picture_sha256: a folder picture's content hash, cached); body changed: _scan_media_roots. 1680 -> 1683.
    # Lane w25-imgfix item 1 (IMG-212): generation/jobs_1.py +1 (_image_job_model_label: an Image job's model in the
    # artist's words, "Krea 2 Turbo"); body changed: _image_jobs_for_scope (model_label per row). 1680 -> 1681.
    # Lane w25-imgfix item 2 (IMG-212): generation/jobs_dismiss_1.py +2 (_JOBS_PROCESS_STARTED, _job_interrupted: a failure
    # that settled before this process started is interrupted, never counted); body changed: _jobs_mark_dismissed. -> 1683.
    # Owner merge W-25 (cutfix + imgfix): 1680 + 3 (cutfix) + 3 (imgfix) -> 1686
    # Lane w25-audio2 item 5 (HER-088): music/analysis_jobs_1.py +1 (_music_song_map_ids: evidence import + map resolve
    # for /music/open), projects/use_in_cut_1.py +1 (_use_in_cut_song_from_path: path + range resolves song + map);
    # bodies changed: _music_open_sync, music_open, music_analyze (stored analysis by content hash),
    # projects_timeline_use_in_cut. 1680 -> 1682.
    # Owner merge W-25 audio2: 1686 + 2 (audio2) -> 1688
    # Lane w27-rows item 4 (AUD-151): media/routes_1.py +1 _media_dir_is_export_package -> 1689
    # Lane w27-rows item 5 (Hermes texts): generation/lifecycle_1.py +1 _submit_normalised -> 1690
    # Lane w29-fix2 IMG-221: new image/edit_result_1.py +4 (_EDIT_RESULT_BUILDS, _EDIT_RESULT_WAIT_SECONDS,
    # _edit_result_remember, _edit_result_shared: one shared, kept result build per variant); body changed: image_edit_result. -> 1694
    # Lane w30-fix3 item 3 (event-loop lock): shared/bootstrap_1.py +2 (_ImageFilmRootLockAsync, _IMAGE_FILM_ROOT_LOCK_ASYNC:
    # async routes wait for the Image/Film root lock without blocking the loop). -> 1696
    # Lane w31-fix4 item 1 (MED-100): generation/jobs_1.py +1 _media_workflow_extras (a catalog workflow picture's
    # model_label, reference_count, loras in /media/feed). -> 1697
    # w31-fix4 item 3 (IMG-223): +1 _workflow_refusal in image/workflow_1.py (a refused workflow submit names its reason
    # and problem_field); body of image_workflow_submit changed. -> 1698
    # Lane w32-rel item 1 (BCK-224): projects/sample_1.py +3 (_SAMPLE_OWN_NAMES, _sample_owned, _sample_kept_answer:
    # a failed sample build removes only what it made and says when the folder was kept). -> 1701
    # Lane w33-rel2 item 0 (BCK-226): projects/settings_1.py +14 (OUTPUT_FOLDER_REFUSAL, _OUTPUT_CONSENT_LOCK,
    # _OutputConsents, _output_consents, _project_output_refusal, the import of threading and four append-only wraps
    # with their *_before_consent names: _project_output_dir, _project_output_public, _v4_exception,
    # _project_error_response): project.json's output folder is no grant. -> 1715
    # Lane w33-rel2 item 1 (BCK-227): +4 (projects/routes_1.py _projects_create_sync, _projects_open_sync,
    # _projects_open_recent_sync; projects/settings_1.py _projects_state_output_answer): the store transactions of
    # those routes run in one worker thread each, never on the event loop. -> 1719
    # Lane w33-rel2 item 2 (VID-169): +7 (generation/lifecycle_1.py V4_LOST_SUBMIT_GRACE_SECONDS,
    # V4_LOST_SUBMIT_LIMIT_SECONDS, V4_LOST_SUBMIT_CAUSE, _v4_recover_lost_submit; generation/managed_submit_1.py
    # _V4_SUBMITS_IN_FLIGHT, _v4_submit_route_before_flight, the wrapping _v4_submit_route): /poll settles a submit
    # whose answer was lost. -> 1726
    # Lane w34-sec item 1 (scan findings 1-7, 11-13): +4 (shared/paths_1.py _local_path_spec, _local_path_module and
    # its exec of studio_core/local_path.py, the one lexical UNC / device guard; projects/chain_1.py _chain_stored_guide:
    # a stored chain guide confined again before measure / pull_still). -> 1730
    # Lane w34-sec item 2 (finding 17): +3 (shared/paths_2.py _TRIM_CONTAINER_SUFFIX, _trim_destination_new,
    # _publish_new_file): a trim is a new .mp4, published no-replace. -> 1733
    # Lane w34-sec item 3 (finding 18): +1 (generation/job_authors_1.py _caller_by: an agent call is Hermes' change,
    # as _script_by). -> 1734
    # Lane w35-ui-3 (critic run 3 #11): generation/recipe_1.py +6 (_IMAGE_TITLE_MAX, _image_job_titles_dir,
    # _image_job_title_write, _image_job_title, _image_human_prompt, _image_human_title: an Image job's human title is the
    # artist's words, never a built JSON caption). -> 1740 (on top of w34-sec 1734)
    # Lane w35-ui-3 (critic run 3 #12): generation/job_names_1.py +1 _job_workflow_label_unlisted (registry operations and
    # music targets named in words, never their id). -> 1741
    # Lane w35-ui-3 (critic run 3 #19): generation/managed_submit_1.py +6 (_REFUSED_INPUT_ROLES,
    # _v4_destination_before_refused_path, the wrapping _v4_destination, _refused_input_words,
    # _v4_exception_before_refused_path, the wrapping _v4_exception: a refused path names itself and its side). -> 1747
    # Lane w36-audio item 1: music/analysis_jobs_1.py +2 (_MUSIC_SONG_STARTS, _music_song_file): a song on a Cut music lane
    # is analysed by its content id (track_sha256 + project_ref -> the project's own file of that content), once per file.
    # -> 1749
    # Lane w36-media prep 5 (GEM-231): generation/job_authors_1.py +1 _job_authors_tag (media feed items carry by). -> 1750
    # w38-sample run 2: three helpers project the marker, refuse opening, and repair interrupted samples.
    # w38-sample2: atomic marker writer added; create and repair changed.
    # Lane w39-env item 2: shared/constants_1.py +4 (_engine_process_spec, _engine_process, its exec, _child_env: the one
    # minimal child environment of dashboard/engine_process). Bodies changed: every subprocess call in the route areas
    # passes env=_child_env() (audio/takes_1, media/probe_1, media/sound_1, music/cache_1, projects/chain_1,
    # projects/sample_1, projects/timeline_peaks_1, shared/frame_1) or env=_child_env(desktop=True)
    # (projects/timeline_export_1: the file manager). No route added or removed. 1754 -> 1758.
    # Lane w39-p2-tester item 4: +2 in generation/model_catalog_bootstrap_1.py (_load_comfy_endpoint_module and
    # _comfy_endpoint_module: the one ComfyUI address for the route areas). No route added or removed. 1758 -> 1760.
    # Lane w41-safe item 2 (MED-102): projects/loose_1.py +2 (FolderGrantsReport, projects_folder_grants: the page
    # reports the host's folder grants; a folder taken back is read by no route); shared/paths_1.py +1 (_folder_grants).
    # Body changed: _request_roots_narrowed (revoked folders leave every server list; a path inside one is refused
    # folder_not_approved). Route added: PUT /projects/folder-grants. 1760 -> 1763.
    # Lane w41-qwen2 item 4: generation/model_sources_1.py +1 (_model_text_sha256: a listed system-prompt text is
    # matched as the adapter reads it, CRLF as LF); body changed _models_missing (optional rows). 1763 -> 1764.
    # Lane w41-settings item 2 (HER-091): shared/settings_1.py +11 (_SETTINGS_PLUGIN_DIR, _SETTINGS_MESSAGES,
    # _settings_refusal, _settings_comfy_url_read, _settings_valid, _settings_is_loopback, _settings_read_sync,
    # film_suite_settings_read, SettingsWriteRequest, _settings_save_sync, film_suite_settings_write): GET/PUT /settings.
    # 1764 -> 1775.
    # Lane w41-settings item 3: shared/settings_1.py +2 (SettingsTestRequest, film_suite_settings_test: POST
    # /settings/test). 1775 -> 1777.
    # Lane w41-settings item 2 fix 2 (catalog private_imports): _SETTINGS_PLUGIN_DIR removed; the write goes through
    # ctx.set_config left by register() (Hermes' public writer) instead of hermes_cli.plugins_settings. 1777 -> 1776.
    # Lane w41-mac-b item 1 (PR #2 by @ShawnCRMer, 6b2ee81): shared/constants_1.py +3 (_local_data_spec, _local_data,
    # its exec_module: dashboard/local_data, where machine-local records live; ~/Library/Application Support on macOS).
    # Bodies changed: every records site reads _local_data.records_base() instead of LOCALAPPDATA or the temp folder
    # (audio/stems_1, generation/job_authors_1, jobs_dismiss_1, model_sources_1, recipe_1, media/preparation_1,
    # media/routes_1, music/analysis_jobs_1, evidence_1, generate_1, song_map_1, projects/review_1, settings_1,
    # subtitles_1, timeline_1, timeline_duck_1, timeline_footage_1, scene/scene_1, shared/paths_1 (2), voice/voice_1).
    # No route added or removed. 1776 -> 1779.
    # Lane w41-folders item 2: shared/settings_1.py +6 (_settings_util import, _settings_root_spec, _settings_root_module,
    # its exec_module: generation/comfy_root.py, the folders' one rule; _SETTINGS_FOLDER_KEYS; _settings_fact). Bodies
    # changed: _SETTINGS_MESSAGES, _settings_read_sync, SettingsWriteRequest, film_suite_settings_write (the two folders
    # read and written like the address; the agent writes neither). No route added. 1779 -> 1785.
    # Lane w45-s1: +6 declarations, no route added or removed. Item 2 (one image readiness): generation/comfy_catalog_1.py
    # _IMAGE_HEALTH_PROVIDERS, generation/model_catalog_1.py _image_readiness_module, image/workflow_1.py _image_not_ready;
    # item 3 (HER-099/IMG-254): image/workflow_1.py _canonical_image_controls; item 6 (MED-108):
    # generation/job_authors_1.py _job_runs_note; item 4 (HER-100): shared/validation_1.py _render_spec_error. 1785 -> 1791.
    # Lane w45-s4 item 1: generation/managed_submit_1.py +3 (_v4_failed_receipt, _v4_health_sentence, _v4_upload_sentence). 1791 -> 1794.
    # Lane w45-s4 item 2: image/workflow_1.py +1 (_image_root_refusal). 1794 -> 1795.
    # Lane w45-s4 item 4: image/model_files_1.py +2 (_image_model_missing_before_w45, _image_model_missing extended). 1795 -> 1797.
    # Lane w45-s4 item 6: image/workflow_1.py +1 (_unregistered_target). 1797 -> 1798.
    # Lane w45-s6 item 1: voice/voice_1.py +1 (_voice_read_roots: the project's one read list for voice clips). 1798 -> 1799.
    # Lane w45-s6 item 2: voice/voice_1.py +1 (_audio_route_fault: an unmapped Audio error is files_unavailable or internal_error, never engine down). 1799 -> 1800.
    # Lane w45-s6 item 3: new generation/take_owners_1.py +9 (_audio_route_fault moved here from voice_1 (net 0), _take_owner_module, _take_owners, _take_admit, _take_settle, _take_release, _TAKE_INTERRUPTED, _TAKE_INTERRUPTED_CAUSE, _take_interrupted_note), voice_1 +1 (_voice_run_started), music/generate_1 +1 (_music_gen_held_elsewhere). 1800 -> 1810.
    # Lane w45-s7 item 1 (HER-101): generation/job_authors_1.py +1 (_vary_cell_note: a Vary cell is Hermes' against the tool's grant). 1810 -> 1811.
    # Lane w45-s8 item 3: generation/take_owners_1.py +3 (_take_worker, _take_wake, _take_start_failed), voice_1 +2 (_VOICE_WORKER, _VOICE_FAILED), music/generate_1 +1 (_MUSIC_GEN_WORKER). 1810 -> 1816.
    # Owner merge w45 (s7 + s8): both lanes started at 1810; +1 (s7) and +6 (s8) are disjoint names. -> 1817.
    # Lane w45-s10 item 2: generation/model_catalog_1.py +2 (_KREA2_SUBMIT_PROFILES, _KREA2_SPEC_FOR_CATALOG, _krea2_spec_for_catalog, _catalog_submit_rows: each image row names its submit tool). 1817 -> 1821.
    # Lane w45-s10 item 3: shared/paths_1.py +4 (_FOLDER_REFUSAL_HERMES, _folder_scope_name, _folder_approved_elsewhere, _refused_folder: one folder_not_approved answer naming the folder). 1821 -> 1825.
    # Lane w45-s10 item 5: generation/jobs_1.py +3 (_READY_COLLECT_FAILED, _READY_COLLECT_TASKS, _ready_collect_done: a bring-home is never cancelled by the list timeout, a failed one is answered). 1825 -> 1828.
    # Lane w45-s11 item 1: generation/jobs_1.py -3 (_READY_COLLECT_FAILED, _READY_COLLECT_TASKS, _ready_collect_done) +8 (import concurrent.futures, import threading, _READY_COLLECT_IN_FLIGHT_MAX, _READY_COLLECT_DEADLINE_SECONDS, _READY_COLLECT_FAILED_MAX, _ReadyCollectService, _ReadyCollectDeadline, _READY_COLLECT_SERVICE: one long-lived bring-home service). 1828 -> 1833.
    # Lane w45-s11 item 2: shared/paths_1.py +6 (_refusal_text_spec, _refusal_text, its exec_module, _FOLDER_REFUSAL_FOLDER_MAX, _FOLDER_REFUSAL_NAME_MAX, _FOLDER_REFUSAL_MAX: a folder refusal names only the scope asked, bounded and one line). 1833 -> 1839.
    # Lane w45-s11 item 4: image/edit_1.py +1 (_edit_refusal: the artist's message and the agent's hint side by side). 1839 -> 1840.
    # Lane w46-a items A1-A3: new generation/video_line_1.py +50 (the video-take line: store, admission wrapping _v4_submit_route append-only, starter thread fs-video-line, router.on_startup wake). 1840 -> 1890.
    # Lane w46-a item A4: generation/video_line_1.py +9 (_vq_wake_if_waiting, _vq_scoped, _vq_jobs_for_scope and the append-only wraps of _poll_route, _cancel_route, _video_jobs_for_scope with their *_before_line names). 1890 -> 1899.
    # Lane w45-s19 item 4: generation/take_owners_1.py +1 (_AUDIO_FAULT_LOG: the exception class goes to the log, never the page), music/generate_1.py +1 (_music_gen_start_failed). 1840 -> 1842.
    # Lane w45-s20 item 1: generation/job_authors_1.py +2 (GRANT_KINDS, _grant_binding_tables: a Hermes grant is bound to its owner,
    # route kind and operations; vary_grant_ops). Body changed: _bridge_job_note (bound, first note wins), _job_authors_connect. 1840 -> 1842.  Owner merge w45: s19 and s20 each +2 -> 1844.
    # w45-s24: one owner-and-state pending query; Jobs also reports publication deadlines.
    # w45-s27: one retry-state lock; selector snapshots and prunes synchronized retries.
    # Owner merge w47 (1.1.2 fixes into the 1.2.0 line): w46 +59 and w45 +6 on 1840 -> 1905.
    # Lane w47-q1 item 1: generation/video_line_1.py +5 (_vq_cancel_intent, _vq_begin_submit, _VQ_CANCEL_WAIT_SECONDS,
    # _vq_cancel_outcome, _vq_settle_cancel: a cancel while starting is kept and settled); item 3: +1 (_vq_waiting_total). 1905 -> 1911.
    # Lane w47-r1 item 1 (cr48 H1): new generation/video_line_settle_1.py (the 800-line cap) takes _vq_settle_cancel and
    # adds +10 (_vq_settling_here, _vq_unsettled, _vq_run, _vq_settle_pending, _vq_has_work, _VQ_CANCEL_PENDING_TEXT,
    # _vq_pending_receipt, _vq_cancel_truth, _VQ_ENDED, _vq_ledger_ended: an unsettled cancel is settled after any crash). 1911 -> 1921.
    # Lane w47-r1 item 2 (cr48 M1): new generation/video_line_order_1.py +6 (_vq_admit_or_start, _vq_prepare_waiting,
    # _vq_recover_preparing, _vq_direct_submit, _vq_start_direct, _vq_drop_direct: a direct submit is decided in the
    # line's write transaction); video_line_1.py -2 (_vq_busy, _vq_admit_request: the look outside it). 1921 -> 1925.
    # Lane w47-r1 item 3: video_line_1.py +1 (_VQ_STARTING_DEADLINE_SECONDS = V4_LOST_SUBMIT_LIMIT_SECONDS: a hung
    # starter's take is recovered). 1925 -> 1926.
    # Lane w47-s1 (take line invariants, cr49 H4 H5 H6 M3): video_line_1.py +5 (_VQ_BUSY_SECONDS, _VQ_UNSETTLED,
    # _VQ_NEVER_SENT_SQL, _vq_prune, _vq_reserved_claim), video_line_settle_1.py +2 (_vq_claim_live,
    # _vq_decide_starting; _vq_recover moved there, net 0), video_line_order_1.py +6 (_VQ_BUSY_TEXT, _vq_busy_answer,
    # _vq_prepare_claimed, _vq_fenced_insert, _VQFenced, _vq_after_direct). 1926 -> 1939.
    # Lane w47-t1 (cr50 H7-H10): video_line_1.py +1 (_VQTimedLock: the line mutex taken with a bound; _VQ_DB_LOCK
    # rebound, net 0); new video_line_worker_1.py (the 800-line cap) takes _vq_worker and _vq_step (net 0) and adds +10
    # (_VQ_STEP_SECONDS, _VQ_STEP_HARD_SECONDS, _VQ_STEP_BOX, _vq_worker_stale, _vq_give_up, _vq_abandon, _vq_loop_run,
    # _vq_run_step, _vq_claim_fenced, _vq_bounded: bounded steps, a stale starter replaced); video_line_settle_1.py +2
    # (_vq_reconcile_ended, _vq_unsettled_any: every unsettled cancel reconciled against the ledger); managed_submit_1.py
    # +4 (V4_LOCAL_SUBMIT_TIMEOUT_SECONDS, V4_SUBMIT_TIMEOUT_CAUSE, _v4_cas_unsent, _v4_submit_timed_out: the
    # submitting -> sending compare-and-set and the hard submit bound); video_line_settle_1.py +1 (_vq_wake_if_work: a
    # committed admission wakes the starter on every way out). 1939 -> 1957.
    # w47-u1: +29 (new video_line_engine_1.py; _v4_uncancellable, _v4_give_up_sending, _vq_admit_shielded,
    # _VQ_SETTLE_LEASE_SECONDS, _vq_lease_expired, _vq_settles_due; names in the sha comment above). 1957 -> 1986.
    # w47-v1 (cr61 H14/H15): +9 (video_line_engine_1.py _VQ_TOMB_WATCH_SECONDS, _vq_tomb_maybe, _vq_tomb_watch_state,
    # _vq_tomb_watcher, _vq_tomb_watch_start, _vq_tomb_watch, _vq_stop_before_engine, _vq_stop (starter + watcher);
    # managed_submit_1.py V4_SUBMIT_UNREAD_CAUSE). 1986 -> 1995.
    # w47-q2: shared/settings_1.py +4 (_settings_idle_spec, _settings_idle_module, its exec_module: generation/engine_idle.py;
    # _settings_minutes_read: GET/PUT /settings carry unload_after_minutes). 1995 -> 1999 (after w47-v1).
    # w47-q3: shared/paths_1.py +3 (_win_io_spec, _win_io, its exec_module: the one Windows file-sharing retry rule,
    # studio_core/win_io.py, for every route area). 1999 -> 2002.
    # Model choices (MOD-059): new generation/model_choices_1.py +11 (_load_model_choice_module, _model_choice_module,
    # _MODEL_CHOICES_ENGINE_SECONDS, _MODEL_CHOICES_MAX_FILES, ModelChoicesValidationRoute, model_choices_router,
    # ModelChoicesRequest, _model_choices_live, _model_choices_answer, the route model_choices, its include_router).
    # No existing declaration changed. 2002 -> 2013.
    # Take length (VID-214): new generation/take_length_1.py +7 (_load_take_length_module, _take_length_module,
    # TakeLengthRequest, _take_length_manifest, _take_length_named_rules, _take_length_answer and the route
    # generation_take_length). No existing declaration changed. 2013 -> 2020.
    # Control catalog (GEM-245, lane l130-catalog): new generation/controls_1.py +18 (its two aliased imports ast and
    # typing, _load_controls_module, _controls_module, _CONTROLS_ARTIST, ControlsRequest, _controls_timeline_verbs,
    # _controls_image_entries, _controls_artist, _controls_sources, _controls_catalog, _controls_routes,
    # _controls_free_keys, _controls_field_ok, _controls_check, _controls_tool_schemas, _controls_answer and the route
    # generation_controls). No existing declaration changed. 2053 -> 2071.
    # Lane l130-video item 2 (VID-005/VID-008): +1 generation/h3_controls_1.py _h3k_admit_sampling (a sampler or scheduler
    # beyond the 1.2.6 three / two is checked against the live engine before the ledger). 2053 -> 2054.
    # Lane l130-video item 5 (MOD-059): +2 generation/h3_controls_1.py _h3_files_admit, _h3_files_apply. 2054 -> 2056.
    # Lane l130-video item 6a (VID-226, SeedVR2 upscale): +5 bootstrap_1.py _sv2_module, _sv2_profile; video_upscale_1.py
    # _SV2_SETTING_FIELDS, the _SV2_ONLY/_VSR_ONLY pair, _vsr_method_module. 2056 -> 2061.
    # Lane l130-video item 6b (VID-010, LBH at any size + Refine): +2 bootstrap_1.py _h3u_module, _h3u_profile. 2061 -> 2063.
    # Wave-1 integration (lane130/int): catalog +18 and video +10 on 2053 add up. 2053 -> 2081.
    # Release 1.2.7: PR #22 (audio effects, 2053 -> 2073) and wave 1 (2053 -> 2081) on one head: 2053 + 20 + 28 = 2101.
    # Sample rollback on POSIX: +1 in projects/sample_1.py (_SAMPLE_TOMBSTONE_NAME). 2101 -> 2102.
    # ComfyUI on another computer: +2, image/model_files_1.py _image_engine_model_lists and image/loras_1.py
    # _image_engine_elsewhere. 2102 -> 2104.
    # Review of that change: +1 image/model_files_1.py _image_engine_lists_origin (the engine's lists are kept per address).
    # 2104 -> 2105.
    # One mark for every kept engine list: -1 image/model_files_1.py _image_engine_lists_origin; +4 _IMAGE_ENGINE_LISTS_FROM,
    # _image_engine_lists_from, _image_engine_lists_kept, _image_engine_lists_local. 2105 -> 2108.
    # An engine that does not answer: +1 image/model_files_1.py _image_engine_lists_drop. 2108 -> 2109.
    # Delete a take: +55 generation/take_delete_1.py (its imports, the removed-mark store, the plan with its check file,
    # the two routes and the removed-ids route, and the wrappers that leave a removed take out of the Jobs list, the Media
    # feed, the take resolver and the comparison file lookup). No existing declaration changed. 2102 -> 2157.
    # Delete a take after the independent review: +12 generation/take_delete_1.py (the check file's exact name and text,
    # the bound on known projects, the path key, the ledger read across scopes, the other takes at the same path, the
    # request mentions, the cut and slot use). 2157 -> 2169.
    # Delete a take after the maintainer's answer in #51: +2 generation/take_delete_1.py (_take_delete_base_timeline_enrich,
    # _timeline_enrich: a deleted take is not swapped in or put into a cut). 2169 -> 2171.
    # The trash moved into the backend (studio_core/os_trash.py; the user's word on Windows: a folder grant for a path the
    # backend knows was confusing): -10 (the check file's four constants, its three helpers, TakeDeleteLeft, the secrets and
    # re imports), +6 (importlib.util, the os_trash load in three statements, _take_trash, _take_delete_still_planned).
    # 2171 -> 2167.
    # #41 (2102 -> 2109) and delete a take (2102 -> 2167) on one head: 2102 + 7 + 65 = 2174.
    # Delete a take, review of 2a3d07c: +4 generation/take_delete_1.py (the contextlib import, _TAKE_DELETE_RUNNING,
    # _TAKE_DELETE_RUNNING_GUARD, _take_delete_one_at_a_time: one delete of a take at a time). 2174 -> 2178.
    # Then +6 there (_take_delete_base_vsr_source, _vsr_source, _take_delete_base_h3f_source, _h3f_source,
    # _take_delete_base_scene_file, _scene_file: a removed take is no source of an upscale, a finish or a scene analysis).
    # 2178 -> 2184.
    # Model downloads: new generation/model_download_1.py (+37: the state file and the download line, the plan per family,
    # the engine's lists, the three routes with their request models). 2109 -> 2146.
    # Only into a folder the engine reads: -1 _dl_dest; +4 _dl_engine_folders, _DlRefused, _dl_same_folder, _dl_target.
    # 2146 -> 2149.
    # Plain model files only: +4 _DL_FOLDERS, _DL_SEGMENT, _DL_DEVICES, _dl_plain. 2149 -> 2153.
    # Free space for the whole set: +1 _dl_space_short. 2153 -> 2154.
    # A folder the engine names is compared by its text: +3 _dl_key, _dl_local, _dl_our_names. 2154 -> 2157.
    # Delete a take (2109 -> 2184) and the model downloads (2109 -> 2157) on one head: 2109 + 75 + 48 = 2232.
    # A job stays with the engine that took it: +3, generation/lifecycle_1.py _comfy_job_engine and
    # generation/video_line_engine_1.py _vq_tomb_engine, _vq_tomb_look. 2109 -> 2112.
    # A cancel ends a take whose engine is gone (review #56): +1 generation/lifecycle_1.py _engine_gone_cause. 2112 -> 2113.
    # dev (2232, with delete a take and the model downloads) and a job stays with its engine (+4) on one head: 2236.
    # A job ended here has its prompt stopped on its engine once that engine answers again (#56 follow-up): +5
    # generation/video_line_engine_1.py _VQ_ENDED_TABLE, _vq_ended_keep, _vq_ended_live, _vq_ended_any, _vq_ended_pass.
    # 2236 -> 2241.
    # Two processes looking at once ask about one such tombstone once (a claim in the store): +1
    # generation/video_line_engine_1.py _VQ_ENDED_CLAIM_SECONDS. 2241 -> 2242.
    assert len(declarations) == 2242
    # Lane p13c-safe item 1: body changed: recipe_stamp (_rebase_pending_refusal before the confinement; the
    # refusal answers reason_code project_rebase_pending), _stamp_v4_take (the published take at the old place).
    # 1445 unchanged; sha 42cbdc54.. -> 3cb8bcfb..
    # Lane p13c-safe item 2: body changed: _media_trim (a _RebasePending destination answers its message with
    # reason_code project_rebase_pending). 1445 unchanged; sha 3cb8bcfb.. -> 434b81ba..
    # Lane w14-dlv item 3 (BCK-036): class changed: TimelineExportRequest.quality gains the ProRes family
    # prores_proxy / prores_lt / prores_422 / prores_4444xq (Apple's order). 1445 unchanged; sha 434b81ba.. -> e5e5da61..
    # Lane w14-dlv item 4 (CUT-069): class changed: TimelineExportLoudness gains lra_lu (1..20 LU, default 11,
    # null = Off). 1445 unchanged; sha e5e5da61.. -> 5b0267c1..
    # Lane w14-shell item 2 (FRM-008, MED-046): body changed: _recent_project_facts (item_count = the Media listing's
    # files_found via _scan_media_roots; scenes no longer count). 1445 unchanged; sha 434b81ba.. -> 5569900a..
    # Lane w14-fix item 1 (SCR-071, S1): body changed: projects_script_review's undo is by the caller (_film_caller)
    # and admits only scenes in the review record (store.change undo_scenes); docstring of ScriptReviewRequest.
    # 1445 unchanged; sha 926d5eae.. -> 213668ea..
    # Lane w14-fix item 2 (SCR-071, S2 + S3): class changed: ScriptReviewRequest gains expected_hermes_revision
    # (int >= 0 | null), passed to store.review. 1445 unchanged; sha 213668ea.. -> 4386fef1..
    # Lane w14-fix item 3 (SCR-071, S5): body changed: _script_change (write_fountain), projects_script_import and
    # projects_script_restore pass wholesale= to store.change. 1445 unchanged; sha 4386fef1.. -> 2e94739e..
    # Lane w14-fix item 5 (SCR-071, S4): body changed: _script_change's answer carries review_saved (bool) from
    # store.change. 1445 unchanged; sha 2e94739e.. -> f9869f0d..
    # Lane w15-scr item 1 (SCR-072): see the count above (_script_by; who = _script_by; ScriptReviewRequest.by).
    # sha f9869f0d.. -> 71e55817..
    # Lane w16-mus: see the count above (music/generate_1.py). sha 71e55817.. -> 30b09eaf..
    # Lane w16-scr item 3 (SCR-073): class changed: ScriptReviewRequest gains base_revision (int >= 0 | null), passed
    # to store.review (review_stale_base); body changed: _script_error answers review_stale_base with 409.
    # 1445 unchanged; sha 71e55817.. -> 6b95b1f0..
    # Maintainer review (W-16 merge): music/generate_1.py seed_twice refusal states the fact instead of an instruction
    # (test_no_instruction_texts); declaration count unchanged, hash recomputed.
    # Lane w17-acre item 3: see the count above (_music_gen_seconds_by_job, _video_media_for_scope). sha 0ce98a9d.. -> bf2012b2..
    # Lane w18-amapc item 1: see the count above (song map words migration). sha bf2012b2.. -> 8e88239d..
    # Lane w19-g1fresh: see the count above (dependency readiness). sha 8e88239d.. -> c3a16a26..
    # Lane w19-g2rel (IMG-104): shared/errors_1.py _IMAGE_FILM_ERROR_MESSAGES gains image_state_not_private (a copied
    # home's receipt-key files without their private ACL, named instead of the blanket text); no declaration added.
    # sha 8e88239d.. -> 74220673..
    # Lane w19-g7hermes item 5: see the count above (projects/use_in_cut_1.py). sha 8e88239d.. -> 30e07690..
    # Lane w19-g7hermes item 6: see the count above (_image_producer_root for Hermes; it checks the cached project with
    # read_cached_project_operations, the handoff the producer routes take). sha 30e07690.. -> e3018f07..
    # Lane w20-dlv item 3 (CUT-006, HER-047): body changed: _timeline_export_jobs claims this plugin instance's queue slot
    # (export_jobs.ExportJobs.claim_slot; the store is the one queue of every process). Count unchanged; sha 8e88239d.. -> 6f518752..
    # Lane w20-dlv items 4-5: see the count above (_timeline_export_jobs_knowing, _export_jobs_for_scope). sha 6f518752.. -> 52fee7a1.. -> d2d7bfd0.. (_export_jobs_for_scope: a project not in the recent list has no render queue) -> 504e4341.. (item 6)
    # Lane w20-img item 1: see the count above (Generate x N run folded into one job). sha 8e88239d.. -> 5ca2a649..
    # Lane w20-img item 1: body changed: image/producer_1.py image_producer_cancel (Stop on the run's row stops every member, helper in producer_models_1.py). sha 5ca2a649.. -> c13bb552..
    # Lane w20-img MOD-006: body changed: image/workflow_1.py image_workflow_health (a JSON-caption target is probed with a neutral caption). sha c13bb552.. -> 1684b33e..
    # Lane w20-vid item 2 (VID-061): body changed: _projects_state_with_output lists the project output folder among
    # approved_roots (_with_output_root, as submit admission). Count unchanged; sha 8e88239d.. -> 1893aff1..
    # Lane w20-cat item 3: see the count above (paid providers behind generation/paid_loader.py). sha 8e88239d.. -> c1c2ba40..
    # Lane w20-cat item 5: see the count above (ffmpeg locator in shared/constants_1.py). sha c1c2ba40.. -> 3167e0c9..
    # Lane w20-song (CUT-144): body changed: projects/timeline_export_1.py _timeline_export_bound_resolver binds a song
    # whose original still has the pinned sha256 to that file for the render (never the analysis cache's playback copy).
    # Count unchanged; sha b0fec3e3.. -> 88b586ba.. (merge onto integrate/b)
    # Lane w20-plan item 2: see the count above (planning/plan_1.py, the shot record). sha 8e88239d.. -> 455fb918..
    # Lane w20-plan item 6: see the count above (planning/plan_1.py, elements with versions). sha 455fb918.. -> d050f0bf..
    # Lane w20-plan2 contracts 1/2: bodies changed (_shot_plan_read migrates cameras, _shot_plan_write resolves elements,
    # _elements_write passes the shots' references). 1520 unchanged. sha d050f0bf.. -> 9045b36e..
    # Lane w20-plan2 Previz stage 1: see the count above (planning/previz_1.py). sha 9045b36e.. -> 89831f20..
    # Lane w20-plan2 review finding 2: every planning read/write through planning/store.py (see the count). -> f32215d1..
    # Merge of w20/plan onto integrate/b: sha 88b586ba.. + f32215d1.. -> 145facc1..
    # Lane w21-pkg item 4: see the count above (projects/sample_1.py, Sample film). sha b0fec3e3.. -> b5a957b6..
    # Lane w21-pkg item 4 (bench): body changed: projects_sample_open places the sample's clips (Cut streams folder
    # clips, not stills), _sample_copy copies them. Count unchanged; sha b5a957b6.. -> ae6baf6e..
    # Merge of w21/pkg onto integrate/b: -> a8473eff..
    # Lane w21-rel item 4 (AUD-145): see the count above (Music/Voice generate request_id receipts). sha b0fec3e3.. -> 65c8de16..
    # Merge of w21/rel onto integrate/b: -> 3d6a1111..
    # Lane w22-pv SCR-080/081/082 (review codex3 F3/F4/F5): class changed: PrevizCameraRequest gains expected_revision
    # (int >= 0 | null, required by the route); bodies changed: _previz_save (one both-or-neither commit),
    # _previz_hermes (a set-less proposal for a camera-only change), _previz_camera (revision check), _previz_review
    # (sparse undo, lens with the camera). Count unchanged; sha 3d6a1111.. -> f04e34b3..
    # Lane w22-cut item 1 (CUT-177): see the count above (media_thumb by ref, the media routes' server-list check).
    # sha 3d6a1111.. -> debb4404..
    # Lane w22-cut item 3 (CUT-176): see the count above (_timeline_export_store_ok); _request_roots_narrowed: the server-list hold only for the page with project_ref. sha debb4404.. -> f4e17f59..
    # Lane w22-cut item 4 (CUT-006 polish): see the count above (_timeline_export_files_missing). sha f4e17f59.. -> 66ea7a1d..
    # Merge of w22/cut onto integrate/b (after w22/pv): sha f04e34b3.. + 66ea7a1d.. -> c65a2cbd..
    # Lane w22-dlv items 2-3: see the count above (Sample film preflight, rollback, plan seed; /dependencies tools).
    # Changed by w22-dlv: sha 3d6a1111.. -> a917f0ab..
    # Merge of w22/dlv onto integrate/b: sha c65a2cbd.. + a917f0ab.. -> 67071d7c..
    # Owner merge W-22 (BCK-216): _requirement_module maps pillow -> PIL. sha 67071d7c.. -> 032cf204..
    # Lane w23-vsr (VID-153): see the count above (generation/video_upscale_1.py, RelayVSR video upscale). sha 032cf204.. -> c5740e5b..
    # Lane w23-vsr bench finding: body changed: _vsr_source (a take unknown to this ledger is a named refusal, not a 500). -> 76c02f25..
    # Lane w23-vsr full-suite finding: V4_ROUTE_REASON_MESSAGES vsr_memory states the fact (test_no_instruction_texts). -> 00e00b3c..
    # Lane w23-bins (CUT-180): class changed: TimelineReadRequest.detail gains "cuts" (Media's facts of every cut);
    # bodies changed: projects_timeline_read (the cuts answer), _timeline_enrich (a nested cut's media_info from the
    # document). Count unchanged; sha 032cf204.. -> 7aed42d4..
    # Lane w23-first item 1 (BCK-216): see the count above (clean Sample film, first open lands on Cut). sha 032cf204.. -> 22f5bcdb..
    # Owner merge W-23 (vsr + bins + first + img onto integrate/b): sha -> d3e6fc5d..
    # Lane w23-subs: see the count above (projects/subtitles_1.py); class changed: TimelineExportRequest gains subtitles
    # files|burn|off; body changed: projects_timeline_export (the cut's subtitles into the package). sha 032cf204.. -> 62026238..
    # Owner merge W-23 (pvlook + subs onto integrate/b): sha d3e6fc5d.. + 62026238.. -> e5bd6631..
    # Owner HER-086: every Hermes tool filmsuite_* -> continuo_*, toolset filmsuite -> continuo (names in
    # docstrings, descriptions and refusal texts). Count unchanged; sha e5bd6631.. -> 5fda9a3b..
    # Lane w24-models items 1/2/4: see the count above; bodies changed: _image_live_model_files / _image_live_loras record
    # the engine's lists for model_availability, image_producer_submit refuses model_file_missing, _render_spec_v2_catalog
    # and the submit request model read files through ComfyUI's view. sha 5fda9a3b.. -> 4ebb0eae.. -> cfb2a6b5.. (item 3: projects_create/open/open_recent bodies) -> bef7adf8.. (item 5: _image_model_missing re-reads the engine list once before refusing) -> e54a5247.. (image_producer_model_files answers local when the engine is down)
    # Changed by w24-h3img (MOD-011): image/edit_1.py _EDIT_FAMILY_MODULES gains the P-H3 crop edit target;
    # image/workflow_1.py workflow-submit asks a target's adapter for memory_check (p_h3_memory before the ledger).
    # Count unchanged; sha 5fda9a3b.. -> ad032928..
    # Owner merge W-24 (models + h3img): sha recomputed after both -> 9d790adf..
    # Lane w24-media (Name sort, Premiere's Icon View Name): class changed: MediaFeedRequest.sort gains "name"; body
    # changed: _media_order_key (the shown name, digit runs by number, 64 floats). Count unchanged; sha 5fda9a3b.. -> 0c11b0e3..
    # Owner merge W-24 (+ media): sha recomputed -> 59e80e30..
    # Lane w24-krea (Krea 2 Edit): image/edit_1.py _EDIT_FAMILY_MODULES gains the two Krea 2 Edit targets
    # (krea2-edit-kroma-v1, krea2-edit-turbo-v1 -> generation/krea2_edit_adapter.py). Count unchanged; sha 5fda9a3b.. -> c82242ea..
    # Owner merge W-24 (+ krea): sha recomputed -> 91373451..
    # Changed by w24-rest: AUD-066 (song_map_1.py +2, body changed: the song-map route writes/skips the transcription
    # draft); IMG-046/GEM-056 (jobs_1.py _image_runs_folded: a settled run with a failed member is failed with its reason;
    # bootstrap_1.py V4_ROUTE_REASON_MESSAGES gains out_of_memory). sha 5fda9a3b.. -> 7808c1bc..
    # Changed by w24-rest (VID-030/035): media/take_file_1.py (_media_take_has_file), feed_1.py has_file. -> ad341919..
    # Changed by w24-rest (previz label): previz_1.py _previz_figure_label / _previz_shot_number. -> f532e39d..
    # Changed by w24-rest (Deliver QC a/f): body changed: _timeline_export_done_folder (the job's own answer folder wins
    # over the settings-keyed process record). Count unchanged. -> a1ff692f..
    # Changed by w24-rest (CUT-006 card size): body changed: projects_timeline_export (result.bytes = the package's own
    # files). Count unchanged. -> e0e36aa5..
    # Changed by w24-rest (Jobs parity): generation/jobs_audio_1.py (+7, see the count). -> e425a599..
    # Owner merge W-24 (+ rest): sha recomputed -> fd746074..
    # Lane w24-edit2 merge of integrate/b f05e03a0 (models, h3img, media, krea) onto w24-edit (paste_for): sha recomputed -> 74a880b1..
    # Lane w24-edit2 (Sky Replacement): image/edit_1.py image_edit_result's proof names the Sky settings + facts. Count unchanged; sha 74a880b1.. -> dc3124fc..
    # Lane w24-edit (maintainer acceptance finding): image/edit_1.py image_edit_result body changed (stitch gets
    # the contract's paste_for: Restyle through its matte, the area edits seam=). Count unchanged; sha 5fda9a3b.. -> c0fb0ac3..
    # Owner merge W-24 (+ edit, edit2): sha recomputed -> 742ab047..
    # Changed by w24-rest (refused is not failed): body changed: _job_refusals_for_scope (state refused); value changed:
    # _JOBS_DISMISSABLE gains refused (cleared like a failure, never counted). Count unchanged. -> bea5db46..
    # Owner merge W-24 (+ rest3): sha recomputed -> 001becdc..
    # Changed by w25-cutfix: new media/routes_1.py helpers (_media_picture_sha256: a folder picture's sha256), body changed:
    # _scan_media_roots, _image_media_for_scope (source_sha256), _recent_with_facts (folder for equal names),
    # _sample_build (the copy's folder name). -> ef97cd68..
    # Lane w25-imgfix item 1 (IMG-212): jobs_1.py +1 _image_job_model_label, body changed _image_jobs_for_scope -> 6a64d418..
    # Lane w25-imgfix item 2 (IMG-212): jobs_dismiss_1.py +2 _JOBS_PROCESS_STARTED/_job_interrupted, body changed
    # _jobs_mark_dismissed -> ba4f4c74..
    # Lane w25-imgfix P0: body changed _job_interrupted (a job_lost failure = the engine lost the prompt) -> 4de876fc..
    # Owner merge W-25 (cutfix + imgfix): sha recomputed -> 0181a8cd..
    # Owner merge W-25 audio2 + w26-player (W26Model state names the model): sha recomputed
    # Lane w27-rows item 1 (VID-154 rest): body changed projects_state_write (a save that kept the revision announces
    # no shoot.changed). Count unchanged; sha 3b014df5.. -> 35feb680..
    # Lane w27-rows item 2 (IMG-216): body changed _job_workflow_labels (catalog workflow descriptors named by family /
    # variant; the import workflow reads "Import"). Count unchanged; sha 35feb680.. -> 66c4dded..
    # Lane w27-rows item 4 (AUD-151): media/routes_1.py +1 _media_dir_is_export_package, body changed _scan_media_roots
    # (an export package lists its film only). sha 66c4dded.. -> fc86773a..
    # Lane w27-rows item 5: generation/lifecycle_1.py +1 _submit_normalised, body changed submit. sha fc86773a.. -> 7c42bac5..
    # Lane w27-rows IMG-213 exports: body changed projects_timeline_export (notes the job's author). sha 7c42bac5.. -> 290ff24d..
    # Lane w27-rows item 6 (CUT-043): body changed _voice_to_cut (re-ducks the music in the same revision). sha 290ff24d.. -> cc41c637..
    # Lane w27-rows item 6 (VOICE-1): body changed _voice_run_one (a failed take notes its cause for Jobs). sha cc41c637.. -> ac1ab006..
    # Lane w28-fix item 2a (IMG-218): body changed image_workflow_submit (reserves the rule names, answers result_name).
    # Count unchanged; sha ac1ab006.. -> d75e8484..
    # Lane w28-fix item 3 (IMG-220): body changed image_workflow_submit (/free first through rife_comfy.free_when_idle when
    # the adapter's free_first says another model holds the GPU). Count unchanged; sha d75e8484.. -> ef2e0598..
    # Lane w28-fix item 4c (VID-159): body changed video_take_upscale (project_ref alone or project_id alone names the
    # project, its folders and output). Count unchanged; sha ef2e0598.. -> 8ff5aeff..
    # Lane w28-fix item 5b/5c (HER-TXT-2/3): body changed music_interpretation_write (names unknown / missing body keys);
    # suite_bridge SCRIPT_VIEWS (one table for the check and the description). Count unchanged; sha 8ff5aeff.. -> bd8afec4..
    # Lane w29-fix2 IMG-221: new image/edit_result_1.py (shared, kept result build) and image_edit_result's body (build()
    # through it). Count 1690 -> 1694 above; sha bd8afec4.. -> 0b036870..
    # Lane w29-fix2 IMG-221 widen (backend freeze): bodies changed media_feed, media_prepare, media_frame, _media_trim (ffmpeg,
    # ffprobe and the ledger reads in worker threads, never on the event loop). Count unchanged; sha 0b036870.. -> d7b6d529..
    # Lane w30-fix3 item 3: the new async gate (+2 above) and 38 async route bodies take the root lock through it
    # (async with _IMAGE_FILM_ROOT_LOCK_ASYNC; critical sections unchanged). sha d7b6d529.. -> b0e66a00..
    # Lane w30-fix3 item 4 (VID-165): h3_sound_check's body answers a duration out of range as a Duration problem
    # (problem_field duration_seconds, duration_range), never the sound sentence. Count unchanged; sha b0e66a00.. -> 53b73b22..
    # Lane w31-fix4 item 0 (IMG-217): _announce_image_jobs' body names the submit's sender (by hermes|artist); item 1
    # (MED-100): +1 _media_workflow_extras above and _image_media_for_scope's body adds it. sha 53b73b22.. -> 3b4858ee..
    # w31-fix4 item 3 (IMG-223): +_workflow_refusal, image_workflow_submit body. sha 3b4858ee.. -> 0f7fcd27..
    # Lane w32-rel item 1 (BCK-224): +3 in projects/sample_1.py above; bodies changed _sample_rollback (removes only
    # what the build made), projects_sample_open (build start time, kept-folder answer). sha 0f7fcd27.. -> d417a2f2..
    # Lane w33-rel2 item 0 (BCK-226): +14 in projects/settings_1.py above; body changed projects_settings_output (records the
    # artist's hand choice on this computer), _manifest_roots_of (a refused output folder is no root). sha d417a2f2.. -> e3249f7f..
    # Lane w33-rel2 item 1 (BCK-227): +4 above; bodies changed projects_recent, projects_create, projects_open,
    # projects_open_recent, projects_state, projects_state_write, projects_metadata, projects_settings_output,
    # _projects_state_with_output, _projects_open_with_folders, _projects_open_recent_with_folders,
    # projects_timeline_export_status, projects_timeline_export_cancel (store work in asyncio.to_thread); errors_1.py
    # _PROJECT_ERROR_MESSAGES gains project_busy. sha e3249f7f.. -> 375689eb..
    # Lane w33-rel2 item 2 (VID-169): +7 above; body changed _v4_poll_route (a local submitting row without a prompt id
    # whose submit is gone goes to _v4_recover_lost_submit). sha 375689eb.. -> ffc0f01f..
    # Lane w34-sec item 1: +4 above; body changed resolve_approved_path (remote spellings refused on the text, a remote
    # root skipped), _chain_env.pull_still and _chain_measure_sync (the stored guide via _chain_stored_guide),
    # _timeline_export_files_missing (+project_id; remote = missing, else confined), _vsr_project_directory (local text
    # and a project.json naming the project_id). sha ffc0f01f.. -> 9a98ad89..
    # Lane w34-sec item 2: +3 above; body changed _media_trim (_trim_destination_new before the work, _publish_new_file
    # instead of os.replace). sha 9a98ad89.. -> 9194d53d..
    # Lane w34-sec item 3: +1 above; body changed projects_timeline_write, projects_timeline_apply, _timeline_audio_place,
    # _chain_apply_sync, projects_review_start/note/decide (the author through _caller_by). sha 9194d53d.. -> cc92fb83..
    # Lane w35-ui items 2 + A (55ce6565 suite_bridge, 28a55290 voice/voice_1.py): bodies changed; the sha was left
    # at ffc0f01f.. (2fb8f437.. at 8d032f21). Lane w35-ui-3 #11: +6 in generation/recipe_1.py above; bodies changed
    # ImageWorkflowSubmitRequest (optional title), image_workflow_submit (writes the title, answers it), image producer
    # submit/status (title of a workflow job), _image_jobs_for_scope / _image_media_for_scope / the media control source
    # (label = the human title). sha ffc0f01f.. -> a63af65a..
    # Lane w35-ui-3 #12: +1 _job_workflow_label_unlisted above; body changed _job_workflow_label. sha a63af65a.. -> 2265738e..
    # Lane w35-ui-3 #19: +6 in generation/managed_submit_1.py above (append-only wraps of _v4_destination and _v4_exception).
    # sha 2265738e.. -> 5df26718..
    # Merge integrate-b (w34-sec + w35-ui): both sets above. sha -> e1a18bde541664ae3d665bf9438eb2b06d3c7af808f167d0d088219d4048de1c
    # Lane w36-audio item 1: +2 above; bodies changed MusicAnalyseStartRequest (path optional, track_sha256),
    # _music_analyse_start_sync (by content: one start per file, a finished or failed run answered again). sha e1a18bde.. -> 6ab9afbd..
    # Lane w36-audio item 2: body changed _media_sound_fill (a listed sound file names its take: take_id from its recipe
    # sidecar, as a folder clip). 1749 unchanged; sha 6ab9afbd.. -> 41b5befa..
    # Lane w36-media prep 5: +1 _job_authors_tag; body changed media_feed (by hermes | artist). sha 41b5befa.. -> a58025f1..
    # Lane w38-sdk: dependency-state helper no longer imports the private loader;
    # missing dependencies return the honest combined preparing-or-restart copy.
    # No other route-area AST changed against 21782b94; declaration count is unchanged.
    # Lane w38-demofix: managed_media_1 freeze check also measures local motion (locked-off takes with a
    # small moving region are not frozen) and mirrors the verdict into update['frozen']; count unchanged.
    # Lane w38-sample: sample creation preflights image dependencies and rejects incomplete storyboards.
    # Run 2: projects_recent, both open routes, sample build/repair, and project error mapping changed.
    # Lane w38-fresh3: sample rollback also removes nested .studio-*.tmp leftovers and removes the building marker last.
    # w38 final: sample refusal text states the fact; recent projection tolerates a corrupt registry like list_recent.
    # Lane w39-env item 2: +4 in shared/constants_1.py and env=_child_env(...) on the 14 subprocess calls of the route
    # areas (see the count above); no other declaration changed. sha cab571fd.. -> ba842a99..
    # Lane w39-words item 2 (ae8c56f8): body changed: projects_timeline_apply (projects/timeline_1.py) drops the local
    # `verbs` join of raw op names and labels a write without its own label as
    # `request.label or _timeline_module("words").label_for(ops, by)` (editor's phrases, whole, <= 120 chars). Count
    # 1758 unchanged; no other declaration changed (that file alone at ae8c56f8^ gives ba842a99 back). -> ff5a25c4..
    # Lane w39-p2-tester items 2+4: +2 _comfy_endpoint_module loader (generation/model_catalog_bootstrap_1); bodies changed:
    # models_catalog (engine loader lists + engine fact), models_missing / film_suite_dependencies / image_workflow_health /
    # _unreachable_generation_health / generation_health (engine fact + reason), voice/music/stems docstrings. -> 08b169bb..
    # Lane w39-p2-detail (a37933a8, decided wordings): body changed: _sample_build (projects/sample_1.py) imports the
    # sample script under its file name (History 'Imported Fountain · <file>') and labels the cut 'Sample film opened'.
    # Lane w39-p2-open (8461d716): _PROJECT_ERROR_MESSAGES (shared/errors_1.py) gains project_folder_missing. Count
    # unchanged; no other declaration changed (both files at their parents give 08b169bb back). -> 6d630fc5..
    # Lane w39-p2-previz: bodies changed: _previz_block (planning/previz_1.py; 375b08a7 passes the scene text to pv.block,
    # 9938f204 adds people the action names or introduces in capitals) and _sample_plan (projects/sample_1.py; 6f739cb2
    # blocks every scene and sums cameras_added). Count unchanged; the image_producer_session guard unchanged; no other
    # declaration changed (both files at 20a8f3b4 give 6d630fc5 back, either one alone does not). -> d9f31a46..
    # Lane w39-p4-fix item 1: class changed: MediaThumbRequest (media/models_1.py) gains reframe: bool = False; body
    # changed: media_thumb (media/routes_1.py): with reframe a picture by path answers up to 2048 px (a keyframe's
    # Crop / Pad bake, the renderer's MAX_REFRAME_EDGE; never scaled up) and such a still is not held in the memory
    # cache. Count 1760 unchanged; no other declaration changed (both files at 988a59e8 give d9f31a46 back). -> 36ef5283..
    # Lane w41-safe item 2 (MED-102): the three declarations above and the body of _request_roots_narrowed. -> b4b96b27..
    # Wave w41 merge: bodies changed in three more files, count 1763 unchanged. image/workflow_1.py (img-b F12: the
    # submit caps megapixels at the model's side limit before the snapshot), music/generate_1.py (audio F9: takes and
    # the generate answer carry warnings), voice/voice_1.py (audio F26: the take keeps 600 characters of a refusal, the
    # Jobs cause gets the short form). With these three files at w41/safe the merged tree gives b4b96b27 back; each
    # one alone at w41/safe gives a different value (66260dee, fa77b0d9, e60b0517). -> 9296c870..
    # Lane w41-safe2 item 4 (VID-173): image/import_1.py, ImageImportRequest + `picked` and the body of
    # image_producer_import (a keyframe picked from an unknown folder is imported alone, its folder not approved).
    # Count 1763 unchanged. -> 1d314f5c..
    # Lane w41-qwen2 item 3: body changed image/workflow_1.py image_workflow_submit (the answer carries the adapter's
    # warnings: the Qwen rewriter ran without its system prompt, absent on this machine). Count 1763 unchanged.
    # -> eff76a3b..
    # Lane w41-qwen2 item 4: generation/model_sources_1.py +1 _model_text_sha256, body changed _models_missing.
    # 1763 -> 1764. -> 0361582b..
    # Lane w41-settings item 2: shared/settings_1.py (11 declarations, GET/PUT /settings). 1764 -> 1775. -> e4f4a39d..
    # Lane w41-settings item 3: shared/settings_1.py +2 (POST /settings/test). 1775 -> 1777. -> 5e088fff..
    # Lane w41-settings item 2 fix: _SETTINGS_MESSAGES names the variable through comfy_endpoint.URL_ENV (the one
    # module that names it, test_w22_dlv_texts). Count 1777 unchanged. -> b5ce716f..
    # Lane w41-settings item 2 fix 2: _settings_save_sync writes through ctx.set_config (sys.modules door). -> e09031f0..
    # Lane w41-mac-b item 1 (PR #2 by @ShawnCRMer): dashboard/local_data loaded in shared/constants_1.py (+3), 21
    # records sites read _local_data.records_base(). 1776 -> 1779. -> 134430eb..
    # Lane w41-folders item 1: bodies changed: _models_root (the variable, else the comfy_models setting, through
    # model_catalog.comfy_models), models_missing and model_catalog (a saved folder that cannot be used answers 409
    # comfy_folder_invalid with the fact). Count 1779 unchanged. -> d53fcfa6..
    # Lane w41-folders item 2: shared/settings_1.py, the folders on GET/PUT /settings (+6). 1779 -> 1785. -> d147c426..
    # Lane w45-s1 (+6, listed at the count above). Bodies changed: image/import_1.py (MED-107: the server's own folder
    # list when none is sent; a sent list only narrows it), generation/model_catalog_1.py and comfy_catalog_1.py and
    # image/workflow_1.py health/submit (one image readiness; refusals name control and accepted values),
    # image/producer_1.py and image/workflow_1.py batch runs note their members (MED-108), generation/job_authors_1.py
    # (job_runs: a member is by its run's author), shared/validation_1.py FiniteValidationRoute (HER-100:
    # invalid_render_spec). 1785 -> 1791. -> 57a93bac..
    # Lane w45-s4 item 1: body changed _v4_submit_route (every failed return is a receipt with its cause). 1791 -> 1794. -> 102d64a3..
    # Lane w45-s4 item 2: bodies changed image_workflow_submit (409 project_not_open / the boundary's code), h3_take_finish and video_take_upscale (folder refusal by name). 1794 -> 1795. -> 1c465082..
    # Lane w45-s4 item 3: bodies changed image/edit_1.py _edit_engine_check (the one readiness answer) and image_edit_capabilities (each operation's engine fact), generation/comfy_catalog_1.py generation_health (edit targets). Count 1795 unchanged. -> 73167fcc..
    # Lane w45-s4 item 4: body changed generation_health (the Krea 2 target); image/model_files_1.py _image_model_missing asks the readiness answer for the spec. 1795 -> 1797. -> 30cdb3db..
    # Lane w45-s4 item 5: bodies changed generation_health (unverified_runtime names the versions: runtime_facts + reason) and _image_readiness_module (loads the generation package when a reload dropped it). Count 1797 unchanged. -> e6f08a9c..
    # Lane w45-s4 item 6: refusal texts name their cause: _edit_engine_unreachable (engine reason), upscale conflict, lora/model-file names, target_unavailable ids, _comfy_error (missing job). 1797 -> 1798. -> 3a3f98e5..
    # Lane w45-s6 item 1: bodies changed _voice_transcribe and _voice_plan (a clip is read from the project's own folders: _request_roots). 1798 -> 1799. -> 76085671..
    # Lane w45-s6 item 2: bodies changed _voice_error, _music_gen_error, _audio_stems_error (_audio_route_fault), _voice_clip_file (VoiceStoreError with the clip name and the footage fact). 1799 -> 1800. -> b9344cb2..
    # Lane w45-s6 item 3: bodies changed _voice_run_one, _voice_takes, _music_gen_run_one, _music_gen_takes, _voice_publish_take (a take's owner is recorded before its row; rows of a dead process close job_lost, shown take_interrupted). 1800 -> 1810. -> dac27fbe..
    # Lane w45-s7 item 1 (HER-101): bodies changed _job_authors_connect (vary_grants, vary_grant_jobs) and image_producer_submit (a Vary cell is noted against the tool's grant); ImageProducerSubmitRequest gains bridge_action_id. 1810 -> 1811. -> 94d381a9..
    # Lane w45-s7 item 2: body changed _v4_submit_route (an unverified_runtime refusal reads /system_stats once and names the versions: reason_text + runtime_facts, as /generation/health). Count 1811 unchanged. -> b6d7efbb..
    # Lane w45-s8 item 3: bodies changed _voice_worker, _voice_wake_worker, _voice_run_one, _voice_takes, _music_gen_worker, _music_gen_wake_worker (one worker per take queue, decided under the queue lock; a take that could not start is listed failed take_not_started). 1810 -> 1816. -> 1fd2f32b..
    # Owner merge w45 (s7 + s8): s7 alone pins b6d7efbb.., s8 alone pins 1fd2f32b.. (each measured on its worktree); merged tree -> see the value below.
    # Lane w45-s9 item 1: _vary_cell_note renamed _bridge_job_note (one grant for every bridge action that makes jobs); bodies changed image_edit_submit and image_workflow_submit (a variant / run is noted against the tool's grant); ImageEditRequest and ImageWorkflowSubmitRequest gain bridge_action_id. Count 1817 unchanged. ca1e621e.. -> 46596f9e..
    # Lane w45-s10 item 2: +4 declarations (_KREA2_SUBMIT_PROFILES, _KREA2_SPEC_FOR_CATALOG, _krea2_spec_for_catalog, _catalog_submit_rows); body changed models_catalog (each image row names its submit tool, Krea 2 rows carry a v2 render_spec), _unregistered_target (the Krea 2 target names continuo_image_submit), _render_spec_error (accepted.valid_spec). 1817 -> 1821. 46596f9e.. -> 8812357e..
    # Lane w45-s10 item 3: +4 declarations (shared/paths_1.py); _FolderNotApproved carries folder and scope; _folder_refusal names the folder, the scope, where else it is approved and the artist's way; every folder_not_approved site passes its exception (audio/stems, h3_finish, h3_sound, lifecycle, recipe_routes, video_upscale, image/export, image/import, media/control, media/routes, media/sound, music/analysis, analysis_jobs, song_map, use_in_cut, scene) or says the decision is the artist's (loose, folder-grants, projects create/metadata/state/output). 1821 -> 1825. 8812357e.. -> 20de59d3..
    # Lane w45-s10 item 4: bodies changed _voice_generate_batch (the caller per take), _voice_run_one and _music_gen_run_one (the take's ledger row noted with it), music_gen_generate's queue item, _voice_publish_take (import / re-cut noted), the start of stems, beat analysis, song map, words and subtitles jobs (by = the caller), _audio_jobs_for_scope / _jobs_list_with_audio (each row's own by). Count 1825 unchanged. 20de59d3.. -> 9be7b368..
    # Lane w45-s10 item 5: +3 declarations (generation/jobs_1.py); bodies changed _collect_owned_ready_image_jobs (the bring-home runs on its own task, the list waits at most its timeout and records a failure) and jobs_list (a job the reconcile made ready is collected in the same call; collect.failed / collect_error answer it). 1825 -> 1828. 9be7b368.. -> ff42bba3..
    # Lane w45-s10 item 6: body changed audio/takes_1.py _voice_project_id (the project id refusal names prj_<32 hex>). Count 1828 unchanged. ff42bba3.. -> 3d2310fe..
    # Lane w45-s11 item 1: _collect_owned_ready_image_jobs hands every bring-home to _READY_COLLECT_SERVICE (own thread and loop, joined admission, cap 4, deadline 300 s, one bounded failure record) and counts a batch run once; jobs_list reads the service's record. 1828 -> 1833. 3d2310fe.. -> c1caed2c..
    # Lane w45-s11 item 2: bodies changed _folder_scope_name (name capped and sanitised), _folder_approved_elsewhere (Loose work only, when a project was asked; no other project read), _folder_refusal (bounded fields, scope_name, the way out reserved). 1833 -> 1839. c1caed2c.. -> d7d01384..
    # Lane w45-s11 item 3: body changed _render_spec_error (the validator's text through _refusal_text.one_line: no control or bidi character, capped). Count 1839 unchanged. d7d01384.. -> ee9706dc..
    # Lane w45-s11 item 4: +1 _edit_refusal; image_edit_submit, image_box_prompt and the box selection answer an EditRequestError / BoxError as message (artist) + hint (agent). 1839 -> 1840. ee9706dc.. -> 295ba9bf..
    # Lane w46-eg E-a (IMG-225): body changed image/preview_1.py image_preview_live (preview 'native': the engine's own frames, their picture and rev). Count 1828 unchanged. 3d2310fe.. -> 38cd3226..
    # Lane w46-b item 1 (VID-182): bodies changed generation/h3_controls_1.py _h3k_live_problems (also answers the live KSamplerSelect names) and h3_controls (the pass rows get them). Count 1828 unchanged. 3d2310fe.. -> 064d7874..
    # Lane w46-b item 3 (VID-181): class changed H3ControlsRequest (+ steps, scheduler, sigma_shift_video), body changed h3_controls (answers the scheduler's curve). Count 1828 unchanged. 064d7874.. -> 762b272b..
    # Lane w46-a items A1-A3: new generation/video_line_1.py (+50) and plugin_api's area order; body changed _v4_submit_route (the line's reserved id). 1840 -> 1890. 295ba9bf.. -> 6f595cac..
    # Lane w46-a item A4: +9 in generation/video_line_1.py (poll, cancel and the Jobs list read the line). 1890 -> 1899. 6f595cac.. -> 2fc1ef2f..
    # Owner merge w46: video_line_1 _v4_submit_route checks the destination (_vq_validated) before the line reads the ledger, and an unreadable ledger or line falls back to the submit path. Count unchanged. 8b065dc7.. -> f867da9b..
    # Lane w45-s14 item 1: body changed _collect_owned_ready_image_jobs (bring_home hands the publication to the service's own executor through publish_hooks, so the job keeps its lock and slot until the publication really ends). Count 1840 unchanged. 295ba9bf.. -> 4bfa4cde..
    # Lane w45-s14 item 2: bodies changed _collect_owned_ready_image_jobs (an ingested job - a stop between record_ingested and record_published - is finished by the collector, nothing fetched again) and image_producer_status (ingested is finished like ready). Count 1840 unchanged. 4bfa4cde.. -> 6c3ab38e..
    # Lane w45-s17 (no background publication): bodies changed _collect_owned_ready_image_jobs (in the request, awaited, oldest first, at most _READY_COLLECT_JOBS_PER_CALL), jobs_list (a record shown for ingested rows and batch runs) and image_producer_status (the same failure record; ingested answered like ready); _ReadyCollectService, _READY_COLLECT_SERVICE, _READY_COLLECT_IN_FLIGHT_MAX and _READY_COLLECT_DEADLINE_SECONDS removed, _READY_COLLECT_JOBS_PER_CALL, _READY_COLLECT_FAILED(_LOCK), _ready_collect_record and _ready_collect_failed_snapshot added. 6c3ab38e.. -> 0f85942c..
    # Lane w45-s21 (measured: inline publication held the loop 1474 ms for 4 x 16 MP): body changed
    # _collect_owned_ready_image_jobs (the call's deadline cancels a bring-home still fetching and waits for one whose
    # publication runs on its thread, asked through collector.publishing). 0f85942c.. -> 10defb66..
    # Lane w45-s19 items 2 and 4: bodies changed _workflow_refusal (the reason through _refusal_text.one_line, not newline only), _audio_route_fault (neutral page sentence, class in the agent hint and the log), _take_start_failed (class in the log only), _music_gen_worker (_music_gen_start_failed); +_AUDIO_FAULT_LOG, +_music_gen_start_failed. 1840 -> 1842. 6c3ab38e.. -> 01e3b7b3..
    # Lane w45-s20 item 1: +2 GRANT_KINDS, _grant_binding_tables; bodies changed _job_authors_connect, _bridge_job_note (bound to owner, route kind and operations; an artist's note is never replaced), image_producer_submit, image_edit_submit, image_workflow_submit (the grant note before the caller's). 1840 -> 1842. 6c3ab38e.. -> 955a67e1..
    # w45-s24: owner/state selection and overdue state in Jobs; no endpoint changes.
    # w45-s26: pending selection excludes busy/retrying rows and batches reads; no endpoint changes.
    # w45-s27: retry lock and uncapped synchronized exclusion; no endpoint changes.
    # Owner w45 (after s27): the Jobs selection reads candidates before it takes the services (no coordinator for an
    # empty selection) and has no second look at live retry stamps.
    # Owner merge w47: both lines together; re-measured.
    # w47-l1: transactional pruning, wake generation, claim CAS and active Jobs visibility; declarations unchanged.
    # Preserve the original no-waiting listing path (p6 video-name regression).
    # w47-m1 #12: bound active, waiting and history together to the requested Jobs limit.
    # w47-m1 6b: resolve the line path without creating the ledger at startup.
    # w47-m1 #6: a nonempty existing line initializes its ledger before the registration wake.
    # w47-m3: _v4_exception retains structured H3 control diagnostics and emits their public message.
    # w47-n1 s4: direct submissions retain their original H3 preparation order; waiting takes remain fully validated.
    # w47-n1 #13: direct and waiting control refusals expose the diagnostic message, logging its detail.
    # w47-q1 items 1-3: body changed: _vq_connect (cancel columns, one-starting index), _vq_claim (one guarded
    # statement), _vq_release/_vq_recover (a cancelled claim leaves the line), _vq_step (submit gate, ledger settle),
    # _vq_scoped/_cancel_route (cancel while starting), jobs_list (waiting_total).
    # w47-q4 item 2: body changed jobs_list (the row carries collect_code; an overdue publication is publication-overdue,
    # no longer collect-deadline); declarations unchanged. 6cef4949.. -> dc5d40c0..
    # w47-q4 item 1: bodies changed _job_authors_connect (the exact column) and _bridge_job_note (an exact grant counts
    # only the operation ids the tool stored); declarations unchanged. dc5d40c0.. -> a0d355d5..
    # w47-r1 item 1 (cr48 H1): new video_line_settle_1.py (+10, _vq_settle_cancel moved there); bodies changed
    # _vq_connect (settle_owner, settle_at), _vq_recover (settles pending cancels), _vq_step, _vq_on_startup,
    # _vq_wake_if_waiting (an unsettled cancel is work), _cancel_route (truthful pending answer). 608d532d.. -> 7d1a1dd9..
    # w47-r1 item 2 (cr48 M1): new video_line_order_1.py (+6), -2 in video_line_1.py; bodies changed _v4_submit_route
    # (decided by _vq_direct_submit), _vq_claim (a take being prepared is not passed; generation named before),
    # _vq_recover (own generations; preparing rows of a gone sender), _vq_step (no claim-to-mark gap). 7d1a1dd9.. -> e0861e94..
    # w47-r1 item 3: +1 _VQ_STARTING_DEADLINE_SECONDS; body changed _vq_recover (a hung owner past the deadline, injected
    # clock). e0861e94.. -> 5bca48b6..
    # w47-r2 item 2 (cold review H2): body changed _bridge_job_note (a grant written before exact ids grants nothing; the
    # first-use binding removed); declarations unchanged. 608d532d.. -> fe441afc..
    # w47-s1 (take line invariants): bodies changed _vq_connect (busy bound, prepared column), _vq_write (_vq_prune: an
    # unsettled cancel is never pruned), _vq_cancel_intent/_vq_release/_vq_finish (settle with never-sent proof),
    # _vq_recover (moved to video_line_settle_1; one write transaction decides, fences), _vq_step (claim in the
    # reservation, fenced preparation), _v4_submit_route x2 (fail closed; _vq_fenced_insert at the ledger insert),
    # _vq_admit_or_start, _vq_prepare_waiting, _vq_recover_preparing, _vq_direct_submit, _vq_start_direct, _vq_drop_direct.
    # A busy line store at the ledger insert gives the take back (_VQFenced busy, _vq_busy_answer). edd33ce3.. -> 7696e8f9..
    # w47-t1 (cr50 H7-H10): bodies changed _vq_connect (the upgrade only adds columns), _vq_wake (stale starter
    # replaced), _vq_wake_if_waiting (request-side recovery), _vq_recover (settle=, reconciles every unsettled cancel),
    # _vq_has_work, _vq_wake_if_work, _vq_settle_cancel (a submitting row cancelled by compare-and-set), _VQ_CANCEL_PENDING_TEXT,
    # _vq_direct_submit and _vq_start_direct (every committed admission wakes; an error after commit is the line's take),
    # _v4_submit_route (local submit bounded), the comfy submit (submitting -> sending before the POST),
    # _v4_poll_route and _v4_recover_lost_submit (give-up by compare-and-set; a sending row only by marker or after the
    # bound), _take_wake (stale=, epoch); _vq_worker/_vq_step moved to video_line_worker_1 (bounded awaits).
    # 7696e8f9.. -> 8aa4ec56..
    # w47-u1 (cr51 H11-H13, the engine is the truth): new generation/video_line_engine_1.py (tombstones, late copies
    # stopped on the engine, the request-side engine pass on /poll and the Jobs list); bodies changed: the comfy submit
    # (_v4_bind_or_stop after the POST; a sending row ends only through _v4_give_up_sending), _v4_recover_lost_submit,
    # V4_LOST_SUBMIT_CAUSE, _vq_connect (settle_generation), _vq_on_startup, _vq_run (bounded), _vq_settle_pending,
    # _vq_settle_cancel (lease with generation), _vq_ledger_ended (with its tombstone), _VQ_CANCEL_PENDING_TEXT,
    # _vq_direct_submit (+_vq_admit_shielded; replay wakes), _vq_step (tombstone pass); +_v4_uncancellable,
    # _v4_give_up_sending, _VQ_SETTLE_LEASE_SECONDS, _vq_lease_expired, _vq_settles_due. 8aa4ec56.. -> 6837382a..
    # w47-v1 (cr61 H14/H15): bodies changed _vq_tomb_pass (only JobNotFoundError is 'no row'; any other read error
    # decides nothing; it starts the watcher), _vq_tomb_write (starts the watcher), _vq_on_startup (_vq_tomb_maybe,
    # watcher), _v4_submit_timed_out (unreadable ledger answers V4_SUBMIT_UNREAD_CAUSE), texts V4_LOST_SUBMIT_CAUSE,
    # V4_LATE_COPY_*, _VQ_CANCEL_PENDING_TEXT, docstrings; + the watcher names in the count comment. 6837382a.. -> 29a317ba..
    # r10 owner (B4-1): V4_SUBMIT_UNREAD_CAUSE no longer claims ComfyUI did not take the take. 29a317ba.. -> 96707de9..
    # w47-q2: shared/settings_1.py +4 (engine_idle load, _settings_minutes_read); bodies changed _SETTINGS_MESSAGES
    # (settings_minutes), _settings_read_sync, SettingsWriteRequest, film_suite_settings_write (unload_after_minutes).
    # 96707de9.. -> 0de89ce0..
    # w47-q3 (Windows file-sharing races): shared/paths_1.py +3 (_win_io_spec, _win_io, its exec_module: studio_core/
    # win_io.py); bodies changed where a state file is replaced or read: every os.replace / tmp.replace and those reads go
    # through _win_io.replace / read_text / read_bytes (audio stems_1 takes_1, generation jobs_dismiss_1 managed_media_1
    # model_sources_1 recipe_1, media feed_1 routes_1, music cache_1 generate_1 range_1, projects references_1 sample_1
    # settings_1 subtitles_1 timeline_export_1, scene_1, voice_1). 0de89ce0.. -> 02b3ba9e..
    # w48-os6: projects/chain_1.py pull_still passes -fps_mode passthrough (ffmpeg 8 removed -vsync). 02b3ba9e.. -> 1c33a4bf..
    # Model choices (MOD-059): new generation/model_choices_1.py (POST /models/choices, read-only); no existing body
    # changed. 1c33a4bf.. -> 5c4df730..
    # Model choices: the refusal for a bad body states the fact instead of an instruction (one text in
    # ModelChoicesValidationRoute). 5c4df730.. -> 0279e055..
    # Jobs line (VID-210): body changed jobs_list (each waiting row carries line_total, the engine line's length
    # counted over the same takes as position; waiting_total unchanged). Declaration count unchanged.
    # Jobs line (VID-211): bodies changed _vq_with_positions, _vq_count (in_line), _vq_waiting_total (a take whose
    # cancel is not settled holds no place), _vq_receipt and the line's _poll_route (cancel_pending with
    # _VQ_CANCEL_PENDING_TEXT), jobs_list (the same mark on listed rows, left out of counts). Declaration count
    # unchanged. Merged on top of the model choices route: 0279e055.. -> 42e5f8f8..
    # Previz to Video (VID-217): projects/chain_1.py bodies changed _chain_roots (manifest folders + the project's
    # output/ and media/, now used), _chain_stored_guide, _chain_env.probe_guide, _chain_support_body,
    # _chain_submit_args and _chain_measure_sync read that list; no declaration added.
    # Previz to Video: planning/previz_1.py bodies changed _previz_clip (writes into the project's media/) and
    # projects_previz_clip (announces media.changed); no declaration added.
    # Previz to Video (VID-216): projects/chain_1.py bodies changed _chain_support_body (the guide's offset_frame)
    # and _chain_submit_args (control_video_start_frame, keyframes through the guide start); no declaration added.
    # Merged on top of the jobs line: 42e5f8f8.. -> d3b9e318..
    # Release guard (BCK-251): docstrings of media/feed_1.py (_project_take) and voice/voice_1.py (_voice_home,
    # _voice_import_home) lose their dates; text only, no code token and no declaration changed. d3b9e318.. -> fb4ee723..
    # Release guard (BCK-250): music/evidence_1.py body changed _music_import_v6_from_cache (the owned catalog plus this
    # machine's known-recordings.local.json row for the track); no declaration added. fb4ee723.. -> 117c8786..
    # Jobs surfaces (VID-210): body changed _vq_receipt (a waiting take's poll, submit and cancel answers carry
    # details.line_total, the engine line's length counted by _vq_count(in_line=True) like jobs_list, never below the
    # place). Declaration count unchanged. Merged on top of the release guard: 117c8786.. -> 3553eb45..
    # Take length (VID-214): new generation/take_length_1.py (POST /generation/take-length, read-only); no existing
    # body changed.
    # Take on the model's frame grid (VID-214): an H3 Frames / References request may carry frames (a grid length next to
    # its whole second). Bodies changed: generation/h3_sound_1.py _H3_SOUND_KEYS (frames read) and h3_sound_check (an
    # off-grid frames is a length problem in words); generation/recipe_1.py _studio_recipe_envelope and
    # _manifest_effective_frames (the recipe records the frames a grid take was rendered at). No declaration added;
    # count stays 2020. Merged on top of the jobs surfaces: 3553eb45.. -> b7dd5539..
    # Audio page effects: +33 in the new audio/effects_1.py (loaded after audio/stems_1.py): _audio_effects_load,
    # _audio_effects_module, _AUDIO_EFFECTS_JOBS/_LOCK/_KEEP/_CHAIN, the request models AudioEffectsChainsRequest/Request/
    # StartRequest/JobRequest/ResultRequest/SoundRequest/ToMediaRequest, _AudioEffectsEngine (the voice runner's client plus
    # the node pack's read-only routes), _audio_effects_engine/_dir/_error/_source/_inspect/_kept_for/_public/_run/
    # _start_sync/_result/_sound_sync/_to_media_sync and the routes /audio/effects/chains, /read, /start, /status, /stop,
    # /sound, /to-media (one agent tool each). Body changed: generation/jobs_audio_1.py _AUDIO_JOB_TABLES (Effects rows in
    # the Jobs list). The work lives in the new generation/audio_effects.py and the pinned graph workflows/audio-effects-v1.
    # 2020 -> 2053; b7dd5539.. -> d869a3e6..
    # Audio page effects: body changed _audio_effects_start_sync (the chain-changed refusal states the fact instead of an
    # instruction). Declaration count unchanged. d869a3e6.. -> 088f4634..
    # Audio page effects, chain builder: +14 in audio/effects_1.py: _AUDIO_EFFECTS_PLUGIN, the request models
    # AudioEffectsPluginsRequest/ChainRequest/Stage/ChainBase/SaveRequest, _audio_effects_engine_up/_engine_refusal/
    # _plugins_sync/_chain_sync/_save_sync and the routes /audio/effects/plugins, /chain, /chain/save (one agent tool
    # each); body changed _AudioEffectsEngine (plugins, chain, save_chain on the node pack's 0.3 routes). The checks live
    # in generation/audio_effects.py (plugin_list, chain_detail). 2053 -> 2067; 088f4634.. -> e1fdba26..
    # Audio page effects, knobs: +3 in audio/effects_1.py: AudioEffectsStageKnobsRequest, _audio_effects_stage_knobs_sync
    # and the route /audio/effects/stage/knobs (one agent tool); bodies changed: AudioEffectsStage (knobs {key: 0..1},
    # checked by _knob_positions) and _AudioEffectsEngine (stage_knobs, a shared _post). The check lives in
    # generation/audio_effects.py (stage_knobs). 2067 -> 2070; e1fdba26.. -> 819791c7..
    # Audio page effects: body changed _audio_effects_to_media_sync (the result goes to output/Effects/ with the song in
    # its name, two levels below the project folder where Media reads; the answer carries its path for Use in Cut).
    # Declaration count unchanged. 819791c7.. -> 2e6eaf11..
    # Audio page effects, automation: +2 in audio/effects_1.py: AudioEffectsLane (stage, knob key, points) and
    # _audio_effects_effective (settings plus the lanes' count and digest, shared by the read and Apply); bodies changed:
    # AudioEffectsRequest (automation), AudioEffectsStartRequest, _audio_effects_kept_for, _audio_effects_start_sync (an
    # older pack is refused), _audio_effects_run and audio_effects_read (the file's own length for the lanes). The check
    # lives in generation/audio_effects.py (automation_doc). 2070 -> 2072; 2e6eaf11.. -> 859513f7..
    # Audio page effects, preview: +1 in audio/effects_1.py: AudioEffectsPreview (IN -> OUT, up to a minute); bodies
    # changed: AudioEffectsStartRequest (preview), _audio_effects_start_sync (the window, loudness off, the lanes on the
    # window's clock) and _audio_effects_run (the cut input, the run-up trimmed). The work lives in generation/
    # audio_effects.py (automation_window, lane_position, cut_source). 2072 -> 2073; 859513f7.. -> 288beaff..
    # Body changed: _audio_effects_start_sync and _audio_effects_run (a preview keeps exactly IN -> OUT: the engine's
    # tail is cut too, so it loops without a gap). Declaration count unchanged. 288beaff.. -> 1bd521b9..
    # Body changed: the old-pack refusals in routes/audio/effects_1.py state the fact ("is older than 0.3: it cannot
    # build chains") instead of an instruction. Declaration count unchanged. 1bd521b9.. -> 00aeffbd..
    # Control catalog (GEM-245, lane l130-catalog): new generation/controls_1.py (POST /generation/controls, read-only,
    # loaded after generation/take_length_1.py); no existing body changed. 2053 -> 2071; 088f4634.. -> 5e98b6eb..
    # GEM-245 item 4 (lane l130-catalog): body changed projects/chain_1.py _chain_env.check_step (on H3 Frames/References
    # the step also takes the H3 controls the graph binds, h3_controls.CONTROL_KEYS; the batch keys stay out).
    # Declaration count unchanged. 5e98b6eb.. -> 65a8d42e..
    # Lane l130-video item 2 (VID-005/VID-008, every sampler / scheduler in every H3 mode): new
    # generation/h3_controls_1.py _h3k_admit_sampling; bodies changed _h3k_admit (calls it first), h3_controls (answers
    # sampling_names), generation/managed_media_1.py _h3x_prepare_fresh (continuation calls it) and
    # generation/managed_submit_1.py _v4_submit_route (a continuation's H3ControlError is a named refusal before the
    # ledger). 2053 -> 2054; 088f4634.. -> b22dbf06..
    # Lane l130-video items 3/4 (VID-008 split LoRA, VID-009 LoRA list): body changed generation/h3_controls_1.py _h3k_admit
    # (only enabled LoRA rows are listed-checked and loaded; an off row is a take fact). Count unchanged; b22dbf06.. -> b0e81d49..
    # Lane l130-video item 5 (MOD-059, MOD-021): new generation/h3_controls_1.py _h3_files_admit, _h3_files_apply (a model
    # file per role: fit check before the ledger, written at the role's loader); bodies changed _h3k_admit (calls the
    # check), generation/managed_media_1.py _h3_upload_and_compile, _h3x_prepare_fresh, _h3x_stage_and_compile and
    # generation/managed_submit_1.py _v4_submit_route (the take records files). 2054 -> 2056; b0e81d49.. -> 300c1d5d..
    # Lane l130-video item 6a (VID-226): SeedVR2 as a second upscale method. New bootstrap_1.py _sv2_module/_sv2_profile,
    # video_upscale_1.py _SV2_SETTING_FIELDS, _SV2_ONLY/_VSR_ONLY, _vsr_method_module; bodies changed VideoUpscaleRequest
    # and VideoUpscaleSettingsRequest (method + SeedVR2 fields), _vsr_is_upscale (both targets), _vsr_prepare_request,
    # _vsr_prepare_fresh (RAM rule only for RelayVSR), _vsr_upload_and_compile, video_take_upscale (method, named refusal of
    # the other method's settings), video_take_upscale_settings, _comfy_assets, _comfy_static_health and comfy_catalog_1's
    # upscale facts. 2056 -> 2061; 300c1d5d.. -> 06b39b93..
    # Lane l130-video item 6b (VID-010): LBH at any size + the RC2 Refine pass on the finish route. New bootstrap_1.py
    # _h3u_module/_h3u_profile; bodies changed H3TakeFinishRequest (megapixels, refine, seed), _h3f_is_finish, _h3f_source,
    # _h3f_prepare_request, _h3f_stage_and_compile, h3_take_finish (target by megapixels, named refusals), _comfy_assets,
    # _comfy_static_health, managed_media_1.py _h3x_release_after and managed_submit_1.py _v4_submit_route (an upscale's
    # prepare refusal is named before the ledger) and comfy_catalog_1's upscale facts. 2061 -> 2063; 06b39b93.. -> 3ba6325f..
    # Wave-1 integration (lane130/int): both lanes' changes together; declarations 2081; 65a8d42e../3ba6325f.. -> 2afa1bbd..
    # Wave-1 integration (lane130/int): body changed generation/controls_1.py _controls_sources (the catalog also reads the
    # SeedVR2 and LBH upscale modules, so their bound graph inputs have rows). Declaration count unchanged. 2afa1bbd.. -> 62b0633b..
    # Release 1.2.7: PR #22 and wave 1 on one head; 00aeffbd.. / 62b0633b.. -> 6e1280f1..
    # Sample rollback on POSIX: +1 in projects/sample_1.py (_SAMPLE_TOMBSTONE_NAME); body changed _sample_owned (the
    # stores' own tombstones of a failed build go with it). 2101 -> 2102; 6e1280f1.. -> 8e5d4cd0..
    # ComfyUI on another computer: +1 image/model_files_1.py _image_engine_model_lists (the engine's lists, read before
    # "installed" is answered), called by image/producer_1.py image_producer_catalog; +1 image/loras_1.py
    # _image_engine_elsewhere; bodies changed _image_lora_row, _image_lora_rows (a LoRA the engine on another computer
    # lists is installed) and image_producer_lora_info (its row without the file's own details). 2102 -> 2104;
    # 8e5d4cd0.. -> ac6b290b..
    # Review of that change: +1 image/model_files_1.py _image_engine_lists_origin; bodies changed _image_live_model_files
    # and image/loras_1.py _image_live_loras (the engine's lists are kept per address; another address reads them anew),
    # _image_engine_model_lists (only for an engine on another computer) and _image_lora_rows (only names that pass
    # name_ok count as listed); values changed _IMAGE_MODEL_FILES_CACHE, _IMAGE_LORA_CACHE (+origin).
    # 2104 -> 2105; ac6b290b.. -> 4cd41664..
    # One mark for every kept engine list (the model-file and LoRA caches and the availability lists change together):
    # -1 image/model_files_1.py _image_engine_lists_origin; +4 _IMAGE_ENGINE_LISTS_FROM, _image_engine_lists_from,
    # _image_engine_lists_kept (an answer of the old address is not kept after a switch), _image_engine_lists_local (lists
    # from another computer are dropped on the local path without asking the engine); bodies changed
    # _image_live_model_files, _image_engine_model_lists, image/loras_1.py _image_live_loras; values changed
    # _IMAGE_MODEL_FILES_CACHE, _IMAGE_LORA_CACHE (no own origin). 2105 -> 2108; 4cd41664.. -> eada983b..
    # An engine that does not answer drops every list kept from its address together, and only those (never the
    # availability lists alone, never another engine's after a switch): +1 image/model_files_1.py _image_engine_lists_drop;
    # bodies changed _image_engine_lists_from, _image_live_model_files, _image_engine_model_lists, _image_model_missing
    # (the read that failed drops its own lists) and image/loras_1.py _image_live_loras. 2108 -> 2109;
    # eada983b.. -> d39bfa22..
    # Delete a take: +55 in generation/take_delete_1.py; body changed generation/h3_lineage_1.py h3_take_lineage (a deleted
    # take is neither offered for a continuation nor named in a lineage). 2102 -> 2157; 8e5d4cd0.. -> 0c0be522..
    # After the independent review: +12 in generation/take_delete_1.py; body changed there _take_probe_sweep,
    # _take_delete_files, _take_delete_usage, _take_delete_plan. 2157 -> 2169; 0c0be522.. -> ef96d58c..
    # After #51: +2 there; body changed _take_delete_cut_use and _take_delete_usage (the take that plays at a place is used,
    # another take of the place is not). 2169 -> 2171; ef96d58c.. -> f6e4932a..
    # The backend moves the files itself: body changed takes_delete, _take_delete_plan, TakeDeleteRequest and the header
    # comment block's neighbours. 2171 -> 2167; f6e4932a.. -> 245ffc07..
    # #41 and delete a take on one head: d39bfa22.. / 245ffc07.. -> f1261a48..
    # Delete a take, review of 2a3d07c: body changed generation/take_delete_1.py _timeline_enrich (state=None, *rest,
    # **named, passed through). 2174 unchanged; f1261a48.. -> 73565a64..
    # Then +4 there (one delete of a take at a time); body changed takes_delete (the mark read again before a refusal).
    # 2174 -> 2178; 73565a64.. -> 2572afbb..
    # Then +6 there (the upscale, finish and scene analysis sources ask _take_removed). 2178 -> 2184; 2572afbb.. -> 35252f10..
    # Then body changed _take_delete_usage (what the check never reads is said). 2184 unchanged; 35252f10.. -> 75981bf4..
    # Then body changed _take_delete_plan (no engine_copy: the confirmation no longer speaks of the engine's copy).
    # 2184 unchanged; 75981bf4.. -> 46840b15..
    # Model downloads: new generation/model_download_1.py (GET /models/download, POST /models/download/start and
    # /stop); no existing body changed. 2109 -> 2146; d39bfa22.. -> 8411c0c5..
    # Only into a folder the engine reads (GET /internal/folder_paths): -1 _dl_dest, +4 _dl_engine_folders, _DlRefused,
    # _dl_same_folder, _dl_target; bodies changed _dl_why, _dl_one, _dl_answer, models_download_start. 2146 -> 2149;
    # 8411c0c5.. -> a582ed1c..
    # Plain model files only: +4 _DL_FOLDERS, _DL_SEGMENT, _DL_DEVICES, _dl_plain; body changed _dl_target, _dl_why.
    # 2149 -> 2153; a582ed1c.. -> 1564b70f..
    # Pinned addresses without a ".", ".." or empty part: body changed _dl_why. 2153 -> 2153; 1564b70f.. -> fcc77b6c..
    # The bytes of a kept part read back for its sha256: bodies changed _DL_LINE, _dl_tasks, _dl_one, _dl_line. 2153 -> 2153; fcc77b6c.. -> 879f1636..
    # Free space for the whole set: +1 _dl_space_short; bodies changed _DL_LINE, _dl_line, models_download_start. 2153 -> 2154; 879f1636.. -> f7223c87..
    # The engine's folder that is there named: body changed _dl_target. 2154 -> 2154; f7223c87.. -> 7f1f5d71..
    # The same-folder check alone (it holds that the folder is there): bodies changed _dl_same_folder, _dl_target. 2154 -> 2154; 7f1f5d71.. -> 0454c0cb..
    # The free space reserve named in the refusal: body changed _dl_space_short. 2154 -> 2154; 0454c0cb.. -> 5db79109..
    # A folder the engine names is compared by its text, never read unless local: +3 _dl_key, _dl_local, _dl_our_names; bodies changed _dl_same_folder, _dl_target. 2154 -> 2157; 5db79109.. -> 37ba87e6..
    # Space sentences with amount() (KB, MB, GB): body changed _dl_space_short. 2157 -> 2157; 37ba87e6.. -> 3f30707e..
    # The folder comparison without checks that change nothing (a string from _dl_engine_folders; NUL and empty never equal ours): body changed _dl_same_folder. 2157 -> 2157; 3f30707e.. -> ad97385d..
    # Delete a take and the model downloads on one head: 46840b15.. / ad97385d.. -> ea25e49c..
    # Follow-ups of #54: bodies changed _dl_target (the engine's local folder quoted as normpath reads it), _dl_answer (the
    # other file's sizes with amount(), in bytes when both read the same or lie within a thousandth). 2232 -> 2232; ea25e49c.. -> 445c1daa..
    # A job stays with the engine that took it (comfy_endpoint.job_engine): +3 generation/lifecycle_1.py _comfy_job_engine,
    # generation/video_line_engine_1.py _vq_tomb_engine, _vq_tomb_look (the late-copy pass looks on each take's own
    # engine); bodies changed _v4_deliver_ready, _v4_poll_route, _cancel_route, _v4_recover_lost_submit, the first
    # _v4_submit_route (the address is noted before the prompt is posted), _h3x_release_after, _h3_collect_sidecar,
    # _vq_tomb_pass, image/edit_1.py _edit_history_facts and image_edit_result, image/box_1.py _image_box_move,
    # media/control_1.py _control_service; values changed image/mask_1.py _IMAGE_MASK_JOBS, _IMAGE_GEOMETRY_JOBS and
    # image/box_1.py _IMAGE_BOX_FIND (one job's client keeps its address). 2109 -> 2112; d39bfa22.. -> 51a9f5db..
    # A cancel ends a take whose engine is gone (review #56): +1 generation/lifecycle_1.py _engine_gone_cause; body
    # changed _cancel_route (Contract 3 and Contract 4: cancelled here, reason unreachable, with its cause).
    # 2112 -> 2113; 51a9f5db.. -> 0671aa39..
    # dev (445c1daa..) and a job stays with its engine (0671aa39..) on one head: -> 188491a3..
    # A job ended here has its prompt stopped on its engine once that engine answers again (#56 follow-up): +5 in
    # generation/video_line_engine_1.py (the tombstone table, its write, read and look); bodies changed there
    # _vq_tomb_maybe and _vq_tomb_watch (these tombstones count and are looked at by the watcher),
    # generation/lifecycle_1.py _cancel_route (Contract 3 and 4: the tombstone once the take ended here),
    # image/producer_1.py image_producer_cancel and image/producer_models_1.py _image_run_members_cancel (the coordinator
    # is given the tombstone's writer). 2236 -> 2241; 188491a3.. -> 164aa578..
    # Two processes looking at once ask about one such tombstone once: +1 in generation/video_line_engine_1.py
    # (_VQ_ENDED_CLAIM_SECONDS); changed there _VQ_ENDED_TABLE (the claim's column) and _vq_ended_pass (claim, ask, end
    # or give the claim back). 2241 -> 2242; 164aa578.. -> 460a1e44..
    assert hashlib.sha256(canonical.encode()).hexdigest() == (
        '460a1e4487d62bea851343d4f1aba21f9eff12b226221f85a62a501c92e7df68'
    )


def test_moved_handlers_read_compatibility_facade_patches():
    api = load_repository_plugin_api()
    assert api.health.__globals__ is api.__dict__
    with mock.patch.object(api, 'flux3') as flux:
        flux.check_bfl_requirements.return_value = True
        assert run_async(api.health()) == {'available': True}
        flux.check_bfl_requirements.assert_called_once_with()
    assert Path(api.health.__code__.co_filename).parent.name == 'generation'
