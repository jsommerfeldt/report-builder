"""Serve dataset definitions from published PostgreSQL models."""

import json
from contextlib import contextmanager, nullcontext, suppress
from copy import deepcopy
from datetime import datetime
from functools import cached_property
from pathlib import Path

import psycopg
from psycopg_pool import ConnectionPool

from report_builder.csv_snapshot import CsvSnapshot
from report_builder.dataset_definition import (
    LEGACY_COMPANY, PREVIEW_LIMIT, InvalidDefinition, ModelChanged, ModelUnavailable,
    summary_fields, validate_definition, validate_filters,
)
from report_builder.paths import REPO_ROOT, active_snapshot
from report_builder.postgres.catalog import (
    CATALOG_FILE, DEFINITION_VERSION, CatalogError, build_catalog, client_catalog,
    field_signature, publish_catalog, read_transaction, source_fields, special_token,
)
from report_builder.postgres.linked_server import LINKED_DSN, read_linked_transaction
from report_builder.postgres.preview_range import date_range, date_window
from report_builder.postgres.query import Query


DEFAULT_CONFIG = REPO_ROOT / "data" / "model-definitions" / "cognos.json"
DSN_VARIABLE = "REPORT_BUILDER_POSTGRES_DSN"
MODEL_VARIABLE = "REPORT_BUILDER_MODEL_CONFIG"


def loaded_catalog(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if data["format"] == 1 and data["models"]:
            return data
    except (OSError, ValueError, KeyError, TypeError):
        pass
    raise ModelUnavailable("Synchronize the PostgreSQL data models for this profile first.")


def referenced_fields(raw):
    """Extract references for drift reporting before validating the full request."""
    fields = raw.get("fields")
    keys = {field for field in fields if isinstance(field, str)} if isinstance(fields, list) else set()
    rules = raw.get("filters")
    if isinstance(rules, list):
        keys.update(rule["field"] for rule in rules if isinstance(rule, dict) and isinstance(rule.get("field"), str))
    measures = raw.get("measures")
    if isinstance(measures, dict):
        for measure in measures.values():
            if isinstance(measure, dict):
                for term in ("left", "right"):
                    part = measure.get(term)
                    if isinstance(part, dict) and isinstance(part.get("field"), str):
                        keys.add(part["field"])
    return {key for key in keys if not key.startswith("measure.")}


def editor_filters(definition):
    if "filters" not in definition:
        return definition
    return {**definition, "filters": [
        {**rule, "op": "in" if rule["op"] == "eq" else "neq", "value": [rule["value"]]}
        if rule["op"] in ("eq", "neq") and isinstance(rule["value"], str) else rule
        for rule in definition["filters"]
    ]}


class PostgresSources:
    def __init__(self, dsn, profile, snapshot=None):
        self.dsn = dsn
        self.source_label = "Live PPRODW" if dsn == LINKED_DSN else "Live PostgreSQL"
        self._snapshot = snapshot
        self.path = profile / CATALOG_FILE
        self.pool = None if dsn == LINKED_DSN else ConnectionPool(
            dsn, kwargs={"connect_timeout": 5, "application_name": "report_builder"},
            min_size=0, max_size=2, timeout=6, open=True, check=ConnectionPool.check_connection)

    def close(self):
        if self.pool:
            self.pool.close()

    @cached_property
    def snapshot(self):
        return self._snapshot if self._snapshot is not None else CsvSnapshot(active_snapshot(self.path.parent))

    @contextmanager
    def connection(self, *, timeout="15s", read=None):
        if self.dsn == LINKED_DSN:
            with read_linked_transaction(timeout=int(timeout.removesuffix("s")), value_read=read) as connection:
                yield connection
            return
        try:
            with read_transaction(self.dsn, timeout=timeout, pool=self.pool) as connection:
                def stop():
                    with suppress(psycopg.Error, OSError):
                        connection.cancel_safe(timeout=1)

                with read.watch(stop) if read else nullcontext():
                    yield connection
        except (psycopg.errors.QueryCanceled, psycopg.errors.LockNotAvailable):
            if read:
                read.check()
            raise ModelUnavailable("The PostgreSQL read exceeded its time limit.", action="range") from None
        except (psycopg.errors.UndefinedColumn, psycopg.errors.UndefinedTable, psycopg.errors.InsufficientPrivilege):
            raise ModelChanged("The PostgreSQL schema or its permissions changed. Synchronize the data models.") from None
        except (psycopg.Error, psycopg.Warning):
            raise ModelUnavailable("PostgreSQL could not complete the request. Check the reporting connection and model.") from None

    def sync(self, config_path, reports=None):
        config = json.loads(Path(config_path).read_text(encoding="utf-8-sig"))
        try:
            with self.connection(timeout="60s") as connection:
                catalog = build_catalog(connection, config)
        except (KeyError, TypeError) as error:
            raise CatalogError(f"Invalid model configuration near {error}.") from None
        changed = publish_catalog(self.path, catalog)
        print("Published PostgreSQL models." if changed else "The PostgreSQL model catalog is current.")
        inventory = {key: table for key, table in catalog["tables"].items() if not table.get("internal")}
        visible_tables = inventory.values()
        print(f"Discovered {len(inventory)} reporting relations, {sum(len(t['columns']) for t in visible_tables)} visible columns, "
              f"{sum('primaryKey' in t for t in visible_tables)} primary keys, and "
              f"{sum(r['table'] in inventory for t in visible_tables for r in t['foreignKeys'])} validated foreign keys between them.")
        for message in catalog["issues"]:
            print(message)
        if reports:
            for item in reports.list():
                try:
                    self._resolve(catalog, reports.get(item["id"])["definition"])
                except InvalidDefinition as error:
                    print(f"Dataset {item['name']} ({item['id']}): {error}")
                except FileNotFoundError:
                    continue
        return catalog

    def catalog(self, model_id=None):
        catalog = loaded_catalog(self.path)
        models = catalog["models"]
        summaries = [{"id": model["id"], "label": model["label"]} for model in models.values()]
        if "sales" not in models:
            summaries.append({"id": "sales", "label": "Sales snapshot"})
        model_id = model_id or next(iter(models))
        if model_id == "sales" and model_id not in models:
            return {**self.snapshot.catalog(), "label": "Sales snapshot", "models": summaries}
        if model_id not in models:
            raise ModelChanged("That data model is unavailable. Choose another data model.")
        model = models[model_id]
        preview_date = model.get("previewDate")
        return {**client_catalog(catalog, model), "sourceLabel": self.source_label, "models": summaries, **({"previewDate": {
            "label": model["groups"][model["fields"][preview_date]["via"]]["label"],
            "defaultRange": date_range(date_window(model, [], None, datetime.now())),
        }} if preview_date else {})}

    def _upgrade_sales(self, raw, model):
        if not model["legacySales"]:
            raise ModelChanged("Choose a Sales connection with the original field mappings for this dataset.")
        legacy = self.snapshot.editable_definition(raw)
        scope = self.snapshot.scope
        companies = [LEGACY_COMPANY] if raw["version"] == 1 else scope.get("companies") or [scope["company"]]

        def rule(field, op, value):
            return {"field": field, "op": op, "value": value, "enabled": True}

        # Preserve the original snapshot's row scope explicitly on the migrated draft.
        filters = [rule("sales.reporting_date", "gte", scope["from"]), rule("sales.reporting_date", "lte", scope["through"])]
        existing = []
        for old_rule in legacy.get("filters", []):
            value = old_rule["value"]
            field = model["fields"].get(old_rule["field"], {})
            if old_rule["op"] in ("in", "neq") and isinstance(value, list):
                special = field.get("special", {}).get("values", [])
                normalized = value if old_rule.get("caseSensitive") else [item.casefold() for item in value]
                additions = [special_token(member["key"]) for member in special
                             if (member["raw"] if old_rule.get("caseSensitive") else member["raw"].casefold()) in normalized]
                value = [*value, *additions]
            existing.append({**old_rule, "value": value})
        company_rule = rule("sales.company", "in", companies)
        if company_rule not in existing:
            filters.insert(0, company_rule)
        aggregations = dict(legacy.get("aggregations", {}))
        fields = source_fields(model)
        group_by = legacy.get("groupBy")
        if legacy["mode"] == "summary":
            # Old summaries treated unmapped numeric outputs as Sum.
            for key in legacy["fields"]:
                if key in fields and fields[key].measure and key not in (group_by or ()) and key not in aggregations:
                    aggregations[key] = "sum"
        return {**legacy, "version": DEFINITION_VERSION, "catalogRevision": model["revision"],
                "filters": [*filters, *existing], "aggregations": aggregations}

    def _resolve(self, catalog, raw):
        if not isinstance(raw, dict) or not isinstance(raw.get("source"), str):
            raise InvalidDefinition("The dataset definition has an unsupported format.")
        models = catalog["models"]
        if raw["source"] == "sales" and raw.get("version") in (1, 2):
            if "sales" not in models:
                return None, self.snapshot.definition(raw)
            raw = self._upgrade_sales(raw, models["sales"])
        model = models.get(raw["source"])
        if not model:
            raise ModelChanged("The source model for this dataset is unavailable.")
        old = raw.get("fieldBindings", {})
        if not isinstance(old, dict):
            raise InvalidDefinition("Invalid dataset field bindings.")
        refs = referenced_fields(raw)
        current = {key: field_signature(catalog, model, key) for key in sorted(refs & model["fields"].keys())}
        refreshed = raw.get("catalogRevision") != model["revision"]
        changes = [key for key in sorted(refs) if key not in current or
                   (key in old and old[key] != current[key]) or (refreshed and key not in old)]
        if changes:
            names = ", ".join(changes[:6]) + (", …" if len(changes) > 6 else "")
            raise ModelChanged(f"Review these unavailable or changed fields: {names}.", fields=changes)
        for key, limit in (("fields", 100), ("filters", 64), ("measures", 100)):
            if isinstance(raw.get(key), (dict, list)) and len(raw[key]) > limit:
                raise InvalidDefinition(f"Use no more than {limit} {key} in a dataset.")
        fields = source_fields(model)
        value = {k: v for k, v in raw.items() if k not in ("catalogRevision", "fieldBindings")}
        if value.get("mode") == "summary" and isinstance(value.get("fields"), list):
            aggs = value.get("aggregations", {})
            groups = value.get("groupBy", [])
            if isinstance(aggs, dict) and isinstance(groups, list) and all(isinstance(key, str) for key in groups):
                default_groups = [key for key in value["fields"] if isinstance(key, str) and key in fields
                                  and key not in aggs and key not in groups
                                  and (fields[key].measure or "groupBy" not in value)]
                value["groupBy"] = [*groups, *default_groups]
        definition = validate_definition(value, fields, source=model["id"], versions=(DEFINITION_VERSION,))
        output = definition["fields"] if definition["mode"] == "detail" else summary_fields(definition, fields)
        paths = {model["fields"][key]["via"] for key in output if key in fields}
        if sum(model["groups"][path].get("kind") == "membership" for path in paths) > 1:
            raise InvalidDefinition("Use one produce-category relationship at a time in the output.")
        return model, {**definition, "catalogRevision": model["revision"], "fieldBindings": current}

    def definition(self, raw):
        return self._resolve(loaded_catalog(self.path), raw)[1]

    def editable_definition(self, raw):
        model, definition = self._resolve(loaded_catalog(self.path), raw)
        return editor_filters(definition) if model else self.snapshot.editable_definition(raw)

    def open_definition(self, raw):
        try:
            definition = self.editable_definition(raw)
            window = self.saved_preview_range(definition)
        except (ModelChanged, ModelUnavailable) as error:
            return {"definition": raw, "repair": {"message": str(error), "fields": getattr(error, "fields", [])}}
        return {"definition": definition, **({"previewRange": window} if window else {})}

    def repair_definition(self, raw, replacements):
        catalog = loaded_catalog(self.path)
        if raw["source"] == "sales" and raw["version"] in (1, 2) and "sales" in catalog["models"]:
            raw = self._upgrade_sales(raw, catalog["models"]["sales"])
        try:
            self._resolve(catalog, raw)
        except ModelChanged as error:
            affected = set(error.fields)
        else:
            raise ModelChanged("This dataset can already be edited. Reopen it to use the current model.")
        if not affected or not isinstance(replacements, dict) or set(replacements) != affected:
            raise InvalidDefinition("Choose a replacement for every field listed.")
        model = catalog["models"][raw["source"]]
        targets = list(replacements.values())
        if any(not isinstance(key, str) or key not in model["fields"] for key in targets):
            raise InvalidDefinition("Choose fields from the current data model.")
        if len(targets) != len(set(targets)) or set(targets) & (referenced_fields(raw) - affected):
            raise InvalidDefinition("Each replacement must be different from the other fields already used in the dataset.")

        draft = deepcopy(raw)
        def rename(key):
            return replacements.get(key, key)
        for name in ("fields", "groupBy"):
            if name in draft:
                draft[name] = [rename(key) for key in draft[name]]
        for name in ("filters", "order"):
            for entry in draft.get(name, []):
                entry["field"] = rename(entry["field"])
        for name in ("aggregations", "columnNames"):
            if name in draft:
                draft[name] = {rename(key): value for key, value in draft[name].items()}
        for formula in draft.get("measures", {}).values():
            for term in ("left", "right"):
                if "field" in formula.get(term, {}):
                    formula[term]["field"] = rename(formula[term]["field"])
        draft["catalogRevision"] = model["revision"]
        draft["fieldBindings"] = {key: value for key, value in draft.get("fieldBindings", {}).items() if key not in affected}
        definition = editor_filters(self._resolve(catalog, draft)[1])
        return {"definition": definition, "previewRange": self.saved_preview_range(definition)}

    def saved_preview_range(self, definition):
        model = loaded_catalog(self.path)["models"].get(definition["source"], {})
        window = date_window(model, definition.get("filters", []), None, datetime.now())
        return date_range(window) if window else None

    def preview(self, raw, *, offset=0, limit=PREVIEW_LIMIT, now=None, range_=None, exact_total=False):
        catalog = loaded_catalog(self.path)
        model, definition = self._resolve(catalog, raw)
        if not model:
            return {**self.snapshot.preview(definition, offset=offset, limit=limit, now=now), "modelId": "sales"}
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= PREVIEW_LIMIT:
            raise InvalidDefinition("Invalid dataset page.")
        now = now or datetime.now()
        window = self._window(model, definition.get("filters", []), range_, now)
        with self.connection() as connection:
            return Query(catalog, model, now, window).preview(connection, definition, source_fields(model), offset, limit,
                                                              exact_total=exact_total)

    def _window(self, model, filters, requested, now):
        if self.dsn == LINKED_DSN and "previewDate" not in model:
            raise ModelUnavailable("Synchronize the live models to enable bounded previews.")
        return date_window(model, filters, requested, now)

    def choices(self, payload, *, read=None):
        if not isinstance(payload, dict):
            raise InvalidDefinition("Invalid value search.")
        catalog = loaded_catalog(self.path)
        models = catalog["models"]
        model_id = payload.get("source", next(iter(models)))
        if not isinstance(model_id, str):
            raise InvalidDefinition("Invalid data model.")
        if model_id == "sales" and model_id not in models:
            return self.snapshot.choices(payload, read=read)
        model = models.get(model_id)
        if not model or payload.get("catalogRevision") != model["revision"]:
            raise ModelChanged("The data model changed. Reopen the dataset to load filter values.")
        key, query, offset = payload.get("field"), payload.get("query", ""), payload.get("offset", 0)
        if (not isinstance(key, str) or key not in model["fields"] or not isinstance(query, str)
                or len(query) > 160 or "\x00" in query or type(offset) is not int or not 0 <= offset <= 1_000_000):
            raise InvalidDefinition("Invalid value search.")
        fields = source_fields(model)
        filters = payload.get("filters", [])
        if not isinstance(filters, list) or len(filters) > 64:
            raise InvalidDefinition("Invalid filters for the value search.")
        rules = [rule for rule in validate_filters(filters, fields) if rule["enabled"] and rule.get("scope") != "output"]
        now = datetime.now()
        window = self._window(model, rules, payload.get("dateRange"), now)
        with self.connection(timeout="10s", read=read) as connection:
            return Query(catalog, model, now, window).choices(connection, key, query, offset, fields, rules)
