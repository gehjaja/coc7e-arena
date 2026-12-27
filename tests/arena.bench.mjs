// Time complete, fixed-seed batches with no renderer. Only pass trusted, unminified local HTML.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {compileFunction} from 'node:vm';

function load(file) {
  const html=readFileSync(file,'utf8');
  const source=html.split('<script id="arena-engine">')[1].split('</script>')[0];
  const engine=compileFunction(source+'\nreturn Arena')();
  const weapons=JSON.parse(html.match(/const DRIVE_NATIVE_WEAPONS = (\[.*?\]);/s)[1]);
  return {engine,presets:engine.presets(weapons)};
}

const paths=process.argv.slice(2);
if (!paths.length) paths.push(new URL('../index.html',import.meta.url));
const builds=paths.map(load);
const {presets}=builds[0];
const team=(n,unit)=>Array.from({length:n},(_,i)=>({...unit(i),team:i<n/2?'red':'blue'}));
const small=team(6,i=>presets[i]);
const mixed=team(40,i=>presets[i%presets.length]);
const armored=team(40,i=>({
  ...presets[0],name:'守卫'+i,armor:999,maxHp:9999,skill:99,
  weapon:{name:'试验武器',attacks:'1(3)',damage:'1'}
}));
const samples=[
  ['6 units',small,'random',100],
  ['40 units',mixed,'weakest',25],
  ['40 armored',armored,'random',3],
  ['40 armored',armored,'deadliest',3]
];

const warmups=8, repeats=15;
console.log(process.version,'— ms per batch of three distances,',warmups,'warmups,',repeats,'samples',paths.map(String));
for (const [name,units,tactic,count] of samples) {
  const config={units,tactics:{red:tactic,blue:tactic}};
  const times=builds.map(()=>[]);
  for (let i=0;i<warmups+repeats;i++) {
    let baseline;
    for (let j=0;j<builds.length;j++) {
      const k=(i+j)%builds.length;
      const started=performance.now();
      const run=builds[k].engine.analysis(config,1928+i*count);
      for (let n=0;n<count*3;n++) run.next();
      const ms=performance.now()-started;
      if (i>=warmups) times[k].push(ms);
      for (const result of Object.values(run.results)) {
        assert.equal(result.total,count);
        if (units===armored) assert.equal(result.rounds,100*count);
      }
      if (baseline) assert.deepEqual(run.results,baseline,name+' batch '+i);
      else baseline=run.results;
    }
  }
  console.log(name,tactic,count*3,'games, median ms',times.map(values=>values.sort((a,b)=>a-b)[Math.floor(repeats/2)].toFixed(2)));
}
