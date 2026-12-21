"""Lane w11-cut item 1 (M-99, owner decision w10-merge-leftovers "w10-cut item 5"): the song has ONE representation.

The sound track with role music IS the Music lane. ``place_music`` writes the song as a sound clip on that track
(``source file:<track_sha256>``, ``map_id`` pinned on the clip); the M1 ``music`` lane stays empty and is not drawn.
Fit to beats reads the song from that track, also a song placed as a sound file (place_audio role music, no map_id:
the resolved map of that recording is accepted). Ducking, fades and gain keep working on it because it is a sound clip.
A legacy document whose M1 lane holds the song reads and fits exactly as before.
"""
from __future__ import annotations

import copy
import importlib

import pytest

from tests.backend.test_timeline_ops import ops, schema  # noqa: F401  (the package under test)

MAP_ID, SHA = "a" * 64, "b" * 64
RATE = {"num": 24, "den": 1}


def _base():
    state = schema.default_state()
    tl = state["timelines"][0]
    tl["tracks"][0]["items"] = [
        {"id": f"c{n}", "type": "clip", "source": {"kind": "take", "ref": f"t{n}"}, "source_in_frame": 0,
         "duration_frames": 96, "source_rate": dict(RATE), "media_info": {"frames": 400, "width": 1280, "height": 704, "has_audio": False},
         "enabled": True, "label": "", "note": "", "audio": "off", "anchors": {"in": None, "out": None}, "retime": None}
        for n in (1, 2, 3)]
    schema.validate_state(state)
    return state


def _map(track=SHA, map_id=MAP_ID):
    beat = 0.5
    return {"schema": "studio.music-map/1", "map_id": map_id, "track_sha256": track,
            "beats": [{"event_id": f"beat.{i:06d}", "time_seconds": round(i * beat, 3)} for i in range(1, 40)],
            "downbeats": [{"event_id": f"downbeat.{i:06d}", "time_seconds": round(i * 4 * beat, 3)} for i in range(1, 10)],
            "sections": [{"section_id": "section.intro", "start_seconds": 0, "end_seconds": 16.0, "label": "Intro"}]}


PLACE = {"op": "place_music", "track_sha256": SHA, "map_id": MAP_ID, "duration_frames": 480, "record_start_frame": 12}


def _tracks(state):
    return state["timelines"][0]["tracks"]


def test_place_music_writes_the_song_on_the_music_role_track_and_leaves_m1_empty():
    state, result = ops.apply_op(_base(), PLACE)
    m1 = next(t for t in _tracks(state) if t["kind"] == "music")
    assert m1["music"] is None, "the M1 lane is no second representation"
    music = [t for t in _tracks(state) if t["kind"] == "audio" and t["role"] == "music"]
    assert len(music) == 1 and len(music[0]["items"]) == 1, music
    song = music[0]["items"][0]
    assert song["source"] == {"kind": "media", "ref": "file:" + SHA} and song["map_id"] == MAP_ID
    assert (song["record_start_frame"], song["source_in_frame"], song["duration_frames"], song["gain_db"]) == (12, 0, 480, 0)
    assert result["op"] == "place_music" and result["track"] == music[0]["id"] and result["created"] == [song["id"]]
    schema.validate_state(state)


def test_placing_again_replaces_the_song_and_remove_music_takes_it_off():
    state, _ = ops.apply_op(_base(), PLACE)
    state, _ = ops.apply_op(state, {**PLACE, "record_start_frame": 0, "duration_frames": 240})
    songs = [i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"]]
    assert [(i["record_start_frame"], i["duration_frames"]) for i in songs] == [(0, 240)]
    state, result = ops.apply_op(state, {"op": "remove_music"})
    assert result == {"op": "remove_music"}
    assert not [i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"]]
    assert next(t for t in _tracks(state) if t["kind"] == "music")["music"] is None


def test_fit_to_beats_reads_the_song_on_the_music_role_track():
    state, _ = ops.apply_op(_base(), PLACE)
    state, result = ops.apply_op(state, {"op": "fit_to_beats", "clips": ["c1"], "grid": "downbeat", "map": _map()})
    # downbeat 2 at 4.0 s = frame 96 of the song, placed at 12 -> record frame 108 (the nearest to the clip end 96: 60 or 108)
    assert result["fitted"] and result["fitted"][0]["clip"] == "c1", result
    frame = result["fitted"][0]["frame"]
    assert frame in (60, 108) and state["timelines"][0]["tracks"][0]["items"][0]["anchors"]["out"]["map_id"] == MAP_ID


def test_fit_to_beats_works_with_a_song_placed_as_a_sound_file_without_map_id():
    """The census case: the song on A1 role music (audio/add place role music), not analysed when placed."""
    state, _ = ops.apply_op(_base(), {"op": "place_audio", "role": "music", "at_frame": 0, "clip": {
        "source": {"kind": "media", "ref": "file:" + SHA}, "media_info": {"frames": 720, "sample_rate": 48000, "channels": 2}}})
    state, result = ops.apply_op(state, {"op": "fit_to_beats", "clips": ["c1", "c2"], "grid": "downbeat", "map": _map()})
    assert [f["clip"] for f in result["fitted"]] == ["c1", "c2"], result
    with pytest.raises(schema.TimelineError) as caught:
        ops.apply_op(state, {"op": "fit_to_beats", "clips": ["c1"], "grid": "downbeat", "map": _map(track="c" * 64)})
    assert caught.value.code == "music_map_mismatch"


def test_the_placed_song_is_ducked_faded_and_gain_keyed_like_any_music_sound():
    state, _ = ops.apply_op(_base(), PLACE)
    song = next(i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"])
    state, _ = ops.apply_op(state, {"op": "place_audio", "role": "dialogue", "at_frame": 48, "clip": {
        "source": {"kind": "media", "ref": "file:" + "d" * 64}, "media_info": {"frames": 96, "sample_rate": 48000, "channels": 1}}})
    state, _ = ops.apply_op(state, {"op": "set_fades", "clip": song["id"], "fade_in_frames": 12, "fade_out_frames": 24})
    state, _ = ops.apply_op(state, {"op": "set_gain", "clip": song["id"], "gain_db": -3})
    state, duck = ops.apply_op(state, {"op": "auto_duck", "speech": {"file:" + "d" * 64: [[0, 2000]]}})
    after = next(i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"] if i["id"] == song["id"])
    assert (after["fade_in_frames"], after["fade_out_frames"], after["gain_db"]) == (12, 24, -3)
    assert after.get("volume_keys") and any(k["auto"] and k["gain_db"] < 0 for k in after["volume_keys"]), duck
    assert after["map_id"] == MAP_ID, "ducking keeps the pinned analysis"


def test_a_legacy_song_on_m1_still_fits_and_is_replaced_by_one_representation():
    legacy = _base()
    _tracks(legacy)[2]["music"] = {"track_sha256": SHA, "map_id": MAP_ID, "record_start_frame": 12, "source_in_frame": 0,
                                   "duration_frames": 480, "gain_db": 0}
    schema.validate_state(legacy)
    _state, result = ops.apply_op(legacy, {"op": "fit_to_beats", "clips": ["c1"], "grid": "downbeat", "map": _map()})
    assert result["fitted"][0]["clip"] == "c1"
    state, _ = ops.apply_op(legacy, PLACE)
    assert _tracks(state)[2]["music"] is None
    assert len([i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"]]) == 1

def test_placing_replaces_the_same_song_placed_before_analysis_and_refuses_another_sound():
    """A cut from before the song lane holds the song as a plain sound file on A1 (no map_id): Use in Cut
    replaces that clip (same file) instead of refusing; a different sound under the song is still refused."""
    plain = {"op": "place_audio", "role": "music", "at_frame": 0, "clip": {
        "source": {"kind": "media", "ref": "file:" + SHA}, "media_info": {"frames": 720, "sample_rate": 48000, "channels": 2}}}
    state, placed = ops.apply_op(_base(), plain)
    old_id = placed["created"][0] if placed.get("created") else None
    state, result = ops.apply_op(state, PLACE)
    songs = [i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"]]
    assert len(songs) == 1 and songs[0]["map_id"] == MAP_ID and songs[0]["record_start_frame"] == 12, songs
    assert old_id is None or result["removed"] == [old_id], result
    other = {**plain, "clip": {**plain["clip"], "source": {"kind": "media", "ref": "file:" + "c" * 64}}}
    state2, _ = ops.apply_op(_base(), other)
    with pytest.raises(schema.TimelineError) as caught:
        ops.apply_op(state2, PLACE)
    assert caught.value.code == "overlap"

def test_fit_to_beats_follows_a_new_map_of_the_same_song_and_repins_it():
    """P3S-11 (CUT-072): after a tempo fix the song has a new map (same track_sha256). Fit to beats by hand used the
    current map and was refused with "the music map is not the one placed on the timeline"; it now fits on the new
    map and the placed song's map_id follows in the same op. A map of another song is still refused, in fact form."""
    state, _ = ops.apply_op(_base(), PLACE)
    fixed = "e" * 64
    state, result = ops.apply_op(state, {"op": "fit_to_beats", "clips": ["c1"], "grid": "downbeat", "map": _map(map_id=fixed)})
    assert result["fitted"] and result["fitted"][0]["clip"] == "c1", result
    songs = [i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"] if "map_id" in i]
    assert [i["map_id"] for i in songs] == [fixed]
    assert state["timelines"][0]["tracks"][0]["items"][0]["anchors"]["out"]["map_id"] == fixed
    with pytest.raises(schema.TimelineError) as caught:
        ops.apply_op(state, {"op": "fit_to_beats", "clips": ["c1"], "grid": "downbeat", "map": _map(track="c" * 64, map_id="f" * 64)})
    assert caught.value.code == "music_map_mismatch" and str(caught.value) == "Song map changed"


def test_use_in_cut_refuses_to_replace_multiple_uses_of_the_same_song():
    state = _base()
    for frame in (0, 40):
        state, _ = ops.apply_op(state, {"op": "place_audio", "role": "music", "at_frame": frame, "clip": {
            "source": {"kind": "media", "ref": "file:" + SHA},
            "media_info": {"frames": 720, "sample_rate": 48000, "channels": 2}, "duration_frames": 24}})
    before = copy.deepcopy(state)
    with pytest.raises(schema.TimelineError) as caught:
        ops.apply_op(state, PLACE)
    assert caught.value.code == "song_ambiguous"
    assert state == before


def _other(state, start, frames, track="c", **over):
    return ops.apply_op(state, {"op": "place_music", "track_sha256": track * 64, "map_id": "d" * 64, "duration_frames": frames,
                                "record_start_frame": start, **over})


def _songs(state):
    return [(i["source"]["ref"][5:6], i["record_start_frame"], i["duration_frames"])
            for t in _tracks(state) if t["kind"] == "audio" for i in t["items"]]


def test_use_in_cut_with_another_song_replaces_the_only_song_in_the_way():
    state, first = ops.apply_op(_base(), PLACE)
    state, result = _other(state, 0, 240)
    assert result["removed"] == first["created"] and _songs(state) == [("c", 0, 240)]


def test_use_in_cut_with_another_song_leaves_a_song_elsewhere_alone():
    state, _ = ops.apply_op(_base(), {**PLACE, "record_start_frame": 0, "duration_frames": 100})
    kept = copy.deepcopy([i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"]][0])
    state, result = _other(state, 100, 50)
    assert result["removed"] == [] and _songs(state) == [("b", 0, 100), ("c", 100, 50)]
    assert [i for t in _tracks(state) if t["kind"] == "audio" for i in t["items"]][0] == kept


def test_use_in_cut_with_another_song_over_two_songs_changes_nothing():
    state, _ = ops.apply_op(_base(), {**PLACE, "record_start_frame": 0, "duration_frames": 100})
    state, _ = _other(state, 100, 50)
    before = copy.deepcopy(state)
    with pytest.raises(schema.TimelineError) as caught:
        _other(state, 0, 200, track="e")
    assert caught.value.code == "overlap" and state == before
