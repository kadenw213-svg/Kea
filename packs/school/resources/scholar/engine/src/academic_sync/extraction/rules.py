"""Stage 4: derived dates and fabrication guards.

Every function here either returns a confidently-derived answer with an
auditable reason, or returns None with a reason explaining why it refused --
never a guess. Callers must turn a None result into an UnresolvedReference,
not a silently-dropped item.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

_GENERIC_FREQUENCY_MARKERS = [
    "most labs", "most lab", "some labs", "some lab", "generally",
    "typically", "usually", "in most cases",
]


@dataclass
class DerivationResult:
    date: date | None
    rule: str
    confident: bool
    reason: str


def derive_lab_handout_due_date(
    lab_date: date,
    *,
    days_after: int,
    known_lecture_dates: set[date],
    no_class_dates: set[date],
) -> DerivationResult:
    """Apply a deterministic rule like "handout due at the start of lecture
    N days after the lab." Only returns a confident date when the resulting
    day is an actual, known lecture date and not a suppressed no-class day.
    """
    rule = f"Lab handout due at start of lecture {days_after} day(s) after lab on {lab_date.isoformat()}."
    target = lab_date + timedelta(days=days_after)

    if target in no_class_dates:
        return DerivationResult(
            date=None,
            rule=rule,
            confident=False,
            reason=(
                f"{target.isoformat()} is a no-class/holiday date, so the normal "
                "lecture-based due date does not apply. Needs another source to resolve."
            ),
        )
    if known_lecture_dates and target not in known_lecture_dates:
        return DerivationResult(
            date=None,
            rule=rule,
            confident=False,
            reason=(
                f"{target.isoformat()} is not a confirmed lecture date for this course "
                "(no meeting pattern evidence covers it), so the derived due date is unconfirmed."
            ),
        )
    return DerivationResult(
        date=target,
        rule=rule,
        confident=True,
        reason=f"Derived from lab date {lab_date.isoformat()} plus {days_after} day(s); "
        f"{target.isoformat()} is a confirmed lecture date.",
    )


def should_create_pre_lab_quiz(evidence_text: str) -> bool:
    """A pre-lab quiz item may only be created from specific evidence (the
    lab handout itself, a D2L quiz listing naming that lab) -- never from a
    generic syllabus statement like "most labs include a pre-lab quiz."
    """
    lowered = evidence_text.lower()
    if any(marker in lowered for marker in _GENERIC_FREQUENCY_MARKERS):
        return False
    return "pre-lab quiz" in lowered or "prelab quiz" in lowered or "pre lab quiz" in lowered


def is_generic_frequency_statement(text: str) -> bool:
    lowered = text.lower()
    return any(marker in lowered for marker in _GENERIC_FREQUENCY_MARKERS)


# ---------------------------------------------------------------------------
# The closed list of date rules (class reading where the AI points: extraction/pointed.py). The AI names one of
# these and points at the lines that state it; the numbers come from those lines, read by code, and the date is
# worked out here. A rule that isn't one of these, or that lands on a day with no class, gives no date: it goes to
# the unresolved list.
# ---------------------------------------------------------------------------

_WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def derive_days_after(
    anchor: date,
    days: int,
    *,
    no_class_dates: set[date],
    known_meeting_dates: set[date] | None = None,
) -> DerivationResult:
    """"N days (or weeks) after X". When the rule ties the date to a class meeting and the class's meeting days are
    known, the day must be one of them."""
    if days < 1 or days > 120:
        return DerivationResult(None, f"{days} day(s) after {anchor.isoformat()}.", False, "The rule's count of days isn't one Kea works out.")
    r = derive_lab_handout_due_date(anchor, days_after=days, known_lecture_dates=known_meeting_dates or set(), no_class_dates=no_class_dates)
    rule = f"{days} day(s) after {anchor.isoformat()}."
    if r.date is None:
        return DerivationResult(None, rule, False, r.reason)
    return DerivationResult(r.date, rule, True, f"{days} day(s) after {anchor.isoformat()} is {r.date.isoformat()} ({_WEEKDAY_NAMES[r.date.weekday()]}).")


def derive_weekday_after(anchor: date, weekday: int, *, no_class_dates: set[date]) -> DerivationResult:
    """"The <weekday> after X": the first such day strictly after the anchor."""
    step = (weekday - anchor.weekday() - 1) % 7 + 1
    target = anchor + timedelta(days=step)
    rule = f"The {_WEEKDAY_NAMES[weekday]} after {anchor.isoformat()}."
    if target in no_class_dates:
        return DerivationResult(None, rule, False, f"{target.isoformat()} is a no-class/holiday date, so the rule doesn't give a date. Needs another source to resolve.")
    return DerivationResult(target, rule, True, f"The first {_WEEKDAY_NAMES[weekday]} after {anchor.isoformat()} is {target.isoformat()}.")


def derive_every_weekday(start: date, end: date, weekday: int, *, no_class_dates: set[date], limit: int = 40) -> list[DerivationResult]:
    """"Every <weekday> from A to B": each one in the range, the days with no class left out."""
    out: list[DerivationResult] = []
    if end < start:
        return out
    d = start + timedelta(days=(weekday - start.weekday()) % 7)
    rule = f"Every {_WEEKDAY_NAMES[weekday]} from {start.isoformat()} to {end.isoformat()}."
    while d <= end and len(out) < limit:
        if d not in no_class_dates:
            out.append(DerivationResult(d, rule, True, f"{rule} {d.isoformat()} is one of them."))
        d += timedelta(days=7)
    return out


def derive_week_n(
    weeks: dict[int, tuple[date, date]],
    week: int,
    which: int | str,
    *,
    no_class_dates: set[date],
) -> DerivationResult:
    """"Week N" from the class's week table. `which` is a weekday (0 = Monday) inside that week, or 'end' / 'start'
    for the week's last or first day."""
    rule = f"Week {week}."
    if week not in weeks:
        return DerivationResult(None, rule, False, f"The week table has no week {week}.")
    first, last = weeks[week]
    if last < first or (last - first).days > 13:
        return DerivationResult(None, rule, False, f"Week {week}'s dates don't make one week.")
    if which == "end":
        target = last
    elif which == "start":
        target = first
    else:
        days = [first + timedelta(days=i) for i in range((last - first).days + 1) if (first + timedelta(days=i)).weekday() == which]
        if len(days) != 1:
            return DerivationResult(None, rule, False, f"Week {week} ({first.isoformat()} to {last.isoformat()}) doesn't have exactly one {_WEEKDAY_NAMES[int(which)]}.")
        target = days[0]
    if target in no_class_dates:
        return DerivationResult(None, rule, False, f"{target.isoformat()} is a no-class/holiday date, so the rule doesn't give a date. Needs another source to resolve.")
    return DerivationResult(target, f"Week {week} ({first.isoformat()} to {last.isoformat()}).", True, f"Week {week} runs {first.isoformat()} to {last.isoformat()}; the day is {target.isoformat()} ({_WEEKDAY_NAMES[target.weekday()]}).")
