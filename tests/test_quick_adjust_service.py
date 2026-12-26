"""Exercise the real registered HA fire service and its existing lifecycle."""

import asyncio
import json
from pathlib import Path

import pytest

from tests.dependencies import require_test_dependency

require_test_dependency("homeassistant", reason="homeassistant not installed")
require_test_dependency(
    "pytest_homeassistant_custom_component",
    reason="pytest-homeassistant-custom-component not installed",
)

from aiohttp.test_utils import make_mocked_request  # noqa: E402
from homeassistant.core import Context  # noqa: E402
from homeassistant.exceptions import HomeAssistantError, Unauthorized  # noqa: E402
from pytest_homeassistant_custom_component.common import MockConfigEntry  # noqa: E402

from custom_components.intentional._engine.intent import Authority  # noqa: E402
from custom_components.intentional._engine.target_policy import TargetPolicy  # noqa: E402
from custom_components.intentional._engine.yaml_loader import Rule  # noqa: E402
from custom_components.intentional.api import (  # noqa: E402
    IntentionalPresentationView,
    _engine_for,
    _runtime_for,
)


@pytest.fixture
async def adjustment_engine(hass, enable_custom_integrations, tmp_path: Path):
    (tmp_path / "test.yaml").write_text("""
- id: evening
  group: living
  when: "true"
  emit:
    target: light.test
    set: {state: "on", brightness_pct: 50}
- id: other
  group: office
  when: "true"
  emit:
    target: light.other
    set: {state: "on"}
""")
    hass.states.async_set("light.test", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("light.other", "on", {"supported_color_modes": ["onoff"]})
    entry = MockConfigEntry(domain="intentional", data={"rule_dir": str(tmp_path)})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)

    async def accept_service(_call):
        pass

    for service in ("turn_on", "turn_off"):
        hass.services.async_register("light", service, accept_service)
    try:
        async with asyncio.timeout(3):
            while _runtime_for(hass).health()["status"] != "ok":
                await asyncio.sleep(0.01)
        yield _engine_for(hass)
    finally:
        await hass.config_entries.async_unload(entry.entry_id)


async def test_scoped_fire_preserves_existing_timed_and_hold_contract(
    hass,
    hass_admin_user,
    hass_read_only_user,
    adjustment_engine,
):
    engine = adjustment_engine
    payload = {
        "target": "light.test",
        "brightness_pct": 35,
        "ttl": 300,
        "resume": "timed",
        "dashboard_scope": {"domain": "light", "group": "living"},
    }

    view = IntentionalPresentationView()
    request = make_mocked_request(
        "GET",
        "/api/intentional/presentation?domain=light&group=living",
        app={"hass": hass},
    )
    request["hass_user"] = hass_read_only_user
    assert "quick_adjust" not in json.loads((await view.get(request)).body)["capabilities"]
    request["hass_user"] = hass_admin_user
    assert json.loads((await view.get(request)).body)["capabilities"]["quick_adjust"] == {
        "light.test": ["state", "brightness_pct"],
    }

    async def fire(data, user=hass_admin_user):
        await hass.services.async_call(
            "intentional",
            "fire",
            data,
            blocking=True,
            context=Context(user_id=user.id),
        )

    with pytest.raises(Unauthorized):
        await fire(payload, hass_read_only_user)
    with pytest.raises(HomeAssistantError, match="outside"):
        await fire({**payload, "dashboard_scope": {"group": "office"}})
    with pytest.raises(HomeAssistantError, match="does not support"):
        await fire({**payload, "target": "light.other", "dashboard_scope": {}})
    with pytest.raises(HomeAssistantError, match="duration"):
        await fire({**payload, "ttl": 0})
    with pytest.raises(HomeAssistantError, match="one light adjustment"):
        await fire({**payload, "state": "on"})
    assert not engine.list_active_user_intents()

    # The unscoped service retains its existing hold behavior.
    await fire({"target": "light.test", "state": "off", "hold": True, "resume": "until_resumed"})
    (hold,) = engine.list_active_user_intents("light.test")
    with pytest.raises(HomeAssistantError, match="already has"):
        await fire(payload)
    assert engine.list_active_user_intents("light.test") == [hold]

    await hass.services.async_call("intentional", "clear", {"target": "light.test"}, blocking=True)
    engine.add_rule(
        Rule(
            id="protected-cap",
            when="true",
            target="light.test",
            cap={"brightness_pct": 20},
            authority=Authority.PROTECTED,
        )
    )
    engine.evaluate_all()
    await fire(payload)
    assert engine.resolve("light.test").value["brightness_pct"] == 20
    (intent,) = engine.list_active_user_intents("light.test")
    assert intent.set == {"brightness_pct": 35}
    assert intent.manual_resume == "timed"
    assert intent.ttl_ms == 300_000
    with pytest.raises(HomeAssistantError, match="already has"):
        await fire(payload)
    assert engine.list_active_user_intents("light.test") == [intent]


@pytest.mark.parametrize(
    ("allowed_field", "forbidden", "valid"),
    [
        ("state", {"brightness_pct": 35}, {"state": "off"}),
        ("brightness_pct", {"state": "off"}, {"brightness_pct": 35}),
    ],
)
async def test_scoped_fire_rejects_forbidden_field_without_creating_override(
    hass,
    hass_admin_user,
    adjustment_engine,
    allowed_field,
    forbidden,
    valid,
):
    engine = adjustment_engine
    engine.load_rules(
        [Rule(id="living", when="true", target="light.test", set=valid, group="living")],
        target_policies={"light.test": TargetPolicy(allowed_fields=frozenset({allowed_field}))},
    )
    engine.evaluate_all()

    request = make_mocked_request(
        "GET",
        "/api/intentional/presentation?group=living",
        app={"hass": hass},
    )
    request["hass_user"] = hass_admin_user
    response = await IntentionalPresentationView().get(request)
    assert json.loads(response.body)["capabilities"]["quick_adjust"] == {
        "light.test": [allowed_field],
    }

    async def fire(fields):
        await hass.services.async_call(
            "intentional",
            "fire",
            {
                "target": "light.test",
                "ttl": 300,
                "resume": "timed",
                "dashboard_scope": {"group": "living"},
                **fields,
            },
            blocking=True,
            context=Context(user_id=hass_admin_user.id),
        )

    with pytest.raises(HomeAssistantError, match="does not support"):
        await fire(forbidden)
    assert not engine.list_active_user_intents("light.test")

    await fire(valid)
    (intent,) = engine.list_active_user_intents("light.test")
    assert intent.set == valid
    assert intent.ttl_ms == 300_000
