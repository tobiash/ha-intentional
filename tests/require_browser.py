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


def pytest_configure(config):
    config.pluginmanager.register(RequireBrowserReports())


class RequireBrowserReports:
    def __init__(self):
        self.skipped = False

    def pytest_collectreport(self, report):
        self.skipped |= report.skipped

    def pytest_runtest_logreport(self, report):
        self.skipped |= report.skipped and not hasattr(report, "wasxfail")

    def pytest_sessionfinish(self, session, exitstatus):
        if self.skipped and exitstatus == pytest.ExitCode.OK:
            session.exitstatus = pytest.ExitCode.TESTS_FAILED
            reporter = session.config.pluginmanager.get_plugin("terminalreporter")
            if reporter is not None:
                reporter.write_sep("=", "Browser tests must run without skips", red=True)
