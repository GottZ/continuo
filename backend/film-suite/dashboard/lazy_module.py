"""Serialize manual lazy imports without changing their synthetic module names."""

import _thread
import importlib.util
import sys
from types import ModuleType, SimpleNamespace

# The facade and standalone leaves can execute this file under different names.
# Publish only the locks and in-flight attempts, not the helper's code or a
# second module cache. Reloads still find (or miss) the original sys.modules keys.
_state_name = "_film_suite_lazy_import_state"
_state = ModuleType(_state_name)
_state.guard = _thread.allocate_lock()
_state.execution = _thread.RLock()
_state.pending = {}
_state = sys.modules.setdefault(_state_name, _state)


def load(spec, *, temporary=False, check_origin=False):
    """Return a finished module, or the same attempt's error to all its callers.

    Claim the attempt before waiting for the execution lock, but pick the owner
    only inside that reentrant lock. A module body can then load a dependency
    even if another thread has already queued an attempt for that dependency.
    """
    if spec is None or spec.loader is None:
        raise ImportError("Local module is unavailable.")
    name = spec.name
    # Standalone copies can use the same synthetic name for different files.
    # They share the execution lock, but not a result or failure across origins.
    pending_key = (name, spec.origin if check_origin else None)
    with _state.guard:
        attempt = _state.pending.get(pending_key)
        if attempt is None:
            cached = None if temporary else sys.modules.get(name)
            if cached is not None and (not check_origin or getattr(cached, "__file__", None) == spec.origin):
                return cached
            attempt = SimpleNamespace(module=None, error=None, running=False, done=False)
            _state.pending[pending_key] = attempt

    with _state.execution:
        if attempt.done:
            if attempt.error is not None:
                raise attempt.error
            return attempt.module
        if attempt.running:
            # Only the executing thread can reenter this lock during exec.
            return attempt.module
        attempt.running = True
        prefix = name + "."
        previous = {key: value for key, value in tuple(sys.modules.items()) if key == name or key.startswith(prefix)}
        try:
            attempt.module = importlib.util.module_from_spec(spec)
            sys.modules[name] = attempt.module
            spec.loader.exec_module(attempt.module)
        except BaseException as exc:
            attempt.error = exc
            raise
        finally:
            if temporary or attempt.error is not None:
                for key in tuple(sys.modules):
                    if key == name or key.startswith(prefix):
                        sys.modules.pop(key, None)
                sys.modules.update(previous)
            with _state.guard:
                attempt.done = True
                del _state.pending[pending_key]
        return attempt.module
