# PostgreSQL model catalog

Choose **New dataset** and select **Sales** or **Purchasing**. **Objects** lists approved fields within each model and gives separate groups to relationship roles such as Customer and Ship-to Customer. **Data Model** shows the selected model's readable tables, columns, keys, and relationships. **Technical names** shows their PostgreSQL identifiers.

## Start a PostgreSQL profile

Use a PostgreSQL login with SELECT access to the approved reporting tables or views. Configure a direct PostgreSQL connection in your private service file or environment. The LFSQLPPRO linked-server profile below uses the existing `PPRODW` login mapping.

On Windows, run the following from the repository root to give the direct connection its own profile and port. In this example, a private PostgreSQL service named `report_builder` supplies the connection settings.

```powershell
$env:REPORT_BUILDER_HOME = Join-Path $env:LOCALAPPDATA 'RDWDW/ReportBuilderPostgres'
$env:REPORT_BUILDER_PORT = '8786'
$env:REPORT_BUILDER_POSTGRES_DSN = 'service=report_builder'
.\pilot.ps1 -Action Build -NoBrowser
.\pilot.ps1 -Action SyncModels
.\pilot.ps1 -Action Start
```

For macOS or Linux, use the [manual setup](../../README.md#manual-setup-on-macos-or-linux), install `backend/requirements/postgres.txt` into the same virtual environment, set the connection variable, and run `python -B backend/server.py sync-models` with that interpreter before starting the app.

`data/model-definitions/cognos.json` targets `pprodw_cognos.public`. Set `REPORT_BUILDER_MODEL_CONFIG` to the path of an approved JSON mapping for another schema or curated reporting views. Use a separate local profile when evaluating another connection. With the connection variable unset, the standard setup uses the bundled CSVs.

### Live PPRODW through LFSQLPPRO

Double-click [Open Report Builder - Live PPRODW.cmd](<../../Open Report Builder - Live PPRODW.cmd>) to start port 8785 and open the authorized workspace. On first use it builds the profile and publishes the initial catalog.

Use the existing trusted LFSQLPPRO OpenSSH entry and a Windows identity that can read through its SQL Server `PPRODW` link. The relay reuses that integrated login. Each PostgreSQL statement checks the linked reporting role and enables transaction read-only mode before reading rows. To rebuild or republish the catalog, use these PowerShell commands.

```powershell
$env:REPORT_BUILDER_HOME = Join-Path $env:LOCALAPPDATA 'RDWDW/ReportBuilderPPRODW'
$env:REPORT_BUILDER_PORT = '8785'
$env:REPORT_BUILDER_POSTGRES_DSN = 'ssh-openquery://LFSQLPPRO/PPRODW'
.\pilot.ps1 -Action Build -NoBrowser
.\pilot.ps1 -Action SyncModels
.\pilot.ps1 -Action Start
```

Reuse the same profile and port for **Open**, **Status**, and **Stop**. Look for **Live PPRODW** in the workspace header. Sales and Purchasing start with the latest seven calendar days in **Preview range**. A saved dataset with explicit Reporting Date or Order Date bounds opens with that range. You can change the range for the current run without editing the saved filters. Use **Count results** for an exact count in the selected range.

Preview reads have 15 seconds to run, and filter lookups have 10 seconds. You can retry or narrow the date range when a read times out. The linked reader reuses a single SQL Server connection for the metadata and data statements in each request. It signals the app's tagged PostgreSQL statement when a read times out or a search is superseded. The direct PostgreSQL reader uses pooled connections and a server-side statement timeout. The linked server has an 8 KB query-text limit. [Microsoft OPENQUERY reference](https://learn.microsoft.com/en-us/sql/t-sql/functions/openquery-transact-sql) · [PostgreSQL statement timeout](https://www.postgresql.org/docs/14/runtime-config-client.html)

## Publish and review a model

1. List the reporting relations and exact column names in the mapping. Give each model one starting relation and a stable reporting grain. Give each selectable relationship a stable ID, a business label, and ordered join column pairs. Use a validated foreign key for tables. For a reporting view, declare the key and relationship explicitly so the builder can check uniqueness before querying it.
2. Run **SyncModels** after a schema release or mapping change. Synchronization reads the schema with the same account used for queries. It publishes a complete catalog to the local profile and prints unavailable fields, unavailable joins, and affected saved datasets. Reload the workspace to see the new catalog. The first Cognos synchronization should discover ten scoped source tables, 510 columns, ten primary keys and 21 validated foreign keys between them, subject to the reader's grants. The company lookup is internal and outside those counts.
3. Review the discovered **Purchase Orders** fields, the company lookup, and the trip and date display labels against the approved connection. Cognos uses `purchaseorder`, `purchaseorderline`, and `purchaseorderstatus`. **Product Cost** supports counts pending confirmation of its meaning and additivity.
4. Run Preview with the same filters in the builder and a reference PostgreSQL query. Include both source and output filters, a missing dimension member, sorted pages, and a saved dataset reopen. Keep a previous copy of the model mapping for rollback. A renamed or retyped field or a changed relationship can require repair before an affected dataset can run.

Preview and filter suggestions read live rows. Suggestions use the preview range and other enabled input filters. The local library and editor open from the published catalog during a warehouse outage. After a catalog change, open an affected dataset and choose replacements on **Review dataset fields**. Save from the editor to apply them. Older Sales definitions open with their original company and reporting-date scope as editable filters.

## Query behavior

- Category filters select facts through customer membership. Grouping by categories shows every category of a qualifying fact, including groups that overlap. A report can group through one category relationship at a time. **Total before output filters** counts each input fact once and appears when the page contains groups.
- Special trip and date labels resolve by key. Hover over a labelled value to see its source value and key. Date ranges and relative periods exclude the missing-date placeholder. Include it explicitly with **is**. The shipping ZIP, warehouse code, and purchase order number remain character values when PostgreSQL supplies them as text.
- PostgreSQL queries use declared keys and explicit sorts for stable ordering. The server applies row and column access through the reporting connection and returns a bounded page. It reports model changes or connection failures through the existing Preview and library workflow.

## Verify in a disposable database

Set `REPORT_BUILDER_TEST_POSTGRES_DSN` to a disposable PostgreSQL database login that can create roles and schemas. Install the optional PostgreSQL requirements and run the following with the pilot's Python.

```text
python -B -m unittest discover -s backend/tests -t backend -p "test_*.py" -v
```

The integration tests use temporary schemas and a separate read-only login. They load the complete bundled Sales snapshot and reconcile row counts and the three measure totals by company and combined. Smaller fixtures cover both starting models, role-specific relationships, category totals, placeholder values, catalog changes, and a composite foreign key in a separate schema.
