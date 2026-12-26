"""Find literal YAML key spans for conservative repair drafts."""

from __future__ import annotations

import re
from collections import defaultdict

import yaml


def _entries(node):
    if not isinstance(node, yaml.MappingNode):
        return {}
    result = {}
    for key, value in node.value:
        if not isinstance(key, yaml.ScalarNode) or key.value in result:
            return {}
        result[key.value] = (key, value)
    return result


def repair_spans(contents: str) -> dict[str, list[dict]]:
    """Offer edits only when every literal mention is a supported intent key."""
    edits = defaultdict(list)
    mentions = defaultdict(set)
    try:
        for token in yaml.scan(contents, Loader=yaml.SafeLoader):
            if isinstance(token, (yaml.AnchorToken, yaml.AliasToken, yaml.TagToken)):
                return {}
            if isinstance(token, yaml.ScalarToken):
                for entity in re.findall(r"[a-z0-9_]+\.[a-z0-9_]+", token.value):
                    mentions[entity].add(token.start_mark.index)
        for doc in yaml.compose_all(contents, Loader=yaml.SafeLoader):
            _, sequence = _entries(doc).get("rules", (None, doc))
            if not isinstance(sequence, yaml.SequenceNode):
                continue
            for node in sequence.value:
                rule = _entries(node)
                _, rule_id = rule.get("id", (None, None))
                if not isinstance(rule_id, yaml.ScalarNode):
                    continue
                _, intent = rule.get("intent", (None, None))
                for entity, (key, value) in _entries(intent).items():
                    domain = entity.partition(".")[0]
                    if domain not in {"switch", "input_boolean", "light"} or not re.fullmatch(
                        r"[a-z0-9_]+\.[a-z0-9_]+", entity
                    ):
                        continue
                    fields = set(_entries(value))
                    allowed = {"state", "brightness", "brightness_pct"} if domain == "light" else {"state"}
                    if not fields or not fields <= allowed:
                        continue
                    edits[entity].append({
                        "start": key.start_mark.index,
                        "end": key.end_mark.index,
                        "rule": rule_id.value,
                        "fields": sorted(fields),
                    })
    except (yaml.YAMLError, RecursionError):
        return {}
    return {
        entity: spans for entity, spans in edits.items()
        if mentions[entity] == {span["start"] for span in spans}
    }
