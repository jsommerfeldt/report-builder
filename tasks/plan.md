# Project file reorganization

[Recommendation] Keep `README.md` and a Windows launcher for each profile at the root. `Open Report Builder - CSV Snapshot.cmd` opens the snapshot on port 8784. `Open Report Builder - Live PPRODW.cmd` opens the separate live workspace on port 8785. Put the product code, shipped data, and operating instructions one directory below those entry points.

[High Confidence] At `71d1539` on `codex/postgres-model-catalog`, Git tracks 77 files. Of the 24 at the root, 14 are Python files and two are Markdown files. The 35 files in `ui/src/` share one directory. The root `__pycache__/` is an ignored local cache.

## Proposed layout

```text
report-builder/
  README.md                      Start here, run the app, find a guide
  AGENTS.md                      Setup and verification for an agent
  Open Report Builder - CSV Snapshot.cmd        Double-click snapshot launcher on port 8784
  Open Report Builder - Live PPRODW.cmd           Double-click live launcher on port 8785
  pilot.ps1                      Windows build and lifecycle commands
  .gitignore
  .gitattributes

  backend/
    server.py                    Flask API and serve/open/sync-models commands
    export_snapshot.py           Stage, activate, and roll back a CSV snapshot
    export_sales_snapshot.sql    Query used by the exporter
    requirements/                base.txt and postgres.txt
    report_builder/              Importable Python package
      dataset_definition.py
      library_store.py
      paths.py
      value_searches.py
      csv_snapshot.py
      postgres/                  Live model catalog, queries, and connections
    tests/                       Offline and disposable PostgreSQL suites

  ui/
    index.html
    package.json
    pnpm-lock.yaml
    tsconfig.json
    assets/                      Icons, logo, and the logo license
    src/                         Browser entry point and features

  data/
    bundled-snapshot/            Five CSVs and their verification manifest
    model-definitions/           Author-edited mappings, starting with cognos.json

  docs/
    using-the-builder.md
    operations/                  Snapshot and PostgreSQL setup guides
    superset/                    Screenshot reference and integration research

  tasks/                         This plan and its implementation checklist
```

[Recommendation] This leaves seven tracked files at the root. A person adding another warehouse schema starts in `data/model-definitions/`. A developer changing how PostgreSQL executes a preview starts in `backend/report_builder/postgres/`.

## Backend and data moves

| Current | Proposed destination |
| --- | --- |
| `app.py` | `backend/server.py` |
| `export_csv.py`, `sales_pilot.sql` | `backend/export_snapshot.py`, `backend/export_sales_snapshot.sql` |
| `requirements.txt`, `requirements-postgres.txt` | `backend/requirements/base.txt`, `backend/requirements/postgres.txt` |
| `model.py` | `backend/report_builder/dataset_definition.py` |
| `report_store.py` | `backend/report_builder/library_store.py` |
| `local_paths.py`, `value_reads.py` | `backend/report_builder/paths.py`, `backend/report_builder/value_searches.py` |
| `csv_source.py` | `backend/report_builder/csv_snapshot.py` |
| `postgres_source.py`, `postgres_query.py` | `backend/report_builder/postgres/source.py`, `backend/report_builder/postgres/query.py` |
| `model_catalog.py`, `preview_scope.py` | `backend/report_builder/postgres/catalog.py`, `backend/report_builder/postgres/preview_range.py` |
| `linked_server.py`, `linked_reader.ps1` | Both beside each other under `backend/report_builder/postgres/` |
| `test_pilot.py`, `test_postgres_models.py` | `backend/tests/test_snapshot_workspace.py`, `backend/tests/test_postgres_models.py` |
| `bundled-snapshot/`, `models/cognos.json` | `data/bundled-snapshot/`, `data/model-definitions/cognos.json` |

[Recommendation] Use `report_builder` package imports and small `__init__.py` files in the package, its PostgreSQL subpackage, and the discoverable tests directory. Running the absolute `backend/server.py` or `backend/export_snapshot.py` places their sibling package on Python’s import path. Derive the checkout root once in `paths.py`. Resolve the export SQL beside its entry script and the relay PowerShell beside its Python reader.

[High Confidence] The PostgreSQL source also calls the CSV source for older Sales datasets. Catalog publication uses the store’s atomic JSON writer. Include both imports when moving the backend and exercise legacy reopen and catalog publication in its first test run.

[High Confidence] The default CSV location, Cognos mapping, HTML and icons currently depend on `local_paths.HERE`. The exporter also uses its ancestors to locate the default `rdwdw/.env`. Windows Start uses the private profile as its working directory, and Stop matches the absolute server script in the listener’s command line. The baseline implementations are available with `git show 71d1539:local_paths.py`, `git show 71d1539:pilot.ps1` and `git show 71d1539:export_csv.py`.

[Recommendation] Carry forward the existing environment overrides, absolute launcher path check, and optional PostgreSQL imports. The private profile owns its `reports/`, signed-launch key, `active-snapshot` pointer, published `postgres-models.json`, staged exports and built `ui/dist/` assets. Preserve the existing API URLs, saved-definition versions, field IDs, and browser storage keys through the filename changes.

## Browser files

[Recommendation] Keep `ui/src/index.tsx`, `client.ts` and `theme.css` at the source entry. Group the remaining files by what the user is doing. These paths are relative to `ui/src/`.

| Folder | Files |
| --- | --- |
| `workspace/` | `ReportWorkspace.tsx`, `WorkspaceBar.tsx`, `FieldRepair.tsx`, `workspace.css` |
| `library/` | `ReportLibrary.tsx`, `LibraryDialog.tsx`, `ScheduleEditor.tsx`, `scheduleDrafts.ts` |
| `editor/` | `ReportBuilder.tsx`, `FieldLibrary.tsx → ObjectsPane.tsx`, `LibraryLayout.tsx → EditorLayout.tsx`, `QueryPopup.tsx → FloatingPane.tsx`, `QueryHelp.tsx`, `QueryModeExamples.tsx`, `useFieldDrag.ts`, `builder.css` |
| `editor/fields/` | `FieldsPanel.tsx`, `FieldSortControls.tsx`, `MeasureEditor.tsx`, `measureConversion.ts` |
| `editor/filters/` | `FiltersPanel.tsx`, `ValuePicker.tsx` |
| `preview/` | `PreviewPane.tsx`, `PreviewControls.tsx`, `previewInsertionLine.ts` |
| `data-model/` | `SchemaViewer.tsx`, `ModelGraph.tsx`, `schema.css` |
| `shared/` | `Icon.tsx`, `Modal.tsx`, `EditableColumnName.tsx`, `ReorderMotion.ts` |

[Recommendation] Update the three renamed component exports and their callers together. Move `mark.svg`, `superset-logo-horiz.png`, and `superset-logo.LICENSE.txt` into `ui/assets/`. Preserve the public `/assets/` URLs, the existing stylesheet load order, and the two build outputs `builder.js` and `builder.css`.

## Documentation moves

- **README and agent handoff.** Keep the platform quick starts, the test entry point, and a short directory map in the root README. Link its existing setup and test headings from `AGENTS.md`. Move the long **Use the builder** walkthrough to `docs/using-the-builder.md`.
- **Operations.** Move the README’s warehouse snapshot instructions to `docs/operations/snapshots.md` and `docs/postgres-model-catalog.md` to `docs/operations/postgres-models.md`. Document both launchers, the live SSH prerequisite, and the shared commands for rebuilding or republishing a profile.
- **Superset.** Move `superset-native-ui-reference.md`, `superset-integration.md`, and `superset-source-integration.md` from `docs/` to `docs/superset/` as `ui-screenshots.md`, `integration-checkpoint.md`, and `source-integration.md`. Preserve the screenshot URLs, release references, and links pinned to historical commits. Update local links used for current navigation. Point the README’s integration section to these references.

## Dependency updates

[Recommendation] Land the path changes with the current pins first. Then commit the Python and frontend upgrades in independently reversible groups. For each group, record the old version, proposed version, compatibility result and reason for any retained pin in the implementation review.

| Group | Baseline and planned update | Acceptance |
| --- | --- | --- |
| Base Python | Start from Flask 3.1.3, Waitress 3.0.2, and the pinned Werkzeug, Jinja2, MarkupSafe, Click, itsdangerous and Blinker versions. Check PyPI and release notes for compatible updates to the whole set. Update exact pins in `base.txt` where a tested upgrade is available. | Fresh base-only Python 3.13 install, `python -m pip check`, 44 offline tests, authorized launch and saved dataset reopen. |
| PostgreSQL Python | Review `psycopg[binary]` 3.3.9, `psycopg-pool` 3.3.3 and Windows-only `tzdata` 2026.6 together with their resolved dependencies. Verify binary wheels for the supported interpreter and platforms. | Install both requirements files in a separate profile, run `pip check` and all 56 baseline tests, then verify pooled reads, timeout and cancellation behavior. |
| Browser runtime | Review React and React DOM 17.0.2 together with `@types/react` 17.0.89 and `@types/react-dom` 17.0.26. Apply releases compatible with the documented Superset host. | Standalone launch and a component-only build using the host’s React and JSX runtime. |
| Frontend tools | Trial **esbuild 0.25.12 → 0.28.2** as the first concrete upgrade. Evaluate TypeScript from its current 5.9.3 pin separately against the host compiler settings. Regenerate `ui/pnpm-lock.yaml` with pnpm 11 and test with Node 24. | Frozen install with lifecycle scripts disabled, successful type-check and bundle, then browser checks on the library, editor and Data Model. |

[High Confidence] The checked PyPI listings for Flask, Waitress, Psycopg and its pool match their repository pins on November 30, 2026. esbuild 0.28.2 is a published upgrade candidate. Its compatibility with this project is an implementation test. [Flask](https://pypi.org/project/Flask/) · [Waitress](https://pypi.org/project/waitress/) · [Psycopg](https://pypi.org/project/psycopg/) · [Psycopg pool](https://pypi.org/project/psycopg-pool/) · [esbuild release](https://github.com/evanw/esbuild/releases/tag/v0.28.2)

[High Confidence] The documented Superset 6.1.0 target declares React and React DOM `^17.0.2` and pins TypeScript 5.4.5. [Host manifest](https://github.com/apache/superset/blob/c83fb2bb1dcfac41ac51bcebd82471f4a7180d18/superset-frontend/package.json)

[Recommendation] Treat a React major migration as its own compatibility change, including the standalone mount and the host build. Record the tested Python 3.13, Node 24 and pnpm 11 patch versions. For the optional warehouse paths, record the `psql` client used by Export and the OpenSSH and PowerShell versions used by the linked reader. Put prerequisite changes in the corresponding setup guide.

## Execution order

[Recommendation] Use a dedicated `codex/project-structure` worktree based on the reviewed catalog branch. Establish the baseline, prepare the Windows build, relocate the backend and data, move UI features, and update navigation. Apply package upgrades after the reorganized app passes with the original versions. Rehearse the old-to-new launcher handoff before updating an existing pilot. The [implementation checklist](todo.md) gives the commands, acceptance checks, and rollback steps.
