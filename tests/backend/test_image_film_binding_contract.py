from __future__ import annotations

import copy
import hashlib
import importlib
import importlib.util
import json
import subprocess
import sys
import unittest
from pathlib import Path
from types import ModuleType

import jsonschema

from tests.backend.helpers import repository_root


_GENERATION_PACKAGE = "u5_binding_contract_test_generation"
_IMAGE_CORE_PACKAGE = "u5_binding_contract_test_core"


def _load_package(name: str, directory: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(
        name,
        directory / "__init__.py",
        submodule_search_locations=[str(directory)],
    )
    if spec is None or spec.loader is None:
        raise RuntimeError(f"could not load {name}")
    package = importlib.util.module_from_spec(spec)
    sys.modules[name] = package
    spec.loader.exec_module(package)
    return package


def _load_contract() -> ModuleType | None:
    root = repository_root()
    dashboard = root / "backend" / "film-suite" / "dashboard"
    try:
        _load_package(_GENERATION_PACKAGE, dashboard / "generation")
        _load_package(_IMAGE_CORE_PACKAGE, dashboard / "studio_core" / "image_core")
        return importlib.import_module(f"{_IMAGE_CORE_PACKAGE}.film_binding_contract")
    except (ImportError, FileNotFoundError):
        return None


class ImageFilmBindingContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.contract = _load_contract()
        cls.root = repository_root()
        cls.fixture_dir = cls.root / "tests" / "fixtures" / "image-contract"
        cls.v1_path = cls.fixture_dir / "examples" / "bindings-v1.json"
        cls.v2_path = cls.fixture_dir / "u5" / "binding-v2" / "bindings-v2-generated.json"
        cls.expected_project_id = "prj_99999999999999999999999999999999"

    def require_contract(self) -> ModuleType:
        self.assertIsNotNone(self.contract, "the U5 binding contract module must exist")
        return self.contract

    def v1(self) -> dict[str, object]:
        return json.loads(self.v1_path.read_text(encoding="utf-8"))

    def v2_generated(self) -> dict[str, object]:
        return json.loads(self.v2_path.read_text(encoding="utf-8"))

    def v2_mixed(self) -> dict[str, object]:
        value = self.v2_generated()
        revision = value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]
        imported_id = "imgmat_dddddddddddddddddddddddddddddddd"
        artifact = revision["content"]["alternatives"][0]
        revision["content"]["references"] = [{
            "reference_id": "imgref_cccccccccccccccccccccccccccccccc",
            "material_id": imported_id,
            "role": "cobalt scarf",
            "instruction": "Use the scarf colour and weave as visual reference.",
            "preserve": "Do not change the scarf to a different garment.",
        }]
        revision["selected_artifact"] = artifact["material_id"]
        revision["material_ids"] = sorted([imported_id, artifact["material_id"]])
        materials = value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["materials"]
        materials.append({
            "material_id": imported_id,
            "sha256": "1" * 64,
            "media_type": "image",
            "label": "cobalt scarf reference.png",
            "availability": "available",
        })
        materials.sort(key=lambda item: item["material_id"])
        return value

    def v2_empty(self) -> dict[str, object]:
        value = self.v1()
        value["schema"] = "studio.image-bindings/2"
        value["state"]["bindings"] = []
        value["state"]["receipts"] = []
        return value

    def validate(self, value: dict[str, object]) -> dict[str, object]:
        return self.require_contract().validate_image_bindings(
            value, expected_project_id=self.expected_project_id
        )

    def assert_rejected(self, value: dict[str, object], *, project: str | None = None) -> None:
        with self.assertRaises(self.require_contract().FilmBindingContractError):
            self.require_contract().validate_image_bindings(
                value,
                expected_project_id=self.expected_project_id if project is None else project,
            )

    def test_v1_projection_callable_is_present_and_pure(self) -> None:
        contract = self.require_contract()
        value = self.v1()
        before = copy.deepcopy(value)
        projected = contract.project_bindings_v1_to_v2(
            value, expected_project_id=value["project_id"]
        )
        self.assertEqual(value, before)
        self.assertEqual(projected["schema"], "studio.image-bindings/2")
        self.assertEqual(
            {key: projected[key] for key in projected if key != "schema"},
            {key: value[key] for key in value if key != "schema"},
        )
        self.assertEqual(contract.validate_image_bindings_v1(value, value["project_id"]), value)
        self.assertEqual(contract.validate_image_bindings_v2(projected, value["project_id"]), projected)

    def test_imported_generated_mixed_and_empty_states_use_one_public_validator(self) -> None:
        for name, value in (
            ("v1-imported", self.v1()),
            ("v2-generated", self.v2_generated()),
            ("v2-mixed", self.v2_mixed()),
            ("v2-empty", self.v2_empty()),
        ):
            with self.subTest(state=name):
                self.assertEqual(self.validate(value), value)

    def test_valid_v1_and_v2_fixtures_validate_against_their_closed_json_schemas(self) -> None:
        v1_schema = json.loads((self.fixture_dir / "image-bindings.schema.json").read_text(encoding="utf-8"))
        v2_schema = json.loads((self.fixture_dir / "u5" / "image-bindings-v2.schema.json").read_text(encoding="utf-8"))
        jsonschema.Draft202012Validator(v1_schema).validate(self.v1())
        jsonschema.Draft202012Validator(v2_schema).validate(self.v2_generated())
        jsonschema.Draft202012Validator(v2_schema).validate(self.v2_mixed())
        jsonschema.Draft202012Validator(v2_schema).validate(self.v2_empty())

    def test_v2_schema_rejects_generated_artifact_version_two(self) -> None:
        schema = json.loads((self.fixture_dir / "u5" / "image-bindings-v2.schema.json").read_text(encoding="utf-8"))
        bad = self.v2_generated()
        bad["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["alternatives"][0]["artifact_version"] = 2
        with self.assertRaises(jsonschema.ValidationError):
            jsonschema.Draft202012Validator(schema).validate(bad)

    def test_v1_bytes_are_not_changed_and_projection_changes_only_schema(self) -> None:
        original = self.v1_path.read_bytes()
        self.assertEqual(
            hashlib.sha256(original).hexdigest(),
            "6ddccd0a694b6e79f413987f7c9a72234e3ce4a656939b75e0d7613db61d08e4",
        )
        value = self.v1()
        projected = self.require_contract().project_v1_to_v2(value, self.expected_project_id)
        self.assertEqual(self.v1_path.read_bytes(), original)
        self.assertEqual(projected["project_id"], value["project_id"])
        self.assertEqual(projected["state"], value["state"])

    def test_v1_rejects_generated_artifact_and_v2_rejects_wrong_artifact_version(self) -> None:
        generated = self.v2_generated()
        v1 = copy.deepcopy(generated)
        v1["schema"] = "studio.image-bindings/1"
        self.assert_rejected(v1)
        for version in (2, True):
            bad = copy.deepcopy(generated)
            bad["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["alternatives"][0]["artifact_version"] = version
            self.assert_rejected(bad)

    def test_generated_provenance_is_delegated_and_malformed_facts_are_rejected(self) -> None:
        base = self.v2_generated()
        path = base["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["alternatives"][0]
        for name, mutation in (
            ("unknown-key", lambda item: item.update(unexpected=True)),
            ("wrong-schema", lambda item: item.update(schema="studio.image-artifact-ref/1")),
            ("wrong-origin", lambda item: item.update(origin="imported")),
            ("wrong-producer-schema", lambda item: item.update(producer_job_schema="other/1")),
            ("wrong-format", lambda item: item.update(format="jpeg")),
            ("wrong-job-id", lambda item: item.update(producer_job_id="imgjob_" + "g" * 32)),
            ("wrong-request-hash", lambda item: item.update(request_snapshot_sha256="z" * 64)),
            ("bool-byte-size", lambda item: item.update(byte_size=True)),
        ):
            with self.subTest(mutation=name):
                bad = copy.deepcopy(base)
                mutation(bad["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["alternatives"][0])
                self.assert_rejected(bad)
        # A valid-looking arbitrary hash is structural evidence only; this path
        # does not claim to authenticate source bytes.
        arbitrary = copy.deepcopy(base)
        artifact = arbitrary["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["alternatives"][0]
        artifact["artifact_sha256"] = "a" * 64
        material = arbitrary["state"]["bindings"][0]["adoptions"][0]["snapshot"]["materials"][0]
        material["sha256"] = "a" * 64
        self.assertEqual(self.validate(arbitrary), arbitrary)

    def test_foreign_suffix_module_cannot_authorize_generated_artifact_in_fresh_process(self) -> None:
        script = r"""
import importlib
import importlib.util
import json
import sys
from pathlib import Path
from types import ModuleType

root = Path(sys.argv[1])
fixture = json.loads(
    (root / "tests" / "fixtures" / "image-contract" / "u5" / "binding-v2" / "bindings-v2-generated.json")
    .read_text(encoding="utf-8")
)
artifact = fixture["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["alternatives"][0]
artifact["schema"] = "not-the-accepted-artifact-schema"

foreign = ModuleType("foreign.image_contract")
foreign.validate_artifact_ref = lambda value: None
foreign.validate_imported_artifact_ref = lambda value: None
foreign.canonical_bytes = lambda value: b"{}"
foreign.sha256 = lambda value: fixture["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["intent_sha256"]
sys.modules["foreign.image_contract"] = foreign

image_core = root / "backend" / "film-suite" / "dashboard" / "studio_core" / "image_core"
spec = importlib.util.spec_from_file_location(
    "u5_fresh_foreign_probe",
    image_core / "__init__.py",
    submodule_search_locations=[str(image_core)],
)
if spec is None or spec.loader is None:
    raise RuntimeError("could not load the synthetic image core package")
package = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = package
spec.loader.exec_module(package)
contract = importlib.import_module("u5_fresh_foreign_probe.film_binding_contract")
try:
    contract.validate_image_bindings(fixture, fixture["project_id"])
except contract.FilmBindingContractError as exc:
    print(json.dumps({"accepted": False, "code": exc.code}))
else:
    print(json.dumps({"accepted": True}))
"""
        completed = subprocess.run(
            [sys.executable, "-c", script, str(self.root)],
            cwd=self.root,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        result = json.loads(completed.stdout)
        self.assertFalse(result["accepted"], result)

    def test_v2_persists_first_new_reference_receipt_at_cas_zero(self) -> None:
        first = self.v1()
        first["schema"] = "studio.image-bindings/2"
        first["revision"] = 1
        receipt = first["state"]["receipts"][0]
        receipt["operation_kind"] = "film_image_adopt_new_reference"
        receipt["expected_revision"] = 0
        receipt["committed_revision"] = 1

        self.assertEqual(self.validate(first), first)
        schema = json.loads(
            (self.fixture_dir / "u5" / "image-bindings-v2.schema.json").read_text(encoding="utf-8")
        )
        jsonschema.Draft202012Validator(schema).validate(first)

        legacy_kind_cas_zero = copy.deepcopy(first)
        legacy_kind_cas_zero["state"]["receipts"][0]["operation_kind"] = "film_image_adopt"
        self.assert_rejected(legacy_kind_cas_zero)
        with self.assertRaises(jsonschema.ValidationError):
            jsonschema.Draft202012Validator(schema).validate(legacy_kind_cas_zero)

        legacy = copy.deepcopy(first)
        legacy["schema"] = "studio.image-bindings/1"
        self.assert_rejected(legacy)
        for invalid in (True, -1):
            with self.subTest(invalid=invalid):
                bad = copy.deepcopy(first)
                bad["state"]["receipts"][0]["expected_revision"] = invalid
                self.assert_rejected(bad)

    def test_committed_receipt_requires_complete_assigned_replay_identity(self) -> None:
        mutations = {
            "target_binding": lambda receipt: receipt["target_scope"].__setitem__("binding_id", None),
            "result_binding": lambda receipt: receipt["result"].__setitem__("binding_id", None),
            "result_adoption": lambda receipt: receipt["result"].__setitem__("adoption_id", None),
        }
        schema = json.loads(
            (self.fixture_dir / "u5" / "image-bindings-v2.schema.json").read_text(encoding="utf-8")
        )
        for name, mutate in mutations.items():
            with self.subTest(name=name):
                bad = self.v1()
                bad["schema"] = "studio.image-bindings/2"
                mutate(bad["state"]["receipts"][0])
                self.assert_rejected(bad)
                with self.assertRaises(jsonschema.ValidationError):
                    jsonschema.Draft202012Validator(schema).validate(bad)

    def test_root_schema_containers_raise_stable_contract_error(self) -> None:
        for value in ([], {}):
            with self.subTest(value_type=type(value).__name__):
                bad = self.v1()
                bad["schema"] = value
                with self.assertRaises(self.require_contract().FilmBindingContractError) as caught:
                    self.validate(bad)
                self.assertEqual(caught.exception.code, "bindings-schema")

    def test_json_enum_containers_raise_stable_contract_errors(self) -> None:
        cases = (
            (
                "operation_kind",
                lambda doc, value: doc["state"]["receipts"][0].__setitem__("operation_kind", value),
                "receipt-operation-kind",
            ),
            (
                "availability",
                lambda doc, value: doc["state"]["bindings"][0]["adoptions"][0]["snapshot"]["materials"][0].__setitem__(
                    "availability", value
                ),
                "snapshot-material-availability",
            ),
        )
        for field, mutate, expected_code in cases:
            for value in ([], {}):
                with self.subTest(field=field, value_type=type(value).__name__):
                    bad = self.v1()
                    mutate(bad, value)
                    with self.assertRaises(self.require_contract().FilmBindingContractError) as caught:
                        self.validate(bad)
                    self.assertEqual(caught.exception.code, expected_code)

    def test_receipt_operation_id_must_match_result_adoption_operation(self) -> None:
        bad = self.v1()
        adoption_operation_id = bad["state"]["bindings"][0]["adoptions"][0]["operation_id"]
        replacement = "imgop_" + "e" * 32
        self.assertNotEqual(replacement, adoption_operation_id)
        bad["state"]["receipts"][0]["operation_id"] = replacement
        with self.assertRaises(self.require_contract().FilmBindingContractError) as caught:
            self.validate(bad)
        self.assertEqual(caught.exception.code, "receipt-result-operation-mismatch")

    def test_receipt_commit_revision_is_bounded_and_one_append_while_old_receipts_survive(self) -> None:
        future = self.v1()
        future["state"]["receipts"][0]["committed_revision"] = 99
        with self.assertRaises(self.require_contract().FilmBindingContractError) as caught:
            self.validate(future)
        self.assertEqual(caught.exception.code, "receipt-committed-revision-future")

        wrong_cas = self.v1()
        wrong_cas["revision"] = 3
        wrong_cas["state"]["receipts"][0]["expected_revision"] = 2
        wrong_cas["state"]["receipts"][0]["committed_revision"] = 2
        with self.assertRaises(self.require_contract().FilmBindingContractError) as caught:
            self.validate(wrong_cas)
        self.assertEqual(caught.exception.code, "receipt-cas-mismatch")

        retained = self.v1()
        retained["revision"] = 3
        self.assertEqual(self.validate(retained), retained)

    def test_graph_budget_rejects_broad_children_before_stack_growth_and_allows_supported_limits(self) -> None:
        broad_list = self.v1()
        broad_list["unexpected"] = [None] * 250_001
        with self.assertRaises(self.require_contract().FilmBindingContractError) as caught:
            self.validate(broad_list)
        self.assertEqual(caught.exception.code, "binding-node-count-exceeded")

        broad_dict = self.v1()
        broad_dict["unexpected"] = {f"child_{index}": None for index in range(250_001)}
        with self.assertRaises(self.require_contract().FilmBindingContractError) as caught:
            self.validate(broad_dict)
        self.assertEqual(caught.exception.code, "binding-node-count-exceeded")

        max_bindings = self.v1()
        template = copy.deepcopy(max_bindings["state"]["bindings"][0])
        max_bindings["state"]["bindings"] = []
        max_bindings["state"]["receipts"] = []
        for index in range(self.require_contract().MAX_BINDINGS):
            suffix = f"{index + 1:032x}"
            binding = copy.deepcopy(template)
            binding["binding_id"] = "imgbind_" + suffix
            binding["film_reference_id"] = "filmref_" + suffix
            adoption = binding["adoptions"][0]
            adoption["adoption_id"] = "imgadopt_" + suffix
            adoption["operation_id"] = "imgop_" + suffix
            binding["active_adoption_id"] = adoption["adoption_id"]
            max_bindings["state"]["bindings"].append(binding)
        self.assertEqual(self.validate(max_bindings), max_bindings)

        max_receipts = self.v1()
        binding_template = copy.deepcopy(max_receipts["state"]["bindings"][0])
        receipt_template = copy.deepcopy(max_receipts["state"]["receipts"][0])
        max_receipts["state"]["bindings"] = []
        max_receipts["state"]["receipts"] = []
        for index in range(self.require_contract().MAX_RECEIPTS):
            suffix = f"{index + 1000:032x}"
            binding = copy.deepcopy(binding_template)
            binding["binding_id"] = "imgbind_" + suffix
            binding["film_reference_id"] = "filmref_" + suffix
            adoption = binding["adoptions"][0]
            adoption["adoption_id"] = "imgadopt_" + suffix
            adoption["operation_id"] = "imgop_" + suffix
            binding["active_adoption_id"] = adoption["adoption_id"]
            max_receipts["state"]["bindings"].append(binding)

            receipt = copy.deepcopy(receipt_template)
            receipt["operation_id"] = adoption["operation_id"]
            receipt["target_scope"]["binding_id"] = binding["binding_id"]
            receipt["target_scope"]["film_reference_id"] = binding["film_reference_id"]
            receipt["result"]["binding_id"] = binding["binding_id"]
            receipt["result"]["adoption_id"] = adoption["adoption_id"]
            max_receipts["state"]["receipts"].append(receipt)
        self.assertEqual(self.validate(max_receipts), max_receipts)

    def test_closed_structure_rejects_unknown_keys_at_every_binding_snapshot_level(self) -> None:
        cases: list[tuple[str, tuple[str, ...]]] = [
            ("root", ("unexpected",)),
            ("state", ("state", "unexpected")),
            ("binding", ("state", "bindings", 0, "unexpected")),
            ("adoption", ("state", "bindings", 0, "adoptions", 0, "unexpected")),
            ("snapshot", ("state", "bindings", 0, "adoptions", 0, "snapshot", "unexpected")),
            ("revision", ("state", "bindings", 0, "adoptions", 0, "snapshot", "revision", "unexpected")),
            ("content", ("state", "bindings", 0, "adoptions", 0, "snapshot", "revision", "content", "unexpected")),
            ("reference", ("state", "bindings", 0, "adoptions", 0, "snapshot", "revision", "content", "references", 0, "unexpected")),
            ("material", ("state", "bindings", 0, "adoptions", 0, "snapshot", "materials", 0, "unexpected")),
            ("receipt", ("state", "receipts", 0, "unexpected")),
        ]
        for name, path in cases:
            with self.subTest(level=name):
                bad = self.v1()
                cursor: object = bad
                for key in path[:-1]:
                    cursor = cursor[key]  # type: ignore[index]
                cursor[path[-1]] = True  # type: ignore[index]
                self.assert_rejected(bad)

    def test_wrong_project_and_strict_revision_types_are_rejected(self) -> None:
        for name, mutate in (
            ("root-project", lambda value: value.update(project_id="prj_" + "8" * 32)),
            ("root-revision-bool", lambda value: value.update(revision=True)),
            ("root-revision-float", lambda value: value.update(revision=2.0)),
            ("root-revision-zero", lambda value: value.update(revision=0)),
            ("receipt-expected-revision-bool", lambda value: value["state"]["receipts"][0].update(expected_revision=True)),
            ("receipt-expected-revision-zero", lambda value: value["state"]["receipts"][0].update(expected_revision=0)),
            ("receipt-committed-revision-bool", lambda value: value["state"]["receipts"][0].update(committed_revision=True)),
        ):
            with self.subTest(reason=name):
                bad = self.v1()
                mutate(bad)
                self.assert_rejected(bad)

    def test_ids_are_unique_at_their_persisted_scope(self) -> None:
        duplicate_cases: list[tuple[str, callable]] = [
            ("binding", lambda value: value["state"]["bindings"].append(copy.deepcopy(value["state"]["bindings"][0]))),
            ("film-reference", lambda value: value["state"]["bindings"].append({
                **copy.deepcopy(value["state"]["bindings"][0]),
                "binding_id": "imgbind_" + "9" * 32,
            })),
            ("adoption", lambda value: value["state"]["bindings"][0]["adoptions"].append(copy.deepcopy(value["state"]["bindings"][0]["adoptions"][0]))),
            ("adoption-operation", lambda value: value["state"]["bindings"][0]["adoptions"].append({
                **copy.deepcopy(value["state"]["bindings"][0]["adoptions"][0]),
                "adoption_id": "imgadopt_" + "9" * 32,
            })),
            ("cross-binding-operation", lambda value: value["state"]["bindings"].append({
                **copy.deepcopy(value["state"]["bindings"][0]),
                "binding_id": "imgbind_" + "9" * 32,
                "film_reference_id": "filmref_" + "9" * 32,
                "active_adoption_id": "imgadopt_" + "9" * 32,
                "adoptions": [{
                    **copy.deepcopy(value["state"]["bindings"][0]["adoptions"][0]),
                    "adoption_id": "imgadopt_" + "9" * 32,
                }],
            })),
            ("reference", lambda value: value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["references"].append(copy.deepcopy(value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]["content"]["references"][0]))),
            ("receipt", lambda value: value["state"]["receipts"].append(copy.deepcopy(value["state"]["receipts"][0]))),
        ]
        for name, mutate in duplicate_cases:
            with self.subTest(scope=name):
                bad = self.v1()
                mutate(bad)
                self.assert_rejected(bad)

    def test_active_adoption_and_source_ids_must_match_embedded_revision(self) -> None:
        cases: list[tuple[str, callable]] = [
            ("active-adoption", lambda value: value["state"]["bindings"][0].update(active_adoption_id="imgadopt_" + "9" * 32)),
            ("source-work", lambda value: value["state"]["bindings"][0]["adoptions"][0].update(source_work_id="imgwork_" + "9" * 32)),
            ("source-revision", lambda value: value["state"]["bindings"][0]["adoptions"][0].update(source_revision_id="imgrev_" + "9" * 32)),
            ("embedded-work", lambda value: value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"].update(work_id="imgwork_" + "9" * 32)),
            ("embedded-revision", lambda value: value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"].update(revision_id="imgrev_" + "9" * 32)),
        ]
        for name, mutate in cases:
            with self.subTest(link=name):
                bad = self.v1()
                mutate(bad)
                self.assert_rejected(bad)

    def test_material_closure_requires_exact_sorted_unique_ids_and_material_records(self) -> None:
        for name, mutate in (
            ("missing-revision-id", lambda value: value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"].update(material_ids=[])),
            ("extra-revision-id", lambda value: value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"].update(material_ids=["imgmat_" + "0" * 32, "imgmat_dddddddddddddddddddddddddddddddd"])),
            ("extra-material", lambda value: value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["materials"].append({
                "material_id": "imgmat_" + "0" * 32, "sha256": "0" * 64, "media_type": "image", "label": "extra", "availability": "available",
            })),
            ("missing-material", lambda value: value["state"]["bindings"][0]["adoptions"][0]["snapshot"].update(materials=[])),
            ("duplicate-material-id", lambda value: value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["materials"].append(copy.deepcopy(value["state"]["bindings"][0]["adoptions"][0]["snapshot"]["materials"][0]))),
        ):
            with self.subTest(closure=name):
                bad = self.v1()
                mutate(bad)
                self.assert_rejected(bad)
        unsorted = self.v2_mixed()
        revision = unsorted["state"]["bindings"][0]["adoptions"][0]["snapshot"]["revision"]
        revision["material_ids"] = list(reversed(revision["material_ids"]))
        self.assert_rejected(unsorted)

    def test_receipt_cross_references_follow_binding_and_adoption_scope(self) -> None:
        for name, mutate in (
            ("foreign-project", lambda value: value["state"]["receipts"][0]["target_scope"].update(project_id="prj_" + "8" * 32)),
            ("missing-binding", lambda value: value["state"]["receipts"][0]["target_scope"].update(binding_id="imgbind_" + "8" * 32)),
            ("wrong-film-reference", lambda value: value["state"]["receipts"][0]["target_scope"].update(film_reference_id="filmref_" + "8" * 32)),
            ("missing-result-adoption", lambda value: value["state"]["receipts"][0]["result"].update(adoption_id="imgadopt_" + "8" * 32)),
        ):
            with self.subTest(cross_reference=name):
                bad = self.v1()
                mutate(bad)
                self.assert_rejected(bad)

    def test_depth_cycles_and_size_are_bounded_before_structural_validation(self) -> None:
        contract = self.require_contract()
        deep: dict[str, object] = self.v1()
        nested: object = True
        for _ in range(contract.MAX_DEPTH + 2):
            nested = [nested]
        deep["unexpected"] = nested
        self.assert_rejected(deep)

        cyclic: dict[str, object] = self.v1()
        loop: list[object] = []
        loop.append(loop)
        cyclic["unexpected"] = loop
        self.assert_rejected(cyclic)

        oversized = self.v1()
        oversized["state"]["bindings"][0]["label"] = "x" * (contract.MAX_BINDING_BYTES + 1)
        self.assert_rejected(oversized)

    def test_validator_and_projection_do_not_mutate_nested_input(self) -> None:
        contract = self.require_contract()
        value = self.v2_mixed()
        before = copy.deepcopy(value)
        result = contract.validate_image_bindings(value, self.expected_project_id)
        self.assertEqual(value, before)
        result["state"]["bindings"][0]["label"] = "changed only in returned copy"
        self.assertNotEqual(value["state"]["bindings"][0]["label"], result["state"]["bindings"][0]["label"])
        source = self.v1()
        source_before = copy.deepcopy(source)
        contract.project_bindings_v1_to_v2(source, self.expected_project_id)
        self.assertEqual(source, source_before)


if __name__ == "__main__":
    unittest.main()
