// The one place extensions are loaded for this instance. Task 5 adds legacy and Task 7 adds base ops.
import { loadExtensions } from "@novatek/core/host.mjs";
import water from "@novatek/pack-water";

loadExtensions([water]);
export const PACK = water;
