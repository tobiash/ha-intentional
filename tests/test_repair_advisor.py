"""Regression tests for the conservative YAML repair planner."""

import pytest

from custom_components.intentional.repair_advisor import repair_spans

SOURCE = """# 🧪 light.old is a comment
- id: first
  intent: {"light.old": {state: on, brightness_pct: 44}}
- id: second
  intent:
    light.old: {state: off}
"""


def test_spans_cover_only_exact_keys_with_unicode_offsets():
    spans = repair_spans(SOURCE)["light.old"]
    assert [span["rule"] for span in spans] == ["first", "second"]
    assert [SOURCE[span["start"]:span["end"]] for span in spans] == ['"light.old"', "light.old"]
    assert spans[0]["fields"] == ["brightness_pct", "state"]


@pytest.mark.parametrize("extra", [
    "  while: {light.old: on}\n",
    "  reason: \"{{ state('light.old') }}\"\n",
    "  notes: &notes this\n",
    "  effect: {service: light.turn_off, target: {entity_id: light.old}}\n",
])
def test_ambiguous_documents_require_manual_edit(extra):
    assert "light.old" not in repair_spans(SOURCE + extra)


def test_unsupported_fields_and_domains_require_manual_edit():
    assert not repair_spans(SOURCE.replace("brightness_pct", "color_temp_kelvin"))
    assert not repair_spans(SOURCE.replace("light.old", "cover.old"))


@pytest.mark.asyncio
async def test_validate_returns_repair_spans_only_on_request(monkeypatch):
    import json
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from custom_components.intentional import api

    monkeypatch.setattr(api, "_validation_warnings", lambda *_args: [])

    async def executor(function, input_contents):
        return function(input_contents)

    hass = SimpleNamespace(async_add_executor_job=AsyncMock(side_effect=executor))
    request = SimpleNamespace(
        json=AsyncMock(return_value={"contents": SOURCE}),
        app={"hass": hass},
    )
    response = await api.IntentionalValidateView().post(request)
    assert response.status == 200
    assert "repair_spans" not in json.loads(response.body)
    hass.async_add_executor_job.assert_not_awaited()

    request.json.return_value["repair_advisor"] = True
    response = await api.IntentionalValidateView().post(request)
    assert response.status == 200
    assert json.loads(response.body)["repair_spans"] == repair_spans(SOURCE)
    hass.async_add_executor_job.assert_awaited_once_with(repair_spans, SOURCE)
