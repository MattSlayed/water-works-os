// The one place extensions are loaded for this instance: the core's base operations, the pack, the modules, then legacy.
// Modules load before legacy, so a clash with legacy names the module first.
import { loadExtensions, loadModules } from "@novatek/core/host.mjs";
import coreBaseOps from "@novatek/core/base-ops/index.mjs";
import water from "@novatek/pack-water";
import specs from "@novatek/module-specs";
import rootCause from "@novatek/module-root-cause";
import legacy from "./legacy-extension.mjs";

loadExtensions([coreBaseOps, water]);
export const MODULE_LOAD = loadModules([specs, rootCause], { pack: water });
loadExtensions([legacy]);
export const PACK = water;
