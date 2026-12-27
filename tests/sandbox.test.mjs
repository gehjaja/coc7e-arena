import {readFileSync} from 'node:fs';
import {loadRules, weapons} from './game-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const {Arena,Sandbox} = loadRules();
const presets = Arena.presets(weapons);
const S = Sandbox?.build(presets);
const copy = obj=>JSON.parse(JSON.stringify(obj));
const edit = (map,type,props={})=>S.edit(map,{type,...props});
const add = (map,key,team,cell)=>edit(map,'add',{key,team,cell});
const set = (map,slot,changes)=>edit(map,'set',{slot,changes});
const setup = (red={},blue={},seed=0)=>{
  const base=add(add(S.make('empty',seed),'ak_investigator','red','A5'),'ghoul','blue','E5');
  return S.read({...base,units:[
    {...base.units[0],dex:90,skill:95,stance:'hold',range:10,stride:2,weapon:{name:'试验',damage:'7'},...red},
    {...base.units[1],dex:50,stance:'hold',maxHp:50,armor:0,...blue}
  ]});
};
const result = run=>copy({events:run.events,round:run.battle.round,winner:run.battle.winner,score:run.battle.score,
  units:run.battle.units.map(m=>[m.cell,m.hp,m.ammo,m.totalDamageDealt,m.kills,m.stance,m.goal,m.focus])});

test('15 by 9 coordinates, scenarios and paths have strict bounds',()=>{
  assert.ok(S);
  assert.equal(S.width,15);
  assert.equal(S.height,9);
  for (let i=0;i<135;i++) assert.equal(S.index(S.coord(i)),i);
  assert.equal(S.coord(0),'A1');
  assert.equal(S.coord(134),'O9');
  assert.equal(S.distance('C2','G5'),4);
  for (const bad of ['Z0','A0','P5','B10','B01','A5 ','',0,['A1'],null,'constructor']) assert.throws(()=>S.index(bad));
  for (const bad of [-1,135,1.2,null,'2']) assert.throws(()=>S.coord(bad));
  assert.ok(S.maps.length>=4);
  for (const {id} of S.maps) {
    const map=S.make(id,0);
    assert.deepEqual(copy(S.read(copy(map))),copy(map));
    assert.equal(map.seed,0);
    if (id==='empty') assert.throws(()=>S.start(map));
    else assert.ok(S.start(map).battle.units.length>=4);
  }
  assert.throws(()=>S.make('bad',1));
  assert.throws(()=>S.make('empty',2**32));
});

test('every pair of board cells uses the same diagonal distance, including edges',()=>{
  for (let a=0;a<135;a++) for (let b=0;b<135;b++) {
    const expected=Math.max(Math.abs(a%15-b%15),Math.abs(Math.floor(a/15)-Math.floor(b/15)));
    assert.equal(S.distance(S.coord(a),S.coord(b)),expected);
  }
});

test('deployment and terrain edits leave prior layouts intact and forbid overlaps',()=>{
  const empty = S.make('empty',0xffffffff);
  const one = add(empty,'ghoul','blue','O9');
  assert.equal(one.units[0].range,1);
  assert.throws(()=>add(one,'deep_one','red','O9'));
  assert.throws(()=>edit(one,'wall',{cell:'O9'}));
  assert.throws(()=>S.start(one));
  const cover = edit(one,'cover',{cell:'O9'});
  const wall = edit(cover,'wall',{cell:'K4'});
  assert.throws(()=>add(wall,'sniper_m82','red','K4'));
  assert.throws(()=>edit(wall,'move',{slot:0,cell:'K4'}));
  const moved = edit(wall,'move',{slot:0,cell:'J3'});
  assert.equal(moved.units[0].cell,'J3');
  assert.equal(wall.units[0].cell,'O9');
  assert.deepEqual(copy(moved.cover),['O9']);
  assert.deepEqual(copy(moved.walls),['K4']);
  const clone = edit(moved,'copy',{slot:0,cell:'J4'});
  assert.equal(clone.units.length,2);
  assert.notEqual(clone.units[1].name,clone.units[0].name);
  assert.equal(edit(clone,'erase',{cell:'J4'}).units.length,1);
  assert.equal(edit(clone,'erase',{cell:'K4'}).walls.length,0);
  assert.equal(empty.units.length,0);
  assert.throws(()=>set(clone,1,{range:0}));
  assert.throws(()=>set(clone,0,{stride:5}));
  assert.throws(()=>set(clone,0,{stance:'constructor'}));
  assert.throws(()=>add(empty,'not a preset','red','A1'));
});

test('line of sight is symmetric, crates block corners and cover only affects ranged hits',()=>{
  const base=setup();
  const blocked=edit(base,'wall',{cell:'B5'});
  assert.ok(!S.los(blocked,'A5','E5'));
  assert.ok(!S.los(blocked,'A5','B6'));
  for(let i=0;i<135;i++) for(let j=0;j<135;j+=7) {
    const [a,b]=[i,j].map(S.coord);
    assert.equal(S.los(blocked,a,b),S.los(blocked,b,a));
  }
  const stopped=S.start(blocked);
  assert.equal(stopped.next().kind,'wait');
  assert.equal(stopped.battle.units[0].checks,0);
  const shield=edit(base,'cover',{cell:'E5'});
  const [plain,protectedHit]=[base,shield].map(m=>S.start(m).next());
  assert.equal(plain.kind,'attack');
  assert.equal(plain.amount,7);
  assert.equal(protectedHit.roll,plain.roll);
  assert.equal(protectedHit.cover,2);
  assert.equal(protectedHit.amount,5);
  const adjacent=edit(shield,'move',{slot:0,cell:'D5'});
  assert.equal(S.start(adjacent).next().amount,7);
});

test('movement goes around solid walls and other fighters before melee, and uses the real distance tier',()=>{
  const map=setup({cell:'A5',range:1,stance:'advance'},{cell:'F5'});
  map.walls=['B3','B4','B5','B6'];
  const run=S.start(map);
  const first=run.next();
  assert.equal(first.kind,'move');
  assert.equal(first.path[0],'A5');
  assert.ok(first.path.length<=3);
  run.finish();
  assert.ok(run.events.some(e=>e.kind==='attack' && e.actor===0 && e.distance===1));
  for(const e of run.events.filter(e=>e.kind==='move')) {
    for(let i=1;i<e.path.length;i++) {
      assert.ok(S.los(map,e.path[i-1],e.path[i]));
      assert.equal(S.distance(e.path[i-1],e.path[i]),1);
      assert.ok(!map.walls.includes(e.path[i]));
    }
  }
  for(const [cell,range,amount] of [['C5','near',12],['F5','mid',6],['I5','far',3]]) {
    const hit=S.start(setup({weapon:{name:'分档霰弹枪',damage:'12/6/3'}},{cell})).next();
    assert.equal(hit.band,range);
    assert.equal(hit.amount,amount);
  }
});

test('path search compares the whole nearest layer, preserving cover and direction ties',()=>{
  const base=setup({stance:'advance',stride:4,range:1});
  for (const [cover,destination] of [[[],'D5'],[['D4'],'D4'],[['D4','D6'],'D6']]) {
    const run=S.start({...base,cover});
    assert.deepEqual(copy(run.next().path),['A5','B5','C5',destination]);
  }
  // A beacon, an explicit destination or a kiting step can outrank the nearest firing tile.
  const claim=S.start({...base,mode:'control',cover:['D4']});
  assert.deepEqual(copy(claim.next().path),['A5','B5','C5','D5','E6']);
  const command=S.start(setup({cell:'B5',stance:'rush',stride:4,range:1}));
  command.issue({slot:0,type:'move',cell:'M1'});
  assert.deepEqual(copy(command.next().path),['B5','C5','D5','E6','F6']);
  const kite=S.start(setup({cell:'E5',stance:'kite',stride:1,range:7},{cell:'G5'}));
  assert.deepEqual(copy(kite.next().path),['E5','D5']);
});

test('preview respects consecutive changes to terrain and occupancy, even with a reused layout',()=>{
  const map=setup({range:4,stride:2});
  const open=copy(S.preview(map,0));
  assert.ok(open.walk.includes('C5') && open.fire.includes('D5'));
  map.walls.push('B5');
  const blocked=copy(S.preview(map,0));
  assert.ok(!blocked.walk.includes('C5') && !blocked.fire.includes('D5'));
  map.walls[0]='B6';
  assert.ok(S.preview(map,0).fire.includes('D5'));
  map.walls.length=0;
  map.units[1].cell='B5';
  assert.ok(!S.preview(map,0).walk.includes('B5'));
  map.units[1].alive=false;
  assert.deepEqual(copy(S.preview(map,0)),open);
});

test('occupying three beacons earns points once per round and can end combat without a kill',()=>{
  const board=setup({cell:'H5',range:1},{cell:'M5'});
  board.mode='control';
  assert.throws(()=>edit(board,'wall',{cell:'H2'}));
  const session=S.start(board);
  session.next();
  assert.equal(session.battle.score.red,0);
  session.next();
  assert.equal(session.battle.score.red,1);
  session.finish();
  assert.equal(session.battle.winner,'red');
  assert.equal(session.battle.round,S.goal);
  assert.equal(session.battle.stats.kills,0);
  const stall=S.start({...board,mode:'eliminate'});
  stall.finish();
  assert.equal(stall.battle.winner,'draw');
  assert.equal(stall.battle.round,S.rounds);
});

test('sandbox imports custom entrants, wounded HP and advanced rules without sharing mutations',()=>{
  const config=setup({startHp:3},{cell:'K5'});
  config.rules={pulpHp:true,redDice:2,blueDice:-1,dodge:true,majorWoundStun:true};
  const data=S.adopt(config);
  assert.equal(data.units[0].startHp,3);
  assert.deepEqual(copy(data.rules),config.rules);
  const r=S.start(data);
  assert.equal(r.battle.units[0].hp,6);
  assert.equal(r.battle.units[0].maxHp,24);
  const same=copy(config);
  r.finish();
  assert.deepEqual(copy(config),same);
  const many=S.adopt({...config,units:Array.from({length:40},(_,i)=>config.units[+(i===39)])});
  assert.equal(new Set(many.units.map(u=>u.cell)).size,40);
  assert.throws(()=>add(many,'ghoul','blue','H1'));
});

test('pause orders survive a save at a rewound position and can branch without changing the source',()=>{
  const s=setup({cell:'B4',range:1,stance:'hold',maxHp:50},{cell:'N4',range:1,maxHp:7});
  const run=S.start(s);
  run.issue({type:'move',slot:0,cell:'G4'});
  run.next();
  assert.notEqual(run.battle.units[0].cell,'B4');
  run.next();
  run.issue({type:'stance',slot:1,stance:'rush'});
  run.next();
  run.issue({type:'focus',slot:0,target:1});
  run.finish();
  const reference=result(run);
  assert.equal(reference.winner,'red');
  const length=run.limit;
  run.seek(1);
  assert.equal(run.battle.steps,1);
  assert.equal(run.limit,length);
  const file=copy(S.pack(s,run));
  assert.equal(file.progress.step,1);
  assert.equal(file.progress.orders.length,3);
  const clone=S.open(file).run;
  assert.deepEqual(result(clone),result(run));
  assert.throws(()=>clone.issue({type:'move',slot:0,cell:'N4'}));
  assert.equal(clone.limit,length);
  clone.finish();
  assert.deepEqual(result(clone),reference);
  clone.seek(1);
  clone.issue({type:'stop',slot:0});
  assert.equal(clone.limit,1);
  assert.ok(clone.orders.every(o=>o.step<=1));
  clone.finish();
  assert.equal(clone.battle.winner,'draw');
  run.finish();
  assert.deepEqual(result(run),reference);
});

test('malformed boards and replay commands are rejected, without trusting supplied scores or positions',()=>{
  const layout=setup();
  const file=copy(S.pack(layout));
  assert.equal(file.format,'coc7e-arena-sandbox');
  for (const change of [
    {version:2},{seed:'1'},{mode:'other'},{walls:['D4','D4']},{cover:['P1']},{walls:['C1'],cover:['C1']},
    {tactics:{red:'__proto__',blue:'closest'}},{units:null},{units:[...file.units,file.units[0]]},
    {progress:{step:2,limit:1,orders:[]}}, {progress:{step:90001,limit:90001,orders:[]}},
    {progress:{step:0,limit:1,orders:[{type:'move',step:2,slot:0,cell:'B5'}]}},
    {progress:{step:0,limit:1,orders:[{type:'focus',step:0,slot:0,target:0}]}},
    {progress:{step:0,limit:1,orders:[{type:'move',step:0,slot:0,cell:'E5'}]}},
    {progress:{step:0,limit:1,orders:[{type:'stance',step:0,slot:2,stance:'rush'}]}},
    {progress:{step:0,limit:1,orders:[{type:'bad',step:0,slot:0}]}},
  ]) assert.throws(()=>S.open({...file,...change}));
  const run=S.start(layout);
  run.finish();
  const saved=copy(S.pack(layout,run));
  assert.ok(!saved.progress.events);
  const loaded=S.open({...saved,score:99,winner:'blue'}).run;
  assert.deepEqual(result(loaded),result(run));
  saved.progress.limit++;
  assert.throws(()=>S.open(saved));
});

test('all built-in fights finish deterministically with legal placements at every step',()=>{
  for(const {id} of S.maps.filter(m=>m.id!=='empty')) for(const seed of [0,19,1928,0xffffffff]) {
    const map=S.make(id,seed), live=S.start(map), fast=S.start(map);
    while(!live.battle.winner) {
      const event=live.next();
      const cells=live.battle.units.filter(m=>m.alive).map(m=>m.cell);
      assert.equal(cells.length,new Set(cells).size);
      assert.ok(cells.every(cell=>!map.walls.includes(cell)));
      assert.ok(live.battle.round<=S.rounds);
      if (event.kind==='attack') {
        assert.ok(event.distance<=map.units[event.actor].range);
        assert.ok(S.los(map,event.from,event.to));
      }
    }
    fast.finish();
    assert.deepEqual(result(fast),result(live));
    assert.deepEqual(result(S.open(copy(S.pack(map,fast))).run),result(live));
  }
});

test('batch sampling matches full games from consecutive seeds, including 32-bit wraparound',()=>{
  for (const {id} of S.maps.slice(0,3)) {
    const map=S.make(id,0xfffffffa);
    const source=copy(map);
    const sampler=S.analysis(map);
    const expected={total:0,red:0,blue:0,draw:0,rounds:0,steps:0,examples:{}};
    for (let i=0;i<20;i++) {
      const seed=(map.seed+i)>>>0;
      const live=S.start({...map,seed});
      live.finish();
      const b=live.battle;
      expected.examples[b.winner]??=seed;
      expected.total++;
      expected[b.winner]++;
      expected.rounds+=b.round;
      expected.steps+=b.steps;
      sampler.next();
      assert.deepEqual(copy(sampler.results),expected);
    }
    assert.deepEqual(copy(map),source);
  }
  assert.throws(()=>S.analysis(S.make('empty')));
});

test('a stationary unit re-evaluates its path when a blocker moves, dies or an order changes',()=>{
  const base=add(setup({cell:'A1',range:1,stance:'advance'},{cell:'E1',dex:60,range:6}),'ghoul','red','B1');
  base.walls=['A2','B2','C2','D2','E2'];
  base.units[2]={...base.units[2],dex:50,stance:'hold'};
  const r=S.start(base);
  assert.equal(r.next().kind,'wait');
  r.issue({type:'move',slot:2,cell:'C1'});
  r.next();
  const moved=r.next();
  assert.equal(moved.kind,'move');
  const turn=r.next();
  assert.equal(turn.actor,0);
  assert.equal(turn.kind,'move');
  assert.equal(turn.to,'B1');
  const dead=copy(base);
  dead.units[1]={...dead.units[1],skill:99,weapon:{name:'试验',damage:'20'}};
  dead.units[2]={...dead.units[2],maxHp:1};
  const second=S.start(dead);
  assert.equal(second.next().kind,'wait');
  assert.equal(second.next().killed,true);
  assert.equal(second.next().kind,'move');
  const orders=S.start(base);
  assert.equal(orders.next().kind,'wait');
  orders.issue({type:'stance',slot:0,stance:'hold'});
  orders.issue({type:'move',slot:2,cell:'C1'});
  orders.next();
  orders.next();
  assert.equal(orders.next().kind,'wait');
  orders.issue({type:'move',slot:0,cell:'B1'});
  orders.next();
  orders.next();
  assert.equal(orders.next().to,'B1');
});

test('idle defenders skip repeated range scans and react to an enemy moving into range',()=>{
  const layout=setup({range:1},{range:1,stride:3});
  const run=S.start(layout);
  let checks=0;
  Object.defineProperty(run.battle.units[0],'range',{get(){checks++;return 1;}});
  for (let i=0;i<4;i++) assert.equal(run.next().kind,'wait');
  assert.equal(checks,1);
  run.issue({type:'move',slot:1,cell:'B5'});
  assert.equal(run.next().kind,'wait');
  assert.equal(run.next().to,'B5');
  assert.equal(run.next().kind,'attack');
  const turn=run.next();
  assert.equal(turn.actor,0);
  assert.equal(turn.kind,'attack');
  assert.equal(turn.distance,1);
  assert.deepEqual(result(S.open(copy(S.pack(layout,run))).run),result(run));
});

test('the documented save at step nine offers two reproducible outcomes',()=>{
  const file=JSON.parse(readFileSync(new URL('../docs/sandbox-1928.json',import.meta.url),'utf8'));
  const {layout,run}=S.open(file);
  assert.deepEqual(copy(layout),copy(S.make('signal',1928)));
  assert.equal(run.battle.steps,9);
  assert.equal(run.battle.units[3].cell,'H2');
  assert.equal(run.finish(),'red');
  assert.equal(run.battle.steps,27);
  assert.equal(run.battle.round,4);
  run.seek(9);
  run.issue({type:'move',slot:3,cell:'H5'});
  assert.equal(run.finish(),'blue');
  assert.deepEqual(copy(run.battle.score),{red:4,blue:6});
  assert.equal(run.battle.round,5);
  assert.equal(run.battle.steps,33);
});

test('the 40-unit workload is a playable full roster and uses the same mixed fixture as the benchmark',()=>{
  const file=JSON.parse(readFileSync(new URL('../docs/sandbox-40.json',import.meta.url),'utf8'));
  const units=Array.from({length:40},(_,i)=>({...presets[i%presets.length],team:i<20?'red':'blue'}));
  const {layout,run}=S.open(file);
  assert.equal(run,null);
  assert.deepEqual(copy(layout),copy(S.adopt({units,seed:1928})));
  const game=S.start(layout);
  assert.equal(game.finish(),'red');
  assert.equal(game.battle.round,7);
  assert.equal(game.battle.steps,155);
});
