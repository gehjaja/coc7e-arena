import test from 'node:test';
import assert from 'node:assert/strict';
import {game as S,weapons} from './card-engine.mjs';

const copy=x=>JSON.parse(JSON.stringify(x));
function battery(blast='all',patch={}) {
  // F5 is the commanded target. G5 is behind cover, H5 is two cells away,
  // F6 is friendly, E4 and F3 are behind F4, and I5 is beyond a 2-cell blast.
  const slots=['A5','F5','G5','H5','F6','E4','F3','I5'];
  const base=S.make('empty',2);
  const units=slots.map((cell,i)=>{
    const team=i===0||i===4?'red':'blue';
    const u=S.edit(base,{type:'add',cell,team,key:i?'ghoul':'tank_120mm'}).units[0];
    return {...u,stance:'hold',maxHp:i===1?5:60,armor:i===2?3:0,dex:i?30:95,skill:i?40:95,
      ...(i?{}:{weapon:{name:'演习炮',damage:'32/6码'}})};
  });
  return {...base,version:2,blast,units,cover:['G5'],walls:['F4'],...patch};
}
function fire(layout) {
  const run=S.start(layout);
  run.issue({type:'focus',slot:0,target:1});
  const event=run.next();
  return {run,event,hp:Array.from(run.battle.units,u=>u.hp)};
}

test('blast size follows area notation in the weapon table and never mistakes weapon range or tiered damage for a blast',()=>{
  assert.equal(typeof S.radius,'function');
  const areas=weapons.filter(w=>S.radius(w)).map(w=>[w.row,S.radius(w)]);
  assert.deepEqual(areas,[[92,1],[93,1],[94,1],[95,1],[96,1],[97,1],[98,2],[99,1],[100,1],[101,2],[102,2],[103,3],[105,1]]);
  assert.equal(S.radius({name:'霰弹枪',damage:'4D6/2D6/1D6',range:'40码'}),0);
  assert.equal(S.radius({damage:'1D4+[DB]/2'}),0);
  assert.equal(S.radius({damage:'4D10/0码'}),0);
});

test('one successful attack carries impact past a dead center, decays per ring and counts only enemy HP loss',()=>{
  const {run,event:e,hp}=fire(battery());
  assert.equal(e.target,1);
  assert.equal(e.raw,32);
  assert.equal(e.amount,5);
  assert.deepEqual(hp,[60,0,49,52,44,60,60,60]);
  assert.equal(e.blast.radius,2);
  assert.deepEqual(copy(e.blast.hits.map(h=>[h.slot,h.distance,h.amount,h.hp,h.friendly,h.cover])),[
    [2,1,11,49,false,2],[3,2,8,52,false,0],[4,1,16,44,true,0]
  ]);
  const u=run.battle.units[0];
  assert.deepEqual([u.totalDamageDealt,u.kills,u.checks,u.hits],[24,1,1,1]);
  assert.equal(run.battle.stats.kills,1);
});

test('safe fire excludes allies while armor can absorb the entire shock even if the primary is protected',()=>{
  const layout=battery('enemy');
  layout.units[1].armor=50;
  layout.units[3].armor=8;
  const {event:e,hp}=fire(layout);
  assert.equal(e.amount,0);
  assert.deepEqual(hp,[60,5,49,60,60,60,60,60]);
  assert.deepEqual(Array.from(e.blast.hits,h=>h.amount),[11,0]);
});

test('a preview respects corners, excludes the center, reports self risk and never rolls the dice',()=>{
  const layout=battery();
  const run=S.start(layout);
  const preview=S.footprint(layout,run.battle.units,0,1);
  assert.deepEqual([preview.radius,preview.center,preview.inRange],[2,'F5',true]);
  assert.ok(preview.cells.includes('G5') && preview.cells.includes('H5'));
  assert.ok(['E4','F3','F4','F5','I5'].every(c=>!preview.cells.includes(c)));
  assert.deepEqual(Array.from(preview.hits,h=>h.slot),[2,3,4]);
  assert.equal(preview.hits[2].friendly,true);
  assert.equal(S.footprint(layout,run.battle.units,1,0),null);
  assert.equal(S.footprint(layout,run.battle.units,0,4),null);
  run.issue({type:'focus',slot:0,target:1});
  assert.deepEqual(run.next(),fire(layout).event);
  layout.units[0].range=2;
  assert.equal(S.footprint(layout,layout.units,0,1).inRange,false);
  layout.units[0].cell='E5';
  assert.ok(S.footprint(layout,layout.units,0,1).hits.some(h=>h.slot===0 && h.friendly));
});

test('a self hit stops a burst and simultaneous destruction counts as a draw for either side',()=>{
  for(const team of ['red','blue']) {
    const layout=battery('all',{seed:2});
    layout.units=layout.units.slice(0,2);
    Object.assign(layout.units[0],{cell:'E5',team,maxHp:12,weapon:{name:'演习炮',damage:'32/2码',attacks:'3'}});
    layout.units[1].team=team==='red'?'blue':'red';
    const {run,event,hp}=fire(layout);
    assert.deepEqual(hp,[0,0]);
    assert.equal(event.blast.hits[0].killed,true);
    assert.equal(run.battle.stats.kills,2);
    assert.equal(run.battle.units[0].kills,1);
    assert.equal(run.battle.winner,'draw');
    assert.equal(run.next(),null);
    layout.units[1].maxHp=100;
    const retry=fire(layout);
    assert.equal(retry.run.battle.winner,layout.units[1].team);
  }
});

test('no explosion on a miss, a malfunction, a fumble or a successful dodge',()=>{
  const layout=battery();
  layout.units=layout.units.slice(0,2);
  for(const [seed,skill,malfunction,grade] of [[2,1,100,'miss'],[2,95,50,'malfunction'],[1,1,100,'fumble']]) {
    layout.units[0].skill=skill;
    layout.units[0].weapon.malfunction=malfunction;
    const {event}=fire({...layout,seed});
    assert.equal(event.grade,grade);
    assert.ok(!event.blast);
  }
  layout.units[0].skill=80;
  layout.units[1].dex=90;
  layout.rules.dodge=true;
  const dodged=Array.from({length:32},(_,seed)=>fire({...layout,seed})).find(r=>r.event.dodged);
  assert.ok(dodged);
  assert.ok(!dodged.event.blast);
});

test('blast rules and pending orders survive rewinding, JSON and sampled combat, legacy games stay single-target',()=>{
  const legacy=battery(undefined,{version:1});
  delete legacy.blast;
  assert.deepEqual(fire(legacy).hp,[60,0,60,60,60,60,60,60]);
  assert.ok(!('blast' in S.pack(legacy)));
  for(const bad of [null,0,true,{},'red','constructor','off']) assert.throws(()=>S.read(battery(bad)));
  assert.throws(()=>S.read({...legacy,version:2}));
  assert.throws(()=>S.read({...legacy,blast:'all'}));
  for(const mode of ['enemy','all']) {
    const layout=battery(mode);
    const {run}=fire(layout);
    run.finish();
    const events=copy(run.events);
    run.seek(1);
    const file=copy(S.pack(layout,run));
    assert.equal(file.blast,mode);
    assert.equal(file.version,2);
    assert.ok(!JSON.stringify(file).includes('"hits"'));
    const again=S.open(file).run;
    assert.equal(again.battle.steps,1);
    again.finish();
    assert.deepEqual(copy(again.events),events);
    const study=S.analysis(layout);
    const counts={red:0,blue:0,draw:0};
    for(let i=0;i<30;i++) {
      study.next();
      counts[S.start({...layout,seed:i+2}).finish()]++;
    }
    for (const k in counts) assert.equal(study.results[k],counts[k]);
  }
});

test('salvo rewards moving the aim one tile and a recommended target is only a preview',()=>{
  assert.ok(S.maps.some(m=>m.id==='salvo'));
  const l=S.make('salvo',1928);
  assert.equal(l.blast,'all');
  const r=S.start(l);
  const a=S.footprint(l,r.battle.units,0,4);
  assert.equal(a.center,'H5');
  assert.deepEqual(Array.from(a.hits.filter(h=>h.friendly),h=>h.cell),['G5']);
  const aim=S.suggest(l,r.battle.units,0);
  assert.equal(aim,5);
  assert.equal(S.suggest(l,r.battle.units,3),null);
  const cleared=copy(l);
  cleared.units[0].range=1;
  assert.equal(S.suggest(cleared,cleared.units,0),null);
  assert.equal(r.orderCount,0);
  assert.equal(r.finish(),'blue');
  assert.deepEqual([r.battle.round,r.events[0].to,r.events[0].blast.hits[0].amount],[5,'H5',7]);
  r.seek(0);
  r.issue({slot:0,type:'focus',target:aim});
  assert.equal(r.finish(),'red');
  assert.deepEqual([r.battle.round,r.events[0].to,r.events[0].blast.hits.length],[13,'I5',5]);
  assert.equal(r.battle.units[1].hp,54);
});

test('an edge blast never wraps to another row and the outer ring still takes damage',()=>{
  const l=battery('all',{walls:[],cover:[]});
  l.units=l.units.slice(0,5);
  l.units.forEach((u,i)=>u.cell=['A7','A1','O1','D4','A3'][i]);
  l.units[0].weapon={name:'试验炮',damage:'35/20码'};
  const a=S.footprint(l,l.units,0,1);
  assert.equal(a.cells.length,15);
  assert.ok(!a.cells.includes('O1'));
  const r=fire(l);
  assert.deepEqual(r.hp,[60,0,60,56,52]);
});

test('a shooter killed by its own blast cannot keep firing when allies remain',()=>{
  const l=battery();
  l.units[0].weapon={name:'连发演习炮',damage:'32/6码',attacks:'3'};
  l.units[0].cell='E5';
  l.units[0].startHp=12;
  const {run}=fire(l);
  assert.equal(run.battle.units[0].alive,false);
  assert.equal(run.battle.winner,null);
  run.finish();
  assert.equal(run.events.filter(e=>e.actor===0).length,1);
});

test('initiative preview follows every actual turn without consuming dice or including fallen units',()=>{
  for (const scene of ['salvo','quay','signal']) {
    const start={...S.make(scene,1928),blast:'all',version:2};
    // Force ties. A preview must leave the original random stream intact across round boundaries.
    for(const m of start.units) m.dex=54;
    const r=S.start(start),reference=S.start(start);
    reference.finish();
    while (!r.battle.winner) {
      const {round,units}=r.battle.upcoming();
      assert.ok(units.length && units.every(u=>u.alive));
      assert.deepEqual(r.battle.upcoming().units,units);
      const next=r.next();
      assert.equal(next.round,round);
      assert.equal(next.actor,units[0].slot);
    }
    assert.deepEqual(r.events,reference.events);
    assert.equal(r.battle.upcoming(),null);
    r.seek(0);
    assert.equal(r.battle.upcoming().units[0].slot,reference.events[0].actor);
  }
});
