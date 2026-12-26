# Temporary light adjustments

Open an Intentional dashboard card and choose a light, an adjustment, and a duration. Administrators can request on, off, or 1–100% brightness for 5, 15, 30, or 60 minutes. Choose an individual managed light. Brightness is available for lights that advertise dimming support.

The card shows the manual override and its remaining time in the selected light’s details. When it expires, current rule demand takes over. A brightness request can turn a light on. Important and protected rules and configured limits still apply, so a submitted request may differ from the observed light state.

The card uses a scoped `intentional.fire` request. The service checks current area, domain, and rule-group membership and rejects unavailable lights and targets with existing manual overrides or holds. When the runtime is unhealthy or automation is globally off, the control is unavailable.
