"""Class reading where the AI points and code checks.

Kea sends a document to the person's AI as numbered lines. The AI answers with pointers: a kind, a title and the
line numbers that hold the work and its date. It never gives a date. Everything here is the code's half:

- `number_lines` / `render`: the document as numbered lines, tables as numbered rows under their header row.
- `check_pointer`: reads the date from the pointed lines itself and refuses the pointer unless the title's key words
  and number are in those lines, exactly one date is there, a stated weekday agrees, the date is inside the term, the
  kind fits the words, and the date sits where code's own reading of the page puts it (on the title's line, on the
  line that follows it, or in the nearest date heading above it). What is refused is a flag, never an item.
- `check_rule`: a date worked out by one of a closed list of rules (extraction/rules.py). The AI names the rule and
  points at the lines that state it and at the anchor; code reads the numbers and computes.
- `audit`: with no AI, every line or row that has a date and a work word must be an item's origin or have been
  dismissed with a reason.

So a weaker AI changes how much is flagged, never which date is saved. No database and no network in here.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, time, timedelta

from academic_sync.extraction import dates as date_extract
from academic_sync.extraction import rules as rule_mod
from academic_sync.extraction.classify import classify_item_type, is_deadline_phrasing
from academic_sync.models.enums import ItemType

POINTED_VERSION = "1.0.0"
MAX_POINTED_LINES = 8
MAX_HEADING_DISTANCE = 25
MAX_FOLLOWING_DISTANCE = 3
TERM_BUFFER_DAYS = 14
RULE_TYPES = ("days_after", "weekday_after", "every_weekday", "week_n")
ORIGIN_TYPES = ("record", "lines", "rule", "change")

# ---------------------------------------------------------------------------
# Numbered lines
# ---------------------------------------------------------------------------

_CELL_SPLIT = re.compile(r"\s*\|\s*|\t+")


@dataclass
class Table:
    header: int | None  # line number of the header row, or None when the first row already holds a date
    rows: list[int]  # line numbers of the rows under it
    columns: int


@dataclass
class Numbered:
    lines: list[str]
    tables: list[Table] = field(default_factory=list)

    def text(self, n: int) -> str:
        return self.lines[n - 1] if 1 <= n <= len(self.lines) else ""

    def table_of(self, n: int) -> Table | None:
        for t in self.tables:
            if n == t.header or n in t.rows:
                return t
        return None

    def cells(self, n: int) -> list[str]:
        return _cells(self.text(n)) or []


def _cells(line: str) -> list[str] | None:
    s = line.strip()
    if "|" not in s and "\t" not in s:
        return None
    parts = [c.strip() for c in _CELL_SPLIT.split(s)]
    return parts if len(parts) >= 2 else None


def number_lines(text: str) -> Numbered:
    """The document's lines, numbered from 1 in order (blank ones keep their number), and its tables: runs of two or
    more rows with the same number of cells (cells split by a bar or a tab)."""
    lines = [ln.rstrip() for ln in (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    tables: list[Table] = []
    i = 0
    while i < len(lines):
        first = _cells(lines[i])
        if first is None:
            i += 1
            continue
        j = i + 1
        while j < len(lines) and (c := _cells(lines[j])) is not None and len(c) == len(first):
            j += 1
        if j - i >= 2:
            head = [c for c in first if c]
            is_header = bool(head) and not _find_dates(lines[i], 2000) and all(len(c) <= 60 for c in first)
            rows = list(range(i + 2 if is_header else i + 1, j + 1))
            tables.append(Table(header=i + 1 if is_header else None, rows=rows, columns=len(first)))
        i = j
    return Numbered(lines=lines, tables=tables)


def render(doc: Numbered, *, max_line: int = 400) -> str:
    """What the AI is sent: `12| the line`. A table's header row is marked, so a row can be read against it."""
    headers = {t.header for t in doc.tables if t.header}
    out = []
    for n, line in enumerate(doc.lines, start=1):
        if not line.strip():
            out.append("")
            continue
        shown = line if len(line) <= max_line else line[:max_line] + "…"
        out.append(f"{n}| [table header] {shown}" if n in headers else f"{n}| {shown}")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Dates, weekdays and times, read by code
# ---------------------------------------------------------------------------

_MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}
_MONTH = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
_DAYS = {1: 31, 2: 29, 3: 31, 4: 30, 5: 31, 6: 30, 7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31}
_P_NUMERIC = re.compile(r"(?<![\d/])(?<!\d\.)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?![\d/])")
_P_ISO = re.compile(r"(?<![\d/-])(\d{4})-(\d{2})-(\d{2})(?![\d/-])")
_P_DAY_MON = re.compile(r"(?<![\d/-])(\d{1,2})-" + _MONTH + r"-(\d{4}|\d{2})\b", re.IGNORECASE)
_P_MONTH = re.compile(r"\b" + _MONTH + r"\.?\s*(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*[:%])(?:,?\s+(\d{4})\b)?", re.IGNORECASE)
_P_BARE = re.compile(r"(?<![\d/:])(?<!\d\.)(\d{1,2})/(\d{1,2})(?![\d/:])")
_WEEKDAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
# Whole names in any case; short forms only capitalised ("Sat.", "Wed"), so "sat" and "sun" in a sentence aren't days.
_WEEKDAY = re.compile(
    r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|(?<![A-Za-z])(Mon|Tues?|Wed|Thurs?|Thu|Fri|Sat|Sun)(?![A-Za-z])",
    re.IGNORECASE,
)
_SHORT_DAY = {"mon": 0, "tue": 1, "tues": 1, "wed": 2, "thu": 3, "thur": 3, "thurs": 3, "fri": 4, "sat": 5, "sun": 6}
_WEEKDAY_BEFORE = 28
_WEEKDAY_AFTER = 16


@dataclass
class ReadContext:
    reference_year: int
    term_start: date | None = None
    term_end: date | None = None
    default_due_time: time = time(23, 59)
    source_type: str = "other"


@dataclass
class DateHit:
    value: date
    start: int
    end: int
    raw: str
    stated_weekdays: list[int] = field(default_factory=list)

    @property
    def weekday_agrees(self) -> bool | None:
        if not self.stated_weekdays:
            return None
        return self.value.weekday() in self.stated_weekdays


def _safe_date(y: int, m: int, d: int) -> date | None:
    if not (1 <= m <= 12) or not (1 <= d <= _DAYS[m]):
        return None
    try:
        return date(y, m, d)
    except ValueError:
        return None


def _year_for(month: int, day: int, ctx: ReadContext | int) -> int:
    """The year of a date written without one: the term's (a January date in a term that starts in the autumn
    belongs to the next year)."""
    if isinstance(ctx, int):
        return ctx
    years = [ctx.reference_year]
    for bound in (ctx.term_start, ctx.term_end):
        if bound and bound.year not in years:
            years.append(bound.year)
    lo, hi = term_window(ctx)
    for y in years:
        d = _safe_date(y, month, day)
        if d and (lo is None or d >= lo) and (hi is None or d <= hi):
            return y
    return ctx.reference_year


def _weekday_index(m: re.Match) -> int | None:
    if m.group(1):
        return _WEEKDAY_NAMES.index(m.group(1).lower())
    word = m.group(2)
    # (A short form counts only when written with a capital.)
    if not word[:1].isupper():
        return None
    return _SHORT_DAY.get(word.lower())


def _find_dates(line: str, ctx: ReadContext | int) -> list[DateHit]:
    """Every date written in a line, left to right. A date with a year is read as written; one without takes the
    term's year. Overlapping readings keep the first, most specific one."""
    hits: list[DateHit] = []
    taken: list[tuple[int, int]] = []

    def free(span: tuple[int, int]) -> bool:
        return all(span[1] <= a or span[0] >= b for a, b in taken)

    def add(m: re.Match, y: int, mo: int, d: int) -> None:
        value = _safe_date(y, mo, d)
        if value is None or not free(m.span()):
            return
        taken.append(m.span())
        hits.append(DateHit(value=value, start=m.start(), end=m.end(), raw=m.group(0)))

    for m in _P_ISO.finditer(line):
        add(m, int(m.group(1)), int(m.group(2)), int(m.group(3)))
    for m in _P_NUMERIC.finditer(line):
        y = int(m.group(3))
        add(m, y + 2000 if y < 100 else y, int(m.group(1)), int(m.group(2)))
    for m in _P_DAY_MON.finditer(line):
        y = int(m.group(3))
        add(m, y + 2000 if y < 100 else y, _MONTHS[m.group(2)[:3].lower()], int(m.group(1)))
    for m in _P_MONTH.finditer(line):
        mo, d = _MONTHS[m.group(1)[:3].lower()], int(m.group(2))
        # ("may 5" in a sentence is a date only with a capital or a year.)
        if m.group(1).lower() == "may" and not m.group(1)[:1].isupper() and not m.group(3):
            continue
        add(m, int(m.group(3)) if m.group(3) else _year_for(mo, d, ctx), mo, d)
    for m in _P_BARE.finditer(line):
        mo, d = int(m.group(1)), int(m.group(2))
        add(m, _year_for(mo, d, ctx), mo, d)
    hits.sort(key=lambda h: h.start)
    days = [(m.start(), m.end(), _weekday_index(m)) for m in _WEEKDAY.finditer(line)]
    # A weekday written beside a date is that date's ("Saturday, September 12", "9/14/26 Monday", "Sat.9/12"):
    # each one goes to the date nearest it, when it is near enough to be about it.
    for a, b, idx in days:
        if idx is None or not hits:
            continue
        near = min(hits, key=lambda h, a=a, b=b: _gap(h, a, b))
        limit = _WEEKDAY_BEFORE if b <= near.start else _WEEKDAY_AFTER
        if _gap(near, a, b) <= limit:
            near.stated_weekdays.append(idx)
    return hits


def _gap(h: DateHit, a: int, b: int) -> int:
    """How far a weekday written at [a, b) is from a date."""
    return h.start - b if b <= h.start else (a - h.end if a >= h.end else 0)


def find_dates(line: str, ctx: ReadContext | int) -> list[DateHit]:
    return _find_dates(line, ctx)


def term_window(ctx: ReadContext) -> tuple[date | None, date | None]:
    """The days a class's work can fall on: the term, two weeks either side. A class with only an end date still has
    a floor (a term is never longer than about half a year)."""
    hi = ctx.term_end + timedelta(days=TERM_BUFFER_DAYS) if ctx.term_end else None
    if ctx.term_start:
        lo = ctx.term_start - timedelta(days=TERM_BUFFER_DAYS)
    elif ctx.term_end:
        lo = ctx.term_end - timedelta(days=200)
    else:
        lo = None
    return lo, hi


def _in_term(d: date, ctx: ReadContext) -> bool:
    lo, hi = term_window(ctx)
    return (lo is None or d >= lo) and (hi is None or d <= hi)


def _strip_spans(line: str, spans: list[tuple[int, int]]) -> str:
    out = line
    for a, b in sorted(spans, reverse=True):
        out = out[:a] + " " + out[b:]
    return out


_TIME = re.compile(r"\b(\d{1,2}):(\d{2})\s*([ap])\.?m?\.?(?![a-z])|\b(\d{1,2})\s*([ap])\.?m\.?(?![a-z])|\b([01]?\d|2[0-3]):([0-5]\d)\b", re.IGNORECASE)


def _find_times(line: str) -> list[tuple[int, time, tuple[int, int]]]:
    out = []
    for m in _TIME.finditer(line):
        if m.group(1) is not None:
            h, mi, ap = int(m.group(1)), int(m.group(2)), m.group(3).lower()
        elif m.group(4) is not None:
            h, mi, ap = int(m.group(4)), 0, m.group(5).lower()
        else:
            h, mi, ap = int(m.group(6)), int(m.group(7)), ""
        if ap:
            if h > 12 or h == 0:
                continue
            h = (0 if h == 12 else h) + (12 if ap == "p" else 0)
        if h > 23 or mi > 59:
            continue
        out.append((m.start(), time(h, mi), m.span()))
    return out


# ---------------------------------------------------------------------------
# Words
# ---------------------------------------------------------------------------

_STOP = {
    "the", "and", "for", "due", "with", "from", "your", "this", "that", "are", "was", "will", "has", "have", "into",
    "all", "any", "not", "its", "our", "you", "per", "via", "see",
}
_NUMBER = re.compile(r"\d+(?:\.\d+)*")
_NUMBER_WORDS = {"one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10", "eleven": "11", "twelve": "12"}
_ROMAN = {"i": "1", "ii": "2", "iii": "3", "iv": "4", "v": "5", "vi": "6", "vii": "7", "viii": "8", "ix": "9", "x": "10"}


def _stem(w: str) -> str:
    return w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w


def _words(text: str) -> set[str]:
    return {_stem(w) for w in re.findall(r"[a-z]+", (text or "").lower()) if len(w) >= 3 and w not in _STOP}


def _numbers(text: str, ctx: ReadContext | int) -> set[str]:
    """The numbers that name things in a text: dates, clock times and years are not among them. A number written as
    a word or a Roman numeral counts as its value ("Exam Three", "Lab Practical II")."""
    bare = _strip_spans(text, [(h.start, h.end) for h in _find_dates(text, ctx)] + [s for _, _, s in _find_times(text)])
    out = {n for n in _NUMBER.findall(bare) if not re.fullmatch(r"(19|20)\d\d", n)}
    for w in re.findall(r"[A-Za-z]+", bare):
        lw = w.lower()
        if lw in _NUMBER_WORDS:
            out.add(_NUMBER_WORDS[lw])
        elif lw in _ROMAN and w == w.upper():
            out.add(_ROMAN[lw])
    return out


_FAMILY = {
    ItemType.LAB_HANDOUT: "report", ItemType.LAB_PRACTICAL: "practical",
    ItemType.EXAM: "exam", ItemType.FINAL_EXAM: "exam",
    ItemType.LECTURE: "meeting", ItemType.LAB: "meeting", ItemType.RECITATION: "meeting", ItemType.SEMINAR: "meeting",
    ItemType.BREAK: "day-off", ItemType.NO_CLASS: "day-off",
    ItemType.ADMINISTRATIVE_DEADLINE: "admin",
    ItemType.READING: "reading", ItemType.WEEKLY_READING: "reading",
}


def family(kind: ItemType) -> str:
    return _FAMILY.get(kind, "work")


def is_graded_kind(kind: ItemType | None) -> bool:
    """Work a student hands in or sits: what the coverage audit must account for."""
    return kind is not None and (kind.is_deadline or kind in (ItemType.EXAM, ItemType.FINAL_EXAM, ItemType.LAB_PRACTICAL, ItemType.PRESENTATION)) and kind not in (ItemType.ADMINISTRATIVE_DEADLINE,)


# ---------------------------------------------------------------------------
# Where code's own reading puts a line's date
# ---------------------------------------------------------------------------

_LEAD = re.compile(r"^[\s•◦▪‣*\-–—\ue000-\uf8ff]+")
_CONTINUES = re.compile(r"^\s*(due|until|till|by|available|opens?|closes?|ends?|starts?|submit|deadline)\b", re.IGNORECASE)


def _is_date_heading(line: str, ctx: ReadContext | int) -> DateHit | None:
    """A line that opens with its one date ("9/14/26 Monday", "8/30", "9/2 Drop Date"): the lines under it share it.
    A line that says when something is due or open is never a heading."""
    hits = _find_dates(line, ctx)
    if len({h.value for h in hits}) != 1:
        return None
    h = hits[0]
    before = _WEEKDAY.sub(" ", _LEAD.sub("", line[: h.start])).strip(" ,.:-–—")
    if before:
        return None
    rest = line[h.end :]
    if is_deadline_phrasing(rest) or _CONTINUES.match(rest.strip(" ,.:-–—")):
        return None
    return h


def _work_kind(line: str) -> ItemType | None:
    if rule_mod.is_generic_frequency_statement(line):
        return None
    return classify_item_type(line)


def _carries_on(text: str, hits: list[DateHit]) -> bool:
    """Whether a dated line under a work's line is that work's date line."""
    bare = _LEAD.sub("", text)
    if _CONTINUES.match(bare) or is_deadline_phrasing(text):
        return True
    rest = text
    for h in sorted(hits, key=lambda x: -x.start):
        rest = rest[: h.start] + " " + rest[h.end :]
    rest = _WEEKDAY.sub(" ", _TIME.sub(" ", rest))
    return len(re.findall(r"[A-Za-z]{3,}", rest)) <= 1


def own_reading(doc: Numbered, n: int, ctx: ReadContext) -> tuple[str, int, list[DateHit]]:
    """Where code alone finds the date for the work named on line `n`, in the scan engine's order: on the line
    itself, else on a line just under it that carries the date on, else in the nearest date heading above it.
    Returns (how, line number, the dates there); how is 'same', 'following', 'heading' or 'none'."""
    here = _find_dates(doc.text(n), ctx)
    if here:
        return "same", n, here
    seen = 0
    window: tuple[int, list[DateHit]] | None = None
    for m in range(n + 1, min(len(doc.lines), n + 8) + 1):
        text = doc.text(m)
        if not text.strip():
            continue
        seen += 1
        if seen > MAX_FOLLOWING_DISTANCE:
            break
        # (A line that opens a new day, or names other work, ends what belongs to line n.)
        if _is_date_heading(text, ctx) or classify_item_type(text) is not None:
            break
        hits = _find_dates(text, ctx)
        if not hits:
            continue
        # Only a line that carries the work's date on: "Due …", "by …", or little but a date. Any other dated
        # sentence is about something else.
        if not _carries_on(text, hits):
            break
        # "Available …" before "Due …": the due line is the work's date; an opening or closing date alone stands
        # only when no due line follows.
        if all(_is_window_date(text, h, hits) for h in hits):
            window = window or (m, hits)
            continue
        return "following", m, hits
    if window:
        return "following", window[0], window[1]
    for m in range(n - 1, max(0, n - MAX_HEADING_DISTANCE - 1), -1):
        text = doc.text(m)
        hits = _find_dates(text, ctx)
        if not hits:
            continue
        h = _is_date_heading(text, ctx)
        return ("heading", m, [h]) if h else ("none", 0, [])
    return "none", 0, []


# ---------------------------------------------------------------------------
# Checking a pointer
# ---------------------------------------------------------------------------


@dataclass
class Flag:
    code: str
    why: str
    lines: list[int] = field(default_factory=list)
    wording: str = ""
    title: str = ""
    kind: str = ""
    dates: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {"code": self.code, "why": self.why, "lines": self.lines, "wording": self.wording[:400], "title": self.title[:200], "kind": self.kind, "dates": self.dates}


@dataclass
class Checked:
    kind: ItemType
    title: str
    date: date
    due_time: time | None
    start_time: time | None
    date_range_end: date | None
    lines: list[int]
    wording: str
    origin: str
    how: str = ""
    column: str = ""
    rule: str = ""
    reason: str = ""

    def as_dict(self) -> dict:
        return {
            "kind": self.kind.value, "title": self.title, "date": self.date.isoformat(),
            "due_time": self.due_time.strftime("%H:%M") if self.due_time else None,
            "start_time": self.start_time.strftime("%H:%M") if self.start_time else None,
            "date_range_end": self.date_range_end.isoformat() if self.date_range_end else None,
            "lines": self.lines, "wording": self.wording[:600], "origin": self.origin, "how": self.how,
            "column": self.column, "rule": self.rule, "reason": self.reason,
        }


def _lines_of(doc: Numbered, raw) -> list[int] | None:
    if not isinstance(raw, list) or not raw or len(raw) > MAX_POINTED_LINES:
        return None
    out: list[int] = []
    for v in raw:
        if isinstance(v, bool) or not isinstance(v, int) or not (1 <= v <= len(doc.lines)) or not doc.text(v).strip():
            return None
        if v not in out:
            out.append(v)
    return sorted(out)


def _kind_of(raw) -> ItemType | None:
    try:
        kind = ItemType(str(raw or "").strip().lower())
    except ValueError:
        return None
    return None if kind == ItemType.WEEKLY_READING else kind


def _title_check(title: str, text: str, ctx: ReadContext) -> str | None:
    """Why a title isn't what the pointed lines say, or None. Every number in the title must be in the lines as a
    number of its own (never a piece of a date), and most of its words."""
    t_nums, t_words = _numbers(title, ctx), _words(title)
    if not t_nums and not t_words:
        return "the title has no words to check"
    have_nums, have_words = _numbers(text, ctx), _words(text)
    missing = sorted(n for n in t_nums if n not in have_nums)
    if missing:
        return f"the title's number {', '.join(missing)} isn't in those lines"
    if t_words:
        found = sum(1 for w in t_words if w in have_words)
        if found / len(t_words) < 0.7:
            return "most of the title's words aren't in those lines"
    return None


_LOW = {"meeting", "reading"}
_DAY_OFF = re.compile(r"\bno\s+(class(es)?|labs?|lectures?|school|meetings?)\b|\bholiday\b|\bbreak\b|\bclosed\b|\bcancell?ed\b", re.IGNORECASE)


def _kind_check(kind: ItemType, title: str, text: str) -> tuple[ItemType | None, str]:
    """The kind to save, or why the words don't fit it. What the title's own words say wins inside one family; a kind
    the words can't support (an exam, a class meeting) needs the word."""
    by_title = classify_item_type(title)
    if by_title is not None:
        if kind.is_deadline and by_title.is_deadline:
            # Both are work that is handed in: the title's own words say which.
            return by_title, ""
        if kind.is_deadline and kind != ItemType.ADMINISTRATIVE_DEADLINE and is_graded_kind(by_title):
            # Work handed in that is named after an exam ("Exam 1 show work"): a deadline either way.
            return kind, ""
        if by_title.is_deadline and is_deadline_phrasing(text):
            # The title names work that is handed in and the lines say it is due ("Lab report 3 … due"): that is
            # what it is, whatever it was called.
            return by_title, ""
        if kind.is_deadline and kind != ItemType.ADMINISTRATIVE_DEADLINE and family(by_title) in _LOW and is_deadline_phrasing(text):
            # Named after a lab or a chapter, and due ("Review: Chapter 2", "Due on …"): work handed in.
            return kind, ""
        if family(kind) in _LOW and family(by_title) in _LOW:
            # A class meeting named after its chapter, a reading listed under a lecture: the AI's word stands.
            return kind, ""
        if family(kind) == "day-off" and _DAY_OFF.search(title):
            return kind, ""
        if family(by_title) != family(kind):
            return None, f"the title reads as {by_title.value.replace('_', ' ')}, not {kind.value.replace('_', ' ')}"
        return by_title, ""
    by_text = classify_item_type(text)
    if kind.is_deadline or (by_text is not None and family(by_text) == family(kind)):
        return kind, ""
    # A class meeting or a reading needs no word of its own ("Chapter 30: Seed Plants" under a day): saying it is
    # one costs little. Only when the lines name nothing that is graded.
    if family(kind) in _LOW and (by_text is None or family(by_text) in _LOW):
        return kind, ""
    return None, f"nothing in those lines says {kind.value.replace('_', ' ')}"


def _times_for(doc: Numbered, kind: ItemType, date_line: int, hit: DateHit, text: str, ctx: ReadContext) -> tuple[time | None, time | None]:
    """The due time (work that is handed in) or the start time (a class meeting, an exam sat at a set time), as the
    scan engine works them out: a stated time, else midnight wording, else the class's usual due time."""
    line = doc.text(date_line)
    times = _find_times(_strip_spans(line, [(hit.start, hit.end)]))
    after = [t for pos, t, _ in times if pos >= hit.start]
    found = after[0] if after else (times[0][1] if times else None)
    deadline_words = is_deadline_phrasing(text)
    if kind.is_fixed_time_meeting and not deadline_words:
        return None, found
    if kind.is_deadline or deadline_words:
        return date_extract.normalize_due_datetime(hit.value, explicit_time=found, midnight_phrase=date_extract.has_midnight_phrase(text), default_due_time=ctx.default_due_time), None
    return None, None


def _row_dates(doc: Numbered, row: int, column: str, ctx: ReadContext) -> tuple[list[DateHit], str, str]:
    """The dates of a table row: the named column's cell when a column is named, else the whole row. Returns
    (dates, the text they were read from, why not)."""
    table = doc.table_of(row)
    if not column:
        return _find_dates(doc.text(row), ctx), doc.text(row), ""
    if table is None or table.header is None:
        return [], "", "there is no table header to find that column in"
    heads = [re.sub(r"\s+", " ", c).strip().lower() for c in doc.cells(table.header)]
    want = re.sub(r"\s+", " ", column).strip().lower()
    idx = [i for i, h in enumerate(heads) if h == want] or [i for i, h in enumerate(heads) if want and want in h]
    if len(idx) != 1:
        return [], "", f"the table has no one column called “{column}”"
    cells = doc.cells(row)
    cell = cells[idx[0]] if idx[0] < len(cells) else ""
    return _find_dates(cell, ctx), cell, ""


_WINDOW_WORD = re.compile(
    r"\b(closes?|closed|closing|opens?|opened|opening|available|availability|posted|unlocks?|locks?|updated|checked|retrieved|"
    r"starts?|begins?|ends?|released|visible|as of)\b[^.;()|]{0,24}$",
    re.IGNORECASE,
)
_RANGE_JOIN = re.compile(r"^\s*(?:-|–|—|to|through|thru|until|till)\s*$", re.IGNORECASE)


def _is_window_date(line: str, hit: DateHit, hits: list[DateHit]) -> bool:
    """Whether a date on a line says when the work opens, closes or was posted, not when it is due: the word just
    before it says so, or it is the far end of a range that began with such a date."""
    before = [h for h in hits if h.end <= hit.start]
    start = max((h.end for h in before), default=0)
    lead = line[start:hit.start]
    window = _WINDOW_WORD.search(lead)
    due = [m.start() for m in re.finditer(r"\bdue\b", lead, re.IGNORECASE)]
    # (The word nearest the date says what the date is.)
    if window and (not due or due[-1] < window.start()):
        return True
    if due:
        return False
    if before and _RANGE_JOIN.match(_WEEKDAY.sub("", _strip_times(lead)).replace(",", " ")):
        return _is_window_date(line, max(before, key=lambda h: h.end), hits)
    return False


def _strip_times(text: str) -> str:
    return _TIME.sub(" ", text)


def check_pointer(doc: Numbered, pointer: dict, ctx: ReadContext, *, origin: str = "lines") -> Checked | Flag:
    """One pointer from the AI, checked. Returns the item to save or the flag saying why not."""
    title = re.sub(r"\s+", " ", str(pointer.get("title") or "")).strip()[:300]
    kind = _kind_of(pointer.get("kind"))
    lines = _lines_of(doc, pointer.get("lines"))
    raw_lines = [v for v in pointer.get("lines") or [] if isinstance(v, int) and not isinstance(v, bool)] if isinstance(pointer.get("lines"), list) else []
    if lines is None:
        return Flag("bad_lines", "the lines pointed at aren't lines of this document", raw_lines[:MAX_POINTED_LINES], title=title)
    wording = " | ".join(doc.text(n).strip() for n in lines)
    base = {"lines": lines, "wording": wording, "title": title, "kind": kind.value if kind else str(pointer.get("kind") or "")[:40]}
    if kind is None:
        return Flag("kind", "that isn't a kind of work Kea keeps", **base)
    if not title:
        return Flag("title", "no title was given", **base)
    if rule_mod.is_generic_frequency_statement(wording):
        return Flag("generic", "those lines say what usually happens, not one piece of work", **base)
    column = re.sub(r"\s+", " ", str(pointer.get("column") or "")).strip()[:80]
    # A header row pointed at with its row is only there to name the columns.
    rows = [n for n in lines if not any(n == t.header for t in doc.tables)] or lines
    table = doc.table_of(rows[0]) if len(rows) == 1 else None
    in_table = table is not None and table.header is not None and rows[0] in table.rows
    text = " | ".join(doc.text(n).strip() for n in rows)
    why = _title_check(title, text, ctx)
    if why:
        return Flag("title", why, **base)

    how = "same"
    if in_table:
        hits, _, why_not = _row_dates(doc, rows[0], column, ctx)
        if why_not:
            return Flag("column", why_not, **base)
        date_line = rows[0]
    else:
        if column:
            return Flag("column", "a column was named for a line that isn't a table row", **base)
        hits = []
        date_line = 0
        per_line = [(n, _find_dates(doc.text(n), ctx)) for n in rows]
        if len({h.value for _, found in per_line for h in found}) > 1 and family(kind) != "day-off":
            # A line may give a second date that says when the work opens or closes ("due Oct 15; closes Oct 19").
            # Those are left out only when exactly one date is then left; anything else is two dates.
            kept = [(n, [h for h in found if not _is_window_date(doc.text(n), h, found)]) for n, found in per_line]
            if len({h.value for _, found in kept for h in found}) == 1:
                per_line = kept
        for n, found in per_line:
            if found and not hits:
                date_line = n
            hits.extend(found)
    values = sorted({h.value for h in hits})
    if not values:
        return Flag("no_date", "no date is written in those lines", **base)
    if not in_table:
        # "October 12-18" is a span of days, and the date reader sees only its first: both ends count.
        for n in rows:
            span = _week_span(doc.text(n), ctx)
            if span and span[0] in values and span[1] not in values:
                values = sorted({*values, span[1]})
    range_end: date | None = None
    per_dated = [frozenset(h.value for h in _find_dates(doc.text(n), ctx)) for n in rows] if not in_table else [frozenset(values)]
    if len(values) == 2 and family(kind) == "day-off" and len({d for d in per_dated if d}) <= 1:
        # (A break is the one thing that is rightly two dates: its first and last day, on one line.)
        range_end = values[1]
    elif len(values) > 1:
        return Flag("two_dates", "more than one date is written in those lines", dates=[v.isoformat() for v in values], **base)
    hit = next(h for h in hits if h.value == values[0])
    if any(h.weekday_agrees is False for h in hits):
        bad = next(h for h in hits if h.weekday_agrees is False)
        said = ", ".join(_WEEKDAY_NAMES[i].title() for i in bad.stated_weekdays)
        return Flag("weekday", f"the page says {said} for {bad.value.isoformat()}, which is a {bad.value.strftime('%A')}", dates=[bad.value.isoformat()], **base)
    if not _in_term(hit.value, ctx) or (range_end and not _in_term(range_end, ctx)):
        return Flag("out_of_term", f"{hit.value.isoformat()} is outside the class's term", dates=[hit.value.isoformat()], **base)

    if not in_table:
        # The date must sit where code's own reading of the page puts it for the line that names the work.
        t_words, t_nums = _words(title), _numbers(title, ctx)
        scored = [(len(t_words & _words(doc.text(n))) + len(t_nums & _numbers(doc.text(n), ctx)), n) for n in rows]
        title_lines = [n for s, n in scored if s > 0]
        if not title_lines:
            return Flag("title", "none of those lines names the work", **base)
        if date_line not in title_lines:
            # (A title over two lines: the date follows the last of them, a heading stands over the first.)
            anchor = title_lines[-1] if date_line > title_lines[-1] else title_lines[0]
            how_code, where, _ = own_reading(doc, anchor, ctx)
            if (how_code, where) not in (("following", date_line), ("heading", date_line)):
                if how_code == "none":
                    why = "the date pointed at isn't on the work's line, the line under it or the nearest date heading above it"
                else:
                    why = f"code reads this work's date from line {where}, not line {date_line}"
                return Flag("wrong_row", why, dates=[values[0].isoformat()], **base)
            how = how_code
            if how == "heading":
                # A heading's date belongs to the work under it only when nothing between names another date.
                between = [m for m in range(date_line + 1, title_lines[0]) if _find_dates(doc.text(m), ctx)]
                if between:
                    return Flag("wrong_row", "another date sits between the heading and the work", dates=[values[0].isoformat()], **base)
        # A line pointed at that holds neither the work's name nor its date must be the rest of the title's own
        # wording ("Practice Test" over "Due"): next to it, and naming no other work.
        for n in rows:
            if n in title_lines or n == date_line:
                continue
            beside = any(abs(n - t) <= 2 for t in title_lines)
            if not beside or classify_item_type(doc.text(n)) is not None:
                return Flag("bad_lines", "some of the lines pointed at hold neither the work's name nor its date", **base)

    saved_kind, why = _kind_check(kind, title, text)
    if saved_kind is None:
        return Flag("kind", why, **base)
    due, start = _times_for(doc, saved_kind, date_line, hit, text, ctx)
    return Checked(kind=saved_kind, title=title, date=hit.value, due_time=due, start_time=start, date_range_end=range_end, lines=lines, wording=wording, origin=origin, how="row" if in_table else how, column=column)


# ---------------------------------------------------------------------------
# Dates by rule: a closed list
# ---------------------------------------------------------------------------

_COUNT = {"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "ten": 10, "fourteen": 14}
_R_DAYS_AFTER = re.compile(r"\b(\d{1,2}|a|an|one|two|three|four|five|six|seven|ten|fourteen)\s+(day|week)s?\s+(?:after|later|following|from)\b", re.IGNORECASE)
_R_WEEKDAY_AFTER = re.compile(r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+(?:after|following)\b|\b(?:following|next)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", re.IGNORECASE)
_R_EVERY = re.compile(r"\b(?:every|each)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b(?:on|by)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s\b|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s\b", re.IGNORECASE)
_R_WEEK_NO = re.compile(r"\b(?:week|wk|module|unit)\s*#?\s*(\d{1,2})\b", re.IGNORECASE)
_R_WEEK_END = re.compile(r"\bend of (?:the|each|that|its)?\s*(?:week|module|unit)\b|\bby the end of\b", re.IGNORECASE)
_R_WEEK_START = re.compile(r"\b(?:start|beginning) of (?:the|each|that|its)?\s*(?:week|module|unit)\b", re.IGNORECASE)
_R_MEETING = re.compile(r"\b(lecture|class meeting|in class|start of class|start of lab|next lab|next class)\b", re.IGNORECASE)


_R_SPAN = re.compile(r"\b" + _MONTH + r"\.?\s*(\d{1,2})\s*(?:-|–|—|to|through)\s*(?:" + _MONTH + r"\.?\s*)?(\d{1,2})\b", re.IGNORECASE)


def _week_span(text: str, ctx: ReadContext) -> list[date] | None:
    """A week written as one span, "October 12-18" or "October 26-November 1": its first and last day. Only when the
    line holds exactly one such span."""
    spans = list(_R_SPAN.finditer(text))
    if len(spans) != 1:
        return None
    m = spans[0]
    m1 = _MONTHS[m.group(1)[:3].lower()]
    m2 = _MONTHS[m.group(3)[:3].lower()] if m.group(3) else m1
    first = _safe_date(_year_for(m1, int(m.group(2)), ctx), m1, int(m.group(2)))
    last = _safe_date(_year_for(m2, int(m.group(4)), ctx), m2, int(m.group(4)))
    if first is None or last is None or last < first:
        return None
    return [first, last]


def _weekdays_in(text: str) -> list[int]:
    return sorted({_WEEKDAY_NAMES.index(m.group(1).lower()) for m in _WEEKDAY.finditer(text) if m.group(1)})


def _one_date(doc: Numbered, lines: list[int], ctx: ReadContext) -> tuple[DateHit | None, str]:
    hits = [h for n in lines for h in _find_dates(doc.text(n), ctx)]
    values = {h.value for h in hits}
    if len(values) != 1:
        return None, "no date is written in the anchor lines" if not values else "more than one date is written in the anchor lines"
    if any(h.weekday_agrees is False for h in hits):
        return None, "the anchor's weekday and date don't agree"
    return hits[0], ""


def check_rule(
    doc: Numbered,
    pointer: dict,
    ctx: ReadContext,
    *,
    no_class_dates: set[date] | None = None,
    meeting_dates: set[date] | None = None,
) -> list[Checked] | Flag:
    """A pointer whose date comes from a rule. The AI names the rule (one of RULE_TYPES) and points at the lines
    that state it (`rule_lines`) and at the anchor (`anchor_lines`); code reads the count, the weekday and the anchor
    date from those lines and computes. Anything it can't read or compute is a flag for the unresolved list."""
    no_class = no_class_dates or set()
    rule = pointer.get("rule") if isinstance(pointer.get("rule"), dict) else {}
    title = re.sub(r"\s+", " ", str(pointer.get("title") or "")).strip()[:300]
    kind = _kind_of(pointer.get("kind"))
    lines = _lines_of(doc, pointer.get("lines"))
    rule_lines = _lines_of(doc, rule.get("rule_lines"))
    anchor_lines = _lines_of(doc, rule.get("anchor_lines"))
    rtype = str(rule.get("type") or "").strip().lower()
    all_lines = sorted(set((lines or []) + (rule_lines or []) + (anchor_lines or [])))
    wording = " | ".join(doc.text(n).strip() for n in all_lines)
    base = {"lines": all_lines, "wording": wording, "title": title, "kind": kind.value if kind else str(pointer.get("kind") or "")[:40]}
    if lines is None or rule_lines is None or anchor_lines is None:
        return Flag("bad_lines", "the lines pointed at aren't lines of this document", **{**base, "lines": []})
    if kind is None:
        return Flag("kind", "that isn't a kind of work Kea keeps", **base)
    if rtype not in RULE_TYPES:
        return Flag("rule_unknown", "that isn't one of the rules code can work out", **base)
    if not title:
        return Flag("title", "no title was given", **base)
    title_text = " | ".join(doc.text(n).strip() for n in lines)
    why = _title_check(title, title_text, ctx)
    if why:
        return Flag("title", why, **base)
    saved_kind, why = _kind_check(kind, title, title_text)
    if saved_kind is None:
        return Flag("kind", why, **base)
    rule_text = " ".join(doc.text(n).strip() for n in rule_lines)
    anchor_text = " ".join(doc.text(n).strip() for n in anchor_lines)

    def made(d: date, reason: str, name: str = title) -> Checked | Flag:
        if d in no_class:
            return Flag("rule_holiday", f"{d.isoformat()} is a day with no class, so the rule doesn't give a date", dates=[d.isoformat()], **base)
        if not _in_term(d, ctx):
            return Flag("out_of_term", f"{d.isoformat()} is outside the class's term", dates=[d.isoformat()], **base)
        due = ctx.default_due_time if (saved_kind.is_deadline or is_deadline_phrasing(rule_text)) and not saved_kind.is_fixed_time_meeting else None
        times = _find_times(rule_text)
        if due is not None and len({t for _, t, _ in times}) == 1:
            due = times[0][1]
        return Checked(kind=saved_kind, title=name, date=d, due_time=due, start_time=None, date_range_end=None, lines=all_lines, wording=wording, origin="rule", how="rule", rule=rtype, reason=reason)

    if rtype == "days_after":
        m = _R_DAYS_AFTER.search(rule_text)
        if not m:
            return Flag("rule_unreadable", "the rule lines don't say how many days or weeks after", **base)
        raw = m.group(1).lower()
        count = int(raw) if raw.isdigit() else _COUNT[raw]
        days = count * (7 if m.group(2).lower() == "week" else 1)
        anchor, why = _one_date(doc, anchor_lines, ctx)
        if anchor is None:
            return Flag("rule_anchor", why, **base)
        known = meeting_dates if (meeting_dates and _R_MEETING.search(rule_text)) else set()
        r = rule_mod.derive_days_after(anchor.value, days, no_class_dates=no_class, known_meeting_dates=known)
        if not r.confident or r.date is None:
            return Flag("rule_holiday" if r.date is None and (anchor.value + timedelta(days=days)) in no_class else "rule_failed", r.reason, **base)
        out = made(r.date, r.reason)
        return out if isinstance(out, Flag) else [out]
    if rtype == "weekday_after":
        m = _R_WEEKDAY_AFTER.search(rule_text)
        if not m:
            return Flag("rule_unreadable", "the rule lines don't say which weekday after", **base)
        weekday = _WEEKDAY_NAMES.index((m.group(1) or m.group(2)).lower())
        anchor, why = _one_date(doc, anchor_lines, ctx)
        if anchor is None:
            return Flag("rule_anchor", why, **base)
        r = rule_mod.derive_weekday_after(anchor.value, weekday, no_class_dates=no_class)
        if not r.confident or r.date is None:
            return Flag("rule_holiday", r.reason, **base)
        out = made(r.date, r.reason)
        return out if isinstance(out, Flag) else [out]
    if rtype == "every_weekday":
        m = _R_EVERY.search(rule_text)
        if not m:
            return Flag("rule_unreadable", "the rule lines don't say which weekday it repeats on", **base)
        weekday = _WEEKDAY_NAMES.index((m.group(1) or m.group(2) or m.group(3)).lower())
        values = sorted({h.value for n in anchor_lines for h in _find_dates(doc.text(n), ctx)})
        if len(values) != 2:
            return Flag("rule_anchor", "the anchor lines must hold the first and the last day it runs, and nothing else", **base)
        results = rule_mod.derive_every_weekday(values[0], values[1], weekday, no_class_dates=no_class)
        if not results:
            return Flag("rule_failed", "no such weekday falls between those two days", **base)
        outs: list[Checked] = []
        for r in results:
            if r.date is None:
                continue
            c = made(r.date, r.reason, f"{title} ({r.date.strftime('%b')} {r.date.day})")
            if isinstance(c, Flag):
                return c
            outs.append(c)
        return outs
    # week_n: the work belongs to a numbered week whose dates a week table gives.
    m = _R_WEEK_NO.search(anchor_text)
    values = _week_span(anchor_text, ctx) or sorted({h.value for n in anchor_lines for h in _find_dates(doc.text(n), ctx)})
    if not m or len(values) != 2 or (values[1] - values[0]).days > 13:
        return Flag("rule_anchor", "the anchor must be one week's row: its number and its first and last day", **base)
    week_no = int(m.group(1))
    named = {int(x) for x in _R_WEEK_NO.findall(title_text)}
    if named and week_no not in named:
        return Flag("rule_anchor", f"the work's lines name week {sorted(named)[0]}, the anchor is week {week_no}", **base)
    days = sorted(set(_weekdays_in(rule_text)))
    if len(days) > 1:
        return Flag("rule_unreadable", "the rule lines name more than one weekday", **base)
    if len(days) == 1:
        which: int | str = days[0]
    elif _R_WEEK_END.search(rule_text):
        which = "end"
    elif _R_WEEK_START.search(rule_text):
        which = "start"
    else:
        return Flag("rule_unreadable", "the rule lines don't say which day of the week", **base)
    r = rule_mod.derive_week_n({week_no: (values[0], values[1])}, week_no, which, no_class_dates=no_class)
    if not r.confident or r.date is None:
        return Flag("rule_failed", r.reason, **base)
    out = made(r.date, r.reason)
    return out if isinstance(out, Flag) else [out]


# ---------------------------------------------------------------------------
# The whole answer, and the coverage audit
# ---------------------------------------------------------------------------


def dated_work_lines(doc: Numbered, ctx: ReadContext) -> list[dict]:
    """Every line or table row that names graded work and has a date by code's own reading (on the line, just under
    it, or in the date heading above it). These are what an answer must account for."""
    out = []
    headers = {t.header for t in doc.tables if t.header}
    for n in range(1, len(doc.lines) + 1):
        text = doc.text(n)
        if not text.strip() or n in headers or len(text) > 600:
            continue
        kind = _work_kind(text)
        if not is_graded_kind(kind):
            continue
        how, where, hits = own_reading(doc, n, ctx)
        if how == "none":
            continue
        values = sorted({h.value for h in hits if _in_term(h.value, ctx)})
        if not values:
            continue
        out.append({"line": n, "text": text.strip()[:300], "kind": kind.value, "dates": [v.isoformat() for v in values], "how": how, "date_line": where})
    return out


def audit(doc: Numbered, ctx: ReadContext, accounted: set[int], dismissed: dict[int, str] | None = None) -> list[dict]:
    """The dated work lines no item came from and nobody dismissed. No AI: run on every sync."""
    gone = dismissed or {}
    return [w for w in dated_work_lines(doc, ctx) if w["line"] not in accounted and w["line"] not in gone]


@dataclass
class Reading:
    items: list[Checked] = field(default_factory=list)
    flags: list[Flag] = field(default_factory=list)
    dismissed: dict[int, str] = field(default_factory=dict)
    uncovered: list[dict] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "items": [i.as_dict() for i in self.items],
            "flags": [f.as_dict() for f in self.flags],
            "dismissed": [{"line": n, "why": w} for n, w in sorted(self.dismissed.items())],
            "uncovered": self.uncovered,
        }


def check_answer(
    doc: Numbered,
    answer: dict,
    ctx: ReadContext,
    *,
    origin: str = "lines",
    no_class_dates: set[date] | None = None,
    meeting_dates: set[date] | None = None,
    max_items: int = 400,
) -> Reading:
    """The AI's whole answer for one document: each pointer checked, each dismissal kept with its reason, and the
    audit of what is left. Nothing in the answer is trusted: a shape code doesn't know is a flag."""
    out = Reading()
    pointers = answer.get("items") if isinstance(answer, dict) else None
    if not isinstance(pointers, list):
        pointers = []
        out.flags.append(Flag("answer", "the answer had no list of items"))
    seen: set[tuple] = set()
    for p in pointers[:max_items]:
        if not isinstance(p, dict):
            out.flags.append(Flag("answer", "an item in the answer wasn't an item"))
            continue
        if isinstance(p.get("rule"), dict) and p.get("rule"):
            got = check_rule(doc, p, ctx, no_class_dates=no_class_dates, meeting_dates=meeting_dates)
        else:
            got = check_pointer(doc, p, ctx, origin=origin)
        for c in got if isinstance(got, list) else [got]:
            if isinstance(c, Flag):
                out.flags.append(c)
                continue
            key = (family(c.kind), c.title.lower(), c.date)
            if key in seen:
                continue
            seen.add(key)
            out.items.append(c)
    if isinstance(answer, dict) and isinstance(answer.get("dismissed"), list):
        for d in answer["dismissed"][:max_items]:
            if not isinstance(d, dict):
                continue
            why = re.sub(r"\s+", " ", str(d.get("why") or "")).strip()[:200]
            lines = _lines_of(doc, d.get("lines"))
            # (A dismissal with no reason, or of lines that aren't there, dismisses nothing.)
            if not why or lines is None:
                continue
            for n in lines:
                out.dismissed[n] = why
    accounted = {n for c in out.items for n in c.lines} | {n for f in out.flags for n in f.lines}
    out.uncovered = audit(doc, ctx, accounted, out.dismissed)
    return out


# ---------------------------------------------------------------------------
# With no AI: what code alone reads, as suggestions
# ---------------------------------------------------------------------------


def suggestions(doc: Numbered, ctx: ReadContext) -> list[dict]:
    """Dated work lines read by code alone. With no AI connected these are shown to the person to confirm; they are
    never put on the calendar by themselves."""
    out = []
    for w in dated_work_lines(doc, ctx):
        if len(w["dates"]) != 1:
            continue
        out.append({"line": w["line"], "text": w["text"], "kind": w["kind"], "date": w["dates"][0], "how": w["how"], "date_line": w["date_line"]})
    return out
