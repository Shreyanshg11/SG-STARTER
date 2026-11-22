import type { FrameworkDetector } from "../../../shared/types";
import { angularDetector, expressDetector, nestjsDetector, nextjsDetector, reactViteDetector, vueDetector } from "./js";
import { djangoDetector, fastapiDetector, flaskDetector, streamlitDetector } from "./python";
import { springBootDetector } from "./jvm";
import { dockerComposeDetector } from "./container";
import { tier2Detectors } from "./tier2";
import { nodeScriptDetector, pythonScriptDetector } from "./tier3";

/** Tier 1: implemented and tested end to end. */
export const tier1Detectors: FrameworkDetector[] = [
  reactViteDetector, nextjsDetector, vueDetector, angularDetector, nestjsDetector, expressDetector,
  fastapiDetector, djangoDetector, flaskDetector, streamlitDetector, springBootDetector, dockerComposeDetector,
];
/** Tier 3: generic fallbacks. */
export const tier3Detectors: FrameworkDetector[] = [nodeScriptDetector, pythonScriptDetector];

/** Registered detectors, grouped by support tier. Add new frameworks by appending to the right group. */
export const allDetectors: FrameworkDetector[] = [...tier1Detectors, ...tier2Detectors, ...tier3Detectors];
