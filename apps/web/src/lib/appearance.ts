export const appearancePalettes = [
  { id: "matcha", label: "Matcha Latte" },
  { id: "mist", label: "Sky Mist" },
  { id: "oat", label: "Oat Cream" },
  { id: "violet", label: "ClassFlow Violet" },
] as const;

export type AppearancePalette = (typeof appearancePalettes)[number]["id"];

const storageKey = "classflow_appearance_palette";

export function readPalette(): AppearancePalette {
  try {
    const saved = localStorage.getItem(storageKey);
    return appearancePalettes.find(({ id }) => id === saved)?.id ?? "matcha";
  } catch {
    return "matcha";
  }
}

export function savePalette(palette: AppearancePalette): void {
  try {
    localStorage.setItem(storageKey, palette);
  } catch {
    // The active palette still works for the current view without storage.
  }
}
