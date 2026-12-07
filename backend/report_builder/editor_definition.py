"""Present saved definitions to the editor while retaining their existing output identities."""

from copy import deepcopy


def legacy_measure_ids(definition, fields):
    if definition["mode"] != "summary":
        return {}
    grouped = set(definition.get("groupBy", ()))
    methods = definition.get("aggregations", {})
    used = set(definition.get("measures", {}))
    identities = {}
    for key in sorted(definition["fields"]):
        field = fields.get(key)
        method = methods.get(key)
        if not field or method in ("none", "first", "last"):
            continue
        if not (field.measure and key not in grouped or method == "unique"):
            continue
        stem = "measure.legacy_" + key.replace(".", "_", 1)[:62]
        identity = stem
        suffix = 2
        while identity in used:
            identity = f"{stem}_{suffix}"
            suffix += 1
        used.add(identity)
        identities[key] = identity
    return identities


def editor_definition(definition, fields, labels=None):
    draft = deepcopy(definition)
    methods = draft.get("aggregations", {})
    names = draft.get("columnNames", {})
    identities = legacy_measure_ids(definition, fields)
    prefixes = {"avg": "Average of ", "min": "Minimum of ", "max": "Maximum of ",
                "median": "Median of ", "count": "Count of ", "unique": "Unique count of "}
    for key, identity in identities.items():
        method = methods.pop(key, "sum")
        field = fields[key]
        label = (labels or {}).get(key, field.label)
        draft.setdefault("measures", {})[identity] = {
            "name": names.get(key, prefixes.get(method, "") + label)[:80],
            "format": "currency" if field.kind == "currency" and method not in ("count", "unique") else "quantity",
            "left": {"field": key, "aggregation": method},
        }
    for rule in draft.get("filters", ()):
        if rule.get("scope") == "output":
            rule["field"] = identities.get(rule["field"], rule["field"])
        if rule["op"] in ("eq", "neq") and isinstance(rule["value"], str):
            rule.update(op="in" if rule["op"] == "eq" else "neq", value=[rule["value"]])
    for item in draft.get("order", ()):
        item["field"] = identities.get(item["field"], item["field"])
    input_fields = {rule["field"] for rule in draft.get("filters", ())}
    for old in identities.keys() - input_fields:
        names.pop(old, None)
    draft["fields"] = [identities.get(key, key) for key in draft["fields"]]
    if draft["mode"] == "detail":
        for key in list(methods):
            if fields[key].measure and methods[key] != "none":
                del methods[key]
    draft["groupBy"] = [key for key in draft["fields"] if key in fields and key not in methods
                        and (fields[key].measure or "groupBy" not in definition or key in definition["groupBy"])]
    return draft
