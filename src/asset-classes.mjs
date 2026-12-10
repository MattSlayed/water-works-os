// Assets grouped by class: alerts by severity, work orders by state, how long jobs take, what is due, and a row per asset.
// Pure over records the caller has already pruned to the viewer's clearance; a class with no visible asset is absent.
// No word that belongs to one industry (packages/core/test/industry-free.test.mjs).
import { nextDue } from "./asset-health.mjs";

export const DUE_WITHIN = 14;
const day = (d) => String(d).slice(0, 10);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };

// R2: closed work orders are timed from `requested`, else from `planned`; an alert's work order is the one whose `source` is its id
export function classSummary({ assets, alerts, workOrders, health, today, days }) {
  const cutoff = new Date(Date.parse(today) - days * 864e5).toISOString().slice(0, 10);
  const byClass = new Map();
  for (const a of assets) byClass.set(a.assetClass || "Unclassified", [...(byClass.get(a.assetClass || "Unclassified") || []), a]);
  // worst first: poor assets, then open alerts by severity, then fair assets, then name
  const band = (c, b) => c.rows.filter((r) => r.health?.band === b).length;
  const rank = (c) => [band(c, "poor"), c.alerts.critical, c.alerts.high, c.alerts.medium, c.alerts.low, band(c, "fair")];
  const worstFirst = (x, y) => { const a = rank(x), b = rank(y), i = a.findIndex((n, k) => n !== b[k]); return i < 0 ? x.assetClass.localeCompare(y.assetClass) : b[i] - a[i]; };
  return [...byClass].map(([assetClass, list]) => {
    const ids = new Set(list.map((a) => a.id)), wos = workOrders.filter((w) => ids.has(w.assetId)), als = alerts.filter((x) => ids.has(x.assetId));
    const count = (keys, xs, key) => Object.fromEntries(keys.map((k) => [k, xs.filter((x) => x[key] === k).length]));
    const closed = wos.filter((w) => w.state === "closed" && w.closed && day(w.closed) >= cutoff && (w.requested || w.planned));
    const spans = closed.map((w) => Math.max(0, Math.round((Date.parse(day(w.closed)) - Date.parse(day(w.requested || w.planned))) / 864e5)));
    const alertAt = new Map(als.map((x) => [x.id, x.at]));
    const hours = wos.filter((w) => w.requested && day(w.requested) >= cutoff && alertAt.get(w.source)).map((w) => Math.max(0, (Date.parse(w.requested) - Date.parse(alertAt.get(w.source))) / 36e5));
    const rows = list.map((a) => {
      const mine = wos.filter((w) => w.assetId === a.id), h = health[a.id];
      const last = mine.filter((w) => w.kind === "PM" && w.state === "closed" && w.closed).map((w) => day(w.closed)).sort().pop();
      return { id: a.id, tag: a.positionTag || a.name, name: a.name, state: a.state, criticality: a.criticality, hero: !!a.hero, health: h ? { score: h.score, band: h.band } : null, lastService: last || null, next: nextDue(mine, today) };
    });
    return {
      assetClass, total: list.length,
      criticality: count(["A", "B", "C"], list, "criticality"),
      alerts: count(["critical", "high", "medium", "low"], als.filter((x) => x.state === "active"), "severity"),
      workOrders: count(["requested", "open", "scheduled", "in_progress"], wos, "state"),
      cycle: {
        alertToWorkOrder: { medianHours: median(hours), n: hours.length },
        workOrderToClosed: { medianDays: median(spans), n: spans.length, fromPlanned: closed.filter((w) => !w.requested).length }
      },
      service: { due: rows.filter((r) => r.next && !r.next.overdue && r.next.days <= DUE_WITHIN).length, overdue: rows.filter((r) => r.next?.overdue).length, dueWithinDays: DUE_WITHIN },
      rows: rows.sort((a, b) => String(a.tag).localeCompare(String(b.tag)))
    };
  }).sort(worstFirst);
}

// the recorded state of each class's assets, a snapshot; a class with no visible asset is absent
export function statusByClass(assets) {
  const by = new Map();
  for (const a of assets) {
    const c = by.get(a.assetClass || "Unclassified") || { total: 0, states: {} };
    c.total++; const st = a.state || "no state recorded"; c.states[st] = (c.states[st] || 0) + 1; by.set(a.assetClass || "Unclassified", c);
  }
  return [...by].map(([assetClass, c]) => ({ assetClass, ...c })).sort((x, y) => x.assetClass.localeCompare(y.assetClass));
}

// R3: one item per asset, its earliest open planned job, kept when overdue or due within `within` days, soonest first
export function dueSoon(assets, workOrders, today, within = DUE_WITHIN) {
  return assets.flatMap((a) => {
    const n = nextDue(workOrders.filter((w) => w.assetId === a.id), today);
    return n && n.days <= within ? [{ assetId: a.id, tag: a.positionTag || a.name, id: n.id, title: n.title, planned: n.planned, days: n.days, overdue: n.overdue }] : [];
  }).sort((x, y) => x.days - y.days);
}
