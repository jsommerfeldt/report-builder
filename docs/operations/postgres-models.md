# PostgreSQL model catalog

Choose **New dataset** and select **Sales** or **Purchasing**. In **Data Model**, search **Field explorer** for a field or database name. For example, `dim_time.date` in Sales returns the date roles. Select **Actual Ship Date** to see the join through `fact_sales.actualshipdate_key`. Use **Add to Fields**, **Add to Filters**, or **Copy** beside the SQL reference to use `"actual_ship_date"."date"` in **Add Custom**. The explorer shows a SQL reference for each field supported by the expression editor.

## Start a PostgreSQL profile

Use a PostgreSQL login with SELECT access to the approved reporting tables or views. Configure the connection in your private PostgreSQL service file or environment.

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

### Live PPRODW

Create a `pprodw_cognos` entry in your private libpq service file at `%APPDATA%\postgresql\.pg_service.conf`. Use the host, port, username, and SSL mode from your working VS Code PostgreSQL connection. If your role requires a password, use the private PostgreSQL password file. [Connection service file](https://www.postgresql.org/docs/14/libpq-pgservice.html) · [Password file](https://www.postgresql.org/docs/14/libpq-pgpass.html)

Double-click the live launcher to open port 8785. It builds the profile and publishes the initial catalog when needed. When opening a profile previously served by the linked reader, it checks the direct connection and refreshes the build before starting the direct server. [Open Report Builder - Live PPRODW.cmd](<../../Open Report Builder - Live PPRODW.cmd>)

To rebuild or republish manually, run the following from the repository root.

```powershell
$env:REPORT_BUILDER_HOME = Join-Path $env:LOCALAPPDATA 'RDWDW/ReportBuilderPPRODW'
$env:REPORT_BUILDER_PORT = '8785'
$env:REPORT_BUILDER_POSTGRES_DSN = 'service=pprodw_cognos dbname=pprodw_cognos'
.\pilot.ps1 -Action Build -NoBrowser
.\pilot.ps1 -Action SyncModels
.\pilot.ps1 -Action Start
```

Reuse the same profile and port for **Open**, **Status**, and **Stop**. Look for **Live PPRODW** in the workspace header. Preview uses the dataset’s filters and displays up to 50 numbered results in the order PostgreSQL returns them. It checks for a 51st result in the same query and shows **50+ rows** beneath the sample if more rows match. To limit a run to certain dates, add **Reporting Date** or **Order Date** in Filters. Use **Count results** on the saved dataset’s results page for an exact count.

The app uses pooled, read-only PostgreSQL transactions. PostgreSQL cancels preview statements after 45 seconds. While a preview runs, the Preview toolbar counts down from that limit. **Cancel preview** and **Cancel run** send a cancellation request to PostgreSQL when clicked. Filter value lookups have a 15-second statement timeout. [PostgreSQL statement timeout](https://www.postgresql.org/docs/14/runtime-config-client.html#GUC-STATEMENT-TIMEOUT)

## Publish and review a model

1. List the reporting relations and exact column names in the mapping. Give each model one starting relation and a stable reporting grain. Give each selectable relationship a stable ID, a business label, and ordered join column pairs. Use a validated foreign key for tables. For a reporting view, declare the key and relationship explicitly so the builder can check uniqueness before querying it.
2. Run **SyncModels** after a schema release or mapping change. Synchronization reads the schema with the same account used for queries. It publishes a complete catalog to the local profile and prints unavailable fields, unavailable joins, and affected saved datasets. Reload the workspace to see the new catalog. The first Cognos synchronization should discover ten scoped source tables, 510 columns, ten primary keys and 21 validated foreign keys between them, subject to the reader's grants. The company lookup is internal and outside those counts.
3. Review the discovered **Purchase Orders** fields, the company lookup, and the trip and date display labels against the approved connection. Cognos uses `purchaseorder`, `purchaseorderline`, and `purchaseorderstatus`. **Product Cost** supports counts pending confirmation of its meaning and additivity.
4. Run Preview with the same filters in the builder and a reference PostgreSQL query. Include both source and output filters, a missing dimension member, sorted pages, and a saved dataset reopen. Keep a previous copy of the model mapping for rollback. A renamed or retyped field or a changed relationship can require repair before an affected dataset can run.

Filter suggestions come directly from the field’s dimension table and can include values that have no matching transactions. Enter fact filter values manually. The local library and editor open from the published catalog during a warehouse outage. After a catalog change, open an affected dataset and choose replacements on **Review dataset fields**. Save from the editor to apply them. Older Sales definitions open with their original company and reporting-date scope as editable filters.

## Query behavior

- In **Fields**, **Add Custom** adds a PostgreSQL expression to the dataset. Use **Insert a column** for the correct relationship when a table is joined in several roles. For example, `"sales"."sales" * 2` calculates a value per input row and `SUM("sales"."sales")` summarizes the selected rows. Expressions use the model's published fields and supported built-in functions. [PostgreSQL value expressions](https://www.postgresql.org/docs/14/sql-expressions.html)
- Category filters select facts through customer membership. Grouping by categories shows every category of a qualifying fact, including groups that overlap. A report can group through one category relationship at a time. **Total before output filters** counts each input fact once and appears when the page contains groups.
- Special trip and date labels resolve by key. Hover over a labelled value to see its source value and key. Date ranges and relative periods exclude the missing-date placeholder. Include it explicitly with **is**. The shipping ZIP, warehouse code, and purchase order number remain character values when PostgreSQL supplies them as text.
- Saved dataset runs use declared keys and configured sorts for stable pagination. The server applies row and column access through the reporting connection. It reports model changes or connection failures through the existing Preview and library workflow.

## Verify in a disposable database

Set `REPORT_BUILDER_TEST_POSTGRES_DSN` to a disposable PostgreSQL database login that can create roles and schemas. Install the optional PostgreSQL requirements and run the following with the pilot's Python.

```text
python -B -m unittest discover -s backend/tests -t backend -p "test_*.py" -v
```

The integration tests use temporary schemas and a separate read-only login. They load the complete bundled Sales snapshot and reconcile row counts and the three measure totals by company and combined. Smaller fixtures cover both starting models, role-specific relationships, category totals, placeholder values, catalog changes, and a composite foreign key in a separate schema.
