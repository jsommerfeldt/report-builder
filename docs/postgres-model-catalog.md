# PostgreSQL model catalog

Choose **New dataset** and select **Sales** or **Purchasing**. **Objects** lists approved fields within each model and gives separate groups to relationship roles such as Customer and Ship-to Customer. **Data Model** shows the selected model's readable tables, columns, keys, and relationships. **Technical names** shows their PostgreSQL identifiers.

## Start a PostgreSQL profile

Use a PostgreSQL login with SELECT access to the approved reporting tables or views. Configure a direct PostgreSQL connection in your private service file or environment. The LFSQLPPRO linked-server profile below uses the existing `PPRODW` login mapping.

On Windows, stop the existing pilot first if it occupies port 8784. Then, from this checkout, set the profile and connection. In this example, a private PostgreSQL service named `report_builder` supplies the connection settings.

```powershell
$env:REPORT_BUILDER_HOME = Join-Path $env:LOCALAPPDATA 'RDWDW/ReportBuilderPostgres'
$env:REPORT_BUILDER_POSTGRES_DSN = 'service=report_builder'
.\pilot.ps1 -Action Build -NoBrowser
.\pilot.ps1 -Action SyncModels
.\pilot.ps1 -Action Start
```

For macOS or Linux, use the [manual setup](../README.md#manual-setup-on-macos-or-linux), install `requirements-postgres.txt` into the same virtual environment, set the connection variable, and run `python -B app.py sync-models` with that interpreter before starting the app.

`models/cognos.json` targets `pprodw_cognos.public`. Set `REPORT_BUILDER_MODEL_CONFIG` to the path of an approved JSON mapping for another schema or curated reporting views. Use a separate local profile when evaluating another connection. With the connection variable unset, the standard setup uses the bundled CSVs.

### Live PPRODW through LFSQLPPRO

Use the existing trusted LFSQLPPRO OpenSSH entry and a Windows identity that can read through its SQL Server `PPRODW` link. The relay reuses that integrated login. Each PostgreSQL statement checks the linked reporting role and enables transaction read-only mode before reading rows.

```powershell
$env:REPORT_BUILDER_HOME = Join-Path $env:LOCALAPPDATA 'RDWDW/ReportBuilderPPRODW'
$env:REPORT_BUILDER_PORT = '8785'
$env:REPORT_BUILDER_POSTGRES_DSN = 'ssh-openquery://LFSQLPPRO/PPRODW'
.\pilot.ps1 -Action Build -NoBrowser
.\pilot.ps1 -Action SyncModels
.\pilot.ps1 -Action Start
```

Reuse the same profile and port for **Open**, **Status**, and **Stop**. For a first preview, filter by a reporting or order date range. Queries through the linked server have an 8 KB query limit. [Microsoft OPENQUERY reference](https://learn.microsoft.com/en-us/sql/t-sql/functions/openquery-transact-sql)

## Publish and review a model

1. List the reporting relations and exact column names in the mapping. Give each model one starting relation and a stable reporting grain. Give each selectable relationship a stable ID, a business label, and ordered join column pairs. Use a validated foreign key for tables. For a reporting view, declare the key and relationship explicitly so the builder can check uniqueness before querying it.
2. Run **SyncModels** after a schema release or mapping change. Synchronization reads the schema with the same account used for queries. It publishes a complete catalog to the local profile and prints unavailable fields, unavailable joins, and affected saved datasets. Reload the workspace to see the new catalog. The first Cognos synchronization should discover ten scoped source tables, 510 columns, ten primary keys and 21 validated foreign keys between them, subject to the reader's grants. The company lookup is internal and outside those counts.
3. Review the discovered **Purchase Orders** fields, the company lookup, and the trip and date display labels against the approved connection. Cognos uses `purchaseorder`, `purchaseorderline`, and `purchaseorderstatus`. **Product Cost** supports counts pending confirmation of its meaning and additivity.
4. Run Preview with the same filters in the builder and a reference PostgreSQL query. Include both source and output filters, a missing dimension member, sorted pages, and a saved dataset reopen. Keep a previous copy of the model mapping for rollback. A renamed or retyped field or a changed relationship can require repair before an affected dataset can run.

New rows are read on Preview and in filter choices. Schema changes arrive through the published catalog. Older Sales definitions migrate in PostgreSQL mode with their original company and reporting-date scope expressed as editable filters. Their stored definitions are updated when saved.

## Query behavior

- Category filters select facts through customer membership. Grouping by categories shows every category of a qualifying fact, including groups that overlap. A report can group through one category relationship at a time. The total counts each input fact once after input filters. Output thresholds affect the displayed groups.
- Special trip and date labels resolve by key. Hover over a labelled value to see its source value and key. Date ranges and relative periods exclude the missing-date placeholder. Include it explicitly with **is**. The shipping ZIP, warehouse code, and purchase order number remain character values when PostgreSQL supplies them as text.
- PostgreSQL queries use declared keys and explicit sorts for stable ordering. The server applies row and column access through the reporting connection and returns a bounded page. It reports model changes or connection failures through the existing Preview and library workflow.

## Verify in a disposable database

Set `REPORT_BUILDER_TEST_POSTGRES_DSN` to a disposable PostgreSQL database login that can create roles and schemas. Install the optional PostgreSQL requirements and run the following with the pilot's Python.

```text
python -B -m unittest -v test_pilot test_postgres_models
```

The integration tests use temporary schemas and a separate read-only login. They load the complete bundled Sales snapshot and reconcile row counts and the three measure totals by company and combined. Smaller fixtures cover both starting models, role-specific relationships, category totals, placeholder values, catalog changes, and a composite foreign key in a separate schema.
