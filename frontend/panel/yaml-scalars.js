function yamlScalar(value) {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  const text = String(value ?? "").trim();
  if (!text) return "''";
  if (/^(true|false|on|off|null|yes|no)$/i.test(text)) return JSON.stringify(text);
  if (/^-?\d+(\.\d+)?$/.test(text)) return text;
  if (/^\[[^\n]*\]$/.test(text)) return text;
  if (/^[A-Za-z0-9_.:\/-]+$/.test(text)) return text;
  return JSON.stringify(text);
}

function stripQuotes(value) {
  return String(value ?? "").trim().replace(/^['"]|['"]$/g, "");
}
