"""Home Assistant Review preview uses bounded, frozen selector membership."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from tests.dependencies import require_test_dependency
from tests.test_frontend_panel import _run_panel_js

CONTENTS = """- id: desk
  while: {binary_sensor.ready: 'on'}
  intent:
    select:
      - domain: light
        area: office
        exclude: [light.excluded]
        brightness_pct: 60
"""


@pytest.fixture
def setup_preview(monkeypatch):
    require_test_dependency("homeassistant", reason="homeassistant not installed")
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er

    from custom_components.intentional import api
    from custom_components.intentional._engine.engine import Engine
    from custom_components.intentional._engine.yaml_loader import load_rules_from_string

    entries = {
        entity: SimpleNamespace(entity_id=entity, area_id=None, device_id="desk")
        for entity in ("light.desk", "light.excluded")
    }
    monkeypatch.setattr(er, "async_get", lambda _: SimpleNamespace(entities=entries))
    monkeypatch.setattr(
        dr, "async_get",
        lambda _: SimpleNamespace(async_get=lambda _: SimpleNamespace(area_id="office")),
    )
    states = {"light.desk": SimpleNamespace(entity_id="light.desk", state="off", attributes={})}
    engine = Engine(selector_resolver=lambda _: ["light.desk"])
    engine.load_rules(load_rules_from_string(CONTENTS))
    engine.update_state("binary_sensor.ready", "on")
    engine.evaluate_all()
    hass = SimpleNamespace(
        config_entries=SimpleNamespace(async_entries=lambda _: [SimpleNamespace(entry_id="entry")]),
        data={api.DOMAIN: {"entry": engine}},
        states=SimpleNamespace(get=states.get, async_all=lambda: states.values()),
    )

    def request(**payload):
        class Request(dict):
            app = {"hass": hass}

            async def json(self):
                return payload

        return Request(hass_user=SimpleNamespace(is_admin=True))

    return api, engine, entries, states, request


@pytest.mark.asyncio
async def test_unchanged_selector_review_uses_current_membership(setup_preview):
    api, engine, _, _, request = setup_preview
    before = engine.export_lifecycle_records(), dict(engine.state)
    candidate = "# comment only\n" + CONTENTS
    response = await api.IntentionalPreviewView().post(
        request(contents=candidate, horizons_ms=[0, 60_000])
    )
    assert response.status == 200, response.text
    preview = json.loads(response.body)
    assert preview["selector_membership"] == "current_snapshot"
    assert [row["target"] for row in preview["preview"]] == ["light.desk"]
    assert preview["preview"][0]["desired"]["brightness_pct"] == 60
    assert [phase["horizon_ms"] for phase in preview["phases"]] == [0, 60_000]
    assert (engine.export_lifecycle_records(), dict(engine.state)) == before

    result = _run_panel_js(f"""(async () => {{
      const panel = new IntentionalPanel();
      panel._screen = "edit";
      panel._contents = {json.dumps(candidate)};
      panel._document = {{contents: {json.dumps(CONTENTS)}}};
      panel._dirty = true;
      panel._render = () => {{}};
      panel._validate = async () => true;
      panel._api = async (_method, path, body) => {{
        if (path === "world") return {{desired_records: [{{
          target: "light.desk", desired: {{brightness_pct: 60}},
        }}]}};
        if (path === "preview" && body.contents === panel._contents &&
            JSON.stringify(body.horizons_ms) === "[0,60000]") return {json.dumps(preview)};
        throw new Error("Unexpected request");
      }};
      await panel._review();
      return [panel._stage, panel._preview?.impact.targets, panel._renderReview()];
    }})()""")
    assert result[:2] == ["Reviewed", []]
    assert "Selectors use current membership at every horizon." in result[2]
    assert 'data-action="save" disabled' not in result[2]

@pytest.mark.asyncio
async def test_http_selector_authorization_precedes_registry_resolution(setup_preview, monkeypatch):
    from aiohttp import web
    from aiohttp.test_utils import make_mocked_request

    api, _, _, _, request = setup_preview

    def unexpected_registry_lookup(_hass):
        pytest.fail("Unauthorized preview inspected selector membership")

    monkeypatch.setattr(api, "ha_selector_planner", unexpected_registry_lookup)

    app = web.Application()
    app["hass"] = request().app["hass"]
    view = api.IntentionalPreviewView()

    async def post(payload):
        http_request = make_mocked_request("POST", view.url, app=app)
        http_request["hass_user"] = SimpleNamespace(is_admin=False)
        http_request.json = AsyncMock(return_value=payload)
        return await view.post(http_request)

    ordinary = """- id: desk
  while: {binary_sensor.ready: 'on'}
  intent: {light.desk: {brightness_pct: 60}}
"""

    for payload in ({"contents": CONTENTS}, {}):
        response = await post({**payload, "horizons_ms": [0]})
        assert response.status == 403
        assert json.loads(response.body) == {
            "error": "Selector horizon preview requires administrator access",
            "code": "forbidden",
        }
    for payload in ({"contents": ordinary, "horizons_ms": [0]}, {"contents": CONTENTS}):
        response = await post(payload)
        assert response.status == 200
        assert json.loads(response.body)["valid"] is True


@pytest.mark.asyncio
async def test_empty_membership_and_bounds(setup_preview):
    api, _, entries, _, request = setup_preview
    draft = request(contents=CONTENTS, horizons_ms=[0])
    entries.clear()
    response = await api.IntentionalPreviewView().post(draft)
    assert response.status == 200, response.text
    assert json.loads(response.body)["preview"] == []
    entries.update({
        f"light.light_{i}": SimpleNamespace(entity_id=f"light.light_{i}", area_id="office")
        for i in range(201)
    })
    response = await api.IntentionalPreviewView().post(draft)
    assert response.status == 400
    assert "at most 200" in response.text

    response = await api.IntentionalSimulateView().post(request(contents=CONTENTS, timeline=[{}]))
    assert response.status == 400
    assert "Missing simulated selector memberships" in response.text


@pytest.mark.asyncio
async def test_new_observation_member_drives_future_phase(setup_preview):
    api, engine, _, states, request = setup_preview
    states["binary_sensor.new"] = SimpleNamespace(
        entity_id="binary_sensor.new", state="on", attributes={}
    )
    contents = CONTENTS.replace(
        "  while: {binary_sensor.ready: 'on'}",
        """  observe:
    select:
      mode: any
      entities:
        - domain: binary_sensor
          state: 'on'
  after: 30s""",
    )
    response = await api.IntentionalPreviewView().post(
        request(contents=contents, horizons_ms=[0, 60_000])
    )
    assert response.status == 200, response.text
    result = json.loads(response.body)
    assert result["preview"] == []
    assert result["phases"][0]["active_rules"] == []
    assert {rule["phase"] for rule in result["phases"][1]["active_rules"]} == {"active"}
    assert "binary_sensor.new.state" not in engine.state
