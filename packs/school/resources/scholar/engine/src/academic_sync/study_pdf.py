"""Study helpers that outlived the generated weekly textbook (Kea no longer writes one anywhere).

What's left:
- freely licensed pictures from Wikimedia Commons for practice questions and flashcards (`study-image`);
- chapter summaries saved on a class's chapter topics (`chapter-summary-set`, `own-class-save`);
- `WORK_ROOT`, the data/study_pdfs/ folder figure specs must sit in (`study-pdf-figure`; the Teach panel's figures);
- `_INACTIVE`, the item statuses that no longer count.

The `study_pdfs` table stays in the schema: existing databases have it, and `depth-due` still reads it.
"""

from __future__ import annotations

import json
import re
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from academic_sync.config import REPO_ROOT
from academic_sync.db import repository
from academic_sync.models.enums import ItemStatus
from academic_sync.safe_paths import safe_stem

WORK_ROOT = REPO_ROOT / "data" / "study_pdfs"

_INACTIVE = {ItemStatus.SUPERSEDED.value, ItemStatus.CANCELLED.value}


def set_topic_summary(session: Session, course_id: str, label: str, summary: str) -> bool:
    row = repository.find_chapter_topic(session, course_id, label)
    if row is None:
        return False
    row.summary = summary.strip()
    session.flush()
    return True


# ---- Wikimedia Commons images ------------------------------------------------------

_COMMONS_API = "https://commons.wikimedia.org/w/api.php"
_UA = "academic-sync-study-pdf/1.0 (personal study tool)"
_OK_LICENSES = ("cc by", "cc-by", "cc0", "public domain", "pd", "no restrictions")


class RateLimited(Exception):
    pass


def _open(url: str, timeout: int) -> bytes:
    """GET with Wikimedia's required User-Agent, backing off on 429/503
    (Commons rate-limits bursts of searches)."""
    import time
    import urllib.error

    for attempt in range(3):
        req = urllib.request.Request(url, headers={"User-Agent": _UA})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body: bytes = resp.read()
                return body
        except urllib.error.HTTPError as exc:
            if exc.code not in (429, 503):
                raise
            raw = exc.headers.get("Retry-After") if exc.headers else None
            wait = int(raw) if raw and raw.isdigit() else 5 * (attempt + 1)
            if wait > 30 or attempt == 2:
                raise RateLimited(
                    f"Wikimedia is rate-limiting downloads; try again in about "
                    f"{max(wait // 60, 1)} minute(s), and space downloads out."
                ) from exc
            time.sleep(wait)
    raise RuntimeError("unreachable")


def _commons_get(params: dict[str, str]) -> dict[str, Any]:
    url = _COMMONS_API + "?" + urllib.parse.urlencode({**params, "format": "json"})
    data: dict[str, Any] = json.loads(_open(url, 30))
    return data


def _strip_html(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", text or "")).strip()


def _image_info(page: dict[str, Any]) -> dict[str, Any] | None:
    info = (page.get("imageinfo") or [{}])[0]
    meta = info.get("extmetadata") or {}
    license_name = _strip_html(meta.get("LicenseShortName", {}).get("value", ""))
    if not license_name.lower().startswith(_OK_LICENSES):
        return None
    artist = _strip_html(meta.get("Artist", {}).get("value", "")) or "Unknown author"
    return {
        "file": page.get("title"),
        "license": license_name,
        "artist": artist[:120],
        "description": _strip_html(meta.get("ImageDescription", {}).get("value", ""))[:300],
        "thumb_url": info.get("thumburl"),
        "page_url": info.get("descriptionurl"),
        "credit": f"{artist[:80]}, {license_name}, via Wikimedia Commons",
    }


_LABELED = re.compile(r"(?i)\b(label+ed|labels?|annotated|annotations?|captioned|captions?|with (names|text|legend)|legend|parts of (a|an|the)|numbered)\b")


def commons_search(query: str, limit: int = 8) -> list[dict[str, Any]]:
    """Freely licensed (CC BY / BY-SA / CC0 / public domain) image files
    on Wikimedia Commons matching `query`, with credit lines."""
    data = _commons_get({
        "action": "query", "generator": "search", "gsrnamespace": "6",
        "gsrsearch": f"{query} filetype:bitmap|drawing", "gsrlimit": str(limit * 2),
        "prop": "imageinfo", "iiprop": "url|extmetadata", "iiurlwidth": "1280",
    })
    pages = sorted((data.get("query") or {}).get("pages", {}).values(),
                   key=lambda p: p.get("index", 0))
    found = [info for p in pages if (info := _image_info(p))]
    # Pictures whose title or description says they carry labels or captions: fine for "what is labeled B?", never for
    # "what is this?" (the owner, 2026-12-01: the name printed on the picture gives the answer away).
    for info in found:
        info["labeled"] = bool(_LABELED.search(f"{info.get('file') or ''} {info.get('description') or ''}"))
    return found[:limit]


def commons_fetch(file_title: str, dest_dir: Path, name: str | None = None) -> dict[str, Any]:
    """Download one Commons file into `dest_dir` as a 1280px raster (a
    standard Wikimedia thumbnail step -- other widths get rate-limited);
    refuses anything not freely licensed."""
    if not file_title.startswith("File:"):
        file_title = "File:" + file_title
    data = _commons_get({
        "action": "query", "titles": file_title, "prop": "imageinfo",
        "iiprop": "url|extmetadata", "iiurlwidth": "1280",
    })
    page: dict[str, Any] = next(iter((data.get("query") or {}).get("pages", {}).values()), {})
    info = _image_info(page)
    if info is None or not info.get("thumb_url"):
        raise ValueError(f"{file_title}: not found or not freely licensed")
    ext = Path(urllib.parse.urlparse(info["thumb_url"]).path).suffix.lower()
    if ext not in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".tif", ".tiff"):
        ext = ".png"
    # (A plain file name in dest_dir, whatever name or title it was given: never a way out of the folder.)
    stem = safe_stem(name or file_title[5:].rsplit(".", 1)[0], fallback="image")
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / f"{stem}{ext}"
    dest.write_bytes(_open(info["thumb_url"], 60))
    info["path"] = str(dest)
    return info
