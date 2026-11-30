"""Report definitions and the pilot's explicit sales relationship catalog."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
import re


LEGACY_COLUMNS = {
    "fact_sales": ("time_key", "company_key", "it_key", "lot_key", "reporting_date",
                   "customer_key", "product_key", "sales", "creditsales", "shipquantitycseq"),
    "dim_customers": ("customer_key", "customercompany", "customer", "customername", "shippingcity", "shippingstate"),
    "dim_products": ("product_key", "productcompany", "productnumber", "productdesc", "packaging"),
}
CSV_COLUMNS = {
    "fact_sales": (*LEGACY_COLUMNS["fact_sales"], "company", "trip_key"),
    "dim_customers": (*LEGACY_COLUMNS["dim_customers"], "customerregiondescription", "shippingzip", "salesparentcustomername"),
    "dim_products": (*LEGACY_COLUMNS["dim_products"], "departmentdescription", "commoditydescription", "classdescription"),
    "dim_trips": ("trip_key", "tripnumber", "tripdescription", "dispatchdate"),
}
CSV_COLUMNS_WITH_DATETIME = {**CSV_COLUMNS, "dim_trips": (*CSV_COLUMNS["dim_trips"], "dispatchdatetime")}
CSV_COLUMNS_WITH_WAREHOUSES = {
    **CSV_COLUMNS_WITH_DATETIME,
    "fact_sales": (*CSV_COLUMNS["fact_sales"], "warehouse_key"),
    "dim_warehouses": ("warehouse_key", "warehousecompany", "warehouse", "warehousedesc"),
}
COMPANIES = ("0001", "0030")
LEGACY_COMPANY = "0030"
ENTITIES = {"sales": "Sales", "customer": "Customers", "product": "Products", "trip": "Trips", "warehouse": "Warehouses",
            "measure": "Measures"}
SALES_GRAIN = ("time_key", "company_key", "it_key", "lot_key")
# entity -> (CSV relation, fact foreign key, dimension primary key)
RELATIONSHIPS = {
    "customer": ("dim_customers", "customer_key", "customer_key"),
    "product": ("dim_products", "product_key", "product_key"),
    "trip": ("dim_trips", "trip_key", "trip_key"),
    "warehouse": ("dim_warehouses", "warehouse_key", "warehouse_key"),
}


@dataclass(frozen=True)
class Field:
    entity: str
    column: str
    label: str
    kind: str = "text"
    aggregations: tuple[str, ...] | None = None
    special_values: tuple[str, ...] = ()

    @property
    def id(self):
        return f"{self.entity}.{self.column}"

    @property
    def measure(self):
        return self.kind in ("currency", "quantity", "percent")


FIELDS = (
    Field("sales", "company", "Sales Company"),
    Field("sales", "reporting_date", "Reporting Date", "date"),
    Field("sales", "sales", "Sales", "currency"),
    Field("sales", "creditsales", "Credit Sales", "currency"),
    Field("sales", "shipquantitycseq", "Shipped Case Equivalents", "quantity"),
    Field("customer", "customer", "Customer Number"),
    Field("customer", "customername", "Customer Name"),
    Field("customer", "shippingcity", "Shipping City"),
    Field("customer", "shippingstate", "Shipping State"),
    Field("customer", "customercompany", "Customer Company"),
    Field("customer", "customerregiondescription", "Customer Region"),
    Field("customer", "shippingzip", "Shipping ZIP"),
    Field("customer", "salesparentcustomername", "Sales Parent Customer"),
    Field("product", "productnumber", "Product Number"),
    Field("product", "productdesc", "Product Description"),
    Field("product", "packaging", "Packaging"),
    Field("product", "productcompany", "Product Company"),
    Field("product", "departmentdescription", "Department"),
    Field("product", "commoditydescription", "Commodity"),
    Field("product", "classdescription", "Class"),
    Field("trip", "tripnumber", "Trip Number"),
    Field("trip", "tripdescription", "Trip Description"),
    Field("trip", "dispatchdate", "Dispatch Date", "date"),
    Field("trip", "dispatchdatetime", "Dispatch Date and Time", "datetime"),
    Field("warehouse", "warehouse", "Warehouse Code"),
    Field("warehouse", "warehousedesc", "Warehouse Name"),
    Field("warehouse", "warehousecompany", "Warehouse Company"),
)
BY_ID = {field.id: field for field in FIELDS}
MEASURES = tuple(field.column for field in FIELDS if field.measure)
BASE_NUMERIC_AGGREGATIONS = ("sum", "avg", "min", "max", "count")
MEASURE_AGGREGATIONS = (*BASE_NUMERIC_AGGREGATIONS, "median", "unique")
NUMERIC_AGGREGATIONS = (*BASE_NUMERIC_AGGREGATIONS, "none")
DIMENSION_AGGREGATIONS = ("first", "last", "count", "unique")
DECIMAL_PATTERN = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)")
PREVIEW_LIMIT = 50
STARTER = {"version": 1, "source": "sales", "mode": "summary",
           "fields": ["customer.shippingstate", "product.productnumber", "sales.sales", "sales.shipquantitycseq"],
           "order": [{"field": "sales.sales", "direction": "desc", "priority": 1}]}


class InvalidDefinition(ValueError):
    pass


class ModelChanged(InvalidDefinition):
    """The requested data model and its current bindings differ."""

    def __init__(self, message, *, fields=()):
        super().__init__(message)
        self.fields = fields


class ModelUnavailable(RuntimeError):
    """The configured PostgreSQL model cannot serve the request."""

    def __init__(self, message, *, action="retry"):
        super().__init__(message)
        self.action = action


def measure_summarizes(measure):
    return measure.get("aggregate", True)


def validate_measures(measures, source_fields=BY_ID, *, allow_sql=False):
    if not isinstance(measures, dict):
        raise InvalidDefinition("Invalid dataset measures.")

    def validate_aggregate(term, *, numeric_only):
        if not isinstance(term, dict) or set(term) != {"field", "aggregation"}:
            raise InvalidDefinition("Choose a source field and aggregation for the measure.")
        field = source_fields.get(term["field"]) if isinstance(term["field"], str) else None
        if not field or (numeric_only and not field.measure):
            raise InvalidDefinition("Choose an available source field. Arithmetic requires numeric fields.")
        options = field.aggregations
        if options is None:
            options = MEASURE_AGGREGATIONS if field.measure else ("unique",)
        if term["aggregation"] not in options:
            raise InvalidDefinition("Choose an aggregation supported by the source field.")

    for key, measure in measures.items():
        if not isinstance(key, str) or not re.fullmatch(r"measure\.[a-zA-Z0-9_-]{1,80}", key):
            raise InvalidDefinition("Invalid measure ID.")
        required = {"name", "format", "left"}
        if not isinstance(measure, dict):
            raise InvalidDefinition("Incomplete measure formula.")
        name = measure.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80 or re.search(r"[\x00-\x1f\x7f]", name):
            raise InvalidDefinition("Enter a measure name of 1 to 80 characters.")
        if "expression" in measure and allow_sql:
            if (set(measure) != {"name", "format", "expression", "aggregate"}
                    or measure["format"] not in ("currency", "quantity", "percent", "text", "date", "datetime")
                    or type(measure["aggregate"]) is not bool):
                raise InvalidDefinition("Choose a valid name and result format for the custom field.")
            continue
        if set(measure) not in (required, required | {"operator", "right"}):
            raise InvalidDefinition("Incomplete measure formula.")
        if measure["format"] not in ("currency", "quantity", "percent"):
            raise InvalidDefinition("Choose a measure display format.")
        validate_aggregate(measure["left"], numeric_only="operator" in measure)
        if "operator" in measure:
            if measure["operator"] not in ("+", "-", "*", "/"):
                raise InvalidDefinition("Choose a supported measure operation.")
            right = measure["right"]
            if isinstance(right, dict) and set(right) == {"constant"}:
                value = right["constant"]
                if not isinstance(value, str) or len(value) > 160 or not DECIMAL_PATTERN.fullmatch(value):
                    raise InvalidDefinition("Enter a decimal number for the measure constant.")
            else:
                validate_aggregate(right, numeric_only=True)
    return {key: {**m, "name": m["name"].strip()} for key, m in measures.items()}


def dataset_fields(measures, source_fields=BY_ID):
    return {**source_fields, **{key: Field("measure", key.split(".", 1)[1], m["name"], m["format"])
                               for key, m in measures.items()}}


def describe_table(entity, relation, column_names, primary_key, references):
    """Describe the snapshot columns in their export order, including non-reportable keys."""
    type_names = {"currency": "decimal", "quantity": "decimal", "percent": "decimal", "datetime": "timestamp"}
    columns = []
    for name in column_names:
        field = BY_ID.get(f"{entity}.{name}")
        kind = field.kind if field else "text"
        if field:
            label = field.label
        elif name == "it_key":
            label = "Transaction Key"
        else:
            label = name.replace("_", " ").title()
        column = {"name": name, "label": label, "type": type_names.get(kind, kind)}
        if name in primary_key:
            column.update(type="integer", primaryKey=True)
        if name in references:
            column.update(type="integer", references=references[name])
        columns.append(column)
    return {"id": entity, "label": ENTITIES[entity], "relation": relation, "columns": columns}


def filter_operand(field, value, *, case_sensitive=False, allow_special=False):
    if allow_special and value in field.special_values:
        return value
    if field.measure:
        if not DECIMAL_PATTERN.fullmatch(value):
            raise InvalidDefinition("Enter a decimal number for " + field.label + ".")
        return Decimal(value)
    if field.kind == "date":
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            raise InvalidDefinition("Enter a valid date for " + field.label + ".") from None
    if field.kind == "datetime":
        try:
            if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]{1,6})?)?", value):
                raise ValueError
            return datetime.fromisoformat(value)
        except ValueError:
            raise InvalidDefinition("Enter a valid local date and time for " + field.label + ".") from None
    return value if case_sensitive else value.casefold()


def relative_range(field, value, now):
    amount, unit, direction = value["amount"], value["unit"], value["direction"]
    if unit == "hours":
        span = timedelta(hours=amount)
        return (now - span, now) if direction == "last" else (now, now + span)
    days = amount * (7 if unit == "weeks" else 1)
    today = now.date()
    start = today - timedelta(days=days-1) if direction == "last" else today
    end = start + timedelta(days=days)
    if field.kind == "datetime":
        return datetime.combine(start, time.min), datetime.combine(end, time.min)
    return start.isoformat(), end.isoformat()


def validate_filters(rules, fields=BY_ID):
    if not isinstance(rules, list):
        raise InvalidDefinition("Filters must be a list of rules.")
    for rule in rules:
        if not isinstance(rule, dict) or set(rule) - {"caseSensitive", "scope"} != {"field", "op", "value", "enabled"}:
            raise InvalidDefinition("Invalid filter format.")
        key, op, value = rule["field"], rule["op"], rule["value"]
        if not isinstance(key, str) or key not in fields or type(rule["enabled"]) is not bool:
            raise InvalidDefinition("Choose an available filter field.")
        field = fields[key]
        scope = rule.get("scope", "input")
        if field.entity == "measure" and scope != "output":
            raise InvalidDefinition("A measure filters Output rows.")
        if scope not in ("input", "output") or (scope == "output" and not field.measure and field.entity != "measure"):
            raise InvalidDefinition("Choose Input rows or Output rows. Output rows requires a numeric column.")
        if "caseSensitive" in rule and (type(rule["caseSensitive"]) is not bool or
                field.kind != "text" or op not in ("in", "eq", "neq", "contains", "not_contains", "starts_with", "ends_with")):
            raise InvalidDefinition("Match case is available only for text comparisons.")
        if op == "relative":
            units = {"date": ("days", "weeks"), "datetime": ("hours", "days", "weeks")}.get(field.kind, ())
            if (not isinstance(value, dict) or set(value) != {"amount", "unit", "direction"}
                    or type(value["amount"]) is not int or not 1 <= value["amount"] <= 365
                    or value["unit"] not in units or value["direction"] not in ("last", "next")):
                raise InvalidDefinition("Choose a relative period between 1 and 365 for a date or date and time field.")
            continue
        if op == "in" or (op == "neq" and isinstance(value, list)):
            if not isinstance(value, list) or not 1 <= len(value) <= 256:
                raise InvalidDefinition("Select between 1 and 256 filter values.")
            for item in value:
                if not isinstance(item, str) or not item.strip() or len(item) > 160:
                    raise InvalidDefinition("Each filter value must be 1 to 160 characters.")
                filter_operand(field, item, allow_special=True)
            continue
        allowed = ("eq", "neq", "contains", "not_contains", "starts_with", "ends_with", "blank") if field.kind == "text" else (
            "eq", "neq", "gt", "gte", "lt", "lte", "blank")
        if op not in allowed or not isinstance(value, str) or len(value) > 160:
            raise InvalidDefinition("Unsupported filter condition.")
        if op != "blank":
            if not value.strip():
                raise InvalidDefinition("Enter a filter value.")
            filter_operand(field, value, allow_special=op in ("eq", "neq"))
    return rules


def summary_fields(definition, source_fields=BY_ID):
    group_by = definition.get("groupBy")
    aggregations = definition.get("aggregations", {})
    measures = definition.get("measures", {})
    return [key for key in definition["fields"] if
            key in measures or (aggregations.get(key) != "none" if source_fields[key].measure
             else key in aggregations or group_by is None or key in group_by)]


def validate_definition(value, source_fields=BY_ID, *, source="sales", versions=(1, 2), allow_sql=False):
    if (not isinstance(value, dict)
            or set(value) - {"filters", "order", "groupBy", "aggregations", "columnNames", "measures"}
            != {"version", "source", "mode", "fields"}):
        raise InvalidDefinition("The dataset definition has an unsupported format.")
    if type(value["version"]) is not int or value["version"] not in versions or value["source"] != source:
        raise InvalidDefinition("The dataset source or definition version is unavailable.")
    if value["mode"] not in ("detail", "summary"):
        raise InvalidDefinition("Choose a detail or summary preview.")
    measures = validate_measures(value.get("measures", {}), source_fields, allow_sql=allow_sql)
    fields = dataset_fields(measures, source_fields)
    ids = value["fields"]
    if not isinstance(ids, list) or not 1 <= len(ids) <= len(fields):
        raise InvalidDefinition("Choose at least one available field.")
    if any(not isinstance(key, str) or key not in fields for key in ids) or len(set(ids)) != len(ids):
        raise InvalidDefinition("Each selected field must be available and appear once.")
    result = {"version": value["version"], "source": source, "mode": value["mode"], "fields": list(ids)}
    if measures:
        result["measures"] = measures
        if value["mode"] == "detail" and any(key in measures and measure_summarizes(measures[key]) for key in ids):
            raise InvalidDefinition("Select grouped results to display a measure.")
    if "filters" in value:
        result["filters"] = validate_filters(value["filters"], fields)
    if "columnNames" in value:
        names = value["columnNames"]
        available = set(ids) | {rule["field"] for rule in result.get("filters", ())}
        if not isinstance(names, dict) or any(
            key not in available or not isinstance(name, str) or not 1 <= len(name.strip()) <= 80
            or re.search(r"[\x00-\x1f\x7f]", name)
            for key, name in names.items()
        ):
            raise InvalidDefinition("Enter a name of 1 to 80 characters for a column used in the dataset.")
        if names:
            result["columnNames"] = {key: name.strip() for key, name in names.items()}
    if "groupBy" in value:
        group_by = value["groupBy"]
        dimensions = set(ids) - measures.keys()
        if (not isinstance(group_by, list) or len(group_by) > len(dimensions)
                or any(not isinstance(key, str) or key not in dimensions for key in group_by)
                or len(set(group_by)) != len(group_by)):
            raise InvalidDefinition("Group by selected source columns, each at most once.")
        result["groupBy"] = list(group_by)
    if "aggregations" in value:
        aggregations = value["aggregations"]
        if not isinstance(aggregations, dict) or any(
            key not in ids or key in measures for key in aggregations
        ):
            raise InvalidDefinition("Choose a supported aggregation for each selected column.")
        for key, method in aggregations.items():
            field = fields[key]
            allowed = NUMERIC_AGGREGATIONS if field.measure else DIMENSION_AGGREGATIONS
            if method not in allowed or (field.aggregations is not None and method != "none"
                                         and method not in field.aggregations):
                raise InvalidDefinition("Choose a supported aggregation for " + field.label + ".")
        if aggregations:
            if any(fields[key].measure and key in aggregations for key in result.get("groupBy", ())):
                raise InvalidDefinition("A numeric column cannot be both grouped and aggregated.")
            result["aggregations"] = dict(aggregations)
    output_ids = summary_fields(result, source_fields) if result["mode"] == "summary" else ids
    if not output_ids:
        raise InvalidDefinition("Choose a column to group by or a numeric column to aggregate.")
    if any(rule.get("scope") == "output" and rule["field"] not in output_ids for rule in result.get("filters", ())):
        raise InvalidDefinition("Show the numeric column in the dataset output to filter its output values.")
    if "order" in value:
        order = value["order"]
        if not isinstance(order, list) or len(order) > len(ids):
            raise InvalidDefinition("Invalid output order.")
        by_field = {}
        for item in order:
            if (not isinstance(item, dict) or set(item) - {"enabled", "priority"} != {"field", "direction"}
                    or not isinstance(item["field"], str) or item["field"] not in ids or item["field"] in by_field
                    or type(item.get("enabled", True)) is not bool
                    or item["direction"] not in ("asc", "desc")):
                raise InvalidDefinition("Order by each output field at most once.")
            by_field[item["field"]] = item
        # Older definitions used column order for precedence. Assign ranks on read.
        legacy_sequence = [by_field[key] for key in ids if key in by_field]
        active = [item for item in legacy_sequence if item.get("enabled", True)]
        inactive = [item for item in legacy_sequence if not item.get("enabled", True)]
        if any("priority" in item for item in inactive):
            raise InvalidDefinition("Only enabled sort fields can have a priority.")
        if any("priority" in item for item in active):
            ranks = [item.get("priority") for item in active]
            if any(type(rank) is not int for rank in ranks) or sorted(ranks) != list(range(1, len(active)+1)):
                raise InvalidDefinition("Sort priorities must run from 1 to the number of enabled fields, without repeats.")
            active.sort(key=lambda item: item["priority"])
        result["order"] = [{**item, "priority": rank} for rank, item in enumerate(active, 1)] + inactive
    return result
