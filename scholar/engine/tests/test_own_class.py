"""own-class-save / own-class-remove: a class the student made with their own AI, saved in one go as a synthetic
course with its chapters, weeks and optional checkpoint quizzes (Kea's "Make your own class")."""

from __future__ import annotations

import json
import os
from pathlib import Path

from typer.testing import CliRunner

from academic_sync.cli import app
from academic_sync.db import repository
from academic_sync.db.migrations import run_migrations
from academic_sync.db.session import get_engine, reset_engine_cache, session_scope

runner = CliRunner()


def _isolated_db(tmp_path: Path) -> None:
    reset_engine_cache()
    os.environ["ACADEMIC_SYNC_DB_PATH"] = str(tmp_path / "test.db")
    from academic_sync.config import clear_caches

    clear_caches()
    run_migrations(get_engine(f"sqlite:///{(tmp_path / 'test.db').as_posix()}"))


CLASS = {
    "code": "MYLA101",
    "name": "Linear Algebra — introductory undergraduate",
    "start": "2027-01-04",
    "end": "2027-01-17",
    "chapters": [
        {
            "label": "Chapter 1",
            "title": "Vectors and Linear Combinations",
            "objectives": ["Add vectors", "Scale vectors"],
            "vocabulary": "vector, scalar",
            "sections": ["1.1 Vectors"],
            "reading_url": "https://openstax.org/books/x/pages/1-1",
            "reading_label": "OpenStax — 1.1 Vectors",
            "summary": "What vectors are.",
        },
        {"label": "Chapter 2", "title": "Matrices", "objectives": ["Recall Chapter 1", "Multiply matrices"], "vocabulary": "matrix"},
    ],
    "weeks": [
        {"start": "2027-01-04", "end": "2027-01-10", "chapters": "Chapter 1: Vectors and Linear Combinations"},
        {"start": "2027-01-11", "end": "2027-01-17", "chapters": "Chapter 2: Matrices", "links": [{"label": "Notes", "url": "https://ocw.mit.edu/x", "kind": "handout"}]},
    ],
    "checkpoints": [{"title": "Checkpoint 1 (Ch 1–2)", "date": "2027-01-17", "chapters": ["Chapter 1", "Chapter 2"], "final": True}],
}


def _save(tmp_path: Path, data: dict) -> dict:
    f = tmp_path / "own-class" / "save.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(data), encoding="utf-8")
    r = runner.invoke(app, ["own-class-save", str(f)])
    assert r.exit_code == 0, r.stdout
    return json.loads(r.stdout.strip().splitlines()[-1])


def test_saves_a_synthetic_class_with_chapters_weeks_and_checkpoints(tmp_path):
    _isolated_db(tmp_path)
    out = _save(tmp_path, CLASS)
    assert out["ok"] and out["chapters"] == 2 and out["weeks"] == 2 and out["checkpoints"] == 1
    with session_scope() as s:
        c = repository.get_course(s, out["course_id"])
        assert c.is_synthetic and c.term == "Made by you" and str(c.start_date) == "2027-01-04"
        topics = {t.chapter_label: t for t in repository.list_chapter_topics_for_course(s, c.id)}
        assert topics["Chapter 1"].title == "Vectors and Linear Combinations"
        assert topics["Chapter 1"].objectives == ["Add vectors", "Scale vectors"]
        assert topics["Chapter 1"].reading_url.startswith("https://openstax.org")
        assert topics["Chapter 1"].summary == "What vectors are."
        items = repository.list_items_for_course(s, c.id)
        weeks = [i for i in items if i.item_type.value == "weekly_reading"]
        assert len(weeks) == 2 and weeks[1].weekly_links[0].url == "https://ocw.mit.edu/x"
        test = next(i for i in items if i.item_type.value == "final_exam")
        assert test.is_optional and test.covered_chapters == ["Chapter 1", "Chapter 2"]


def test_saving_again_updates_instead_of_duplicating(tmp_path):
    _isolated_db(tmp_path)
    first = _save(tmp_path, CLASS)
    again = _save(tmp_path, {**CLASS, "name": "Linear Algebra II"})
    assert again["course_id"] == first["course_id"]
    with session_scope() as s:
        assert len([c for c in repository.list_courses(s) if c.course_code == "MYLA101"]) == 1
        assert len(repository.list_items_for_course(s, first["course_id"])) == 3
        assert len(repository.list_chapter_topics_for_course(s, first["course_id"])) == 2


def test_never_takes_over_a_real_class_and_refuses_files_outside_data(tmp_path):
    _isolated_db(tmp_path)
    runner.invoke(app, ["course", "add", "--code", "MYLA101", "--name", "Real", "--term", "Spring 2027"])
    f = tmp_path / "save.json"
    f.write_text(json.dumps(CLASS), encoding="utf-8")
    r = runner.invoke(app, ["own-class-save", str(f)])
    assert r.exit_code == 1 and "already one of your classes" in r.stdout
    outside = tmp_path.parent / "elsewhere.json"
    outside.write_text("{}", encoding="utf-8")
    assert runner.invoke(app, ["own-class-save", str(outside)]).exit_code == 1


def test_remove_archives_only_made_classes(tmp_path):
    _isolated_db(tmp_path)
    out = _save(tmp_path, CLASS)
    runner.invoke(app, ["course", "add", "--code", "BIO112", "--name", "Bio", "--term", "Fall 2026"])
    assert runner.invoke(app, ["own-class-remove", "--course", "BIO112"]).exit_code == 1
    assert runner.invoke(app, ["own-class-remove", "--course", "MYLA101"]).exit_code == 0
    with session_scope() as s:
        assert repository.get_course(s, out["course_id"]).status.value == "archived"


def test_course_remove_archives_any_class_by_id_and_keeps_its_items(tmp_path):
    """Kea 0.163: the student deletes a class that has ended. Archived (items can't be deleted), never re-imported."""
    _isolated_db(tmp_path)
    runner.invoke(app, ["course", "add", "--code", "BIO112", "--name", "Bio", "--term", "Fall 2026", "--d2l-id", "665290"])
    with session_scope() as s:
        cid = next(c.id for c in repository.list_courses(s) if c.course_code == "BIO112")
    assert runner.invoke(app, ["course-remove", "--course", "nope"]).exit_code == 1
    r = runner.invoke(app, ["course-remove", "--course", cid])
    assert r.exit_code == 0 and json.loads(r.stdout)["course_id"] == cid
    with session_scope() as s:
        assert repository.get_course(s, cid).status.value == "archived"
    # (Already deleted: a second delete is refused rather than silently "succeeding".)
    assert runner.invoke(app, ["course-remove", "--course", cid]).exit_code == 1
