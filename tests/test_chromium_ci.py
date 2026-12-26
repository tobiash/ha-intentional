"""Regression tests for the strict browser CI entry point."""

import sys

import pytest

from tests import require_browser

pytest_plugins = ["pytester"]


@pytest.mark.parametrize("terminal", [True, False], ids=["terminal", "no-terminal"])
@pytest.mark.parametrize(
    ("source", "expected"),
    [
        ({"test_ok": "def test_ok(): pass"}, pytest.ExitCode.OK),
        (
            {"test_skip": "import pytest\ndef test_skipped(): pytest.skip('runtime skip')"},
            pytest.ExitCode.TESTS_FAILED,
        ),
        (
            {
                "test_ok": "def test_ok(): pass",
                "test_skip": "import pytest\npytest.skip('collection skip', allow_module_level=True)",
            },
            pytest.ExitCode.TESTS_FAILED,
        ),
        ({"test_empty": ""}, pytest.ExitCode.NO_TESTS_COLLECTED),
    ],
    ids=["success", "runtime-skip", "collection-skip", "empty"],
)
def test_browser_ci_exit_status(pytester, monkeypatch, source, expected, terminal):
    monkeypatch.setenv("PYTEST_DISABLE_PLUGIN_AUTOLOAD", "1")
    monkeypatch.setattr(require_browser, "pytest_sessionstart", lambda session: None)
    pytester.makepyfile(**source)
    args = () if terminal else ("-p", "no:terminal")
    assert pytester.runpytest_inprocess(*args, plugins=[require_browser]).ret == expected


def test_browser_ci_rejects_missing_executable(pytester, monkeypatch):
    monkeypatch.setenv("PYTEST_DISABLE_PLUGIN_AUTOLOAD", "1")
    monkeypatch.setattr(require_browser, "which", lambda name: None)
    result = pytester.runpytest_inprocess(plugins=[require_browser])
    assert result.ret == pytest.ExitCode.USAGE_ERROR
    result.stderr.fnmatch_lines(["*Browser tests require chromium or google-chrome on PATH*"])


def test_browser_ci_rejects_missing_playwright(pytester, monkeypatch):
    monkeypatch.setenv("PYTEST_DISABLE_PLUGIN_AUTOLOAD", "1")
    monkeypatch.setattr(require_browser, "which", lambda name: "/usr/bin/chromium")
    monkeypatch.setitem(sys.modules, "playwright.sync_api", None)
    result = pytester.runpytest_inprocess(plugins=[require_browser])
    assert result.ret == pytest.ExitCode.USAGE_ERROR
    result.stderr.fnmatch_lines(["*Browser tests require Playwright*"])
