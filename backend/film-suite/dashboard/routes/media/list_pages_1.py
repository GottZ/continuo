from __future__ import annotations

# Opt-in paging of POST /media/list (Hermes: continuo_media_list with page_size / cursor).
#
# The default answer keeps only the newest MEDIA_LIST_MAX_FILES files, so in a larger library the older files (often
# the finished clips) could not be reached at all. A paged request runs the very same bounded walk (_media_walk: same
# folders, same depth, same budgets, the project's work folders pruned before anything is counted or chosen) and
# serves the files newest first, ties by path, MEDIA_LIST_MAX_FILES at most per page. Page 1 at the full size is the
# default answer's files in the default order.
#
# The cursor is stateless: the server keeps nothing between pages (no cache to grow, nothing to expire). It is a
# compact token of fixed length whatever the path length: the scope it was made for, the inventory fingerprint of the
# FIRST page, whether a change was already seen, and an anchor (a digest of the last served file's path and modified
# time, never the path itself, so a cursor can name no file to read). Every page reads the server's folders and the
# project's work folders again: a cursor made for other folders or other work folders is refused
# (cursor_scope_changed), a damaged one too (cursor_invalid). The next page starts right after the anchor, so a file
# is served at most once while it is unchanged; when the anchor file is gone or was changed the position is lost and
# the page asks for a restart (cursor_position_gone) instead of guessing. inventory_changed compares with the first
# page and, once true, stays true on every later page until the listing starts again without a cursor (files that
# landed before the position, e.g. a new take, only show then). A walk cut short by its budgets says complete false
# on every page; that is not a change, and files it did not reach are missing from every page, never guessed.

_MEDIA_PAGE_CURSOR_VERSION = 2
_MEDIA_PAGE_HEX32 = re.compile(r"[0-9a-f]{32}")


def _media_page_refusal(code: str, message: str) -> dict[str, Any]:
    return {"error": message, "reason_code": code, "assets": [], "errors": [message]}


def _media_page_scope(roots: list[str], exclusions: list[str], project_ref: Any) -> str:
    """Fingerprint of what a page may list: the server's folders, the work folders left out, the project, the depth."""
    scope = {
        "roots": sorted({_approved_roots_module.canonical(str(root)) or os.path.normcase(str(root)) for root in roots}),
        "excluded": sorted(exclusions),
        "project": getattr(project_ref, "project_id", None),
        "depth": MEDIA_LIST_MAX_DEPTH,
        "order": "newest_first",
    }
    return hashlib.sha256(json.dumps(scope, sort_keys=True).encode("utf-8")).hexdigest()[:32]


def _media_page_inventory(found: list[dict[str, Any]], stop_reason: str | None) -> str:
    digest = hashlib.sha256((stop_reason or "").encode("utf-8"))
    for path, mtime_ns, size in sorted(item["_key"] for item in found):
        digest.update(f"\n{path}|{mtime_ns}|{size}".encode("utf-8", "surrogatepass"))
    return digest.hexdigest()[:32]


def _media_page_order(item: dict[str, Any]) -> tuple[float, str, str]:
    """Newest first, ties by path ignoring case, then by the exact path: the default listing's order (_scan_media_roots)."""
    return (-item["modified"], item["path"].lower(), item["path"])


def _media_page_anchor(item: dict[str, Any]) -> str:
    path, mtime_ns, _size = item["_key"]
    return hashlib.sha256(f"{path}\0{mtime_ns}".encode("utf-8", "surrogatepass")).hexdigest()[:32]


def _media_page_cursor_encode(scope: str, inventory: str, changed: bool, item: dict[str, Any]) -> str:
    body = {"v": _MEDIA_PAGE_CURSOR_VERSION, "s": scope, "i": inventory, "c": int(changed), "a": _media_page_anchor(item)}
    raw = json.dumps(body, separators=(",", ":")).encode("ascii")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _media_page_cursor_decode(cursor: str) -> dict[str, Any] | None:
    """The cursor's fields, or None for anything this server did not make (never partly trusted)."""
    try:
        text = cursor.strip()
        raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
        body = json.loads(raw.decode("ascii"))
    except (ValueError, UnicodeError, TypeError, AttributeError):
        return None
    if not isinstance(body, dict) or set(body) != {"v", "s", "i", "c", "a"} or body["v"] != _MEDIA_PAGE_CURSOR_VERSION:
        return None
    if not all(isinstance(body[k], str) and _MEDIA_PAGE_HEX32.fullmatch(body[k]) for k in ("s", "i", "a")):
        return None
    if type(body["c"]) is not int or body["c"] not in (0, 1):
        return None
    return {"scope": body["s"], "inventory": body["i"], "changed": bool(body["c"]), "anchor": body["a"]}


def _media_list_page(roots: list[str], request: MediaListRequest) -> dict[str, Any]:
    """Blocking: one page of the bounded listing (see the notes above); run it off the event loop."""
    page_size = int(MEDIA_LIST_MAX_FILES) if request.page_size is None else int(request.page_size)
    if page_size > int(MEDIA_LIST_MAX_FILES):
        return _media_page_refusal("page_size_invalid", f"page_size is at most {int(MEDIA_LIST_MAX_FILES)} files.")
    position_after = None
    if request.cursor is not None:
        position_after = _media_page_cursor_decode(request.cursor)
        if position_after is None:
            return _media_page_refusal("cursor_invalid", "This cursor is not one this listing made; start again without a cursor.")
    work_dirs = _project_work_dirs_of(request.project_ref)
    exclusions, _unusable = _media_exclusions(work_dirs)
    scope = _media_page_scope(roots, exclusions, request.project_ref)
    if position_after is not None and position_after["scope"] != scope:
        return _media_page_refusal(
            "cursor_scope_changed",
            "The folders or work folders of this listing changed since the cursor was made; start again without a cursor.",
        )

    walk = _media_walk(roots, work_dirs)
    found, stop_reason = walk["found"], walk["stop_reason"]
    inventory = _media_page_inventory(found, stop_reason)
    found.sort(key=_media_page_order)
    total = len(found)
    start = 0
    first_inventory, changed = inventory, False
    if position_after is not None:
        anchor = position_after["anchor"]
        index = next((n for n, item in enumerate(found) if _media_page_anchor(item) == anchor), None)
        if index is None:
            return _media_page_refusal(
                "cursor_position_gone",
                "The last file of the previous page was removed or changed, so the position is lost; start again without a cursor.",
            )
        start = index + 1
        first_inventory = position_after["inventory"]
        changed = position_after["changed"] or first_inventory != inventory
    chosen = found[start:start + page_size]
    end = start + len(chosen)
    next_cursor = _media_page_cursor_encode(scope, first_inventory, changed, chosen[-1]) if chosen and end < total else None
    assets, sounds_unread = _media_decorate(chosen)
    return {
        "assets": assets,
        "errors": walk["errors"],
        "summary": {
            "files_found": total,
            "files_returned": len(assets),
            "truncated": stop_reason is not None,  # paged: only an incomplete walk; more files are on later pages
            "truncated_reason": stop_reason,
            "max_depth": MEDIA_LIST_MAX_DEPTH,
            "per_root": walk["per_root"],
            "sounds_unread": sounds_unread,
            **({"exclusions_unusable": walk["unusable"]} if walk["asked"] else {}),
        },
        "paging": {
            "order": "newest_first",
            "page_size": page_size,
            "position": start,
            "total": total,
            "has_more": end < total,
            "next_cursor": next_cursor,
            "complete": stop_reason is None,
            "incomplete_reason": stop_reason,
            "inventory_changed": changed,
        },
    }
