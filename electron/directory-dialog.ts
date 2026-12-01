export interface DirectoryDialog {
  showOpenDialog(options: { properties: ["openDirectory"] }): Promise<{ canceled: boolean; filePaths: string[] }>;
}

/** One real directory from the native folder dialog, or null when the person cancels. */
export async function chooseProjectDirectory(dialog: DirectoryDialog): Promise<string | null> {
  const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
  if (result.canceled || result.filePaths.length !== 1) return null;
  const chosen = result.filePaths[0];
  if (typeof chosen !== "string" || chosen.length === 0 || chosen.length > 1024 || chosen.includes("\0")) return null;
  return chosen;
}
