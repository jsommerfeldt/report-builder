# Local setup for agents

1. Follow the [Windows quick start](README.md#quick-start-on-windows) or the [manual macOS or Linux setup](README.md#manual-setup-on-macos-or-linux). Use a fresh profile to test the bundled snapshot. On Windows, build with `-NoBrowser`, then run `.\pilot.ps1 -Action Start -NoBrowser`.
2. Check `http://127.0.0.1:8784/health` and run the [offline tests](README.md#tests) with the profile's Python. Use the bundled CSVs for routine verification. The warehouse export instructions apply when the task explicitly calls for the warehouse.
3. Run `.\pilot.ps1 -Action Open` on Windows to hand off an authorized browser tab. In the new profile, the Datasets library starts empty. Add **Sales Company** and **Sales** to a new dataset. Click the **Sales** row in Fields, choose **Sum**, click **Replace Sales**, and run Preview to check that companies `0001` and `0030` appear.

Keep runtime files, credentials, saved dataset JSON, and new warehouse exports in the local profile. The checked-in testing data is the full pilot snapshot in `data/bundled-snapshot/`.

On Windows, `Open Report Builder - CSV Snapshot.cmd` opens the snapshot profile on port 8784. `Open Report Builder - Live PPRODW.cmd` opens the separate live profile on port 8785 when the task calls for it.

For work on PostgreSQL models, use a disposable local PostgreSQL database and the [model catalog setup](docs/operations/postgres-models.md). Run the PostgreSQL discovery command in that guide with the disposable database connection. Verify a second schema through the same API and GUI when changing metadata discovery or query compilation.
