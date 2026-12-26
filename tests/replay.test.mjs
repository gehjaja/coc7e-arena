import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = id => html.split(`<script id="${id}">`)[1]?.split('</script>')[0] ?? '';
const { Arena, Replay } = runInNewContext(
  script('arena-engine') + '\n' + script('replay-engine') + '\n({Arena,Replay:typeof Replay !== "undefined" ? Replay : null})'
);
const copy = obj => JSON.parse(JSON.stringify(obj));

function unit(team, name, dex, extra = {}) {
  return {team,name,icon:'◇',dex,skill:91,special:'none',maxHp:23,maxSan:null,armor:2,db:'+1D4',
    weapon:{name:'试验短剑',damage:'1D6+DB',impale:'√',attacks:'1(2)'},...extra};
}
function setup(seed = 0) {
  return {format:'coc7e-arena',version:1,name:'夜航',seed,distance:'mid',
    tactics:{red:'random',blue:'weakest'},
    units:[unit('red','安娜',80),unit('blue','守卫',65),unit('blue','守卫',60,{armor:4}),
      unit('red','伯恩',55,{special:'cultist',maxSan:4})]};
}
function resolve(config) {
  const game = Arena.createBattle(Arena.prepare(config),config.seed);
  while (!game.winner) game.next();
  return game;
}

test('only a completed battle can be packed, keeping seed zero and snapshotting initial values', () => {
  assert.ok(Replay,'The portable record API should be available without the UI');
  const config = setup(), live = Arena.createBattle(Arena.prepare(config),0);
  assert.throws(()=>Replay.capture(config,live),/结束/);
  while (!live.winner) live.next();
  const saved = Replay.capture(config, live);
  assert.equal(saved.format,'coc7e-arena-replay');
  assert.equal(saved.setup.seed,0);
  assert.equal(saved.draws,null);
  assert.equal(saved.result.steps,live.steps);
  config.units.pop();
  config.units[0].weapon.name = '改名';
  assert.equal(saved.setup.units.length,4);
  assert.equal(saved.setup.units[0].weapon.name,'试验短剑');
  const restored = Replay.read(copy(saved));
  assert.deepEqual(copy(restored),copy(saved));
  const played = Replay.start(restored);
  while (!played.winner) played.next();
  assert.deepEqual(played.stats,live.stats);
  assert.deepEqual(Array.from(played.units,u=>u.hp),Array.from(live.units,u=>u.hp));
});

test('a realtime export is lossless and cannot silently borrow fresh random values on import', () => {
  const config = setup(null);
  const game = resolve(config);
  const saved = Replay.capture(config,game);
  assert.equal(saved.setup.seed,null);
  assert.deepEqual(saved.draws,game.tape.map(r=>r * 4294967296));
  const restored = Replay.read(copy(saved));
  assert.deepEqual(Array.from(Replay.start(restored).tape),Array.from(game.tape));
  for (const edit of [
    r=>r.draws.pop(), r=>r.draws.push(0), r=>r.draws[0]=-1,
    r=>r.draws[0]=0.2, r=>r.draws[0]=4294967296, r=>r.draws=null,
    r=>r.setup.seed=0, r=>r.result.steps++, r=>r.result.rounds++
  ]) {
    const invalid = copy(saved);
    edit(invalid);
    assert.throws(()=>Replay.read(invalid),/回放|战局|投骰/);
  }
});

test('file import validates version, roster, outcome and commands before use', () => {
  const saved = Replay.simulate(setup(17));
  for (const edit of [
    r=>r.format='coc7e-arena', r=>r.version=2, r=>r.rules='other', r=>r.setup.units[0].maxHp=-1,
    r=>r.setup.units.forEach(u=>u.team='blue'), r=>r.result=null, r=>r.draws=[0],
    r=>r.result.winner='other', r=>r.orders=null, r=>r.orders=[{step:1,actor:1,target:2}],
    r=>r.orders=[{step:1,actor:0,target:3}], r=>r.orders=[{step:1,actor:0,target:45}],
    r=>r.orders=[{step:8000,actor:0,target:2}], r=>r.orders=Array(2).fill({step:1,actor:0,target:2})
  ]) {
    const invalid=copy(saved);
    edit(invalid);
    assert.throws(()=>Replay.read(invalid));
  }
});

test('the health chart and target picker describe the exact action and pre-hit HP, even on a kill', () => {
  const c=setup(1);
  c.units[0].weapon.damage='50';
  const result=Replay.simulate(c);
  const {frames,initial}=Replay.inspect(result);
  assert.equal(frames.length,result.result.steps);
  assert.equal(initial.red,46);
  assert.equal(initial.blue,46);
  assert.equal(frames[0].red,46);
  assert.equal(frames[0].blue,23);
  assert.equal(frames[0].killed,true);
  assert.equal(frames[0].amount,23);
  assert.equal(frames[0].step,1);
  assert.equal(frames[0].canChange,true);
  const first = Replay.targets(result,frames,1);
  assert.equal(first.length,2);
  assert.ok(first.every(u=>u.hp===23));
  assert.equal(frames[1].canChange,false);
  assert.equal(Replay.targets(result,frames,2).length,0);
  assert.equal(frames.at(-1).blue,0);
  assert.equal(frames.at(-1).red,46);
});

test('changing a hit consumes the same targeting draw, leaves the original intact and replays the new branch', () => {
  for (const seed of [0,42,12345,null]) {
    const saved = Replay.simulate(setup(seed),[],seed === null ? Array(20).fill(1073741824) : null);
    const {frames} = Replay.inspect(saved);
    const anchor = frames.find(f=>f.canChange && f.step>1);
    assert.ok(anchor);
    const target = Replay.targets(saved,frames,anchor.step).find(u=>u.slot!==anchor.target);
    const before = JSON.stringify(saved);
    const branch = Replay.branch(saved,anchor.step,target.slot);
    assert.equal(JSON.stringify(saved),before);
    assert.equal(branch.orders.length,1);
    const changed = Replay.inspect(branch).frames;
    assert.deepEqual(changed.slice(0,anchor.step-1),frames.slice(0,anchor.step-1));
    const at=changed[anchor.step-1];
    assert.equal(at.actor,anchor.actor);
    assert.equal(at.roll,anchor.roll);
    assert.equal(at.raw,anchor.raw);
    assert.equal(at.target,target.slot);
    assert.equal(at.directed,true);
    assert.deepEqual(copy(Replay.read(copy(branch))),copy(branch));
    assert.throws(()=>Replay.branch(saved,anchor.step,anchor.actor));
    assert.throws(()=>Replay.branch(saved,anchor.step,anchor.target));
    assert.throws(()=>Replay.branch(saved,0,target.slot));
  }
});

test('the target forecast applies armor to every bullet and caps damage at current HP', () => {
  const config=setup(null);
  config.units[0].weapon={name:'齐射',attacks:'全自动',damage:'4',ammo:50};
  config.units[1].armor=1;
  config.units[1].maxHp=5;
  config.units[2].armor=5;
  config.units.push(unit('blue','后卫',50,{armor:2}));
  const game=Replay.simulate(config,[],Array(3000).fill(0x60000000));
  const {frames}=Replay.inspect(game);
  assert.equal(frames[0].raw,8);
  assert.deepEqual(copy(frames[0].volley),[4,4]);
  const options=Replay.targets(game,frames,1);
  assert.deepEqual(copy(options),[
    {slot:1,hp:5,remaining:0},
    {slot:2,hp:23,remaining:23},
    {slot:4,hp:23,remaining:19}
  ]);
});

test('six single-decision challenges each have exactly one solution in the shipped weapon library', () => {
  const source = script('arena-challenges');
  assert.ok(source, 'The challenge deck should be part of the offline game');
  const native = JSON.parse(html.match(/const DRIVE_NATIVE_WEAPONS = (\[.*?\]);/s)[1]);
  const {build,won} = runInNewContext(source+'\nChallenges',{Arena});
  const missions = build(Arena.presets(native));
  assert.equal(missions.length,6);
  assert.equal(new Set(missions.map(m=>m.id)).size,6);
  let allChoices = 0;
  for(const mission of missions) {
    const game=Replay.simulate(mission.setup);
    assert.equal(game.result.winner,'blue',mission.id);
    const {frames}=Replay.inspect(game);
    let options=0, solutions=0, otherVictories=0;
    for(const f of frames) {
      if (game.setup.units[f.actor].team!=='red') continue;
      for(const {slot,remaining} of Replay.targets(game,frames,f.step)) {
        if(slot===f.target) {
          assert.equal(remaining,f.remaining);
          continue;
        }
        const next=Replay.branch(game,f.step,slot);
        assert.equal(remaining,Replay.inspect(next).frames[f.step-1].remaining,mission.id);
        options++;
        if (won(mission,next)) solutions++;
        else if(next.result.winner==='red') otherVictories++;
      }
    }
    assert.ok(options>=3,mission.id);
    allChoices += options;
    assert.equal(solutions,1,mission.id);
    if (mission.protect != null) assert.ok(otherVictories>=1,mission.id);
  }
  assert.equal(allChoices,41);
});

test('a later change retains earlier orders, going back to an earlier action discards future orders', () => {
  const config=setup(77);
  config.units.forEach(u=>u.maxHp=140);
  const first=Replay.simulate(config);
  const redirect=(source,after=0)=>{
    const {frames}=Replay.inspect(source);
    const hit=frames.find(f=>f.canChange && f.step>after);
    const other=Replay.targets(source,frames,hit.step).find(t=>t.slot!==hit.target);
    return Replay.branch(source,hit.step,other.slot);
  };
  const second=redirect(first), third=redirect(second,second.orders[0].step);
  assert.equal(third.orders.length,2);
  assert.deepEqual(third.orders[0],second.orders[0]);
  assert.deepEqual(copy(Replay.read(copy(third))),copy(third));
  const reverted=redirect(third);
  assert.equal(reverted.orders.length,0);
  assert.deepEqual(copy(reverted),copy(first));
});

test('sanity loss, misses and non-attack actions do not allow manual targeting', () => {
  const config=setup(123);
  config.units[0].special='cultist';
  config.units[0].maxSan=1;
  config.units[1].weapon.ammo=1;
  const report=Replay.simulate(config);
  const {frames}=Replay.inspect(report);
  assert.ok(frames.some(f=>f.madness));
  assert.ok(frames.some(f=>f.kind==='reload'));
  for(const f of frames.filter(f=>f.actor===0 || f.kind!=='attack' || ['miss','malfunction','fumble'].includes(f.grade))) {
    assert.equal(f.canChange,false);
    assert.throws(()=>Replay.branch(report,f.step,2));
  }
});

test('same initial tape may finish sooner or require additional rolls, and its saved branch still plays exactly', () => {
  const c=setup(null);
  c.units[0].weapon = {name:'光束',damage:'15',attacks:'1'};
  c.units[1].maxHp=8;
  c.units[2].maxHp=300;
  const original=Replay.simulate(c,[],Array(1000).fill(1073741824));
  const branch=Replay.branch(original,1,2);
  assert.notEqual(original.draws.length,branch.draws.length);
  assert.deepEqual(copy(Replay.read(copy(branch))),copy(branch));
  assert.deepEqual(copy(Replay.read(copy(original))),copy(original));
});

test('custom CoC 7e rules persist losslessly through Replay capture, read, inspect and Pulp HP forecasts', () => {
  for (const seed of [33, null]) {
    const c = {
      ...setup(seed),
      rules: { redDice: 1, blueDice: -1, dodge: true, majorWoundStun: true, pulpHp: true }
    };
    const saved = Replay.simulate(c);
    assert.deepEqual(copy(saved.setup.rules), c.rules);
    const restored = Replay.read(copy(saved));
    assert.deepEqual(copy(restored), copy(saved));
    const {initial, frames} = Replay.inspect(restored);
    assert.equal(initial.red, 92);
    assert.equal(initial.blue, 92);
    const hit = frames.find(f => f.canChange);
    if (hit) {
      const options = Replay.targets(restored, frames, hit.step);
      assert.ok(options.every(o => o.hp <= 46 && o.hp > 0));
    }
  }
});

test('dodge follows the new target and a redirected shot may be evaded or redirected again', () => {
  for (const seed of [null,17]) {
    const config = setup(seed);
    config.rules = {dodge:true};
    config.units[0] = unit('red','哨兵',998,{skill:90,weapon:{name:'步枪',damage:'8'}});
    config.units[1].dex = 1;
    config.units[2].dex = 200;
    config.units.pop();
    config.tactics.red = 'lightest';
    // An attack with a shared percentile roll faces either 1% or 95% dodge.
    const example = n => Replay.simulate({...config,seed:n},[],n===null ? Array(300).fill(0x66666666) : null);
    let movie = example(seed);
    if (seed !== null) {
      for (let i=0;i<50;i++) {
        const probe=example(i), step=Replay.inspect(probe).frames[0];
        if (step.canChange && !step.dodged && step.grade==='regular') { movie=probe; break; }
      }
    }
    const frames = Replay.inspect(movie).frames;
    const first = frames[0];
    assert.equal(first.target,1);
    assert.equal(first.canChange,true);
    assert.equal(first.dodged,false);
    const faster = Replay.targets(movie,frames,1).find(t=>t.slot===2);
    assert.equal(faster.remaining,faster.hp);
    assert.equal(faster.dodged,true);
    const changed = Replay.branch(movie,1,2);
    const evaded = Replay.inspect(changed).frames[0];
    assert.equal(evaded.roll,first.roll);
    assert.equal(evaded.dodged,true);
    assert.equal(evaded.canChange,true);
    assert.deepEqual(copy(Replay.read(copy(changed))),copy(changed));
    const restored=Replay.branch(changed,1,1);
    assert.equal(Replay.inspect(restored).frames[0].amount,first.amount);
    assert.deepEqual(copy(restored.orders),[]);
  }
});

test('every dodge forecast matches the redirected hit, including stun, suppression and volleys', () => {
  let checks=0, evaded=0, statuses=0;
  for (let seed=0;seed<50;seed++) {
    const c=setup(seed);
    c.rules={dodge:true, majorWoundStun:true, redDice:1, blueDice:-1, pulpHp:true};
    c.units[0].weapon={name:'速射', damage:'1D8+眩晕',attacks:'全自动',ammo:100};
    c.units[1].special='shoggoth';
    c.units[3].special='none';
    const movie=Replay.simulate(c);
    const {frames}=Replay.inspect(movie);
    for (const f of frames) {
      if (f.stunned || f.woundStunned || f.suppressed) statuses++;
      if (!f.canChange) continue;
      for (const option of Replay.targets(movie,frames,f.step)) {
        const hit = option.slot===f.target ? f : Replay.inspect(Replay.branch(movie,f.step,option.slot)).frames[f.step-1];
        assert.equal(option.remaining,hit.dodged ? option.hp : hit.remaining,`${seed} at ${f.step}`);
        assert.equal(!!option.dodged,hit.dodged);
        if (hit.dodged) evaded++;
        checks++;
      }
    }
  }
  assert.ok(checks>200 && statuses>20 && evaded>20);
});

test('wounded entrants keep the maximum HP and carry current HP through replay, targeting and reset', () => {
  for (const pulpHp of [false,true]) {
    const c = setup(1);
    c.units[1].startHp = 4;
    c.units[2].startHp = 7;
    c.rules = {pulpHp};
    const k = pulpHp ? 2 : 1;
    const plan = Arena.prepare(Arena.readSetup(c));
    const [a,b] = Arena.readyUnits(plan);
    assert.equal(b.hp,4*k);
    assert.equal(b.maxHp,23*k);
    assert.equal(a.hp,a.maxHp);
    const film = Replay.simulate(c);
    const restored = Replay.read(copy(film));
    const {initial,frames} = Replay.inspect(restored);
    assert.equal(initial.blue,11*k);
    const candidates = Replay.targets(restored,frames,1);
    assert.deepEqual(Array.from(candidates,t=>t.hp),[4*k,7*k]);
    assert.equal(Arena.readyUnits(plan)[1].hp,4*k);
    for (const bad of [0,-1,null,1.4,'4',24]) {
      c.units[1].startHp=bad;
      assert.throws(()=>Arena.readSetup(c));
    }
  }
});
