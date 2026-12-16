// Migrated declarations: original text and comments preserved.


// Music dirty-transition guard slot. The owning Shoot context selector
// (ShootPane) never touches timing drafts directly: ShootWorkspace registers
// one mount-bound guard here, and requestShootContextChange consults it before
// mutating identity. Unmount clears the slot so no stale guard survives.
let shootDirtyTransitionGuard = null
// With the guard, the same workspace may register `unsaved()`: whether its timing draft holds changes that are not
// saved, read without asking. Only for a project that is gone, where nothing can be saved and the page leaves anyway.
let shootDraftProbe = null
function registerShootDirtyGuard(guard, unsaved = null) {
  shootDirtyTransitionGuard = typeof guard === 'function' ? guard : null
  shootDraftProbe = shootDirtyTransitionGuard && typeof unsaved === 'function' ? unsaved : null
}
function unregisterShootDirtyGuard(guard) {
  if (shootDirtyTransitionGuard === guard) {
    shootDirtyTransitionGuard = null
    shootDraftProbe = null
  }
}
function shootDraftUnsaved() {
  try {
    return Boolean(shootDraftProbe && shootDraftProbe())
  } catch {
    return false
  }
}

export { registerShootDirtyGuard, shootDirtyTransitionGuard, shootDraftUnsaved, unregisterShootDirtyGuard };
