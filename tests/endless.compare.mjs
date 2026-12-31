// Compare quick battles with a trusted, unminified checkout from before tactical sorties.
// Compile in the same realm so strict comparisons also check the prototypes of saved objects.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {compileFunction} from 'node:vm';

function build(index) {
  const html=readFileSync(index,'utf8');
  const asset=name=>readFileSync(new URL('assets/'+name+'.js',index),'utf8');
  const engine=html.split('<script id="arena-engine">')[1].split('</script>')[0];
  const weapons=JSON.parse(html.match(/const DRIVE_NATIVE_WEAPONS = (\[.*?\]);/s)[1]);
  return compileFunction([asset('cards'),engine,asset('arena'),asset('endless'),
    'const {Replay,Expedition}=arenaModule(Arena);',
    'return endlessModule(Arena,Replay,Expedition).build(Arena.presets(weapons));'
  ].join('\n'),['weapons'])(weapons);
}

if(!process.argv[2]) throw Error('Usage: node tests/endless.compare.mjs PATH_TO_OLD_INDEX_HTML');
const before=build(pathToFileURL(process.argv[2])),after=build(new URL('../index.html',import.meta.url));
let fights=0,rounds=0,steps=0;
const creatures=new Set(),distances=new Set();
for(const chapter of [0,5,20,100000]) for(const road of [0,1]) for(let seed=0;seed<128;seed++) {
  const start=before.start(seed,['north','west','east'][seed%3]);
  const file=before.pack(start);
  // Use synthetic checkpoints to exercise reinforcements and the damage cap without a long playthrough.
  if(chapter) file.checkpoint={chapter,supply:8,boosts:start.boosts,buff:null,party:start.party,
    totals:{...start.totals,wins:chapter,rounds:chapter*3,kills:chapter*2,damage:chapter*28}};
  const action={type:'fight',road,tactic:['deadliest','fastest','weakest','random','strongest'][seed%5]};
  const a=before.act(before.read(file),action),b=after.act(after.read(file),action);
  const {record}=a.history.at(-1);
  assert.deepEqual(before.pack(a),after.pack(b));
  assert.deepEqual(record.result,b.history.at(-1).record.result,`seed ${seed}, chapter ${chapter}, road ${road}`);
  assert.deepEqual(a.totals,b.totals);
  assert.deepEqual(a.party,b.party);
  assert.equal(a.supply,b.supply);
  fights++;
  rounds+=record.result.rounds;
  steps+=record.result.steps;
  distances.add(record.setup.distance);
  for(const u of record.setup.units) if(u.team==='blue') creatures.add(u.name);
}
console.log({fights,rounds,steps,monsters:creatures.size,bands:distances.size});
