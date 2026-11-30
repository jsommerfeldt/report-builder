"""Date and row limits for queries against PostgreSQL reporting models."""

from datetime import date, timedelta

from report_builder.dataset_definition import InvalidDefinition, relative_range
from report_builder.postgres.catalog import field_definition, special_token


DEFAULT_DAYS = 7


def read_date(value):
    if isinstance(value, str) and len(value) == 10:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() == value:
            return parsed
    raise ValueError("Invalid date")


def date_window(model, rules, requested, now):
    key = model.get("previewDate")
    if not key:
        if requested is not None:
            raise InvalidDefinition("This model does not have a preview date range.")
        return None
    if requested is not None:
        try:
            start, end = read_date(requested["from"]), read_date(requested["through"])
        except (KeyError, TypeError, ValueError):
            raise InvalidDefinition("Enter both dates for the preview.") from None
        if start > end:
            raise InvalidDefinition("The preview start date must be on or before the end date.")
        return start, end

    field = model["fields"][key]
    start, end = date.min, date.max
    for rule in rules:
        spec = model["fields"].get(rule["field"], {})
        if (not rule["enabled"] or rule.get("scope") == "output" or
                (spec.get("via"), spec.get("column")) != (field["via"], field["column"])):
            continue
        op, value = rule["op"], rule["value"]
        try:
            if op in ("in", "eq"):
                special = {special_token(item["key"]): item["raw"] for item in field.get("special", {}).get("values", ())}
                values = [read_date(special.get(item, item)) for item in (value if isinstance(value, list) else [value])]
                start, end = max(start, min(values)), min(end, max(values))
            elif op in ("gte", "gt"):
                start = max(start, read_date(value) + timedelta(days=op == "gt"))
            elif op in ("lte", "lt"):
                end = min(end, read_date(value) - timedelta(days=op == "lt"))
            elif op == "relative":
                lower, upper = map(read_date, relative_range(field_definition(field), value, now))
                start, end = max(start, lower), min(end, upper - timedelta(days=1))
        except (TypeError, ValueError, OverflowError):
            continue
    if date.min < start <= end < date.max:
        return start, end
    # For an older upper bound, end the sample at that date. A future lower
    # bound similarly gets its own sample instead of an empty recent window.
    today = now.date()
    last = min(today, end)
    if start >= last:
        first = min(start, end)
        return first, min(end, first + timedelta(days=min(DEFAULT_DAYS - 1, (date.max - first).days)))
    first = last - timedelta(days=min(DEFAULT_DAYS - 1, (last - start).days))
    return first, last


def date_range(window):
    return {"from": window[0].isoformat(), "through": window[1].isoformat()}
