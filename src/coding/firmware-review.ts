/** Review Arduino sketches and READMEs before the coding agent may finish. */

export function stripFirmwareComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/.*$/gm, " ");
}

/**
 * A debounce task is not done just because millis() appears.
 * The LED must change once on a debounced press edge, not while the button stays held.
 */
export function reviewDebounceSketch(source: string): string | null {
  const code = stripFirmwareComments(source);
  if (!/\bmillis\s*\(/.test(code)) {
    return "millis() fehlt. delay() allein entprellt nicht und blockiert die Schleife.";
  }
  if (resetsDebounceTimerEveryLoop(source)) {
    return "der Entprell-Zeitpunkt wird in jeder Schleife neu auf millis() gesetzt. Dadurch wird die Wartezeit nie erreicht.";
  }
  const remembersEdge = /\b(?:last|prev|previous|stable)\w*\s*(?:!=|==)/i.test(code)
    || /(?:!=|==)\s*(?:last|prev|previous|stable)\w*/i.test(code);
  const updatesEdge = /\b(?:last|prev|previous|stable)\w*\s*=\s*(?!millis)/i.test(code);
  if (!remembersEdge || !updatesEdge) {
    return "keine Flanke: der Sketch muss den vorherigen Tasterzustand speichern und nur beim Wechsel nach stabilem Entprellen einmal umschalten.";
  }
  if (togglesOnRawPress(code)) {
    return "die LED wird umgeschaltet, solange der Taster LOW bleibt. Das wiederholt sich etwa alle 40 ms. Erst den entprellten Zustand übernehmen, dann nur bei der fallenden Flanke einmal umschalten.";
  }
  if (togglesOnRawEdge(code) || togglesAfterDelayWithoutEdge(code)) {
    return "das Umschalten startet sofort bei der rohen Flanke. Erst etwa 40 ms warten, bis der Pegel stabil ist, und dann einmal umschalten.";
  }
  if (/\bINPUT_PULLUP\b/.test(code) && /==\s*HIGH/.test(code) && !/==\s*LOW/.test(code)) {
    return "INPUT_PULLUP: gedrückt ist LOW, nicht HIGH.";
  }
  return null;
}

export function reviewDebounceReadme(readme: string, sketchProblem: string | null): string | null {
  if (sketchProblem) return null;
  const fenced = readme.match(/```(?:cpp|c|ino)?\s*([\s\S]*?)```/i);
  if (fenced?.[1] && reviewDebounceSketch(fenced[1])) {
    return "die README enthält einen Sketch, der nicht entprellt umschaltet. Die README soll kurz das tatsächliche Verhalten beschreiben und den Sketch nicht wiederholen.";
  }
  if (/bleibt (?:an|ein),?\s+solange|remains on|only (?:on|lit) while|leuchtet, solange der Taster gehalten|wenn der Taster gedrückt ist/i.test(readme)) {
    return "die README beschreibt, dass die LED nur leuchtet, solange der Taster gehalten wird. Sie muss das Umschalten bei jedem gültigen Tastendruck beschreiben.";
  }
  if (!/schalt|toggle|wechsel/i.test(readme)) {
    return "die README muss sagen, dass jeder gültige Tastendruck die LED umschaltet.";
  }
  if (!/entprell|debounc|millis/i.test(readme)) {
    return "die README muss das Entprellen mit millis erwähnen.";
  }
  return null;
}

function resetsDebounceTimerEveryLoop(source: string): boolean {
  const loop = source.match(/void\s+loop\s*\(\)\s*\{([\s\S]*)\}\s*$/);
  const body = loop?.[1] ?? source;
  const local = body.match(/\b(?:unsigned\s+long|ulong)\s+(\w+)\s*=\s*millis\s*\(\)\s*;/);
  if (!local?.[1]) return false;
  return new RegExp(`millis\\s*\\(\\s*\\)\\s*-\\s*${local[1]}|${local[1]}\\s*-\\s*millis`).test(body);
}

function togglesAfterDelayWithoutEdge(code: string): boolean {
  for (const block of ifBlocks(code)) {
    if (!/millis\s*\(/.test(block.condition)) continue;
    const togglesOnLow = /==\s*LOW/.test(block.body) && /(digitalWrite\s*\(|toggle\w*\s*\()/.test(block.body);
    if (togglesOnLow && !/!=/.test(block.body) && !/!=/.test(block.condition)) return true;
  }
  return false;
}

function togglesOnRawEdge(code: string): boolean {
  const blocks = ifBlocks(code);
  for (const block of blocks) {
    if (!/!=/.test(block.condition) || /millis\s*\(/.test(block.condition)) continue;
    const immediate = /==\s*LOW/.test(block.body) && /(digitalWrite\s*\(|toggle\w*\s*\()/.test(block.body) && !/millis\s*\(/.test(block.body);
    if (!immediate) continue;
    const insideDebounce = blocks.some((other) => other.open < block.open && /millis\s*\(/.test(other.condition) && other.body.includes(block.body));
    if (!insideDebounce) return true;
  }
  return false;
}

function ifBlocks(code: string): Array<{ condition: string; open: number; body: string }> {
  const blocks: Array<{ condition: string; open: number; body: string }> = [];
  const starts = code.matchAll(/if\s*\(/g);
  for (const start of starts) {
    const openParen = (start.index ?? 0) + start[0].length - 1;
    let depth = 0;
    let closeParen = -1;
    for (let index = openParen; index < code.length; index++) {
      if (code[index] === "(") depth += 1;
      else if (code[index] === ")") {
        depth -= 1;
        if (depth === 0) { closeParen = index; break; }
      }
    }
    if (closeParen < 0) continue;
    const brace = code.slice(closeParen + 1).match(/^\s*\{/);
    if (!brace) continue;
    const open = closeParen + 1 + brace[0].length - 1;
    blocks.push({ condition: code.slice(openParen + 1, closeParen), open, body: blockBody(code, open) });
  }
  return blocks;
}

function togglesOnRawPress(code: string): boolean {
  const blocks = ifBlocks(code);
  for (const block of blocks) {
    const condition = block.condition;
    const rawPress = /(?:digitalRead\s*\([^)]*\)|\b(?:buttonState|reading|state)\b)\s*==\s*LOW/.test(condition)
      || /==\s*LOW/.test(condition) && /digitalRead/.test(condition);
    if (!rawPress || /!=/.test(condition)) continue;
    const body = block.body;
    const toggles = /digitalWrite\s*\(/.test(body) || /toggle\w*\s*\(/.test(body) || /\b\w+\s*=\s*!\s*\w+/.test(body);
    if (!toggles) continue;
    const guardedByEdge = blocks.some((other) => other.open < block.open && /!=/.test(other.condition) && other.body.includes(body));
    if (!guardedByEdge) return true;
  }
  return /digitalWrite\s*\([^)]*!digitalRead/.test(code) && !/stable\w*/i.test(code) && !/!=/.test(code);
}

function blockBody(code: string, openIndex: number): string {
  let depth = 0;
  for (let index = openIndex; index < code.length; index++) {
    if (code[index] === "{") depth += 1;
    else if (code[index] === "}") {
      depth -= 1;
      if (depth === 0) return code.slice(openIndex + 1, index);
    }
  }
  return code.slice(openIndex + 1);
}
