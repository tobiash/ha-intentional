"""Validation for the dashboard's bounded use of the fire service."""

from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.components.light import brightness_supported
from homeassistant.exceptions import HomeAssistantError, Unauthorized

from ._engine.dashboard_presentation import dashboard_presentation
from .room_controls import area_for_target

DURATIONS = (300, 900, 1800, 3600)


def scoped_presentation(hass, engine, scope, reconciliation, *, area_resolver=area_for_target):
    def target_area(target):
        area = area_resolver(hass, target)
        return area.id if area else None

    return dashboard_presentation(
        engine,
        **scope,
        area_for_target=target_area,
        actual_for_target=hass.states.get,
        reconciliation=reconciliation,
    )


def adjustment_fields(engine, state):
    """Offer only fields supported by the light and allowed by its target policy."""
    if state is None or state.domain != "light" or state.state not in {"on", "off"}:
        return []
    policy = engine.target_policy(state.entity_id)
    if (policy and (policy.ownership != "managed" or policy.dispatch != "apply")) or (
        "entity_id" in state.attributes
    ):
        return []
    fields = ["state"]
    if brightness_supported(state.attributes.get("supported_color_modes") or []):
        fields.append("brightness_pct")
    if policy and policy.allowed_fields is not None:
        return [field for field in fields if field in policy.allowed_fields]
    return fields


async def require_adjustment_admin(hass, call):
    user = await hass.auth.async_get_user(call.context.user_id) if call.context.user_id else None
    if (
        not user
        or not user.is_active
        or not user.is_admin
        or not user.permissions.check_entity(call.data["target"], POLICY_CONTROL)
    ):
        raise Unauthorized(context=call.context)


def validate_adjustment(hass, engine, runtime, data, requested):
    """Recheck live eligibility inside the same lock as intent emission."""
    target = data["target"]
    scope = data["dashboard_scope"]
    if (
        data.get("hold")
        or data.get("resume") != "timed"
        or data.get("ttl") not in DURATIONS
        or not (
            (requested.keys() == {"state"} and requested["state"] in {"on", "off"})
            or (
                requested.keys() == {"brightness_pct"}
                and type(requested["brightness_pct"]) is int
                and 1 <= requested["brightness_pct"] <= 100
            )
        )
    ):
        raise HomeAssistantError("Choose one light adjustment and a supported duration")
    if (
        not engine.is_enabled()
        or runtime.health()["status"] != "ok"
        or runtime.registry_pending
        or runtime.pending_manual_commands
    ):
        raise HomeAssistantError("Intentional automation is unavailable")
    if not requested.keys() <= set(adjustment_fields(engine, hass.states.get(target))):
        raise HomeAssistantError("The light is unavailable or does not support this adjustment")
    presentation = scoped_presentation(hass, engine, scope, None)
    if not any(target in row["scope"]["targets"] for row in presentation["rules"]):
        raise HomeAssistantError("The light is outside the current dashboard scope")
    if engine.list_active_user_intents(target) or engine.dismissed_rule_ids(target):
        raise HomeAssistantError("This light already has a manual override")
