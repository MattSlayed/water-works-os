// The one place extensions are loaded for this instance. Task 7 adds base ops.
import { loadExtensions } from "@novatek/core/host.mjs";
import water from "@novatek/pack-water";
import legacy from "./legacy-extension.mjs";

loadExtensions([water, legacy]);
export const PACK = water;
