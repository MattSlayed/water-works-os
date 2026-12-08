// The memory backend, core alone: the process graph is a pack's (HOOKS.processEdges), so with none registered it is empty.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOntology } from "../ontology.mjs";
import { createMemoryBackend } from "../kg/backend-memory.mjs";

test("memory backend with no process graph registered returns no edges", async () => assert.deepEqual(await createMemoryBackend({ ont: createOntology(), tel: null }).flowEdges(), []));
