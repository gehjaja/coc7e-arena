// Rebuild the small portraits after editing a theme sheet or rearranging the packs.
// Run with Node.js and ImageMagick 6 or 7. The static site needs only the resulting WebPs.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';

const cwd=fileURLToPath(new URL('../assets/',import.meta.url));
const cards=readFileSync(new URL('../assets/cards.js',import.meta.url),'utf8');
const packs=runInNewContext(cards+'\nCARD_PACKS');
for(const [front,output] of [[false,'squads.webp'],[true,'vanguard.webp']]) {
  const files=packs.filter(p=>!!p.front===front).map(p=>{
    if (p.cards.length!==9 || !/^[a-z0-9_]+$/.test(p.id)) throw Error('Check the 3×3 sheet for '+p.id);
    return p.id+'.webp';
  });
  const args=[...files,'-tile','4x'+Math.ceil(files.length/4),'-geometry','336x336+0+0',
    '-quality','76',output];
  try { execFileSync('magick',['montage',...args],{cwd}); }
  catch (error) {
    if (error.code!=='ENOENT') throw error;
    execFileSync('montage',args,{cwd});
  }
  console.log(output+' · '+files.length*9+' portraits · 112 px');
}
