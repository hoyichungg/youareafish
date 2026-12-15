import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// A single offline file also works when the user opens it from Finder.
// There are no file:// fetches or cross-origin module requests.
const outdir = resolve('release');
const { outputFiles } = await build({
  entryPoints: ['src/main.ts'], bundle:true, write:false, minify:true, outdir,
  format:'esm', platform:'browser', target:'es2022', loader:{'.webp':'dataurl'},
  define:{'import.meta.env.VITE_SOLO_ONLY':'"true"', 'import.meta.env.VITE_PUBLIC_PLAYTEST':'"false"', 'import.meta.env.VITE_GAME_SERVER_URL':'undefined'},
});
const css = outputFiles.find(f=>f.path.endsWith('.css')).text;
const js = outputFiles.find(f=>f.path.endsWith('.js')).text;
const html = (await readFile('index.html','utf8'))
  .replace('</head>',()=>`<style>${css}</style></head>`)
  .replace('<script type="module" src="/src/main.ts"></script>',()=>`<script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>`);
await mkdir(outdir, {recursive:true});
const output = resolve(outdir,'YouAreAFish.html');
await writeFile(output,html);
console.log(output);
