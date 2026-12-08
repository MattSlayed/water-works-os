// The agent runtime (PRD §7.7, FR-AGT-001..011, agents design §4): runs a registered agent's logic with a context that
// reads only through the acting user's view, calls registered functions, and acts only through the action service under
// the agent's dial and the harness. Specs and logic come from the registries (AGENT_SPECS, AGENT_LOGIC) when a runtime is
// made; host seams (signals, past jobs, released settings, studio templates) come from HOOKS, each with an empty default.
import { AGENT_SPECS, AGENT_LOGIC, FUNCTIONS, HOOKS, LEVELS, catalogueAllows } from "./registry.mjs";
import { specFor, demoteIfNeeded, objectTime, releasedFor } from "./harness.mjs";
import { neededLevel, procedureLevel } from "./roles.mjs";

// The read functions of each connector an agent may be given (never its writes: those go through typed actions).
const READS = { "m365.mail": ["list"], "m365.files": ["list", "moves"], "m365.teams": ["messages"], "google.mail": ["list"], "google.drive": ["list"], "google.sheets": ["values"],
  erp: ["suppliers", "purchaseOrders", "goodsReceipts", "invoices", "stockItems"], cmms: ["workHistory", "asFound", "documents"] };

// The run as an A2A task (floor story design §7): its state from its status, and its outputs as artifacts.
const runState = (r) => r.status === "failed" ? "FAILED" : r.status === "skipped" || (r.refusals.length && !r.outputs.length) ? "REJECTED" : r.status === "completed" ? "COMPLETED" : "WORKING";
// shortcut: an output without its own cites cites the run's first 20 sources; widen when a reader needs the full trace (it is on the run)
const artifactsOf = (r) => r.outputs.map((o) => ({ data: { action: o.action ?? o.kind ?? null, status: o.status ?? null, ref: o.ref ?? null }, text: o.text ?? (o.action ? `${o.action.replace(/_/g, " ")}: ${o.status}` : null),
  metadata: { cites: o.cites ?? [...new Set(r.sources.map((s) => s.id))].slice(0, 20) } }));

// state: what state() returned before a restart (src/state.mjs); the runs themselves come back from the ontology.
// index: the semantic index (./kg/index.mjs), for similarity between two objects the run sees; null uses none
export function createRuntime({ ont, tel, actions, audit, connectors = null, state = null, index = null }) {
  // read from the registries when the runtime is made, never at import, so an extension loaded after this file counts
  const specs = new Map(AGENT_SPECS.map((s) => [s.name, structuredClone(s)]));
  const logic = new Map(AGENT_LOGIC);
  const runs = state ? ont.list("AgentRun").sort((a, b) => (a.id < b.id ? -1 : 1)) : [];
  let n = state ? state.n : 0;
  if (state) for (const [name, a] of Object.entries(state.autonomy)) if (specs.has(name)) Object.assign(specs.get(name).autonomy, a);

  function makeCtx(spec, run, opts) {
    const view = ont.view(opts.actingUser);
    const seen = new Set();
    // every read records its source and the source's own time (agents design §4.3)
    const source = (id, sourceAt) => { if (run.sources.length < 500) run.sources.push({ id, sourceAt: sourceAt || null }); };
    const read = (o) => { if (o && !seen.has(o.id)) { seen.add(o.id); if (run.read.length < 500) run.read.push(o.id); source(o.id, o.type === "Sensor" ? (tel.latest(o.id) || {}).at : objectTime(o)); } return o; };
    const call = (tool, args, result) => { run.calls.push({ tool, args, result }); return result; };
    const now = tel.now(), statement = specFor(ont, spec.name) || {};
    const ctxApi = {
      spec, statement, params: statement.params || {}, param: (name) => HOOKS.paramOf?.(ont, spec.name, name), now, who: opts.actingUser.id, clearance: opts.actingUser.clearance,
      // the Recommender's signals, only ever for the person the run is for (agents design §9); every hook answers empty when none is registered
      signals: () => HOOKS.signalsFor?.(ont, connectors, opts.actingUser.id, now) ?? [], today: now.slice(0, 10), mission: opts.mission || null, scope: opts.scope || {},
      get: (id) => read(view.get(id)),
      list: (type, pred) => view.list(type, pred).map(read),
      search: (q, k) => view.search(q, k).map(read),
      links: (id, o) => view.links(id, o),
      similarity: (a, b) => (index && view.get(a) && view.get(b) ? index.similarity(a, b) : null),
      // past jobs on an asset as person-free summaries: the one read of other people's Executions (plan Phase B, ruling 3)
      pastJobs: (assetId) => HOOKS.pastJobs?.(ont, view, assetId) ?? [],
      // the least clearance that reads an object the run sees; a procedure's is the level it is read at (review 1, C1)
      levelOf: (id) => { const o = view.get(id); return !o ? null : o.type === "Procedure" ? procedureLevel(ont, o) : neededLevel(ont, id); },
      neighbors: (id, rel) => view.neighbors(id, rel).filter(Boolean).map(read),
      sensorsFor: (id) => tel.sensorsFor(id).filter((s) => view.get(s.id)).map(read),
      // telemetry is read like any object, so the run's read trail holds the series it judged (fix wave 3, V1)
      latest: (id) => (read(view.get(id)) ? tel.latest(id) : null),
      history: (id, k) => (read(view.get(id)) ? tel.history(id, k) : []),
      fn: (name, ...args) => {
        if (!FUNCTIONS[name]) throw new Error(`unknown function ${name}`);
        // the trace names its inputs; a series is logged as its length, not its 4,320 points (they are in the historian)
        const brief = (a) => (a && a.id ? a.id : Array.isArray(a) ? `[${a.length}]` : a);
        const one = args[0], plain = args.length === 1 && one && typeof one === "object" && !one.id && !Array.isArray(one);
        return call(`fn:${name}`, plain ? Object.fromEntries(Object.entries(one).map(([k, v]) => [k, brief(v)])) : args.length === 1 ? args[0] : args.map(brief), FUNCTIONS[name](...args));
      },
      act: (action, params, meta = {}) => {
        const no = (reason) => { run.refusals.push({ action, reason }); return call(action, params, { status: "refused", reason }); };
        if (!spec.tools.includes(action)) return no(`${action} not in manifest`);
        // the action service applies the decision statement's mode and switches (agents design §4.2, §4.6)
        const autonomy = spec.autonomy[action] || "propose";
        const r = actions.invoke({ action, params, actor: { kind: "agent", id: spec.name, clearance: opts.actingUser.clearance, onBehalfOf: opts.actingUser.id }, autonomy, runId: run.id, releaseId: run.releaseId, ...meta, preview: !!opts.preview }); // the AgentRun is saved only after the run ends, so its release rides along
        if (r.hits) run.constraintHits.push(...r.hits);
        if (r.status === "refused") run.refusals.push({ action, reason: r.reason });
        else if (r.status === "would") run.outputs.push({ action, status: "would", wouldBe: r.wouldBe, ref: null });
        else run.outputs.push({ action, status: r.status, ref: (r.decision || r.proposal || r.shadow).id });
        return call(action, params, { status: r.status, ref: (r.decision || r.proposal || r.shadow || {}).id || null, objects: r.decision ? r.decision.objects : [], reason: r.reason });
      },
      // a connector, only if the decision statement's evidence contract lists it and IT lets the person behind the run read it
      connector: (kind) => {
        if (!(statement.reads || []).some((x) => x.source === `connector:${kind}`)) throw new Error(`connector ${kind} is not in its evidence contract`);
        const ok = catalogueAllows(ont, { kind, op: "read", role: (ont.get(opts.actingUser.id) || {}).role || opts.actingUser.role });
        if (!ok.ok) throw new Error(ok.reason);
        const [app, store] = kind.split("."), c0 = connectors && (store ? connectors[app][store] : connectors[app]);
        const c = typeof c0 === "function" ? c0(view) : c0; // the CMMS reads the ontology, so through the run's view
        if (!c || !READS[kind]) throw new Error(`no connector ${kind}`);
        source(`connector:${kind}`, now);
        return Object.fromEntries(READS[kind].map((f) => [f, (...a) => c[f](...a)]));
      },
      // a document on a message in the run's view, or in a folder its evidence contract lets it read
      attachment: (id) => {
        const onChat = view.list("Message", (m) => (m.media || []).includes(id)).length;
        if (!onChat) ctxApi.connector("m365.files");
        const a = connectors && connectors.attachment(id);
        if (a) source(id, null);
        return a;
      },
      think: (t) => run.reasoning.push(t),
      output: (o) => run.outputs.push(o)
    };
    return ctxApi;
  }

  // A studio agent is its statement plus its template's logic, read afresh on every run (agents design §6).
  const studio = (name) => {
    const hs = specFor(ont, name), s = hs?.template && HOOKS.studioAgent?.(hs);
    if (s) { specs.set(name, s.spec); logic.set(name, s.logic); }
  };

  // a new AgentRun, numbered from the one counter so open() and run() never collide
  function fresh(name, spec, opts, triggeredBy) {
    // the run names its release next to its spec's version, so a v2 run reads as v2 (fix wave 1, T4)
    const rel = releasedFor(ont, name), id = `RUN-${String(++n).padStart(5, "0")}`;
    return {
      id, contextId: opts.contextId || id, ...(opts.preview ? { preview: true } : {}), type: "AgentRun", agent: name, version: spec.version, releaseId: rel?.id ?? null, releaseVersion: rel?.version ?? null, trigger: opts.trigger || { kind: "manual" },
      mission: opts.mission || null, scope: opts.scope || {}, actingUserId: opts.actingUser.id, triggeredBy, startedAt: new Date().toISOString(), plantTime: tel.now(),
      read: [], sources: [], calls: [], reasoning: [], outputs: [], refusals: [], constraintHits: [], status: "running"
    };
  }

  // An async agent (the Site Agent) opens its run, does its work and closes it; the run is stored when it closes, as run() does.
  function open(name, opts = {}) {
    const spec = specs.get(name);
    if (!spec) throw new Error(`unknown agent ${name}`);
    if (!opts.actingUser) throw new Error("actingUser required");
    const r = { ...fresh(name, spec, opts, opts.actingUser.id), state: "WORKING", artifacts: [], minClearance: opts.actingUser.clearance, audience: opts.audience || null };
    // a paused or retired agent does no work, as in run(): the caller sees "skipped" and must not go on
    const hs = specFor(ont, name);
    if (hs && ["paused", "retired"].includes(hs.state)) { r.status = "skipped"; r.reasoning.push(`${name} is ${hs.state}.`); }
    runs.push(r);
    return r;
  }
  function close(r, { status = "completed", outputs = [], answerId = null } = {}) {
    Object.assign(r, { status, outputs, answerId, endedAt: new Date().toISOString() });
    r.state = runState(r);
    r.artifacts = artifactsOf(r);
    ont.upsert(r);
    return r;
  }

  function run(name, opts0 = {}, depth = 0) {
    studio(name);
    const spec = specs.get(name);
    if (!spec) throw new Error(`unknown agent ${name}`);
    if (!opts0.actingUser) throw new Error("actingUser required");
    if (String(opts0.actingUser.id).startsWith("BOARD:") && !opts0.preview) throw new Error("a board principal runs agents in preview only");
    // a studio agent runs as the person who built it, whoever starts it: it can never do more than its builder (agents design §6)
    const hs = specFor(ont, name), builder = hs && hs.builderId && ont.get(hs.builderId);
    // the builder swap would widen a board's clearance to the builder's (floor story §2: a board never widens)
    if (builder && String(opts0.actingUser.id).startsWith("BOARD:")) throw new Error("a board principal cannot run a studio agent");
    const opts = builder ? { ...opts0, actingUser: { id: builder.id, kind: "person", clearance: builder.clearance, role: builder.role } } : opts0;
    const r = fresh(name, spec, opts, opts0.actingUser.id);
    let next = [];
    if (hs && ["paused", "retired"].includes(hs.state)) { r.status = "skipped"; r.reasoning.push(`${name} is ${hs.state}.`); }
    else try {
      const chain = logic.get(name)(makeCtx(spec, r, opts));
      next = Array.isArray(chain) ? chain : []; // only a returned list chains; "return ctx.think(...)" is an early exit
      r.status = "completed";
    } catch (e) {
      r.status = "failed";
      r.error = e.message;
    }
    r.endedAt = new Date().toISOString();
    r.state = runState(r);
    r.artifacts = artifactsOf(r);
    let audience = opts.audience || (builder ? [builder.id, hs.approver].filter((x) => typeof x === "string") : null);
    for (const o of r.read.map((id) => ont.get(id)).filter((x) => x && x.audience)) audience = audience ? audience.filter((x) => o.audience.includes(x)) : [...o.audience];
    ont.upsert({ ...r, minClearance: opts.actingUser.clearance, audience });
    runs.push(r);
    if (opts.preview) return r; // a preview writes nothing but its AgentRun: no breach count, no demotion, no chain
    // the harness: a breach is counted, and a bounded agent that misbehaves drops to assisted (agents design §4.2)
    if (hs && r.constraintHits.length) ont.upsert({ id: hs.id, type: "AgentSpec", breaches: (hs.breaches || 0) + 1 });
    const why = demoteIfNeeded(ont, hs, r);
    if (why) {
      ont.upsert({ id: hs.id, type: "AgentSpec", mode: "assisted" });
      if (audit) audit.append({ actor: "harness", actorKind: "system", action: "demote_agent", outcome: "done", ref: hs.id, reason: why, runId: r.id });
    }
    if (opts.chain !== false && depth < 6) for (const x of next) {
      studio(x.agent); // a studio agent joins specs on its first run
      // a link is there only when its module loaded (spec §6.2): a missing one ends that branch, and the stored run says so
      if (!specs.has(x.agent)) { r.reasoning.push(`${x.agent} is not loaded; the chain stops here.`); ont.upsert({ id: r.id, type: "AgentRun", reasoning: [...r.reasoning] }); continue; }
      run(x.agent, { ...opts, scope: x.scope, mission: null, trigger: { kind: "chain", from: r.id } }, depth + 1);
    }
    return r;
  }

  return {
    specs: () => { for (const s of ont.list("AgentSpec", (x) => x.template)) studio(s.name); return [...specs.values()]; },
    spec: (name) => { studio(name); return specs.get(name) || null; },
    register(spec, fn) { specs.set(spec.name, spec); logic.set(spec.name, fn); },
    setAutonomy(name, action, level) {
      const s = specs.get(name);
      if (!s) throw new Error(`unknown agent ${name}`);
      if (!LEVELS.includes(level)) throw new Error(`unknown level ${level}`);
      if (!s.tools.includes(action)) throw new Error(`${action} not in ${name}'s manifest`);
      s.autonomy[action] = level;
      const hs = specFor(ont, name);
      if (hs) ont.upsert({ id: hs.id, type: "AgentSpec", tools: hs.tools.map((t) => (t.action === action ? { ...t, level } : t)) });
      return s;
    },
    run, open, close,
    state: () => ({ n, autonomy: Object.fromEntries([...specs].map(([k, s]) => [k, s.autonomy])) }),
    runs: () => runs,
    getRun: (id) => runs.find((r) => r.id === id) || null
  };
}
