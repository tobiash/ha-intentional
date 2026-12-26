"""Regression tests for source-preserving guided rule editing."""

import json

import pytest

from custom_components.intentional.guided_fields import guided_rule_fields
from tests.test_frontend_panel import _run_panel_js


def test_guided_fields_preserve_source_and_reuse_review_and_save() -> None:
    original = (
        "# 💡 Existing document\r\n"
        "- id: complex\r\n"
        "  reason: 'Existing # reason'   # keep this\r\n"
        "  enabled: yes\r\n"
        "  observe: {any: [{all: [{binary_sensor.one: true}]}]}\r\n"
        "  hold:\r\n"
        "    after: 5m\r\n"
        "  intent:\r\n"
        "    light.one: {state: on, brightness_pct: {value: 20}, ttl: 30s}\r\n"
        "\r\n"
        "# keep between rules\r\n"
        "- id: legacy\r\n"
        "  when: sensor.one == 'on'\r\n"
        "  reason: Stay the same\r\n"
        "  emit: {target: light.two, set: {state: 'off'}}"
    )
    document = {"contents": original, "generation": "g1", "guided_fields": guided_rule_fields(original)}
    result = _run_panel_js(r"""(async document => {
      const panel = new IntentionalPanel();
      panel._render = () => {};
      panel._queueValidate = () => {};
      panel.shadowRoot.querySelector = () => null;
      panel._refreshWorld = async () => {};
      panel._document = document;
      panel._contents = document.contents;
      panel._selectRule("complex", {screen: "edit"});
      const mode = panel._editorMode;
      const button = panel._renderYamlRuleEditor().includes('data-action="show-guided-fields"');
      panel._showGuidedFields();
      const noOp = panel._candidateContents() === document.contents;
      const fields = panel._availableGuidedFields();
      const change = (label, value) => panel._updateGuidedField(fields.findIndex(field => field.label === label), value);
      change("Enabled", "false");
      change("Enabled", "true");
      const reverted = panel._candidateContents() === document.contents && !panel._dirty;
      change("Reason", 'Updated: "# yes"');
      change("light.one · State", "off");
      change("light.one · Brightness percent", "101");
      const invalid = panel._validateLocally();
      change("light.one · Brightness percent", "35");
      const calls = [];
      panel._api = async (method, path, data) => {
        calls.push([method, path, data?.contents, data?.expected_generation]);
        if (path === "preview") return {valid: true, preview: []};
        if (path === "world") return {desired_records: []};
        if (path === "rules/document") return {contents: data.contents, generation: "g2"};
        return {valid: true};
      };
      await panel._review();
      const reviewed = panel._stage;
      await panel._save();
      return {mode, button, noOp, reverted, invalid, reviewed, calls, saved: panel._document.contents};
    })(""" + json.dumps(document) + ")")
    expected = (
        original.replace("'Existing # reason'", '"Updated: \\"# yes\\""')
        .replace("state: on", "state: false")
        .replace("value: 20", "value: 35")
    )
    assert result["mode"] == "yaml"
    assert result["button"] and result["noOp"] and result["reverted"]
    assert result["invalid"] == ["light.one · Brightness percent must be a whole number from 0 to 100."]
    assert result["reviewed"] == "Reviewed"
    assert result["calls"] == [
        ["POST", "validate", expected, None],
        ["POST", "preview", expected, None],
        ["GET", "world", None, None],
        ["POST", "validate", expected, None],
        ["PUT", "rules/document", expected, "g1"],
    ]
    assert result["saved"] == expected
    assert [field["label"] for field in document["guided_fields"][1]["fields"]] == [
        "Reason", "light.two · State",
    ]


@pytest.mark.parametrize("contents", [
    "- id: rule\n  reason: one\n  'reason': two\n",
    "- id: rule\n  reason: one\n- id: rule\n  reason: two\n",
    "- id: rule\n  reason: &reason one\n  notes: *reason\n",
    "- id: rule\n  reason: !!str one\n",
    "- id: rule\n  reason: |\n    multiline\n",
    "- id: rule\n  reason: [broken\n",
])
def test_guided_fields_skip_ambiguous_or_unsupported_source(contents: str) -> None:
    assert guided_rule_fields(contents) == []


def test_view_source_from_rule_detail_keeps_the_guided_draft() -> None:
    original = "- id: complex\r\n  reason: Original # keep\r\n"
    document = {"contents": original, "guided_fields": guided_rule_fields(original)}
    result = _run_panel_js(r"""(document => {
      const panel = new IntentionalPanel();
      panel._render = () => {};
      panel._queueValidate = () => {};
      panel.shadowRoot.querySelector = () => null;
      panel._document = document;
      panel._contents = document.contents;
      panel._selectRule("complex", {screen: "edit"});
      panel._showGuidedFields();
      panel._updateGuidedField(0, "Updated");
      panel._handleAction({dataset: {action: "leave-edit", destination: "detail"}});
      const detail = panel._screen;
      panel._handleAction({dataset: {action: "show-yaml-rule"}});
      panel._handleAction({dataset: {action: "continue-draft"}});
      return {detail, screen: panel._screen, mode: panel._editorMode, dirty: panel._dirty,
        candidate: panel._candidateContents()};
    })(""" + json.dumps(document) + ")")
    assert result == {
        "detail": "detail",
        "screen": "edit",
        "mode": "document",
        "dirty": True,
        "candidate": original.replace("Original", '"Updated"'),
    }


def test_document_yaml_reports_invalid_brightness_before_switching() -> None:
    original = "- id: complex\n  intent: {light.one: {brightness_pct: 20}}\n"
    document = {"contents": original, "guided_fields": guided_rule_fields(original)}
    result = _run_panel_js(r"""(document => {
      const panel = new IntentionalPanel();
      panel._render = () => {};
      panel._queueValidate = () => {};
      panel.shadowRoot.querySelector = () => null;
      panel._document = document;
      panel._contents = document.contents;
      panel._selectRule("complex", {screen: "edit"});
      panel._showGuidedFields();
      panel._updateGuidedField(0, "101");
      panel._handleAction({dataset: {action: "guided-document"}});
      const mode = panel._editorMode;
      const feedback = panel._renderValidation();
      panel._updateGuidedField(0, "35");
      panel._handleAction({dataset: {action: "guided-document"}});
      return {mode, feedback, correctedMode: panel._editorMode, candidate: panel._candidateContents()};
    })(""" + json.dumps(document) + ")")
    assert result["mode"] == "partial"
    assert "light.one · Brightness percent must be a whole number from 0 to 100." in result["feedback"]
    assert result["correctedMode"] == "document"
    assert result["candidate"] == original.replace("20", "35")
