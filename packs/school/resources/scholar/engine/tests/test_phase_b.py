"""Kea 0.170: the stale depth "gaps" notes are cleared once (and safely again), and tests' chapter links are saved
only as chapters the class has."""
from __future__ import annotations

import json
import os
import uuid
from datetime import date, datetime, time
from pathlib import Path

from sqlalchemy import text
from typer.testing import CliRunner

from academic_sync.cli import app
from academic_sync.db import repository
from academic_sync.db.migrations import MIGRATIONS, _0025_clear_stale_gap_notes, run_migrations
from academic_sync.db.session import get_engine, reset_engine_cache, session_scope
from academic_sync.models.domain import AcademicItem, ChapterTopic
from academic_sync.models.enums import ItemStatus, ItemType
from academic_sync.reconciliation.fingerprint import compute_fingerprint

runner = CliRunner()


def _topic(session, course, label, verdict=None, note=None, reviewed=None):
    repository.upsert_chapter_topic(session, ChapterTopic(id=uuid.uuid4().hex, course_id=course.id, chapter_label=label, title=label))
    row = repository.find_chapter_topic(session, course.id, label)
    row.depth_verdict, row.depth_note, row.depth_reviewed_at = verdict, note, reviewed
    session.flush()
    return row


def test_stale_gap_notes_are_cleared_and_newer_reviews_kept(session, make_course):
    course = make_course()
    old = _topic(session, course, "Chapter 5", "gaps", "Textbook: no worked example of osmosis", datetime(2026, 11, 2, 9, 0))
    undated = _topic(session, course, "Chapter 6", "gaps", "Textbook chapter too thin", None)
    fine = _topic(session, course, "Chapter 7", "ok", "Checked every objective", datetime(2026, 11, 2, 9, 0))
    later = _topic(session, course, "Chapter 8", "gaps", "Questions: none on reading a graph", datetime(2026, 12, 20, 9, 0))

    assert MIGRATIONS[-1] is _0025_clear_stale_gap_notes
    for _ in range(2):  # an older Kea on another PC resets the schema version: running again must change nothing more
        _0025_clear_stale_gap_notes(session)
        session.flush()
        for row in (old, undated, fine, later):
            session.refresh(row)
        assert (old.depth_verdict, old.depth_note) == (None, None)
        assert (undated.depth_verdict, undated.depth_note) == (None, None)
        assert (fine.depth_verdict, fine.depth_note) == ("ok", "Checked every objective")
        assert (later.depth_verdict, later.depth_note) == ("gaps", "Questions: none on reading a graph")
    # The chapters themselves are untouched.
    assert old.title == "Chapter 5" and old.depth_reviewed_at == datetime(2026, 11, 2, 9, 0)


def test_test_links_set_accepts_only_the_classes_chapters(tmp_path: Path):
    reset_engine_cache()
    os.environ["ACADEMIC_SYNC_DB_PATH"] = str(tmp_path / "test.db")
    from academic_sync.config import clear_caches

    clear_caches()
    run_migrations(get_engine(f"sqlite:///{(tmp_path / 'test.db').as_posix()}"))
    added = runner.invoke(app, ["course", "add", "--code", "BIO112", "--name", "Bio", "--term", "Fall 2026"])
    course_id = added.stdout.strip().split("id=")[-1]
    exam_id, hw_id = uuid.uuid4().hex, uuid.uuid4().hex
    with session_scope() as session:
        for label in ("Chapter 32", "Chapter 34"):
            repository.upsert_chapter_topic(session, ChapterTopic(id=uuid.uuid4().hex, course_id=course_id, chapter_label=label, title=label))
        repository.upsert_academic_item(session, AcademicItem(
            id=exam_id, course_id=course_id, item_type=ItemType.EXAM, title="Exam 4", date=date(2026, 11, 20), due_time=time(9, 0),
            status=ItemStatus.CLEAR, fingerprint=compute_fingerprint(course_id, "exam", "Exam 4"), covered_chapters=["Chapter 32", "33"]))
        repository.upsert_academic_item(session, AcademicItem(
            id=hw_id, course_id=course_id, item_type=ItemType.ASSIGNMENT, title="HW 4", date=date(2026, 11, 21), due_time=time(23, 59),
            status=ItemStatus.CLEAR, fingerprint=compute_fingerprint(course_id, "assignment", "HW 4")))

    fixes = tmp_path / "link-fixes.json"
    # (A label the class doesn't have is refused even if Kea's file names it; work that isn't a test is never touched.)
    fixes.write_text(json.dumps([{"id": exam_id, "to": ["Chapter 32", "Chapter 99"]}, {"id": hw_id, "to": ["Chapter 34"]}, {"id": "nope", "to": []}]), encoding="utf-8")

    def saved(item_id):
        with session_scope() as session:
            raw = session.execute(text("SELECT covered_chapters_json FROM academic_items WHERE id = :i"), {"i": item_id}).scalar()
            return json.loads(raw) if isinstance(raw, str) else (raw or [])

    first = runner.invoke(app, ["test-links-set", "--file", str(fixes)])
    assert first.exit_code == 0, first.stdout
    assert json.loads(first.stdout.strip().splitlines()[-1]) == {"changed": 1}
    assert saved(exam_id) == ["Chapter 32"]
    assert saved(hw_id) == []
    again = runner.invoke(app, ["test-links-set", "--file", str(fixes)])
    assert json.loads(again.stdout.strip().splitlines()[-1]) == {"changed": 0}
    assert saved(exam_id) == ["Chapter 32"]
