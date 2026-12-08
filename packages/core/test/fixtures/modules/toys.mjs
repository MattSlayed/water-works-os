// Toy modules for the loader tests: each owns one action named after it, so a test can see what landed.
const toy = (id, extra = {}) => ({ id, version: "1.0.0", core: "^0.1.0", name: `Toy ${id}`, painPoint: "a test", requires: [], needs: [], actions: { [`${id}_act`]: { needs: "draft" } }, ...extra });

export const pack = { id: "toy-pack", provides: ["layout"] };
export const good = toy("good", {
  needs: ["layout"],
  agents: [{ spec: { name: "Good Agent", version: "1", tools: [], autonomy: {} }, logic: () => {} }],
  routes: [{ method: "GET", path: "/ping/:n", handler: (req) => ({ n: req.params[0] }) }],
  schedules: [{ id: "daily", every: "plant-day", atStart: true, run: () => {} }]
});
export const goodAgain = toy("good");
// its second action is good's, with a different value
export const clash = toy("clash", { actions: { clash_act: { needs: "draft" }, good_act: { needs: "act" } }, agents: [{ spec: { name: "Clash Agent", version: "1", tools: [], autonomy: {} }, logic: () => {} }] });
export const needy = toy("needy", { needs: ["noSuchThing"] });
export const child = toy("child", { requires: ["clash"] });
export const old = toy("old", { core: "^9.0.0" });
export const badRoute = toy("bad-route", { routes: [{ method: "GET", path: "/../x", handler: () => ({}) }] });
export const a = toy("a");
export const b = toy("b", { requires: ["a"] });
export const x = toy("x", { requires: ["y"] });
export const y = toy("y", { requires: ["x"] });
