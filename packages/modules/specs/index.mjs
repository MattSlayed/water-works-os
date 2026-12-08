// The Specs module (platform design §6.4): Spec Triage, its three actions and the Specs tab's routes. The pack's
// profiles.specs names where the sources are and how to read them.
import { SPEC_TRIAGE, triage } from "./agents.mjs";
import { record_spec_candidates, update_spec, withdraw_spec_change } from "./actions.mjs";
import { routes } from "./routes.mjs";

export default {
  id: "specs", version: "1.0.0", core: "^0.1.0", name: "Specs", painPoint: "Specifications disagree across mail, drawings and sheets",
  requires: [], needs: ["specSources"],
  actions: { record_spec_candidates, update_spec, withdraw_spec_change }, agents: [SPEC_TRIAGE], routes,
  schedules: [{ id: "triage", every: "plant-day", atStart: true, run: (sys) => triage(sys) }]
};
