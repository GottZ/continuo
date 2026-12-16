// Per-target drafts use the same catalog/control/media vocabulary as Shoot.
import { IMAGE_PRESENTATION } from "../../../catalog/image-presentation.js";
import { storageGet, storageSet } from "../../../shared/api/storage.js";
import { rest } from "../../../shared/api/runtime.js";
import { useEffect, useState } from "../../../shared/util/react.js";
import { imageFamilyRows, imageVariantRunnable } from "../../model/fim-controls-open-key.js";
import { imageModelRecents } from "../../panel/model-bridge.js";
import { captionPrompt, captionPromptNote } from "./caption-json.js";

// The family shown while nothing is picked: the default, unless the engine's answer says it cannot run the default
// but can run another (a ComfyUI with other models, often on another computer); then the first one it can run.
// Null while the engine's answer is not in, when the default runs or when nothing runs.
export function imageFallbackTarget(modelCatalog) {
  if (!modelCatalog || !Array.isArray(modelCatalog.families) || modelCatalog.engine?.reachable !== true) return null;
  const byId = id => modelCatalog.families.find(f => f.id === id);
  if (byId(IMAGE_PRESENTATION.family.id)?.variants.some(imageVariantRunnable)) return null;
  for (const row of imageFamilyRows(modelCatalog)) {
    const variants = row.runnable ? byId(row.id).variants.filter(v => v.workflow && imageVariantRunnable(v)) : [];
    const v = variants.find(v => v.workflow.capabilities?.create) || variants[0];
    if (v) return { familyId: row.id, variantId: v.id };
  }
  return null;
}

// touchedRef.current: the artist has typed or clicked in Image.
export function useImageTarget(modelCatalog, profile, ownerScope, touchedRef = null) {
  const [selection, setSelection] = useState(() => storageGet('filmSuite.image.target', null));
  const [drafts, setDrafts] = useState(() => storageGet('filmSuite.image.targetDrafts', {}));
  // Decided once and never saved: a pick (stored target, or the default picked last) always wins, and nothing moves
  // once the artist has typed or clicked.
  const [fallback, setFallback] = useState(null);
  useEffect(() => {
    if (fallback !== null || selection) return;
    if (!touchedRef || touchedRef.current || imageModelRecents()[0] === IMAGE_PRESENTATION.family.id) { setFallback(false); return; }
    const next = imageFallbackTarget(modelCatalog);
    if (next) setFallback(next);
  }, [modelCatalog, selection, fallback]);
  const chosen = selection || fallback || null;
  const familyId = chosen?.familyId || IMAGE_PRESENTATION.family.id;
  const family = modelCatalog?.families.find(f => f.id === familyId);
  const variant = family?.variants.find(v => v.id === (chosen?.variantId || profile));
  const descriptor = variant?.workflow || null;
  const targetId = descriptor?.target_id || variant?.suite_targets?.[0] || '';
  const draftKey = `${ownerScope}|${targetId}`;
  // Older drafts stored every default; retain their changed values, but cannot infer an explicit default.
  const saved = drafts[draftKey] || {};
  const explicit = saved.explicitControls || Object.fromEntries((descriptor?.controls || [])
    .filter(c => saved.controls && Object.hasOwn(saved.controls, c.id) && saved.controls[c.id] !== c.default)
    .map(c => [c.id, saved.controls[c.id]]));
  // Shown values derive from what the artist set, else the default: a value clamped for display below is never saved, so
  // raising the steps again shows the same default the backend applies (cold review w47 M1).
  const values = Object.fromEntries((descriptor?.controls || []).map(c => [c.id, explicit[c.id] ?? c.default]));
  const requestControls = Object.fromEntries((descriptor?.controls || []).filter(c => Object.hasOwn(explicit, c.id)).map(c => [c.id, explicit[c.id]]));
  let controlError = '';
  if (targetId === 'minimax-h3-image-create-v1' && Number.isInteger(values.steps) && values.steps >= 1) {
    for (const id of ['switch_at', 'second_pass_start']) {
      if (!Object.hasOwn(requestControls, id)) values[id] = Math.min(values[id], values.steps - 1);
      else if (requestControls[id] >= values.steps && !controlError) {
        const label = descriptor.controls.find(c => c.id === id)?.label || 'Setting';
        controlError = `${label} must be before the last step`;
      }
    }
  }
  const media = drafts[draftKey]?.media || {};
  const update = patch => setDrafts(old => {
    const next = { ...old, [draftKey]: { ...old[draftKey], ...patch } };
    storageSet('filmSuite.image.targetDrafts', next); return next;
  });
  const select = (familyId, variantId) => {
    const f = modelCatalog?.families.find(f => f.id === familyId);
    const v = f?.variants.find(v => v.id === variantId && imageVariantRunnable(v)) || f?.variants.find(imageVariantRunnable);
    if (!v) return;
    const next = v.workflow ? { familyId, variantId: v.id } : null;
    storageSet('filmSuite.image.target', next); setSelection(next);
  };
  const references = (descriptor?.media_roles || []).flatMap(r => media[r.id] || []);
  // w1-imgout `run` block of the target: batch bounds and LoRA support (rendered / untested / unsupported).
  // Only what the block allows is sent: batch within its bounds, LoRAs only when they rendered.
  const run = descriptor?.run || null;
  const batchMax = run?.batch?.max || 1, batchMin = run?.batch?.min || 1;
  const batch = Math.max(batchMin, Math.min(batchMax, Number(drafts[draftKey]?.batch) || 1));
  const loraSupport = run?.loras || null;
  const loras = loraSupport?.available ? (drafts[draftKey]?.loras || []).slice(0, loraSupport.max || 32) : [];
  const missingMedia = (descriptor?.media_roles || []).some(r => (media[r.id] || []).length < r.min);
  const healthKey = JSON.stringify({ targetId, requestControls, references });
  const [health, setHealth] = useState(null);
  useEffect(() => {
    if (!descriptor) return;
    let cancelled = false;
    setHealth(null);
    rest('/projects/image-producer/workflow-health', { method: 'POST', body: { schema: descriptor.request_schema, target_id: targetId, prompt: 'Static check', controls: requestControls, references }, timeoutMs: 30_000 })
      .then(value => { if (!cancelled) setHealth({ ...value, key: healthKey }) })
      .catch(() => { if (!cancelled) setHealth({ state: 'unreachable', key: healthKey }) });
    return () => { cancelled = true };
  }, [healthKey, Boolean(descriptor)]);
  const currentHealth = health?.key === healthKey ? health : null;
  return { familyId, variant, descriptor, targetId, promptGrammar: variant?.prompt_grammar || family?.prompt_grammar || '', promptNote: captionPromptNote(variant?.prompt_grammar || family?.prompt_grammar || ''), values, requestControls, controlError, media, references, missingMedia, health: currentHealth, run, batch, batchMax, batchMin, loraSupport, loras,
    setBatch: n => update({ batch: Math.max(batchMin, Math.min(batchMax, Math.round(n))) }), setLoras: rows => update({ loras: rows }),
    blocked: descriptor ? Boolean(controlError) || !imageVariantRunnable(variant) || missingMedia || currentHealth?.state !== 'ready_static' : Boolean(selection),
    select, setControl: (id, value) => update({ controls: { ...explicit, [id]: value }, explicitControls: { ...explicit, [id]: value } }), setControls: patch => update({ controls: { ...explicit, ...patch }, explicitControls: { ...explicit, ...patch } }), familyLabel: family?.label || '', // w26-player HER-089
    setMedia: (id, rows) => update({ media: { ...media, [id]: rows } }) };
}


// w31-fix4 item 3 (P1 IMG-223): Ideogram 4 reads a structured JSON caption (prompt_grammar ideogram_json; workflow
// node 2). Real renders showed the model itself draws a grey "Image blocked by safety filter" card for a
// thin caption (high_level_description alone, or with a background / an element without a box) through the very same
// graph that renders a full caption cleanly, so plain words go out in the caption's full shape the model card prompts
// with (github.com/ideogram-oss/ideogram4 docs/prompting.md): summary, style, background and one framed element.
// A prompt that already is a JSON object goes as written. w34-fix item 5: the caption is built in caption-json.js (a
// richer, non-duplicated shape after the template caption; the thin one still drew the blocked card live).
export function imageTargetPrompt(grammar, text) {
  return captionPrompt(grammar, text)
}

// w35-ui-3 (critic run 3 #11): when the words go out as a built caption, the words themselves are the job's title (Jobs,
// Media and the stage name the picture by them); the caption stays the job's prompt (metadata).
export function imageTargetTitle(grammar, text) {
  const words = String(text || '').trim()
  return words && captionPrompt(grammar, words) !== words ? { title: words.slice(0, 2000) } : {}
}
