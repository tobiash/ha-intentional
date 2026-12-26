"""Checks that uncaught JavaScript errors surface from the real browser."""

from shutil import which

import pytest

from tests.browser_harness import browser_page

playwright = pytest.importorskip("playwright.sync_api", reason="optional browser tests need Playwright")
CHROMIUM = which("chromium") or which("google-chrome")
pytestmark = pytest.mark.skipif(not CHROMIUM, reason="system Chromium is required")


def test_uncaught_page_error_fails_browser_cleanup():
    with (
        pytest.raises(AssertionError, match="browser harness sentinel"),
        browser_page(playwright, CHROMIUM, viewport={"width": 390, "height": 844}) as page,
        page.expect_event("pageerror"),
    ):
        page.evaluate("() => { setTimeout(() => { throw new Error('browser harness sentinel'); }); }")
