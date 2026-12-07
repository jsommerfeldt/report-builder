"""Discover approved PostgreSQL objects and publish the builder's model catalog."""

from collections import Counter
from hashlib import sha256
import json
from contextlib import contextmanager
from pathlib import Path
import re

import psycopg
from psycopg import sql

from report_builder.dataset_definition import Field, MEASURE_AGGREGATIONS
from report_builder.library_store import write_json
from report_builder.postgres.custom_sql import identifier, published_slots


CATALOG_FILE = "postgres-models.json"
DEFINITION_VERSION = 3
IDENTITY = re.compile(r"[a-z][a-z0-9_]{0,39}")
GROUPINGS = ("one", "membership", "lookup")


class CatalogError(ValueError):
    """The configured reporting contract cannot be published."""


def fingerprint(value):
    data = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return sha256(data.encode("utf-8")).hexdigest()


@contextmanager
def read_transaction(dsn, *, timeout="15s", pool=None):
    checkout = pool.connection() if pool else psycopg.connect(dsn, connect_timeout=5, application_name="report_builder")
    with checkout as connection:
        connection.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        connection.execute("SET LOCAL search_path TO pg_catalog")
        connection.execute("SET LOCAL DateStyle TO 'ISO, YMD'")
        connection.execute("SELECT set_config('statement_timeout', %s, true)", (timeout,))
        connection.execute("SET LOCAL lock_timeout TO '2s'")
        yield connection


def inventory_request(configured_tables):
    schemas, relations = map(list, zip(*((t["schema"], t["name"]) for t in configured_tables.values())))
    return """
        WITH relations AS (
            SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, c.oid
            FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            JOIN unnest(%s::text[], %s::text[]) AS approved(schema, name)
              ON n.nspname::text = approved.schema AND c.relname::text = approved.name
            WHERE c.relkind IN ('r', 'p', 'v', 'm') AND has_schema_privilege(n.oid, 'USAGE')
        ), visible_columns AS (
            SELECT r.schema, r.name, r.kind, a.attname AS column,
                   format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull OR t.typnotnull AS required,
                   bt.typname AS base, bt.typcategory AS category, a.attnum AS position
            FROM relations r
            JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid
              AND a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege(r.oid, a.attnum, 'SELECT')
            JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
            JOIN pg_catalog.pg_type bt ON bt.oid = COALESCE(NULLIF(t.typbasetype, 0), t.oid)
        ), valid_keys AS (
            SELECT r.schema, r.name, p.contype AS kind, p.conname AS constraint_name,
                   rn.nspname AS target_schema, rc.relname AS target_name,
                   ARRAY(SELECT a.attname::text FROM unnest(p.conkey) WITH ORDINALITY k(attnum, pos)
                         JOIN pg_catalog.pg_attribute a ON a.attrelid = p.conrelid AND a.attnum = k.attnum
                         ORDER BY k.pos) AS columns,
                   ARRAY(SELECT a.attname::text FROM unnest(p.confkey) WITH ORDINALITY k(attnum, pos)
                         JOIN pg_catalog.pg_attribute a ON a.attrelid = p.confrelid AND a.attnum = k.attnum
                         ORDER BY k.pos) AS target_columns
            FROM pg_catalog.pg_constraint p
            JOIN relations r ON r.oid = p.conrelid
            LEFT JOIN pg_catalog.pg_class rc ON rc.oid = p.confrelid
            LEFT JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
            WHERE p.contype IN ('p','u','f') AND p.convalidated AND p.conparentid = 0
            UNION ALL
            SELECT r.schema, r.name, 'i'::"char", idx.relname, NULL::name, NULL::name,
                   ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(attnum, pos)
                         JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid AND a.attnum = k.attnum
                         WHERE k.pos <= i.indnkeyatts ORDER BY k.pos),
                   ARRAY[]::text[]
            FROM relations r
            JOIN pg_catalog.pg_index i ON i.indrelid = r.oid
            JOIN pg_catalog.pg_class idx ON idx.oid = i.indexrelid
            WHERE i.indisunique AND i.indisvalid AND i.indisready AND i.indislive AND i.indimmediate
              AND i.indpred IS NULL AND i.indexprs IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_constraint p
                  WHERE p.conindid = i.indexrelid AND p.contype IN ('p', 'u')
              )
        ), inventory AS (
            SELECT 0 AS part, row_number() OVER (ORDER BY schema, name, position) AS seq, row_to_json(c) AS details
            FROM visible_columns c
            UNION ALL
            SELECT 1, row_number() OVER (ORDER BY kind, schema, name, constraint_name), row_to_json(k)
            FROM valid_keys k
        )
        SELECT part, details FROM inventory ORDER BY part, seq
        """, (schemas, relations)


def inventory_response(packet, configured_tables):
    names = {(table["schema"], table["name"]): key for key, table in configured_tables.items()}
    tables = {}
    for part, row in packet:
        if part:
            break
        key = names[(row["schema"], row["name"])]
        spec = configured_tables[key]
        entry = tables.setdefault(key, {
            "id": key, "label": spec["label"], "schema": row["schema"], "name": row["name"],
            "kind": row["kind"], "columns": {}, "keys": [], "foreignKeys": [],
        })
        column = row["column"]
        entry["columns"][column] = {**{prop: row[prop] for prop in ("type", "required", "base", "category", "position")},
                                    "label": spec.get("labels", {}).get(column, title(column))}
    for part, row in packet:
        if not part:
            continue
        table = tables.get(names.get((row["schema"], row["name"])))
        if not table or not set(row["columns"]) <= table["columns"].keys():
            continue
        if row["kind"] in ("p", "u", "i"):
            table["keys"].append(row["columns"])
            if row["kind"] == "p":
                table["primaryKey"] = row["columns"]
            continue
        target_id = names.get((row["target_schema"], row["target_name"]))
        if target_id in tables and set(row["target_columns"]) <= tables[target_id]["columns"].keys():
            table["foreignKeys"].append({"table": target_id,
                                         "pairs": list(map(list, zip(row["columns"], row["target_columns"], strict=True)))})
    return tables


def read_inventory(connection, configured_tables):
    """Read visible columns and ordered constraints in one PostgreSQL snapshot."""
    packet = connection.execute(*inventory_request(configured_tables)).fetchall()
    return inventory_response(packet, configured_tables)


def title(identifier):
    return identifier.replace("_", " ").title()


def physical_name(table):
    return sql.Identifier(table["schema"], table["name"])


def database_scope(connection):
    return list(connection.execute(
        "SELECT current_database(), current_user, host(inet_server_addr()), inet_server_port()").fetchone())


def key_check(connection, table, columns):
    """Check a declared view key. The read path repeats this for the views each query uses."""
    names = sql.SQL(", ").join(map(sql.Identifier, columns))
    nulls = sql.SQL(" OR ").join(sql.SQL("{} IS NULL").format(sql.Identifier(key)) for key in columns)
    error = connection.execute(sql.SQL(
        "SELECT 1 FROM {} GROUP BY {} HAVING count(*) > 1 OR {} LIMIT 1"
    ).format(physical_name(table), names, nulls)).fetchone()
    if error:
        raise CatalogError(f"{table['label']} has a duplicate or blank reporting key.")


def unique_key(table, columns):
    configured = table.get("declaredKey")
    keys = [*table["keys"], *([configured] if configured else [])]
    return any(len(columns) == len(key) and set(columns) == set(key) for key in keys)


def lookup_key(group):
    return [right for _, right in group["pairs"]] + list(group.get("constants", {}))


def field_kind(column, requested, cast):
    base, category = column["base"], column["category"]
    if cast == "date":
        if base not in ("date", "timestamp"):
            return None
        natural = "date"
    elif base in ("int2", "int4", "int8", "numeric", "float4", "float8"):
        natural = "quantity"
    elif base == "date":
        natural = "date"
    elif base == "timestamp":
        natural = "datetime"
    elif category in ("S", "E", "B") or base == "uuid":
        natural = "text"
    else:
        return None
    permitted = {"quantity", "currency", "percent"} if natural == "quantity" else {natural}
    return (requested or natural) if (requested or natural) in permitted else None


def build_model(spec, tables, config, issues):
    model_id = spec["id"]
    root_id = spec["root"]
    root = tables.get(root_id)
    grain = spec["grain"]
    if not root or not grain or grain != root.get("primaryKey", root.get("declaredKey")):
        raise CatalogError(f"{spec['label']} requires its configured ordered grain key.")
    groups = {root_id: {"table": root_id, "label": spec["label"]}}
    relationships = []
    for role in spec.get("relationships", []):
        role_id, parent_id, target_id = role["id"], role["from"], role["table"]
        pairs = role["pairs"]
        if (not IDENTITY.fullmatch(role_id) or role_id in groups or role_id == "measure"
                or role["kind"] not in GROUPINGS or not pairs):
            raise CatalogError(f"Invalid relationship in {model_id}: {role_id}.")
        if parent_id not in groups or target_id not in tables:
            issues.append(f"{model_id}: {role['label']} is unavailable.")
            continue
        parent = tables[groups[parent_id]["table"]]
        target = tables[target_id]
        if groups[parent_id].get("kind") == "membership":
            raise CatalogError(f"Relationship {role_id} follows a membership. Use a separate model for this path.")
        source_keys, target_keys = map(list, zip(*pairs, strict=True))
        lookup = role["kind"] == "lookup"
        constants = role.get("constants", {})
        if (not isinstance(constants, dict) or (constants and not lookup)
                or constants.keys() & set(target_keys)
                or any(type(value) is not int for value in constants.values())):
            raise CatalogError(f"Invalid fixed join keys in {model_id}: {role_id}.")
        if lookup:
            target_keys = lookup_key(role)
        if not (set(source_keys) <= parent["columns"].keys() and set(target_keys) <= target["columns"].keys()):
            issues.append(f"{model_id}: {role['label']} has an unavailable join column.")
            continue
        membership = role["kind"] == "membership"
        referenced, owning = (parent, target) if membership else (target, parent)
        referenced_keys = source_keys if membership else target_keys
        key_pairs = [pair[::-1] for pair in pairs] if membership else pairs
        constraint = {"table": referenced["id"], "pairs": key_pairs}
        has_constraint = constraint in owning["foreignKeys"]
        # A configured foreign key can be supplied for a reporting projection after
        # its referenced key is checked. Native table relationships require a validated FK.
        has_projection = (parent["kind"] in ("v", "m") or target["kind"] in ("v", "m"))
        trusted_key = unique_key(referenced, referenced_keys)
        declared = role.get("declared") and (has_projection or role.get("internal"))
        if not trusted_key or (not has_constraint and not (lookup or declared)):
            issues.append(f"{model_id}: {role['label']} requires a validated join and unique referenced key.")
            continue
        if lookup or not has_constraint:
            compatible = all(parent["columns"][left]["base"] == target["columns"][right]["base"] for left, right in pairs)
            if not compatible or any(target["columns"][key]["base"] not in ("int2", "int4", "int8") for key in constants):
                issues.append(f"{model_id}: {role['label']} has incompatible join types.")
                continue
        compiled = {**role, "evidence": "lookup" if lookup else "constraint" if has_constraint else "declared",
                    "optional": lookup or membership or not all(parent["columns"][key]["required"] for key in source_keys)}
        groups[role_id] = compiled
        relationships.append(compiled)

    fields = {}
    for group_id, group in groups.items():
        if group.get("internal"):
            continue
        table = tables[group["table"]]
        for item in config["tables"][group["table"]].get("fields", []):
            add_field(fields, issues, model_id, tables, groups, group_id, group_id, item)
    for item in spec.get("fields", []):
        add_field(fields, issues, model_id, tables, groups, item["group"], item["via"], item)
    for key, field in fields.items():
        if alias := field.get("aliasOf"):
            target = fields.get(alias, {})
            attributes = ("via", "column", "kind", "cast", "special", "aggregations")
            if target.get("aliasOf") or any(field.get(attr) != target.get(attr) for attr in attributes):
                raise CatalogError(f"{key} must alias the same field on the same relationship.")
    if not fields:
        raise CatalogError(f"{spec['label']} has no usable fields.")
    model = {"id": model_id, "label": spec["label"], "root": root_id, "grain": grain,
             "groups": groups, "relationships": relationships, "fields": fields,
             "tableOrder": list(dict.fromkeys(group["table"] for group in groups.values())),
             "legacySales": bool(spec.get("legacySales"))}
    if preview_date := spec.get("previewDate"):
        field = fields.get(preview_date, {})
        group = groups.get(field.get("via"), {})
        pairs = group.get("pairs", [])
        if (field.get("kind") != "date" or field.get("cast") or group.get("from") != root_id
                or group.get("evidence") != "constraint" or len(pairs) != 1 or pairs[0][0] != grain[0]):
            raise CatalogError(f"{spec['label']} needs a calendar joined through the first key of its main table.")
        model["previewDate"] = preview_date
    return {**model, "revision": fingerprint([model, {key: tables[key] for key in model["tableOrder"]}])}


def add_field(fields, issues, model_id, tables, groups, group_id, via, item):
    if via not in groups:
        return
    name, column = item.get("id", item["column"]), item["column"]
    if group_id not in groups or not IDENTITY.fullmatch(name):
        raise CatalogError(f"Invalid field in {model_id}: {group_id}.{name}.")
    key = f"{group_id}.{name}"
    if key in fields:
        raise CatalogError(f"Duplicate field in {model_id}: {key}.")
    table = tables[groups[via]["table"]]
    physical = table["columns"].get(column)
    cast = item.get("cast")
    if cast not in (None, "date"):
        raise CatalogError(f"Unsupported field cast: {key}.")
    kind = field_kind(physical, item.get("kind"), cast) if physical else None
    if kind is None:
        issues.append(f"{model_id}: {item['label']} has an unavailable column or type.")
        return
    allowed = item.get("aggregations")
    if groups[via].get("kind") == "membership":
        allowed = []
    if allowed is not None and any(operation not in MEASURE_AGGREGATIONS for operation in allowed):
        raise CatalogError(f"Unsupported aggregation for {model_id}.{key}.")
    special = item.get("special")
    if special:
        if (special["key"] not in table["columns"] or not isinstance(special["values"], list)
                or (special["values"] and kind not in ("text", "date", "datetime"))
                or any(type(value["key"]) is not int or not isinstance(value["raw"], str) for value in special["values"])):
            raise CatalogError(f"Invalid special values for {model_id}.{key}.")
    fields[key] = {**item, "id": name, "kind": kind, "entity": group_id, "via": via,
                   "type": physical["type"], "aggregations": allowed}


def build_catalog(connection, config):
    specs = config["tables"]
    locations = [(t["schema"], t["name"]) for t in specs.values()]
    if len(locations) != len(set(locations)) or any(
            not IDENTITY.fullmatch(key) or key == "measure" or table["schema"].startswith("pg_")
            or table["schema"] == "information_schema" for key, table in specs.items()):
        raise CatalogError("Use distinct reporting tables with stable IDs and explicit schemas.")
    tables = read_inventory(connection, specs)
    issues = []
    for key, spec in specs.items():
        if key not in tables:
            issues.append(f"{spec['label']} is unavailable to the PostgreSQL role.")
            continue
        table = tables[key]
        if spec.get("internal"):
            table["internal"] = True
        if spec.get("icon"):
            table["icon"] = spec["icon"]
        columns = spec.get("key")
        if columns and not table.get("primaryKey") and table["kind"] in ("v", "m"):
            if not set(columns) <= table["columns"].keys():
                raise CatalogError(f"{spec['label']} is missing reporting key columns.")
            key_check(connection, table, columns)
            table["declaredKey"] = columns
    models = {}
    database = database_scope(connection)
    for spec in config["models"]:
        model_id = spec["id"]
        if not IDENTITY.fullmatch(model_id) or model_id in models or model_id == "measure":
            raise CatalogError(f"Invalid or duplicate model ID: {model_id}.")
        model = build_model(spec, tables, config, issues)
        models[model_id] = {**model, "revision": fingerprint([database, model["revision"]])}
    if not models:
        raise CatalogError("Configure at least one report model.")
    validate_special_values(connection, tables, models)
    return {"format": 1, "database": database, "tables": tables, "models": models, "issues": issues}


def validate_special_values(connection, tables, models):
    expected = {}
    for model in models.values():
        for field in model["fields"].values():
            spec = field.get("special")
            if not spec or not spec["values"]:
                continue
            table_id = model["groups"][field["via"]]["table"]
            checks = expected.setdefault((table_id, spec["key"]), {})
            for value in spec["values"]:
                checks[field["column"], value["key"]] = value["raw"]
    for (table_id, key_column), checks in expected.items():
        table = tables[table_id]
        columns = list(dict.fromkeys(column for column, _ in checks))
        keys = sorted({key for _, key in checks})
        key_name = sql.Identifier(key_column.replace("%", "%%"))
        column_names = [sql.Identifier(column.replace("%", "%%")) for column in columns]
        values = sql.SQL(", ").join(sql.SQL("{0}::text AS {0}").format(name) for name in column_names)
        relation = sql.Identifier(*(table[part].replace("%", "%%") for part in ("schema", "name")))
        # Only the configured keys need inspection. Other rows can have the same raw text.
        rows = connection.execute(sql.SQL("SELECT {}, {} FROM {} WHERE {} = ANY(%s)").format(
            key_name, values, relation, key_name), (keys,)).fetchall()
        for key, *observed in rows:
            for column, raw in zip(columns, observed, strict=True):
                if (column, key) in checks and raw != checks[column, key]:
                    raise CatalogError(f"Special value {checks[column, key]} does not identify its configured {table['label']} key.")


def publish_catalog(path, catalog):
    path = Path(path)
    if path.exists() and json.loads(path.read_text(encoding="utf-8")) == catalog:
        return False
    write_json(path, catalog)
    return True


def special_token(key):
    return "@builder-key:" + str(key)


def field_definition(spec):
    operations = spec["aggregations"]
    tokens = tuple(special_token(item["key"]) for item in spec.get("special", {}).get("values", ()))
    return Field(spec["entity"], spec["id"], spec["label"], spec["kind"],
                 None if operations is None else tuple(operations), tokens)


def source_fields(model):
    return {key: field_definition(spec) for key, spec in model["fields"].items()}


def field_signature(catalog, model, key):
    field = model["fields"][key]
    table = catalog["tables"][model["root"]]
    binding = [catalog["database"], [table["schema"], table["name"]],
               [[column, table["columns"][column]["type"]] for column in model["grain"]],
               {k: field.get(k) for k in ("column", "type", "kind", "cast", "aggregations", "via")}]
    if special := field.get("special"):
        binding.append([special["key"], special.get("excludeFromRanges", []), special.get("blankKeys", []),
                        [[value["key"], value["raw"]] for value in special["values"]]])
    role = field["via"]
    while True:
        group = model["groups"][role]
        table = catalog["tables"][group["table"]]
        binding.append([table["schema"], table["name"], group.get("pairs"), group.get("kind"), group.get("evidence")])
        if role == model["root"]:
            break
        parent = catalog["tables"][model["groups"][group["from"]]["table"]]
        binding.append([[parent["columns"][left]["type"], table["columns"][right]["type"]] for left, right in group["pairs"]])
        if constants := group.get("constants"):
            binding.append([[key, table["columns"][key]["type"], value] for key, value in sorted(constants.items())])
        role = group["from"]
    return fingerprint(binding)


def is_dimension_field(model, field):
    # A displayed group can differ from the physical source of the field.
    return model["groups"][field["via"]]["table"] != model["root"]


def client_catalog(catalog, model):
    sql_references = {key: identifier(role_path) for key, role_path, _ in published_slots(catalog, model)}
    inventory = catalog["tables"]
    fields = []
    role_counts = Counter(group["table"] for group in model["groups"].values() if not group.get("internal"))
    for key, spec in model["fields"].items():
        group = model["groups"][spec["via"]]
        table = inventory[group["table"]]
        field = field_definition(spec)
        qualify = (field.entity == spec["via"] and role_counts[table["id"]] > 1
                   and not group.get("preserveFieldLabels"))
        label = (group["label"] if field.label == "Date" and group["label"].endswith("Date")
                 else f"{group['label']} · {field.label}") if qualify else field.label
        special_values = spec.get("special", {}).get("values", [])
        fields.append({
            "id": key, "entity": field.entity, "label": field.label, "kind": field.kind, "measure": field.measure,
            "valueSuggestions": is_dimension_field(model, spec),
            "aggregations": spec["aggregations"], "membership": group.get("kind") == "membership",
            **({"sqlReference": sql_references[key]} if key in sql_references else {}),
            **({"outputLabel": label} if label != field.label else {}),
            **({"aliasOf": spec["aliasOf"]} if "aliasOf" in spec else {}),
            **({"replacedBy": spec["replacedBy"]} if spec.get("replacedBy") in model["fields"] else {}),
            **({"valueLabels": {special_token(item["key"]): item["label"] for item in special_values},
                "valueSources": {special_token(item["key"]): f"{item['raw']} (key {item['key']})" for item in special_values}}
               if special_values else {}),
            **({"technical": {"table": table["name"], "column": spec["column"]}}
               if not (table.get("internal") or group.get("internal")) else {}),
        })
    model_id = model["id"]
    return {"id": model_id, "label": model["label"], "revision": model["revision"],
            "entityIcons": {key: inventory[group["table"]]["icon"] for key, group in model["groups"].items()
                            if not group.get("internal") and inventory[group["table"]].get("icon")},
            "entities": {**{key: group["label"] for key, group in model["groups"].items() if not group.get("internal")},
                         "measure": "Measures"},
            "fields": fields, "starter": {"version": DEFINITION_VERSION, "source": model_id, "mode": "summary",
                                          "fields": [], "catalogRevision": model["revision"]}}
