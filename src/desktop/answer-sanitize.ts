/**
 * Strip a trailing model-authored "Quellen" / "Sources" appendix.
 * Structured `sources[]` from the API stay intact; only the answer text is cleaned.
 */

const HEADING = /^(?:#{1,6}\s*)?(?:\*\*)?(?:quellen|sources|quellenangaben|referenzen|references)(?:\*\*)?\s*:?\s*$/i;
const LINK_LINE = /^\s*(?:[-*]|\d+[.)])?\s*(?:\[[^\]]+\]\([^)]+\)|https?:\/\/\S+)\s*$/i;
const BARE_URL = /^\s*https?:\/\/\S+\s*$/i;

/** Removes a trailing Quellen/Sources section (heading + following link/list lines). */
export function stripTrailingSourcesBlock(answer: string): string {
  if (typeof answer !== "string" || !answer.trim()) return answer;
  const lines = answer.replace(/\r\n/g, "\n").split("\n");
  let cut = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (!line) continue;
    if (HEADING.test(line)) {
      cut = i;
      break;
    }
    if (LINK_LINE.test(line) || BARE_URL.test(line) || /^[-*]\s+/.test(line)) continue;
    break;
  }
  if (cut < 0) return answer.trimEnd();
  // Require at least one link-ish line after the heading, or an empty section at EOF.
  const after = lines.slice(cut + 1).filter((line) => line.trim());
  if (after.length && !after.every((line) => LINK_LINE.test(line.trim()) || BARE_URL.test(line.trim()) || /^[-*]\s+/.test(line.trim()))) {
    return answer.trimEnd();
  }
  while (cut > 0 && !lines[cut - 1]!.trim()) cut -= 1;
  return lines.slice(0, cut).join("\n").trimEnd();
}
