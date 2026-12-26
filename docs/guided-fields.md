# Edit fields in complex rules

Choose **Edit rule** on a rule that offers field editing, or open **View source**
and choose **Edit rule fields**. The panel offers existing single-line Enabled,
Reason, Group and Activate after values when available. Explicit targets may also
offer On/Off and brightness controls. Choose **Review changes** and **Apply
changes** to publish.

Each edit replaces one YAML value. Comments, line endings and all other source
text stay in place. Use **Document YAML** for additional edits. The field editor
is available for saved storage rules. Multiline or unsupported values are omitted,
and the panel skips field editing for ambiguous mappings or documents using YAML
anchors, aliases or tags.
