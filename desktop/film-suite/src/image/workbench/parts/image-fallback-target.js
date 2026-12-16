// The model Image opens on when nothing is picked (use-image-target.js decides once, with the first catalog). A module
// of its own: use-image-target.js is read as a script by tests that strip only its imports and useImageTarget's export.
import { IMAGE_PRESENTATION } from "../../../catalog/image-presentation.js";
import { imageFamilyRows, imageVariantRunnable } from "../../model/fim-controls-open-key.js";

// The family shown while nothing is picked: the default, unless the engine's answer says it cannot run the default
// but can run another (a ComfyUI with other models, often on another computer); then one it can run. A family served
// by a subscription or paid provider (provider_group) is shown only because the artist picked it, so it is never
// taken here. Families with a render through the Suite on record (evidence rendered) come before the others; within
// each, the catalog order. Null without the engine's answer, when the default runs or when nothing else runs.
export function imageFallbackTarget(modelCatalog) {
  if (!modelCatalog || !Array.isArray(modelCatalog.families) || modelCatalog.engine?.reachable !== true) return null;
  const byId = id => modelCatalog.families.find(f => f.id === id);
  if (byId(IMAGE_PRESENTATION.family.id)?.variants.some(imageVariantRunnable)) return null;
  const proven = v => v.evidence?.state === 'rendered';
  const picks = [];
  for (const row of imageFamilyRows(modelCatalog)) {
    const family = byId(row.id);
    if (!row.runnable || family.provider_group) continue;
    const variants = family.variants.filter(v => v.workflow && imageVariantRunnable(v));
    const creates = variants.filter(v => v.workflow.capabilities?.create);
    const pool = creates.length ? creates : variants;
    const v = pool.find(proven) || pool[0];
    if (v) picks.push({ familyId: row.id, variantId: v.id, proven: proven(v) });
  }
  const pick = picks.find(p => p.proven) || picks[0];
  return pick ? { familyId: pick.familyId, variantId: pick.variantId } : null;
}
