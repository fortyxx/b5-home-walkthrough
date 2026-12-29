import { build } from 'esbuild';
await build({entryPoints:['app-source.js'],bundle:true,minify:true,format:'iife',platform:'browser',target:['es2020'],outfile:'dist/app.js',legalComments:'eof'});
console.log('Built B5 interactive walkthrough');
