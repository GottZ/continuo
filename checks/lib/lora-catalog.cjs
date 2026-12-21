// The public builder intentionally has no presets. Supply just the two options
// needed by the catalog merge, keyboard order and opt-in trigger checks.
const { catalogs } = require('./mount.cjs')

module.exports = function loraCatalogs() {
  const fixtures = catalogs()
  fixtures.image.axes = ['lora']
  fixtures.image.options = [
    { axis: 'lora', key: 'style_g', label: 'Style G', file: 'krea2/krea2-style-g.safetensors', strength: 1, text: '@style g, pixel art, ' },
    { axis: 'lora', key: 'style_b', label: 'Style B', file: 'krea2/krea2-style-b.safetensors', strength: 1, text: '' }
  ]
  return fixtures
}
