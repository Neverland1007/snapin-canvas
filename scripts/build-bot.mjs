import {build} from 'esbuild';

await build({
  entryPoints:['src/components/bot-avatar.jsx'],bundle:true,minify:true,format:'esm',
  outfile:'assets/bot-avatar.js',legalComments:'inline',loader:{'.webp':'dataurl'}
});
