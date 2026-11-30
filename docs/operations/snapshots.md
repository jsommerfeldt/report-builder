# Warehouse snapshot operations

Run these commands from the repository root for the CSV snapshot profile on port 8784. Export also needs the PostgreSQL client on PATH and access to the warehouse.

```powershell
.\pilot.ps1 -Action Build
.\pilot.ps1 -Action Export
.\pilot.ps1 -Action Stop
.\pilot.ps1 -Action Activate
.\pilot.ps1 -Action Start
.\pilot.ps1 -Action Status
```

**Build** installs pinned Python packages and builds the locked React 17/TypeScript project in the local profile. **Export** uses the read-only warehouse interface in [the snapshot export SQL](../../backend/export_sales_snapshot.sql) for companies `0001` and `0030` and Sales reporting dates November 9–15, 2026. Set `RDWDW_URL` in the export environment or use `RDWDW_ENV_FILE` for the existing warehouse environment file. The default file is the sibling OneDrive `rdwdw/.env`. The CSV profile reads local files.

The five CSVs and reconciliation manifest are staged in `csv-expanded-v2-warehouse` under `%LOCALAPPDATA%\RDWDW\ReportBuilderPilot`. The Sales warehouse comes from `fact_sales.warehouse_key` joined to `dim_warehouses.warehouse_key`. Earlier snapshots remain available. One read-only SELECT supplies the records, direct SQL summary, and reconciliation controls. The exporter checks fact grain, dimension keys, row counts, and exact decimal totals by sales company and combined. It compares grouped totals across Sales Company, Commodity, Customer Region, Trip Number, and the warehouse fields. Repeating Export verifies the staged files. Warehouse codes, ZIP codes, and trip numbers stay as strings.

**Activate** selects the latest available verified expanded snapshot for the next server start, preferring the snapshot with warehouse fields. To restore the original single-company snapshot, stop the server, run `./pilot.ps1 -Action Rollback`, and start it again. Saved reports remain in the library and require a snapshot with their selected fields.

The server listens on `127.0.0.1:8784`. The private launcher authenticates the listener and opens a short-lived sign-in link. The browser removes the sign-in fragment and receives a host-only, HTTP-only session cookie. The server checks host, origin, content type, selected fields and definition version. The bundle, icon and styles are served locally. The CSV directory and local dataset directory have no static HTTP routes.
