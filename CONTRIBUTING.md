# Contributing to Continuo

Thanks for helping. This file says how work gets into Continuo and what a reviewer looks for. Everyone here follows
the [Code of Conduct](CODE_OF_CONDUCT.md). Everything in this repository (issues, pull requests, code, comments,
commit messages) is in English.

## Where help is useful

Issues labelled [`agent-ready`](../../labels/agent-ready) can be done as written, by a person or an agent; no design
decision is left open in them. [`help wanted`](../../labels/help%20wanted) also has tasks that need a certain machine.
Say in the issue that you are taking it. If you send an agent, point it at [AGENTS.md](AGENTS.md).

## Before you write code

1. **Open an issue first** for anything a user would see or notice: a new control, a changed page, a new model, a
   different default, a new tool for Hermes. Small fixes of an obvious bug can go straight to a pull request.
2. **UI and design changes need an approved proposal.** Open a
   [Design proposal](../../issues/new?template=design-proposal.yml) (it gets the label `needs design`). Write code
   only after the maintainer has approved it in that issue. [DESIGN.md](DESIGN.md) is binding: build new UI from its
   blocks in `desktop/film-suite/src/shared/ui/` and do not restyle a block on one page.
3. **A new model** is a catalog entry plus an adapter, with no model-specific UI code
   (`docs/references/STAGE3-CATALOG-CAPABILITIES.md`).

Read [AGENTS.md](AGENTS.md) for the repository map, the rules and the checks of the area you change.

## Making the change

- Branch from `dev` and open the pull request against `dev`; keep one topic per pull request. `main` is the built
  package that Hermes installs: it is generated, so never edit it and never open a pull request against it.
- Write a test that fails without your change: test behaviour (what the user sees, what is sent, what is on disk),
  not source text.
- Never edit `desktop/film-suite/plugin.js` by hand. It is generated: change `desktop/film-suite/src/`, run
  `node tools/build.cjs`, and commit the source and the rebuilt bundle together. `node tools/build.cjs --check` tells
  you when they disagree.
- Do not delete, skip or loosen a test to make a run green. If a test is red for a reason outside your change, say so
  in the pull request; the maintainer decides whether it goes into `tests/known-failures.txt` (one line: test id,
  cause, "fix or delete").
- Do not commit credentials, generated media, model files, project folders or anything from your own Hermes home.

## Pull request checklist

The [pull request template](.github/pull_request_template.md) repeats this list.

- [ ] An issue exists; a visible change has an approved `needs design` proposal.
- [ ] Tests for the change. Run the tier CI runs:
      `python -m pip install --require-hashes --no-deps -r ci/requirements.txt` once, then
      `CI_SCRATCH=<an empty folder> bash ci/run-tier.sh "core"` (and `"core or media"` if you touched media code and
      have ffmpeg). Tiers are explained in the [README](README.md#tests).
- [ ] Renderer changes: the area's fast check from AGENTS.md, `node tools/build.cjs --check`, and
  `bash checks/run-bundle-parity.sh`. The runner checks the committed bundle once. Pass check names for a targeted
  run or `--list` to see the CI inventory and exclusions. See AGENTS.md for setup.
- [ ] `python checks/privacy-guard.py` reports 0 findings. It catches personal folder paths, secrets, work-package
      file names and metadata in PNG and JPEG files, and in comments, shipped JSON notes and skill references a date,
      a role next to a date, a remark quoted from a person, German quoted wording and a pointer to private notes.
- [ ] Comments give the reason for the code, never who said what or when, and never point at private working notes:
      the package ships them to every user, and `checks/privacy-guard.py` stops the release on them.
- [ ] `plugin.js` rebuilt, not edited.
- [ ] English only.

CI runs on every pull request: `ci` (test tiers on Linux, Windows and macOS), `privacy` (privacy guard and gitleaks)
and `build` (the bundle check and the package build). All three must be green. Workflows from a first-time
contributor's fork start only after the maintainer approves them.

## Reporting a platform or model result

Results from real machines are welcome, especially macOS, Linux and GPUs that have not been tested yet.

- A run on your system: [Platform report](../../issues/new?template=platform-report.yml).
- A proof or measurement someone asked for: pick up a [Task card](../../issues/new?template=task.yml) issue, do its
  steps and answer with a Platform report or a comment that has the expected result and the attachments it asks for.
- A bug you hit on the way: [Bug report](../../issues/new?template=bug.yml).

Replace your own user folder in logs and screenshots (for example with `artist`), and leave out names and secrets.

## What the maintainer reviews

- Does it solve the issue, and is a visible change the one that was approved?
- Does it follow DESIGN.md and the rules in AGENTS.md (no model names in the UI, files under 800 lines, catalog-driven
  controls)?
- Do the tests check behaviour, and would they catch the bug coming back?
- Is old data safe: do existing projects, job records and recipes still open, and does nothing delete an artist's work?
- Privacy and security: no new network reach, no path outside approved folders, no secret or personal path anywhere.
- Is it small enough to review, and is the text plain?

## Merging

Only the maintainer merges. A pull request needs the code owner's approval and green `ci`, `privacy` and `build`
checks. The package on `main` is built from `dev` by `scripts/build-catalog.py` and published by the maintainer with
each release. The maintainer closes the issue after the release that contains the change.

The maintainer often takes several pull requests into `dev` together, with your commits unchanged; yours then shows as
merged. If the only conflicts are in generated files (`docs/references/baseline.json`, the pin in
`tests/backend/test_route_surface.py`, `desktop/film-suite/plugin.js`), leave them: they are made again when it is merged.

## Security

Never report a vulnerability in a public issue or pull request. Follow [SECURITY.md](SECURITY.md).
