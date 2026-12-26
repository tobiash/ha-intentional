"""Verify the shipped panel and exercise source helpers without a DOM."""

import json
import subprocess

from tools.bundle_panel import ASSET, SOURCE, bundle_panel


def test_generated_panel_is_current() -> None:
    assert ASSET.read_bytes() == bundle_panel(), "Run python tools/bundle_panel.py"


def test_simulation_source_preserves_explicit_empty_selector_matches() -> None:
    source = "\n".join(
        (SOURCE / name).read_text() for name in ("serialization.js", "simulation.js")
    )
    script = source + """
const step = {...newScenarioStep(), advance: "250",
  states: [{entity: "sensor.temperature", value: "21", json: true}],
  actual: [{entity: "light.desk", value: "on", manual: true}]};
const selectors = [{area: " office ", targets: ""}];
console.log(JSON.stringify(buildSimulationScenario([step], selectors)));
"""
    result = subprocess.run(["node"], input=script, check=True, capture_output=True, text=True)
    assert json.loads(result.stdout) == {
        "timeline": [
            {
                "advance_ms": 250,
                "states": {"sensor.temperature.state": 21},
                "actual": {"light.desk": {"state": "on", "user_id": "simulation-user"}},
            }
        ],
        "selectors": [{"selector": {"area": "office"}, "targets": []}],
    }
