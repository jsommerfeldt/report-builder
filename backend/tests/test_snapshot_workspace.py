"""Offline regression fixtures and validation of the bundled snapshot."""

import csv
import json
import tempfile
import unittest
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

from itsdangerous import URLSafeTimedSerializer

from server import make_app
from report_builder.csv_snapshot import CsvSnapshot, file_hash
from report_builder.paths import BUNDLED_SNAPSHOT, LEGACY_SNAPSHOT, ORIGIN, SNAPSHOT_POINTER, WAREHOUSE_SNAPSHOT, active_snapshot
from report_builder.dataset_definition import CSV_COLUMNS, CSV_COLUMNS_WITH_DATETIME, CSV_COLUMNS_WITH_WAREHOUSES, LEGACY_COLUMNS, InvalidDefinition
from report_builder.library_store import ReportStore


class PilotTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.path = Path(scratch.name)
        tables = {
            "fact_sales": [
                (1, 30, 8, 1, "2026-11-09", 2, 3, "14.20", 0, "1.2500"),
                (1, 30, 8, 2, "2026-11-09", 2, 3, "-2.10", "2.10", ".0001"),
                (2, 30, 9, 1, "2026-11-10", 4, 5, None, 0, None)],
            "dim_customers": [(2, "0030", "000002", "Sample", "Duluth", "MN"),
                              (4, "0030", "000004", "Sample", "", "~NO")],
            "dim_products": [(3, "0030", "00003", "Apples", "40 LB"), (5, "0030", "00005", "Apples", None)],
        }
        for table, rows in tables.items():
            with (self.path / f"{table}.csv").open("w", newline="", encoding="utf-8") as output:
                writer = csv.writer(output, quoting=csv.QUOTE_NOTNULL)
                writer.writerow(LEGACY_COLUMNS[table])
                writer.writerows(rows)
        self.manifest = {"scope": {"company": "0030", "from": "2026-11-09", "through": "2026-11-15"},
                         "sha256": {t: file_hash(self.path / f"{t}.csv") for t in tables},
                         "verification": {"passed": True, "dimension_rows": {"customers": 2, "products": 2},
                                          "before_joins": {"rows": 3, "sales": "12.10", "creditsales": "2.10",
                                                           "shipquantitycseq": "1.2501"}}}
        (self.path / "manifest.json").write_text(json.dumps(self.manifest), encoding="utf-8")
        self.snapshot = CsvSnapshot(self.path)
        self.d = {"version": 1, "source": "sales", "mode": "summary",
                  "fields": ["customer.shippingstate", "product.productnumber", "sales.sales", "sales.shipquantitycseq"]}
        self.key = "a" * 64
        self.reports = self.path / "reports"

    def client(self):
        return make_app(self.snapshot, ReportStore(self.reports), self.path, self.key).test_client()

    def sign_in(self, client):
        token = URLSafeTimedSerializer(self.key, salt="pilot-launch-v1").dumps("open")
        return client.post("/api/session", json={"token": token}, base_url=ORIGIN, headers={"Origin": ORIGIN})

    def test_model_inspector_columns_match_the_snapshot_headers(self):
        expanded = self.expanded_fixture(with_warehouses=True)
        for snapshot, folder in ((self.snapshot, self.path), (expanded, self.path / "expanded")):
            with self.subTest(snapshot=folder.name):
                self.snapshot = snapshot
                client = self.client()
                self.sign_in(client)
                catalog = client.get("/api/catalog", base_url=ORIGIN).json
                tables = catalog["tables"]
                field_labels = {f["id"]: f["label"] for f in catalog["fields"]}
                expected = {}
                for path in folder.glob("*.csv"):
                    with path.open(encoding="utf-8", newline="") as stream:
                        expected[path.stem] = next(csv.reader(stream))
                self.assertEqual({t["relation"]: [c["name"] for c in t["columns"]] for t in tables}, expected)
                sales = next(t for t in tables if t["id"] == "sales")
                columns = {c["name"]: c for c in sales["columns"]}
                self.assertEqual([c["name"] for c in sales["columns"] if c.get("primaryKey")],
                                 ["time_key", "company_key", "it_key", "lot_key"])
                self.assertEqual(columns["creditsales"]["type"], "decimal")
                self.assertEqual(columns["reporting_date"]["type"], "date")
                self.assertEqual(columns["it_key"]["label"], "Transaction Key")
                self.assertEqual(columns["customer_key"]["label"], "Customer Key")
                for table in tables:
                    self.assertEqual(table["label"], catalog["entities"][table["id"]])
                    for column in table["columns"]:
                        field_id = f"{table['id']}.{column['name']}"
                        if field_id in field_labels:
                            self.assertEqual(column["label"], field_labels[field_id], field_id)
                    if table["id"] != "sales":
                        [key] = [c["name"] for c in table["columns"] if c.get("primaryKey")]
                        self.assertEqual(columns[key]["references"], table["id"])

    def test_report_semantics(self):
        data = self.snapshot.preview(self.d)
        self.assertEqual(data["rows"], [["MN", "00003", "12.10", "1.2501"], ["~NO", "00005", None, None]])
        detail = self.snapshot.preview({**self.d, "mode": "detail", "fields": ["customer.shippingcity", "product.packaging"]})
        self.assertEqual(detail["rows"], [["Duluth", "40 LB"], ["Duluth", "40 LB"], ["", None]])
        duplicate_labels = self.snapshot.preview({**self.d, "fields": ["product.productdesc"]})
        self.assertEqual(duplicate_labels["rows"], [["Apples"]])
        for fields in ([], ["arbitrary"], ["sales.sales", "sales.sales"]):
            with self.assertRaises(InvalidDefinition):
                self.snapshot.preview({**self.d, "fields": fields})

    def test_grouping_uses_only_checked_columns(self):
        state, product = "customer.shippingstate", "product.productnumber"
        sales, cases = "sales.sales", "sales.shipquantitycseq"
        first = self.snapshot.facts[0]
        self.snapshot.facts.insert(2, {**first, "product_key": "5", "lot_key": "3",
                                       "sales": Decimal("8.00"), "shipquantitycseq": Decimal("2.5")})
        definition = {**self.d, "fields": [product, state, sales, cases]}
        original = self.snapshot.preview(definition)
        self.assertEqual(original["rows"], [["00003", "MN", "12.10", "1.2501"],
                                             ["00005", "MN", "8.00", "2.5"], ["00005", "~NO", None, None]])

        group_by_state = {**definition, "groupBy": [state],
                          "order": [{"field": product, "direction": "asc", "priority": 1},
                                    {"field": state, "direction": "desc", "priority": 2}]}
        grouped = self.snapshot.preview(group_by_state)
        self.assertEqual(grouped["fields"], [state, sales, cases])
        self.assertEqual(grouped["rows"], [["~NO", None, None], ["MN", "20.10", "3.7501"]])
        self.assertEqual(self.snapshot.preview(group_by_state, offset=1, limit=1)["rows"], grouped["rows"][1:])

        filtered = {**group_by_state, "filters": [
            {"field": product, "op": "eq", "value": "00003", "enabled": True}]}
        self.assertEqual(self.snapshot.preview(filtered)["rows"], [["MN", "12.10", "1.2501"]])
        grand_total = self.snapshot.preview({**group_by_state, "groupBy": []})
        self.assertEqual(grand_total["fields"], [sales, cases])
        self.assertEqual(grand_total["rows"], [["20.10", "3.7501"]])
        detail = self.snapshot.preview({**group_by_state, "mode": "detail"})
        self.assertEqual(detail["fields"], definition["fields"])
        self.assertEqual(detail["total"], 4)

    def test_grouping_accepts_selected_source_columns_only(self):
        state = "customer.shippingstate"
        for value in (None, state, [state, state], [False], [[state]], ["sales.creditsales"], ["trip.tripnumber"]):
            with self.subTest(value=value), self.assertRaises(InvalidDefinition):
                self.snapshot.preview({**self.d, "groupBy": value})
        dimension_only = {**self.d, "fields": [state], "groupBy": []}
        with self.assertRaisesRegex(InvalidDefinition, "Choose a column"):
            self.snapshot.preview(dimension_only)
        detail = self.snapshot.preview({**dimension_only, "mode": "detail"})
        self.assertEqual(detail["rows"], [["MN"], ["MN"], ["~NO"]])

    def test_numeric_aggregations(self):
        state, sales, cases = "customer.shippingstate", "sales.sales", "sales.shipquantitycseq"
        query = {**self.d, "fields": [state, sales, cases], "groupBy": [state],
                 "order": [{"field": sales, "direction": "desc"}]}
        for method, expected in (("sum", "12.10"), ("avg", "6.05"), ("min", "-2.10"), ("max", "14.20"), ("count", "2")):
            with self.subTest(method=method):
                aggregations = {sales: method}
                report = {**query, "aggregations": aggregations}
                result = self.snapshot.preview(report)
                self.assertEqual(result["aggregations"], aggregations)
                self.assertEqual(result["rows"], [["MN", expected, "1.2501"],
                                                   ["~NO", "0" if method == "count" else None, None]])
                totals = self.snapshot.preview({**report, "groupBy": []})
                self.assertEqual(totals["rows"], [[expected, "1.2501"]])
        for invalid in (None, [sales, "sum"], {sales: ["sum"]}, {sales: "median"}, {state: "avg"},
                        {"sales.creditsales": "sum"}):
            with self.subTest(invalid=invalid), self.assertRaises(InvalidDefinition):
                self.snapshot.preview({**query, "aggregations": invalid})

    def test_numeric_grouping_has_separate_slots_for_source_and_measure(self):
        credit, total = "sales.creditsales", "measure.total"
        for fact in self.snapshot.facts[:2]:
            fact["creditsales"] = Decimal("10")
        self.snapshot.facts.append({**self.snapshot.facts[-1], "lot_key": "2", "creditsales": None})
        formula = {"name": "Total credit", "format": "currency", "left": {"field": credit, "aggregation": "sum"}}
        query = {**self.d, "fields": [total, credit], "groupBy": [credit], "measures": {total: formula}}
        result = self.snapshot.preview(query)
        self.assertEqual(result["rows"], [["20", "10"], ["0", "0"], [None, None]])
        self.assertEqual(result["total"], 3)
        output_rule = {"field": total, "op": "gt", "value": "10", "enabled": True, "scope": "output"}
        self.assertEqual(self.snapshot.preview({**query, "filters": [output_rule]})["rows"], [["20", "10"]])
        self.assertEqual(self.snapshot.preview({**query, "fields": [total], "groupBy": []})["rows"], [["20"]])
        self.assertEqual(self.snapshot.preview({**query, "fields": [credit]})["rows"], [["10"], ["0"], [None]])
        self.assertEqual(self.snapshot.preview({**self.d, "fields": [credit]})["rows"], [["20"]])
        with self.assertRaises(InvalidDefinition):
            self.snapshot.preview({**query, "aggregations": {credit: "sum"}})

    def test_typed_measures_ignore_blanks_and_evaluate_per_group(self):
        sales, state = "sales.sales", "customer.shippingstate"
        measures = {key: {"name": key, "format": "quantity", "left": {"field": field, "aggregation": method}}
                    for key, field, method in [("measure.middle", sales, "median"), ("measure.prices", sales, "unique"),
                                               ("measure.cities", "customer.shippingcity", "unique"),
                                               ("measure.dates", "sales.reporting_date", "unique")]}
        query = {**self.d, "fields": [state, *measures], "measures": measures, "groupBy": [state]}
        self.assertEqual(self.snapshot.preview(query)["rows"],
                         [["MN", "6.05", "2", "1", "1"], ["~NO", None, "0", "0", "1"]])
        self.snapshot.facts.append(dict(self.snapshot.facts[0]))
        self.assertEqual(self.snapshot.preview(query)["rows"][0], ["MN", "14.20", "2", "1", "1"])
        filtered = {**query, "filters": [{"field": "measure.middle", "op": "gt", "value": "10",
                                          "enabled": True, "scope": "output"}]}
        self.assertEqual(self.snapshot.preview(filtered)["rows"], [["MN", "14.20", "2", "1", "1"]])

    def test_datetime_count_distinct_and_invalid_measure_type_combinations(self):
        snapshot = self.expanded_fixture(with_dispatch_time=True)
        formula = {"name": "Times", "format": "quantity", "left": {"field": "trip.dispatchdatetime", "aggregation": "unique"}}
        self.assertEqual(snapshot.preview({**self.d, "version": 2, "fields": ["measure.times"],
                                           "measures": {"measure.times": formula}})["rows"], [["1"]])
        for invalid in ({**formula, "left": {"field": "customer.shippingstate", "aggregation": "median"}},
                        {**formula, "operator": "+", "right": {"constant": "1"}},
                        {**formula, "left": {"field": "sales.sales", "aggregation": "median"},
                         "operator": "/", "right": formula["left"]}):
            with self.subTest(invalid=invalid), self.assertRaises(InvalidDefinition):
                snapshot.preview({**self.d, "version": 2, "fields": ["measure.bad"], "measures": {"measure.bad": invalid}})

    def test_measure_operands_filters_order_and_persistence(self):
        sales = {"field": "sales.sales", "aggregation": "sum"}
        cases = {"field": "sales.shipquantitycseq", "aggregation": "sum"}
        rate, adjusted = "measure.rate", "measure.adjusted"
        measures = {rate: {"name": "Sales per case", "format": "currency", "left": sales, "operator": "/", "right": cases},
                    adjusted: {"name": "Adjusted average", "format": "quantity", "left": {**sales, "aggregation": "avg"},
                               "operator": "+", "right": {"constant": "1.5"}}}
        first = self.snapshot.facts[0]
        self.snapshot.facts.append({**first, "customer_key": "4", "sales": Decimal("20"), "shipquantitycseq": Decimal("1")})
        query = {**self.d, "fields": [rate, "customer.shippingstate", adjusted, "sales.sales"], "measures": measures,
                 "order": [{"field": rate, "direction": "desc"}]}
        rows = self.snapshot.preview(query)["rows"]
        self.assertEqual(rows, [["20", "~NO", "21.5", "20"],
                                [str(Decimal("12.10") / Decimal("1.2501")), "MN", "7.55", "12.10"]])
        self.assertEqual(self.snapshot.preview(query, offset=1, limit=1)["rows"], rows[1:])
        input_rule = {"field": "sales.sales", "op": "gt", "value": "0", "enabled": True}
        output_rule = {"field": rate, "op": "gte", "value": "10", "enabled": True, "scope": "output"}
        self.assertEqual(self.snapshot.preview({**query, "filters": [output_rule]})["rows"], rows[:1])
        query["filters"] = [input_rule, output_rule]
        expected = self.snapshot.preview(query)
        self.assertEqual(expected["rows"][1], ["11.36", "MN", "15.70", "14.20"])
        client = self.client()
        self.sign_in(client)
        saved = client.post("/api/reports", json={"name": "Measures", "definition": query},
                            base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.assertEqual(saved.status_code, 201)
        route = "/api/reports/" + saved.json["id"]
        self.assertEqual(client.get(route, base_url=ORIGIN).json["definition"]["measures"], measures)
        results = client.get(route+"/results?revision=1", base_url=ORIGIN).json
        self.assertIsNotNone(datetime.fromisoformat(results.pop("ranAt")).tzinfo)
        self.assertEqual(results, expected)

    def test_measure_arithmetic_blanks_and_validation(self):
        key = "measure.example"
        left = {"field": "sales.sales", "aggregation": "sum"}
        measure = {"name": "Example", "format": "percent", "left": left}
        def preview(formula, **overrides):
            return self.snapshot.preview({**self.d, "fields": [key], "measures": {key: formula}, **overrides})["rows"]
        for op, constant, expected in [("+", "1", "13.10"), ("-", "1", "11.10"), ("*", "2", "24.20"),
                                       ("/", "2", "6.05"), ("/", "0", None)]:
            self.assertEqual(preview({**measure, "operator": op, "right": {"constant": constant}}), [[expected]])
        self.assertEqual(preview(measure, fields=["customer.shippingstate", key]), [["MN", "12.10"], ["~NO", None]])
        self.assertEqual(preview(measure, filters=[{"field": "sales.sales", "op": "gt", "value": "100", "enabled": True}]), [])
        self.assertEqual(preview(measure, mode="detail", fields=["sales.sales"]), [["14.20"], ["-2.10"], [None]])
        for invalid in [{"operator": "+"}, {"format": "other"}, {"operator": "/", "right": {"constant": "NaN"}},
                        {"operator": "^", "right": left}, {"left": {**left, "field": key}},
                        {"left": {**left, "aggregation": "none"}}, {"left": {**left, "field": "product.productnumber"}}]:
            with self.subTest(invalid=invalid), self.assertRaises(InvalidDefinition):
                preview({**measure, **invalid})
        for overrides in [{"mode": "detail"}, {"groupBy": [key]}, {"aggregations": {key: "sum"}},
                          {"fields": ["measure.unknown"]}, {"filters": [{"field": key, "op": "blank", "enabled": True, "value": ""}]}]:
            with self.subTest(overrides=overrides), self.assertRaises(InvalidDefinition):
                preview(measure, **overrides)

    def test_dimension_aggregations_respect_groups_blanks_and_source_order(self):
        state, product, sales = "customer.shippingstate", "product.productdesc", "sales.sales"
        blank = {**self.snapshot.facts[0], "product_key": "5"}
        other = {**self.snapshot.facts[0], "product_key": "6"}
        self.snapshot.dimensions["product"]["5"]["productdesc"] = ""
        self.snapshot.dimensions["product"]["6"] = {**self.snapshot.dimensions["product"]["3"],
                                                   "productdesc": "Carrots"}
        self.snapshot.facts = [blank, *self.snapshot.facts[:2], other, blank, self.snapshot.facts[2]]
        query = {**self.d, "fields": [state, product, sales], "groupBy": [state],
                 "order": [{"field": state, "direction": "desc"}]}
        for method, expected, blank_value in (("first", "Apples", None), ("last", "Carrots", None),
                                               ("count", "3", "0"), ("unique", "2", "0")):
            with self.subTest(method=method):
                configured = {**query, "aggregations": {product: method}}
                result = self.snapshot.preview(configured)
                self.assertEqual(result["fields"], [state, product, sales])
                self.assertEqual(result["aggregations"], {product: method})
                self.assertEqual([row[1] for row in result["rows"]], [blank_value, expected])
                implicit = {key: value for key, value in configured.items() if key != "groupBy"}
                self.assertEqual(self.snapshot.preview(implicit)["rows"], result["rows"])
        totals = {**query, "groupBy": [], "fields": [product], "aggregations": {product: "unique"}, "order": []}
        self.assertEqual(self.snapshot.preview(totals)["rows"], [["2"]])
        raw = self.snapshot.preview({**totals, "mode": "detail"})
        self.assertEqual(raw["rows"], [[""], ["Apples"], ["Apples"], ["Carrots"], [""], [""]])

    def test_grouping_persists_and_runs_from_the_report_library(self):
        client = self.client()
        self.sign_in(client)
        post = {"base_url": ORIGIN, "headers": {"Origin": ORIGIN}}
        state, sales, cases = "customer.shippingstate", "sales.sales", "sales.shipquantitycseq"
        aggregations = {sales: "count", cases: "none"}
        definition = {**self.d, "groupBy": [state], "aggregations": aggregations}
        created = client.post("/api/reports", json={"name": "Sales by state", "definition": definition}, **post)
        self.assertEqual(created.status_code, 201)
        url = "/api/reports/" + created.json["id"]
        opened = client.get(url, base_url=ORIGIN)
        self.assertEqual(opened.json["definition"]["groupBy"], [state])
        self.assertEqual(opened.json["definition"]["aggregations"], aggregations)
        results = client.get(url + "/results?revision=1", base_url=ORIGIN)
        self.assertEqual(results.json["fields"], [state, sales])
        self.assertEqual(results.json["rows"][0], ["MN", "2"])
        self.assertEqual(results.json["aggregations"], {sales: "count"})
        detail = {**definition, "mode": "detail"}
        updated = client.put(url, json={"name": "Sales by state", "definition": detail, "revision": 1}, **post)
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json["definition"]["groupBy"], [state])
        results = client.get(url + "/results?revision=2", base_url=ORIGIN)
        self.assertEqual(results.json["fields"], self.d["fields"])
        self.assertEqual(results.json["total"], 3)
        self.assertEqual(results.json["rows"][0][2], "14.20")
        self.assertEqual(results.json["rows"][0][3], "1.2500")
        self.assertNotIn("aggregations", results.json)

    def test_none_keeps_raw_values_and_requires_output_in_summary(self):
        sales = "sales.sales"
        definition = {**self.d, "fields": [sales], "aggregations": {sales: "none"}}
        with self.assertRaisesRegex(InvalidDefinition, "numeric column to aggregate"):
            self.snapshot.preview(definition)
        detail = self.snapshot.preview({**definition, "mode": "detail"})
        self.assertEqual(detail["rows"], [["14.20"], ["-2.10"], [None]])

    def test_report_column_names_persist_without_changing_results(self):
        client = self.client()
        self.sign_in(client)
        post = {"base_url": ORIGIN, "headers": {"Origin": ORIGIN}}
        state, city = "customer.shippingstate", "customer.shippingcity"
        names = {state: "Ship to State", city: "Ship to City"}
        definition = {**self.d, "filters": [{"field": city, "op": "eq", "value": "Duluth", "enabled": True}]}
        created = client.post("/api/reports", json={
            "name": "Renamed columns", "definition": {**definition, "columnNames": {**names, state: " Ship to State "}}
        }, **post)
        self.assertEqual(created.status_code, 201)
        url = "/api/reports/" + created.json["id"]
        opened = client.get(url, base_url=ORIGIN)
        self.assertEqual(opened.json["definition"]["columnNames"], names)
        results = client.get(url + "/results?revision=1", base_url=ORIGIN)
        self.assertEqual(results.json["columnNames"], {state: names[state]})
        self.assertEqual(results.json["rows"], self.snapshot.preview(definition)["rows"])
        for invalid in ([names], {"trip.tripnumber": "Trip"}, {state: ""}, {state: 12}, {state: "x" * 81}):
            with self.subTest(invalid=invalid), self.assertRaises(InvalidDefinition):
                self.snapshot.preview({**definition, "columnNames": invalid})

    def test_snapshot_integrity(self):
        with (self.path / "fact_sales.csv").open("a", encoding="utf-8") as f:
            f.write("\n")
        with self.assertRaisesRegex(ValueError, "checksum"):
            CsvSnapshot(self.path)

    def test_bundled_snapshot_opens_without_local_data(self):
        profile = self.path / "fresh-profile"
        self.assertEqual(active_snapshot(profile), BUNDLED_SNAPSHOT)
        snapshot = CsvSnapshot(active_snapshot(profile))
        self.assertTrue(snapshot.has_warehouses)
        self.assertEqual(snapshot.counts, {"sales": 233735, "customer": 2385, "product": 4710,
                                           "trip": 697, "warehouse": 8})
        definition = {**self.d, "version": 2, "fields": ["sales.company", "sales.sales"]}
        companies = [row[0] for row in snapshot.preview(definition)["rows"]]
        self.assertEqual(sorted(companies), ["0001", "0030"])
        measure = {"name": "Sales per Case Equivalent", "format": "currency",
                   "left": {"field": "sales.sales", "aggregation": "sum"}, "operator": "/",
                   "right": {"field": "sales.shipquantitycseq", "aggregation": "sum"}}
        rates = {**definition, "fields": ["sales.company", "measure.rate"], "measures": {"measure.rate": measure}}
        checks = json.loads((BUNDLED_SNAPSHOT / "manifest.json").read_text())["verification"]
        for company, value in snapshot.preview(rates)["rows"]:
            totals = checks["by_company"][company]
            self.assertEqual(Decimal(value), Decimal(totals["sales"]) / Decimal(totals["shipquantitycseq"]))
        combined = snapshot.preview({**rates, "fields": ["measure.rate"]})["rows"][0][0]
        totals = checks["before_joins"]
        self.assertEqual(Decimal(combined), Decimal(totals["sales"]) / Decimal(totals["shipquantitycseq"]))

        legacy = profile / LEGACY_SNAPSHOT
        legacy.mkdir(parents=True)
        self.assertEqual(active_snapshot(profile), legacy)
        (profile / SNAPSHOT_POINTER).write_text(WAREHOUSE_SNAPSHOT, encoding="ascii")
        self.assertEqual(active_snapshot(profile), profile / WAREHOUSE_SNAPSHOT)

    def expanded_fixture(self, *, with_dispatch_time=False, with_warehouses=False):
        expanded = self.path / "expanded"
        expanded.mkdir()
        with_dispatch_time = with_dispatch_time or with_warehouses
        schema = CSV_COLUMNS_WITH_DATETIME if with_dispatch_time else CSV_COLUMNS
        if with_warehouses:
            schema = CSV_COLUMNS_WITH_WAREHOUSES
        for table, columns in schema.items():
            with (expanded / f"{table}.csv").open("w", encoding="utf-8", newline="") as stream:
                writer = csv.DictWriter(stream, columns, quoting=csv.QUOTE_NOTNULL)
                writer.writeheader()
                if table == "fact_sales":
                    legacy_facts = self.snapshot.facts
                    for row in legacy_facts:
                        fact = {**row, "company": "0030", "trip_key": "7"}
                        if with_warehouses:
                            fact["warehouse_key"] = "11" if row["product_key"] == "3" else "12"
                        writer.writerow(fact)
                    writer.writerow({**legacy_facts[0], "company_key": "1", "company": "0001",
                                     "trip_key": None, "sales": "20", "creditsales": "0", "shipquantitycseq": "2",
                                     **({"warehouse_key": "31"} if with_warehouses else {})})
                elif table == "dim_trips":
                    trip = {"trip_key": "7", "tripnumber": "000007", "tripdescription": "Sample trip",
                            "dispatchdate": "2026-11-10"}
                    if with_dispatch_time:
                        trip["dispatchdatetime"] = "2026-11-10T12:30:22.123456"
                    writer.writerow(trip)
                elif table == "dim_customers":
                    writer.writerows({**row, "shippingzip": "00501", "customerregiondescription": "North"}
                                     for row in self.snapshot.dimensions["customer"].values())
                elif table == "dim_warehouses":
                    writer.writerows({
                        "warehouse_key": key, "warehousecompany": company, "warehouse": code, "warehousedesc": name,
                    } for key, company, code, name in (
                        ("11", "0030", "01", "North Hub"), ("12", "0030", "02", "South Hub"),
                        ("31", "0001", "01", "East Hub"),
                    ))
                else:
                    writer.writerows({**row, "commoditydescription": "Apples"}
                                     for row in self.snapshot.dimensions["product"].values())
        control = {
            "passed": True, "dimension_rows": {"customers": 2, "products": 2, "trips": 1},
            "before_joins": {"rows": 4, "sales": "32.10", "creditsales": "2.10", "shipquantitycseq": "3.2501"},
            "by_company": {"0030": self.manifest["verification"]["before_joins"],
                           "0001": {"rows": 1, "sales": "20", "creditsales": "0", "shipquantitycseq": "2"}},
        }
        if with_warehouses:
            control["dimension_rows"]["warehouses"] = 3
        (expanded / "manifest.json").write_text(json.dumps({
            "snapshot_version": 2, "scope": {"companies": ["0001", "0030"]},
            "trip_datetime": with_dispatch_time,
            "warehouses": with_warehouses,
            "sha256": {table: file_hash(expanded / f"{table}.csv") for table in schema},
            "verification": control,
        }), encoding="utf-8")
        return CsvSnapshot(expanded)

    def test_expanded_scope_and_unassigned_trip(self):
        saved = ReportStore(self.reports).save({"name": "Legacy sales", "definition": self.d})
        original_rows = self.snapshot.preview(self.d)["rows"]
        snapshot = self.expanded_fixture()
        self.assertNotIn("trip.dispatchdatetime", snapshot.field_ids)
        self.assertNotIn("warehouse.warehouse", snapshot.field_ids)
        definition = {**self.d, "version": 2, "fields": ["sales.company", "product.commoditydescription",
                      "customer.customerregiondescription", "trip.tripnumber", "sales.sales"]}
        self.assertEqual(snapshot.preview(definition)["rows"], [
            ["0001", "Apples", "North", None, "20"], ["0030", "Apples", "North", "000007", "12.10"],
        ])
        detail = {**definition, "mode": "detail"}
        self.assertEqual(snapshot.preview(detail)["total"], 4)
        detail["filters"] = [{"field": "trip.tripnumber", "op": "blank", "value": "", "enabled": True}]
        self.assertEqual(snapshot.preview(detail)["rows"], [["0001", "Apples", "North", None, "20"]])
        self.assertEqual(snapshot.choices({"field": "customer.shippingzip"})["values"], ["00501"])
        self.assertEqual(snapshot.choices({"field": "sales.company", "version": 1})["values"], ["0030"])
        self.snapshot = snapshot
        client = self.client()
        self.sign_in(client)
        results = client.get(f"/api/reports/{saved['id']}/results?revision=1", base_url=ORIGIN)
        self.assertEqual(results.status_code, 200)
        self.assertEqual(results.json["rows"], original_rows)
        self.assertEqual(results.json["sourceRows"], 3)

        path = f"/api/reports/{saved['id']}"
        editable = client.get(path, base_url=ORIGIN).json["definition"]
        self.assertEqual(editable["version"], 2)
        [company_filter] = editable["filters"]
        self.assertEqual(company_filter, {"field": "sales.company", "op": "in",
                                          "value": ["0030"], "enabled": True})
        self.assertEqual(snapshot.preview(editable)["rows"], original_rows)
        self.assertEqual(ReportStore(self.reports).get(saved["id"])["definition"]["version"], 1)
        company_filter["value"] = ["0001"]
        self.assertEqual(snapshot.preview(editable)["rows"], [["MN", "00003", "20", "2"]])
        self.assertEqual(snapshot.preview({**editable, "filters": [], "mode": "detail"})["total"], 4)

        existing_filter = {"field": "sales.company", "op": "in", "value": ["0001"], "enabled": True}
        crowded = snapshot.editable_definition({**self.d, "filters": [existing_filter] * 32})
        self.assertEqual(len(crowded["filters"]), 33)
        self.assertEqual(snapshot.preview(crowded)["total"], 0)

    def test_warehouses_can_group_filter_and_preserve_sales_grain(self):
        self.snapshot = self.expanded_fixture(with_warehouses=True)
        company, code, name, sales = "warehouse.warehousecompany", "warehouse.warehouse", "warehouse.warehousedesc", "sales.sales"
        client = self.client()
        self.sign_in(client)
        catalog = client.get("/api/catalog", base_url=ORIGIN).json
        self.assertEqual(catalog["entities"]["warehouse"], "Warehouses")
        self.assertEqual({field["id"] for field in catalog["fields"] if field["entity"] == "warehouse"}, {company, code, name})
        self.assertEqual(self.snapshot.choices({"field": code})["values"], ["01", "02"])
        self.assertEqual(self.snapshot.choices({"field": name, "version": 1})["values"], ["North Hub", "South Hub"])
        definition = {**self.d, "version": 2, "fields": [company, code, name, sales]}
        self.assertEqual(self.snapshot.preview(definition)["rows"], [
            ["0001", "01", "East Hub", "20"], ["0030", "01", "North Hub", "12.10"], ["0030", "02", "South Hub", None],
        ])
        self.assertEqual(self.snapshot.preview({**definition, "mode": "detail"})["total"], 4)
        rule = {"field": code, "op": "eq", "value": "01", "enabled": True}
        self.assertEqual(self.snapshot.preview({**definition, "fields": [sales], "filters": [rule]})["rows"], [["32.10"]])

    def test_text_filter_case_sensitivity(self):
        self.snapshot.dimensions["customer"]["4"]["customername"] = "sample"
        definition = {**self.d, "mode": "detail", "fields": ["customer.customername"]}
        for op, value in (("eq", "sample"), ("contains", "sam"), ("in", ["sample"])):
            with self.subTest(op=op):
                rule = {"field": "customer.customername", "op": op, "value": value, "enabled": True}
                self.assertEqual(self.snapshot.preview({**definition, "filters": [rule]})["total"], 3)
                rule["caseSensitive"] = True
                self.assertEqual(self.snapshot.preview({**definition, "filters": [rule]})["rows"], [["sample"]])
                rule["caseSensitive"] = "true"
                with self.assertRaises(InvalidDefinition):
                    self.snapshot.preview({**definition, "filters": [rule]})

    def test_relative_date_filters_use_the_run_date(self):
        rule = {"field": "sales.reporting_date", "op": "relative", "enabled": True,
                "value": {"direction": "last", "amount": 1, "unit": "days"}}
        definition = {**self.d, "mode": "detail", "fields": ["sales.reporting_date"], "filters": [rule]}
        store = ReportStore(self.reports)
        saved = store.save({"name": "Daily sales", "definition": definition})
        reopened = store.get(saved["id"])["definition"]
        self.assertEqual(reopened["filters"], [rule])
        for day, count in [(9, 2), (10, 1), (11, 0)]:
            with self.subTest(day=day):
                self.assertEqual(self.snapshot.preview(reopened, now=datetime(2026, 11, day, 8))["total"], count)
        rule["value"] = {"direction": "next", "amount": 1, "unit": "weeks"}
        self.assertEqual(self.snapshot.preview(definition, now=datetime(2026, 11, 9))["total"], 3)
        for bad in ({"amount": True}, {"amount": 366}, {"unit": "hours"}, {"direction": "bad"}):
            with self.subTest(bad=bad), self.assertRaises(InvalidDefinition):
                invalid = {**rule, "value": {**rule["value"], **bad}}
                self.snapshot.preview({**definition, "filters": [invalid]})

    def test_negative_filters_skip_blanks_and_respect_case(self):
        for field, op, value, case_sensitive, expected in [
            ("customer.shippingcity", "neq", "duluth", False, []),
            ("customer.shippingcity", "neq", "duluth", True, [["Duluth"]] * 2),
            ("customer.shippingcity", "not_contains", "LUT", False, []),
            ("customer.shippingcity", "not_contains", "LUT", True, [["Duluth"]] * 2),
            ("product.packaging", "not_contains", "box", False, [["40 LB"]] * 2),
            ("customer.shippingstate", "neq", ["mn", "~NO"], False, []),
            ("customer.shippingstate", "neq", ["mn", "~NO"], True, [["MN"]] * 2),
            ("sales.reporting_date", "neq", "2026-11-09", None, [["2026-11-10"]]),
            ("sales.sales", "neq", "14.2", None, [["-2.10"]]),
            ("sales.sales", "neq", ["14.2", "-2.100"], None, []),
        ]:
            with self.subTest(field=field, op=op, case_sensitive=case_sensitive):
                rule = {"field": field, "op": op, "value": value, "enabled": True}
                if case_sensitive is not None:
                    rule["caseSensitive"] = case_sensitive
                definition = {**self.d, "mode": "detail", "fields": [field], "filters": [rule]}
                self.assertEqual(self.snapshot.preview(definition)["rows"], expected)

        store = ReportStore(self.reports)
        rule = {"field": "sales.reporting_date", "op": "neq", "value": ["2026-11-09", "2026-11-10"], "enabled": True}
        saved = store.save({"name": "Exclude dates", "definition": {**self.d, "filters": [rule]}})
        reopened = store.get(saved["id"])["definition"]
        self.assertEqual(reopened["filters"], [rule])
        self.assertEqual(self.snapshot.preview(reopened)["total"], 0)
        for invalid in ([], ["2026-11-31"], ["2026-11-09", 2], ["2026-11-09"] * 257):
            with self.subTest(invalid=invalid), self.assertRaises(InvalidDefinition):
                self.snapshot.preview({**self.d, "filters": [{**rule, "value": invalid}]})

    def test_datetime_filters_with_unassigned_trips(self):
        snapshot = self.expanded_fixture(with_dispatch_time=True)
        field = "trip.dispatchdatetime"
        timestamp = "2026-11-10 12:30:22.123456"
        self.assertEqual(snapshot.choices({"field": field})["values"], [timestamp])
        definition = {**self.d, "version": 2, "mode": "detail", "fields": [field]}
        now = datetime(2026, 11, 10, 13)
        for op, value, expected in [
            ("eq", timestamp.replace(" ", "T"), [[timestamp]] * 3),
            ("neq", timestamp.replace(" ", "T"), []),
            ("neq", "2026-11-10T13:00", [[timestamp]] * 3),
            ("neq", ["2026-11-10T13:00", timestamp], []),
            ("in", [timestamp], [[timestamp]] * 3),
            ("gt", timestamp, []),
            ("lt", timestamp, []),
            ("gt", "2026-11-10T12:30:22.123455", [[timestamp]] * 3),
            ("lt", "2026-11-10T12:30:22.123457", [[timestamp]] * 3),
            ("gte", "2026-11-10T13:00", []),
            ("lte", "2026-11-10T12:30:22.123456", [[timestamp]] * 3),
            ("blank", "", [[None]]),
            ("relative", {"direction": "last", "amount": 1, "unit": "hours"}, [[timestamp]] * 3),
            ("relative", {"direction": "next", "amount": 1, "unit": "hours"}, []),
            ("relative", {"direction": "next", "amount": 1, "unit": "days"}, [[timestamp]] * 3),
        ]:
            with self.subTest(op=op, value=value):
                rule = {"field": field, "op": op, "value": value, "enabled": True}
                self.assertEqual(snapshot.preview({**definition, "filters": [rule]}, now=now)["rows"], expected)
        for invalid in ("2026-11-10T12:30Z", "2026-11-31T12:30", "2026-11-10"):
            with self.subTest(invalid=invalid), self.assertRaises(InvalidDefinition):
                rule = {"field": field, "op": "eq", "value": invalid, "enabled": True}
                snapshot.preview({**definition,"filters": [rule]})

    def test_filters_before_grouping_and_in_detail(self):
        rules = [
            {"field": "customer.shippingstate", "op": "eq", "value": "mn", "enabled": True},
            {"field": "sales.sales", "op": "gte", "value": "0", "enabled": True},
        ]
        d = {**self.d, "fields": ["sales.sales"], "filters": rules}
        self.assertEqual(self.snapshot.preview(d)["rows"], [["14.20"]])
        rules[1]["enabled"] = False
        self.assertEqual(self.snapshot.preview(d)["rows"], [["12.10"]])
        self.assertEqual(self.snapshot.preview({**d, "mode": "detail"})["total"], 2)
        rules[0]["value"] = "XX"
        self.assertEqual(self.snapshot.preview(d)["total"], 0)
        rules[0]["enabled"] = False
        self.assertEqual(self.snapshot.preview({**d, "mode": "detail"})["total"], 3)
        store = ReportStore(self.reports)
        record = store.save({"name": "Filters", "definition": d})
        self.assertEqual(store.get(record["id"])["definition"]["filters"], rules)

    def test_numeric_output_filters_use_calculated_values_before_pagination(self):
        day, sales, cases = "sales.reporting_date", "sales.sales", "sales.shipquantitycseq"
        first = self.snapshot.facts[0]
        for day_value, amount in (("2026-11-11", "7"), ("2026-11-11", "7"), ("2026-11-12", "8"), ("2026-11-12", "9")):
            self.snapshot.facts.append({**first, "reporting_date": day_value, "sales": Decimal(amount)})
        rule = {"field": sales, "op": "gte", "value": "13", "enabled": True}
        query = {**self.d, "fields": [day, sales], "filters": [rule],
                 "order": [{"field": sales, "direction": "desc"}]}
        self.assertEqual(self.snapshot.preview(query)["rows"], [["2026-11-09", "14.20"]])
        output = {**rule, "scope": "output"}
        query["filters"] = [output]
        result = self.snapshot.preview(query, offset=1, limit=1)
        self.assertEqual(result["total"], 2)
        self.assertEqual(result["rows"], [["2026-11-11", "14"]])
        self.assertEqual(self.snapshot.preview({**query, "mode": "detail"})["rows"], [["2026-11-09", "14.20"]])
        self.assertEqual(self.snapshot.preview({**query, "aggregations": {sales: "avg"}})["rows"], [])
        with_input_filter = {**query, "filters": [output, {**rule, "field": cases, "value": "1"}]}
        self.assertEqual(self.snapshot.preview(with_input_filter)["rows"], [
            ["2026-11-12", "17"], ["2026-11-09", "14.20"], ["2026-11-11", "14"]])
        store = ReportStore(self.reports)
        saved = store.save({"name": "Output filter", "definition": query})
        self.assertEqual(store.get(saved["id"])["definition"]["filters"], [output])

    def test_output_filters_require_a_numeric_output_column(self):
        state, sales = "customer.shippingstate", "sales.sales"
        rule = {"field": sales, "op": "gte", "value": "13", "enabled": True, "scope": "output"}
        query = {**self.d, "fields": [state, sales], "filters": [rule]}
        for invalid in (
            {**query, "fields": [state]},
            {**query, "aggregations": {sales: "none"}},
            {**query, "filters": [{**rule, "field": state, "op": "eq", "value": "MN"}]},
            {**query, "filters": [{**rule, "scope": "both"}]},
        ):
            with self.subTest(query=invalid), self.assertRaises(InvalidDefinition):
                self.snapshot.preview(invalid)

    def test_typed_filters(self):
        for field, op, value, expected in [
            ("product.packaging","blank","",1), ("product.productdesc","contains","pPl",3),
            ("sales.reporting_date","lte","2026-11-09",2), ("product.productnumber","eq","00003",2),
        ]:
            rule = {"field": field, "op": op, "value": value, "enabled": True}
            self.assertEqual(self.snapshot.preview({**self.d,"mode":"detail","filters":[rule]})["total"], expected)
        for field, op, value in [("unknown","eq","1"), ("sales.sales","gte","nan"),
                                 ("sales.reporting_date","lte","2026-13-02"), ("sales.sales","contains","1"),
                                 ("sales.sales","not_contains","1"), ("sales.sales","neq","nan")]:
            with self.assertRaises(InvalidDefinition):
                self.snapshot.preview({**self.d,"filters":[{"field":field,"op":op,"value":value,"enabled":True}]})

    def test_comparison_boundaries_and_literal_text_patterns(self):
        sales, day, city = "sales.sales", "sales.reporting_date", "customer.shippingcity"
        for field, op, value, expected in [
            (sales, "gt", "-2.100", 1), (sales, "gte", "-2.100", 2),
            (sales, "lt", "14.2", 1), (sales, "lte", "14.2", 2),
            (day, "gt", "2026-11-09", 1), (day, "gte", "2026-11-09", 3),
            (day, "lt", "2026-11-10", 2), (day, "lte", "2026-11-10", 3),
            (city, "starts_with", "du", 2), (city, "ends_with", "TH", 2),
            (city, "starts_with", "ulu", 0), (city, "ends_with", "ulu", 0),
            (city, "starts_with", "D*", 0), (city, "ends_with", "%th", 0),
        ]:
            with self.subTest(field=field, op=op, value=value):
                rule = {"field": field, "op": op, "value": value, "enabled": True}
                definition = {**self.d, "mode": "detail", "fields": [field], "filters": [rule]}
                self.assertEqual(self.snapshot.preview(definition)["total"], expected)
                if field == city and expected:
                    rule["caseSensitive"] = True
                    self.assertEqual(self.snapshot.preview(definition)["total"], 0)
        for field, op, value in [(city, "gt", "A"), (sales, "ends_with", "1"),
                                 (day, "starts_with", "2026"), (day, "lt", ["2026-11-09"])]:
            with self.subTest(field=field, op=op), self.assertRaises(InvalidDefinition):
                self.snapshot.preview({**self.d, "filters": [{"field": field, "op": op, "value": value, "enabled": True}]})

    def test_legacy_scalar_equality_opens_as_one_selection(self):
        rules = [{"field": "customer.shippingcity", "op": "eq", "value": "Duluth", "caseSensitive": True, "enabled": True},
                 {"field": "sales.sales", "op": "neq", "value": "-2.10", "scope": "output", "enabled": True}]
        original = {**self.d, "filters": rules}
        editable = self.snapshot.editable_definition(original)
        self.assertEqual(editable["filters"], [{**rules[0], "op": "in", "value": ["Duluth"]},
                                               {**rules[1], "value": ["-2.10"]}])
        self.assertEqual(original["filters"][0]["op"], "eq")
        self.assertEqual(self.snapshot.preview(original), self.snapshot.preview(editable))

    def test_many_filters_on_one_field_save_reopen_and_run(self):
        sales = "sales.sales"
        rules = [{"field": sales, "op": "gt", "value": str(i), "enabled": True} for i in range(-300, -3)]
        rules.extend([{"field": sales, "op": "lt", "value": "10", "enabled": True},
                      {"field": sales, "op": "blank", "value": "", "enabled": False}])
        definition = {**self.d, "fields": [sales], "filters": rules}
        self.assertGreater(len(json.dumps(definition)), 16384)
        client = self.client()
        self.sign_in(client)
        opts = {"base_url": ORIGIN, "headers": {"Origin": ORIGIN}}
        self.assertEqual(client.post("/api/preview", json=definition, **opts).json["rows"], [["-2.10"]])
        saved = client.post("/api/reports", json={"name": "Range", "definition": definition}, **opts)
        self.assertEqual(saved.status_code, 201)
        route = "/api/reports/" + saved.json["id"]
        self.assertEqual(client.get(route, **opts).json["definition"]["filters"], rules)
        self.assertEqual(client.get(route+"/results?revision=1", **opts).json["rows"], [["-2.10"]])
        rules[-2]["enabled"] = False
        updated = client.put(route, json={"name": "Range", "revision": 1, "definition": definition}, **opts)
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(client.get(route+"/results?revision=2", **opts).json["rows"], [["12.10"]])

    def test_output_value_choices_use_all_group_results_and_other_filters(self):
        day, sales = "sales.reporting_date", "sales.sales"
        first = self.snapshot.facts[0]
        self.snapshot.facts = [{**first, "reporting_date": (date(2025, 1, 1)+timedelta(days=i)).isoformat(),
                                "sales": Decimal(i)+Decimal("0.25")} for i in range(65) for _ in range(2)]
        definition = {**self.d, "fields": [day, sales], "order": [{"field": sales, "direction": "desc"}]}
        payload = {"field": sales, "outputDefinition": definition}
        self.assertEqual(self.snapshot.choices({**payload, "offset": 60}),
                         {"total": 65, "values": [f"{2*i}.50" for i in range(60, 65)]})
        definition["filters"] = [{"field": sales, "op": "gte", "value": "2.25", "enabled": True},
                                 {"field": sales, "op": "lt", "value": "9", "scope": "output", "enabled": True}]
        self.assertEqual(self.snapshot.choices(payload), {"total": 3, "values": ["4.50", "6.50", "8.50"]})
        definition["aggregations"] = {sales: "avg"}
        self.assertEqual(self.snapshot.choices({**payload, "query": "8.2"}), {"total": 1, "values": ["8.25"]})
        with self.assertRaises(InvalidDefinition):
            self.snapshot.choices({**payload, "field": day})

    def test_local_boundaries(self):
        client = self.client()
        self.assertEqual(client.post("/api/values", base_url=ORIGIN, headers={"Origin":ORIGIN},
                                     json={"field":"customer.customer","query":""}).status_code,401)
        self.assertEqual(client.get("/api/catalog", base_url=ORIGIN).status_code, 401)
        login = self.sign_in(client)
        self.assertEqual(login.status_code, 200)
        self.assertIn("HttpOnly", login.headers["Set-Cookie"])
        self.assertIn("SameSite=Strict", login.headers["Set-Cookie"])
        self.assertIn("Secure", login.headers["Set-Cookie"])
        self.assertEqual(client.get("/api/catalog", base_url=ORIGIN).status_code, 200)
        self.assertEqual(client.get("/api/catalog", base_url=ORIGIN, headers={"Sec-Fetch-Site": "cross-site"}).status_code, 403)
        self.assertEqual(client.post("/api/preview", base_url=ORIGIN, json=self.d).status_code, 403)
        self.assertEqual(client.post("/api/preview", base_url=ORIGIN, json=self.d, headers={"Origin": ORIGIN}).status_code, 200)
        for path in ("/assets/fact_sales.csv", "/csv/fact_sales.csv", "/access.key", "/reports/"):
            self.assertEqual(client.get(path, base_url=ORIGIN).status_code, 404)
        self.assertNotEqual(client.get("/api/catalog", base_url="http://example.invalid").status_code, 200)
        alternate = "http://127.0.0.1:8785" if not ORIGIN.endswith(":8785") else "http://127.0.0.1:8786"
        separate = make_app(self.snapshot, ReportStore(self.reports), self.path, self.key, alternate).test_client()
        cookie_name, cookie_value = login.headers["Set-Cookie"].split(";", 1)[0].split("=", 1)
        separate.set_cookie(cookie_name, cookie_value, domain="127.0.0.1", path="/api")
        self.assertEqual(separate.get("/api/catalog", base_url=alternate).status_code, 401)

    def test_save_reopen_update_and_stale_revision(self):
        client = self.client()
        self.sign_in(client)
        options = {"base_url": ORIGIN, "headers": {"Origin": ORIGIN}}
        response = client.post("/api/reports", json={"name": "Fixture", "definition": self.d}, **options)
        self.assertEqual(response.status_code, 201)
        record = response.get_json()
        self.assertNotIn("rows", record)
        route = "/api/reports/" + record["id"]
        reopened = self.client()
        self.sign_in(reopened)
        self.assertEqual(reopened.get(route, base_url=ORIGIN).get_json()["definition"], self.d)
        update = {"name": "Revised", "definition": {**self.d, "mode": "detail"}, "revision": 1}
        self.assertEqual(reopened.put(route, json=update, **options).get_json()["revision"], 2)
        self.assertEqual(client.put(route, json=update, **options).status_code, 409)
        self.assertEqual(reopened.get("/api/reports", base_url=ORIGIN).get_json()["reports"][0]["name"], "Revised")

    def test_value_picker_and_custom_values(self):
        self.assertEqual(self.snapshot.choices({"field":"product.productnumber","query":"003"})["values"], ["00003"])
        self.assertEqual(self.snapshot.choices({"field":"product.productdesc","query":"PP","offset":1}), {"total":1,"values":[]})
        rule={"field":"customer.shippingstate","op":"in","value":["mn","NEW"],"enabled":True}
        d={**self.d,"filters":[rule],"mode":"detail"}
        self.assertEqual(self.snapshot.preview(d)["total"],2)
        rule["value"].append("~NO")
        self.assertEqual(self.snapshot.preview(d)["total"],3)
        rule.update(field="sales.sales",value=["-2.1","999"])
        self.assertEqual(self.snapshot.preview(d)["total"],1)
        rule["value"]=[]
        with self.assertRaises(InvalidDefinition):
            self.snapshot.preview(d)

    def test_order_after_aggregation_and_before_preview_limit(self):
        order=[{"field":"product.productnumber","direction":"desc"},{"field":"sales.sales","direction":"asc"}]
        d={**self.d,"order":order}
        self.assertEqual([r[1] for r in self.snapshot.preview(d)["rows"]],["00005","00003"])
        self.snapshot.facts=self.snapshot.facts*30
        result=self.snapshot.preview({**d,"mode":"detail"})
        self.assertEqual(result["total"],90)
        self.assertEqual(len(result["rows"]),50)
        self.assertEqual(result["rows"][29][1],"00005")
        self.assertEqual(result["rows"][30][2],"-2.10")
        with self.assertRaises(InvalidDefinition):
            self.snapshot.preview({**d,"fields":["sales.sales"]})

    def test_legacy_field_sequence_supplies_initial_priority(self):
        state, product = self.d["fields"][:2]
        # A legacy definition can list its sort keys in a different order.
        keys = [{"field": product, "direction": "desc"}, {"field": state, "direction": "asc"}]
        for mode in ("detail", "summary"):
            d = {**self.d, "mode":mode, "order":keys}
            self.assertEqual(self.snapshot.preview(d)["rows"][0][0], "MN")
            d["fields"] = [product, state]
            self.assertEqual(self.snapshot.preview(d)["rows"][0][0], "00005")
            d["order"] = [{**keys[0], "enabled":False}, keys[1]]
            self.assertEqual(self.snapshot.preview(d)["rows"][0][0], "00003")
        saved = ReportStore(self.reports).save({"name":"Field switches","definition":d})
        self.assertIn({**keys[0],"enabled":False},saved["definition"]["order"])
        with self.assertRaises(InvalidDefinition):
            self.snapshot.preview({**d,"order":[{**keys[0],"enabled":0}]})

    def test_explicit_precedence_is_independent_of_projection(self):
        state, product = self.d["fields"][:2]
        state_sort = {"field":state,"direction":"asc","priority":1}
        product_sort = {"field":product,"direction":"desc","priority":2}
        for mode in ("summary","detail"):
            def pairs(fields, order):
                result = self.snapshot.preview({**self.d,"fields":fields,"order":order,"mode":mode})
                self.assertEqual(result["fields"],fields)
                return [(row[fields.index(state)],row[fields.index(product)]) for row in result["rows"]]
            order = [product_sort, state_sort]
            original = pairs([state,product], order)
            self.assertEqual(original[0], ("MN","00003"))
            self.assertEqual(pairs([product,state], order), original)
            swapped = [{**state_sort,"priority":2}, {**product_sort,"priority":1}]
            self.assertEqual(pairs([state,product],swapped)[0], ("~NO","00005"))

    def test_invalid_precedence(self):
        state, product = self.d["fields"][:2]
        first = {"field":state,"direction":"asc","priority":1}
        second = {"field":product,"direction":"asc"}
        for extra in ({"priority":1},{"priority":3},{"priority":False},{"priority":"2"},{},{"enabled":False,"priority":2}):
            with self.subTest(extra=extra), self.assertRaises(InvalidDefinition):
                self.snapshot.preview({**self.d,"order":[first,{**second,**extra}]})

    def test_all_sorts_off_uses_source_order(self):
        self.snapshot.facts.reverse()
        for mode in ("summary", "detail"):
            d = {**self.d, "mode":mode, "order":[{"field":"sales.sales","direction":"desc","enabled":False}]}
            self.assertEqual(self.snapshot.preview(d)["rows"][0][0], "~NO")

    def test_name_collision_confirmation(self):
        client=self.client(); self.sign_in(client)
        opts={"base_url":ORIGIN,"headers":{"Origin":ORIGIN}}
        def create(name):
            return client.post("/api/reports",json={"name":name,"definition":self.d},**opts).get_json()
        a,b=create("Original"),create("Target")
        payload={"name":" target ","definition":{**self.d,"mode":"detail"}}
        conflict=client.post("/api/reports",json=payload,**opts)
        self.assertEqual(conflict.status_code,409)
        self.assertEqual(conflict.get_json()["overwriteTarget"]["id"],b["id"])
        route="/api/reports/"+a["id"]
        payload["revision"]=a["revision"]
        self.assertEqual(client.put(route,json=payload,**opts).status_code,409)
        self.assertEqual(client.get("/api/reports/"+b["id"],base_url=ORIGIN).get_json()["definition"],self.d)
        payload["overwrite"]={"id":b["id"],"revision":b["revision"]}
        replaced=client.put(route,json=payload,**opts).get_json()
        self.assertEqual((replaced["id"],replaced["revision"]),(b["id"],2))
        self.assertEqual(client.get(route,base_url=ORIGIN).get_json(),a)
        self.assertEqual(client.put(route,json=payload,**opts).status_code,409)


    def test_folder_membership_trash_and_restore(self):
        c = self.client()
        opts = {"base_url": ORIGIN, "headers": {"Origin": ORIGIN}}
        self.assertEqual(c.get("/api/library", base_url=ORIGIN).status_code, 401)
        self.sign_in(c)
        def folder(name, parent=None):
            return c.post("/api/folders", json={"name": name, "parentId": parent}, **opts)
        team = folder("Sales").get_json()
        team_url = "/api/folders/" + team["id"]
        zone = folder("North", team["id"]).get_json()
        self.assertEqual(folder(" SALES ").status_code, 409)
        self.assertEqual(c.patch(team_url, json={"name":"Sales","parentId":zone["id"],"revision":1}, **opts).status_code, 400)
        self.assertEqual(folder("North").status_code, 201)
        self.assertEqual(c.delete(team_url, json={"revision":1}, **opts).status_code, 409)
        rep = c.post("/api/reports", json={"name":"Weekly","definition":self.d}, **opts).get_json()
        url = "/api/reports/" + rep["id"]
        # Simulate a definition written before folder membership was introduced.
        path = self.reports / (rep["id"] + ".json")
        rep.pop("folderId")
        path.write_text(json.dumps(rep), encoding="utf-8")
        self.assertEqual(c.get("/api/library", **opts).get_json()["reports"][0]["name"], "Weekly")
        self.assertEqual(c.patch(url, json={"revision":1,"folderId":"missing"}, **opts).status_code, 409)
        moved = c.patch(url, json={"revision":1,"folderId":zone["id"]}, **opts).get_json()
        self.assertEqual(moved["folderId"], zone["id"])
        self.assertEqual(c.delete(url, json={"revision":1}, **opts).status_code, 409)
        self.assertEqual(c.delete("/api/folders/"+zone["id"], json={"revision":2}, **opts).status_code, 409)
        self.assertEqual(c.delete(url, json={"revision":2}, base_url=ORIGIN).status_code, 403)
        self.assertEqual(c.delete(url, json={"revision":2}, **opts).status_code, 200)
        for suffix in ("", "/results?revision=3"):
            self.assertEqual(c.get(url+suffix, **opts).status_code, 404)
        self.assertEqual(c.get("/api/reports", **opts).get_json()["reports"], [])
        self.assertEqual(c.delete("/api/folders/"+zone["id"], json={"revision":1}, **opts).status_code, 200)
        other = c.post("/api/reports", json={"name":"Weekly","definition":self.d}, **opts).get_json()
        restored = c.post(url + "/restore", json={"revision":4}, **opts).get_json()
        self.assertEqual((restored["id"],restored["name"],restored["folderId"]), (rep["id"],"Weekly (restored)",team["id"]))
        self.assertNotEqual(restored["id"], other["id"])
        self.assertEqual(self.client().get(url, **opts).status_code, 401)
        self.assertEqual(ReportStore(self.reports).get(rep["id"])["definition"], self.d)

    def test_permanent_delete_only_current_trashed_report(self):
        client = self.client()
        self.sign_in(client)
        options = {"base_url": ORIGIN, "headers": {"Origin": ORIGIN}}
        report = client.post("/api/reports", json={"name": "Disposable", "definition": self.d}, **options).get_json()
        retained = client.post("/api/reports", json={"name": "Keep", "definition": self.d}, **options).get_json()
        report_id = report["id"]
        report_url = "/api/reports/" + report_id
        purge_url = "/api/trash/" + report_id
        saved_file = self.reports / (report_id + ".json")

        self.assertEqual(client.delete(purge_url, json={"revision": 1}, **options).status_code, 409)
        trashed = client.delete(report_url, json={"revision": 1}, **options).get_json()
        self.assertEqual(self.client().delete(purge_url, json={"revision": 2}, **options).status_code, 401)
        self.assertEqual(client.delete(purge_url, json={"revision": 2}, base_url=ORIGIN).status_code, 403)
        self.assertEqual(client.delete(purge_url, json={"revision": 1}, **options).status_code, 409)
        self.assertTrue(saved_file.is_file())

        restored = client.post(report_url + "/restore", json={"revision": trashed["revision"]}, **options).get_json()
        self.assertEqual(client.delete(purge_url, json={"revision": trashed["revision"]}, **options).status_code, 409)
        self.assertEqual(client.delete(purge_url, json={"revision": restored["revision"]}, **options).status_code, 409)
        trashed = client.delete(report_url, json={"revision": restored["revision"]}, **options).get_json()
        purge = {"revision": trashed["revision"]}
        response = client.delete(purge_url, json=purge, **options)
        self.assertEqual((response.status_code, response.get_json()), (200, {"ok": True}))
        self.assertFalse(saved_file.exists())
        self.assertEqual(client.delete(purge_url, json=purge, **options).status_code, 404)
        self.assertEqual(client.post(report_url + "/restore", json=purge, **options).status_code, 404)
        self.assertEqual([entry["id"] for entry in ReportStore(self.reports).library()["reports"]], [retained["id"]])

    def test_delete_populated_folder(self):
        store = ReportStore(self.reports)
        parent = store.change_folder("create", {"name":"Sales","parentId":None})
        child = store.change_folder("create", {"name":"West","parentId":parent["id"]})
        report = store.save({"name":"Weekly","definition":self.d,"folderId":parent["id"]})
        moved_at = datetime.fromisoformat(report["updated"]) + timedelta(days=1)
        with patch("report_builder.library_store.datetime") as clock:
            clock.now.return_value = moved_at
            store.change_folder("delete", {"revision":1}, parent["id"])
        self.assertEqual(store.library()["folders"], [{**child,"parentId":None,"revision":2}])
        saved = store.get(report["id"])
        self.assertIsNone(saved["folderId"])
        self.assertEqual(saved["definition"], self.d)
        self.assertEqual(saved["revision"], report["revision"] + 1)
        self.assertEqual(saved["updated"], moved_at.isoformat())

    def test_overwrite_retains_target_folder(self):
        store = ReportStore(self.reports)
        folder = store.change_folder("create", {"name":"Sales","parentId":None})
        target = store.save({"name":"Revenue","definition":self.d,"folderId":folder["id"]})
        rewritten = store.save({"name":"Revenue","definition":self.d,"folderId":None,
                                "overwrite":{"id":target["id"],"revision":1}})
        self.assertEqual((rewritten["id"],rewritten["folderId"]),(target["id"],folder["id"]))

    def test_saved_result_pages_respect_filters_order_and_revision(self):
        first = self.snapshot.facts[0]
        self.snapshot.facts = [{**first,"reporting_date":(date(2025,1,1)+timedelta(days=i)).isoformat(),
                                "sales":Decimal(i)} for i in range(121)]
        client = self.client()
        self.sign_in(client)
        opts = {"base_url":ORIGIN,"headers":{"Origin":ORIGIN}}
        for mode in ("summary","detail"):
            for filtered in (False,True):
                for sorted_rows in (False,True):
                    with self.subTest(mode=mode,filtered=filtered,sorted_rows=sorted_rows):
                        d = {**self.d,"mode":mode,"fields":["sales.reporting_date","sales.sales"]}
                        if filtered:
                            d["filters"] = [{"field":"sales.sales","op":"gte","value":"7","enabled":True}]
                        if sorted_rows:
                            d["order"] = [{"field":"sales.sales","direction":"desc","enabled":True}]
                        name = f"{mode}-{filtered}-{sorted_rows}"
                        report = client.post("/api/reports", json={"name":name,"definition":d}, **opts).get_json()
                        route = "/api/reports/" + report["id"] + "/results"
                        expected = list(range(7 if filtered else 0,121))
                        if sorted_rows:
                            expected.reverse()
                        found = []
                        for offset in (0,50,100,150):
                            page = client.get(route, query_string={"offset":offset,"revision":1}, **opts).get_json()
                            self.assertEqual(page["total"], len(expected))
                            found.extend(int(row[1]) for row in page["rows"])
                        self.assertEqual(found, expected)
                        self.assertEqual(client.get(route+"?revision=2", **opts).status_code, 409)
                        self.assertEqual(client.get(route+"?revision=1&offset=-1", **opts).status_code, 400)


if __name__ == "__main__":
    unittest.main()
