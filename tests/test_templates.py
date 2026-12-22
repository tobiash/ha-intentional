"""Tests for state-backed templates in rule outputs."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import patch
from zoneinfo import ZoneInfo

from jinja2.nativetypes import NativeEnvironment

from intentional.engine import Engine
from intentional.ha_adapter import sync_state_object_into_engine
from intentional.records import AlertSpec, Effect, IntentSelector
from intentional.rule_model import Rule
from intentional.templates import TemplateRenderer
from intentional.when_parser import referenced_entities
from intentional.yaml_loader import load_rules_from_string


def test_template_entities_are_collected_and_ingested() -> None:
    rules = load_rules_from_string("""
- id: brightness
  while: {input_boolean.demo: on}
  intent:
    light.demo:
      brightness_pct: "{{ states('input_number.brightness') | int }}"
      color_temp_kelvin: "{{ state_attr('sensor.room', 'color_temp_kelvin') }}"
""")
    states = {
        "input_boolean.demo": ("on", {}),
        "input_number.brightness": ("72", {}),
        "sensor.room": ("available", {"color_temp_kelvin": 3000}),
    }

    engine = Engine()
    engine.load_rules(rules)
    for entity_id in referenced_entities(rules):
        state, attributes = states[entity_id]
        sync_state_object_into_engine(
            engine, SimpleNamespace(entity_id=entity_id, state=state, attributes=attributes)
        )
    engine.evaluate_all()
    result = engine.resolve("light.demo")

    assert result is not None
    assert result.value == {"brightness_pct": 72, "color_temp_kelvin": 3000}


def test_static_entity_collection_covers_nested_template_values() -> None:
    rule = Rule(
        id="templates",
        when="true",
        set={"literal": "states('sensor.plain_text')"},
        cap={"example": "{% set upper = states('sensor.cap') %}{{ upper }}"},
        floor={"example": '{{ states(entity_id="sensor.floor") }}'},
        multiply={"example": "{{ states(entity_variable) }}"},
        intent_selectors=(IntentSelector(offset={"example": "{{ states('sensor.selector') }}"}),),
        effects=(
            Effect(
                domain="notify",
                service="test",
                target={"entity_id": ["{{ states('sensor.target') }}"]},
                data={"nested": ({"message": "{{ state_attr('sensor.data', 'message') }}"},)},
            ),
        ),
        alerts=(
            AlertSpec(
                name="room",
                severity="warning",
                summary="Room status",
                annotations={
                    "summary": "{{ state_attr(entity_id='sensor.annotation', attr='message') }}"
                },
            ),
        ),
    )

    assert referenced_entities([rule]) == {
        "sensor.annotation",
        "sensor.cap",
        "sensor.data",
        "sensor.floor",
        "sensor.selector",
        "sensor.target",
    }


def test_state_attr_accepts_nested_and_flat_attributes() -> None:
    renderer = TemplateRenderer()
    state = {
        "sensor.room.attributes": {"message": "Hello", "empty": None},
        "sensor.room.temperature": 23,
        "sensor.room.empty": "ignored",
    }

    assert renderer.render_value("{{ state_attr('sensor.room', 'message') }}", state) == "Hello"
    assert renderer.render_value("{{ state_attr('sensor.room', 'temperature') }}", state) == 23
    assert renderer.render_value("{{ state_attr('sensor.room', 'empty') }}", state) is None
    assert renderer.render_value("{{ state_attr('sensor.room', 'missing') }}", state) is None


def test_effect_now_uses_the_engine_clock_and_configured_timezone() -> None:
    start = datetime(2026, 3, 29, 0, 55, tzinfo=UTC)
    engine = Engine(
        clock_fn=lambda: int(start.timestamp() * 1000),
        template_timezone=ZoneInfo("Europe/Berlin"),
    )
    rules = load_rules_from_string("""
- id: timestamp
  while: {input_boolean.demo: on}
  effect:
    service: notify.test
    data:
      message: "Door opened at {{ now().strftime('%H:%M %z') }}"
""")
    engine.load_rules(rules)
    engine.advance_clock(10 * 60 * 1000)
    engine.update_state("input_boolean.demo", "on")
    engine.evaluate_all()

    [effect] = engine.due_effects()
    assert effect.data == {"message": "Door opened at 03:05 +0200"}


def test_compiled_templates_are_reused_with_fresh_state_and_evicted() -> None:
    source = "{{ states('sensor.room') }}"
    state = {"sensor.room.state": "first"}

    with patch.object(
        NativeEnvironment, "from_string", autospec=True, side_effect=NativeEnvironment.from_string
    ) as compile_template:
        renderer = TemplateRenderer()
        renderer.validate_value(source)
        assert renderer.render_value(source, state) == "first"
        state["sensor.room.state"] = "second"
        assert renderer.render_value(source, state) == "second"
        assert compile_template.call_count == 1

        capacity = renderer._compile.cache_info().maxsize
        assert capacity is not None
        for index in range(capacity):
            renderer.render_value("{{ " + str(index) + " }}", state)
        assert renderer._compile.cache_info().currsize == capacity
        assert renderer.render_value(source, state) == "second"
        assert compile_template.call_count == capacity + 2
