import base from './index.js';

// Fail at config import if the peer is missing and keep the exported plugin name path-free.
import.meta.resolve('prettier-plugin-astro');

export default {
  ...base,
  plugins: ['prettier-plugin-astro'],
  overrides: [{ files: '*.astro', options: { parser: 'astro' } }],
  astroCompressHTML: 'jsx',
};
