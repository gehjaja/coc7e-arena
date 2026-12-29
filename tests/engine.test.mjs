import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Run the exact inline code shipped to browsers. No build step or second ruleset.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = html.match(/<script id="arena-engine">([\s\S]*?)<\/script>/)?.[1];
const engine = source && runInNewContext(source + '\nArena');
const weapons = JSON.parse(html.match(/const DRIVE_NATIVE_WEAPONS = (\[.*?\]);/s)[1]);

test('resolve tabletop checks and malfunction boundaries without a DOM', () => {
  assert.ok(engine, 'Battle logic must run independently of animation and audio');
  for (const [skill, dice, malf, grade] of [
    [60,1,100,'critical'], [60,12,100,'extreme'], [60,13,100,'hard'],
    [60,30,100,'hard'], [60,31,100,'regular'], [60,60,100,'regular'],
    [60,61,100,'miss'], [60,97,98,'miss'], [60,98,98,'miss'], [60,99,98,'malfunction'],
    [98,99,98,'malfunction'], [99,99,99,'regular'], [49,96,null,'fumble'], [50,96,null,'miss'],
    [50,100,100,'fumble']
  ]) assert.equal(engine.check(skill, dice, malf), grade, JSON.stringify([skill,dice,malf]));
});

test('signed dice, half DB, full-width text and invalid expressions', () => {
  const { damage, dice } = engine;
  assert.equal(dice('1D6-1D4').min, -3);
  assert.equal(dice('1D6-1D4').max, 5);
  assert.equal(damage('1D6+半DB', '+1D4').max, 8);
  assert.equal(damage('1Ｄ６＋[DB]/2', '-3').max, 5);
  assert.equal(damage('1D3+DB', '+2').roll(() => 0).total, 3);
  assert.equal(damage('1D3+[DB]', '-5').roll(() => 0.9).total, 0);
  assert.equal(damage('1D3-5+DB', '+4').max, 2);
  for (const bad of ['d6d4', '1D0', '3D6+', '0d8', '2**4', '100D6+100D6', '1e3', '1D99999', '9007199254740992']) {
    assert.equal(dice(bad), null, bad);
  }
  for (const bad of ['1D3+DB+DB', 'oops', 'DB+oops', '3D6++DB']) assert.equal(damage(bad,'0'), null, bad);
});

test('range tiers distinguish /2 in half DB and blast radii from falloff', () => {
  const spec = (damage, dist, dmg_expr) => engine.damageSpec({damage, dmg_expr},dist);
  assert.equal(spec('4D6/2D6/1D6', 'mid', '4D6').expr,'2D6');
  assert.equal(spec('4D6/1D6', 'far').expr,'1D6');
  assert.equal(spec('2D6+DB/1D6/1D3','near').expr,'2D6+DB');
  assert.equal(spec('2D6+[DB]/2D6/1D3','mid').expr,'2D6');
  assert.equal(spec('1D6+[DB]/2/1D3/1', 'mid').expr,'1D3');
  assert.equal(spec('3D10/2码', 'far','3D10').expr,'3D10');
  assert.equal(spec('2D8+眩晕','near').expr,'2D8');
  assert.equal(spec('眩晕','near').hasStun,true);
  assert.equal(spec('燃烧','near').expr,'0');
  assert.equal(spec('1D6+燃烧','near','1D6').hasBurn,true);
});

test('all 104 built-in weapons retain usable damage in each range', () => {
  assert.equal(weapons.length,104);
  for (const w of weapons) {
    for (const dist of ['near','mid','far']) {
      const spec = engine.damageSpec(w, dist);
      const attack = engine.damage(spec.expr, '0');
      assert.ok(attack && (attack.max > 0 || spec.hasStun || spec.hasBurn), w.name + dist);
    }
  }
});

function fighter(team, options = {}) {
  const {weapon, ...rest} = options;
  return {
    name: team, team, icon: 'SVG:INVESTIGATOR', maxHp: 40, maxSan: null,
    skill: 90, armor: 0, dex: team === 'red' ? 85 : 50, db:'0', special:'none',
    weapon: { name: '重击', damage: '1D6', attacks: '1', impale: '×', ...weapon }, ...rest
  };
}
const makePlan = (red = {}, blue = {}, extra = [], tactics = {}) => engine.prepare({
  units: [fighter('red',red), fighter('blue',blue), ...extra], distance:'near',
  tactics: {red:'random', blue:'random', ...tactics}
});
function run(plan, seed, detailed = true) {
  const game = engine.createBattle(plan, seed, detailed);
  const events = [];
  while (!game.winner && events.length < 10000) {
    const event = game.next();
    events.push([game.round, event.actor.name, event.target?.name, event.grade, event.roll, event.amount, event.kind]);
  }
  assert.ok(game.winner,'Every match must finish');
  assert.equal(game.next(),null);
  return {events, winner:game.winner, stats:game.stats, hp:game.units.map(u=>u.hp)};
}

test('seed zero reproduces the whole fight even with unrelated random calls and no rendering', () => {
  const plan = makePlan({ weapon:weapons[65] }, { dex:85, special:'shoggoth', maxHp:90 });
  const first = run(plan,0);
  for (let i = 0; i < 500; ++i) Math.random();
  assert.deepEqual(run(plan,0,false),first);
  assert.notDeepEqual(run(plan,1).events,first.events);
  assert.deepEqual(run(plan,0),first);
});

test('damage and MVP credit exclude overkill', () => {
  const plan = makePlan({ weapon:{ damage:'100' }, skill:99 }, {armor:2,maxHp:5});
  const game = engine.createBattle(plan,1);
  const event = game.next();
  assert.equal(event.amount,5);
  assert.equal(game.units[0].totalDamageDealt,5);
  assert.equal(game.units[1].hp,0);
  assert.equal(game.stats.kills,1);
  assert.equal(game.winner,'red');
});

test('a one-shot every two rounds weapon finishes reloading during its cooldown', () => {
  const plan = makePlan({weapon:{damage:'1',ammo:'1',attacks:'1/2'}}, {maxHp:200});
  const events = run(plan,17).events.filter(e => e[1] === 'red');
  assert.deepEqual(events.slice(0,3).map(e => [e[0],e[6]]),[[1,'attack'],[2,'reload'],[3,'attack']]);
});

test('a burst spends available ammunition only, then reloads', () => {
  const plan = makePlan({weapon:{damage:'1',ammo:'2',attacks:'1(3)'}});
  const game = engine.createBattle(plan,17);
  assert.equal(game.next().actor.ammo,1);
  assert.equal(game.next().actor.ammo,0);
  assert.equal(game.next().actor.team,'blue');
  const reload = game.next();
  assert.equal(reload.kind,'reload');
  assert.equal(reload.actor.ammo,2);
});

test('automatic fire resolves armor per bullet, counts actual impales and honors last partial volley', () => {
  const plan = makePlan({skill:99,weapon:{damage:'6',ammo:'7',attacks:'全自动',impale:'√'}},{armor:5,maxHp:300});
  const starts = Array.from({length:500},(_,seed)=>engine.createBattle(plan,seed).next());
  const regular = starts.find(e=>e.grade==='regular');
  const crit = starts.find(e=>e.grade==='critical');
  assert.equal(regular.hits,2);
  assert.equal(regular.amount,2);
  assert.equal(crit.hits,5);
  assert.equal(crit.impales,3);
  assert.equal(crit.amount,23);
  const game = engine.createBattle(plan,17);
  game.next(); game.next();
  const volley = game.next();
  assert.equal(volley.spent,2);
  assert.equal(volley.actor.ammo,0);
});

test('target choices use current health, dexterity or armor, with no allies in the pool', () => {
  const extra = [fighter('blue',{name:'weak',dex:20,armor:3,maxHp:5}),
    fighter('blue',{name:'fast',dex:81,armor:4,maxHp:80}),fighter('red',{name:'ally',maxHp:1,dex:10})];
  for (const [choice, target] of [['weakest','weak'],['fastest','fast'],['lightest','blue']]) {
    const plan = makePlan({}, {}, extra, {red:choice});
    for (let seed=0; seed<20; seed++) assert.equal(engine.createBattle(plan,seed).next().target.name,target);
  }
});

test('equal DEX initiative actually follows the displayed queue and varies with the seed', () => {
  const plan = makePlan({}, {dex:85});
  const first = new Set();
  for(let seed=0; seed<20; seed++) {
    const game = engine.createBattle(plan,seed);
    const a = game.next();
    first.add(a.actor.team);
    assert.equal(a.actor,game.order[0]);
    assert.equal(game.next().actor,game.order[1]);
  }
  assert.equal(first.size,2);
});

test('a stalemate is a draw after 100 complete rounds', () => {
  const durable = {maxHp:9999,armor:999};
  const result = run(makePlan(durable,durable),123);
  assert.equal(result.winner,'draw');
  assert.equal(result.events.length,200);
  assert.equal(result.events.at(-1)[0],100);
});

test('burn ignores armor, credits the caster and can end combat before the target attacks', () => {
  const plan = makePlan({skill:99,weapon:{damage:'燃烧'}},{armor:50,maxHp:1});
  const game = engine.createBattle(plan,1);
  const attack = game.next();
  assert.equal(attack.target.burnTurns,2);
  const burn = game.next();
  assert.equal(burn.kind,'burn');
  assert.equal(burn.amount,1);
  assert.equal(game.winner,'red');
  assert.equal(attack.actor.totalDamageDealt,1);
});

test('curses with exhausted SAN allow friendly fire, with no enemy damage credit', () => {
  const plan = makePlan({maxSan:1, special:'cultist',skill:99,weapon:{damage:'6'}}, {}, [fighter('red',{name:'ally',dex:20})]);
  const event = Array.from({length:30},(_,s)=>engine.createBattle(plan,s).next())
    .find(e=>e.target.name==='ally' && e.amount>0);
  assert.ok(event);
  assert.equal(event.actor.insane,true);
  assert.equal(event.actor.san,0);
  assert.equal(event.actor.totalDamageDealt,0);
});

test('a jam interrupts a burst and takes a full turn, a misfire allows the next turn', () => {
  for(const [name,kind] of [['泵动霰弹枪','unjam'],['左轮手枪','attack']]) {
    const plan = makePlan({weapon:{name,malfunction:2,attacks:'1(3)',ammo:5}});
    const game = engine.createBattle(plan,1);
    assert.equal(game.next().grade,'malfunction');
    assert.equal(game.next().actor.team,'blue');
    assert.equal(game.next().kind,kind);
  }
});


function lineup() {
  return {
    format:'coc7e-arena', version:1, name:'测试阵容', seed:0, distance:'mid',
    tactics:{red:'weakest', blue:'random'},
    units:[fighter('red',{weapon:weapons[59]}), fighter('blue',{weapon:{name:'灵击',damage:'3D3+[DB]/2',ammo:5}})]
  };
}
test('valid exports can reproduce custom weapons without live unit state or another library', () => {
  const data = lineup();
  Object.assign(data.units[0], {hp:1, alive:false, id:'override', insane:true});
  const restored = engine.readSetup(JSON.parse(JSON.stringify(data)));
  assert.equal(restored.seed,0);
  assert.equal(restored.units[0].weapon.damage,'4D6/2D6/1D6');
  assert.equal(restored.units[1].weapon.name,'灵击');
  assert.equal('hp' in restored.units[0],false);
  assert.equal('id' in restored.units[0],false);
  assert.deepEqual(run(engine.prepare(restored),0),run(engine.prepare(lineup()),0));
});

test('malformed setups are rejected before replacing an existing lineup', () => {
  for(const patch of [
    {format:'weapons'}, {version:3}, {name:'  '}, {seed:-1}, {seed:'42'}, {seed:4294967296},
    {distance:'__proto__'}, {units:[]}, {units:[{}]}, {tactics:{red:'x',blue:'random'}}
  ]) assert.throws(()=>engine.readSetup({...lineup(),...patch}),/阵容|种子|单位|武器/);
  for(const patch of [
    {icon:{}}, {name:'   '}, {maxHp:0}, {maxSan:101}, {db:'1000D6'}, {team:'foo'}, {skill:100},
    {dex:10.5}, {armor:-1}, {special:'constructor'}, {weapon:null}
  ]) {
    const data = lineup();
    Object.assign(data.units[0],patch);
    assert.throws(()=>engine.readSetup(data),/阵容|单位|武器/);
  }
});

test('weapon validation accepts the original library, blocks malformed values and impossible tiers', () => {
  for (const item of weapons) {
    const loaded = engine.readWeapon(item);
    assert.equal(loaded.name,item.name);
    assert.equal(loaded.dmg_expr,item.dmg_expr);
    assert.ok(Object.isFrozen(loaded));
  }
  for (const patch of [
    {name:[]}, {impale:{}}, {damage:'1D6//2D6'}, {damage:'1d6/1d8/1d4/1d10'}, {damage:'invalid'},
    {damage:'1D3/2DX/1'}, {ammo:'9999999999'}, {malfunction:0}, {attacks:'1/0'}, {attacks:'1(0)'}
  ]) assert.throws(()=>engine.readWeapon({name:'weapon',damage:'1d4',...patch}), JSON.stringify(patch));
});

test('validated weapon snapshots can be shared, but external and frozen copies are checked on import',()=>{
  const input={name:'手枪',damage:'1D6',attacks:'1(3)'};
  const checked=engine.readWeapon(input);
  assert.notEqual(checked,input);
  assert.equal(engine.readWeapon(checked),checked);
  input.damage='bad';
  assert.equal(checked.damage,'1D6');
  assert.throws(()=>engine.readWeapon(input),/伤害/);
  assert.throws(()=>engine.readWeapon(Object.freeze({...checked,damage:'1D6/1D4/bad'})),/伤害/);
  assert.throws(()=>engine.readWeapon({...checked,meta:{value:1}}),/字段/);
});

test('compiled weapon data are read-only and follow range, damage bonus and unit special',()=>{
  const weapon=engine.readWeapon({name:'手枪',damage:'6+DB/4+DB/1+DB',attacks:'1(2)'});
  const first=engine.readUnit(fighter('red',{weapon,db:'+2'}),0);
  const plans=u=>engine.prepareDistances({units:[u],tactics:{}});
  const originals=plans(first);
  const repeated=plans({...first,name:'another'});
  const changed=plans({...first,db:'-1',special:'cultist'});
  for (const [index,distance] of engine.DISTANCES.entries()) {
    const a=originals[distance].profiles[0], b=repeated[distance].profiles[0], c=changed[distance].profiles[0];
    assert.notEqual(a,b);
    assert.equal(a.profile,b.profile);
    assert.equal(a.evaluator,b.evaluator);
    assert.ok(Object.isFrozen(a.profile) && Object.isFrozen(a.evaluator) && Object.isFrozen(a.spec));
    assert.equal(a.evaluator.max,[8,6,3][index]);
    assert.equal(c.evaluator.max,[5,3,0][index]);
    assert.equal(a.kind,'gunshot');
    assert.equal(c.kind,'magic');
  }
  const editable={...first,weapon:{...first.weapon}};
  assert.equal(plans(editable).near.profiles[0].evaluator.max,8);
  editable.weapon.damage='4';
  assert.equal(plans(editable).near.profiles[0].evaluator.max,4);
  assert.throws(()=>engine.readUnit({...first,db:'bad'},0),/伤害加值/);
});

test('three distance plans share unchanged weapons without applying pulp HP twice',()=>{
  const setup=lineup();
  setup.rules={pulpHp:true};
  let reads=0;
  setup.units[0].weapon={name:'测试',damage:'8/5/2',get attacks(){reads++;return '1';}};
  setup.units[1].weapon={name:'测试',damage:'1D4+DB/2',attacks:'1'};
  const batch=engine.analysis(setup,1928);
  assert.equal(reads,1);
  for (let i=0;i<3;i++) batch.next();
  for (const distance of engine.DISTANCES) {
    const plan=engine.prepare({...setup,distance});
    const g=engine.createBattle(plan,1928,false);
    while(!g.winner) g.next();
    assert.equal(batch.results[distance][g.winner],1);
    assert.equal(batch.results[distance].rounds,g.round);
    assert.deepEqual(Array.from(batch.results[distance].units,u=>u.damage),Array.from(g.units,u=>u.totalDamageDealt));
  }
});

test('analysis and live runs agree on results, seed wraparound and example replays at every range', () => {
  const config = lineup(), start = 4294967280;
  const lab = engine.analysis(config,start);
  for(let n=0; n<60; n++) lab.next();
  for(const distance of ['near','mid','far']) {
    const bucket = lab.results[distance], plan = engine.prepare({...config,distance});
    assert.equal(bucket.total,20);
    const counts = {red:0,blue:0,draw:0};
    let rounds=0, damage=0, survival=0;
    for (let i=0; i<20; i++) {
      const game = engine.createBattle(plan, (start+i) >>> 0);
      while (!game.winner) game.next();
      counts[game.winner]++;
      rounds += game.round;
      damage += game.units[0].totalDamageDealt;
      survival += Number(game.units[0].alive);
    }
    assert.equal(bucket.rounds,rounds);
    assert.equal(bucket.units[0].damage,damage);
    assert.equal(bucket.units[0].survived,survival);
    for (const [team,count] of Object.entries(counts)) {
      assert.equal(bucket[team],count);
      if(count) assert.equal(run(plan,bucket.examples[team]).winner,team);
    }
  }
  assert.equal(config.units[0].hp,undefined);
  assert.equal(config.distance,'mid');
});

test('every weapon can complete and replay at all distances without mutating its plan', () => {
  const light = JSON.parse(html.match(/const FALLBACK_WEAPONS = (\[.*?\]);/s)[1]);
  assert.equal(light.length, 19);
  for (const [i, weapon] of [...weapons, ...light].entries()) {
    for (const distance of engine.DISTANCES) {
      const label = `${weapon.name} (${distance})`;
      const setup = engine.readSetup({
        ...lineup(), distance,
        units: [fighter('red', {weapon, db:'+1D4', maxHp:80}), fighter('blue', {armor:1, maxHp:80})]
      });
      const plan = engine.prepare(setup), before = JSON.stringify(plan);
      const game = engine.createBattle(plan, i);
      let steps = 0;
      while (!game.winner) {
        const e = game.next();
        assert.ok(++steps <= 800, label); // 2 fighters × 100 rounds × (burn + up to 3 shots)
        assert.ok(e && e.round <= engine.MAX_ROUNDS, label);
        if (e.victim) assert.ok(Number.isInteger(e.amount) && e.amount >= 0, label);
        for (const u of game.units) {
          assert.ok(Number.isInteger(u.hp) && u.hp >= 0 && u.hp <= u.maxHp, label);
          assert.equal(u.alive, u.hp > 0, label);
          assert.ok(u.ammo === null || (Number.isInteger(u.ammo) && u.ammo >= 0 && u.ammo <= u.maxAmmo), label);
        }
      }
      const replay = run(plan,i,false);
      assert.equal(replay.winner,game.winner,label);
      assert.equal(replay.events.length,steps,label);
      assert.deepEqual(replay.stats,game.stats,label);
      assert.deepEqual(replay.hp,game.units.map(u=>u.hp),label);
      assert.equal(JSON.stringify(plan),before,label);
    }
  }
});

test('ammunition validation rejects invalid, negative or partial numbers and retains native formats', () => {
  for (const ammo of [-1,'0','-2','5.5','未知','14/0','0/12','1E4','9弹8','100001/6']) {
    assert.throws(()=>engine.readWeapon({name:'测试',damage:'1d4',ammo}),/装弹量/,String(ammo));
  }
  for (const [ammo, expected] of [
    ['——',null],['自动上弹',null], ['一次性',1], ['独立装弹',1], ['至少10',10],
    ['25次',25], ['20/30/32',32], ['１２',12], ['8 发',8], [1,1]
  ]) {
    const weapon = engine.readWeapon({name:'测试',damage:'1d4',ammo});
    assert.equal(makePlan({weapon}).profiles[0].maxAmmo,expected,String(ammo));
  }
});

test('combat details explain dice and volley damage without changing the random stream', () => {
  const die = engine.dice('3D6+1-1D4');
  const values = [0, .5, .99, 0];
  const result = die.roll(() => values.shift());
  assert.equal(result.total, 11);
  assert.equal(result.detail, '[1+4+6]+1-[1]');
  const plan = makePlan({skill:99,weapon:{damage:'2D6+1',ammo:'30',attacks:'全自动',impale:'√'}},{armor:4,maxHp:100});
  const seed = Array.from({length:1000},(_,i)=>i)
    .find(s=>engine.createBattle(plan,s,false).next().grade === 'critical');
  const event = engine.createBattle(plan,seed).next();
  assert.equal(event.volley.length,5);
  assert.equal(event.volley.reduce((n,v)=>n+v,0),event.raw);
  assert.equal(event.volley.reduce((n,v)=>n+Math.max(0,v-4),0),event.amount);
  assert.equal(engine.createBattle(plan,seed,false).next().volley,undefined);
  assert.deepEqual(run(plan,seed),run(plan,seed,false));
});

test('time-coupled RNG delivers uniform 1D100 rolls and supports exact tape replay in real-time mode', () => {
  const N = 50000;
  const counts = Array(100).fill(0);
  let sum = 0, prev = null, sumProd = 0, sumSq = 0;
  for (let i = 0; i < N; i++) {
    const r = engine.timeRandom();
    assert.ok(r >= 0 && r < 1);
    const face = 1 + Math.floor(r * 100);
    counts[face - 1]++;
    sum += face;
    const centered = face - 50.5;
    sumSq += centered * centered;
    if (prev !== null) sumProd += centered * prev;
    prev = centered;
  }
  const expected = N / 100;
  let chi2 = 0;
  for (const c of counts) {
    assert.ok(c > 0, 'Every d100 face must appear');
    chi2 += (c - expected) ** 2 / expected;
  }
  const mean = sum / N;
  const autocorr = sumProd / sumSq;
  assert.ok(mean > 49.5 && mean < 51.5, `mean=${mean}`);
  assert.ok(chi2 < 165, `chi2=${chi2}`);
  assert.ok(Math.abs(autocorr) < 0.03, `autocorr=${autocorr}`);

  const seeds = new Set(Array.from({length: 20}, () => engine.timeSeed()));
  assert.equal(seeds.size, 20);

  const plan = makePlan({ weapon: weapons[65] }, { dex: 85, special: 'shoggoth', maxHp: 90 });
  const live = engine.createBattle(plan, null);
  assert.equal(live.seed, null);
  assert.equal(live.mode, 'realtime');
  const events = [];
  while (!live.winner) {
    const e = live.next();
    events.push([live.round, e.actor.name, e.target?.name, e.grade, e.roll, e.amount, e.kind]);
  }
  assert.ok(live.tape.length > 0);

  const replayed = engine.createBattle(plan, null, true, live.tape);
  const replayEvents = [];
  while (!replayed.winner) {
    const e = replayed.next();
    replayEvents.push([replayed.round, e.actor.name, e.target?.name, e.grade, e.roll, e.amount, e.kind]);
  }
  assert.deepEqual(replayEvents, events);
  assert.equal(replayed.winner, live.winner);
  assert.deepEqual(replayed.stats, live.stats);

  const signatures = new Set();
  for (let i = 0; i < 6; i++) {
    const g = engine.createBattle(plan, null, false);
    const rolls = [];
    for (let k = 0; k < 5 && !g.winner; k++) rolls.push(g.next().roll);
    signatures.add(rolls.join(','));
  }
  assert.ok(signatures.size >= 5, `expected varied real-time battles, got ${signatures.size}`);
});

test('14 built-in presets and 3 new target tactics work across all distances', () => {
  const light = JSON.parse(html.match(/const FALLBACK_WEAPONS = (\[.*?\]);/s)[1]);
  const fullPresets = engine.presets(weapons, light);
  const fallbackPresets = engine.presets(light);
  assert.equal(fullPresets.length, 14);
  assert.equal(fallbackPresets.length, 14);
  assert.equal(new Set(fullPresets.map(p => p.key)).size, 14);
  for (const p of fullPresets) {
    for (const distance of engine.DISTANCES) {
      const unit = engine.readUnit({...p, team:'red'}, 0);
      const plan = engine.prepare({ units:[unit, fighter('blue', {maxHp:30})], distance, tactics:{red:'random', blue:'random'} });
      const res = run(plan, 11, false);
      assert.ok(['red','blue','draw'].includes(res.winner), p.key + distance);
    }
  }

  const extra = [
    fighter('blue', {name:'boss', maxHp:90, armor:1, dex:30, weapon:{damage:'1D4', attacks:'1'}}),
    fighter('blue', {name:'tank', maxHp:40, armor:12, dex:20, weapon:{damage:'1D4', attacks:'1'}}),
    fighter('blue', {name:'cannon', maxHp:15, armor:0, dex:40, weapon:{damage:'10D10', attacks:'1'}})
  ];
  for (const [tactic, target] of [['strongest','boss'], ['heaviest','tank'], ['deadliest','cannon']]) {
    const plan = makePlan({}, {maxHp:35, armor:2, dex:35, weapon:{damage:'1D4', attacks:'1'}}, extra, {red:tactic});
    for (let s = 0; s < 15; s++) assert.equal(engine.createBattle(plan, s).next().target.name, target, tactic);
  }
});

test('CoC 7e optional rules: bonus/penalty dice, dodge contest, major wound shock, and Pulp 2x HP', () => {
  // Bonus vs penalty dice statistically shifts hit rate and records tens candidates
  const baseUnit = {skill:50, weapon:{damage:'1', attacks:'1'}};
  let bonusHits = 0, penaltyHits = 0;
  for (let s = 0; s < 400; s++) {
    const gB = engine.createBattle(engine.prepare({units:[fighter('red', baseUnit), fighter('blue', {maxHp:50})], distance:'near', tactics:{red:'random', blue:'random'}, rules:{redDice:2}}), s);
    const eB = gB.next();
    assert.equal(eB.rollDice.length, 3);
    assert.equal(eB.roll, Math.min(...eB.rollDice));
    if (!['miss','fumble','malfunction'].includes(eB.grade)) bonusHits++;

    const gP = engine.createBattle(engine.prepare({units:[fighter('red', baseUnit), fighter('blue', {maxHp:50})], distance:'near', tactics:{red:'random', blue:'random'}, rules:{redDice:-2}}), s);
    const eP = gP.next();
    assert.equal(eP.rollDice.length, 3);
    assert.equal(eP.roll, Math.max(...eP.rollDice));
    if (!['miss','fumble','malfunction'].includes(eP.grade)) penaltyHits++;
  }
  assert.ok(bonusHits > penaltyHits + 120, `bonusHits=${bonusHits}, penaltyHits=${penaltyHits}`);

  // Dodge contest lets agile defenders avoid hits
  const dodgePlan = engine.prepare({
    units:[fighter('red', {skill:80, dex:90, weapon:{damage:'10', attacks:'1'}}), fighter('blue', {dex:160, maxHp:50})],
    distance:'near', tactics:{red:'random', blue:'random'}, rules:{dodge:true}
  });
  let dodgedCount = 0;
  for (let s = 0; s < 80; s++) {
    const g = engine.createBattle(dodgePlan, s);
    const e = g.next();
    if (e.dodged) {
      dodgedCount++;
      assert.equal(e.amount, undefined);
      assert.equal(g.units[1].hp, 50);
      assert.equal(e.canChange, undefined);
    }
  }
  assert.ok(dodgedCount >= 10, `expected dodges, got ${dodgedCount}`);

  // Major wound shock stuns on CON check failure
  const shockPlan = engine.prepare({
    units:[fighter('red', {skill:95, dex:90, weapon:{damage:'12', attacks:'1'}}), fighter('blue', {dex:40, maxHp:20})],
    distance:'near', tactics:{red:'random', blue:'random'}, rules:{majorWoundStun:true}
  });
  let shockCount = 0;
  for (let s = 0; s < 80; s++) {
    const g = engine.createBattle(shockPlan, s);
    const e = g.next();
    if (e.woundStunned) {
      shockCount++;
      assert.equal(g.next().kind, 'stunned');
    }
  }
  assert.ok(shockCount >= 10, `expected major wound stuns, got ${shockCount}`);

  // Pulp 2x HP doubles unit HP without mutating source setup, and readSetup validates rules
  const pulpSetup = engine.readSetup({...lineup(), rules:{pulpHp:true, redDice:1, dodge:true}});
  assert.deepEqual(JSON.parse(JSON.stringify(pulpSetup.rules)), {redDice:1, blueDice:0, dodge:true, majorWoundStun:false, pulpHp:true});
  const pulpGame = engine.createBattle(engine.prepare(pulpSetup), 5);
  assert.equal(pulpGame.units[0].maxHp, pulpSetup.units[0].maxHp * 2);
  assert.equal(engine.readSetup({...lineup(), rules:{redDice:0, blueDice:0, dodge:false, majorWoundStun:false, pulpHp:false}}).rules, undefined);
  for (const badRules of [{redDice:3}, {blueDice:-3}, {dodge:'yes'}, {pulpHp:1}, 'bad']) {
    assert.throws(() => engine.readSetup({...lineup(), rules:badRules}), /规则/);
  }
});

test('priority scoring evaluates each candidate once and preserves the order of all ties', () => {
  let reads=0;
  const candidates=Object.freeze([9,4,4,8,2,6,2].map((hp,i)=>Object.freeze({
    id:i, get hp() { reads++; return hp; }
  })));
  const best=engine.priorityTargets(candidates,'weakest');
  assert.equal(reads,candidates.length);
  assert.deepEqual(Array.from(best,u=>u.id),[4,6]);
  assert.deepEqual(Array.from(engine.priorityTargets(candidates,'strongest'),u=>u.id),[0]);
  assert.deepEqual(Array.from(best,u=>u.id),[4,6]);
  assert.deepEqual(candidates.map(u=>u.id),[0,1,2,3,4,5,6]);
});

test('equal initiative rolls keep roster order and deaths never reorder surviving targets', () => {
  const red={dex:85,maxHp:200,armor:99,skill:99,weapon:{damage:'99'}};
  const blue={dex:85,weapon:{damage:'1'}};
  const plan=makePlan(red,blue,[fighter('blue',blue),fighter('blue',blue)]);
  const tape=Array(80).fill(.5);
  const game=engine.createBattle(plan,null,true,tape);
  const events=[];
  const first=game.next();
  const firstOrder=game.order;
  assert.equal(first.target.slot,2);
  assert.equal(first.killed,true);
  while (!game.winner) {
    const e=game.next();
    events.push([e.round,e.actor.slot,e.target?.slot]);
  }
  assert.deepEqual(events,[[1,1,0],[1,3,0],[2,0,3],[2,1,0],[3,0,1]]);
  assert.deepEqual(Array.from(firstOrder,u=>u.slot),[0,1,2,3]);
  assert.equal(game.winner,'red');
  const replay=engine.createBattle(plan,null,true,tape.slice(0,game.drawsUsed),{strictTape:true});
  while (!replay.winner) replay.next();
  assert.equal(replay.drawsUsed,game.drawsUsed);
  assert.equal(replay.winner,game.winner);
});

test('consecutive shots reuse static priorities but update for casualties and changing HP', () => {
  const red={weapon:{damage:'3',attacks:'1(3)'}};
  const blue={maxHp:5,weapon:{damage:'10'}};
  const rest=[fighter('blue',{maxHp:4,weapon:{damage:'1'}}),fighter('blue',{maxHp:6,weapon:{damage:'7'}})];
  const fire=tactic=>engine.createBattle(makePlan(red,blue,rest,{red:tactic}),null,true,Array(100).fill(.5));
  const shots=game=>Array.from({length:3},()=>game.next().target.slot);
  const game=fire('deadliest');
  let reads=0;
  for (const u of game.units.slice(1)) {
    const {max}=u.evaluator;
    u.evaluator={...u.evaluator,get max(){ reads++; return max; }};
  }
  assert.deepEqual(shots(game),[1,1,3]);
  assert.equal(reads,5); // Score 3 units once, then 2 after the first casualty.
  assert.deepEqual(shots(fire('strongest')),[3,1,2]);
  assert.deepEqual(shots(fire('weakest')),[2,2,1]);
});

test('dice and damage expose exact min, mean, and max including DB and half-DB', () => {
  const ak = engine.damage('2D6+1', '0');
  assert.equal(ak.min, 3);
  assert.equal(ak.mean, 8);
  assert.equal(ak.max, 13);

  const claw = engine.damage('1D6+DB', '+1D4');
  assert.equal(claw.min, 2);
  assert.equal(claw.mean, 6);
  assert.equal(claw.max, 10);

  const bow = engine.damage('1D6+[DB]/2', '+1D4');
  assert.equal(bow.min, 1);
  assert.equal(bow.mean, 4.75);
  assert.equal(bow.max, 8);

  const weak = engine.damage('1D3+DB', '-2');
  assert.equal(weak.min, 0);
  assert.equal(weak.mean, 0);
  assert.equal(weak.max, 1);
});

