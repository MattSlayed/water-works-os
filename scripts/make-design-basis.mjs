// Writes the generated Riverbend Design Basis to packages/packs/water/data/riverbend/design-basis.md. Run: node scripts/make-design-basis.mjs
import fs from "node:fs";
import { designBasis } from "../src/kg/design-basis.mjs";

const out = new URL("../packages/packs/water/data/riverbend/design-basis.md", import.meta.url);
fs.writeFileSync(out, designBasis());
console.log(`wrote packages/packs/water/data/riverbend/design-basis.md (${fs.statSync(out).size} bytes)`);
