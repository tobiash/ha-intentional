# Chromium regression tests

The **Chromium regressions** job runs the panel and dashboard card tests with
Playwright and the browser supplied by the Ubuntu runner. It fails if the
browser or Playwright is missing, no tests are collected, or any test skips.

To reproduce the job, use a Python 3.14 virtual environment with system
`chromium` or `google-chrome` on PATH. The pinned Home Assistant package
supports integration imports for the repair advisor tests.

```sh
python -m pip install -r ci/browser-requirements.txt
python -m pytest -p tests.require_browser -v \
  tests/test_*browser*.py tests/test_frontend_groups.py tests/test_frontend_picker.py
```

For teardown investigations, run with the Home Assistant pytest plugin enabled.
It checks for threads left behind after each test. Playwright's synchronous
API owns a separate loop, and passing file paths for scripts or screenshots
can start executor threads that outlive synchronous driver shutdown. Read
scripts and write screenshots in Python outside that loop. The shared harness
closes the browser context, browser, and driver and reports uncaught page
errors with their JavaScript stacks.
