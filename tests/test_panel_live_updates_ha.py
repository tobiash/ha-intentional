"""Exercise the panel invalidation over HA's authenticated WebSocket."""

import asyncio
from types import SimpleNamespace

from homeassistant.helpers.dispatcher import async_dispatcher_send
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.intentional.alerting import alerting_signal
from custom_components.intentional.api import register_api
from custom_components.intentional.publication import publication_key, publication_signal


async def test_panel_subscription_filters_coalesces_and_unsubscribes(hass, hass_ws_client):
    client = await hass_ws_client()
    entry = MockConfigEntry(domain="intentional")
    entry.add_to_hass(hass)
    hass.data["intentional"] = {
        publication_key(entry.entry_id): SimpleNamespace(
            contains_active_target={"light.relevant"}.__contains__
        )
    }
    register_api(hass)
    await client.send_json({"id": 1, "type": "intentional/subscribe_panel"})
    assert (await client.receive_json())["success"]
    event = {"id": 1, "type": "event", "event": {}}
    assert await client.receive_json() == event

    hass.states.async_set("light.unrelated", "on", {"private": "value"})
    await asyncio.sleep(0.3)
    await client.send_json({"id": 2, "type": "ping"})
    assert (await client.receive_json())["type"] == "pong"

    hass.states.async_set("light.relevant", "on", {"private": "value"})
    async_dispatcher_send(hass, publication_signal(entry.entry_id), {"private rule"})
    async_dispatcher_send(hass, alerting_signal(entry.entry_id))
    assert await client.receive_json() == event
    await client.send_json({"id": 3, "type": "ping"})
    assert (await client.receive_json())["type"] == "pong"

    async_dispatcher_send(hass, alerting_signal(entry.entry_id))
    await client.send_json({"id": 4, "type": "unsubscribe_events", "subscription": 1})
    assert (await client.receive_json())["success"]
    hass.states.async_set("light.relevant", "off")
    await asyncio.sleep(0.3)
    await client.send_json({"id": 5, "type": "ping"})
    assert (await client.receive_json())["type"] == "pong"


async def test_panel_subscription_rejects_non_admin(
    hass, hass_ws_client, hass_read_only_access_token
):
    client = await hass_ws_client(access_token=hass_read_only_access_token)
    register_api(hass)
    await client.send_json({"id": 1, "type": "intentional/subscribe_panel"})
    result = await client.receive_json()
    assert result["success"] is False
    assert result["error"]["code"] == "unauthorized"
