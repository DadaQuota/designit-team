import { keepWarpTrianglesOpen } from "../lib/shirtLandmarkFit";
import { fabricVertexWeights, fitMesh, type FabricRegion } from "./meshFit";
import type { BodyFrame, FitSettings, GarmentProfile } from "./schema";

export function visibleFabricTriangles(profile: GarmentProfile, parts: Uint8ClampedArray | undefined, uv: ArrayLike<number>, triangles: ArrayLike<number>) {
  if (!parts) return Array.from(triangles);
  const { width: w, height: h } = profile.image;
  const covered = (x: number, y: number) => parts[(Math.min(h - 1, Math.max(0, Math.floor(y * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(x * w)))) * 4 + 3] >= 8;
  const active: number[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const indices = [triangles[i], triangles[i + 1], triangles[i + 2]];
    if (indices.some((j) => covered(uv[j * 2], 1 - uv[j * 2 + 1])) || covered(indices.reduce((n, j) => n + uv[j * 2], 0) / 3, 1 - indices.reduce((n, j) => n + uv[j * 2 + 1], 0) / 3)) active.push(...indices);
  }
  return active;
}

/** Independent proposals are joined into one continuous surface, then validated AFTER joining.
 * A valid individual sleeve can still invert a neighboring triangle at a painted part boundary. */
export function fitGarmentSurface(profile: GarmentProfile, body: BodyFrame, uv: ArrayLike<number>, triangles: ArrayLike<number>, parts: Uint8ClampedArray | undefined, settings: FitSettings,
  weights = fabricVertexWeights(profile, parts, uv), active = visibleFabricTriangles(profile, parts, uv, triangles)) {
  const baseline = fitMesh({ ...profile, neckline: null }, body, uv, triangles, parts, settings, "body");
  if ("reason" in baseline) return baseline;
  const names: FabricRegion[] = ["body", "sleeveLeft", "sleeveRight", "collar"];
  const needed = new Set(weights.regions);
  const fits = names.map((name, index) => index === 0 || needed.has(index) ? fitMesh(profile, body, uv, triangles, parts, settings, name) : baseline);
  const vertices = baseline.vertices.slice();
  const torso = fits[0];
  if (!("reason" in torso)) vertices.set(torso.vertices);
  for (let i = 0; i < uv.length / 2; i++) {
    const fit = fits[weights.regions[i]];
    if (!fit || "reason" in fit) continue;
    for (let axis = 0; axis < 3; axis++) vertices[i * 3 + axis] += (fit.vertices[i * 3 + axis] - vertices[i * 3 + axis]) * weights.weights[i];
  }
  const strength = keepWarpTrianglesOpen(baseline.vertices, vertices, active);
  return { vertices, strength, status: ("reason" in torso ? baseline.status : torso.status) + (strength < 0.98 ? ". Articulation limited to keep the fabric surface continuous" : "") };
}
