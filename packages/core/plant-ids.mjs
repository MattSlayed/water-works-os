// The current released plant model, and the revision-scoped ids a release writes: `<modelId>:<KIND>-<tag>`.
export const currentPlantModel = (ont) => ont.list("PlantModel", (m) => m.status === "released")[0] || null;

export const KIND = { structure: "STR", machine: "MCH", line: "LIN", valve: "VLV", samplepoint: "SPT" };
export const plantId = (modelId, kind, tag) => `${modelId}:${KIND[kind]}-${tag}`;
