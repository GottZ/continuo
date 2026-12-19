from __future__ import annotations


# --- Thumbnail cache (dashboard/thumb_cache): a take or a folder file shows a kept preview ---------------------------
#
# Before, each look at a take read the take in full: /media/feed/poster ran ffmpeg for one frame per request, and a
# picture take came to the page through /projects/image-producer/picture at full size (several MB as base64) to be
# shrunk there; the Media grid, the Video take list and the Image kept list did that for every take each time the page
# opened. POST /media/feed/thumb answers a small JPEG of one take of the scope's Media feed instead, made once and kept
# on disk (bounded, see dashboard/thumb_cache). The take is resolved with the owner checks of the take's own read route
# (a clip through _shoot_take, a picture through the scope's ledger and state view), so a take of another scope
# answers like an unknown one and no path leaves the backend. The page keeps its old read whenever this route has no
# preview (an older backend, a preview that could not be made).
#
# /media/feed warms the previews of the items it lists, after its answer and one at a time. /media/thumb keeps folder
# pictures and clip posters in the same bounded folder; its clip posters were kept in media-posters without a bound
# before, and those files go once.

_thumb_cache_spec = importlib.util.spec_from_file_location(
    "film_suite_thumb_cache", Path(__file__).with_name("thumb_cache") / "__init__.py"
)
if _thumb_cache_spec is None or _thumb_cache_spec.loader is None:
    raise RuntimeError("The thumbnail cache is unavailable.")
_thumb_cache_module = importlib.util.module_from_spec(_thumb_cache_spec)
_thumb_cache_spec.loader.exec_module(_thumb_cache_module)

# How long one request waits for its own preview, under the page's own time limits (30 s for a folder tile, 60 s for
# a take tile); the page's old read takes over after that, and the preview is still kept for the next look.
THUMB_REQUEST_WAIT_SECONDS = 25.0
# The size the page asks for (FILM_SUITE_THUMB_PX): the feed warms this one.
THUMB_FEED_SIZE = 320
_THUMB_SOURCES_MAX = 20_000


def _thumb_folder() -> Path:
    return Path(state_root(Path(_local_data.records_base()) / "hermes")) / "thumbs"


# A plugin reload runs this file again with the new cache code; the old cache's threads end after their queued jobs.
_thumb_cache_before_reload = globals().get("_THUMB_CACHE")
if _thumb_cache_before_reload is not None and hasattr(_thumb_cache_before_reload, "close"):
    _thumb_cache_before_reload.close()
_THUMB_CACHE = _thumb_cache_module.ThumbCache(_thumb_folder)
# What an owner-checked read of a take found in this process, per (scope, take id): a picture's recorded sha256, a
# clip's file. A take keeps its file under its id, so a look at a kept preview skips the ledger read (one picture's
# read holds the Image root's lock for tens of milliseconds, and a grid asks for all of them at once). Drawing a new
# preview always reads the take again (owner, removed, the receipt's sha256), and a removed clip is refused on every look.
_THUMB_SOURCES: "collections.OrderedDict[tuple[str, str], str]" = collections.OrderedDict()
_THUMB_SOURCES_LOCK = _thread.allocate_lock()


class MediaFeedThumbRequest(_ProjectRequest):
    schema_: Literal["studio.media-feed/1"] = Field(alias="schema")
    kind: Literal["media_feed_thumb"]
    owner_scope: str = Field(pattern=_OWNER_SCOPE_PATTERN, min_length=18, max_length=47)
    item_id: str = Field(pattern=r"^(?:imgjob_[0-9a-f]{32}|" + _take_ids_module.STUDIO_JOB_ID_BODY + r")$",
                         min_length=39, max_length=43)
    size: int = Field(default=THUMB_FEED_SIZE, ge=MEDIA_THUMB_MIN_SIZE, le=MEDIA_THUMB_MAX_SIZE)


class _ThumbRefused(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(code)
        self.status, self.code, self.message = status, code, message


def _thumb_unknown() -> _ThumbRefused:
    return _ThumbRefused(404, "media_not_found", "That item is not in this project.")


def _thumb_known(owner_scope: str, item_id: str) -> str | None:
    with _THUMB_SOURCES_LOCK:
        return _THUMB_SOURCES.get((owner_scope, item_id))


def _thumb_learn(owner_scope: str, item_id: str, source: str | None) -> None:
    with _THUMB_SOURCES_LOCK:
        if source is None:
            _THUMB_SOURCES.pop((owner_scope, item_id), None)
            return
        _THUMB_SOURCES[(owner_scope, item_id)] = source
        _THUMB_SOURCES.move_to_end((owner_scope, item_id))
        while len(_THUMB_SOURCES) > _THUMB_SOURCES_MAX:
            _THUMB_SOURCES.popitem(last=False)


def _thumb_picture_services(owner_scope: str) -> tuple[Any, Any, Any]:
    """The scope's Image ledger, state view and material reader, as /media/feed and the picture route open them."""
    with _IMAGE_FILM_ROOT_LOCK:
        root = _image_feed_root(owner_scope)
        handoff = _image_feed_handoff(root, owner_scope)
        _collector, reader = handoff.result_services()
        return handoff.producer_jobs(), handoff.image_states(), reader


def _thumb_picture_digest(jobs: Any, states: Any, item_id: str) -> str:
    """The sha256 the ledger recorded for a published picture this scope owns (the picture route's checks)."""
    try:
        job = jobs.get_job(item_id)
        states.require_owned(((job.get("request_snapshot") or {}).get("context_basis") or {}).get("context_id"))
    except Exception:  # noqa: BLE001 - unknown, or not this scope's: answered alike
        raise _thumb_unknown() from None
    if job.get("state") != "published":
        raise _ThumbRefused(409, "thumb_not_ready", "The picture is not ready yet.")
    digest = (job.get("artifact") or {}).get("artifact_sha256")
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise _ThumbRefused(409, "thumb_unavailable", "No preview could be made for this item.")
    return digest


def _thumb_picture_jpeg(owner_scope: str, item_id: str, size: int) -> bytes:
    jobs, states, reader = _thumb_picture_services(owner_scope)
    _thumb_picture_digest(jobs, states, item_id)
    data, _artifact = reader.read_published_job(item_id)  # size and sha256 checked against the ledger
    return _render_thumbnail_uncached(io.BytesIO(data), size)


def _thumb_learn_pictures(owner_scope: str, item_ids: list[str]) -> None:
    """One ledger read for every listed picture the warm-up does not know yet (instead of one per picture)."""
    missing = [item_id for item_id in item_ids if _thumb_known(owner_scope, item_id) is None]
    if not missing:
        return
    jobs, states, _reader = _thumb_picture_services(owner_scope)
    for item_id in missing:
        try:
            _thumb_learn(owner_scope, item_id, _thumb_picture_digest(jobs, states, item_id))
        except Exception:  # noqa: BLE001 - not this scope's or not ready: its request answers for itself
            continue


def _thumb_take_source(owner_scope: str, item_id: str, size: int) -> tuple[str, Any]:
    """(key, render) of one take of the scope's feed. A picture's key is the sha256 its ledger recorded for the
    published file; a clip's is its file's content fingerprint. Neither names a path."""
    suffix = owner_scope[len("film_owner:"):]
    project_id = None if suffix == "scratch" else suffix
    if item_id.startswith("imgjob_"):
        digest = _thumb_known(owner_scope, item_id)
        if digest is None:
            with _IMAGE_FILM_ROOT_LOCK:
                digest = _thumb_known(owner_scope, item_id)  # the warm-up may have read it while this request waited
                services = _thumb_picture_services(owner_scope) if digest is None else None
            if services is not None:
                jobs, states, _reader = services
                digest = _thumb_picture_digest(jobs, states, item_id)
                _thumb_learn(owner_scope, item_id, digest)
        return (_thumb_cache_module.content_key("sha256:" + digest, f"picture:{size}"),
                lambda: _thumb_picture_jpeg(owner_scope, item_id, size))
    known = _thumb_known(owner_scope, item_id)
    if known is not None and not _take_removed(item_id, owner_scope):
        try:
            identity = _thumb_cache_module.fingerprint(Path(known))
            return (_thumb_cache_module.content_key(identity, f"clip-poster:{size}"),
                    lambda: _thumb_clip_jpeg(owner_scope, item_id, size))
        except OSError:  # moved or gone: read the take again
            pass
    _thumb_learn(owner_scope, item_id, None)
    try:
        record = _shoot_take(item_id, project_id)
    except Exception:  # noqa: BLE001 - unknown, removed or unreadable: not found, as /media/feed/poster
        raise _thumb_unknown() from None
    if getattr(record, "project_id", None) != project_id:
        raise _thumb_unknown()
    if record.state != "ready" or not record.published_path:
        raise _ThumbRefused(409, "thumb_not_ready", "The clip has no finished file yet.")
    clip = Path(record.published_path)
    identity = _thumb_cache_module.fingerprint(clip)
    _thumb_learn(owner_scope, item_id, str(clip))
    # The frame and width /media/feed/poster answers, so the kept preview and the page's old read look the same.
    return _thumb_cache_module.content_key(identity, f"clip-poster:{size}"), lambda: _video_poster_jpeg(str(clip), size)


def _thumb_clip_jpeg(owner_scope: str, item_id: str, size: int) -> bytes:
    """A remembered clip's poster frame, drawn only after its resolver found the take again (as /media/feed/poster)."""
    suffix = owner_scope[len("film_owner:"):]
    project_id = None if suffix == "scratch" else suffix
    record = _shoot_take(item_id, project_id)
    if getattr(record, "project_id", None) != project_id or record.state != "ready" or not record.published_path:
        raise RecipeError("thumbnail unavailable")
    return _video_poster_jpeg(str(record.published_path), size)


@project_router.post("/media/feed/thumb")
async def media_feed_thumb(request: MediaFeedThumbRequest):
    """One small JPEG of a finished take of this scope's Media feed, kept on disk once made. A take of another
    scope answers like an unknown one; its path never leaves this function."""
    try:
        key, render = await asyncio.to_thread(_thumb_take_source, request.owner_scope, request.item_id, request.size)
    except _ThumbRefused as refused:
        return _media_feed_error(refused.status, refused.code, refused.message)
    except Exception:  # noqa: BLE001 - the ledger or the file could not be read: the page reads the take its old way
        return _media_feed_error(409, "thumb_unavailable", "No preview could be made for this item.")
    body = await asyncio.to_thread(_THUMB_CACHE.lookup, key)
    if body is None and not _THUMB_CACHE.failed_recently(key):
        # Waited for on the loop, not on a worker thread: a grid of misses never holds the threads other routes use.
        # shield: a request that gives up leaves the preview to be made and kept for the next look.
        try:
            made = asyncio.wrap_future(_THUMB_CACHE.submit(key, render))
            body = await asyncio.wait_for(asyncio.shield(made), THUMB_REQUEST_WAIT_SECONDS)
        except Exception:  # noqa: BLE001 - not made in time, or not at all: the page reads the take its old way
            body = None
    if body is None:
        return _media_feed_error(409, "thumb_unavailable", "No preview could be made for this item.")
    return {"schema": _MEDIA_FEED_SCHEMA, "mime_type": "image/jpeg", "data_base64": base64.b64encode(body).decode("ascii")}


def _thumb_warm_tasks(owner_scope: str, items: list[Any]) -> list[Any]:
    """The feed's warm-up list: first one ledger read for its pictures, then each listed take's preview in order."""
    listed = [item["item_id"] for item in items if isinstance(item, dict) and item.get("kind") in ("image", "video")
              and isinstance(item.get("item_id"), str)]

    def learn() -> None:
        try:
            _thumb_learn_pictures(owner_scope, [item_id for item_id in listed if item_id.startswith("imgjob_")])
        except Exception:  # noqa: BLE001 - each picture's request reads it alone
            pass

    def one(item_id: str) -> Any:
        def task() -> tuple[str, Any] | None:
            try:
                return _thumb_take_source(owner_scope, item_id, THUMB_FEED_SIZE)
            except Exception:  # noqa: BLE001 - nothing to warm; the request answers for itself
                return None
        return task

    return [learn, *(one(item_id) for item_id in listed)]


_media_feed_before_thumbs = media_feed


async def _media_feed_with_thumbs(request: MediaFeedRequest) -> Any:
    """The Media feed as before; then the previews of the takes it lists are made, off this answer."""
    answer = await _media_feed_before_thumbs(request)
    try:
        if isinstance(answer, dict) and isinstance(answer.get("items"), list):
            _THUMB_CACHE.warm(request.owner_scope, _thumb_warm_tasks(request.owner_scope, answer["items"]))
    except Exception:  # noqa: BLE001 - a warm-up never fails the feed
        pass
    return answer


media_feed = _media_feed_with_thumbs  # noqa: F811 - the facade name answers the same as the route
for _route in project_router.routes:
    if getattr(_route, "path", None) == "/media/feed" and "POST" in getattr(_route, "methods", ()):
        _route.endpoint = _media_feed_with_thumbs
        _route.dependant.call = _media_feed_with_thumbs


# /media/thumb (folder grid, Start covers): the same kept previews for folder pictures and clip posters.
_render_thumbnail_uncached = _render_thumbnail
_THUMB_OLD_POSTERS = {"cleared": False}


def _render_thumbnail(path: Any, size: int) -> bytes:  # noqa: F811 - read by media_thumb through the facade
    """A folder picture's preview through the thumbnail cache, drawn in media_thumb's own worker thread as before when
    it is not kept. A larger still (Cut's viewer, a reframe bake) is drawn as before and not kept."""
    if size > MEDIA_THUMB_MAX_SIZE or not isinstance(path, (str, os.PathLike)):
        return _render_thumbnail_uncached(path, size)
    source = Path(path)
    key = _thumb_cache_module.content_key(_thumb_cache_module.fingerprint(source), f"picture:{size}")
    body = _THUMB_CACHE.make_here(key, lambda: _render_thumbnail_uncached(source, size))
    if body is None:
        raise RecipeError("thumbnail unavailable")
    return body


def _media_poster_frame(path: Path, size: int) -> bytes:
    # A scanner that still holds the frame file must not turn a drawn frame into a failure.
    with tempfile.TemporaryDirectory(prefix="film-suite-poster-", ignore_cleanup_errors=True) as folder:
        return _media_poster_render(path, size, Path(folder) / "poster.jpg")


def _media_poster(path: Path, stat: os.stat_result, size: int) -> bytes:  # noqa: F811 - read by media_thumb
    """A folder clip's poster frame (10 % in) through the thumbnail cache, drawn in media_thumb's thread when not kept."""
    if not _THUMB_OLD_POSTERS["cleared"]:
        _THUMB_OLD_POSTERS["cleared"] = True
        _THUMB_CACHE.later(_thumb_clear_old_posters)
    key = _thumb_cache_module.content_key(_thumb_cache_module.fingerprint(path, stat), f"clip-poster-10pct:{size}")
    body = _THUMB_CACHE.make_here(key, lambda: _media_poster_frame(path, size))
    if body is None:
        raise RecipeError("thumbnail unavailable")
    return body


def _thumb_clear_old_posters() -> None:
    """The poster files /media/thumb kept in media-posters (only files this plugin wrote: <2 hex>/<sha256>.jpg) go
    once per process; the thumbnail cache holds them now, within its bound."""
    try:
        folder = _media_poster_dir()
        shards = [entry for entry in os.scandir(folder) if entry.is_dir(follow_symlinks=False)
                  and re.fullmatch(r"[0-9a-f]{2}", entry.name)]
    except OSError:
        return
    for shard in shards:
        try:
            for entry in os.scandir(shard.path):
                if entry.is_file(follow_symlinks=False) and re.fullmatch(r"[0-9a-f]{64}\.jpg", entry.name):
                    Path(entry.path).unlink(missing_ok=True)
            os.rmdir(shard.path)
        except OSError:
            continue
    try:
        os.rmdir(folder)
    except OSError:
        pass
