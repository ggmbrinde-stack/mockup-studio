/* One panel log line when the agent had to change the export options for an image (Brief E): a value rounded to
   what the site's field accepts, a field put back to the site's value, or General used because the site refused
   the Custom options. Empty when nothing changed. `applied` is the agent status's exportApplied. */
export function exportNote(t: (key: string) => string, applied: unknown): string {
  if (!applied || typeof applied !== "object") return "";
  const a = applied as { note?: unknown; adjusted?: unknown };
  if (a.note === "general") return t("exportUsedGeneral");
  const label = (name: string) => (name === "strokes.stroke_width" ? t("exportFieldStrokeWidth") : name);
  const parts: string[] = [];
  const adjusted = a.adjusted && typeof a.adjusted === "object" ? (a.adjusted as Record<string, { asked?: unknown; used?: unknown }>) : {};
  for (const name of Object.keys(adjusted)) {
    const v = adjusted[name] || {};
    parts.push(label(name) + " " + String(v.asked) + " → " + String(v.used));
  }
  if (typeof a.note === "string" && a.note.startsWith("reverted ")) {
    parts.push(t("exportReverted").replace("{fields}", a.note.slice("reverted ".length).split(", ").map(label).join(", ")));
  }
  return parts.length ? t("exportAdjusted").replace("{list}", parts.join("; ")) : "";
}
