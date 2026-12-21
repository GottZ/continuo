// p13-img (GEM-043): plugin-storage keys of the Image drafts that survive a page switch, a plugin reload and an
// app restart (reference: Video's catalog drafts, shoot/parts/use-shoot-catalog.js).
// Create: { [ownerScope]: { intent, manualPrompt, manualEdit } }.
// Edit (Generative): { [ownerScope]: { op, prompt, target, model, strengthBy, avoidByModel? } }.
const IMAGE_PROMPT_DRAFT_KEY = 'filmSuite.image.promptDraft'
const IMAGE_EDIT_DRAFT_KEY = 'filmSuite.image.editDraft'

const editDraftRead = (all, scope) => {
  const d = all && typeof all === 'object' && !Array.isArray(all) ? all[scope] : null
  if (!d || typeof d !== 'object') return null
  const strengthBy = {}
  if (d.strengthBy && typeof d.strengthBy === 'object') for (const [k, v] of Object.entries(d.strengthBy)) if (Number.isInteger(v) && v >= 0 && v <= 100) strengthBy[k] = v
  const avoidByModel = Object.fromEntries(Object.entries(d.avoidByModel || {}).filter(([key, text]) => /^[a-z0-9][a-z0-9.-]{0,47}$/.test(key) && typeof text === 'string' && text).map(([key, text]) => [key, text.slice(0, 2000)]))
  return { op: typeof d.op === 'string' ? d.op : '', prompt: typeof d.prompt === 'string' ? d.prompt : '', target: typeof d.target === 'string' ? d.target : '',
    model: typeof d.model === 'string' ? d.model : '', strengthBy, avoidByModel }
}

export { IMAGE_EDIT_DRAFT_KEY, IMAGE_PROMPT_DRAFT_KEY, editDraftRead }
