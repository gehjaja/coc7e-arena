// Compare the maps and cards from an earlier local release against this checkout.
// Run outside the timing benchmark so replay/import work cannot skew the measurements.
import assert from 'node:assert/strict';
import {sandboxBuild,smallQuay} from './sandbox-build.mjs';

const file=process.argv[2];
if (!file) throw Error('Usage: node tests/sandbox.compare.mjs PATH_TO_OLD_INDEX_HTML');
const {game:before,presets}=sandboxBuild(file,{packs:true});
const {game:after}=sandboxBuild(new URL('../index.html',import.meta.url),{packs:true});
const tactics=Object.keys(before.tactics), stances=Object.keys(before.stances);
const used=new Set();
let games=0,steps=0,orders=0,previews=0,saves=0;

// Use a private repeatable stream for fixture generation, independent of battle rolls.
let state=2431130039;
function random() {
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  return state;
}
const pick=list=>list[random()%list.length];

function compare(layout,interactive=false) {
  const a=before.start(layout),b=after.start(layout);
  for(let i=0;interactive && i<18 && !a.battle.winner;i++) {
    const slot=random()%layout.units.length;
    const range=before.preview(layout,slot,a.battle.units);
    assert.deepEqual(after.preview(layout,slot,b.battle.units),range);
    previews++;
    const actor=a.battle.units[slot];
    if (actor.alive) {
      const enemies=a.battle.units.filter(u=>u.alive && u.team!==actor.team);
      let command;
      if (i%4===0 && range.walk.length) command={type:'move',cell:pick(range.walk),slot};
      if (i%4===1 && enemies.length) command={type:'focus',target:pick(enemies).slot,slot};
      if (i%4===2) command={type:'stance',stance:pick(stances),slot};
      if (i%4===3) command={type:'stop',slot};
      if (command) {
        assert.deepEqual(b.issue(command),a.issue(command));
        orders++;
      }
    }
    assert.deepEqual(b.next(),a.next());
  }
  a.finish();
  b.finish();
  assert.deepEqual(b.events,a.events,layout.scene+' seed '+layout.seed);
  assert.deepEqual(b.battle.score,a.battle.score);
  assert.equal(b.battle.winner,a.battle.winner);
  assert.deepEqual(b.battle.stats,a.battle.stats);
  if (interactive || games%20===0) {
    const step=random()%a.limit;
    a.seek(step);
    b.seek(step);
    const save=before.pack(layout,a);
    assert.deepEqual(after.pack(layout,b),save);
    const resumed=after.open(JSON.parse(JSON.stringify(save))).run;
    assert.deepEqual(resumed.events,a.events);
    resumed.finish();
    a.finish();
    b.finish();
    assert.deepEqual(resumed.events,a.events);
    assert.deepEqual(b.events,a.events);
    saves++;
  }
  games++;
  steps+=a.limit;
}

for (const map of before.maps.filter(m=>m.id!=='empty')) {
  for (let i=0;i<128;i++) compare(before.make(map.id,i<100 ? i+1928 : random()));
}
for (let i=0;i<384;i++) {
  const count=i%3===0 ? 40 : 2+((random()>>>5)%39);
  const rules={dodge:!!(i%2),majorWoundStun:!!(i&2),pulpHp:!!(i&4),redDice:i%5-2,blueDice:2-i%5};
  const units=Array.from({length:count},(_,n)=>{
    const card=presets[(random()>>>8)%presets.length];
    used.add(card.key);
    return {...card,team:n%2 ? 'blue':'red'};
  });
  const layout=before.adopt({units,seed:random(),rules,tactics:{red:pick(tactics),blue:pick(tactics)}});
  if (i&1) layout.mode='control';
  const free=Array.from({length:before.width*before.height},(_,j)=>before.coord(j));
  const take=()=>free.splice(random()%free.length,1)[0];
  for (const unit of layout.units) {
    unit.cell=take();
    unit.range=1+(random()>>>10)%14;
    unit.stride=1+(random()>>>4)%4;
    unit.stance=stances[(random()>>>8)%stances.length];
  }
  for (let j=0;j<i%39;j++) {
    const cell=take();
    if (before.beacons.includes(cell) || j%3===0) layout.cover.push(cell);
    else layout.walls.push(cell);
  }
  compare(layout,true);
}
assert.equal(used.size,presets.length);
// Verify the exact 1v1 and 2v2 seeds used by sandbox.alloc.mjs without profiling enabled.
for (const side of [1,2]) {
  const layout=smallQuay(before,side);
  assert.equal(layout.units.length,2*side);
  assert.deepEqual(smallQuay(after,side),layout);
  for (let i=0;i<1400;i++) compare({...layout,seed:1928+i});
}
console.log({games,steps,orders,previews,saves,cards:used.size});
