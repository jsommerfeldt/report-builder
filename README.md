# Dataset Builder

A single-user workspace for building datasets. A fresh profile starts with an empty dataset library and the [bundled sales snapshot](data/bundled-snapshot/manifest.json). A profile with a PostgreSQL reporting connection can publish models such as Sales and Purchasing. [PostgreSQL setup and model reference](docs/postgres-model-catalog.md)

## Quick start on Windows

Open **Open Report Builder.cmd** for the CSV snapshot and saved datasets on port 8784. Open **Open Live PPRODW.cmd** for the live PPRODW workspace on port 8785. Each launcher uses its own local profile and prepares it on first use. The live launcher uses the configured Windows access to LFSQLPPRO. [Live PPRODW setup](docs/postgres-model-catalog.md#live-pprodw-through-lfsqlppro)

Install Python 3.13 through the Windows Python launcher, Node.js 24, and pnpm 11. From the repository root, run the following in PowerShell.

```powershell
.\pilot.ps1 -Action Build -NoBrowser
.\pilot.ps1 -Action Start
```

Build downloads the pinned Python and frontend dependencies. Start launches the local service and opens an authorized browser tab at `http://127.0.0.1:8784`. For later launches, double-click **Open Report Builder.cmd** or run `.\pilot.ps1 -Action Open` if the service is already running. An agent can use `Start -NoBrowser` followed by `Status`, then hand off with `Open` to launch the browser.

Choose **New dataset**, add **Sales Company** and **Sales** from Objects, then open **Fields**. Click the **Sales** row, choose **Sum**, and click **Replace Sales**. Run Preview using the play button above Save to see totals for `0001` and `0030`.

The [bundled snapshot](data/bundled-snapshot/) contains the complete pilot export for companies `0001` and `0030` from November 9 through 15, 2026, inclusive. It contains 233,735 sales rows and the corresponding customer, product, trip, and warehouse tables. The app reads these five CSVs directly on a fresh profile and verifies their hashes, relationships, row counts, and totals against the manifest at startup. Running the bundled export requires no PostgreSQL client, warehouse credentials, or saved dataset files.

The Windows runtime and saved datasets live under `%LOCALAPPDATA%\RDWDW\ReportBuilderPilot`. To isolate a test from an existing profile, stop its running service first, then set `$env:REPORT_BUILDER_HOME = Join-Path $env:LOCALAPPDATA 'RDWDW/ReportBuilderTest'` before building and starting. Use the same environment setting for later commands in the test profile. Both profiles use port 8784.

## Manual setup on macOS or Linux

Use Python 3.13, Node.js 24, and pnpm 11. From the repository root, choose an absolute path for the runtime using `REPORT_BUILDER_HOME`.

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

Leave the server running. In a second terminal, set the same `REPORT_BUILDER_HOME` and run `"$REPORT_BUILDER_HOME/venv/bin/python" -B backend/server.py open` from the repository root to open the authorized browser tab.

## Use the builder

The pilot opens to **Datasets**. Search by name, choose a **Location** to browse folders or Trash, or sort by **Name** or **Last modified**. Select a dataset name or **Run** to see a read-only result with 50 rows per page. **Edit** opens the dataset in the builder. **New dataset** starts an empty definition in the current folder.

Open **Folders** and use the plus beside its heading to create a folder or subfolder. Open a folder and choose **Manage folder** to rename or move it. A report's **…** button moves it to another folder or to **Trash**. Restore a report from Trash to return it to its former folder, or to the library root if that folder was removed. If its name has been reused, the restored copy receives a suffix. Choose the trash icon beside a folder or choose **Delete folder** in **Manage folder**. Confirming moves its reports and subfolders up one level.

In **Trash**, choose **Delete permanently** and confirm to remove a saved report. This also removes its schedule draft from the browser where you confirm the deletion.

**Schedule** opens a delivery draft for the selected report. Choose a recurrence, local time, time zone and To, Cc and Bcc recipients. One draft per report is saved in this browser profile. Opening Schedule again lets you edit or remove it. Email delivery is inactive.

1. In **Objects**, expand Sales, Customers, Products, Trips, or Warehouses, or search for a field. Click a field to add it or drag it into **Fields**. Drag columns to reorder them. **Warehouse Code**, **Warehouse Name**, and **Warehouse Company** describe the warehouse recorded on the sale.
2. **Fields** lists the dataset in output order. A **Column** groups results by its values. With only columns visible, clear **Group identical rows** to see individual sales. Click a blue-gray **Column** row to build a measure from that field, or a teal **Measure** row to edit its formula. **Add Measure** at the bottom creates an additional calculation. **Undo** reverses each applied change.
3. In **Fields**, turn off **Simple** to set **Sort**, **Direction**, and **Priority** for grouping fields and measures. **Run preview** above **Save dataset** in the sidebar displays the first 50 matching rows after sorting and sizes columns to those rows. Hover over a field name to see its original table and column. To rename it, use the pencil beside its name in Fields or click its heading in **Preview Dataset**.
4. Choose **Save dataset** and give the definition a name. Choose **Datasets** to return to the library. Saving an existing dataset updates its revision. If another tab saved first, reopen that revision before editing again.

A measure with no grouping columns calculates one result across all matching sales. Add its source field alongside it to group by each distinct value. For example, two sales with $10 in **Credit Sales** produce one row with **Credit Sales** of $10 and **Sum of Credit Sales** of $20. When an older summary opens in the editor, its numeric column aggregations appear as equivalent measures with their display names, positions, sorts, and output filters.

Choose **Add Measure** in **Fields**, type a name, and pick a field. Click **Sum**, **Average**, or another method under **Summarize by**. The formula below shows what each result represents. Choose **Add measure** to use it in **Preview Dataset**.

For **Sales per Case Equivalent**, start with **Sales** and **Sum**. Turn on **Combine with another value**, choose **÷ Divide by**, then pick **Shipped Case Equivalents** as the second field and leave it on **Sum**. Use **Currency ($)** for the display. To use a fixed amount in a formula, choose **Number** in place of the second field. Adding **Sales Company** to Fields gives each company its own result. Division by zero displays a blank.

You can also drop a numeric source field from **Objects** onto **Add Measure**. The editor starts with that field and **Sum**. If the field is already in Fields, applying the formula converts it. Text, date, and date/time columns start with **Count distinct**. Numeric measures also support **Average**, **Median**, **Minimum**, **Maximum**, **Count**, and **Count distinct**. Median ignores blanks and averages the middle pair for an even count. Count distinct counts each nonblank value once per group.

Click a measure row in **Fields** to edit its formula. Applying or canceling returns to the field list. Under **Objects → Measures**, check or uncheck a measure to show or hide it in **Preview Dataset**. Drag an existing measure from that group onto **Add Measure** to edit its formula even while it is hidden. Measure filters apply to **Output rows** after aggregation and before sorting. For a percentage threshold, enter the ratio (for example, `0.25` for 25%).

With the expanded snapshot active, a new report includes sales for `0001` and `0030`. Use **Sales Company** to group or filter by the company on the sale. Older reports still use `0030` and open with an editable **Sales Company** filter. Change or remove that filter to adjust the scope, then run the preview and save the report. An unassigned trip displays blank trip fields.

Use the **Fields** and **Filters** sidebar buttons to open their windows in the builder. Both work with **Objects** open or collapsed and start in **Simple** view. Turn off **Simple** to resize a window, manage sorting in Fields, or see filter summaries in Filters. Drag a title bar to move its window. You can also focus the title bar or a resize handle and use the arrow keys. Your adjustments last until you leave the dataset editor.

Choose **Data Model** beside **Preview Dataset** to explore the active snapshot in 3D. Select a table to see all its columns and types in CSV order. The model uses the same names as **Objects**. Turn on **Technical names** to see the source table and column names. **PK** marks a primary key column. Click **FK** to open the related table. Switch back to **Preview Dataset** to see your results, or choose **Run preview** to refresh them.

Drop a column or measure onto **Preview Dataset** to see its header and open **Fields**. Choose **Run preview** to load values. To move a source field between **Fields** and **Filters**, drag its row onto the other window or its sidebar button. Hold **Ctrl** while dropping to copy it. For a new filter, **Apply filter** completes the move and **Cancel** restores the column. Moving a filter row into **Fields** removes just the rule you dragged. With a Fields row focused, **Shift+Down** moves the field into Filters. Focus a filter's row number and press **Shift+Up** to move it back.

Drag a row in **Fields** to reorder the output column, or focus the row and press the up/down arrows. Use **Priority** to order the enabled sorts independently. Priority **1** sorts first and **2** breaks its ties. Choosing a priority shifts the other ranks automatically. New or re-enabled sorts take the last priority. Disabling a sort remembers its direction and releases its rank. With all sorts off, rows and summary groups follow their first occurrence in the filtered source. Older saved definitions start with the precedence they had under column-based sorting.

Drag a preview header by its label to move the column and its values immediately. The numbered **Position** list in **Fields** follows that move. A focused header label also supports left and right arrow keys. Use **Sort**, **Direction**, and **Priority** to order the rows. When you change the query, **Preview Dataset** shows its column headers. Choose **Run preview** to load the new rows.

Drag the right edge of any preview column header to widen or narrow it. A focused divider also responds to left and right arrow keys. Widths follow their columns and carry over when rerunning a preview in the same editor session. **Auto-fit columns** restores automatic sizing.

Drag a field from **Objects** into **Filters**, or focus the field in **Objects** and press **Shift+Down**. Repeat to add another rule on the same field. Every enabled rule must match. **Is** matches any entered or selected value, and **is not** excludes each one. For numbers, type the threshold directly. For numeric **is** and **is not**, type each number and press **Enter** to add it. For text and dates, pick values from the list or enter a custom value and press **Enter**. For **contains**, **does not contain**, **starts with**, and **ends with**, type the text directly. Turn on **Aa** to match capitalization. Choose **Apply filter**, then **Run preview**. Use the pencil on a filter row to edit it.

Use one comparison for each end of a numeric or date range. **Before** and **after** exclude the entered date or timestamp. **On or before** and **on or after** include it. **Relative to now** recalculates when the report runs. Days and weeks include today, and date and time fields also support hours counted from the current local time.

For a numeric source filter, choose **Input rows** to limit the sales included or **Output rows** to filter the grouped values. Converting a column carries its output filters to the new measure. Its input filters still apply to the source. For example, grouping by **Sales Company** and filtering a **Sum of Sales** measure to at least 1,000 keeps companies with at least 1,000 in total sales.

Click the title to rename the draft. Choose **Apply title**, then **Save dataset** to persist it. Saving under another dataset's name prompts for confirmation. **Replace dataset** updates the named target. When editing a different previously saved dataset, its original definition stays available under its original name.

## Warehouse snapshot for authorized users

Use these commands when explicitly testing against the configured warehouse on Windows. Export also needs the PostgreSQL client on PATH and access to the warehouse.

```powershell
.\pilot.ps1 -Action Build
.\pilot.ps1 -Action Export
.\pilot.ps1 -Action Stop
.\pilot.ps1 -Action Activate
.\pilot.ps1 -Action Start
.\pilot.ps1 -Action Status
```

**Build** installs pinned Python packages and builds the locked React 17/TypeScript project in the local profile. **Export** uses the read-only warehouse interface in `backend/export_sales_snapshot.sql` for companies `0001` and `0030` and Sales reporting dates November 9–15, 2026. Set `RDWDW_URL` in the export environment or use `RDWDW_ENV_FILE` for the existing warehouse environment file. The default file is the sibling OneDrive `rdwdw/.env`. The CSV profile reads local files.

The five CSVs and reconciliation manifest are staged in `csv-expanded-v2-warehouse` under `%LOCALAPPDATA%\RDWDW\ReportBuilderPilot`. The Sales warehouse comes from `fact_sales.warehouse_key` joined to `dim_warehouses.warehouse_key`. Earlier snapshots remain available. One read-only SELECT supplies the records, direct SQL summary, and reconciliation controls. The exporter checks fact grain, dimension keys, row counts, and exact decimal totals by sales company and combined. It compares grouped totals across Sales Company, Commodity, Customer Region, Trip Number, and the warehouse fields. Repeating Export verifies the staged files. Warehouse codes, ZIP codes, and trip numbers stay as strings.

**Activate** selects the latest available verified expanded snapshot for the next server start, preferring the snapshot with warehouse fields. To restore the original single-company snapshot, stop the server, run `./pilot.ps1 -Action Rollback`, and start it again. Saved reports remain in the library and require a snapshot with their selected fields.

The server listens on `127.0.0.1:8784`. The private launcher authenticates the listener and opens a short-lived sign-in link. The browser removes the sign-in fragment and receives a host-only, HTTP-only session cookie. The server checks host, origin, content type, selected fields and definition version. The bundle, icon and styles are served locally. The CSV directory and local dataset directory have no static HTTP routes.

## Tests

Run the offline regression checks from the project directory with the pilot's Python interpreter.

```powershell
& "$env:LOCALAPPDATA\RDWDW\ReportBuilderPilot\venv\Scripts\python.exe" -B -m unittest discover -s backend/tests -t backend -p test_snapshot_workspace.py -v
```

If you set `REPORT_BUILDER_HOME`, use the interpreter in that profile instead. See [AGENTS.md](AGENTS.md) for the setup and verification handoff.

## Integration boundary

The [Superset integration checkpoint](docs/superset-integration.md) records the 6.1.0 source review, the compiler and PostgreSQL checks, and the first publish-to-Explore test for the Linux instance.

- `ui/src/ScheduleEditor.tsx` edits timing and recipients through the asynchronous `ScheduleDraftStore` contract in `scheduleDrafts.ts`. The pilot adapter stores drafts by report ID in browser local storage. A future authenticated service can implement this contract and handle delivery. Browser data clearing removes these drafts.
- `ui/src/ReportWorkspace.tsx` connects the library, read-only results and editor. `LibraryClient` covers folder management, Trash and paged results. Existing report JSON without folder metadata appears in the library root.

- `ui/src/ReportBuilder.tsx` renders the editor against the typed `ReportClient` interface in `ui/src/client.ts`. Browser startup, pilot authentication and the standalone mount live in `index.tsx`.
- `backend/report_builder/dataset_definition.py` defines field IDs, types and the four many-to-one relationships from Sales. `csv_snapshot.py` executes selections against CSV data, and `library_store.py` stores ordered definitions and revisions. `backend/server.py` supplies the standalone Flask host and API.
- The later Superset integration can supply its catalog and authenticated client, use an authorized query executor and persist Superset dataset IDs with these definitions. Superset-specific publication, Explore, dynamic mapping and row/column policies require testing against the selected fork.

The React baseline follows the upstream [Superset 6.1.0 frontend manifest](https://github.com/apache/superset/blob/6.1.0/superset-frontend/package.json). The standalone host uses the same Python web framework as [Superset's app factory](https://github.com/apache/superset/blob/6.1.0/superset/app.py).

The development pilot's header uses the logo image from the [Apache Superset 6.1.0 frontend](https://github.com/apache/superset/blob/6.1.0/superset-frontend/src/assets/images/superset-logo-horiz.png) under the [Apache License 2.0](ui/superset-logo.LICENSE.txt).
