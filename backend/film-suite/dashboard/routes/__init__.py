"""Area composition with the historical API namespace as compatibility boundary.

Hermes imports the dashboard API under an arbitrary top-level module name.
All extracted declarations execute in that module's namespace: mutable state,
legacy monkeypatches, Pydantic forward references, reload cleanup and __file__
relative dependency paths therefore retain their original meaning. This is not
an alternate runtime API; plugin_api remains the single public export surface.
"""
import sys
import threading
import time
from importlib.machinery import SourceFileLoader
from pathlib import Path

# One facade loads at a time in a process. The dashboard mounts one while an agent tool or a resumed take may load the
# other (agent_tools.backend_api), and both register the packages under them by the same names in sys.modules: two loads
# at once took each other's packages away and both failed.
_LOADING = sys.modules.setdefault("_film_suite_facade_loading", type(sys)("_film_suite_facade_loading"))
_LOADING.__dict__.setdefault("gate", threading.Condition())
_WAIT_SECONDS = 60.0  # far above one load; a load that hangs does not keep the others out for good


def _another_loads():
    """Whether another thread is loading a facade. A load that failed has left sys.modules (its importer removes it)."""
    name, module, thread = _LOADING.__dict__.get("facade") or (None, None, None)
    return (module is not None and sys.modules.get(name) is module and thread.is_alive()
            and thread is not threading.current_thread())


def begin_facade(name):
    """plugin_api.py, before its first area: wait until no other thread is loading a facade."""
    until = time.monotonic() + _WAIT_SECONDS
    with _LOADING.gate:
        while _another_loads() and time.monotonic() < until:
            _LOADING.gate.wait(0.1)  # looks again by itself: a failed load tells nobody
        _LOADING.facade = (name, sys.modules.get(name), threading.current_thread())


def end_facade(name):
    """plugin_api.py, after its last area."""
    with _LOADING.gate:
        if (_LOADING.__dict__.get("facade") or (None,))[0] == name:
            _LOADING.facade = None
        _LOADING.gate.notify_all()


def load_area(relative_path, namespace):
    """Load one trusted, repository-owned composition unit, never caller input."""
    source = Path(__file__).parent / relative_path
    code = SourceFileLoader(namespace['__name__'], str(source)).get_code(namespace['__name__'])
    if code is None:
        raise ImportError(f'Route composition unit is unavailable: {source}')
    exec(code, namespace)
