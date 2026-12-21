# media routes

Approved files, thumbnails, preparation and feed. Loaded in order by `dashboard/plugin_api.py`; declarations execute in its public namespace. Preserve reload/monkeypatch semantics.

## Read only this first

- `routes_1.py` (600 lines at F6).
- `models_1.py` (112 lines at F6).
- `feed_1.py` (240 lines at F6).
- `thumbs_1.py`: the thumbnail cache's routes. `POST /media/feed/thumb` answers a take's small preview, kept on disk
  by `dashboard/thumb_cache` (content key, bounded, made on the cache's own threads); `/media/thumb` keeps folder
  pictures and clip posters in the same folder. A preview is kept only under the key of the content it was drawn
  from; one still waiting for a worker answers `202 thumb_pending` (ask again), a failure `409 thumb_unavailable`.

## Clip thumbnail reads

Each clip request resolves its take through the same owner, project, recipe/receipt and delete checks as the poster
route, before looking up or joining cached work. A queued draw rechecks its source, and a waiter rechecks its own
take before using the shared result. Previous paths are retry hints only; neither a JPEG nor an earlier successful
read grants permission. A refused resolution answers `404 media_not_found` whether the path was remembered or
not. Picture and folder thumbnails keep their existing behavior.

The warm clip contract is no full original-media read or render, not zero ledger I/O. A current metadata lookup is
required per request. A receipt-backed or digest-checked clip may reuse its full digest only for the same opened
file version (file ID, size and change metadata); the resolver still compares it with the current authority. An
unknown version needs verification before any JPEG can be used, and a version the filesystem cannot identify is
not accepted. The bounded in-process digest memo starts empty on restart, but a verified matching JPEG can still
be read from disk without redrawing. The V4 fixture measures one current row and receipt lookup on the warm read,
with zero additional full hashes, source-edge reads, render submissions or ffmpeg calls.

Open only the related provider/domain leaf after these entry points.
Tests covering this area: `tests/backend/test_media_feed_route.py`, `tests/backend/test_media_list_bounds.py`,
`tests/backend/test_media_feed_thumb.py`, `tests/backend/test_thumb_cache.py`.

```bash
# Set HERMES_HOME to a scratch-only fixture home first.
python -m pytest tests/backend/test_media_feed_route.py tests/backend/test_media_list_bounds.py -q
```

Cross-area route surface: `tests/backend/test_route_loader.py`. Root `AGENTS.md` has the full gates.
