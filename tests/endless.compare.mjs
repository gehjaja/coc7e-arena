// Compare quick battles and four-stop story saves with a trusted, unminified checkout.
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
    'const presets=Arena.presets(weapons);',
    'return {endless:endlessModule(Arena,Replay,Expedition).build(presets),story:Expedition.build(presets)};'
  ].join('\n'),['weapons'])(weapons);
}

if(!process.argv[2]) throw Error('Usage: node tests/endless.compare.mjs PATH_TO_OLD_INDEX_HTML');
const {endless:before,story:old}=build(pathToFileURL(process.argv[2]));
const {endless:after,story:current}=build(new URL('../index.html',import.meta.url));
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

// Recruitment in a four-stop campaign is derived from the seed. The added choices
// must preserve every older offer because saved hires are replayed by card ID.
let runs=0,checks=0,offers=0,hired=0;
const units=new Set();
function compareSave(run) {
  const archive=JSON.parse(JSON.stringify(old.pack(run)));
  const loaded=current.read(archive);
  assert.deepEqual(loaded,run);
  assert.deepEqual(current.pack(loaded),old.pack(run));
  checks++;
  if(run.stage!=='camp') return;
  const candidates=old.recruits(run);
  assert.deepEqual(current.recruits(loaded).slice(0,candidates.length),candidates);
  offers+=candidates.length;
}
for(let seed=0;seed<256;seed++) for(const {id} of old.crews) {
  let run=old.start(seed,id);
  compareSave(run);
  for(let chapter=0;chapter<4 && run.stage==='camp';chapter++) {
    const batch=old.recruits(run);
    if(run.party.length<4 && run.supply>=4 && batch.length) {
      const recruit=batch[seed%batch.length];
      run=old.act(run,{type:'recruit',id:recruit.id});
      compareSave(run);
      units.add(recruit.id);
      hired++;
    }
    const road=seed%2,tactic=['deadliest','random','fastest','lightest'][seed%4];
    run=old.act(run,{type:'fight',road,tactic});
    if(run.stage==='lost' && !run.rallied) {
      run=old.act(run,{type:'rally'});
      compareSave(run);
      run=old.act(run,{type:'fight',road:1-road,tactic});
    }
    if(run.stage==='result') run=old.act(run,{type:'next'});
    compareSave(run);
  }
  runs++;
}
console.log({runs,checks,offers,hired,distinct:units.size});
