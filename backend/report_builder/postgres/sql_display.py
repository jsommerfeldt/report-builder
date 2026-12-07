"""Format generated SQL and mark PostgreSQL tokens for the preview pane."""

from pglast import parse_sql, prettify, scan
from pglast.parser import ParseError


def preview_sql_tokens(statement):
    formatted = statement
    try:
        pretty = prettify(statement, comma_at_eoln=True, preserve_comments=True)
        if parse_sql(pretty) == parse_sql(statement):
            formatted = pretty
        tokens = scan(formatted)
    except ParseError:
        return [(statement, None)]

    parts = []
    offset = 0
    for index, token in enumerate(tokens):
        if offset < token.start:
            parts.append((formatted[offset:token.start], None))
        offset = token.end + 1
        kind = None
        if token.name in ("SCONST", "USCONST", "BCONST", "XCONST"):
            kind = "string"
        elif token.name in ("ICONST", "FCONST"):
            kind = "number"
        elif token.name in ("SQL_COMMENT", "C_COMMENT"):
            kind = "comment"
        elif token.name == "IDENT":
            if index + 1 < len(tokens) and tokens[index + 1].name == "ASCII_40":
                kind = "function"
            elif formatted[token.start] == '"':
                kind = "identifier"
        elif token.kind != "NO_KEYWORD":
            kind = "keyword"
        parts.append((formatted[token.start:offset], kind))
    if offset < len(formatted):
        parts.append((formatted[offset:], None))
    return parts
