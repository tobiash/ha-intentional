"""Opt-in pytest plugin for CI runs that require every browser test to run."""

from shutil import which

import pytest


def pytest_sessionstart(session):
    if not (which("chromium") or which("google-chrome")):
        raise pytest.UsageError("Browser tests require chromium or google-chrome on PATH")
    try:
        import playwright.sync_api  # noqa: F401
    except ImportError as error:
        raise pytest.UsageError("Browser tests require Playwright") from error


def pytest_sessionfinish(session, exitstatus):
    if exitstatus == pytest.ExitCode.OK:
        reporter = session.config.pluginmanager.get_plugin("terminalreporter")
        if reporter.stats.get("skipped"):
            reporter.write_sep("=", "Browser tests must run without skips", red=True)
            session.exitstatus = pytest.ExitCode.TESTS_FAILED
