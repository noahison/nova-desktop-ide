export type MenuLocale = "de" | "en";

export function menuLocale(value: unknown): MenuLocale {
  return value === "en" ? "en" : "de";
}

export function menuCopy(locale: MenuLocale) {
  if (locale === "en") {
    return {
      open: "Open NOVA Desktop IDE",
      background: "Background agent: On",
      quit: "Quit",
      data: "Open app data folder",
      licenses: "Third-party licenses",
    };
  }
  return {
    open: "NOVA Desktop IDE öffnen",
    background: "Hintergrund-Agent: Aktiv",
    quit: "Beenden",
    data: "App-Datenordner öffnen",
    licenses: "Drittanbieter-Lizenzen",
  };
}
