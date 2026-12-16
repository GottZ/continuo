from __future__ import annotations

import importlib.util
import sys
import threading
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest

from tests.backend.helpers import add_hermes_agent_to_sys_path, repository_root


_MODULE_NAME = "image_caller_scope_test_module"


def _load_module():
    add_hermes_agent_to_sys_path()
    path = (
        repository_root()
        / "backend"
        / "film-suite"
        / "dashboard"
        / "studio_core"
        / "image_core"
        / "caller_scope.py"
    )
    sys.modules.pop(_MODULE_NAME, None)
    spec = importlib.util.spec_from_file_location(_MODULE_NAME, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[_MODULE_NAME] = module
    spec.loader.exec_module(module)
    return module


def _session(*, provider: str = "nous", org_id: str = "org-1", user_id: str = "user-1"):
    add_hermes_agent_to_sys_path()
    from hermes_cli.dashboard_auth.base import Session

    return Session(
        user_id=user_id,
        email="artist@example.test",
        display_name="Artist",
        org_id=org_id,
        provider=provider,
        expires_at=1_900_000_000,
        access_token="access-secret",
        refresh_token="refresh-secret",
    )


def _request(session=None, **state_values):
    state = SimpleNamespace(**state_values)
    if session is not None:
        state.session = session
    return SimpleNamespace(
        state=state,
        headers={"x-image-session-id": "caller-controlled"},
        query_params={"session_id": "caller-controlled"},
    )


def test_resolver_returns_opaque_stable_scope_from_verified_session_principal() -> None:
    module = _load_module()

    first = module.resolve_trusted_image_film_caller_scope(_request(_session()))
    second = module.resolve_trusted_image_film_caller_scope(_request(_session()))

    assert isinstance(first, module.TrustedImageFilmCallerScope)
    assert first.scope_id == second.scope_id
    assert first.scope_id.startswith("imgcaller_")
    assert len(first.scope_id) == len("imgcaller_") + 64
    assert "access-secret" not in first.scope_id
    assert "refresh-secret" not in first.scope_id
    assert "artist@example.test" not in first.scope_id
    assert first.provider == "nous"
    assert first.org_id == "org-1"
    assert first.user_id == "user-1"


def test_scope_is_bound_to_provider_org_and_user_not_request_transport_values() -> None:
    module = _load_module()
    base = _session()

    assert module.resolve_trusted_image_film_caller_scope(_request(base)).scope_id != module.resolve_trusted_image_film_caller_scope(
        _request(replace(base, user_id="user-2"))
    ).scope_id
    assert module.resolve_trusted_image_film_caller_scope(_request(base)).scope_id != module.resolve_trusted_image_film_caller_scope(
        _request(replace(base, org_id="org-2"))
    ).scope_id
    assert module.resolve_trusted_image_film_caller_scope(_request(base)).scope_id != module.resolve_trusted_image_film_caller_scope(
        _request(replace(base, provider="other"))
    ).scope_id

    transport_mutation = _request(base)
    transport_mutation.headers["x-image-session-id"] = "different-header"
    transport_mutation.query_params["session_id"] = "different-query"
    assert module.resolve_trusted_image_film_caller_scope(transport_mutation).scope_id == module.resolve_trusted_image_film_caller_scope(
        _request(base)
    ).scope_id


def test_missing_host_identity_fails_closed_for_loopback_requests() -> None:
    module = _load_module()

    with pytest.raises(module.ImageFilmCallerScopeError) as exc_info:
        module.resolve_trusted_image_film_caller_scope(_request())

    assert exc_info.value.code == "caller_identity_unavailable"


def test_token_principal_and_duck_typed_session_are_not_accepted_as_interactive_identity() -> None:
    module = _load_module()
    add_hermes_agent_to_sys_path()
    from hermes_cli.dashboard_auth.base import TokenPrincipal

    with pytest.raises(module.ImageFilmCallerScopeError) as token_error:
        module.resolve_trusted_image_film_caller_scope(
            _request(
                _session(),
                token_principal=TokenPrincipal(principal="service", provider="test"),
            )
        )
    assert token_error.value.code == "caller_identity_unavailable"

    with pytest.raises(module.ImageFilmCallerScopeError) as token_flag_error:
        module.resolve_trusted_image_film_caller_scope(
            _request(_session(), token_authenticated=True)
        )
    assert token_flag_error.value.code == "caller_identity_unavailable"

    duck_session = SimpleNamespace(
        user_id="user-1",
        email="artist@example.test",
        display_name="Artist",
        org_id="org-1",
        provider="nous",
        expires_at=1_900_000_000,
        access_token="access-secret",
        refresh_token="refresh-secret",
    )
    with pytest.raises(module.ImageFilmCallerScopeError) as duck_error:
        module.resolve_trusted_image_film_caller_scope(_request(duck_session))
    assert duck_error.value.code == "caller_identity_invalid"


def test_malformed_verified_session_fields_fail_closed_without_echoing_values() -> None:
    module = _load_module()
    malformed = _session(user_id="user\x00secret")

    with pytest.raises(module.ImageFilmCallerScopeError) as exc_info:
        module.resolve_trusted_image_film_caller_scope(_request(malformed))

    assert exc_info.value.code == "caller_identity_invalid"
    assert "secret" not in str(exc_info.value)


# Design change w39-p4-be (catalog review point 1, not a weakened check): the Desktop person is no longer asked of
# Hermes' private session verifier and app.state; Hermes refuses an unauthenticated /api/plugins/film-suite/* request
# before the router runs.  The plugin decides only which authenticated caller it is: a request on the plugin mount,
# from a loopback peer to a loopback Host, in a Desktop backend.  Every refusal below stays a refusal.
DESKTOP_PATH = "/api/plugins/film-suite/projects/image-producer/session"


def _desktop_request(
    *,
    client: str | None = "127.0.0.1",
    host: str = "127.0.0.1:9119",
    path: str = DESKTOP_PATH,
):
    return SimpleNamespace(
        state=SimpleNamespace(),
        client=SimpleNamespace(host=client, port=50000) if client is not None else None,
        headers={"host": host},
        scope={"type": "http", "path": path, "root_path": ""},
    )


def test_explicitly_authenticated_hermes_desktop_loopback_gets_a_distinct_stable_scope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = _load_module()

    monkeypatch.setenv("HERMES_DESKTOP", "1")

    first = module.resolve_trusted_image_film_caller_scope(_desktop_request())
    second = module.resolve_trusted_image_film_caller_scope(_desktop_request())

    assert first.scope_id == second.scope_id
    assert first.scope_id.startswith("imgcaller_")
    assert first.principal_kind == "hermes_desktop_loopback_principal"
    assert first.principal_id == "desktop"
    assert first.provider == "hermes_desktop"
    assert first.org_id == ""
    assert first.user_id == ""
    assert first.scope_id != module.resolve_trusted_image_film_caller_scope(_request(_session())).scope_id
    # Design change w38-sdk rule 11 (not a weakened check): process scope shared across apps.
    assert first.scope_id == module.resolve_trusted_image_film_caller_scope(_desktop_request(host="localhost:9119")).scope_id


def test_loopback_locality_or_desktop_flag_without_the_hermes_gate_fails_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = _load_module()

    monkeypatch.setenv("HERMES_DESKTOP", "1")
    # Loopback, but not on the plugin mount: Hermes' authentication never ran for it (an in-process app).
    with pytest.raises(module.ImageFilmCallerScopeError) as not_gated:
        module.resolve_trusted_image_film_caller_scope(_desktop_request(path="/projects/image-producer/session"))
    assert not_gated.value.code == "caller_identity_unavailable"

    monkeypatch.delenv("HERMES_DESKTOP")
    with pytest.raises(module.ImageFilmCallerScopeError) as generic_loopback:
        module.resolve_trusted_image_film_caller_scope(_desktop_request())
    assert generic_loopback.value.code == "caller_identity_unavailable"
    assert module._DESKTOP_SCOPE_NONCE is None


def test_desktop_scope_is_not_given_to_non_loopback_or_gated_requests(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = _load_module()

    monkeypatch.setenv("HERMES_DESKTOP", "1")

    for request in (
        _desktop_request(client="0.0.0.0"),
        _desktop_request(client="192.168.1.20"),
        _desktop_request(host="0.0.0.0:9119"),
        _desktop_request(host="studio.example.com"),       # a gated deployment's public host
    ):
        with pytest.raises(module.ImageFilmCallerScopeError) as exc_info:
            module.resolve_trusted_image_film_caller_scope(request)
        assert exc_info.value.code == "caller_identity_unavailable"


def test_desktop_state_flags_are_not_an_authentication_substitute(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = _load_module()
    request = _desktop_request(path="/projects/image-producer/session")
    request.state.desktop_authenticated = True
    request.state.desktop_principal = "desktop"
    monkeypatch.setenv("HERMES_DESKTOP", "1")

    with pytest.raises(module.ImageFilmCallerScopeError) as exc_info:
        module.resolve_trusted_image_film_caller_scope(request)

    assert exc_info.value.code == "caller_identity_unavailable"


def test_parallel_first_desktop_requests_share_one_application_scope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = _load_module()

    monkeypatch.setenv("HERMES_DESKTOP", "1")
    first_nonce_entered = threading.Event()
    second_nonce_entered = threading.Event()
    release_first_nonce = threading.Event()
    nonce_calls = 0
    nonce_calls_lock = threading.Lock()

    def synchronized_nonce(_size: int) -> str:
        nonlocal nonce_calls
        with nonce_calls_lock:
            nonce_calls += 1
            call_number = nonce_calls
        if call_number == 1:
            first_nonce_entered.set()
            assert release_first_nonce.wait(timeout=5)
            return "a" * 64
        second_nonce_entered.set()
        return "b" * 64

    monkeypatch.setattr(module.secrets, "token_hex", synchronized_nonce)
    scopes: list[str] = []
    failures: list[BaseException] = []

    def resolve() -> None:
        try:
            scopes.append(
                module.resolve_trusted_image_film_caller_scope(
                    _desktop_request()
                ).scope_id
            )
        except BaseException as exc:  # preserve the worker failure for the assertion
            failures.append(exc)

    first = threading.Thread(target=resolve)
    second = threading.Thread(target=resolve)
    first.start()
    assert first_nonce_entered.wait(timeout=5)
    second.start()
    second_nonce_entered.wait(timeout=0.25)
    release_first_nonce.set()
    for thread in (first, second):
        thread.join(timeout=5)

    assert not first.is_alive()
    assert not second.is_alive()
    assert failures == []
    assert len(scopes) == 2
    assert len(set(scopes)) == 1
    assert nonce_calls == 1


# Hermes 1.0 Desktop talks to the shared gateway, which runs without HERMES_DESKTOP. Hermes admits each of the app's own
# calls with a native grant (a single-use ticket from the gateway's owner-only control channel, sent from loopback
# without an Origin) and records it on request.state.native_http_principal before the plugin router runs.
def _native_grant(**changes):
    grant = {"instance_id": "f" * 32, "profile_id": "hermes-home", "subject": "owner", "purpose": "native-http",
             "capabilities": frozenset({"http:owner"}), "scope": "profile"}
    grant.update(changes)
    return grant


def _hermes1_desktop_request(grant="default", **request_changes):
    request = _desktop_request(**request_changes)
    request.state.native_http_principal = _native_grant() if grant == "default" else grant
    return request


def test_hermes_1_desktop_with_the_native_grant_is_the_desktop_person(monkeypatch: pytest.MonkeyPatch) -> None:
    module = _load_module()
    monkeypatch.delenv("HERMES_DESKTOP", raising=False)

    first = module.resolve_trusted_image_film_caller_scope(_hermes1_desktop_request())
    second = module.resolve_trusted_image_film_caller_scope(_hermes1_desktop_request(host="localhost:9119"))

    assert first == second
    assert first.principal_kind == "hermes_desktop_loopback_principal"
    assert first.principal_id == "desktop"
    assert module._desktop_loopback_request_is_authenticated(_hermes1_desktop_request()) == module._DESKTOP_SCOPE_NONCE


def test_only_hermes_owner_grant_on_the_mount_from_loopback_is_the_person(monkeypatch: pytest.MonkeyPatch) -> None:
    module = _load_module()
    monkeypatch.delenv("HERMES_DESKTOP", raising=False)

    for request in (
        _hermes1_desktop_request(_native_grant(purpose="interactive")),
        _hermes1_desktop_request(_native_grant(capabilities=frozenset({"http:owner", "session:create"}))),
        _hermes1_desktop_request(_native_grant(capabilities=["http:owner"])),
        _hermes1_desktop_request(True),
        _hermes1_desktop_request("native-http"),
        _hermes1_desktop_request(SimpleNamespace(**_native_grant())),
        _hermes1_desktop_request(path="/projects/image-producer/session"),   # not through Hermes' gate
        _hermes1_desktop_request(client="192.0.2.10"),                      # another computer
        _hermes1_desktop_request(client=None),
        _hermes1_desktop_request(host="studio.example.com"),
    ):
        with pytest.raises(module.ImageFilmCallerScopeError) as exc_info:
            module.resolve_trusted_image_film_caller_scope(request)
        assert exc_info.value.code == "caller_identity_unavailable"
    assert module._DESKTOP_SCOPE_NONCE is None


def test_a_hermes_tool_call_never_becomes_the_person_with_a_native_grant(monkeypatch: pytest.MonkeyPatch) -> None:
    module = _load_module()
    monkeypatch.delenv("HERMES_DESKTOP", raising=False)

    with module.trusted_agent_call():
        for request in (_hermes1_desktop_request(), _hermes1_desktop_request(path="/projects/image-producer/session")):
            with pytest.raises(module.ImageFilmCallerScopeError) as exc_info:
                module.resolve_trusted_image_film_caller_scope(request)
            assert exc_info.value.code == "caller_identity_unavailable"
    assert module._DESKTOP_SCOPE_NONCE is None


def test_after_the_person_came_with_the_grant_a_tool_call_reuses_that_scope(monkeypatch: pytest.MonkeyPatch) -> None:
    module = _load_module()
    monkeypatch.delenv("HERMES_DESKTOP", raising=False)

    person = module.resolve_trusted_image_film_caller_scope(_hermes1_desktop_request())
    with module.trusted_agent_call():
        tool = module.resolve_trusted_image_film_caller_scope(_desktop_request(path="/projects/image-producer/session"))
        with pytest.raises(module.ImageFilmCallerScopeError):
            module.resolve_trusted_image_film_caller_scope(_desktop_request(client="192.0.2.10"))
    assert tool == person
