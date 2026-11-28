export type DevToolsKey = {
  type: string;
  key: string;
  control?: boolean;
  shift?: boolean;
  meta?: boolean;
  alt?: boolean;
};

export function isDevToolsToggle(input: DevToolsKey): boolean {
  if (input.type !== "keyDown" || input.alt) return false;
  if (input.key === "F12") return true;
  const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
  return Boolean((input.control || input.meta) && input.shift && key === "i");
}
