import { DEFAULT_SETTINGS, type AppSettings } from "../../shared/types";
import { readGlobalConfig, writeGlobalConfig } from "./projectRegistry";

export function getSettings(): AppSettings {
  return { ...DEFAULT_SETTINGS, ...readGlobalConfig().settings };
}

/** Only known settings with the right type get through: the patch comes from the renderer. */
export function sanitizeSettingsPatch(patch: unknown): Partial<AppSettings> {
  const out: Record<string, boolean> = {};
  if (patch && typeof patch === "object") {
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      const v = (patch as Record<string, unknown>)[k];
      if (typeof v === "boolean") out[k] = v;
    }
  }
  return out as Partial<AppSettings>;
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const config = readGlobalConfig();
  const next = { ...DEFAULT_SETTINGS, ...config.settings, ...sanitizeSettingsPatch(patch) };
  writeGlobalConfig({ ...config, settings: next });
  return next;
}
