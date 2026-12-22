import {build} from 'esbuild';
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
const {metafile} = await build({
  entryPoints:['src/plugin.mjs'],platform:'node',format:'esm',bundle:true,
  target:'node22',outfile:'plugin/worker.mjs',metafile:true,
  banner:{js:"// Generated with npm run build. See THIRD_PARTY.txt.\nimport {createRequire as makeRequire} from 'node:module';const require=makeRequire(import.meta.url);"},
  define:{'process.env.WS_NO_BUFFER_UTIL':'true','process.env.WS_NO_UTF_8_VALIDATE':'true'}
});
const pkgs = new Set(Object.keys(metafile.inputs).map(p=>p.match(/^node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]).filter(Boolean));
const read = p=>readFileSync(p,'utf8');
let notices='';
for (const dir of [...pkgs].sort()) {
  const p = JSON.parse(read(dir+'/package.json'));
  const file = readdirSync(dir).find(f=>/^licen[cs]e(\..*)?$/i.test(f));
  const embedded = file ? '' : read(dir+'/README.md').match(/Copyright[^]*?THE SOFTWARE\./i)?.[0];
  notices += [p.name+' '+p.version+' ('+p.license+')',file?read(dir+'/'+file):embedded ?? 'WecomTeam · https://github.com/WecomTeam/aibot-node-sdk\n'+read('node_modules/ws/LICENSE').replace(/^Copyright.*$/gm,'').trim(),'',''].join('\n');
}
writeFileSync('THIRD_PARTY.txt',notices.trimEnd()+'\n');
