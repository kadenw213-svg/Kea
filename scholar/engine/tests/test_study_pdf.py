"""What's left of the study-PDF module: the Wikimedia Commons license filter behind `study-image` pictures."""

from __future__ import annotations

import pytest

from academic_sync import study_pdf


@pytest.mark.parametrize("license_name,ok", [
    ("CC BY-SA 4.0", True), ("Public domain", True), ("CC0", True), ("Fair use", False), ("", False),
])
def test_commons_license_filter(license_name, ok):
    page = {"title": "File:X.png", "imageinfo": [{
        "thumburl": "https://upload.example/x.png",
        "extmetadata": {"LicenseShortName": {"value": license_name},
                        "Artist": {"value": "<a>Jane</a>"}},
    }]}
    info = study_pdf._image_info(page)
    assert (info is not None) is ok
    if info:
        assert info["credit"] == f"Jane, {license_name}, via Wikimedia Commons"
