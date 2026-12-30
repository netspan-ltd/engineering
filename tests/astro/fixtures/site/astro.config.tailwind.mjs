import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

// Opt-in Tailwind v4 variant. The stylesheet is injected from this config only: a flag-guarded
// import in the layout would still ship the unprocessed CSS in the base build.
export default defineConfig({
  output: 'static',
  integrations: [
    {
      name: 'fixture-tailwind-stylesheet',
      hooks: {
        'astro:config:setup': ({ injectScript }) => {
          injectScript('page-ssr', "import '/src/styles/global.css';");
        },
      },
    },
  ],
  vite: { plugins: [tailwindcss()] },
});
