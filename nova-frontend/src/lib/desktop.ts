export interface NovaDesktop {
  setLocale?: (locale: "de" | "en") => void;
  pickDirectory?: () => Promise<string | null>;
  pickModelFile?: () => Promise<string | null>;
}

export function novaDesktop(): NovaDesktop | undefined {
  return (window as Window & { novaDesktop?: NovaDesktop }).novaDesktop;
}
