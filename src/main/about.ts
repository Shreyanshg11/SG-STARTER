import type { AboutInfo } from "../shared/types";
import { tier1Detectors, tier3Detectors } from "./detection/detectors";
import { tier2Detectors } from "./detection/detectors/tier2";

const PROTECTIONS = [
  "Nothing runs until you approve the exact commands in a native dialog; any change to commands, scripts or dependency files asks again.",
  "Dependency install scripts are off by default (npm --ignore-scripts, pip wheels only, uv --no-build) until you allow them.",
  "Existing node_modules / .venv folders that came with a project need your acknowledgement.",
  "Projects, folders and ports are checked against what you registered; symlinks inside projects are never followed.",
  "Only localhost URLs and https links are opened; the app window cannot navigate elsewhere.",
  "Public sharing, adding a dropped folder and writing .env.local each need a native confirmation.",
  "Secrets are masked in install and runtime logs and in the .env preview.",
  "SG Starter only stops processes it started itself; it never kills a program just because it holds a port.",
];

export function buildAboutInfo(env: { version: string; electron: string; chrome: string; node: string; platform: string; arch: string; dataDir: string }): AboutInfo {
  const list = (ds: { id: string; displayName: string }[]) => ds.map((d) => ({ id: d.id, name: d.displayName }));
  return { ...env, frameworks: { tier1: list(tier1Detectors), tier2: list(tier2Detectors), tier3: list(tier3Detectors) }, protections: PROTECTIONS };
}
