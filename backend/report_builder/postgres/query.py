"""Compile validated dataset definitions into read-only PostgreSQL queries."""

from dataclasses import replace
from datetime import date, datetime
from decimal import Decimal
from hashlib import sha256
import re

from psycopg import ClientCursor, sql

from report_builder.dataset_definition import (
    InvalidDefinition, ModelChanged, dataset_fields, filter_operand, measure_summarizes, relative_offsets, summary_fields,
)
from report_builder.postgres.catalog import (
    CatalogError, database_scope, key_check, lookup_key, read_inventory, special_token, unique_key,
)
from report_builder.postgres.custom_sql import OUTPUT_TYPES, custom_expression
from report_builder.postgres.preview_range import date_range
from report_builder.editor_definition import legacy_measure_ids


def ident(*names):
    # Psycopg's placeholder parser treats percent signs in quoted identifiers literally only when escaped.
    return sql.Identifier(*(name.replace("%", "%%") for name in names))


def relation(table):
    return ident(table["schema"], table["name"])


def published_name(field_id):
    name = field_id.replace(".", "__")
    # Use the readable spelling only when the first "__" decodes to the original separator.
    if len(name) <= 63 and re.fullmatch(r"[a-z][a-z0-9_]*", name) and name.replace("__", ".", 1) == field_id:
        return name
    # This namespace has no "__" and fits PostgreSQL's 63-byte identifier limit.
    return "f_" + sha256(field_id.encode("ascii")).hexdigest()[:60]


def published_names(definition, source_fields, ids):
    identities = legacy_measure_ids(definition, source_fields)
    return {key: published_name(identities.get(key, key)) for key in ids}


def display_value(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    if isinstance(value, Decimal):
        return format(value, "f")
    return str(value)


def and_all(expressions):
    return sql.SQL(" AND ").join(expressions) if expressions else sql.SQL("TRUE")


class Query:
    choices_from_facts = False

    def __init__(self, catalog, model, now=None, window=None, *, cancellation=None):
        self.catalog, self.model = catalog, model
        self.tables, self.groups, self.fields = catalog["tables"], model["groups"], model["fields"]
        self.root = model["root"]
        self.aliases = {role: f"t{index}" for index, role in enumerate(self.groups)}
        self.params = {}
        self.roles = {self.root}
        self.required = {self.root: set(model["grain"])}
        self.now = now  # Preview supplies its run time. Published SQL uses PostgreSQL's clock.
        self.window = window
        self.cancellation = cancellation
        self.publishing = False

    def param(self, value):
        if self.publishing and isinstance(value, str) and any(mark in value for mark in ("{{", "{%", "{#")):
            # Superset can template virtual SQL before asking PostgreSQL for its columns.
            # Preserve literal filter/expression text even on a host with templating enabled.
            encoded = sql.Literal(value.encode("utf-8").hex())
            return sql.SQL("pg_catalog.convert_from(pg_catalog.decode({}, 'hex'), 'UTF8')").format(encoded)
        key = f"p{len(self.params)}"
        self.params[key] = value
        return sql.Placeholder(key)

    def require(self, role, *keys):
        self.roles.add(role)
        self.required.setdefault(role, set()).update(keys)
        if role != self.root:
            group = self.groups[role]
            pairs = group["pairs"]
            self.required[role].update(right for _, right in pairs)
            self.required[role].update(group.get("constants", {}))
            self.require(group["from"], *(left for left, _ in pairs))

    def table(self, role):
        return self.tables[self.groups[role]["table"]]

    def column(self, role, name):
        return ident(self.aliases[role], name)

    def reference(self, field_id):
        field = self.fields[field_id]
        role = field["via"]
        special = field.get("special")
        self.require(role, field["column"], *([special["key"]] if special else []))
        return field, self.column(role, field["column"])

    def value(self, field_id, *, label_special=True):
        field, raw = self.reference(field_id)
        return self.format_value(field, raw, label_special=label_special)

    def format_value(self, field, raw, *, label_special=True):
        special, kind = field.get("special", {}), field["kind"]
        if kind == "text":
            value = sql.SQL("{}::text COLLATE pg_catalog.\"C\"").format(raw)
        elif kind in ("currency", "quantity", "percent"):
            # Preserve the pilot's per-row decimal conversion before aggregation.
            value = sql.SQL("NULLIF(NULLIF(NULLIF({}::numeric, 'NaN'::numeric), 'Infinity'::numeric), '-Infinity'::numeric)").format(raw)
        elif field.get("cast") == "date":
            value = sql.SQL("{}::date").format(raw)
        else:
            value = raw
        # Calendar values such as fiscal week should be blank for a missing date.
        if blank := special.get("blankKeys"):
            key = self.column(field["via"], special["key"])
            value = sql.SQL("CASE WHEN {} = ANY({}) THEN NULL ELSE {} END").format(key, self.param(blank), value)
        if label_special and special.get("values"):
            key = self.column(field["via"], special["key"])
            cases = [sql.SQL("WHEN {} THEN {}::text").format(self.param(member["key"]), self.param(special_token(member["key"])))
                     for member in special["values"]]
            value = sql.SQL("(CASE {} {} ELSE ({})::text END) COLLATE pg_catalog.\"C\"").format(
                key, sql.SQL(" ").join(cases), value)
        return value

    def grain(self):
        return [self.column(self.root, key) for key in self.model["grain"]]

    def on(self, role, target_alias):
        group = self.groups[role]
        pairs = [
            sql.SQL("{} = {}").format(self.column(group["from"], left), ident(target_alias, right))
            for left, right in group["pairs"]
        ]
        return and_all(pairs + self.fixed_join_conditions(role, target_alias))

    def fixed_join_conditions(self, role, alias):
        return [sql.SQL("{} = {}").format(ident(alias, name), self.param(value))
                for name, value in self.groups[role].get("constants", {}).items()]

    def from_tables(self, expanded=None):
        source = sql.SQL("scoped_facts") if self.window else relation(self.table(self.root))
        root = sql.SQL("{} AS {}").format(source, ident(self.aliases[self.root]))
        parts = [root]
        for role, group in self.groups.items():
            if role == self.root or role not in self.roles:
                continue
            table, alias = relation(self.table(role)), self.aliases[role]
            if group["kind"] == "membership":
                if not expanded or role != expanded[0]:
                    continue
                columns = sql.SQL(", ").join(ident(alias, key) for key in dict.fromkeys(
                    self.fields[field]["column"] for field in expanded[1]))
                # A fact contributes once to each distinct displayed membership. Several
                # codes can have the same description.
                parts.append(sql.SQL("LEFT JOIN LATERAL (SELECT DISTINCT {} FROM {} AS {} WHERE {}) AS {} ON TRUE")
                             .format(columns, table, ident(alias), self.on(role, alias), ident(alias)))
            else:
                parts.append(sql.SQL("LEFT JOIN {} AS {} ON {}").format(table, ident(alias), self.on(role, alias)))
        return sql.SQL(" ").join(parts)

    def ranged_read(self, query):
        if not self.window:
            return query
        field = self.fields[self.model["previewDate"]]
        role = field["via"]
        fact_key, day_key = self.groups[role]["pairs"][0]
        self.require(role, field["column"])
        columns = sql.SQL(", ").join(ident(key) for key in sorted(self.required[self.root]))
        # Filter on the first fact key so the database can use the fact index.
        return sql.SQL("WITH scoped_facts AS NOT MATERIALIZED (SELECT {} FROM {} WHERE {} IN "
                       "(SELECT {} FROM {} WHERE {} BETWEEN {} AND {})) SELECT * FROM ({}) result").format(
            columns, relation(self.table(self.root)), ident(fact_key), ident(day_key), relation(self.table(role)),
            ident(field["column"]), *map(self.param, self.window), query)

    def read(self, connection, query, *, order=()):
        statement = self.read_statement(query, order)
        self.check_source(connection)
        return self.data_rows(connection, statement)

    def read_statement(self, query, order):
        statement = self.ranged_read(query)
        if order:
            statement += sql.SQL(" ORDER BY {} ").format(sql.SQL(", ").join(order))
        return statement

    def data_rows(self, connection, statement):
        return connection.execute(statement, self.params).fetchall()

    def render_sql(self, connection, statement):
        with ClientCursor(connection) as cursor:
            return cursor.mogrify(statement, self.params)

    def check_source(self, connection):
        self.check_cancelled()
        self.check_database(connection)
        required = self.required_tables()
        tables = {key: self.tables[key] for key in required}
        self.check_cancelled()
        self.check_inventory(connection, required, read_inventory(connection, tables))
        self.check_cancelled()

    def check_cancelled(self):
        if self.cancellation:
            self.cancellation.check()

    def check_database(self, connection):
        if database_scope(connection) != self.catalog["database"]:
            raise ModelChanged("The PostgreSQL connection changed. Synchronize the data models again.")

    def required_tables(self):
        required = {}
        for role, names in self.required.items():
            required.setdefault(self.groups[role]["table"], set()).update(names)
        return required

    def check_inventory(self, connection, required, live):
        for key, names in required.items():
            saved, current = self.tables[key], live.get(key)
            self.check_columns(saved, current, names)
            if declared := saved.get("declaredKey"):
                try:
                    key_check(connection, saved, declared)
                except CatalogError as error:
                    raise ModelChanged(str(error)) from None
                current["declaredKey"] = declared
        root = self.table(self.root)
        current_root = live[root["id"]]
        if self.model["grain"] != current_root.get("primaryKey", current_root.get("declaredKey")):
            raise ModelChanged(f"{root['label']} has a changed primary key. Synchronize the data models.")
        for role in self.roles - {self.root}:
            group = self.groups[role]
            parent, target = self.table(group["from"]), self.table(role)
            reverse = group["kind"] == "membership"
            owner, referenced = (target, parent) if reverse else (parent, target)
            pairs = [pair[::-1] for pair in group["pairs"]] if reverse else group["pairs"]
            columns = lookup_key(group) if group["kind"] == "lookup" else [right for _, right in pairs]
            if not unique_key(live[referenced["id"]], columns):
                raise ModelChanged(f"{group['label']} has a changed join key. Synchronize the data models.")
            if group["evidence"] == "constraint" and {"table": referenced["id"], "pairs": pairs} not in live[owner["id"]]["foreignKeys"]:
                raise ModelChanged(f"{group['label']} has a changed relationship. Synchronize the data models.")

    def operand(self, field, value):
        # Let PostgreSQL lowercase text on both sides using its database locale.
        if field.kind == "text":
            return value
        parsed = filter_operand(field, value)
        return date.fromisoformat(parsed) if field.kind == "date" else parsed

    def relative_bounds(self, period):
        if period["unit"] == "hours":
            anchor = self.param(self.now) if self.now is not None else sql.SQL("LOCALTIMESTAMP")
            shift = sql.SQL("({} + {} * INTERVAL '1 hour')")
        else:
            anchor = self.param(self.now.date()) if self.now is not None else sql.SQL("CURRENT_DATE")
            shift = sql.SQL("({} + {}::integer)")
        return [shift.format(anchor, self.param(offset)) if offset else anchor for offset in relative_offsets(period)]

    def predicate(self, expr, field, rule):
        op, value = rule["op"], rule["value"]
        blank = sql.SQL("({} IS NULL OR {} = '')").format(expr, expr) if field.kind == "text" else sql.SQL("{} IS NULL").format(expr)
        if op == "blank":
            return blank
        if op == "relative":
            start, end = self.relative_bounds(value)
            return sql.SQL("({} >= {} AND {} < {})").format(expr, start, expr, end)
        insensitive = field.kind == "text" and not rule.get("caseSensitive")
        # Apply the database default locale for case conversion, then use deterministic equality.
        lower = sql.SQL("lower({} COLLATE pg_catalog.\"default\") COLLATE pg_catalog.\"C\"")
        search = lower.format(expr) if insensitive else expr

        def parameter(item):
            bound = self.param(self.operand(field, item))
            if field.kind != "text":
                return bound
            text = sql.SQL("{}::text").format(bound)
            return lower.format(text) if insensitive else text

        if op in ("in", "neq"):
            terms = value if isinstance(value, list) else [value]
            choices = sql.SQL(", ").join(parameter(item) for item in terms)
            match = sql.SQL("{} IN ({})").format(search, choices)
            if op == "neq":
                return sql.SQL("(NOT ({}) AND NOT ({}))").format(match, blank)
            return match
        term = parameter(value)
        if op in ("contains", "not_contains", "starts_with", "ends_with"):
            if op == "starts_with":
                return sql.SQL("starts_with({}, {})").format(search, term)
            if op == "ends_with":
                return sql.SQL("right({}, length({})) = {}").format(search, term, term)
            contains = sql.SQL("strpos({}, {}) > 0").format(search, term)
            return contains if op == "contains" else sql.SQL("(NOT ({}) AND NOT ({}))").format(contains, blank)
        comparison = {"eq": "=", "gt": ">", "gte": ">=", "lt": "<", "lte": "<="}[op]
        return sql.SQL("{} {} {}").format(search, sql.SQL(comparison), term)

    def input_predicate(self, definition_fields, rule):
        key = rule["field"]
        field = definition_fields[key]
        spec = self.fields[key]
        role = spec["via"]
        special = spec.get("special", {})
        by_member = bool(special.get("values")) and rule["op"] in ("in", "eq", "neq")
        expr = self.value(key, label_special=by_member)
        if by_member and field.kind == "date":
            field = replace(field, kind="text")
        if self.groups[role].get("kind") != "membership":
            match = self.predicate(expr, field, rule)
            if special.get("excludeFromRanges") and rule["op"] in ("gt", "gte", "lt", "lte", "relative"):
                allowed = sql.SQL("NOT ({} = ANY({}))").format(
                    self.column(role, special["key"]), self.param(special["excludeFromRanges"]))
                return sql.SQL("({} AND {})").format(allowed, match)
            return match
        # Negative membership excludes the whole customer if a forbidden category is present.
        def exists(test):
            return sql.SQL("EXISTS (SELECT 1 FROM {} AS {} WHERE {} AND ({}))").format(
                relation(self.table(role)), ident(self.aliases[role]), self.on(role, self.aliases[role]), test)

        op = rule["op"]
        if op in ("blank", "neq", "not_contains"):
            nonblank = exists(sql.SQL("NOT ({})").format(self.predicate(expr, field, {**rule, "op": "blank"})))
            if op == "blank":
                return sql.SQL("NOT {}").format(nonblank)
            unwanted = self.predicate(expr, field, {**rule, "op": "in" if op == "neq" else "contains",
                                                    "value": [rule["value"]] if op == "neq" and isinstance(rule["value"], str) else rule["value"]})
            return sql.SQL("({} AND NOT {})").format(nonblank, exists(unwanted))
        return exists(self.predicate(expr, field, rule))

    def aggregate(self, field_id, method):
        value = self.value(field_id)
        if self.fields[field_id]["kind"] == "text":
            value = sql.SQL("NULLIF({}, '')").format(value)
        if method == "unique":
            return sql.SQL("count(DISTINCT {})").format(value)
        if method in ("first", "last"):
            direction = sql.SQL("ASC" if method == "first" else "DESC")
            order = sql.SQL(", ").join(sql.SQL("{} {}").format(key, direction) for key in self.grain())
            return sql.SQL("(array_agg({} ORDER BY {}) FILTER (WHERE {} IS NOT NULL))[1]").format(value, order, value)
        if method == "median":
            # percentile_cont uses double precision. Average the two middle numeric values directly.
            ordered = sql.SQL("array_agg({} ORDER BY {}) FILTER (WHERE {} IS NOT NULL)").format(value, value, value)
            size = sql.SQL("count({})").format(value)
            return sql.SQL("((({})[({} + 1) / 2] + ({})[({} + 2) / 2]) / 2)").format(ordered, size, ordered, size)
        function = {"sum": "sum", "avg": "avg", "min": "min", "max": "max", "count": "count"}[method]
        return sql.SQL("{}({})").format(sql.SQL(function), value)

    def measure(self, definition):
        def term(part):
            if "constant" in part:
                return sql.SQL("{}::numeric").format(self.param(Decimal(part["constant"])))
            return sql.SQL("({})::numeric").format(self.aggregate(part["field"], part["aggregation"]))

        left = term(definition["left"])
        if "operator" not in definition:
            return left
        right = term(definition["right"])
        operator = definition["operator"]
        if operator == "/":
            right = sql.SQL("NULLIF({}, 0)").format(right)
        return sql.SQL("({} {} {})").format(left, sql.SQL(operator), right)

    def select(self, definition, source_fields, *, totals=False, ordered=True):
        detail = definition["mode"] == "detail"
        all_measures = definition.get("measures", {})
        fields = dataset_fields(all_measures, source_fields)
        aggregations = definition.get("aggregations", {}) if not detail else {}
        groups = set(definition.get("groupBy", ()))
        output_ids = definition["fields"] if detail else summary_fields(definition, source_fields)
        ids = ([key for key in output_ids if (key in all_measures and measure_summarizes(all_measures[key]))
                                            or aggregations.get(key) not in (None, "none")]
               if totals else output_ids)
        expressions, grouped = {}, {}
        for key in ids:
            if key in all_measures:
                formula = all_measures[key]
                if "expression" in formula:
                    expression, aggregate, _ = custom_expression(self.catalog, self.model, formula["expression"], self)
                    expressions[key] = sql.SQL("({})::pg_catalog.{}").format(
                        expression, sql.Identifier(OUTPUT_TYPES[formula["format"]]))
                    if not aggregate:
                        grouped[key] = expressions[key]
                else:
                    expressions[key] = self.measure(formula)
            elif method := aggregations.get(key):
                expressions[key] = self.aggregate(key, method)
            elif not detail and source_fields[key].measure and key not in groups:
                expressions[key] = self.aggregate(key, "sum")
            else:
                expressions[key] = self.value(key)
                grouped[key] = expressions[key]
        membership = {}
        for key in grouped:
            if key in all_measures:
                continue
            role = self.fields[key]["via"]
            if self.groups[role].get("kind") == "membership":
                membership.setdefault(role, []).append(key)
        if len(membership) > 1:
            raise InvalidDefinition("Use one membership relationship at a time in the output.")
        input_filters, output_filters = [], []
        aliases = {key: ident(f"c{index}") for index, key in enumerate(ids)}
        for rule in definition.get("filters", []):
            if not rule["enabled"]:
                continue
            key = rule["field"]
            if rule.get("scope") == "output" and (not detail or key in all_measures):
                if not totals:
                    output_filters.append(self.predicate(aliases[key], fields[key], rule))
            else:
                input_filters.append(self.input_predicate(fields, rule))

        cols = [sql.SQL("{} AS {}").format(expressions[key], aliases[key]) for key in ids]
        expansion = next(iter(membership.items()), None)
        order = []
        if detail and ordered:
            for number, key in enumerate(self.grain()):
                name = ident(f"key{number}")
                cols.append(sql.SQL("{} AS {}").format(key, name))
                order.append(sql.SQL("{} ASC NULLS LAST").format(name))
        statement = sql.SQL("SELECT {} FROM {} WHERE {}").format(sql.SQL(", ").join(cols),
                    self.from_tables(expansion), and_all(input_filters))
        if not detail:
            if grouped:
                # Positions avoid repeating bound expressions in GROUP BY.
                positions = [sql.Literal(index + 1) for index, key in enumerate(ids) if key in grouped]
                statement += sql.SQL(" GROUP BY {}").format(sql.SQL(", ").join(positions))
            statement += sql.SQL(" HAVING count(*) > 0")
        if totals:
            return statement, ids, membership, []
        if not ordered:
            return statement, ids, membership, (output_filters, order, aliases)
        for key in sorted(membership[expansion[0]] if detail and expansion else grouped if not detail else {}):
            order.append(sql.SQL("{} ASC NULLS LAST").format(aliases[key]))
        primary_order = [
            sql.SQL("{} {} NULLS LAST").format(aliases[spec["field"]], sql.SQL(spec["direction"].upper()))
            for spec in definition.get("order", []) if spec.get("enabled", True) and spec["field"] in aliases
        ]
        return statement, ids, membership, (output_filters, primary_order + order, aliases)

    def dataset_sql(self, connection, definition, fields):
        self.publishing = True
        select, ids, _, (filters, _, aliases) = self.select(definition, fields, ordered=False)
        names = published_names(definition, fields, ids)
        columns = []
        for key in ids:
            value = aliases[key]
            field = self.fields.get(key, {})
            members = field.get("special", {}).get("values", ())
            method = definition.get("aggregations", {}).get(key) if definition["mode"] == "summary" else None
            if members and method not in ("count", "unique"):
                temporal = field["kind"] in ("date", "datetime")
                cases = [sql.SQL("WHEN {} THEN {}").format(
                    self.param(special_token(member["key"])), sql.SQL("NULL") if temporal else self.param(member["label"]))
                    for member in members]
                value = sql.SQL("(CASE {} {} ELSE {} END)").format(value, sql.SQL(" ").join(cases), value)
                if temporal:
                    value = sql.SQL("{}::pg_catalog.{}").format(value, sql.Identifier(OUTPUT_TYPES[field["kind"]]))
            columns.append(sql.SQL("{} AS {}").format(value, ident(names[key])))
        statement = sql.SQL("SELECT {} FROM ({}) AS dataset").format(sql.SQL(", ").join(columns), select)
        if filters:
            statement += sql.SQL(" WHERE {}").format(and_all(filters))
        self.check_source(connection)
        return {"sql": self.render_sql(connection, statement), "aliases": names}

    def preview_statement(self, definition, fields, offset, limit, *, exact_total=False, ordered=True):
        select, ids, membership, (filters, order, aliases) = self.select(definition, fields, ordered=ordered)
        result = {"fields": ids, "limit": limit, "modelId": self.model["id"], "catalogRevision": self.model["revision"]}
        for key in ("columnNames", "measures"):
            selected = {field: value for field, value in definition.get(key, {}).items() if field in ids}
            if selected:
                result[key] = selected
        if definition["mode"] == "summary":
            result_methods = {key: value for key, value in definition.get("aggregations", {}).items() if key in ids and value != "none"}
            if result_methods:
                result["aggregations"] = result_methods
        sort = sql.SQL("ORDER BY {}").format(sql.SQL(", ").join(order)) if order else sql.SQL("")
        matched = sql.SQL("MATERIALIZED" if exact_total else "NOT MATERIALIZED")
        query = sql.SQL(
            "WITH results AS (\n  {}\n),\nmatched AS {} (SELECT * FROM results WHERE {}),\n"
            "page AS (SELECT TRUE AS present, * FROM matched {} LIMIT {} OFFSET {})"
        ).format(select, matched, and_all(filters), sort, self.param(limit + 1), self.param(offset))
        # Return the displayed page and totals in one read.
        total_keys = []
        grand = sql.SQL("NULL::text[]")
        has_aggregates = any(measure_summarizes(m) for m in result.get("measures", {}).values()) or result.get("aggregations")
        if membership and definition["mode"] == "summary" and has_aggregates:
            totals = Query(self.catalog, self.model, self.now, self.window, cancellation=self.cancellation)
            totals.params = self.params
            statement, total_keys, _, _ = totals.select(definition, fields, totals=True)
            query += sql.SQL(",\ntotals AS ({})").format(statement)
            values = sql.SQL(", ").join(sql.SQL("{}::text").format(ident(f"c{index}")) for index in range(len(total_keys)))
            grand = sql.SQL("CASE WHEN page.present THEN (SELECT ARRAY[{}] FROM totals) END").format(values)
        count = sql.SQL("(SELECT count(*) FROM matched)" if exact_total else "NULL::bigint")
        query += sql.SQL(
            "\nSELECT page.*, {} AS total, {} AS grand FROM (SELECT 1) anchor LEFT JOIN page ON TRUE"
        ).format(count, grand)
        return query, result, order, total_keys

    def preview(self, connection, definition, fields, offset, limit, *, exact_total=False, ordered=True):
        query, result, order, total_keys = self.preview_statement(
            definition, fields, offset, limit, exact_total=exact_total, ordered=ordered)
        rows = self.read(connection, query, order=order)
        result["rows"] = [[display_value(cell) for cell in row[1:1 + len(result["fields"])]] for row in rows[:limit] if row[0]]
        result["hasMore"] = len(rows) > limit
        if exact_total:
            result["total"] = rows[0][-2]
        if self.window:
            result["dateRange"] = date_range(self.window)
        if rows[0][-1] is not None:
            result["grandTotal"] = dict(zip(total_keys, rows[0][-1], strict=True))
        return result

    @staticmethod
    def check_columns(saved, current, names):
        if (not current or current["kind"] != saved["kind"]
                or any(name not in current["columns"] or
                       any(current["columns"][name][attr] != saved["columns"][name][attr]
                           for attr in ("type", "base", "required")) for name in names)):
            raise ModelChanged(f"{saved['label']} changed in PostgreSQL. Synchronize the data models.")

    def choices(self, connection, field_id, query, offset):
        field = self.fields[field_id]
        role = field["via"]
        table = self.table(role)
        expr = self.value(field_id)
        search = self.param(query.strip())
        display = sql.SQL("value::text")
        conditions = [sql.SQL("strpos(lower({}), lower({}::text)) > 0").format(display, search)]
        for special in field.get("special", {}).get("values", []):
            conditions.append(sql.SQL("(value::text = {} AND (strpos(lower({}::text), lower({}::text)) > 0"
                                      " OR strpos(lower({}::text), lower({}::text)) > 0))")
                              .format(self.param(special_token(special["key"])), self.param(special["label"]), search,
                                      self.param(special["raw"]), search))
        if self.choices_from_facts:
            expansion = (role, [field_id]) if self.groups[role].get("kind") == "membership" else None
            from_clause = self.from_tables(expansion)
        else:
            from_clause = sql.SQL("{} AS {}").format(relation(table), ident(self.aliases[role]))
            if fixed := self.fixed_join_conditions(role, self.aliases[role]):
                from_clause += sql.SQL(" WHERE {}").format(and_all(fixed))
        source = sql.SQL("WITH choices AS (SELECT DISTINCT {} AS value FROM {}) ").format(expr, from_clause)
        matched = sql.SQL(" FROM choices WHERE value IS NOT NULL AND value::text <> '' AND ({})").format(sql.SQL(" OR ").join(conditions))
        listing = sql.SQL("SELECT value") + matched + sql.SQL(" ORDER BY value LIMIT 51 OFFSET {}").format(self.param(offset))
        names = [field["column"]]
        names.extend(self.groups[role].get("constants", {}))
        if special := field.get("special"):
            names.append(special["key"])
        if self.choices_from_facts:
            self.check_source(connection)
        else:
            self.check_cancelled()
            self.check_database(connection)
            self.check_cancelled()
            current = read_inventory(connection, {table["id"]: table}).get(table["id"])
            self.check_columns(table, current, names)
            self.check_cancelled()
        rows = self.data_rows(connection, source + listing)
        values = [display_value(row[0]) for row in rows[:50] if row[0] is not None]
        return {"values": values, "hasMore": len(rows) > 50}
