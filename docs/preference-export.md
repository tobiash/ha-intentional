# Export evidence for one light

From the repository on your desktop, set `HASS_URL` to your Home Assistant
HTTPS origin and provide an HA admin bearer token privately through
`HASS_TOKEN`. Use a certificate trusted by Python. The decision-log endpoint
requires admin access. A successful export makes three GETs, two for Recorder
history and one for the decision log, and follows no redirects. Each response
is capped at 8 MiB.

```sh
PYTHONPATH=src:. python -m tools.preference_export \
  --target light.office --hours 72 --timezone Europe/Berlin
```

Choose one light, 2–168 whole hours and the IANA timezone configured in Home
Assistant. The requested period ends at the desktop's current UTC time rounded down to
a millisecond. Keep the desktop and HA clocks synchronized. Recorder must
include the light and its attribute changes. The export needs a starting
snapshot. A narrow second Recorder query recovers a change recorded exactly
at the request start. The exporter refuses a decision-log response at the
result limit or a capture that exceeds replay limits. Retry with fewer hours if
the response is too large.

The review timeline leaves 30 minutes at each end of the requested period for
session context. The decision log still covers the full period, so overrides in
those margins can veto nearby matches. The learner also needs its usual
brightness evidence before and after each candidate.

A successful run creates a private `preference-export-*` directory in the
current directory, ignored by Git by default, and prints an exact command for
the offline learner. Run it when ready to review the evidence. The two JSON files contain
the selected light's state and brightness timeline and the event timestamps,
target, source, kind and withdrawal flags. They can reveal household activity.

Recorder purges, decision-log eviction and HA restarts can leave gaps even
when the export succeeds. The available endpoints expose no coverage watermark
for the selected light. Use a period you expect both sources to cover. See
[offline preference review](preference-learning.md) for what the learner checks
and when it abstains.
