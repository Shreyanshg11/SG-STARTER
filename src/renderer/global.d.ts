import type { SgStarterApi } from "../preload/preload";

declare global {
  interface Window {
    sgStarter: SgStarterApi;
  }
}
