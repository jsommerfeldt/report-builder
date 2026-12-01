"""Integration tests against an explicitly supplied disposable PostgreSQL database."""

import copy
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
import os
from pathlib import Path
from secrets import token_hex
from tempfile import TemporaryDirectory
from time import monotonic, sleep
import unittest
from uuid import uuid4
from unittest.mock import patch

DSN = os.environ.get("REPORT_BUILDER_TEST_POSTGRES_DSN")
if not DSN:
    raise unittest.SkipTest("Set REPORT_BUILDER_TEST_POSTGRES_DSN for PostgreSQL integration tests.")

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
from itsdangerous import URLSafeTimedSerializer

from server import make_app
from report_builder.csv_snapshot import CsvSnapshot
from report_builder.paths import BUNDLED_SNAPSHOT, ORIGIN
from report_builder.dataset_definition import InvalidDefinition, ModelChanged, ModelUnavailable
from report_builder.postgres.catalog import CatalogError, build_catalog, read_transaction, special_token
from report_builder.postgres.custom_sql import custom_expression
from report_builder.postgres.query import Query
from report_builder.postgres.source import DEFAULT_CONFIG, PostgresSources
from report_builder.library_store import ReportStore


REFERENCE = """
CREATE TABLE dim_companies (company_key smallint PRIMARY KEY, company text);
CREATE TABLE dim_time (time_key smallint PRIMARY KEY, date date NOT NULL, year smallint, monthname text, fiscalweek smallint);
CREATE TABLE dim_customers (customer_key int PRIMARY KEY, customer text, customername text,
    shippingcity text, shippingstate text, customercompany text, customerregiondescription text,
    shippingzip text, salesparentcustomername text);
CREATE TABLE dim_products (product_key int PRIMARY KEY, productnumber text, productdesc text, packaging text,
    productcompany text, departmentdescription text, commoditydescription text, classdescription text);
CREATE TABLE dim_customer_produce_categories (
    customer_key int REFERENCES dim_customers, producecategory text, producecategorydescription text,
    inactive char(1), PRIMARY KEY(customer_key, producecategory));
CREATE TABLE dim_it (it_key int PRIMARY KEY, transactionreference text, transactionline text, salesorder text);
CREATE TABLE dim_warehouses (warehouse_key smallint PRIMARY KEY, warehouse text, warehousedesc text, warehousecompany text);
CREATE TABLE dim_trips (trip_key int PRIMARY KEY, tripnumber text, tripdescription text, dispatchdatetime timestamp);
CREATE TABLE dim_po (po_key int PRIMARY KEY, purchaseorder text, purchaseorderline text, purchaseorderstatus text);
CREATE TABLE fact_sales (
    time_key smallint REFERENCES dim_time, company_key smallint NOT NULL, it_key int REFERENCES dim_it, lot_key int,
    customer_key int REFERENCES dim_customers, shiptocustomer_key int REFERENCES dim_customers,
    product_key int REFERENCES dim_products, warehouse_key smallint REFERENCES dim_warehouses,
    trip_key int NOT NULL REFERENCES dim_trips, trip2_key int NOT NULL REFERENCES dim_trips,
    shipdate_key smallint REFERENCES dim_time, actualshipdate_key smallint REFERENCES dim_time,
    deliverydate_key smallint REFERENCES dim_time, headercreatedate_key smallint REFERENCES dim_time,
    linecreatedate_key smallint REFERENCES dim_time, sales double precision, creditsales double precision, shipquantitycseq double precision,
    actualcost double precision, orderquantitycseq double precision, drayage double precision,
    PRIMARY KEY (time_key, company_key, it_key, lot_key));
CREATE TABLE fact_purchasing (
    order_date_key smallint REFERENCES dim_time, company_key smallint, po_key int REFERENCES dim_po,
    product_key int REFERENCES dim_products, warehouse_key smallint REFERENCES dim_warehouses,
    receive_date_key smallint REFERENCES dim_time, expected_date_key smallint REFERENCES dim_time,
    create_date_key smallint REFERENCES dim_time, orderquantity double precision, receivequantity double precision, productcost numeric,
    PRIMARY KEY (order_date_key, company_key, po_key));
"""

SAMPLE = """
INSERT INTO dim_companies VALUES (1,'0001'), (30,'0030');
INSERT INTO dim_time VALUES
  (-1,'9999-12-31',9999,'December',53), (1,'2026-11-09',2026,'November',45),
  (2,'2026-11-10',2026,'November',46), (3,'2026-11-11',2026,'November',47), (4,'2026-12-01',2026,'December',50);
INSERT INTO dim_customers (customer_key, customername, shippingstate, shippingzip)
  VALUES (1,'Fruit & More','MN','00501'), (2,'Metro Market','WI','01001'), (3,'A% Store',NULL,'00001'),
    (4,'Unreferenced customer','IA','50301');
INSERT INTO dim_products (product_key, productnumber, productdesc) VALUES (1,'00010','Apples');
INSERT INTO dim_customer_produce_categories VALUES
  (1,'A','Fruit','N'), (1,'B','Fresh','N'), (1,'C','Fresh','N'), (2,'A','Fruit','N');
INSERT INTO dim_it VALUES (7,'000007','01','0312'), (8,'000008','02','0313'), (9,'000009','01','0314');
INSERT INTO dim_warehouses VALUES (1,'01','Main','0001');
INSERT INTO dim_trips VALUES
  (1,'0007','Route 7','2026-11-10T01:00:00'), (5,'~NONE','~NONE',NULL), (6,'~ERROR','ERROR - MISSING DATA',NULL);
INSERT INTO dim_po VALUES (1,'00012','01','Open'), (2,'00013','02','Closed');
INSERT INTO fact_sales VALUES
  (1,30,7,1,1,2,1,1,5,6,2,3,-1,1,1,100,-10,2,70.75,2.5,3.75),
  (1,1,8,1,2,1,1,1,1,5,2,3,3,1,1,50,0,1,32.5,1.25,0),
  (1,30,7,2,1,2,1,1,6,1,-1,2,3,1,1,25,-5,1,NULL,1.5,NULL),
  (4,30,9,1,3,1,1,1,1,1,4,4,4,4,4,999,0,1,555.125,1.5,10);
INSERT INTO fact_purchasing VALUES (1,1,1,1,1,3,2,1,10,8,12.30), (1,1,2,1,1,-1,3,1,7,0,8.00);
"""

FIXTURE_RANGE = {"from": "2026-11-09", "through": "2026-12-01"}


def measure(field, aggregation="sum"):
    return {"left": {"field": field, "aggregation": aggregation}, "format": "quantity", "name": "Total"}


def filter_rule(field, op, value, **extra):
    return {"field": field, "op": op, "value": value, "enabled": True, **extra}


class ModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.profile = TemporaryDirectory()
        cls.addClassCleanup(cls.profile.cleanup)
        cls.profile_path = Path(cls.profile.name)
        cls.schema = "builder_" + uuid4().hex
        cls.reader = "reader_" + uuid4().hex
        password = token_hex(24)
        cls.reader_dsn = make_conninfo(DSN, user=cls.reader, password=password)
        cls.config = json.loads(DEFAULT_CONFIG.read_text(encoding="utf-8"))
        for table in cls.config["tables"].values():
            table["schema"] = cls.schema
        cls.config_path = cls.profile_path / "models.json"
        cls.config_path.write_text(json.dumps(cls.config), encoding="utf-8")
        with psycopg.connect(DSN) as connection:
            connection.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(cls.schema)))
            connection.execute(sql.SQL("SET LOCAL search_path TO {}, pg_catalog").format(sql.Identifier(cls.schema)))
            connection.execute(REFERENCE)
            connection.execute(SAMPLE)
            connection.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(
                sql.Identifier(cls.reader), sql.Literal(password)))
            connection.execute(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(
                sql.Identifier(cls.schema), sql.Identifier(cls.reader)))
            connection.execute(sql.SQL("GRANT SELECT ON ALL TABLES IN SCHEMA {} TO {}").format(
                sql.Identifier(cls.schema), sql.Identifier(cls.reader)))
        cls.addClassCleanup(cls.drop)
        cls.source = PostgresSources(cls.reader_dsn, cls.profile_path, CsvSnapshot(BUNDLED_SNAPSHOT))
        cls.addClassCleanup(cls.source.close)
        cls.published = cls.source.sync(cls.config_path)

    @classmethod
    def drop(cls):
        with psycopg.connect(DSN) as connection:
            connection.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(cls.schema)))
            connection.execute(sql.SQL("DROP ROLE {}").format(sql.Identifier(cls.reader)))

    def definition(self, model, fields, **extra):
        return {**self.source.catalog(model)["starter"], "fields": fields, **extra}

    def preview(self, definition, **options):
        return self.source.preview(definition, **{"exact_total": True, **options})

    def test_catalog_and_orders(self):
        inventory = [table for table in self.published["tables"].values() if not table.get("internal")]
        self.assertEqual(len(inventory), 10)
        self.assertEqual(sum(len(t["foreignKeys"]) for t in inventory), 21)
        sales = self.source.catalog("sales")
        self.assertEqual([item["id"] for item in sales["models"]], ["sales", "purchasing"])
        self.assertEqual(next(t for t in sales["tables"] if t["id"] == "sales")["columns"][0]["name"], "time_key")
        self.assertTrue(any(f["id"] == "ship_to_customer.shippingzip" and f["kind"] == "text" for f in sales["fields"]))
        self.assertEqual({f["id"]: f["outputLabel"] for f in sales["fields"]
                          if f["id"] in ("ship_date.date", "actual_ship_date.date")},
                         {"ship_date.date": "Ship Date", "actual_ship_date.date": "Actual Ship Date"})
        aliases = {field["id"]: field["aliasOf"] for field in sales["fields"] if "aliasOf" in field}
        self.assertEqual(aliases, {"sales.reporting_date": "reporting_date.date"})
        fields = {field["id"]: field for field in sales["fields"]}
        self.assertEqual(fields["actual_ship_date.date"]["sqlReference"], '"actual_ship_date"."date"')
        self.assertEqual(fields["trip.dispatchdatetime"]["sqlReference"], '"trip"."dispatchdatetime"')
        for field in fields.values():
            if reference := field.get("sqlReference"):
                with self.subTest(reference=reference):
                    _, _, bindings = custom_expression(self.published, self.published["models"]["sales"], reference)
                    self.assertEqual(bindings, {field["id"]})
        self.assertEqual(fields["sales.reporting_date"]["role"], "reporting_date")
        roles = {role["id"]: role for role in sales["relationships"]}
        for category, customer, key in (("customer_category", "customer", "customer_key"),
                                        ("ship_to_category", "ship_to_customer", "shiptocustomer_key")):
            self.assertEqual(fields[f"{category}.producecategory"]["role"], category)
            self.assertNotIn("sqlReference", fields[f"{category}.producecategory"])
            self.assertEqual(roles[category]["fromRole"], customer)
            self.assertEqual(roles[category]["pairs"], [["customer_key", "customer_key"]])
            self.assertEqual(roles[customer]["pairs"], [[key, "customer_key"]])
        for role in ("reporting_date", "ship_date", "actual_ship_date", "delivery_date"):
            self.assertEqual(sales["entityIcons"][role], "date")
        self.assertEqual(sales["entityIcons"]["ship_to_customer"], "customer")
        self.assertEqual(sales["entityIcons"]["second_trip"], "trip")
        self.assertNotIn("company_lookup", {t["id"] for t in sales["tables"]})
        sales_metrics = {
            "sales.actualcost": ("Actual Cost", "currency"),
            "sales.orderquantitycseq": ("Ordered Case Equivalents", "quantity"),
            "sales.drayage": ("Drayage", "currency"),
        }
        self.assertEqual({f["id"]: (f["label"], f["kind"]) for f in sales["fields"] if f["id"] in sales_metrics},
                         sales_metrics)
        details = self.definition("sales", list(sales_metrics), mode="detail")
        self.assertEqual(self.preview(details)["rows"], [
            ["32.5", "1.25", "0"], ["70.75", "2.5", "3.75"],
            [None, "1.5", None], ["555.125", "1.5", "10"],
        ])
        report = self.definition("purchasing", ["purchase_order.ponumber", "receive_date.date", "measure.qty"],
                                 measures={"measure.qty": measure("purchasing.orderquantity")})
        self.assertEqual(self.preview(report)["rows"], [["00012", "2026-11-11", "10"], ["00013", special_token(-1), "7"]])
        cost = {**report, "measures": {"measure.qty": measure("purchasing.productcost")}}
        with self.assertRaisesRegex(InvalidDefinition, "aggregation"):
            self.preview(cost)

    def test_native_preview_runs_read_only_with_a_forty_five_second_statement_timeout(self):
        self.assertEqual(self.source.catalog("sales")["previewTimeoutSeconds"], 45)
        preview = Query.preview

        def check_settings(query, connection, *args, **options):
            self.assertEqual(connection.execute("SHOW transaction_read_only").fetchone(), ("on",))
            self.assertEqual(connection.execute("SHOW statement_timeout").fetchone(), ("45s",))
            return preview(query, connection, *args, **options)

        with patch.object(Query, "preview", check_settings):
            self.assertEqual(self.preview(self.definition("sales", ["reporting_date.date"]))["total"], 2)

    def test_role_choices_and_special_values(self):
        cols = ["customer.shippingzip", "ship_to_customer.shippingzip", "trip.tripnumber", "second_trip.tripnumber",
                "ship_date.date", "actual_ship_date.date", "delivery_date.fiscalweek"]
        definition = self.definition("sales", cols, mode="detail")
        data = self.preview(definition)
        self.assertEqual(data["rows"][1], ["00501", "01001", special_token(5), special_token(6), "2026-11-10", "2026-11-11", None])
        rows = self.preview({**definition, "filters": [filter_rule("ship_date.date", "gte", "2026-11-01")]})
        self.assertEqual(rows["total"], 3)
        rows = self.preview({**definition, "filters": [filter_rule("ship_date.date", "in", [special_token(-1)])]})
        self.assertEqual(rows["total"], 1)
        choices = self.source.choices({"source": "sales", "field": "second_trip.tripnumber",
                                       "query": "missing", "catalogRevision": definition["catalogRevision"], "dateRange": FIXTURE_RANGE})
        self.assertEqual(choices["values"], [special_token(6)])

    def test_membership_filters_and_totals(self):
        definitions = {"measure.total": measure("sales.sales")}
        category = "customer_category.producecategory"
        rule = filter_rule(category, "in", ["A", "B"])
        base = self.definition("sales", ["measure.total"], filters=[rule], measures=definitions)
        self.assertEqual(self.preview(base)["rows"], [["175"]])
        grouped = self.preview({**base, "fields": [category, "measure.total"]})
        self.assertEqual(grouped["rows"], [["A", "175"], ["B", "125"], ["C", "125"]])
        self.assertEqual(grouped["grandTotal"], {"measure.total": "175"})
        above = filter_rule("measure.total", "gte", "150", scope="output")
        filtered = {**base, "fields": [category, "measure.total"], "filters": [rule, above]}
        self.assertEqual(self.preview(filtered)["rows"], [["A", "175"]])
        self.assertEqual(self.preview(filtered)["grandTotal"], {"measure.total": "175"})
        hidden = self.preview({**filtered, "filters": [rule, {**above, "value": "180"}]})
        self.assertEqual(hidden["rows"], [])
        self.assertNotIn("grandTotal", hidden)
        desc = "customer_category.producecategorydescription"
        grouped = self.preview({**base, "fields": [desc, "measure.total"]})
        self.assertEqual(grouped["rows"], [["Fresh", "125"], ["Fruit", "175"]])
        self.assertEqual(self.preview({**base, "filters": [filter_rule(category, "neq", ["B"])]})["rows"], [["50"]])
        self.assertEqual(self.preview({**base, "filters": [filter_rule(category, "blank", "")]})["rows"], [["999"]])
        with self.assertRaisesRegex(InvalidDefinition, "one produce-category"):
            self.preview({**base, "fields": [category, "ship_to_category.producecategory", "measure.total"]})

    def test_output_filters_median_text_and_paging(self):
        formulas = {"measure.total": measure("sales.sales"), "measure.mid": measure("sales.sales", "median")}
        base = self.definition("sales", ["customer.shippingstate", "measure.total", "measure.mid"], measures=formulas,
                               filters=[filter_rule("sales.sales", "lt", "500"),
                                        filter_rule("measure.total", "gte", "80", scope="output")])
        self.assertEqual(self.preview(base)["rows"], [["MN", "125", "62.5000000000000000"]])
        base = self.definition("sales", ["customer.customername"], mode="detail")
        self.assertEqual(self.preview({**base, "filters": [
            filter_rule("customer.customername", "contains", "%")]})["rows"], [["A% Store"]])
        self.assertEqual(self.preview(base, offset=1, limit=1)["rows"], [["Fruit & More"]])
        self.assertEqual(self.preview(base, offset=80, limit=1)["total"], 4)
        empty = self.definition("sales", ["measure.total"], measures=formulas,
                                filters=[filter_rule("sales.sales", "lt", "0")])
        self.assertEqual(self.preview(empty)["rows"], [])

    def test_custom_sql_uses_published_columns_and_the_dataset_query(self):
        def formula(expression, format="quantity"):
            return self.source.validate_custom({**self.source.catalog("sales")["starter"],
                                                "name": "Custom field", "format": format, "expression": expression})

        key = "measure.custom"
        total = formula('SUM("sales"."sales") FILTER (WHERE sales < 500)')
        self.assertTrue(total["aggregate"])
        draft = self.definition("sales", ["customer.shippingstate", key], measures={key: total},
                                filters=[filter_rule(key, "gte", "80", scope="output")])
        saved = self.source.definition(draft)
        self.assertIn("sales.sales", saved["fieldBindings"])
        self.assertEqual(self.preview(saved)["rows"], [["MN", "125"]])

        row = formula('UPPER("customer"."customername") || \' 100%\'', format="text")
        self.assertFalse(row["aggregate"])
        draft = self.definition("sales", [key], mode="detail", measures={key: row},
                                filters=[filter_rule(key, "contains", "% STORE", scope="output")])
        self.assertEqual(self.preview(draft)["rows"], [["A% STORE 100%"]])
        for expression in ("SELECT 1", "1, 2", "version()", "time_key", "dim_time.date"):
            with self.subTest(expression=expression), self.assertRaises(InvalidDefinition):
                formula(expression)

    def test_preview_runtime_limit_and_on_demand_count(self):
        definition = self.definition("sales", ["reporting_date.date"])
        sample = self.preview(definition, exact_total=False, limit=1, now=datetime(2027, 1, 1))
        self.assertEqual(sample["rows"], [["2026-11-09"]])
        self.assertNotIn("dateRange", sample)
        self.assertNotIn("previewDate", self.source.catalog("sales"))
        self.assertTrue(sample["hasMore"])
        self.assertNotIn("total", sample)
        self.assertEqual(self.preview(definition, limit=1)["total"], 2)
        long = {"from": "2026-01-01", "through": "2026-12-31"}
        scoped = self.preview(definition, range_=long)
        self.assertEqual(scoped["dateRange"], long)
        self.assertEqual(scoped["total"], 2)
        with patch.object(self.source, "connection", side_effect=AssertionError("An invalid range opened a connection")):
            with self.assertRaisesRegex(InvalidDefinition, "start date"):
                self.source.preview(definition, range_={"from": long["through"], "through": long["from"]})
        def slow_preview(_query, connection, *_args, **_options):
            connection.execute("SELECT pg_sleep(5)")

        with patch("report_builder.postgres.source.PREVIEW_TIMEOUT_SECONDS", 1), patch.object(Query, "preview", slow_preview):
            with self.assertRaisesRegex(ModelUnavailable, r"^Timeout exceeded \(1s\)\.$"):
                self.preview(definition)
        self.assertEqual(self.preview(definition)["total"], 2)

    def test_filter_suggestions_use_the_dimension_without_fact_access(self):
        catalog = self.source.catalog("sales")
        fields = {field["id"]: field for field in catalog["fields"]}
        self.assertTrue(fields["customer.shippingstate"]["valueSuggestions"])
        self.assertTrue(fields["sales.company"]["valueSuggestions"])
        self.assertFalse(fields["sales.actualcost"]["valueSuggestions"])
        choices = {"source": "sales", "field": "customer.shippingstate", "query": "", "catalogRevision": catalog["revision"],
                   "dateRange": FIXTURE_RANGE, "filters": [filter_rule("sales.company", "in", ["0001"])]}
        lookup = Query.choices

        def inspect_lookup(query, connection, *args):
            self.assertEqual(connection.execute("SHOW statement_timeout").fetchone(), ("15s",))
            return lookup(query, connection, *args)

        fact = sql.Identifier(self.schema, "fact_sales")
        reader = sql.Identifier(self.reader)
        with psycopg.connect(DSN) as connection:
            connection.execute(sql.SQL("REVOKE SELECT ON {} FROM {}").format(fact, reader))
        try:
            with patch.object(Query, "choices", inspect_lookup):
                self.assertEqual(self.source.choices(choices), {"values": ["IA", "MN", "WI"], "hasMore": False})
                self.assertEqual(self.source.choices({**choices, "field": "sales.company"})["values"], ["0001", "0030"])
        finally:
            with psycopg.connect(DSN) as connection:
                connection.execute(sql.SQL("GRANT SELECT ON {} TO {}").format(fact, reader))
        with patch.object(self.source, "connection", side_effect=AssertionError("Fact lookups should not connect")):
            with self.assertRaisesRegex(InvalidDefinition, "fact columns"):
                self.source.choices({**choices, "field": "sales.actualcost"})

    def test_legacy_and_compatible_catalog_refresh(self):
        old = {"version": 1, "source": "sales", "mode": "summary", "fields": ["sales.sales"]}
        edit = self.source.editable_definition(old)
        self.assertEqual(edit["version"], 3)
        self.assertEqual({rule["field"] for rule in edit["filters"]}, {"sales.company", "sales.reporting_date"})
        self.assertEqual(self.source.preview(old)["rows"], [["125"]])
        raw = self.definition("sales", ["sales.sales"])
        saved = self.source.definition(raw)
        original = self.source.path.read_bytes()
        config = copy.deepcopy(self.config)
        config["tables"]["sales"]["fields"][0]["label"] = "Net Sales"
        path = self.profile_path / "refresh.json"
        path.write_text(json.dumps(config), encoding="utf-8")
        try:
            self.source.sync(path)
            self.assertEqual(self.preview(saved)["total"], 4)
            config["tables"]["sales"]["fields"].pop(0)
            path.write_text(json.dumps(config), encoding="utf-8")
            self.source.sync(path)
            with self.assertRaisesRegex(ModelChanged, "sales.sales"):
                self.preview(saved)
            self.assertEqual(self.preview(self.definition("purchasing", ["purchase_order.ponumber"]))["total"], 2)
            good = self.source.path.read_bytes()
            config["models"][0]["grain"].reverse()
            path.write_text(json.dumps(config), encoding="utf-8")
            with self.assertRaises(CatalogError):
                self.source.sync(path)
            self.assertEqual(self.source.path.read_bytes(), good)
        finally:
            self.source.path.write_bytes(original)

    def test_http_save_reopen_and_run(self):
        app = make_app(self.source, ReportStore(self.profile_path / "saved"), self.profile_path, "a" * 64)
        client = app.test_client()
        self.assertEqual(client.get("/api/catalog", base_url=ORIGIN).status_code, 401)
        token = URLSafeTimedSerializer("a" * 64, salt="pilot-launch-v1").dumps("open")
        headers = {"Origin": ORIGIN}
        self.assertEqual(client.post("/api/session", json={"token": token}, base_url=ORIGIN, headers=headers).status_code, 200)
        starter = client.get("/api/catalog?model=purchasing", base_url=ORIGIN).json["starter"]
        field = "purchase_order.ponumber"
        definition = {**starter, "fields": [field], "mode": "detail", "order": [{"field": field, "direction": "desc"}]}
        saved = client.post("/api/reports", json={"name": "Purchase orders", "definition": definition},
                            base_url=ORIGIN, headers=headers)
        self.assertEqual(saved.status_code, 201, saved.json)
        self.assertEqual(client.get(f"/api/reports/{saved.json['id']}", base_url=ORIGIN).json["definition"]["source"], "purchasing")
        result = client.get(f"/api/reports/{saved.json['id']}/results?revision=1&from=2026-11-09&through=2026-12-01", base_url=ORIGIN)
        self.assertEqual((result.json["modelId"], result.json["rows"]), ("purchasing", [["00013"], ["00012"]]))

        read = Query.read

        def inspect_preview(query, connection, statement, *, order):
            self.assertFalse(order)
            sql_text = statement.as_string(connection)
            self.assertNotIn("ORDER BY", sql_text)
            self.assertNotIn('"key0"', sql_text)
            self.assertIn("LIMIT", sql_text)
            self.assertIn(51, query.params.values())
            return read(query, connection, statement, order=order)

        with patch.object(Query, "read", inspect_preview):
            preview = client.post("/api/preview", json={"definition": definition}, base_url=ORIGIN, headers=headers)
            self.assertEqual(preview.status_code, 200)
            self.assertCountEqual(preview.json["rows"], [["00012"], ["00013"]])
        search_id = str(uuid4())
        cancel = client.post("/api/values/cancel", json={"requestId": search_id}, base_url=ORIGIN, headers=headers)
        self.assertEqual(cancel.status_code, 200)
        search = client.post("/api/values", json={"requestId": search_id}, base_url=ORIGIN, headers=headers)
        self.assertEqual(search.status_code, 204)

    def test_http_cancel_interrupts_postgres_and_a_new_preview_can_run(self):
        key = "c" * 64
        app = make_app(self.source, ReportStore(self.profile_path / "cancel-reports"), self.profile_path, key)
        headers = {"Origin": ORIGIN}

        def signed_client():
            client = app.test_client()
            token = URLSafeTimedSerializer(key, salt="pilot-launch-v1").dumps("open")
            self.assertEqual(client.post("/api/session", json={"token": token}, base_url=ORIGIN, headers=headers).status_code, 200)
            return client

        client = signed_client()
        definition = self.definition("sales", ["reporting_date.date"])
        request_id = str(uuid4())
        payload = {"definition": definition, "requestId": request_id}
        statement = "SELECT pg_sleep(12) /* builder_preview_cancel_test */"

        def slow_preview(_query, connection, *_args, **_options):
            connection.execute(statement)

        def run_preview():
            return signed_client().post("/api/preview", json=payload, base_url=ORIGIN, headers=headers)

        def postgres_is_running(monitor):
            return monitor.execute("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE state = 'active' AND query = %s)",
                                   (statement,)).fetchone()[0]

        with patch.object(Query, "preview", slow_preview), ThreadPoolExecutor(max_workers=1) as executor:
            running = executor.submit(run_preview)
            with psycopg.connect(DSN, autocommit=True) as monitor:
                deadline = monotonic() + 4
                while not postgres_is_running(monitor) and not running.done() and monotonic() < deadline:
                    sleep(0.025)
                self.assertTrue(postgres_is_running(monitor))
                response = client.post("/api/preview/cancel", json={"requestId": request_id}, base_url=ORIGIN, headers=headers)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(running.result(timeout=4).status_code, 204)
                self.assertFalse(postgres_is_running(monitor))
        retry = client.post("/api/preview", json={"definition": definition}, base_url=ORIGIN, headers=headers)
        self.assertEqual(retry.status_code, 200)
        self.assertEqual(retry.json["rows"], [["2026-11-09"], ["2026-12-01"]])

    def test_reopen_offline_and_replace_removed_field(self):
        store = ReportStore(self.profile_path / "repair-reports")
        app = make_app(self.source, store, self.profile_path, "b" * 64)
        client = app.test_client()
        token = URLSafeTimedSerializer("b" * 64, salt="pilot-launch-v1").dumps("open")
        headers = {"Origin": ORIGIN}
        self.assertEqual(client.post("/api/session", json={"token": token}, base_url=ORIGIN, headers=headers).status_code, 200)
        old, replacement = "sales.sales", "sales.creditsales"
        definition = self.definition("sales", [old, "measure.net"], groupBy=[old],
                                     columnNames={old: "Signed amount"}, order=[{"field": old, "direction": "desc"}],
                                     measures={"measure.net": measure(old)}, filters=[filter_rule(old, "gt", "0")])
        report = store.save({"name": "Needs replacement", "definition": definition}, validate=self.source.definition)
        route = f"/api/reports/{report['id']}"
        with patch.object(self.source, "connection", side_effect=AssertionError("Opening local work cannot connect")):
            self.assertEqual(client.get("/api/workspace", base_url=ORIGIN).json, {"sourceLabel": "Live PostgreSQL"})
            self.assertEqual(client.get("/api/catalog", base_url=ORIGIN).status_code, 200)
            self.assertEqual(client.get("/api/library", base_url=ORIGIN).status_code, 200)
            self.assertEqual(client.get(route, base_url=ORIGIN).json["definition"]["fields"][0], old)
        original = self.source.path.read_bytes()
        config = copy.deepcopy(self.config)
        config["tables"]["sales"]["fields"].pop(0)
        path = self.profile_path / "removed-field.json"
        path.write_text(json.dumps(config), encoding="utf-8")
        try:
            self.source.sync(path)
            with patch.object(self.source, "connection", side_effect=AssertionError("Repair cannot connect")):
                affected = client.get(route, base_url=ORIGIN)
                self.assertEqual(affected.status_code, 200)
                self.assertEqual(affected.json["repair"]["fields"], [old])
                self.assertEqual(client.get(route+"/results?revision=1", base_url=ORIGIN).status_code, 409)
                draft = client.post(route+"/repair", json={"revision": 1, "replacements": {old: replacement}},
                                    base_url=ORIGIN, headers=headers)
                self.assertEqual(draft.status_code, 200, draft.json)
                repaired = draft.json["definition"]
                self.assertEqual(repaired["fields"], [replacement, "measure.net"])
                self.assertEqual(repaired["groupBy"], [replacement])
                self.assertEqual(repaired["columnNames"], {replacement: "Signed amount"})
                self.assertEqual(repaired["filters"][0]["field"], replacement)
                self.assertEqual(repaired["order"][0]["field"], replacement)
                self.assertEqual(repaired["measures"]["measure.net"]["left"]["field"], replacement)
                self.assertEqual(store.get(report["id"])["definition"]["fields"][0], old)
                saved = client.put(route, json={"name": report["name"], "revision": 1, "definition": repaired},
                                   base_url=ORIGIN, headers=headers)
                self.assertEqual(saved.status_code, 200, saved.json)
                self.assertNotIn("repair", client.get(route, base_url=ORIGIN).json)
        finally:
            self.source.path.write_bytes(original)

    def test_distinct_schema_with_composite_join(self):
        schema = self.schema + "_other"
        with psycopg.connect(DSN) as connection:
            connection.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        self.addCleanup(self.drop_schema, schema)
        with psycopg.connect(DSN) as connection:
            connection.execute(sql.SQL("SET LOCAL search_path TO {}, pg_catalog").format(sql.Identifier(schema)))
            connection.execute("""
              CREATE TABLE "Team Roster" ("Site Key" int, code text, description text, PRIMARY KEY ("Site Key", code));
              CREATE TABLE "Work Log" (row_id int PRIMARY KEY, "Site Key" int, staff text, "Units %" numeric, private_note text,
                CONSTRAINT roster_fk FOREIGN KEY (staff, "Site Key") REFERENCES "Team Roster" (code, "Site Key"));
              INSERT INTO "Team Roster" VALUES (1,'001','North'), (2,'001','South');
              INSERT INTO "Work Log" (row_id,"Site Key",staff,"Units %") VALUES (1,1,'001',10), (2,2,'001',30);
              CREATE VIEW roster_projection AS SELECT "Site Key", code, description FROM "Team Roster";
            """)
            connection.execute(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(sql.Identifier(schema), sql.Identifier(self.reader)))
            connection.execute(sql.SQL('GRANT SELECT ON {}."Team Roster" TO {}').format(sql.Identifier(schema), sql.Identifier(self.reader)))
            connection.execute(sql.SQL('GRANT SELECT (row_id,"Site Key",staff,"Units %") ON {}."Work Log" TO {}').format(
                sql.Identifier(schema), sql.Identifier(self.reader)))
            connection.execute(sql.SQL("GRANT SELECT ON {}.roster_projection TO {}").format(
                sql.Identifier(schema), sql.Identifier(self.reader)))
        config = {"tables": {
            "work": {"schema": schema, "name": "Work Log", "label": "Work Log", "fields": [{"id": "units", "column": "Units %", "label": "Units"}]},
            "roster": {"schema": schema, "name": "Team Roster", "label": "Roster", "fields": [{"column": "description", "label": "Team"}]}},
            "models": [{"id": "work", "root": "work", "label": "Work", "grain": ["row_id"], "relationships": [
                {"id": "team", "from": "work", "table": "roster", "label": "Team", "kind": "one",
                 "pairs": [["staff", "code"], ["Site Key", "Site Key"]]}]}]}
        config["tables"]["projection"] = {**config["tables"]["roster"], "name": "roster_projection",
                                          "key": ["Site Key", "code"]}
        views = copy.deepcopy(config["models"][0])
        views.update(id="projected_work", label="Projected Work")
        views["relationships"][0].update(table="projection", declared=True)
        config["models"].append(views)
        with read_transaction(self.reader_dsn) as connection:
            inventory = build_catalog(connection, config)
        self.assertEqual(len(inventory["models"]["work"]["relationships"][0]["pairs"]), 2)
        with TemporaryDirectory() as profile:
            source = PostgresSources(self.reader_dsn, Path(profile), self.source.snapshot)
            self.addCleanup(source.close)
            source.path.write_text(json.dumps(inventory), encoding="utf-8")
            current = source.catalog("work")
            team = next(role for role in current["relationships"] if role["id"] == "team")
            self.assertEqual((team["fromRole"], team["pairs"]), ("work", [["staff", "code"], ["Site Key", "Site Key"]]))
            self.assertNotIn("private_note", {c["name"] for table in current["tables"] for c in table["columns"]})
            definition = {**current["starter"], "mode": "summary",
                          "fields": ["team.description", "measure.sum"], "measures": {"measure.sum": measure("work.units")}}
            self.assertEqual(source.preview(definition)["rows"], [["North", "10"], ["South", "30"]])
            value_search = {"source": "work", "catalogRevision": current["revision"], "field": "team.description"}
            self.assertEqual(source.choices(value_search), {"values": ["North", "South"], "hasMore": False})
            self.assertEqual(source.choices({**value_search, "offset": 1}), {"values": ["South"], "hasMore": False})
            view_definition = {**definition, **source.catalog("projected_work")["starter"], "fields": definition["fields"]}
            self.assertEqual(source.preview(view_definition)["rows"], [["North", "10"], ["South", "30"]])
            with psycopg.connect(DSN) as connection:
                connection.execute(sql.SQL('ALTER TABLE {}."Work Log" DROP CONSTRAINT roster_fk').format(sql.Identifier(schema)))
                connection.execute(sql.SQL("SET LOCAL search_path TO {}, pg_catalog").format(sql.Identifier(schema)))
                connection.execute("""
                    CREATE OR REPLACE VIEW roster_projection AS
                    SELECT "Site Key", code, description FROM "Team Roster"
                    UNION ALL SELECT "Site Key", code, description FROM "Team Roster"
                """)
            with self.assertRaisesRegex(ModelChanged, "changed relationship"):
                source.preview(definition)
            with self.assertRaisesRegex(ModelChanged, "duplicate or blank reporting key"):
                source.preview(view_definition)
            self.assertEqual(source.preview({**definition, "fields": ["measure.sum"]})["rows"], [["40"]])

    def test_bundled_sales_reconciles_in_postgres(self):
        import csv
        from decimal import Decimal

        schema = self.schema + "_reconciliation"
        with psycopg.connect(DSN) as connection:
            connection.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        self.addCleanup(self.drop_schema, schema)
        config = copy.deepcopy(self.config)
        for table in config["tables"].values():
            table["schema"] = schema

        def rows(table):
            with (BUNDLED_SNAPSHOT / (table + ".csv")).open(newline="", encoding="utf-8") as stream:
                yield from csv.DictReader(stream, quoting=csv.QUOTE_NOTNULL)

        def copy_rows(connection, table, columns, data):
            with connection.cursor().copy(sql.SQL("COPY {} ({}) FROM STDIN").format(
                sql.Identifier(table), sql.SQL(", ").join(map(sql.Identifier, columns))
            )) as writer:
                for row in data:
                    writer.write_row(row)

        with psycopg.connect(DSN) as writer:
            writer.execute(sql.SQL("SET LOCAL search_path TO {}, pg_catalog").format(sql.Identifier(schema)))
            writer.execute(REFERENCE)
            for table in ("dim_customers", "dim_products", "dim_warehouses", "dim_trips"):
                data = list(rows(table))
                columns = [key for key in data[0] if key != "dispatchdate"]
                copy_rows(writer, table, columns, ([row[key] for key in columns] for row in data))
            dates, companies, transactions = {}, {}, set()
            for row in rows("fact_sales"):
                dates[row["time_key"]] = row["reporting_date"]
                companies[row["company_key"]] = row["company"]
                transactions.add(row["it_key"])
            copy_rows(writer, "dim_time", ("time_key", "date"), dates.items())
            copy_rows(writer, "dim_companies", ("company_key", "company"), companies.items())
            copy_rows(writer, "dim_it", ("it_key",), ((key,) for key in transactions))

            def facts():
                for row in rows("fact_sales"):
                    yield (*[row[key] for key in (
                        "time_key", "company_key", "it_key", "lot_key", "customer_key",
                        "product_key", "warehouse_key", "trip_key", "sales", "creditsales", "shipquantitycseq")],
                        row["customer_key"], row["trip_key"])

            copy_rows(writer, "fact_sales", (
                "time_key", "company_key", "it_key", "lot_key", "customer_key", "product_key", "warehouse_key",
                "trip_key", "sales", "creditsales", "shipquantitycseq", "shiptocustomer_key", "trip2_key"), facts())
            writer.execute(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(sql.Identifier(schema), sql.Identifier(self.reader)))
            writer.execute(sql.SQL("GRANT SELECT ON ALL TABLES IN SCHEMA {} TO {}").format(sql.Identifier(schema), sql.Identifier(self.reader)))

        with read_transaction(self.reader_dsn) as connection:
            catalog = build_catalog(connection, config)

        manifest = json.loads((BUNDLED_SNAPSHOT / "manifest.json").read_text(encoding="utf-8"))
        expected = manifest["verification"]
        with TemporaryDirectory() as profile:
            source = PostgresSources(self.reader_dsn, Path(profile), self.source.snapshot)
            self.addCleanup(source.close)
            source.path.write_text(json.dumps(catalog), encoding="utf-8")
            starter = source.catalog("sales")["starter"]
            def preview(definition):
                return source.preview(definition, range_=FIXTURE_RANGE, exact_total=True)

            measures = {f"measure.{column}": measure("sales." + column)
                        for column in ("sales", "creditsales", "shipquantitycseq")}
            ids = list(measures)

            def metrics(row):
                return tuple(None if value is None else Decimal(value) for value in row)

            def control(item):
                return metrics([item["sales"], item["creditsales"], item["shipquantitycseq"]])

            detail = {**starter, "mode": "detail", "fields": ["sales.sales", "trip.tripnumber", "warehouse.warehouse"]}
            self.assertEqual(preview(detail)["total"], expected["before_joins"]["rows"])
            missing_trip = preview({**detail, "filters": [filter_rule("trip.tripnumber", "in", [special_token(5)])]})
            self.assertEqual(missing_trip["total"], 5158)
            raw_trip = preview({**detail, "filters": [filter_rule("trip.tripnumber", "in", ["~NONE"])]})
            self.assertGreater(raw_trip["total"], 0)
            self.assertTrue(all(row[1] == "~NONE" for row in raw_trip["rows"]))
            legacy_filter = {"version": 2, "source": "sales", "mode": "detail", "fields": ["trip.tripnumber"],
                             "filters": [filter_rule("trip.tripnumber", "in", ["~NONE"])]}
            self.assertEqual(preview(legacy_filter)["total"], raw_trip["total"] + missing_trip["total"])
            summary = {**starter, "fields": ids, "measures": measures}
            self.assertEqual(metrics(preview(summary)["rows"][0]), control(expected["before_joins"]))
            by_company = {**summary, "fields": ["sales.company", *ids]}
            company_rows = preview(by_company)["rows"]
            self.assertEqual({row[0] for row in company_rows}, set(expected["by_company"]))
            for row in company_rows:
                company, *values = row
                self.assertEqual(metrics(values), control(expected["by_company"][company]))
                scoped = {**detail, "filters": [filter_rule("sales.company", "in", [company])]}
                self.assertEqual(preview(scoped)["total"], expected["by_company"][company]["rows"])

            grouped = {**summary, "fields": ["sales.company", "product.commoditydescription",
                "customer.customerregiondescription", "trip.tripnumber", *ids],
                "order": [{"field": "measure.sales", "direction": "desc", "priority": 1}]}
            result = preview(grouped)
            with psycopg.connect(self.reader_dsn) as connection:
                connection.execute(sql.SQL("SET LOCAL search_path TO {}, pg_catalog").format(sql.Identifier(schema)))
                direct = connection.execute("""
                    WITH source AS (
                        SELECT company, commoditydescription, customerregiondescription, sales, creditsales, shipquantitycseq,
                               CASE trip_key WHEN 5 THEN '@builder-key:5' WHEN 6 THEN '@builder-key:6' ELSE tripnumber END AS trip
                        FROM fact_sales f JOIN dim_companies USING (company_key) JOIN dim_products USING (product_key)
                        JOIN dim_customers USING (customer_key) JOIN dim_trips USING (trip_key)
                    )
                    SELECT company, commoditydescription, customerregiondescription, trip,
                           sum(sales::numeric), sum(creditsales::numeric), sum(shipquantitycseq::numeric)
                    FROM source GROUP BY company, commoditydescription, customerregiondescription, trip
                    ORDER BY 5 DESC NULLS LAST, customerregiondescription COLLATE "C" NULLS LAST,
                             commoditydescription COLLATE "C" NULLS LAST, company COLLATE "C" NULLS LAST,
                             trip COLLATE "C" NULLS LAST
                    LIMIT 50
                """).fetchall()
            self.assertEqual([(row[:4], metrics(row[4:])) for row in result["rows"]],
                             [(list(row[:4]), tuple(row[4:])) for row in direct])

    def drop_schema(self, schema):
        with psycopg.connect(DSN) as connection:
            connection.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
