"""Chromium regressions for optional Review changes comparisons."""

import pytest

from tests.test_frontend_browser import page, pytestmark  # noqa: F401


@pytest.mark.parametrize("pending", ["world", "published validation"])
def test_review_can_apply_after_optional_comparison_times_out(page, pending):  # noqa: F811
    page.evaluate("panel.hass = hass")
    page.get_by_role("button", name="Desk lamp", exact=False).click()
    page.get_by_role("button", name="Edit rule", exact=True).click()
    page.get_by_role("slider", name="Set brightness").press("ArrowRight")
    page.evaluate(
        """pending => {
          const previous = api;
          window.api = async (method, path, data) => {
            if (path === 'preview') return {valid: true, preview: []};
            if (path === 'world' && pending === 'world') return new Promise(() => {});
            if (path === 'validate' && data.contents === rules && pending === 'published validation') {
              return new Promise(() => {});
            }
            return previous(method, path, data);
          };
        }""",
        pending,
    )
    page.get_by_role("button", name="Review changes").click()
    page.get_by_role("button", name="Apply changes").wait_for(timeout=4000)
    assert page.get_by_role("button", name="Apply changes").is_enabled()
    message = (
        "Current desired state is unavailable"
        if pending == "world"
        else "Configured modifiers could not be compared"
    )
    assert page.get_by_text(message, exact=False).is_visible()


def test_review_display_marks_held_target_omissions_as_unknown(page):  # noqa: F811
    page.evaluate("panel.hass = hass")
    page.get_by_role("button", name="Desk lamp", exact=False).click()
    page.get_by_role("button", name="Edit rule", exact=True).click()
    page.get_by_role("slider", name="Set brightness").press("ArrowRight")
    page.evaluate("""() => {
      const previous = api;
      world.targets[0].rules = [{rule_id: 'occupied', phase: 'held', active_intent_count: 1}];
      window.api = (method, path, data) => path === 'preview'
        ? Promise.resolve({valid: true, preview: []}) : previous(method, path, data);
    }""")
    page.get_by_role("button", name="Review changes").click()
    assert page.get_by_role("heading", name="Desk lamp · Lifecycle impact unknown").is_visible()
    assert page.get_by_text("60% → Unknown", exact=True).is_visible()
    assert page.get_by_text("Potential withdrawal").count() == 0
