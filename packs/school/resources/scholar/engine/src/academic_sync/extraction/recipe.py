"""A site recipe: how one table on a class site that Kea has no adapter for is read. Data, never code.

    { "v": 1, "tables": [ { "header": ["Week", "Topic", "Due"], "title": "Topic", "date": "Due", "kind": "" } ] }

`run` turns the page's matching table into pointers (one per row: the row's line number, the title cell, the date
column), which then go through the same checks as an AI's pointers (extraction/pointed.py): the recipe never gives a
date either. A recipe is broken when the table it names is no longer on the page (the page's structure changed),
when it yields nothing, when it yields fewer items than last time, or when the page has dated rows about work that
it did not map. A broken recipe saves nothing: the items read last time stay.
"""

from __future__ import annotations

import hashlib
import re

from academic_sync.extraction import pointed
from academic_sync.extraction.classify import classify_item_type
from academic_sync.models.enums import ItemType

RECIPE_VERSION = 1


def _norm(cell: str) -> str:
    return re.sub(r"\s+", " ", str(cell or "")).strip().lower()


def fingerprint(doc: pointed.Numbered) -> str:
    """The page's structure: each table's header cells, in order. A change here means the page was rebuilt."""
    heads = ["|".join(_norm(c) for c in doc.cells(t.header)) for t in doc.tables if t.header]
    return hashlib.sha256("\n".join(heads).encode("utf-8")).hexdigest()[:16]


def valid(recipe) -> str:
    """Why a recipe isn't one, or ''."""
    if not isinstance(recipe, dict) or recipe.get("v") != RECIPE_VERSION:
        return "it isn't a recipe Kea knows"
    tables = recipe.get("tables")
    if not isinstance(tables, list) or not tables or len(tables) > 12:
        return "it names no table"
    for t in tables:
        if not isinstance(t, dict):
            return "a table in it isn't a table"
        header = t.get("header")
        if not isinstance(header, list) or len(header) < 2 or not all(isinstance(c, str) for c in header):
            return "a table in it has no header"
        heads = [_norm(c) for c in header]
        for key in ("title", "date"):
            if not isinstance(t.get(key), str) or heads.count(_norm(t[key])) != 1:
                return f"its {key} column isn't one column of the header"
        if _norm(t["title"]) == _norm(t["date"]):
            return "the title and the date can't be the same column"
        if t.get("kind") and pointed._kind_of(t.get("kind")) is None:
            return "its kind isn't a kind of work Kea keeps"
    return ""


def from_pointer(doc: pointed.Numbered, answer: dict) -> tuple[dict | None, str]:
    """A recipe from an AI's answer to "which table lists the work": { tables: [{ header_line, title, date, kind? }] }.
    The header cells are read from the page by code; the AI only says which line and which two columns."""
    tables = answer.get("tables") if isinstance(answer, dict) else None
    if not isinstance(tables, list) or not tables:
        return None, "the answer named no table"
    out = []
    for t in tables[:12]:
        if not isinstance(t, dict) or isinstance(t.get("header_line"), bool) or not isinstance(t.get("header_line"), int):
            return None, "a table in the answer has no header line"
        table = next((x for x in doc.tables if x.header == t["header_line"]), None)
        if table is None:
            return None, f"line {t['header_line']} isn't a table's header row"
        out.append({"header": doc.cells(table.header), "title": str(t.get("title") or ""), "date": str(t.get("date") or ""), "kind": str(t.get("kind") or "")})
    recipe = {"v": RECIPE_VERSION, "tables": out}
    why = valid(recipe)
    return (None, why) if why else (recipe, "")


def run(doc: pointed.Numbered, recipe: dict, ctx: pointed.ReadContext, *, last_count: int | None = None, last_fingerprint: str | None = None) -> dict:
    """Run a recipe on a page. → { ok, broken: [why], pointers, mapped_lines, fingerprint }. `pointers` are for
    pointed.check_answer; nothing here reads a date into an item."""
    why = valid(recipe)
    print_now = fingerprint(doc)
    if why:
        return {"ok": False, "broken": [why], "pointers": [], "mapped_lines": [], "fingerprint": print_now}
    broken: list[str] = []
    pointers: list[dict] = []
    mapped: set[int] = set()
    unread: list[tuple[int, str]] = []
    for spec in recipe["tables"]:
        want = [_norm(c) for c in spec["header"]]
        table = next((t for t in doc.tables if t.header and [_norm(c) for c in doc.cells(t.header)] == want), None)
        if table is None:
            broken.append(f"the table with the columns {', '.join(spec['header'])} is no longer on the page")
            continue
        title_at, date_at = want.index(_norm(spec["title"])), want.index(_norm(spec["date"]))
        for row in table.rows:
            cells = doc.cells(row)
            title = cells[title_at].strip() if title_at < len(cells) else ""
            when = cells[date_at] if date_at < len(cells) else ""
            # A row with no title or no date in its date column is a heading or a week with nothing due.
            if not title or not pointed.find_dates(when, ctx):
                continue
            kind = classify_item_type(title) or classify_item_type(doc.text(row))
            if kind is None or kind == ItemType.WEEKLY_READING:
                # The table was pointed at as the one that lists the work: a row the words don't name is work
                # handed in, unless the recipe says what its rows are.
                kind = pointed._kind_of(spec.get("kind")) or ItemType.ASSIGNMENT
            p = {"kind": kind.value, "title": title[:300], "lines": [row], "column": spec["date"]}
            mapped.add(row)
            got = pointed.check_pointer(doc, p, ctx)
            if isinstance(got, pointed.Flag):
                unread.append((row, got.why))
            else:
                pointers.append(p)
    kept = pointers
    if unread:
        broken.append(f"{len(unread)} row{'s' if len(unread) != 1 else ''} can’t be read (line {unread[0][0]}: {unread[0][1]})")
    # Dated lines about graded work outside what the recipe maps: it no longer covers the page.
    left = [w for w in pointed.dated_work_lines(doc, ctx) if w["line"] not in mapped]
    if left:
        broken.append(f"{len(left)} dated line{'s' if len(left) != 1 else ''} about work on the page {'are' if len(left) != 1 else 'is'} not covered (line {left[0]['line']})")
    if not kept and not broken:
        broken.append("it found no work on the page")
    if last_count is not None and len(kept) < last_count:
        broken.append(f"it found {len(kept)} item{'s' if len(kept) != 1 else ''}, fewer than the {last_count} it found last time")
    if last_fingerprint and last_fingerprint != print_now and not broken:
        broken.append("the page's tables changed since the recipe was written")
    return {"ok": not broken, "broken": broken, "pointers": kept, "mapped_lines": sorted(mapped), "fingerprint": print_now}
