import json
from unittest.mock import patch

import pytest

from tools import desktop_workflow as workflow


def test_demo_links_real_tools(tmp_path, monkeypatch):
    monkeypatch.setenv("HASS_URL", "https://unused.invalid")
    output = tmp_path / "demo"
    workflow.demo(output)

    timeline = json.loads((output / "timeline.json").read_text())["timeline"]
    assert len(timeline) == 4
    comparison = json.loads((output / "comparison.json").read_text())
    first_change = comparison["differences"][0]
    assert first_change["at"]["elapsed_ms"] == 60_000
    assert first_change["desired_fields"] == [
        {"target": "light.hall", "field": "brightness_pct", "change": "candidate_added"}
    ]
    assert json.loads((output / "checks.json").read_text())["status"] == "checked within bounds"
    with pytest.raises(FileExistsError):
        workflow.demo(output)


@pytest.mark.parametrize("status", [200, 302, 401])
def test_export_reads_only_status_and_never_redirects(tmp_path, status):
    output = tmp_path / "entities.json"
    entity = "light.hall"
    environment = {"HASS_URL": "https://example.invalid:8123/", "HASS_TOKEN": "test-token"}
    with patch.object(workflow.http.client, "HTTPSConnection") as factory:
        connection = factory.return_value
        response = connection.getresponse.return_value.__enter__.return_value
        response.status = status
        if status == 200:
            workflow.export_entities(output, [entity], environment)
            assert json.loads(output.read_text()) == {entity: []}
            with pytest.raises(workflow.WorkflowError, match="already exists"):
                workflow.export_entities(output, [entity], environment)
        else:
            with pytest.raises(workflow.WorkflowError, match="lookup failed"):
                workflow.export_entities(output, [entity], environment)
            assert not output.exists()
        factory.assert_called_once_with("example.invalid", 8123, timeout=5)
        connection.request.assert_called_once_with(
            "GET", "/api/states/light.hall", headers={"Authorization": "Bearer test-token"}
        )
        response.read.assert_not_called()
        connection.close.assert_called_once()


def test_export_validates_before_connecting(tmp_path):
    with patch.object(workflow.http.client, "HTTPSConnection") as factory:
        with pytest.raises(workflow.WorkflowError, match="entity IDs"):
            workflow.export_entities(tmp_path / "output.json", ["light.x/../"], {})
        with pytest.raises(workflow.WorkflowError, match="HTTPS origin"):
            workflow.export_entities(
                tmp_path / "output.json",
                ["light.hall"],
                {"HASS_URL": "http://example.invalid", "HASS_TOKEN": "test-token"},
            )
        factory.assert_not_called()


@pytest.mark.parametrize(
    "origin",
    [
        " https://example.invalid",
        "https://example.invalid\t",
        "https://exam\nple.invalid",
        "\x00https://example.invalid",
        "https://example.invalid\x7f",
        "https://example.invalid\u00a0",
    ],
)
def test_raw_origins_reject_whitespace_and_controls(tmp_path, origin):
    from tools import replay_capture

    environment = {"HASS_URL": origin, "HASS_TOKEN": "fixture-token"}
    with patch.object(workflow.http.client, "HTTPSConnection") as factory:
        with pytest.raises(workflow.WorkflowError, match="HTTPS origin"):
            workflow.export_entities(tmp_path / "output.json", ["light.hall"], environment)
        with pytest.raises(replay_capture.CaptureError, match="HTTP"):
            replay_capture.fetch_history(
                replay_capture.instant(workflow.START),
                replay_capture.instant("2026-01-15T18:05:00Z"),
                {"light.hall": set()},
                environment=environment,
            )
        factory.assert_not_called()


@pytest.mark.parametrize("length", [81, 100, 101])
def test_export_matches_semantic_role_object_length(tmp_path, length):
    output = tmp_path / "entities.json"
    entity = f"sensor.{'a' * length}"
    environment = {"HASS_URL": "https://example.invalid", "HASS_TOKEN": "fixture-token"}
    with patch.object(workflow.http.client, "HTTPSConnection") as factory:
        if length == 101:
            with pytest.raises(workflow.WorkflowError, match="entity IDs"):
                workflow.export_entities(output, [entity], environment)
            factory.assert_not_called()
        else:
            factory.return_value.getresponse.return_value.__enter__.return_value.status = 200
            workflow.export_entities(output, [entity], environment)
            assert json.loads(output.read_text()) == {entity: []}
