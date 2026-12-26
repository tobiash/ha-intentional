"""Lifecycle helpers for optional synchronous Playwright tests."""

from contextlib import contextmanager


@contextmanager
def browser_page(playwright, executable, *, viewport):
    page_errors = []
    with playwright.sync_playwright() as manager:
        browser = manager.chromium.launch(executable_path=executable, headless=True)
        try:
            context = browser.new_context(viewport=viewport)
            try:
                page = context.new_page()
                page.on("pageerror", lambda error: page_errors.append(error))
                page.set_default_timeout(5000)
                yield page
            finally:
                context.close()
        finally:
            browser.close()

    assert not page_errors, "Uncaught browser errors:\n" + "\n".join(
        error.stack or str(error) for error in page_errors
    )


def add_local_script(page, path):
    # Playwright's path option uses its private loop's default executor,
    # whose threads are not joined when the synchronous driver stops.
    source = path.read_text(encoding="utf-8")
    page.add_script_tag(content=f"{source}\n//# sourceURL={path.resolve().as_uri()}")
