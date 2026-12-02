// Local, explicitly simulated text helpers. They never contact a provider or publish.
export function simulatePulse(input: Record<string, unknown>) {
  if (Object.keys(input).some(k => !["source", "topics", "complexity", "length"].includes(k)) || typeof input.source !== "string" || !input.source.trim() || input.source.length > 10000 || !Array.isArray(input.topics) || input.topics.length > 10 || input.topics.some(t => typeof t !== "string" || !t.trim() || t.length > 80) || !["simple", "detailed"].includes(input.complexity as string) || !["short", "medium", "long"].includes(input.length as string)) throw new Error("Invalid pulse input");
  const topics = (input.topics as string[]).map(t => t.trim().toLocaleLowerCase());
  const sentences = input.source.trim().split(/(?<=[.!?])\s+|\n+/u).map(s => s.trim()).filter(Boolean);
  const matched = topics.length ? sentences.filter(s => topics.some(t => s.toLocaleLowerCase().includes(t))) : sentences;
  const limits = { short: 2, medium: 4, long: 8 } as const;
  const selected = matched.slice(0, limits[input.length as keyof typeof limits]).map(s => s.slice(0, 1200));
  return { simulated: true, sourceBased: true, complexity: input.complexity, topics: input.topics, length: input.length, summary: selected.join(" "), matchedSentences: matched.length, note: selected.length ? "Lokale Auswahl aus dem bereitgestellten Text; keine KI-Zusammenfassung und keine aktuelle Nachrichtenrecherche." : "Keine passenden Textstellen gefunden." };
}

export function formatSocial(input: Record<string, unknown>) {
  if (Object.keys(input).some(k => !["summary", "format"].includes(k)) || typeof input.summary !== "string" || !input.summary.trim() || input.summary.length > 10000 || !["linkedin", "instagram", "carousel", "video"].includes(input.format as string)) throw new Error("Invalid social input");
  const summary = input.summary.trim();
  const parts = summary.split(/(?<=[.!?])\s+|\n+/u).map(s => s.trim()).filter(Boolean);
  const tags = parts.slice(0, 5).map((part) => {
    const word = part.split(/\s+/u)[0]?.replace(/[^\p{L}\p{N}]/gu, "") ?? "";
    return word ? `#${word}` : "#nova";
  });
  const sections = input.format === "linkedin"
    ? [{ label: "Beitrag", text: summary }]
    : input.format === "instagram"
      ? [{ label: "Bildtext", text: summary.slice(0, 2200) }, { label: "Hashtags", text: tags.join(" ") }]
      : input.format === "carousel"
        ? parts.slice(0, 8).map((text, i) => ({ label: `Folie ${i + 1}`, text }))
        : [{ label: "Sprechtext", text: summary }];
  return { format: input.format, sections, simulated: true, published: false, note: "Lokaler Entwurf; nicht veröffentlicht und nicht KI-generiert." };
}
