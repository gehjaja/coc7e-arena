import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Arena, Replay, cards, game, weapons} from './card-engine.mjs';

const copy = obj => JSON.parse(JSON.stringify(obj));
const first = ['shoal','colliery','canopy','masque'];
const additions = ['floe','dunes','rail','market','tower','eclipse'];
const themes = [...first,...additions];

test('every reserve can be deployed by key with a unique name and portrait',()=>{
  const unique = field => new Set(cards.map(p=>p[field])).size;
  assert.equal(cards.length,104);
  for (const key of ['key','name','icon']) assert.equal(unique(key),cards.length,key);
  assert.equal(cards.filter(p=>p.group==='human').length,52);
  assert.equal(cards.filter(p=>p.group==='mythos').length,52);
  for (const card of cards) {
    const unit=game.edit(game.make('empty',0),{type:'add',key:card.key,team:'blue',cell:'G5'}).units[0];
    assert.equal(unit.name, card.name);
    assert.equal(unit.icon, card.icon);
    assert.equal(unit.weapon.name, card.weapon.name);
    assert.ok(unit.range>=1 && unit.range<=14);
    assert.ok(unit.stride>=1 && unit.stride<=4);
    for (const distance of Arena.DISTANCES) {
      assert.ok(Arena.damage(Arena.damageSpec(unit.weapon,distance).expr,unit.db).max>0, card.name);
    }
  }
});

test('the latest six packs have 54 distinct loadouts and preserve the first expansion',()=>{
  assert.deepEqual(copy(Arena.packs.map(p=>p.id)),themes);
  assert.deepEqual(copy(Arena.packs.filter(p=>p.fresh).map(p=>p.id)),additions);
  const recent=cards.filter(p=>additions.includes(p.pack));
  assert.equal(recent.length,54);
  assert.equal(new Set(recent.map(p=>p.weapon.name)).size,54);
  for (const card of recent) {
    const original=cards.find(c=>first.includes(c.pack) && c.weapon.name===card.weapon.name);
    assert.equal(original,undefined,card.name);
  }
});

test('a selected armory overrides exact matches, with independent native fallbacks',()=>{
  const bow = {name:'弓箭',damage:'1D4+2'};
  const custom = Arena.presets([{name:'弓箭手的短剑',damage:'1'},bow],weapons);
  const archer = custom.find(p=>p.key==='archer');
  assert.ok(archer);
  assert.equal(archer.weapon.damage,'1D4+2');
  assert.equal(custom.find(p=>p.key==='surveyor').weapon.name,'弩');
  assert.equal(Arena.presets(weapons).find(p=>p.key==='archer').weapon.damage,'1D6+半DB');
});

test('sandbox ranges survive roster transfer and follow replacement equipment',()=>{
  const card=cards.find(p=>p.key==='lantern_eel');
  assert.ok(card);
  const unit=Arena.readUnit({...card,team:'blue'},0);
  const layout=game.adopt({units:[unit],seed:0});
  assert.equal(layout.units[0].range,4);
  assert.equal(layout.units[0].stride,4);
  const changed=game.adopt({units:[{...copy(unit),icon:'🦎',name:'换了头像'}],seed:0});
  assert.equal(changed.units[0].range,4);
  assert.equal(changed.units[0].stride,4);
  const unarmed=game.adopt({units:[{...unit,weapon:{name:'短刀',range:'接触',damage:'1D4'}}],seed:0});
  assert.equal(unarmed.units[0].range,1);
  assert.equal(unarmed.units[0].stride,4);
  const slow=game.adopt({units:[{...unit,dex:20}],seed:0});
  assert.equal(slow.units[0].stride,1);
});

for (const theme of themes) {
  test(`${theme} deploys both factions and replays at all distances and on the board`,()=>{
    assert.ok(game.maps.some(m=>m.id===theme));
    const layout=game.make(theme,1928);
    const themed = cards.filter(c=>c.pack===theme);
    assert.equal(themed.length,9);
    assert.deepEqual(copy(layout.units.map(u=>u.name)).sort(),copy(themed.map(p=>p.name)).sort());
    const red=themed.filter(p=>p.group==='human').length;
    assert.ok(red>=3 && red<=6);
    assert.equal(layout.units.filter(u=>u.team==='red').length,red);
    assert.equal(layout.units.filter(u=>u.team==='blue').length,9-red);
    for (const unit of layout.units) {
      const card=themed.find(c=>c.key===unit.cardId);
      assert.equal(unit.cell,card.cell);
      assert.equal(unit.range,card.range);
      assert.equal(unit.stance,card.stance??'advance');
    }
    for (const distance of Arena.DISTANCES) {
      const setup=Arena.readSetup({format:'coc7e-arena',version:1,name:theme,seed:0,distance,
        tactics:{red:'random',blue:'random'},units:layout.units});
      const record=Replay.simulate(setup);
      assert.ok(record.result.steps>0);
      assert.deepEqual(copy(Replay.read(copy(record))),copy(record));
    }
    const run=game.start(layout);
    run.finish();
    const restored=game.open(copy(game.pack(layout,run))).run;
    assert.ok(run.battle.winner);
    assert.deepEqual(copy(restored.events),copy(run.events));
    assert.equal(restored.battle.winner,run.battle.winner);
  });
}

test('the night market and tower can both turn on a single targeting choice',()=>{
  const play=(scene,blue)=>{
    const layout=game.make(scene,1928);
    if (blue) layout.tactics.blue=blue;
    const run=game.start(layout);
    run.finish();
    const {winner,round,score,units}=run.battle;
    return {winner,round,score:copy(score),alive:copy(units.filter(u=>u.alive).map(u=>u.name))};
  };
  const market=play('market'), retry=play('market','weakest');
  assert.deepEqual([market.winner,market.round,market.score],['red',4,{red:6,blue:5}]);
  assert.deepEqual([retry.winner,retry.round,retry.score],['blue',4,{red:3,blue:7}]);
  const tower=play('tower'), focus=play('tower','deadliest');
  assert.deepEqual([tower.winner,tower.round],['red',6]);
  assert.deepEqual([focus.winner,focus.round,focus.alive],['blue',6,['球状雷灵','回声蝠','感应环蛇']]);
});

test('the 18v18 example still deploys the first 36 reserves and restores a completed control battle',()=>{
  const file=JSON.parse(readFileSync(new URL('../docs/sandbox-36.json',import.meta.url),'utf8'));
  const {layout,run}=game.open(file);
  assert.equal(run,null);
  assert.equal(layout.mode,'control');
  const wanted=cards.filter(c=>first.includes(c.pack));
  assert.deepEqual(copy(layout.units.map(u=>u.cardId)).sort(),copy(wanted.map(p=>p.key)).sort());
  for (const team of ['red','blue']) assert.equal(layout.units.filter(u=>u.team===team).length,18);
  const battle=game.start(layout);
  battle.finish();
  assert.equal(battle.battle.round,5);
  assert.deepEqual(copy(battle.battle.score),{red:7,blue:3});
  const loaded=game.open(copy(game.pack(layout,battle))).run;
  assert.equal(loaded.battle.winner,'red');
  assert.deepEqual(copy(loaded.events),copy(battle.events));
  const retry=game.start({...layout,tactics:{...layout.tactics,blue:'strongest'}});
  assert.equal(retry.finish(),'blue');
  assert.equal(retry.battle.round,6);
  assert.deepEqual(copy(retry.battle.score),{red:5,blue:6});
});
