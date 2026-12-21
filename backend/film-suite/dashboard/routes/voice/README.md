# voice routes

Audio page, Create (speak one line; lane fs-voice). `voice_1.py` and `stop_1.py` are loaded in order by `dashboard/plugin_api.py`; declarations execute in its public namespace.

The domain lives in `dashboard/voice/` (targets.py: pinned graphs + health; store.py: voices/characters/lines/takes; runner.py: one take; asr.py: local faster-whisper).

```bash
python -m pytest tests/backend/test_voice_targets.py tests/backend/test_voice_routes.py -q
```
