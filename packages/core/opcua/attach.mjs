// Puts the gateway's readings behind the telemetry API. Mutates `tel` in place, so every service already holding it sees OPC UA data.
// A mapped sensor reads only from the gateway (stale or not yet read is null / empty, never a synthetic fill); the rest fall through.
export function attachOpcua(tel, gateway) {
  const was = { latest: tel.latest, history: tel.history, series: tel.series };
  const live = (id) => gateway.sourceOf(id) === "opcua";
  return Object.assign(tel, {
    latest: (id) => (live(id) ? gateway.latest(id) : was.latest(id)),
    // history feeds the agents' alarms: a stale or unread sensor gives none, so an old value raises nothing
    history: (id, n = 60) => (live(id) ? (n > 0 && gateway.latest(id) ? gateway.samples(id).slice(-n) : []).map((s) => s.v) : was.history(id, n)),
    series: (id, from, to) => (live(id) ? gateway.samples(id).filter((s) => s.t >= Date.parse(from) && s.t <= Date.parse(to)).map((s) => ({ t: new Date(s.t).toISOString(), v: s.v })) : was.series(id, from, to)),
    sourceOf: (id) => (live(id) ? "opcua" : null)
  });
}
