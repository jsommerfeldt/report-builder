"""Validate a PostgreSQL value expression and compile it over published model fields."""

from collections import defaultdict
from decimal import Decimal

from pglast import ast, parse_sql
from pglast.parser import ParseError
from psycopg import sql

from report_builder.dataset_definition import InvalidDefinition, check_catalog_aggregation


AGGREGATES = {"sum", "avg", "min", "max", "count", "bool_and", "bool_or", "string_agg"}
FUNCTIONS = {"abs", "ceil", "floor", "round", "trunc", "power", "sqrt", "mod",
             "lower", "upper", "trim", "btrim", "substring", "left", "right",
             "length", "replace", "concat", "concat_ws", "date_trunc", "date_part"}
CASTS = {"numeric", "int2", "int4", "int8", "float4", "float8", "text",
         "varchar", "bool", "date", "timestamp", "interval"}
OPERATORS = {"+", "-", "*", "/", "%", "^", "||", "=", "<>", "<", "<=", ">", ">="}
OUTPUT_TYPES = {"currency": "numeric", "quantity": "numeric", "percent": "numeric",
                "text": "text", "date": "date", "datetime": "timestamp"}


def published_slots(catalog, model):
    slots = []
    for key, field in model["fields"].items():
        role = field["via"]
        group = model["groups"][role]
        table = catalog["tables"][group["table"]]
        if not (table.get("internal") or group.get("internal") or group.get("kind") == "membership" or field.get("aliasOf")):
            slots.append((key, (role, field["column"]), (table["schema"], table["name"], field["column"])))

    # Preserve what each existing role.column expression resolves to. Two fields can project
    # the same source differently, such as Dispatch Date and Dispatch Date and Time.
    owners = {reference: key for key, reference, _ in slots}
    reserved = set(owners) | {source[1:] for _, _, source in slots}
    for key, reference, source in slots:
        if owners[reference] != key:
            role, name = reference[0], model["fields"][key]["id"]
            reference = (role, name)
            suffix = 2
            while reference in reserved:
                reference = (role, f"{name}_{suffix}")
                suffix += 1
            reserved.add(reference)
        yield key, reference, source


def identifier(parts):
    return ".".join('"' + part.replace('"', '""') + '"' for part in parts)


def custom_expression(catalog, model, expression, query=None):
    if not isinstance(expression, str) or not 1 <= len(expression.strip()) <= 2000 or "\x00" in expression:
        raise InvalidDefinition("Enter a SQL expression of 1 to 2,000 characters.")
    try:
        (statement,) = parse_sql("SELECT (" + expression + "\n)")
        template = parse_sql("SELECT (0)")[0].stmt
        if not isinstance(statement.stmt, ast.SelectStmt):
            raise ValueError()
        (target,) = statement.stmt.targetList
        if target.name or target.indirection:
            raise ValueError()
        template.targetList = statement.stmt.targetList
        if template != statement.stmt:
            raise ValueError()
    except (ParseError, TypeError, ValueError, RecursionError):
        raise InvalidDefinition("Enter one valid PostgreSQL expression, such as SUM(sales), for this field.") from None

    aliases, roles = defaultdict(set), {}
    for key, role_path, table_path in published_slots(catalog, model):
        roles[role_path] = key
        for name in (table_path, table_path[1:], table_path[2:]):
            aliases[name].add(key)
    references, direct = set(), set()
    aggregate = False

    def emit(node, aggregation=None):
        nonlocal aggregate

        def sub(part):
            return emit(part, aggregation)

        if isinstance(node, ast.ColumnRef) and all(isinstance(part, ast.String) for part in node.fields):
            name = tuple(part.sval for part in node.fields)
            candidates = {roles[name]} if name in roles else aliases.get(name, set())
            if len(name) == 1 and len(candidates) > 1:
                # Keep unqualified expressions bound to the original column.
                candidates = candidates - {model["fields"][key].get("replacedBy") for key in candidates}
            if len(candidates) != 1:
                hint = "Use the relationship and column shown in the column picker." if candidates else "Choose a column from the column picker."
                raise InvalidDefinition(f"{identifier(name)} is {'ambiguous' if candidates else 'unavailable'}. {hint}")
            (key,) = candidates
            references.add(key)
            if aggregation is None:
                direct.add(key)
            elif aggregation != "filter":
                check_catalog_aggregation(model["fields"][key]["aggregations"], aggregation)
            return query.value(key, label_special=False) if query else sql.SQL("NULL")
        if isinstance(node, ast.A_Const):
            value = node.val
            if node.isnull:
                return sql.SQL("NULL")
            if isinstance(value, ast.Boolean):
                return sql.SQL("TRUE" if value.boolval else "FALSE")
            if isinstance(value, ast.Integer):
                return sql.Literal(value.ival)
            if isinstance(value, ast.Float):
                return sql.SQL("{}::numeric").format(query.param(Decimal(value.fval))) if query else sql.SQL("NULL")
            if isinstance(value, ast.String):
                return query.param(value.sval) if query else sql.SQL("NULL")
        if isinstance(node, ast.A_Expr) and len(node.name) == 1:
            operator = node.name[0].sval
            if node.kind.name == "AEXPR_OP" and operator in OPERATORS:
                token = sql.SQL("OPERATOR(pg_catalog.{})").format(sql.SQL("%%" if operator == "%" else operator))
                left = sub(node.lexpr) if node.lexpr is not None else sql.SQL("")
                return sql.SQL("({} {} {})").format(left, token, sub(node.rexpr))
            if node.kind.name == "AEXPR_NULLIF":
                return sql.SQL("NULLIF({}, {})").format(sub(node.lexpr), sub(node.rexpr))
        if isinstance(node, ast.FuncCall):
            path = tuple(name.sval for name in node.funcname)
            name = path[-1]
            is_aggregate = name in AGGREGATES
            if (path not in ((name,), ("pg_catalog", name)) or name not in FUNCTIONS | AGGREGATES
                    or node.over or node.agg_order or node.agg_within_group or node.func_variadic
                    or (node.agg_distinct or node.agg_filter or node.agg_star) and not is_aggregate
                    or (aggregation and is_aggregate)):
                raise InvalidDefinition("Use supported PostgreSQL functions without window or nested aggregate clauses.")
            aggregate |= is_aggregate
            method = ("unique" if name == "count" and node.agg_distinct else name) if is_aggregate else aggregation
            args = sql.SQL("*") if node.agg_star else sql.SQL(", ").join(
                emit(arg, method) for arg in node.args or ())
            result = sql.SQL("pg_catalog.{}({}{})").format(
                sql.Identifier(name), sql.SQL("DISTINCT " if node.agg_distinct else ""), args)
            if node.agg_filter:
                result += sql.SQL(" FILTER (WHERE {})").format(emit(node.agg_filter, "filter"))
            return result
        if isinstance(node, ast.TypeCast):
            target = node.typeName
            names = tuple(part.sval for part in target.names or ())
            if (names and names[-1] in CASTS and names in ((names[-1],), ("pg_catalog", names[-1]))
                    and not (target.arrayBounds or target.setof or target.pct_type or target.typmods)):
                return sql.SQL("({})::pg_catalog.{}").format(sub(node.arg), sql.Identifier(names[-1]))
        if isinstance(node, ast.CaseExpr):
            parts = [sql.SQL("CASE")]
            if node.arg:
                parts.append(sub(node.arg))
            parts.extend(sql.SQL("WHEN {} THEN {}").format(sub(part.expr), sub(part.result)) for part in node.args)
            if node.defresult:
                parts.append(sql.SQL("ELSE {}").format(sub(node.defresult)))
            return sql.SQL(" ").join([*parts, sql.SQL("END")])
        if isinstance(node, (ast.CoalesceExpr, ast.MinMaxExpr)):
            name = "COALESCE" if isinstance(node, ast.CoalesceExpr) else {"IS_GREATEST": "GREATEST", "IS_LEAST": "LEAST"}[node.op.name]
            return sql.SQL("{}({})").format(sql.SQL(name), sql.SQL(", ").join(map(sub, node.args)))
        if isinstance(node, ast.NullTest):
            return sql.SQL("({} IS {}NULL)").format(sub(node.arg), sql.SQL("NOT " if node.nulltesttype.name == "IS_NOT_NULL" else ""))
        if isinstance(node, ast.BoolExpr):
            if node.boolop.name == "NOT_EXPR":
                return sql.SQL("(NOT {})").format(sub(node.args[0]))
            separator = sql.SQL(" AND " if node.boolop.name == "AND_EXPR" else " OR ")
            return sql.SQL("({})").format(separator.join(map(sub, node.args)))
        raise InvalidDefinition("Use column names, constants, operators, and supported functions in one SQL expression.")

    try:
        result = emit(target.val)
    except RecursionError:
        raise InvalidDefinition("Simplify this SQL expression.") from None
    if aggregate and direct:
        raise InvalidDefinition("Use every column inside an aggregate when the expression summarizes rows.")
    return result, aggregate, references
