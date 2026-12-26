"""Locate existing scalar tokens for the panel's partial rule editor."""

from __future__ import annotations

import re
from collections import Counter
from typing import Any

import yaml


def _mapping(node: yaml.Node | None) -> dict[str, yaml.Node]:
    if not isinstance(node, yaml.MappingNode):
        return {}
    fields = {}
    for key, value in node.value:
        if not isinstance(key, yaml.ScalarNode) or key.tag != "tag:yaml.org,2002:str":
            return {}
        if key.value in fields:
            return {}
        fields[key.value] = value
    return fields


def _scalar(node: yaml.Node | None, kind: str) -> dict[str, Any] | None:
    if (
        not isinstance(node, yaml.ScalarNode)
        or node.tag != f"tag:yaml.org,2002:{kind}"
        or node.start_mark.line != node.end_mark.line
        or node.start_mark.index == node.end_mark.index
        or any(char in node.value for char in "\r\n\x85\u2028\u2029\0")
    ):
        return None
    return {"start": node.start_mark.index, "end": node.end_mark.index, "value": node.value}


def guided_rule_fields(contents: str) -> list[dict[str, Any]]:
    """Return Unicode code-point offsets into the exact supplied document."""
    try:
        # Even an anchor attached to a parent could give a local edit global effects.
        if any(
            isinstance(token, (yaml.AnchorToken, yaml.AliasToken, yaml.TagToken))
            for token in yaml.scan(contents, Loader=yaml.SafeLoader)
        ):
            return []
        docs = list(yaml.compose_all(contents, Loader=yaml.SafeLoader))
    except (yaml.YAMLError, RecursionError):
        return []

    rules = []
    for doc in docs:
        sequence = doc if isinstance(doc, yaml.SequenceNode) else _mapping(doc).get("rules")
        if isinstance(sequence, yaml.SequenceNode):
            rules.extend(_mapping(item) for item in sequence.value)

    if any(not rule for rule in rules):
        return []

    ids = Counter(node["value"] for rule in rules if (node := _scalar(rule.get("id"), "str")))
    result = []
    for rule in rules:
        rule_id = _scalar(rule.get("id"), "str")
        if rule_id is None or ids[rule_id["value"]] != 1:
            continue
        fields = []
        for key, label, kind in (
            ("enabled", "Enabled", "bool"),
            ("reason", "Reason", "str"),
            ("group", "Group", "str"),
            ("after", "Activate after", "str"),
        ):
            if field := _scalar(rule.get(key), kind):
                if kind == "bool":
                    field["value"] = str(field["value"].lower() in {"yes", "on", "true"}).lower()
                fields.append({**field, "label": label, "kind": kind})

        targets = _mapping(rule.get("intent"))
        emit = _mapping(rule.get("emit"))
        if "intent" not in rule and "set" in emit and (target := _scalar(emit.get("target"), "str")):
            targets = {target["value"]: emit["set"]}
        for target_id, intent in targets.items():
            if not re.fullmatch(r"[a-z0-9_]+\.[a-z0-9_]+", target_id):
                continue
            intent_fields = _mapping(intent)
            for key, label, kind in (
                ("state", "State", "bool"),
                ("brightness_pct", "Brightness percent", "int"),
                ("brightness", "Brightness", "int"),
            ):
                node = intent_fields.get(key)
                if "intent" in rule and (operation := _mapping(node)).keys() == {"value"}:
                    node = operation["value"]
                field = _scalar(node, kind)
                if key == "state" and field is None:
                    kind = "str"
                    field = _scalar(node, kind)
                    if field is None or field["value"] not in {"on", "off"}:
                        continue
                maximum = 100 if key == "brightness_pct" else 255
                if kind == "int" and (
                    field is None
                    or not field["value"].isascii()
                    or not field["value"].isdecimal()
                    or len(field["value"]) > 3
                    or str(int(field["value"])) != field["value"]
                    or int(field["value"]) > maximum
                ):
                    continue
                if kind == "bool":
                    field["value"] = (
                        "on" if field["value"].lower() in {"yes", "on", "true"} else "off"
                    )
                fields.append(
                    {
                        **field,
                        "label": f"{target_id} · {label}",
                        "kind": f"state-{kind}" if key == "state" else "int",
                        **({"maximum": maximum} if kind == "int" else {}),
                    }
                )
        if fields:
            result.append({"id": rule_id["value"], "fields": fields})
    return result
