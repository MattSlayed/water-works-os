// The one place extensions are loaded for this instance: the core's base operations, the pack, then legacy.
import { loadExtensions } from "@novatek/core/host.mjs";
import coreBaseOps from "@novatek/core/base-ops/index.mjs";
import water from "@novatek/pack-water";
import legacy from "./legacy-extension.mjs";

loadExtensions([coreBaseOps, water, legacy]);
export const PACK = water;
