"""Entity ID checks for the optional command-line tools."""

import re
from collections.abc import Collection

# HA core's slug syntax includes Unicode decimal digits via \d.
_SLUG = re.compile(r"[\da-z]+(?:_[\da-z]+)*")
MAX_ENTITY_ID_LENGTH = 255


def valid_entity_id(
    value: object,
    *,
    domains: Collection[str] | None = None,
    max_object_length: int | None = None,
    ascii_only: bool = False,
) -> bool:
    """Check a complete ID against HA syntax and the offline tools' limits."""
    if not isinstance(value, str) or len(value) > MAX_ENTITY_ID_LENGTH:
        return False
    if ascii_only and not value.isascii():
        return False
    domain, _, object_id = value.partition(".")
    return (
        (domains is None or domain in domains)
        and (max_object_length is None or len(object_id) <= max_object_length)
        and _SLUG.fullmatch(domain) is not None
        and _SLUG.fullmatch(object_id) is not None
    )
