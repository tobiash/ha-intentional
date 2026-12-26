# Optional Chromium checks

Install Playwright in the test environment and put system `chromium` or
`google-chrome` on PATH. The GitHub Actions workflow does not install
Playwright, so its standard test job skips these checks.

```sh
python -m pip install playwright
python -m pytest -q -rs tests/test_*browser*.py tests/test_frontend_groups.py tests/test_frontend_picker.py
```

For teardown investigations, run with the Home Assistant pytest plugin enabled.
It checks for threads left behind after each test. Playwright's synchronous
API owns a separate loop, and passing file paths for scripts or screenshots
can start executor threads that outlive synchronous driver shutdown. Read
scripts and write screenshots in Python outside that loop. The shared harness
closes the browser context, browser, and driver and reports uncaught page
errors with their JavaScript stacks.
