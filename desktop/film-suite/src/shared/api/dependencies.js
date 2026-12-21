// Lane w19-g1fresh (BCK-007, AUD-050, IMG-100): on a fresh machine Hermes' package manager prepares Continuo's Python
// dependencies after the first boot; the backend answers with a named state (routes/shared/dependencies_1.py,
// GET /dependencies) instead of "<module> not installed". The page shows that state calm (neutral, role=status),
// never as a red alert, and reads the same fact Hermes reads (agent tool continuo_dependencies).
const WAITING = /^(Preparing the Audio engine, or restart Hermes|Preparing picture import, or restart Hermes|Preparing the Audio engine|Preparing picture import|Audio engine installed \u00b7 active after a Hermes restart|Picture import installed \u00b7 active after a Hermes restart)$/

function dependencyWaiting(text) {
  return WAITING.test(String(text || '')) || text === 'Picture import needs Python packages that this Hermes has not set up. Hermes Desktop sets up plugin packages when it starts.'
}

export { dependencyWaiting };
