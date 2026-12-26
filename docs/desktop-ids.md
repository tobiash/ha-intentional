# Entity IDs in the desktop tools

Enter IDs as `domain.object_id`. Each part can start with a digit. Use
lowercase ASCII letters, digits, and single underscores between runs of
letters or digits. IDs have a 255-character limit and cannot contain whitespace.

Home Assistant's syntax validator also accepts Unicode decimal digits, IDs
longer than 255 characters, and a final newline. Desktop authoring, household
lighting, and load planning accept Unicode decimal digits. The other tools
using the shared check require ASCII. Desktop authoring limits the object ID
to 80 characters and semantic roles limits it to 100. Tool-specific domain and
entity allowlists still apply.

From the checkout root, use `PYTHONPATH=src python tools/TOOL.py` or
`PYTHONPATH=src python -m tools.TOOL`. The ID check uses only Python's standard
library.
