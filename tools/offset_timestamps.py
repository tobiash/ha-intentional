"""Validate the offset timestamp format used by the offline tools."""

import re
from datetime import UTC, datetime

TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}"
    r"(?::[0-9]{2}(?:\.[0-9]{1,6})?)?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])"
)


def parse_utc_timestamp(value: object, *, milliseconds: bool = False) -> datetime:
    if isinstance(value, str) and TIMESTAMP.fullmatch(value):
        try:
            instant = datetime.fromisoformat(value).astimezone(UTC)
        except (ValueError, OverflowError):
            pass
        else:
            if milliseconds and instant.microsecond % 1000:
                raise ValueError("Timestamp must be aligned to milliseconds.")
            return instant
    raise ValueError("Timestamp requires an offset, valid date and up to six fractional digits.")
