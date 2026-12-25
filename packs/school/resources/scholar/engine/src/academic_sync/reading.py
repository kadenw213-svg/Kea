"""Class reading where the AI points and code checks: the store and the commands' work.

Kea fetches a class's documents and pages itself and hands each changed one to the person's AI as numbered lines
(`prepare`). The AI's pointers come back here (`save_reading`): extraction/pointed.py checks each one and reads its
date, and what passes is saved through the same doors as every other item (repository.upsert_academic_item, with its
overwrite and downgrade guards and the item history), each with one typed origin (`item_origins`). What does not
pass is a flag on the unresolved list. Source precedence (reconciliation/precedence.py) decides between two dates
for the same work; the class site's own record always wins and a disagreement is shown, never saved as two items.

`audit_course` needs no AI: it runs on every sync from what was saved.
"""

from __future__ import annotations

import hashlib
import re
import uuid
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy import text as sql

from academic_sync.db import repository
from academic_sync.db.orm import (
    AcademicItemRow,
    ItemOriginRow,
    ReadingDocumentRow,
    SourceRow,
    UnresolvedReferenceRow,
)
from academic_sync.extraction import pointed
from academic_sync.extraction import recipe as recipe_mod
from academic_sync.models.domain import AcademicItem, Course, Source, UnresolvedReference
from academic_sync.models.enums import ItemStatus, ItemType, SourceType, UnresolvedReferenceKind
from academic_sync.reconciliation import precedence
from academic_sync.reconciliation.fingerprint import compute_fingerprint

READING_VERSION = f"pointed-{pointed.POINTED_VERSION}"
_LIVE = ("clear", "synced")
_FLAG_KIND = {
    "weekday": UnresolvedReferenceKind.CONFLICTING_SOURCES,
    "conflict": UnresolvedReferenceKind.CONFLICTING_SOURCES,
    "two_dates": UnresolvedReferenceKind.CONFLICTING_SOURCES,
    "no_date": UnresolvedReferenceKind.MISSING_DATE,
    "rule_holiday": UnresolvedReferenceKind.DERIVED_DATE_BROKEN_BY_HOLIDAY,
}
# Flags a person can settle with one click: the item is all there, it only needs their yes.
CONFIRMABLE = ("suggestion", "unverified")


def _now() -> datetime:
    return datetime.now(UTC)


def _naive(at: datetime | None) -> datetime:
    """A time for comparing: the database gives times without a zone, the clock gives them with one."""
    if at is None:
        return datetime.min
    return at.astimezone(UTC).replace(tzinfo=None) if at.tzinfo else at


def _hash(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


def context_for(session, course: Course, source_type: str = "other") -> pointed.ReadContext:
    from academic_sync.cli import _parse_time
    from academic_sync.config import get_config

    due = repository.get_preference(session, "default_due_time", default=get_config().deadlines.default_due_time)
    year = course.start_date.year if course.start_date else (course.end_date.year if course.end_date else datetime.now().year)
    return pointed.ReadContext(reference_year=year, term_start=course.start_date, term_end=course.end_date, default_due_time=_parse_time(str(due)), source_type=source_type)


def _live_items(session, course: Course) -> list[AcademicItem]:
    return [i for i in repository.list_items_for_course(session, course.id) if not i.superseded_by_id and i.status.value in _LIVE]


def no_class_dates(session, course: Course) -> set[date]:
    out: set[date] = set()
    for i in _live_items(session, course):
        if i.item_type in (ItemType.BREAK, ItemType.NO_CLASS) and i.date:
            last = i.date_range_end or i.date
            d = i.date
            while d <= last and len(out) < 400:
                out.add(d)
                d += timedelta(days=1)
    return out


def meeting_dates(session, course: Course) -> set[date]:
    return {i.date for i in _live_items(session, course) if i.date and i.item_type.is_routine_meeting}


def _source_type(value: str) -> SourceType:
    try:
        return SourceType(str(value or "other"))
    except ValueError:
        return SourceType.OTHER


def _when(value) -> datetime | None:
    """A posting time Kea read from the class site (ISO), as a plain UTC time; None when it isn't one."""
    try:
        t = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    return t.astimezone(UTC).replace(tzinfo=None) if t.tzinfo else t


def _doc_key(doc: dict) -> str:
    return str(doc.get("key") or doc.get("url") or doc.get("title") or "document")[:400]


def prepare(session, course: Course, doc: dict) -> dict:
    """A document as the AI is sent it, and whether this exact text was read already."""
    text = str(doc.get("text") or "")
    numbered = pointed.number_lines(text)
    ctx = context_for(session, course, str(doc.get("source_type") or "other"))
    known = session.execute(
        select(ReadingDocumentRow).where(
            ReadingDocumentRow.course_id == course.id,
            ReadingDocumentRow.document_key == _doc_key(doc),
            ReadingDocumentRow.content_hash == _hash(text),
            ReadingDocumentRow.version == READING_VERSION,
            ReadingDocumentRow.current.is_(True),
        )
    ).scalars().first()
    work = pointed.dated_work_lines(numbered, ctx)
    lo, hi = pointed.term_window(ctx)
    return {
        "key": _doc_key(doc),
        "hash": _hash(text),
        "lines": len(numbered.lines),
        "tables": len(numbered.tables),
        "numbered": pointed.render(numbered),
        "work_lines": [w["line"] for w in work],
        "dated_lines": sum(1 for n in range(1, len(numbered.lines) + 1) if pointed.find_dates(numbered.text(n), ctx)),
        "term": {"from": lo.isoformat() if lo else None, "to": hi.isoformat() if hi else None, "year": ctx.reference_year},
        "known": known is not None and known.state == "pointed",
        "state": known.state if known is not None else None,
        "kinds": [k.value for k in ItemType if k != ItemType.WEEKLY_READING],
        "rules": list(pointed.RULE_TYPES),
        "fingerprint": recipe_mod.fingerprint(numbered),
    }


# ---------------------------------------------------------------------------
# Saving one checked item
# ---------------------------------------------------------------------------


def _origin_of(session, row: AcademicItemRow) -> str:
    """An item's origin: its saved one, else what its own record shows (an item with no document behind it that was
    added from the class site's lists is a record)."""
    o = session.get(ItemOriginRow, row.id)
    if o is not None:
        return o.origin_type
    if not (row.source_ids_json or []) and re.match(r"^(D2L|Canvas|Brightspace|Moodle|Blackboard)\b.*\b(assignment folder|quiz|discussion topic)\b", row.source_wording or ""):
        return "record"
    return "lines"


def _is_extension(session, row: AcademicItemRow) -> bool:
    """Whether the item's date was ever set from the student's own extended due date (the item history says so)."""
    from sqlalchemy.exc import OperationalError

    try:
        with session.begin_nested():
            hit = session.execute(sql("SELECT 1 FROM item_events WHERE row_id = :i AND reason LIKE 'Your own due date%' LIMIT 1"), {"i": row.id}).first()
    except OperationalError:  # a database from before the item history
        return False
    return hit is not None


def _set_origin(session, row: AcademicItemRow, c: pointed.Checked, source_id: str | None, key: str, *, verified: bool = True, posted: datetime | None = None) -> None:
    o = session.get(ItemOriginRow, row.id)
    if o is None:
        o = ItemOriginRow(item_id=row.id, course_id=row.course_id, origin_type=c.origin)
        session.add(o)
    o.origin_type = c.origin
    o.source_id = source_id
    o.document_key = key
    o.lines_json = list(c.lines)
    o.wording = c.wording[:1000]
    o.how = c.how
    o.rule = c.rule or None
    o.reason = c.reason or None
    o.verified = verified
    o.stated_at = posted
    o.updated_at = _now()


def _item_from(course: Course, c: pointed.Checked, source_id: str | None) -> AcademicItem:
    from academic_sync.extraction.pipeline import _fingerprint_disambiguator

    now = datetime.now()
    return AcademicItem(
        id=uuid.uuid4().hex,
        course_id=course.id,
        source_ids=[source_id] if source_id else [],
        item_type=c.kind,
        title=c.title,
        date=c.date,
        start_time=c.start_time,
        due_time=c.due_time,
        date_range_end=c.date_range_end,
        status=ItemStatus.CLEAR,
        confidence=0.8,
        is_derived=c.origin == "rule",
        derivation_rule=c.reason if c.origin == "rule" else None,
        source_wording=c.wording[:1000],
        first_seen=now,
        last_seen=now,
        source_hash=_hash(c.wording),
        fingerprint=compute_fingerprint(course.id, c.kind.value, c.title, disambiguator=_fingerprint_disambiguator(c.kind, c.title, c.date, None)),
    )


def _row_source_type(session, row: AcademicItemRow) -> tuple[SourceType, datetime]:
    for sid in reversed(row.source_ids_json or []):
        s = session.get(SourceRow, sid)
        if s is not None:
            return _source_type(s.source_type), s.retrieved_at or row.first_seen
    return SourceType.OTHER, row.first_seen


def store_item(session, course: Course, c: pointed.Checked, source: SourceRow | None, key: str, *, verified: bool = True, posted: datetime | None = None) -> dict:
    """Save one checked item. → { action, item_id, ... }. action: created, same, updated, kept (the calendar's date
    stands) or conflict (two dates for the same work that code can't choose between: shown, never saved twice)."""
    from academic_sync.cli import _ident, _same_undated, _same_work, _set_event_context

    source_id = source.id if source is not None else None
    stype = _source_type(source.source_type) if source is not None else SourceType.OTHER
    item = _item_from(course, c, source_id)
    row = repository.find_item_for_upsert(session, item)
    if row is not None and not repository.same_work_title(row.title, item.title):
        row = None
    if row is None:
        live = _live_items(session, course)
        hit = next((e for e in live if _same_work(item, e)), None)
        if hit is None and _ident(item.title):
            hit = next((e for e in live if e.date and e.item_type == item.item_type and _same_undated(item, e) and repository.same_work_title(e.title, item.title)), None)
        if hit is not None:
            row = session.get(AcademicItemRow, hit.id)
    out = {"title": c.title, "kind": c.kind.value, "date": c.date.isoformat(), "origin": c.origin}
    if row is None:
        _set_event_context(f"Read from “{source.title if source is not None else key}”, lines {', '.join(map(str, c.lines))}" + (f": {c.reason}" if c.reason else ""))
        row = repository.upsert_academic_item(session, item)
        _set_origin(session, row, c, source_id, key, verified=verified, posted=posted)
        return {**out, "action": "created", "item_id": row.id}
    if row.status in ("cancelled", "superseded") or row.superseded_by_id:
        return {**out, "action": "kept", "item_id": row.id, "why": "it was taken off the calendar on purpose"}
    origin = _origin_of(session, row)
    old_type, old_at = _row_source_type(session, row)

    def cite() -> None:
        if source_id and source_id not in (row.source_ids_json or []):
            row.source_ids_json = [*(row.source_ids_json or []), source_id]

    if row.date == c.date:
        cite()
        if session.get(ItemOriginRow, row.id) is None or session.get(ItemOriginRow, row.id).document_key == key:
            _set_origin(session, row, c, source_id, key, verified=verified, posted=posted)
        return {**out, "action": "same", "item_id": row.id}
    was = row.date.isoformat() if row.date else None
    if row.date is None:
        winner, reason = c.date, "the calendar had no date for it"
    elif origin == "record":
        return {**out, "action": "conflict", "item_id": row.id, "calendar_date": was, "why": f"the class site's own record has {was} for “{row.title}”; this document says {c.date.isoformat()}"}
    elif _is_extension(session, row):
        return {**out, "action": "kept", "item_id": row.id, "calendar_date": was, "why": "the calendar has the student's own extended date"}
    else:
        o = session.get(ItemOriginRow, row.id)
        if o is not None and o.document_key == key:
            winner, reason = c.date, "the same page, read again, now gives this date"
        elif c.origin == "change" and o is not None and o.origin_type == "change":
            # Two announcements about the same work: the one posted later stands. Without both posting times
            # there is nothing to choose by.
            if posted is None or o.stated_at is None or posted == o.stated_at:
                return {**out, "action": "conflict", "item_id": row.id, "calendar_date": was, "why": f"two announcements give “{row.title}” different days ({was} and {c.date.isoformat()}) and Kea can’t tell which is newer"}
            if posted < o.stated_at:
                return {**out, "action": "kept", "item_id": row.id, "calendar_date": was, "why": "a newer announcement already set the date"}
            winner, reason = c.date, "a newer announcement changes the date"
        else:
            r = precedence.resolve([
                precedence.DateCandidate(row.date, old_type, _naive(old_at), "calendar"),
                precedence.DateCandidate(c.date, stype, _naive(_now()), source_id or "new"),
            ])
            if r.is_conflict or r.resolved_value is None:
                return {**out, "action": "conflict", "item_id": row.id, "calendar_date": was, "why": f"the calendar has {was} for “{row.title}”; this document says {c.date.isoformat()}, and neither clearly replaces the other"}
            winner, reason = r.resolved_value, r.reason
    if winner != c.date:
        return {**out, "action": "kept", "item_id": row.id, "calendar_date": was, "why": reason}
    _set_event_context(f"Date changed from {was} to {c.date.isoformat()}: {reason} (“{source.title if source is not None else key}”, lines {', '.join(map(str, c.lines))})")
    cite()
    item = item.model_copy(update={"id": row.id, "fingerprint": row.fingerprint, "title": row.title, "item_type": ItemType(row.item_type), "source_ids": list(row.source_ids_json or [])})
    repository.upsert_academic_item(session, item)
    _set_origin(session, row, c, source_id, key, verified=verified, posted=posted)
    return {**out, "action": "updated", "item_id": row.id, "from": was, "why": reason}


# ---------------------------------------------------------------------------
# Saving a whole reading
# ---------------------------------------------------------------------------


def _flag_id(key: str, f: dict) -> str:
    return hashlib.sha1(f"{key}|{f.get('code')}|{f.get('lines')}|{f.get('title')}|{f.get('dates')}".encode()).hexdigest()[:16]


def _flag_words(doc_title: str, f: dict) -> str:
    what = f"“{f['title']}”" if f.get("title") else (f"“{f['wording'][:120]}”" if f.get("wording") else "A line")
    return f"{what} in {doc_title}: {f['why']}."


def _mirror(session, course: Course, source_id: str | None, doc_title: str, flags: list[dict]) -> None:
    """Each open flag as a line on the engine's own unresolved list, so `unresolved` and `completeness` show it."""
    for f in flags:
        if f.get("state", "open") != "open" or f.get("ref_id"):
            continue
        ref = UnresolvedReference(
            id=uuid.uuid4().hex,
            course_id=course.id,
            source_id=source_id,
            item_id=f.get("item_id"),
            kind=_FLAG_KIND.get(f["code"], UnresolvedReferenceKind.OTHER),
            description=_flag_words(doc_title, f)[:900],
            source_wording=(f.get("wording") or "")[:400] or None,
        )
        repository.add_unresolved_reference(session, ref)
        f["ref_id"] = ref.id


def _close_refs(session, flags: list[dict], note: str) -> None:
    for f in flags:
        if f.get("ref_id"):
            row = session.get(UnresolvedReferenceRow, f["ref_id"])
            if row is not None and not row.resolved:
                row.resolved = True
                row.resolution_note = note


def save_reading(
    session,
    course: Course,
    doc: dict,
    answer: dict | None,
    *,
    pointed_by: str = "",
    save: bool = True,
) -> dict:
    """One document's reading.
      doc: { key?, title, url?, source_type, text, scanned?, change? }
      answer: the AI's { items, dismissed }, or None when no AI is connected (then code's own reading of the dated
              work lines is kept as suggestions to confirm, and nothing goes on the calendar).
    A scanned document's text was read by eye, not by code: its items are kept unverified until the person confirms."""
    text = str(doc.get("text") or "")
    title = str(doc.get("title") or "Document")[:300]
    key = _doc_key(doc)
    stype = _source_type(str(doc.get("source_type") or "other"))
    numbered = pointed.number_lines(text)
    ctx = context_for(session, course, stype.value)
    origin = "change" if stype == SourceType.D2L_ANNOUNCEMENTS or doc.get("change") else "lines"
    scanned = bool(doc.get("scanned"))
    posted = _when(doc.get("posted"))
    state = "pointed"
    flags: list[dict] = []
    stored: list[dict] = []
    if answer is None:
        state = "suggested"
        reading = pointed.Reading()
        for s in pointed.suggestions(numbered, ctx):
            lines = sorted({s["line"], s["date_line"]})
            p = {"kind": s["kind"], "title": _suggested_title(numbered, s, ctx), "lines": lines}
            got = pointed.check_pointer(numbered, p, ctx)
            if isinstance(got, pointed.Checked):
                flags.append({"code": "suggestion", "why": "read by code with no AI; confirm it to put it on the calendar", "lines": got.lines, "wording": got.wording[:400], "title": got.title, "kind": got.kind.value, "dates": [got.date.isoformat()], "item": got.as_dict()})
    else:
        reading = pointed.check_answer(numbered, answer, ctx, origin=origin, no_class_dates=no_class_dates(session, course), meeting_dates=meeting_dates(session, course))
        flags = [f.as_dict() for f in reading.flags]
        if scanned:
            state = "unverified"
            for c in reading.items:
                flags.append({"code": "unverified", "why": "read from a scanned page, which code can't check; confirm it to put it on the calendar", "lines": c.lines, "wording": c.wording[:400], "title": c.title, "kind": c.kind.value, "dates": [c.date.isoformat()], "item": c.as_dict()})
    # Work the class site's own record already has on the calendar needs no question: the record wins.
    if state == "pointed" and flags:
        on_record = [session.get(AcademicItemRow, i.id) for i in _live_items(session, course) if i.date]
        on_record = [r for r in on_record if r is not None and _origin_of(session, r) == "record"]
        flags = [f for f in flags if not (f.get("title") and any(repository.same_work_title(r.title, f["title"]) for r in on_record))]
    for f in flags:
        f["id"] = _flag_id(key, f)
        f["state"] = "open"
    if not save:
        return {"key": key, "state": state, "items": [c.as_dict() for c in reading.items], "flags": flags, "uncovered": reading.uncovered, "dismissed": len(reading.dismissed), "saved": False}

    content_hash = _hash(text)
    source = repository.find_source_by_hash(session, course.id, content_hash)
    if source is None:
        source = repository.add_source(
            session,
            Source(id=uuid.uuid4().hex, course_id=course.id, source_type=stype, title=title, url=doc.get("url") or None, retrieved_at=_now(), content_hash=content_hash, parser_version=READING_VERSION, extracted_at=_now()),
            raw_text=text,
        )
    touched: set[str] = set()
    if state == "pointed":
        for c in reading.items:
            r = store_item(session, course, c, source, key, posted=posted)
            r["lines"] = c.lines
            stored.append(r)
            touched.add(r["item_id"])
            if r["action"] == "conflict":
                flags.append({"code": "conflict", "why": r["why"], "lines": c.lines, "wording": c.wording[:400], "title": c.title, "kind": c.kind.value, "dates": sorted({r["calendar_date"], c.date.isoformat()}), "item_id": r["item_id"], "state": "open"})
                flags[-1]["id"] = _flag_id(key, flags[-1])
    # The page as it was read before: what it gave that this reading no longer has is stale, and is said so.
    before = session.execute(
        select(ReadingDocumentRow).where(ReadingDocumentRow.course_id == course.id, ReadingDocumentRow.document_key == key, ReadingDocumentRow.current.is_(True))
    ).scalars().all()
    for old in before:
        old_flags = list((old.result_json or {}).get("flags") or [])
        _close_refs(session, old_flags, "the page was read again")
        old.current = False
        if state != "pointed" or old.state != "pointed":
            continue
        # (A flag the person already settled stays settled when the same flag comes up again.)
        settled = {f["id"]: f for f in old_flags if f.get("state") in ("dismissed", "confirmed")}
        for f in flags:
            if f["id"] in settled:
                f["state"] = settled[f["id"]]["state"]
        if old.content_hash == content_hash:
            continue
        for o in session.execute(select(ItemOriginRow).where(ItemOriginRow.course_id == course.id, ItemOriginRow.document_key == key)).scalars().all():
            if o.item_id in touched:
                continue
            row = session.get(AcademicItemRow, o.item_id)
            if row is None or row.status not in _LIVE or row.superseded_by_id:
                continue
            f = {"code": "gone", "why": "this page listed it when it was read before and no longer does; it is still on the calendar", "lines": [], "wording": (o.wording or "")[:400], "title": row.title, "kind": row.item_type, "dates": [row.date.isoformat()] if row.date else [], "item_id": row.id, "state": "open"}
            f["id"] = _flag_id(key, f)
            flags.append(f)
    uncovered = [{**u, "id": hashlib.sha1(f"{key}|uncovered|{u['line']}|{u['text']}".encode()).hexdigest()[:16]} for u in reading.uncovered] if state == "pointed" else []
    _mirror(session, course, source.id, title, flags)
    result = {
        "items": stored,
        "flags": flags,
        "dismissed": [{"line": n, "why": w} for n, w in sorted(reading.dismissed.items())],
        "uncovered": uncovered,
        "accounted": sorted({n for c in reading.items for n in c.lines} | {n for f in reading.flags for n in f.lines}),
    }
    session.add(ReadingDocumentRow(course_id=course.id, document_key=key, source_id=source.id, content_hash=content_hash, source_type=stype.value, title=title, state=state, pointed_by=pointed_by[:80] or None, version=READING_VERSION, result_json=result, current=True))
    repository.log_audit_event(
        session,
        event_type="document_read_by_pointing",
        course_id=course.id,
        source_id=source.id,
        summary=f"{title}: {len(stored)} item(s), {sum(1 for f in flags if f['state'] == 'open')} flag(s), {len(uncovered)} dated line(s) not accounted for",
        details={"state": state, "pointed_by": pointed_by[:80]},
    )
    session.flush()
    return {"key": key, "state": state, "source_id": source.id, "items": stored, "flags": flags, "uncovered": uncovered, "dismissed": len(reading.dismissed), "saved": True}


def _suggested_title(doc: pointed.Numbered, s: dict, ctx: pointed.ReadContext) -> str:
    """A title for a line code read by itself: the line without its date and its "due" wording."""
    from academic_sync.extraction.pipeline import _clean_title

    line = doc.text(s["line"])
    hits = pointed.find_dates(line, ctx)
    for h in sorted(hits, key=lambda x: -x.start):
        line = line[: h.start] + " " + line[h.end :]
    return _clean_title(pointed._WEEKDAY.sub(" ", line), "", None)[:200] or s["kind"].replace("_", " ").title()


# ---------------------------------------------------------------------------
# The audit, the flags and settling one
# ---------------------------------------------------------------------------

_COUNT_WORDS = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15}
_STATED = re.compile(
    r"\b(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)\s+"
    r"(lab reports|quizzes|exams|midterms|tests|discussions|discussion posts|essays|papers|projects|homework assignments|problem sets)\b",
    re.IGNORECASE,
)
_NOT_A_COUNT = re.compile(r"\b(points?|pts|percent|minutes?|attempts?|questions?|lowest|dropp?ed|drop|hours?|pages?|words?|days?|weeks?|of the)\b|%", re.IGNORECASE)
_COUNT_KINDS = {
    "lab reports": {ItemType.LAB_HANDOUT}, "quizzes": {ItemType.QUIZ, ItemType.PRE_LAB_QUIZ}, "exams": {ItemType.EXAM, ItemType.FINAL_EXAM},
    "midterms": {ItemType.EXAM}, "tests": {ItemType.EXAM, ItemType.FINAL_EXAM}, "discussions": {ItemType.DISCUSSION}, "discussion posts": {ItemType.DISCUSSION},
    "essays": {ItemType.PAPER}, "papers": {ItemType.PAPER}, "projects": {ItemType.PROJECT},
    "homework assignments": {ItemType.ASSIGNMENT}, "problem sets": {ItemType.ASSIGNMENT},
}


def stated_counts(session, course: Course) -> list[dict]:
    """Counts the syllabus states ("10 lab reports") against what the calendar holds: fewer on the calendar is a gap."""
    live = _live_items(session, course)
    rows = session.execute(sql("SELECT title, raw_text FROM sources WHERE course_id = :c AND source_type = 'syllabus' AND raw_text IS NOT NULL"), {"c": course.id}).all()
    out, seen = [], set()
    for title, raw in rows:
        for line in (raw or "").splitlines():
            if len(line) > 300 or _NOT_A_COUNT.search(line):
                continue
            for m in _STATED.finditer(line):
                n = int(m.group(1)) if m.group(1).isdigit() else _COUNT_WORDS[m.group(1).lower()]
                what = m.group(2).lower()
                have = sum(1 for i in live if i.item_type in _COUNT_KINDS[what])
                if n < 2 or have >= n or (what, n) in seen:
                    continue
                seen.add((what, n))
                out.append({"id": hashlib.sha1(f"count|{what}|{n}".encode()).hexdigest()[:16], "code": "count", "why": f"the syllabus says {n} {what}; the calendar has {have}", "wording": line.strip()[:300], "document": title, "stated": n, "have": have})
    return out


def _history_kept(session, course: Course) -> dict:
    """How many of the class's items have their making and changes in the item history (the engine's triggers write
    it for every writer, this one included)."""
    from sqlalchemy.exc import OperationalError

    ids = [i.id for i in _live_items(session, course)]
    try:
        with session.begin_nested():
            have = {r[0] for r in session.execute(sql("SELECT DISTINCT row_id FROM item_events WHERE course_id = :c"), {"c": course.id}).all()}
    except OperationalError:
        return {"items": len(ids), "with_history": 0}
    return {"items": len(ids), "with_history": sum(1 for i in ids if i in have)}


def audit_course(session, course: Course) -> dict:
    """With no AI: every document read by pointing, checked again from what was saved. A dated line about work must be
    an item's origin, flagged, or dismissed with a reason; the syllabus's stated counts must be met."""
    docs = session.execute(select(ReadingDocumentRow).where(ReadingDocumentRow.course_id == course.id, ReadingDocumentRow.current.is_(True))).scalars().all()
    dismissed = set(repository.get_preference(session, "coverage_dismissed", course_id=course.id, default=[]) or [])
    uncovered, open_flags, lines, accounted_n = [], 0, 0, 0
    for d in docs:
        res = d.result_json or {}
        open_flags += sum(1 for f in res.get("flags") or [] if f.get("state", "open") == "open")
        if d.state != "pointed" or not d.source_id:
            continue
        src = session.get(SourceRow, d.source_id)
        if src is None or not src.raw_text:
            continue
        numbered = pointed.number_lines(src.raw_text)
        ctx = context_for(session, course, d.source_type)
        gone = {x["line"]: x["why"] for x in res.get("dismissed") or []}
        work = pointed.dated_work_lines(numbered, ctx)
        lines += len(work)
        left = pointed.audit(numbered, ctx, set(res.get("accounted") or []), gone)
        accounted_n += len(work) - len(left)
        for u in left:
            uid = hashlib.sha1(f"{d.document_key}|uncovered|{u['line']}|{u['text']}".encode()).hexdigest()[:16]
            if f"reading:{uid}" in dismissed:
                accounted_n += 1
                continue
            uncovered.append({**u, "id": uid, "document": d.title, "key": d.document_key})
    counts = [c for c in stated_counts(session, course) if f"reading:{c['id']}" not in dismissed]
    return {
        "history": _history_kept(session, course),
        "course": course.course_code,
        "documents": len(docs),
        "dated_work_lines": lines,
        "accounted": accounted_n,
        "uncovered": uncovered,
        "counts": counts,
        "open_flags": open_flags,
        "last_read": max((d.read_at for d in docs), default=None).isoformat() if docs else None,
        "clean": not uncovered and not counts and not open_flags,
    }


def list_flags(session, course: Course) -> list[dict]:
    """Everything that needs a look in a class: the open flags of its documents, the dated lines nothing accounts
    for, and the syllabus's counts that aren't met."""
    out = []
    for d in session.execute(select(ReadingDocumentRow).where(ReadingDocumentRow.course_id == course.id, ReadingDocumentRow.current.is_(True))).scalars().all():
        for f in (d.result_json or {}).get("flags") or []:
            if f.get("state", "open") != "open":
                continue
            out.append({**{k: f.get(k) for k in ("id", "code", "why", "wording", "title", "kind", "dates", "lines")}, "document": d.title, "key": d.document_key, "confirm": f["code"] in CONFIRMABLE or (f["code"] == "two_dates" and bool(f.get("dates")))})
    a = audit_course(session, course)
    for u in a["uncovered"]:
        out.append({"id": u["id"], "code": "uncovered", "why": "this dated line about work isn’t on the calendar", "wording": u["text"], "title": "", "kind": u["kind"], "dates": u["dates"], "lines": [u["line"]], "document": u["document"], "key": u["key"], "confirm": False})
    for c in a["counts"]:
        out.append({"id": c["id"], "code": "count", "why": c["why"], "wording": c["wording"], "title": "", "kind": "", "dates": [], "lines": [], "document": c["document"], "key": "", "confirm": False})
    return out


def settle(session, course: Course, flag_id: str, action: str, *, pick: str | None = None, note: str = "") -> dict:
    """The person's answer to one flag. confirm: a suggestion or an unverified item goes on the calendar as it was
    read; for two dates, `pick` says which of the page's own two it is. dismiss: it is not work for the calendar."""
    if action not in ("confirm", "dismiss"):
        return {"ok": False, "error": "The action is confirm or dismiss."}
    for d in session.execute(select(ReadingDocumentRow).where(ReadingDocumentRow.course_id == course.id, ReadingDocumentRow.current.is_(True))).scalars().all():
        res = dict(d.result_json or {})
        flags = [dict(f) for f in res.get("flags") or []]
        f = next((x for x in flags if x.get("id") == flag_id and x.get("state", "open") == "open"), None)
        if f is None:
            continue
        out: dict = {"ok": True, "flag": flag_id, "action": action}
        if action == "confirm":
            item = f.get("item")
            src = session.get(SourceRow, d.source_id) if d.source_id else None
            if f["code"] == "two_dates":
                if pick not in (f.get("dates") or []) or src is None or not src.raw_text:
                    return {"ok": False, "error": "Pick one of the dates the page gives."}
                kind = pointed._kind_of(f.get("kind")) or ItemType.OTHER_DEADLINE
                ctx = context_for(session, course, d.source_type)
                due = ctx.default_due_time if kind.is_deadline else None
                c = pointed.Checked(kind=kind, title=f.get("title") or "", date=date.fromisoformat(pick), due_time=due, start_time=None, date_range_end=None, lines=list(f.get("lines") or []), wording=f.get("wording") or "", origin="lines", how="picked", reason="you chose this one of the two dates on the page")
            elif f["code"] in CONFIRMABLE and item:
                from academic_sync.cli import _parse_time

                c = pointed.Checked(
                    kind=ItemType(item["kind"]), title=item["title"], date=date.fromisoformat(item["date"]),
                    due_time=_parse_time(item["due_time"]) if item.get("due_time") else None,
                    start_time=_parse_time(item["start_time"]) if item.get("start_time") else None,
                    date_range_end=date.fromisoformat(item["date_range_end"]) if item.get("date_range_end") else None,
                    lines=list(item.get("lines") or []), wording=item.get("wording") or "", origin=item.get("origin") or "lines", how="confirmed",
                    rule=item.get("rule") or "", reason=item.get("reason") or "you confirmed it",
                )
            else:
                return {"ok": False, "error": "That one can’t be confirmed with a click. Fix it on the class site or dismiss it."}
            if not c.title:
                return {"ok": False, "error": "It has no title to save."}
            out["item"] = store_item(session, course, c, src, d.document_key)
            f["state"] = "confirmed"
        else:
            f["state"] = "dismissed"
            f["note"] = note[:200]
        _close_refs(session, [f], "confirmed by the student" if action == "confirm" else f"dismissed by the student{': ' + note[:200] if note else ''}")
        res["flags"] = [f if x.get("id") == flag_id else x for x in flags]
        d.result_json = res
        session.flush()
        return out
    # Not a flag of a document: a dated line nothing accounts for, or a count. Dismissing it is remembered.
    if action == "dismiss":
        a = audit_course(session, course)
        if any(x["id"] == flag_id for x in [*a["uncovered"], *a["counts"]]):
            gone = list(repository.get_preference(session, "coverage_dismissed", course_id=course.id, default=[]) or [])
            gone.append(f"reading:{flag_id}")
            repository.set_preference(session, key="coverage_dismissed", value=gone, category="coverage", scope="course", course_id=course.id)
            repository.log_audit_event(session, event_type="coverage_dismissed", course_id=course.id, summary=f"Dismissed reading:{flag_id}: {note[:200] or 'dismissed by the student'}", details={"key": f"reading:{flag_id}", "note": note[:200]})
            return {"ok": True, "flag": flag_id, "action": "dismiss"}
    return {"ok": False, "error": "That isn’t on the list any more."}


# ---------------------------------------------------------------------------
# A recipe's run
# ---------------------------------------------------------------------------


def run_recipe(session, course: Course, doc: dict, recipe: dict, *, last_count: int | None = None, last_fingerprint: str | None = None, save: bool = True) -> dict:
    """A site recipe run on one page. Broken: nothing is saved and the last good items stay. Working: its pointers
    go through `save_reading` like any others."""
    numbered = pointed.number_lines(str(doc.get("text") or ""))
    ctx = context_for(session, course, str(doc.get("source_type") or "other"))
    r = recipe_mod.run(numbered, recipe, ctx, last_count=last_count, last_fingerprint=last_fingerprint)
    if not r["ok"]:
        return {"ok": False, "broken": r["broken"], "fingerprint": r["fingerprint"], "items": [], "saved": False}
    # (Rows the recipe leaves out on purpose, a heading or a note, need no dismissal: the run already found no dated
    # row about work outside what it mapped.)
    saved = save_reading(session, course, doc, {"items": r["pointers"], "dismissed": []}, pointed_by="recipe", save=save)
    return {"ok": True, "broken": [], "fingerprint": r["fingerprint"], "count": len(r["pointers"]), **saved}
