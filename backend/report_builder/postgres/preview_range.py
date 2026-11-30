"""Validate explicit date ranges from callers of the preview API."""

from datetime import date

from report_builder.dataset_definition import InvalidDefinition


def read_date(value):
    if isinstance(value, str) and len(value) == 10:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() == value:
            return parsed
    raise ValueError("Invalid date")


def date_window(model, requested):
    if requested is None:
        return None
    if not model.get("previewDate"):
        raise InvalidDefinition("This model does not have a preview date range.")
    try:
        start, end = read_date(requested["from"]), read_date(requested["through"])
    except (KeyError, TypeError, ValueError):
        raise InvalidDefinition("Enter both dates for the preview.") from None
    if start > end:
        raise InvalidDefinition("The preview start date must be on or before the end date.")
    return start, end


def date_range(window):
    return {"from": window[0].isoformat(), "through": window[1].isoformat()}
