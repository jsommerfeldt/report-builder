# Report Builder

Create, preview, and save dataset definitions from the bundled sales snapshot or a read-only PostgreSQL reporting connection.

## Quick start on Windows

Install Python 3.13 through the Windows Python launcher, Node.js 24, and pnpm 11. Double-click the launcher for the workspace you want.

| Launcher | Port | Local profile under %LOCALAPPDATA% |
| --- | --- | --- |
| [Open Report Builder - CSV Snapshot.cmd](<Open Report Builder - CSV Snapshot.cmd>) | 8784 | `RDWDW/ReportBuilderPilot` for the CSV snapshot and saved datasets |
| [Open Report Builder - Live PPRODW.cmd](<Open Report Builder - Live PPRODW.cmd>) | 8785 | `RDWDW/ReportBuilderPPRODW` for live reads from `pprodw_cognos` |

The launchers build missing assets and open an authorized browser tab. The live launcher publishes its initial catalog through the configured Windows SSH access to LFSQLPPRO. [Live PPRODW setup and troubleshooting](docs/operations/postgres-models.md#live-pprodw-through-lfsqlppro)

To try the snapshot, choose **New dataset** and add **Sales Company** and **Sales**. Open **Fields**, click the **Sales** row, choose **Sum**, and click **Replace Sales**. Run Preview to see totals for companies `0001` and `0030`.

For an explicit rebuild of the default snapshot profile, run the following from the repository root. Use `Start -NoBrowser` and then `Open` if you need to separate service startup from opening the browser.

```powershell
.\pilot.ps1 -Action Build -NoBrowser
.\pilot.ps1 -Action Start
```

`pilot.ps1` also accepts `Status` and `Stop`. Set `REPORT_BUILDER_HOME` to an absolute directory and `REPORT_BUILDER_PORT` to an available port for an isolated profile. Reuse those settings for all commands for that profile.

## Manual setup on macOS or Linux

Use Python 3.13, Node.js 24, and pnpm 11. From the repository root, run the following to start the snapshot profile.

```sh
export REPORT_BUILDER_HOME="$PWD/.venv/pilot"
python3.13 -m venv "$REPORT_BUILDER_HOME/venv"
"$REPORT_BUILDER_HOME/venv/bin/python" -m pip install -r backend/requirements/base.txt
pnpm --dir ui install --frozen-lockfile --ignore-scripts
pnpm --dir ui run build
mkdir -p "$REPORT_BUILDER_HOME/ui/dist"
cp ui/dist/builder.js ui/dist/builder.css "$REPORT_BUILDER_HOME/ui/dist/"
"$REPORT_BUILDER_HOME/venv/bin/python" -B backend/server.py serve
```

In a second terminal, set the same `REPORT_BUILDER_HOME` and run `"$REPORT_BUILDER_HOME/venv/bin/python" -B backend/server.py open` from the repository root. [Direct PostgreSQL setup](docs/operations/postgres-models.md#start-a-postgresql-profile)

## Project layout

| Folder | Where to start |
| --- | --- |
| [backend/](backend/) | Flask server, dataset definitions, library storage, CSV exports, PostgreSQL readers, requirements, and tests |
| [ui/](ui/) | Browser entry point, library, editor, preview, and Data Model |
| [data/](data/) | Bundled CSV snapshot and editable model mappings |
| [docs/](docs/) | User guide, operating instructions, and Superset references |
| [tasks/](tasks/) | Reorganization plan, verification and rollback checklist |

The bundled snapshot covers November 9–15, 2026 and contains 233,735 sales rows for companies `0001` and `0030`, along with their customer, product, trip, and warehouse records. [Verification manifest](data/bundled-snapshot/manifest.json)

Runtime files, connection settings, staged exports, and saved datasets use the Windows local profile or the directory selected by `REPORT_BUILDER_HOME`.

## Tests

From the repository root, run the offline suite with the snapshot profile’s Python interpreter.

```powershell
& "$env:LOCALAPPDATA\RDWDW\ReportBuilderPilot\venv\Scripts\python.exe" -B -m unittest discover -s backend/tests -t backend -p test_snapshot_workspace.py -v
```

If you set `REPORT_BUILDER_HOME` for a custom profile, use the interpreter in that profile. [PostgreSQL regression tests](docs/operations/postgres-models.md#verify-in-a-disposable-database)

## Guides and references

- [Use the builder](docs/using-the-builder.md)
- [Export, activate, and roll back warehouse snapshots](docs/operations/snapshots.md)
- [Publish and review PostgreSQL models](docs/operations/postgres-models.md)
- [Superset integration checkpoint](docs/superset/integration-checkpoint.md) and [UI screenshots](docs/superset/ui-screenshots.md)

The development pilot uses the Apache Superset 6.1.0 logo under the Apache License 2.0. [Logo source](https://github.com/apache/superset/blob/6.1.0/superset-frontend/src/assets/images/superset-logo-horiz.png) · [License](ui/assets/superset-logo.LICENSE.txt)
