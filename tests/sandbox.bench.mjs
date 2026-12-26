// Run with Node 18+ from the repository. Optional arguments are paths to trusted local HTML builds.
// Alternate which build runs first, then check each sample for identical events outside the timed block.
import {readFileSync} from 'node:fs';
import {compileFunction} from 'node:vm';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';

function engine(path) {
  const html=readFileSync(path,'utf8');
  const source=id=>html.split(`<script id="${id}">`)[1].split('</script>')[0];
  const {Arena,Sandbox}=compileFunction(source('arena-engine')+'\n'+source('sandbox-engine')+
    '\nreturn {Arena,Sandbox}')();
  const weapons=JSON.parse(html.match(/const DRIVE_NATIVE_WEAPONS = (\[.*?\]);/s)[1]);
  const presets=Arena.presets(weapons);
  return {game:Sandbox.build(presets),presets};
}

const paths=process.argv.slice(2);
if (!paths.length) paths.push(new URL('../index.html',import.meta.url));
const builds=paths.map(engine);
const {game,presets}=builds[0];
function fullTeam(keys) {
  const units=Array.from({length:40},(_,i)=>({
    ...presets.find(p=>p.key===keys[i%keys.length]),team:i<20?'red':'blue'
  }));
  return game.adopt({units,seed:1928});
}
const scenes={
  quay:game.make('quay'),signal:game.make('signal'),siege:game.make('siege'),
  mixed:fullTeam(presets.map(p=>p.key)),
  melee:fullTeam(['ghoul','byakhee','mi_go','deep_one']),
  blocked:{...fullTeam(['ghoul']),walls:Array.from({length:9},(_,i)=>'H'+(i+1))},
  armor:fullTeam(['tank_120mm'])
};

console.log(process.version,'— milliseconds to create and finish a seeded game, without rendering');
console.log(paths.map(String));
for (const [scene,layout] of Object.entries(scenes)) {
  const count=layout.units.length===40 ? 31 : 151;
  const durations=builds.map(()=>[]);
  const steps=[];
  // Each build starts with its own validated editor state, as it would in the UI.
  const layouts=builds.map(({game})=>game.read(layout));
  for (const own of layouts) assert.deepEqual(own,layout);
  for (let i=0;i<count+4;i++) {
    let reference;
    for (let j=0;j<builds.length;j++) {
      const k=(i+j)%builds.length;
      const map={...layouts[k],seed:1928+i};
      const t=performance.now();
      const run=builds[k].game.start(map);
      run.finish();
      const ms=performance.now()-t;
      if (i>=4) durations[k].push(ms);
      const result=[run.battle.winner,run.battle.score,run.events];
      if (reference) assert.deepEqual(result,reference,scene+' seed '+map.seed);
      else reference=result;
    }
    if (i>=4) steps.push(reference[2].length);
  }
  if (scene==='blocked') assert.ok(steps.every(n=>n===1600));
  const median=times=>times.sort((a,b)=>a-b)[times.length>>1];
  console.log(scene,count,'games, median steps',median(steps),'median ms',durations.map(t=>median(t).toFixed(3)));
}
