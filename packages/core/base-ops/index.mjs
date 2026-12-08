// The base operations layer as one extension (platform design §6.3a), loaded before any pack or module.
import { BASE_ACTIONS as actions } from "./actions.mjs";
import * as functions from "./functions.mjs";
import { BASE_AGENTS as agents } from "./agents.mjs";

export default { id: "core-base-ops", actions, functions, agents };
