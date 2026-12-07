"""A second reporting schema for the optional PostgreSQL browser test."""

from contextlib import closing, contextmanager, redirect_stdout
from ipaddress import ip_address
import json
import os
from secrets import token_hex
import sys
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo

from report_builder.postgres.source import PostgresSources


def publish_work_model(source, mapping, schema, fields):
    config = {
        "tables": {"work": {"schema": schema, "name": "work_log", "label": "Work log", "fields": fields}},
        "models": [{"id": "work", "root": "work", "label": "Work hours", "grain": ["entry"], "relationships": []}],
    }
    mapping.write_text(json.dumps(config), encoding="utf-8")
    with redirect_stdout(sys.stderr):
        source.sync(mapping)


@contextmanager
def work_hours(profile, store, *, drift):
    admin_dsn = os.environ["REPORT_BUILDER_TEST_POSTGRES_DSN"]
    schema = "browser_" + uuid4().hex
    reader = "reader_" + uuid4().hex
    password = token_hex(24)
    schema_sql, reader_sql = sql.Identifier(schema), sql.Identifier(reader)

    with psycopg.connect(admin_dsn, autocommit=True) as admin:
        if admin.info.hostaddr and not ip_address(admin.info.hostaddr).is_loopback:
            raise ValueError("Use a disposable local PostgreSQL database for the browser test.")
        with admin.transaction():
            admin.execute(sql.SQL("CREATE SCHEMA {}").format(schema_sql))
            admin.execute(sql.SQL("SET LOCAL search_path TO {}, pg_catalog").format(schema_sql))
            admin.execute("CREATE TABLE work_log (entry int PRIMARY KEY, team text, hours numeric, former_hours numeric)")
            admin.execute("INSERT INTO work_log VALUES (1, 'North', 3, 2), (2, 'North', 7, 5), (3, 'South', 30, 22)")
            admin.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(reader_sql, sql.Literal(password)))
            admin.execute(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(schema_sql, reader_sql))
            admin.execute(sql.SQL("GRANT SELECT ON work_log TO {}").format(reader_sql))
        try:
            mapping = profile / "work-hours.json"
            fields = [{"column": "team", "label": "Team"}, {"column": "hours", "label": "Hours"}]
            reader_dsn = make_conninfo(admin_dsn, user=reader, password=password)
            with closing(PostgresSources(reader_dsn, profile)) as source:
                if drift:
                    publish_work_model(source, mapping, schema, [*fields, {"column": "former_hours", "label": "Former hours"}])
                    dataset = {
                        **source.catalog("work")["starter"], "fields": ["work.team", "measure.scheduled"], "groupBy": ["work.team"],
                        "measures": {"measure.scheduled": {"name": "Scheduled hours", "format": "quantity",
                                                          "aggregate": True, "expression": 'SUM("work"."former_hours")'}},
                    }
                    store.save({"name": "Scheduled hours by team", "definition": dataset}, validate=source.definition)
                publish_work_model(source, mapping, schema, fields)
                yield source
        finally:
            with admin.transaction():
                admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema_sql))
                admin.execute(sql.SQL("DROP ROLE {}").format(reader_sql))
