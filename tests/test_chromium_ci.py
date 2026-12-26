"""Regression tests for the strict browser CI entry point."""

import pytest

from tests import require_browser

pytest_plugins = ["pytester"]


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
def test_browser_ci_exit_status(pytester, monkeypatch, source, expected):
    monkeypatch.setenv("PYTEST_DISABLE_PLUGIN_AUTOLOAD", "1")
    monkeypatch.setattr(require_browser, "pytest_sessionstart", lambda session: None)
    pytester.makepyfile(**source)
    assert pytester.runpytest_inprocess(plugins=[require_browser]).ret == expected


def test_browser_ci_rejects_missing_executable(pytester, monkeypatch):
    monkeypatch.setenv("PYTEST_DISABLE_PLUGIN_AUTOLOAD", "1")
    monkeypatch.setattr(require_browser, "which", lambda name: None)
    result = pytester.runpytest_inprocess(plugins=[require_browser])
    assert result.ret == pytest.ExitCode.USAGE_ERROR
    result.stderr.fnmatch_lines(["*Browser tests require chromium or google-chrome on PATH*"])
