// What names the site (the historian dataset, the Atlas domain, the MCP instructions) is passed in or read from SITE.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HISTORIAN_READ } from "../timebase/historian-read.mjs";

test("the historian dataset is passed or comes from the site", () => assert.equal(HISTORIAN_READ.args("T", "a", "b", "Site").datasetName, "Site"));
