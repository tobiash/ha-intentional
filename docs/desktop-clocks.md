# Timestamps in offline tools

Replay capture, replay diff, preference learning, household lighting and load
planning accept calendar timestamps in the form `YYYY-MM-DDTHH:MM[:SS[.ffffff]]`
followed by `Z` or a signed `±HH:MM` offset. Offset hours range from 00 to 23
and minutes from 00 to 59. Fractions use one to six decimal digits. Recorder
rows may include microseconds. Replay diff and preference learning require
the capture start to fall on an exact millisecond.

The offset identifies the instant. For example, during the fall clock change
in Europe/Berlin, `2026-10-25T02:55:00+02:00` and
`2026-10-25T02:05:00+01:00` are ten minutes apart. Replay capture and preference
learning use the supplied IANA timezone for local clock readings. Load
planning displays its elapsed-time slots in UTC.
