// Gear extracted from Race Horse (vinish.dev, CC BY 4.0), fitted to its related rigs.
const names = new Set(['Leather_Black', 'Steel', 'Wool', 'Cloth_White', 'Cloth_Blue']);
const fits = {bay: [1.02, .998, .91], arabian: [.92, .936, .78]};
const geometryCache = new WeakMap();
export function attachRacingTack(source, horse, kind) {
  const fit = fits[kind];
  if (!fit) return 0;
  let body;
  horse.traverse(node => { if (!body && node.isSkinnedMesh) body = node; });
  if (!body) throw new Error('Horse skeleton missing');
  let count = 0;
  source.traverse(node => {
    if (!node.isSkinnedMesh || !names.has(node.material?.name)) return;
    let cache = geometryCache.get(node.geometry);
    if (!cache) { cache = {}; geometryCache.set(node.geometry, cache); }
    if (!cache[kind]) cache[kind] = node.geometry.clone().scale(...fit);
    const gear = node.clone();
    gear.geometry = cache[kind];
    gear.name = 'racing-tack-' + node.material.name;
    body.parent.add(gear);
    gear.bind(body.skeleton, body.bindMatrix);
    count++;
  });
  if (!count) throw new Error('Racing tack missing');
  return count;
}
