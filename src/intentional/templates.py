"""Template rendering for rule-emitted intent and effect values."""

from __future__ import annotations

import re
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, tzinfo
from functools import lru_cache
from typing import Any

from jinja2 import Environment, StrictUndefined, TemplateSyntaxError, nodes
from jinja2.nativetypes import NativeEnvironment

from intentional.records import Effect

_TEMPLATE_CACHE_SIZE = 256
_ENTITY_ID = re.compile(r"[a-z0-9_]+\.[a-z0-9_]+")
_DEPENDENCY_ENV = Environment()


class TemplateRenderer:
    """Render Jinja scalar values against the engine state snapshot."""

    def __init__(
        self,
        *,
        clock_ms: Callable[[], int] | None = None,
        timezone: tzinfo | None = None,
    ) -> None:
        env = NativeEnvironment(undefined=StrictUndefined)
        self._compile = lru_cache(maxsize=_TEMPLATE_CACHE_SIZE)(env.from_string)
        self._clock_ms = clock_ms
        self._timezone = timezone

    def _now(self) -> datetime:
        current = (
            datetime.fromtimestamp(self._clock_ms() / 1000, UTC)
            if self._clock_ms is not None
            else datetime.now(UTC)
        )
        return current.astimezone(self._timezone)

    def render_value(self, value: Any, state: dict[str, Any]) -> Any:
        """Render templated scalars recursively, preserving native Python types."""
        if isinstance(value, str):
            if not _is_template(value):
                return value
            return self._compile(value).render(
                states=lambda entity_id: state.get(f"{entity_id}.state", "unknown"),
                state_attr=lambda entity_id, attr: _state_attr(state, entity_id, attr),
                now=self._now,
            )
        if isinstance(value, dict):
            return {key: self.render_value(item, state) for key, item in value.items()}
        if isinstance(value, list):
            return [self.render_value(item, state) for item in value]
        if isinstance(value, tuple):
            return tuple(self.render_value(item, state) for item in value)
        return value

    def validate_value(self, value: Any) -> None:
        """Compile templated scalars recursively without rendering them."""
        if isinstance(value, str):
            if _is_template(value):
                self._compile(value)
            return
        if isinstance(value, dict):
            for item in value.values():
                self.validate_value(item)
            return
        if isinstance(value, (list, tuple)):
            for item in value:
                self.validate_value(item)

    def render_effect(self, effect: Effect, state: dict[str, Any]) -> Effect:
        """Render templated effect target/data values."""
        return Effect(
            domain=effect.domain,
            service=effect.service,
            target=self.render_value(effect.target, state),
            data=self.render_value(effect.data, state),
        )


def template_referenced_entities(value: Any) -> Iterator[str]:
    """Yield literal entity IDs read by template helpers in a nested value."""
    if isinstance(value, str):
        if _is_template(value):
            yield from _template_entity_ids(value)
    elif isinstance(value, dict):
        for item in value.values():
            yield from template_referenced_entities(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from template_referenced_entities(item)


@lru_cache(maxsize=_TEMPLATE_CACHE_SIZE)
def _template_entity_ids(source: str) -> frozenset[str]:
    try:
        ast = _DEPENDENCY_ENV.parse(source)
    except TemplateSyntaxError:
        return frozenset()

    entity_ids = set()
    for call in ast.find_all(nodes.Call):
        if not isinstance(call.node, nodes.Name) or call.node.name not in {"states", "state_attr"}:
            continue
        entity_id = (
            call.args[0]
            if call.args
            else next(
                (keyword.value for keyword in call.kwargs if keyword.key == "entity_id"), None
            )
        )
        if (
            isinstance(entity_id, nodes.Const)
            and isinstance(entity_id.value, str)
            and _ENTITY_ID.fullmatch(entity_id.value)
        ):
            entity_ids.add(entity_id.value)
    return frozenset(entity_ids)


def _is_template(value: str) -> bool:
    return "{{" in value or "{%" in value


def _state_attr(state: dict[str, Any], entity_id: str, attr: str) -> Any:
    attrs = state.get(f"{entity_id}.attributes")
    if isinstance(attrs, dict) and attr in attrs:
        return attrs[attr]
    return state.get(f"{entity_id}.{attr}")
