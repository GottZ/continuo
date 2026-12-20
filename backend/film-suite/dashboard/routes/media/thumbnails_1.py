from __future__ import annotations


def _load_pillow() -> Any:
    try:
        from PIL import Image
    except Exception:  # Pillow is optional
        return None
    return Image


def _render_thumbnail(path: Path, size: int) -> bytes:
    """Blocking: return a JPEG no larger than ``size`` px on its long edge."""
    image_module = _load_pillow()
    if image_module is None:
        raise RecipeError("thumbnail unavailable")
    with image_module.open(path) as source:
        source.draft("RGB", (size, size))
        picture = source.copy()
    picture.thumbnail((size, size))
    if picture.mode in ("RGBA", "LA", "P"):
        picture = picture.convert("RGBA")
        backdrop = image_module.new("RGB", picture.size, (255, 255, 255))
        backdrop.paste(picture, mask=picture.getchannel("A"))
        picture = backdrop
    elif picture.mode != "RGB":
        picture = picture.convert("RGB")
    buffer = io.BytesIO()
    picture.save(buffer, "JPEG", quality=80)
    return buffer.getvalue()


# MED-045: a clip's poster frame and a sound's waveform for the tiles.
# A clip: ONE frame at 10 % of its length (ffmpeg, fixed argv), scaled to the thumb size, cached ON DISK under the
# state root by (path, size, mtime_ns, thumb size): extracted once, every later read (also after a restart) is a
# file read. A sound: a small waveform drawn from peaks the backend already holds (MEDIA_PEAKS_CACHE, filled by
# /media/peaks); without stored peaks it is unavailable (404) and the tile shows its sound glyph.
MEDIA_POSTER_AT = 0.10


def _media_poster_dir() -> Path:
    base = _local_data.records_base()
    return Path(state_root(Path(base) / "hermes")) / "media-posters"


def _media_poster_file(path: Path, stat: os.stat_result, size: int) -> Path:
    key = hashlib.sha256(f"{os.path.normcase(str(path))}|{stat.st_size}|{stat.st_mtime_ns}|{size}".encode("utf-8")).hexdigest()
    return _media_poster_dir() / f"{key[:2]}" / f"{key}.jpg"


def _media_poster_render(path: Path, size: int, target: Path) -> bytes:
    """Blocking: extract one frame at 10 % of the clip into ``target`` (atomic) and return its bytes."""
    media = probe_media(path)
    duration = float(media.get("duration") or 0.0)
    at = max(0.0, duration * MEDIA_POSTER_AT)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".poster-", suffix=".jpg", dir=str(target.parent))
    os.close(fd)
    temporary = Path(name)
    try:
        _run([str(FFMPEG_PATH), "-hide_banner", "-loglevel", "error", "-ss", f"{at:.3f}", "-i", str(path), "-frames:v", "1",
              "-vf", f"scale={size}:{size}:force_original_aspect_ratio=decrease", "-q:v", "4", "-f", "image2", "-vcodec", "mjpeg",
              "-pix_fmt", "yuvj420p", "-y", str(temporary)], failure_message="thumbnail unavailable")
        body = temporary.read_bytes()
        if not body:
            raise RecipeError("thumbnail unavailable")
        _win_io.replace(temporary, target)
        return body
    finally:
        temporary.unlink(missing_ok=True)


def _media_poster(path: Path, stat: os.stat_result, size: int) -> bytes:
    target = _media_poster_file(path, stat, size)
    try:
        return _win_io.read_bytes(target)
    except OSError:
        return _media_poster_render(path, size, target)


def _media_wave_from_peaks(path: Path, stat: os.stat_result, size: int) -> bytes | None:
    """Blocking: a waveform JPEG from peaks already held for this file, or None (nothing is decoded here)."""
    image_module = _load_pillow()
    if image_module is None:
        return None
    facts = MEDIA_PROBE_CACHE.get((str(path), stat.st_mtime_ns, stat.st_size)) or {}
    keys = {facts.get("item_id")} - {None} | {f"{path}|{stat.st_mtime_ns}"}
    with _MEDIA_PEAKS_LOCK:
        held = [value for (key, _buckets), value in MEDIA_PEAKS_CACHE.items() if key in keys]
    if not held:
        return None
    peaks = max(held, key=lambda value: value.get("buckets", 0)).get("peaks") or []
    if not peaks:
        return None
    from PIL import ImageDraw  # Pillow is present: _load_pillow answered
    width, height = size, max(16, size * 10 // 16)
    picture = image_module.new("RGB", (width, height), (36, 38, 42))
    draw = ImageDraw.Draw(picture)
    middle = height / 2
    for x in range(width):
        low, high = peaks[min(len(peaks) - 1, x * len(peaks) // width)]
        draw.line([(x, middle - abs(high) * middle * 0.9), (x, middle + abs(low) * middle * 0.9)], fill=(190, 194, 200))
    buffer = io.BytesIO()
    picture.save(buffer, "JPEG", quality=80)
    return buffer.getvalue()


@router.post("/media/thumb")
async def media_thumb(request: MediaThumbRequest) -> Response:
    """Small JPEG for ONE approved picture, clip (poster frame, disk cache) or sound with stored peaks; 404 when unavailable."""

    def unavailable(status: int, message: str) -> JSONResponse:
        return JSONResponse({"error": message}, status_code=status)

    if request.ref is not None:
        # CUT-177: a folder still of the cut by ref, at viewer size (Resolve's viewer shows the linked
        # original). Only with its project; the footage index confines it to the project's folders.
        if request.project_ref is None:
            return JSONResponse(_folder_refusal(), status_code=403)  # a cut ref without its project: no folder to name
        try:
            located, _facts = await asyncio.to_thread(_timeline_footage_lookup(request.project_ref.project_id), request.ref)
            path = _confined_local_path(str(located), _request_roots([], request.project_ref, path=str(located), server_list=True))
        except RecipeError as exc:
            if isinstance(exc, _FolderNotApproved):
                return JSONResponse(_folder_refusal(exc), status_code=403)
            return unavailable(404, "thumbnail unavailable")
        except Exception:  # noqa: BLE001 - not this project's footage, moved or changed: offline
            return unavailable(404, "thumbnail unavailable")
        if MEDIA_EXTENSIONS.get(path.suffix.lower()) != "image":
            return unavailable(404, "thumbnail unavailable")
        limit = MEDIA_STILL_MAX_SIZE
    else:
        if not request.path:
            return unavailable(404, "thumbnail unavailable")
        try:
            path = _confined_local_path(request.path, _request_roots(request.approved_roots, request.project_ref, path=request.path, server_list=True))
        except RecipeError as exc:
            if isinstance(exc, _FolderNotApproved):
                return JSONResponse(_folder_refusal(exc), status_code=403)
            status = 403 if "outside every approved root" in str(exc) else 404
            return unavailable(status, f"Media thumbnail failed: {exc}")
        limit = MEDIA_THUMB_MAX_SIZE
    try:
        kind = MEDIA_EXTENSIONS.get(path.suffix.lower())
        size = max(MEDIA_THUMB_MIN_SIZE, min(2048 if request.reframe and kind == "image" and request.ref is None else limit, int(request.size)))  # a Crop / Pad bake reads the larger source
        if kind in ("video", "audio"):
            stat = path.stat()
            body = await asyncio.to_thread(_media_poster if kind == "video" else _media_wave_from_peaks, path, stat, size)
            if not body:
                return unavailable(404, "thumbnail unavailable")
            if request.format == "data_url":
                encoded = base64.b64encode(body).decode("ascii")
                return JSONResponse({"data_url": f"data:image/jpeg;base64,{encoded}"}, headers={"Cache-Control": "private, max-age=300"})
            return Response(content=body, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=300"})
        if kind != "image":
            return unavailable(404, "thumbnail unavailable")
        if _load_pillow() is None:
            return unavailable(404, "thumbnail unavailable")
        stat = path.stat()
        if stat.st_size > MEDIA_THUMB_SOURCE_MAX_BYTES:
            return unavailable(404, "thumbnail unavailable")
        cache_key = (str(path), stat.st_mtime_ns, stat.st_size, size)
        with _MEDIA_THUMB_LOCK:
            if (body := MEDIA_THUMB_CACHE.get(cache_key)) is not None:
                MEDIA_THUMB_CACHE.move_to_end(cache_key)
        if body is None:
            body = await asyncio.to_thread(_render_thumbnail, path, size)
            if size <= MEDIA_THUMB_MAX_SIZE:  # a reframe still is not held in memory
                with _MEDIA_THUMB_LOCK:
                    MEDIA_THUMB_CACHE[cache_key] = body
                    MEDIA_THUMB_CACHE.move_to_end(cache_key)
                    while len(MEDIA_THUMB_CACHE) > MEDIA_THUMB_CACHE_MAX_ENTRIES:
                        MEDIA_THUMB_CACHE.popitem(last=False)
        if request.format == "data_url":
            encoded = base64.b64encode(body).decode("ascii")
            return JSONResponse({"data_url": f"data:image/jpeg;base64,{encoded}"}, headers={"Cache-Control": "private, max-age=300"})
        return Response(content=body, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=300"})
    except Exception:  # unreadable/corrupt/oversized picture: the UI falls back to the placeholder
        return unavailable(404, "thumbnail unavailable")