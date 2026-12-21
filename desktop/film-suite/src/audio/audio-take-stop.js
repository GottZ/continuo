import { jsx } from "react/jsx-runtime";
import { useState } from "../shared/util/react.js";
import { FwButton } from "../shared/ui/primitives/slider.js";

function AudioTakeStopButton({ index, stop, className }) {
  const [pending, setPending] = useState(false)
  const label = `Stop Take ${index + 1}`
  return jsx(FwButton, {
    className, variant: 'secondary', disabled: pending, disabledReason: pending ? 'Stop · Waiting for the engine' : '',
    'aria-label': label, title: label, onKeyDown: event => event.stopPropagation(),
    onClick: async event => {
      event.stopPropagation()
      if (pending) return
      setPending(true)
      try { await stop() } finally { setPending(false) }
    }, children: 'Stop'
  })
}

export { AudioTakeStopButton }
