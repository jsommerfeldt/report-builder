"""Read a reconciled CSV snapshot and execute field selections entirely in memory."""

import csv
import hashlib
import json
import operator
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from statistics import median

from report_builder.dataset_definition import (
    BY_ID, COMPANIES, CSV_COLUMNS, CSV_COLUMNS_WITH_DATETIME, CSV_COLUMNS_WITH_WAREHOUSES, ENTITIES, FIELDS,
    LEGACY_COLUMNS, LEGACY_COMPANY, MEASURES, PREVIEW_LIMIT, RELATIONSHIPS, SALES_GRAIN, STARTER, InvalidDefinition,
    dataset_fields, describe_table, filter_operand, relative_range, summary_fields, validate_definition,
)


def matches_filter(actual, field, op, expected, case_sensitive):
    if op == "blank":
        return actual is None or actual == ""
    if actual is None:
        return False
    if op == "relative":
        start, end = expected
        return start <= actual < end
    if field.kind == "text" and not case_sensitive:
        actual = actual.casefold()
    if op == "in":
        return actual in expected
    if op == "contains":
        return expected in actual
    if op == "not_contains":
        return actual != "" and expected not in actual
    if op == "starts_with":
        return actual.startswith(expected)
    if op == "ends_with":
        return actual.endswith(expected)
    if op == "neq":
        return actual != "" and actual not in expected
    if op == "gte":
        return actual >= expected
    if op == "gt":
        return actual > expected
    if op == "lte":
        return actual <= expected
    if op == "lt":
        return actual < expected
    return actual == expected


def cell_value(value):
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    return str(value) if isinstance(value, (Decimal, int)) else value


def measure_reader(measure, read_aggregate):
    left = read_aggregate(measure["left"]["field"], measure["left"]["aggregation"])
    if "operator" not in measure:
        return left
    term = measure["right"]
    if "constant" in term:
        constant = Decimal(term["constant"])

        def right(values):
            return constant
    else:
        right = read_aggregate(term["field"], term["aggregation"])
    symbol = measure["operator"]
    operation = {"+": operator.add, "-": operator.sub, "*": operator.mul, "/": operator.truediv}[symbol]

    def evaluate(values):
        a, b = left(values), right(values)
        if a is None or b is None or (symbol == "/" and b == 0):
            return None
        return operation(Decimal(a), Decimal(b))

    return evaluate


def query_columns(output_ids, aggregations, measures, group_by):
    # Each (source field, aggregation) is accumulated once, even when several outputs use it.
    positions = {}

    def read_aggregate(key, method):
        index = positions.setdefault((key, method), len(positions))
        return operator.itemgetter(index)

    outputs = []
    for key in output_ids:
        if key in measures:
            outputs.append(measure_reader(measures[key], read_aggregate))
        else:
            # Saved summaries predating explicit numeric group keys used Sum by default.
            implicit = "sum" if BY_ID[key].measure and key not in group_by else None
            method = aggregations.get(key, implicit)
            outputs.append(read_aggregate(key, method))
    return list(positions), outputs


def file_hash(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def control_amount(value):
    return None if value is None else Decimal(str(value))


def records(folder, table, expected):
    with (folder / f"{table}.csv").open(encoding="utf-8", newline="") as stream:
        reader = csv.reader(stream, quoting=csv.QUOTE_NOTNULL, strict=True)
        if tuple(next(reader, ())) != expected:
            raise ValueError(f"Unexpected columns in {table}.csv.")
        for record in reader:
            if len(record) != len(expected):
                raise ValueError(f"Unexpected row width in {table}.csv.")
            yield dict(zip(expected, record))


class CsvSnapshot:
    source_label = "CSV snapshot"
    def __init__(self, folder: Path):
        manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"), parse_float=Decimal)
        self.version = manifest.get("snapshot_version", 1)
        if self.version not in (1, 2):
            raise ValueError("Unsupported snapshot version.")
        self.has_dispatch_time = manifest.get("trip_datetime") is True
        self.has_warehouses = manifest.get("warehouses") is True
        if self.has_dispatch_time and self.version != 2:
            raise ValueError("Dispatch timestamps require an expanded snapshot.")
        if self.has_warehouses and not self.has_dispatch_time:
            raise ValueError("Warehouse fields require the expanded snapshot with dispatch timestamps.")
        columns = CSV_COLUMNS if self.version == 2 else LEGACY_COLUMNS
        if self.has_dispatch_time:
            columns = CSV_COLUMNS_WITH_WAREHOUSES if self.has_warehouses else CSV_COLUMNS_WITH_DATETIME
        self.blank_trip = dict.fromkeys(columns.get("dim_trips", ()))
        relationships = {entity: spec for entity, spec in RELATIONSHIPS.items() if spec[0] in columns}
        references = {fk: entity for entity, (_, fk, _) in relationships.items()}
        self.tables = [describe_table("sales", "fact_sales", columns["fact_sales"], SALES_GRAIN, references)]
        self.tables.extend(describe_table(entity, table, columns[table], (pk,), {})
                           for entity, (table, _, pk) in relationships.items())
        fields_by_entity = {"sales": columns["fact_sales"],
                            **{entity: columns[spec[0]] for entity, spec in relationships.items()}}
        self.fields = [field for field in FIELDS if field.column in fields_by_entity.get(field.entity, ())]
        self.field_ids = {field.id for field in self.fields}
        for table in columns:
            if file_hash(folder / f"{table}.csv") != manifest["sha256"][table]:
                raise ValueError(f"Snapshot checksum differs for {table}.csv.")
        control = manifest["verification"]
        self.verified_summary_groups = control.get("verified_summary_groups", 0)
        if control["passed"] is not True:
            raise ValueError("Source reconciliation failed.")
        self.scope = manifest["scope"]
        if self.version == 2 and self.scope.get("companies") != list(COMPANIES):
            raise ValueError("Unexpected expanded company scope.")
        self.dimensions = {}
        for entity, (table, _, pk) in relationships.items():
            rows = {}
            for row in records(folder, table, columns[table]):
                key = row[pk]
                if not key or key in rows:
                    raise ValueError(f"Invalid or repeated key in {table}.csv.")
                if entity == "trip" and self.has_dispatch_time:
                    timestamp = row["dispatchdatetime"]
                    if timestamp is not None:
                        timestamp = filter_operand(BY_ID["trip.dispatchdatetime"], timestamp)
                        if timestamp.date().isoformat() != row["dispatchdate"]:
                            raise ValueError("A dispatch timestamp does not match its dispatch date.")
                        row["dispatchdatetime"] = timestamp
                    elif row["dispatchdate"] is not None:
                        raise ValueError("Missing timestamp for a trip with a dispatch date.")
                rows[key] = row
            self.dimensions[entity] = rows
        facts = list(records(folder, "fact_sales", columns["fact_sales"]))
        facts.sort(key=lambda row: tuple(int(row[key]) for key in SALES_GRAIN))
        previous = None
        totals = {col: None for col in MEASURES}
        referenced = {entity: set() for entity in relationships}
        company_checks = {company: {"rows": 0, **dict.fromkeys(MEASURES)} for company in COMPANIES}
        for row in facts:
            key = tuple(row[column] for column in SALES_GRAIN)
            if key == previous:
                raise ValueError("Duplicate sales row key.")
            previous = key
            for entity, (_, fk, _) in relationships.items():
                if entity != "trip" or row[fk] is not None:
                    referenced[entity].add(row[fk])
            check = None
            if self.version == 2:
                check = company_checks.get(row["company"])
                if check is None:
                    raise ValueError("Unexpected sales company.")
                check["rows"] += 1
            for column in MEASURES:
                if row[column] is not None:
                    amount = Decimal(row[column])
                    if not amount.is_finite():
                        raise ValueError("Invalid numeric measure.")
                    row[column] = amount
                    totals[column] = (totals[column] or Decimal(0)) + amount
                    if check is not None:
                        check[column] = (check[column] or Decimal(0)) + amount
        for entity, keys in referenced.items():
            if keys != self.dimensions[entity].keys():
                raise ValueError(f"Sales and {entity} keys do not reconcile.")
        baseline = control["before_joins"]
        self.counts = {"sales": len(facts), **{key: len(value) for key, value in self.dimensions.items()}}
        expected = {"sales": baseline["rows"], "customer": control["dimension_rows"]["customers"],
                    "product": control["dimension_rows"]["products"]}
        if self.version == 2:
            expected["trip"] = control["dimension_rows"]["trips"]
            if self.has_warehouses:
                expected["warehouse"] = control["dimension_rows"]["warehouses"]
            for company, check in company_checks.items():
                source = control["by_company"][company]
                if not check["rows"] or check["rows"] != source["rows"] or any(
                    check[key] != control_amount(source[key]) for key in MEASURES
                ):
                    raise ValueError(f"CSV rows or exact totals differ for company {company}.")
        if self.counts != expected or any(totals[key] != control_amount(baseline[key]) for key in MEASURES):
            raise ValueError("CSV row counts or exact measure totals differ from the source.")
        self.facts = facts
        self.legacy_facts = [row for row in facts if row["company"] == LEGACY_COMPANY] if self.version == 2 else None

    def scoped_facts(self, version):
        if type(version) is not int or not 1 <= version <= self.version:
            raise InvalidDefinition("This dataset requires the expanded sales snapshot.")
        return self.legacy_facts if version == 1 and self.legacy_facts is not None else self.facts

    def catalog(self, model_id=None):
        if model_id not in (None, "sales"):
            raise InvalidDefinition("That data model is unavailable.")
        relationships = [
            {"id": key, "from": "sales", "to": key, "label": ENTITIES[key],
             "pairs": [[fk, pk]], "kind": "one", "optional": key == "trip", "evidence": "snapshot"}
            for key, (_, fk, pk) in RELATIONSHIPS.items() if key in self.dimensions
        ]
        return {"id": "sales", "label": "Sales", "root": "sales", "entities": ENTITIES, "tables": self.tables, "sourceLabel": self.source_label,
                "fields": [{"id": f.id, "entity": f.entity, "label": f.label, "kind": f.kind, "measure": f.measure}
                           for f in self.fields], "relationships": relationships, "counts": self.counts,
                "scope": self.scope, "starter": {**STARTER, "version": self.version}}

    def definition(self, raw):
        definition = validate_definition(raw)
        self.scoped_facts(definition["version"])
        ids = set(definition["fields"]) | {rule["field"] for rule in definition.get("filters", ())}
        measures = definition.get("measures", {})
        ids.difference_update(measures)
        for measure in measures.values():
            ids.add(measure["left"]["field"])
            if "field" in measure.get("right", {}):
                ids.add(measure["right"]["field"])
        if not ids <= self.field_ids:
            raise InvalidDefinition("A selected field requires the expanded sales snapshot.")
        return definition

    def editable_definition(self, raw):
        definition = self.definition(raw)
        # The editor uses a value list for both equality conditions, including legacy scalar rules.
        if "filters" in definition:
            rules = []
            for rule in definition["filters"]:
                if rule["op"] in ("eq", "neq") and isinstance(rule["value"], str):
                    rule = {**rule, "op": "in" if rule["op"] == "eq" else "neq", "value": [rule["value"]]}
                rules.append(rule)
            definition["filters"] = rules
        if self.version == 2 and definition["version"] == 1:
            company_filter = {"field": "sales.company", "op": "in", "value": [LEGACY_COMPANY], "enabled": True}
            return {**definition, "version": 2, "filters": [company_filter, *definition.get("filters", ())]}
        return definition

    def choices(self, payload, *, read=None):
        if not isinstance(payload, dict):
            raise InvalidDefinition("Invalid value search.")
        key, query, offset = payload.get("field"), payload.get("query", ""), payload.get("offset", 0)
        if (not isinstance(key, str) or key not in self.field_ids or not isinstance(query, str)
                or len(query) > 160 or type(offset) is not int or offset < 0):
            raise InvalidDefinition("Invalid value search.")
        field = BY_ID[key]
        if "outputDefinition" in payload:
            definition = self.definition(payload["outputDefinition"])
            output_ids = definition["fields"] if definition["mode"] == "detail" else summary_fields(definition)
            if not field.measure or key not in output_ids:
                raise InvalidDefinition("Choose a numeric output column for calculated values.")
            result = self._query({**definition, "order": []}, offset=0, limit=None, now=None)
            column = output_ids.index(key)
            distinct = {row[column] for row in result["rows"]}
        elif payload.get("filters"):
            definition = self.definition({"version": payload.get("version", self.version), "source": "sales",
                                          "fields": [key], "mode": "summary", "groupBy": [key], "filters": payload["filters"]})
            result = self._query(definition, offset=0, limit=None, now=None, value_read=read)
            distinct = {row[0] for row in result["rows"]}
        else:
            facts = self.scoped_facts(payload.get("version", self.version))
            if field.entity == "sales":
                source = facts
            elif facts is self.legacy_facts:
                _, fk, _ = RELATIONSHIPS[field.entity]
                dimension = self.dimensions[field.entity]
                source = (dimension[k] for k in {row[fk] for row in facts} if k is not None)
            else:
                source = self.dimensions[field.entity].values()
            distinct = {row[field.column] for row in source}
        distinct.discard(None)
        distinct.discard("")
        values = [format(v, "f") if isinstance(v, Decimal) else cell_value(v) for v in sorted(distinct)]
        term = query.strip().casefold()
        matches = [v for v in values if term in v.casefold()]
        return {"values": matches[offset:offset+50], "total": len(matches)}

    def preview(self, raw, *, offset=0, limit=PREVIEW_LIMIT, now=None, range_=None, exact_total=False, read=None):
        result = self._query(self.definition(raw), offset=offset, limit=limit, now=now, value_read=read)
        result["rows"] = [[cell_value(value) for value in row] for row in result["rows"]]
        return result

    def _query(self, definition, *, offset, limit, now, value_read=None):
        facts = self.scoped_facts(definition["version"])
        detail = definition["mode"] == "detail"
        output_ids = definition["fields"] if detail else summary_fields(definition)
        measures = definition.get("measures", {})
        selected_measures = {key: measures[key] for key in output_ids if key in measures}
        by_id = dataset_fields(measures)
        aggregations = {} if detail else {key: method for key, method in definition.get("aggregations", {}).items()
                                          if method != "none"}
        slots, outputs = query_columns(output_ids, aggregations, selected_measures, set(definition.get("groupBy", ())))
        fields = [BY_ID[key] for key, method in slots]
        entities = {field.entity for field in fields if field.entity in RELATIONSHIPS}
        input_filters, output_filters = [], []
        now = datetime.now() if now is None else now
        for rule in definition.get("filters", []):
            if rule["enabled"]:
                field = by_id[rule["field"]]
                op, value = rule["op"], rule["value"]
                case_sensitive = rule.get("caseSensitive", False)
                if op in ("in", "neq"):
                    items = value if isinstance(value, list) else (value,)
                    operand = frozenset(filter_operand(field, item, case_sensitive=case_sensitive) for item in items)
                elif op == "relative":
                    operand = relative_range(field, value, now)
                else:
                    operand = None if op == "blank" else filter_operand(field, value, case_sensitive=case_sensitive)
                if rule.get("scope") == "output" and not detail:
                    output_filters.append((output_ids.index(field.id), field, op, operand, case_sensitive))
                else:
                    # Detail projects source values directly, so both scopes can share this pass.
                    input_filters.append((field, op, operand, case_sensitive))
                    if field.entity in RELATIONSHIPS:
                        entities.add(field.entity)
        group_positions = [i for i, (_, method) in enumerate(slots) if method is None]
        calculations = [(i, method) for i, (_, method) in enumerate(slots) if method is not None]
        count_positions = [i for i, method in calculations if method == "count"]
        average_positions = [i for i, method in calculations if method == "avg"]
        unique_positions = [i for i, method in calculations if method == "unique"]
        median_positions = [i for i, method in calculations if method == "median"]
        ordered_positions = [i for i, method in calculations if method in ("first", "last")]
        rows = []
        groups = {}
        matched = 0
        order = [spec for spec in definition.get("order", []) if spec.get("enabled", True) and spec["field"] in output_ids]
        end = None if limit is None else offset + limit
        candidates = facts[offset:end] if detail and not input_filters and not order else facts
        for index, fact in enumerate(candidates):
            if value_read and index % 512 == 0:
                value_read.check()
            sources = {"sales": fact}
            for entity in entities:
                fk = RELATIONSHIPS[entity][1]
                sources[entity] = self.blank_trip if entity == "trip" and fact[fk] is None else self.dimensions[entity][fact[fk]]
            if any(not matches_filter(sources[field.entity][field.column], field, op, operand, case_sensitive)
                   for field, op, operand, case_sensitive in input_filters):
                continue
            matched += 1
            if detail and not order and (len(rows) == limit or (input_filters and matched <= offset)):
                continue
            values = [sources[field.entity][field.column] for field in fields]
            if detail:
                rows.append(values)
                continue
            key = tuple(values[index] for index in group_positions)
            if key not in groups:
                for index in count_positions:
                    values[index] = int(values[index] not in (None, ""))
                for index in ordered_positions:
                    if values[index] == "":
                        values[index] = None
                for index in unique_positions:
                    values[index] = set() if values[index] in (None, "") else {values[index]}
                for index in median_positions:
                    values[index] = [] if values[index] is None else [values[index]]
                groups[key] = (values, {i: int(values[i] is not None) for i in average_positions})
                continue
            target, average_counts = groups[key]
            for index, method in calculations:
                value = values[index]
                if value in (None, ""):
                    continue
                if method == "count":
                    target[index] += 1
                    continue
                if method == "unique":
                    target[index].add(value)
                    continue
                if method == "median":
                    target[index].append(value)
                    continue
                if method == "avg":
                    average_counts[index] += 1
                if method in ("sum", "avg"):
                    target[index] = (target[index] or Decimal(0)) + value
                elif target[index] is None or method == "last":
                    target[index] = value
                elif method == "min":
                    target[index] = min(target[index], value)
                elif method == "max":
                    target[index] = max(target[index], value)
        if detail:
            total = matched if input_filters else len(facts)
        else:
            # Groups keep the first matching fact's position until an enabled field sorts them.
            for values, average_counts in groups.values():
                for index in unique_positions:
                    values[index] = len(values[index])
                for index in median_positions:
                    values[index] = median(values[index]) if values[index] else None
                for index, count in average_counts.items():
                    if count:
                        values[index] /= count
                if selected_measures:
                    values = [read(values) for read in outputs]
                if all(matches_filter(values[index], field, op, operand, case_sensitive)
                       for index, field, op, operand, case_sensitive in output_filters):
                    rows.append(values)
            total = len(rows)
        # Stable sorts from the last priority to the first. NULL stays last in both directions.
        for spec in reversed(order):
            pos = output_ids.index(spec["field"])
            present = [row for row in rows if row[pos] is not None]
            present.sort(key=lambda row: row[pos], reverse=spec["direction"] == "desc")
            rows = present + [row for row in rows if row[pos] is None]
        if not detail or order:
            rows = rows[offset:end]
        names = {key: name for key, name in definition.get("columnNames", {}).items() if key in output_ids}
        return {"fields": output_ids, "rows": rows, "total": total, "limit": limit, "sourceRows": len(facts),
            **({"measures": selected_measures} if selected_measures else {}),
            **({"aggregations": aggregations} if aggregations else {}), **({"columnNames": names} if names else {})}
