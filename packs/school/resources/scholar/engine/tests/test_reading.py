"""Class reading where the AI points and code checks: what is saved, the origins, the precedence between two dates
for the same work, the flags, the audit, the paths with no AI and for scanned pages, and site recipes."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import select

from academic_sync import reading
from academic_sync.db import repository
from academic_sync.db.orm import AcademicItemRow, ItemOriginRow, UnresolvedReferenceRow
from academic_sync.extraction import pointed
from academic_sync.extraction import recipe as recipe_mod
from academic_sync.models.domain import AcademicItem
from academic_sync.models.enums import ItemStatus, ItemType
from academic_sync.reconciliation.fingerprint import compute_fingerprint


def live(session, course):
    return sorted(((i.title, i.date) for i in reading._live_items(session, course)), key=lambda x: (x[1], x[0]))


def doc(text, title="Schedule", source_type="d2l_schedule_page", **kw):
    return {"title": title, "source_type": source_type, "text": text, **kw}


def ptr(kind, title, lines, **kw):
    return {"kind": kind, "title": title, "lines": lines, **kw}


def site_record(session, course, title, day, kind=ItemType.ASSIGNMENT):
    """An item as `d2l-reconcile --add-missing` leaves one: from the class site's own list, no document behind it."""
    now = datetime.now()
    item = AcademicItem(
        id=uuid.uuid4().hex, course_id=course.id, source_ids=[], item_type=kind, title=title, date=day, status=ItemStatus.CLEAR,
        source_wording=f'D2L assignment folder "{title}", due {day.isoformat()}', first_seen=now, last_seen=now,
        fingerprint=compute_fingerprint(course.id, kind.value, title),
    )
    return repository.upsert_academic_item(session, item)


SCHEDULE = "Quiz 1 due Friday 9/4\nQuiz 2 due Friday 9/11\nEssay 1\nDue on Sep 20, 2026 23:59\nOffice hours moved to 9/12"
ANSWER = {"items": [ptr("quiz", "Quiz 1", [1]), ptr("quiz", "Quiz 2", [2]), ptr("paper", "Essay 1", [3, 4])], "dismissed": []}


def test_what_passes_is_saved_with_its_origin(session, make_course):
    c = make_course()
    out = reading.save_reading(session, c, doc(SCHEDULE), ANSWER, pointed_by="claude-code")
    assert [i["action"] for i in out["items"]] == ["created"] * 3 and not out["flags"] and not out["uncovered"]
    assert live(session, c) == [("Quiz 1", date(2026, 9, 4)), ("Quiz 2", date(2026, 9, 11)), ("Essay 1", date(2026, 9, 20))]
    origins = session.execute(select(ItemOriginRow)).scalars().all()
    assert {o.origin_type for o in origins} == {"lines"} and sorted(o.lines_json for o in origins) == [[1], [2], [3, 4]]
    # The same text again changes nothing and `prepare` knows it was read.
    again = reading.save_reading(session, c, doc(SCHEDULE), ANSWER)
    assert [i["action"] for i in again["items"]] == ["same"] * 3 and len(live(session, c)) == 3
    assert reading.prepare(session, c, doc(SCHEDULE))["known"] is True
    assert reading.prepare(session, c, doc(SCHEDULE + "\nQuiz 3 due 9/18"))["known"] is False
    assert reading.audit_course(session, c)["clean"] is True


def test_a_failed_pointer_is_a_flag_on_the_unresolved_list_not_an_item(session, make_course):
    c = make_course()
    answer = {"items": [ptr("quiz", "Quiz 1", [1]), ptr("quiz", "Quiz 2", [1]), ptr("paper", "Essay 1", [3, 5])], "dismissed": []}
    out = reading.save_reading(session, c, doc(SCHEDULE), answer)
    assert live(session, c) == [("Quiz 1", date(2026, 9, 4))]
    assert sorted(f["code"] for f in out["flags"]) == ["title", "wrong_row"]
    # Quiz 2's line was pointed at by nothing that passed: the audit names it.
    assert [u["line"] for u in out["uncovered"]] == [2]
    refs = session.execute(select(UnresolvedReferenceRow).where(UnresolvedReferenceRow.resolved.is_(False))).scalars().all()
    assert len(refs) == 2
    flags = reading.list_flags(session, c)
    assert sorted(f["code"] for f in flags) == ["title", "uncovered", "wrong_row"]
    a = reading.audit_course(session, c)
    assert a["clean"] is False and a["open_flags"] == 2 and len(a["uncovered"]) == 1


def test_the_class_sites_own_record_wins_and_the_disagreement_is_shown(session, make_course):
    c = make_course()
    site_record(session, c, "Essay 1", date(2026, 9, 27), ItemType.PAPER)
    out = reading.save_reading(session, c, doc(SCHEDULE), ANSWER)
    essay = next(i for i in out["items"] if i["title"] == "Essay 1")
    assert essay["action"] == "conflict" and essay["calendar_date"] == "2026-09-27"
    # One item, on the site's date; never two.
    assert [x for x in live(session, c) if x[0] == "Essay 1"] == [("Essay 1", date(2026, 9, 27))]
    assert [f["code"] for f in out["flags"]] == ["conflict"]
    # Agreeing with the record is no flag.
    c2 = make_course(code="MAT1340")
    site_record(session, c2, "Essay 1", date(2026, 9, 20), ItemType.PAPER)
    assert not reading.save_reading(session, c2, doc(SCHEDULE), ANSWER)["flags"]


def test_two_documents_that_disagree_one_item(session, make_course):
    c = make_course()
    reading.save_reading(session, c, doc("Lab report 6: Gases due Saturday, October 17, 2026", title="Lab schedule", source_type="lab_handout"), {"items": [ptr("lab_handout", "Lab report 6: Gases", [1])]})
    # A syllabus that says another day has no clear claim over the lab schedule: a conflict, the calendar unchanged.
    out = reading.save_reading(session, c, doc("Lab report 6: Gases due Saturday, October 24, 2026", title="Syllabus", source_type="syllabus"), {"items": [ptr("lab_handout", "Lab report 6: Gases", [1])]})
    assert out["items"][0]["action"] == "conflict" and live(session, c) == [("Lab report 6: Gases", date(2026, 10, 17))]
    # An announcement changes it (the engine's precedence), and the change is the item's origin.
    out = reading.save_reading(session, c, doc("New day: Lab report 6: Gases is due Saturday, November 7, 2026", title="New due dates", source_type="d2l_announcements"), {"items": [ptr("lab_handout", "Lab report 6: Gases", [1])]})
    assert out["items"][0]["action"] == "updated" and live(session, c) == [("Lab report 6: Gases", date(2026, 11, 7))]
    row = session.execute(select(AcademicItemRow)).scalars().one()
    assert session.get(ItemOriginRow, row.id).origin_type == "change"


def test_a_later_announcement_replaces_an_earlier_one(session, make_course):
    c = make_course()
    a = {"items": [ptr("lab_handout", "Lab 2 Handout", [1, 2])]}
    old = doc("Lab 2 Handout\nDue September 7, 2026", title="Share your data", source_type="d2l_announcements", key="news:1", posted="2026-08-26T15:00:00Z")
    new = doc("Lab 2 Handout\nDue September 14, 2026", title="Notes from lab", source_type="d2l_announcements", key="news:2", posted="2026-09-02T17:25:00Z")
    reading.save_reading(session, c, old, a)
    out = reading.save_reading(session, c, new, a)
    assert out["items"][0]["action"] == "updated" and live(session, c) == [("Lab 2 Handout", date(2026, 9, 14))]
    # The older one read again, or read after the newer one, never moves the date back.
    out = reading.save_reading(session, c, {**old, "text": old["text"] + "\n"}, a)
    assert out["items"][0]["action"] == "kept" and live(session, c) == [("Lab 2 Handout", date(2026, 9, 14))] and not out["flags"]


def test_two_announcements_with_no_posting_time_are_a_conflict(session, make_course):
    c = make_course()
    a = {"items": [ptr("lab_handout", "Lab 2 Handout", [1, 2])]}
    reading.save_reading(session, c, doc("Lab 2 Handout\nDue September 7, 2026", title="One", source_type="d2l_announcements", key="news:1"), a)
    out = reading.save_reading(session, c, doc("Lab 2 Handout\nDue September 14, 2026", title="Two", source_type="d2l_announcements", key="news:2"), a)
    assert out["items"][0]["action"] == "conflict" and [f["code"] for f in out["flags"]] == ["conflict"]
    assert live(session, c) == [("Lab 2 Handout", date(2026, 9, 7))]


def test_a_changed_page_updates_its_own_items_and_says_what_it_dropped(session, make_course):
    c = make_course()
    reading.save_reading(session, c, doc(SCHEDULE, key="page:1"), ANSWER)
    changed = "Quiz 1 due Friday 9/4\nQuiz 2 due Monday 9/14\nOffice hours moved to 9/12"
    out = reading.save_reading(session, c, doc(changed, key="page:1"), {"items": [ptr("quiz", "Quiz 1", [1]), ptr("quiz", "Quiz 2", [2])]})
    assert {i["title"]: i["action"] for i in out["items"]} == {"Quiz 1": "same", "Quiz 2": "updated"}
    assert ("Quiz 2", date(2026, 9, 14)) in live(session, c)
    # Essay 1 is no longer on the page: it stays on the calendar and is flagged, never silently removed.
    assert [f["code"] for f in out["flags"]] == ["gone"] and ("Essay 1", date(2026, 9, 20)) in live(session, c)


def test_with_no_ai_code_reads_suggestions_and_nothing_goes_on_the_calendar(session, make_course):
    c = make_course()
    out = reading.save_reading(session, c, doc(SCHEDULE), None)
    assert out["state"] == "suggested" and live(session, c) == []
    flags = reading.list_flags(session, c)
    assert [f["code"] for f in flags] == ["suggestion"] * 3 and all(f["confirm"] for f in flags)
    assert sorted(f["dates"][0] for f in flags) == ["2026-09-04", "2026-09-11", "2026-09-20"]
    # One click confirms one.
    got = reading.settle(session, c, flags[0]["id"], "confirm")
    assert got["ok"] and len(live(session, c)) == 1 and len(reading.list_flags(session, c)) == 2
    assert reading.settle(session, c, flags[1]["id"], "dismiss")["ok"] and len(reading.list_flags(session, c)) == 1
    assert reading.settle(session, c, "nope", "confirm")["ok"] is False
    # Not known as read: with an AI connected later, the page is pointed at.
    assert reading.prepare(session, c, doc(SCHEDULE))["known"] is False


def test_a_scanned_page_is_unverified_until_confirmed(session, make_course):
    c = make_course()
    out = reading.save_reading(session, c, doc(SCHEDULE, scanned=True), ANSWER)
    assert out["state"] == "unverified" and live(session, c) == []
    flags = reading.list_flags(session, c)
    assert [f["code"] for f in flags] == ["unverified"] * 3
    for f in flags:
        assert reading.settle(session, c, f["id"], "confirm")["ok"]
    assert len(live(session, c)) == 3 and reading.list_flags(session, c) == []


def test_two_dates_are_settled_by_picking_one_of_the_pages_own(session, make_course):
    c = make_course()
    out = reading.save_reading(session, c, doc("Quiz 2: 9/14 or 9/21"), {"items": [ptr("quiz", "Quiz 2", [1])]})
    f = out["flags"][0]
    assert f["code"] == "two_dates" and live(session, c) == []
    assert reading.settle(session, c, f["id"], "confirm", pick="2026-12-25")["ok"] is False
    assert reading.settle(session, c, f["id"], "confirm", pick="2026-09-21")["ok"] is True
    assert live(session, c) == [("Quiz 2", date(2026, 9, 21))]


def test_a_rule_item_keeps_its_rule_and_a_holiday_goes_unresolved(session, make_course):
    c = make_course()
    text = "Each lab handout is due 7 days after the lab.\nLab 4 handout\nLab 4 meets Tuesday 9/22\nLab 5 handout\nLab 5 meets Tuesday 9/29"
    rule = lambda title, line, anchor: ptr("lab_handout", title, [line], rule={"type": "days_after", "rule_lines": [1], "anchor_lines": [anchor]})  # noqa: E731
    # Oct 6 is a day off.
    now = datetime.now()
    repository.upsert_academic_item(session, AcademicItem(id=uuid.uuid4().hex, course_id=c.id, source_ids=[], item_type=ItemType.NO_CLASS, title="No class", date=date(2026, 10, 6), status=ItemStatus.CLEAR, first_seen=now, last_seen=now, fingerprint=compute_fingerprint(c.id, "no_class", "No class")))
    out = reading.save_reading(session, c, doc(text), {"items": [rule("Lab 4 handout", 2, 3), rule("Lab 5 handout", 4, 5)]})
    assert [(i["title"], i["date"], i["origin"]) for i in out["items"]] == [("Lab 4 handout", "2026-09-29", "rule")]
    assert [f["code"] for f in out["flags"]] == ["rule_holiday"]
    row = session.execute(select(AcademicItemRow).where(AcademicItemRow.title == "Lab 4 handout")).scalars().one()
    assert row.is_derived and "7 day(s) after 2026-09-22" in row.derivation_rule
    assert session.get(ItemOriginRow, row.id).rule == "days_after"


def test_the_syllabus_stated_count_is_checked(session, make_course):
    c = make_course()
    text = "Grading: there are 3 quizzes and one final exam.\nQuiz 1 due Friday 9/4\nQuiz 2 due Friday 9/11"
    reading.save_reading(session, c, doc(text, title="Syllabus", source_type="syllabus"), {"items": [ptr("quiz", "Quiz 1", [2]), ptr("quiz", "Quiz 2", [3])]})
    a = reading.audit_course(session, c)
    assert [x["why"] for x in a["counts"]] == ["the syllabus says 3 quizzes; the calendar has 2"] and not a["clean"]
    flag = next(f for f in reading.list_flags(session, c) if f["code"] == "count")
    assert reading.settle(session, c, flag["id"], "dismiss", note="the third is in class")["ok"]
    assert reading.audit_course(session, c)["clean"]


def test_check_only_saves_nothing(session, make_course):
    c = make_course()
    out = reading.save_reading(session, c, doc(SCHEDULE), ANSWER, save=False)
    assert len(out["items"]) == 3 and out["saved"] is False and live(session, c) == []
    assert session.execute(select(ItemOriginRow)).scalars().all() == []


def test_an_item_taken_off_on_purpose_is_not_brought_back(session, make_course):
    c = make_course()
    reading.save_reading(session, c, doc(SCHEDULE), ANSWER)
    row = session.execute(select(AcademicItemRow).where(AcademicItemRow.title == "Quiz 2")).scalars().one()
    row.status = "cancelled"
    session.flush()
    out = reading.save_reading(session, c, doc(SCHEDULE + "\n"), ANSWER)
    assert next(i for i in out["items"] if i["title"] == "Quiz 2")["action"] == "kept"
    assert session.get(AcademicItemRow, row.id).status == "cancelled"


# --- site recipes --------------------------------------------------------------------------------------------------

PAGE = "Course work\n\nWeek | Work | Due\n1 | Problem set 1 | Friday 9/4\n2 | Problem set 2 | Friday 9/11\n3 | Midterm exam | Wednesday 9/16\n4 | Review week |"
CTX = pointed.ReadContext(reference_year=2026, term_start=date(2026, 8, 24), term_end=date(2026, 12, 12))


def test_a_recipe_is_data_built_from_a_pointer_at_the_header():
    d = pointed.number_lines(PAGE)
    recipe, why = recipe_mod.from_pointer(d, {"tables": [{"header_line": 3, "title": "Work", "date": "Due"}]})
    assert why == "" and recipe == {"v": 1, "tables": [{"header": ["Week", "Work", "Due"], "title": "Work", "date": "Due", "kind": ""}]}
    assert recipe_mod.from_pointer(d, {"tables": [{"header_line": 4, "title": "Work", "date": "Due"}]})[0] is None
    assert recipe_mod.from_pointer(d, {"tables": [{"header_line": 3, "title": "Work", "date": "Deadline"}]})[0] is None
    assert recipe_mod.valid({"v": 1, "tables": [{"header": ["A", "B"], "title": "A", "date": "A"}]})
    assert recipe_mod.valid({"v": 1, "run": "import os"})


def test_a_recipe_runs_and_saves_through_the_same_checks(session, make_course):
    c = make_course()
    recipe, _ = recipe_mod.from_pointer(pointed.number_lines(PAGE), {"tables": [{"header_line": 3, "title": "Work", "date": "Due"}]})
    out = reading.run_recipe(session, c, doc(PAGE, key="site:work"), recipe)
    assert out["ok"] and out["count"] == 3
    assert live(session, c) == [("Problem set 1", date(2026, 9, 4)), ("Problem set 2", date(2026, 9, 11)), ("Midterm exam", date(2026, 9, 16))]


def test_a_broken_recipe_saves_nothing_and_the_last_items_stay(session, make_course):
    c = make_course()
    recipe, _ = recipe_mod.from_pointer(pointed.number_lines(PAGE), {"tables": [{"header_line": 3, "title": "Work", "date": "Due"}]})
    first = reading.run_recipe(session, c, doc(PAGE, key="site:work"), recipe)
    kept = live(session, c)
    # The page's structure changed: the table's columns are different.
    rebuilt = PAGE.replace("Week | Work | Due", "Wk | Task | Opens | Deadline").replace("| Friday 9/4", "| 8/28 | Friday 9/4").replace("| Friday 9/11", "| 9/4 | Friday 9/11").replace("| Wednesday 9/16", "| 9/9 | Wednesday 9/16").replace("Review week |", "Review week | |")
    out = reading.run_recipe(session, c, doc(rebuilt, key="site:work"), recipe, last_count=first["count"], last_fingerprint=first["fingerprint"])
    assert out["ok"] is False and "no longer on the page" in out["broken"][0] and live(session, c) == kept
    # Fewer items than last time.
    fewer = PAGE.replace("2 | Problem set 2 | Friday 9/11\n", "")
    out = reading.run_recipe(session, c, doc(fewer, key="site:work"), recipe, last_count=3, last_fingerprint=first["fingerprint"])
    assert out["ok"] is False and "fewer than the 3" in " ".join(out["broken"]) and live(session, c) == kept
    # No items at all.
    empty = "Course work\n\nWeek | Work | Due\n1 | To be announced |\n2 | To be announced |"
    out = reading.run_recipe(session, c, doc(empty, key="site:work"), recipe)
    assert out["ok"] is False and "found no work" in out["broken"][0]
    # Dated rows about work that the recipe does not map (a second table it was never told about).
    more = PAGE + "\n\nLab | Report due\nLab report 1 | Monday 9/7\nLab report 2 | Monday 9/14"
    out = reading.run_recipe(session, c, doc(more, key="site:work"), recipe, last_count=3)
    assert out["ok"] is False and "not covered" in out["broken"][0] and live(session, c) == kept


def test_a_recipe_never_gives_a_date_a_row_does_not_have():
    # A row whose weekday and date disagree, and a row with two dates in the date column: neither becomes an item,
    # and both are left over as rows the recipe did not cover, so the recipe is broken, not half-trusted.
    page = "Week | Work | Due\n1 | Problem set 1 | Tuesday 9/4\n2 | Problem set 2 | 9/11 or 9/12\n3 | Problem set 3 | Friday 9/18"
    recipe, _ = recipe_mod.from_pointer(pointed.number_lines(page), {"tables": [{"header_line": 1, "title": "Work", "date": "Due"}]})
    out = recipe_mod.run(pointed.number_lines(page), recipe, CTX)
    assert [p["title"] for p in out["pointers"]] == ["Problem set 3"] and out["ok"] is False


def test_a_flag_about_work_the_site_record_already_has_is_not_asked(session, make_course):
    c = make_course()
    site_record(session, c, "Quiz 2", date(2026, 9, 11), ItemType.QUIZ)
    out = reading.save_reading(session, c, doc("Quiz 2: 9/11 or 9/14\nQuiz 3: 9/18 or 9/21"), {"items": [ptr("quiz", "Quiz 2", [1]), ptr("quiz", "Quiz 3", [2])]})
    assert [f["title"] for f in out["flags"]] == ["Quiz 3"]
    assert live(session, c) == [("Quiz 2", date(2026, 9, 11))]


def test_two_pages_of_the_same_kind_the_one_read_later_stands_as_the_engine_rules(session, make_course):
    c = make_course()
    reading.save_reading(session, c, doc("Quiz 2 due 9/11", title="Schedule A", key="a"), {"items": [ptr("quiz", "Quiz 2", [1])]})
    out = reading.save_reading(session, c, doc("Quiz 2 due 9/14", title="Schedule B", key="b"), {"items": [ptr("quiz", "Quiz 2", [1])]})
    assert [i["action"] for i in out["items"]] == ["updated"]
    assert live(session, c) == [("Quiz 2", date(2026, 9, 14))]
