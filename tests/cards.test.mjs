import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Arena, Replay, cards, game, weapons} from './card-engine.mjs';

const copy = obj => JSON.parse(JSON.stringify(obj));
const first = ['shoal','colliery','canopy','masque'];
const second = ['floe','dunes','rail','market','tower','eclipse'];
const additions = ['barrage','rift'];
const front = ['convoy','battery','airlift','blockade'];
const themes = [...first,...second,...additions,...front];

test('every reserve can be deployed by key with a unique name and portrait',()=>{
  const unique = field => new Set(cards.map(p=>p[field])).size;
  assert.equal(cards.length,158);
  for (const key of ['key','name','icon']) assert.equal(unique(key),cards.length,key);
  assert.equal(cards.filter(p=>p.group==='human').length,79);
  assert.equal(cards.filter(p=>p.group==='mythos').length,79);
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

test('four frontline packs are distinct from all earlier themes and do not reuse attack names',()=>{
  assert.deepEqual(copy(Arena.packs.map(p=>p.id)),themes);
  assert.deepEqual(copy(Arena.packs.filter(p=>p.fresh).map(p=>p.id)),front);
  const recent=cards.filter(p=>second.includes(p.pack) || additions.includes(p.pack) || front.includes(p.pack));
  assert.equal(recent.length,108);
  assert.equal(new Set(recent.map(p=>p.weapon.name)).size,108);
  for (const card of recent) {
    const original=cards.find(c=>first.includes(c.pack) && c.weapon.name===card.weapon.name);
    assert.equal(original,undefined,card.name);
  }
});

test('frontline pairs 12 optional modern profiles with six exact matches from the native library',()=>{
  const newest=cards.filter(p=>front.includes(p.pack));
  const humans=newest.filter(p=>p.group==='human');
  const mythos=newest.filter(p=>p.group==='mythos');
  assert.equal(humans.length,18);
  assert.equal(mythos.length,18);
  assert.equal(weapons.length,104);
  assert.equal(Arena.frontWeapons.length,12);
  assert.equal(humans.filter(c=>weapons.includes(c.weapon)).length,6);
  for (const w of Arena.frontWeapons) {
    assert.ok(humans.some(c=>c.weapon===w));
    assert.ok(!weapons.some(v=>v.name===w.name));
    assert.match(w.era,/现代/);
    assert.ok(Arena.readWeapon(w));
  }
  assert.ok(humans.filter(c=>game.radius(c.weapon)>0).length>=8);
  assert.ok(mythos.every(c=>c.english && c.weapon.era==='神话'));
  const swap={name:Arena.frontWeapons[0].name,damage:'1D3'};
  assert.equal(Arena.presets([swap],weapons).find(c=>c.weapon.name===swap.name).weapon,swap);
  const known=['hunter_angle','dunwich','dagon','hydra','star_spawn'];
  for(const key of known) assert.ok(mythos.some(m=>m.key===key),key);
});

test('modern reinforcements carry the actual built-in weapons and the monsters use independent attacks',()=>{
  const ids=['naval','mortar','saw','grenadier','field_gun','rocketeer','sapper','breacher','marksman'];
  const expected = ['5英寸舰载炮(稳定)','81mm迫击炮','FN 米尼米(5.56mm)，弹夹/弹带','M79 40mm 榴弹发射器',
    '75mm野战火炮','M72 式单发轻型反坦克炮','塑胶炸弹(C4) 100克','12 号 SPAS (折叠式枪托)','FN FAL'];
  for (const [i,id] of ids.entries()) {
    const unit=cards.find(c=>c.key===id);
    assert.equal(unit?.group,'human',id);
    assert.equal(unit.weapon.name,expected[i]);
    assert.equal(unit.weapon,weapons.find(w=>w.name===expected[i]));
    assert.match(unit.weapon.era,/现代/);
  }
  const monsters=cards.filter(c=>additions.includes(c.pack) && c.group==='mythos');
  assert.deepEqual(copy(monsters.map(u=>u.name)),['古老者','飞天水螅','伊斯人','星之彩','夜魇','古革巨人','冷原蛛','月兽','夏塔克鸟']);
  assert.equal(new Set(monsters.map(m=>m.weapon.name)).size,9);
  assert.deepEqual(copy(monsters.map(m=>m.english)),['Elder Thing','Flying Polyp','Great Race of Yith',
    'Colour Out of Space','Nightgaunt','Gug','Spider of Leng','Moon-Beast','Shantak']);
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
    assert.equal(layout.version,front.includes(theme)?2:1);
    assert.equal(layout.blast,front.includes(theme)?'all':undefined);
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

test('the two new sandbox scenarios can both turn on a single decision at seed 1928',()=>{
  const play=(id,blue,focus)=>{
    const layout=game.make(id,1928);
    if(blue) layout.tactics.blue=blue;
    const run=game.start(layout);
    if(focus) {
      const slot=layout.units.findIndex(m=>m.cardId==='rocketeer');
      const target=layout.units.findIndex(m=>m.cardId==='gug');
      assert.deepEqual([layout.units[slot].cell,layout.units[target].cell],['B8','K5']);
      run.issue({slot,type:'focus',target});
    }
    run.finish();
    const {winner,round,score,units}=run.battle;
    return [winner,round,score.red,score.blue,copy(units.filter(u=>u.alive).map(u=>u.name))];
  };
  assert.deepEqual(play('barrage'),['red',5,0,0,['舰炮支援组','迫击炮组']]);
  assert.deepEqual(play('barrage','lightest'),['blue',6,0,0,['飞天水螅','伊斯人','夜魇']]);
  assert.deepEqual(play('rift').slice(0,4),['blue',5,1,7]);
  assert.deepEqual(play('rift',null,true),['red',5,1,4,['野战炮组','反坦克手']]);
});

test('the new map tips reverse the default winner with one focus order at seed 1928',()=>{
  for(const [id,actor,cell,winner,round] of [
    ['battery','B7','I5','red',4],['airlift','I5','B2','blue',6],['blockade','C5','J7','red',7]
  ]) {
    const layout=game.make(id,1928);
    const slot=layout.units.findIndex(u=>u.cell===actor);
    const target=layout.units.findIndex(u=>u.cell===cell);
    const before=game.start(layout),after=game.start(layout);
    assert.equal(before.finish(),winner==='red'?'blue':'red');
    after.issue({type:'focus',slot,target});
    assert.equal(after.finish(),winner);
    assert.equal(after.battle.round,round);
    assert.deepEqual(copy(game.open(copy(game.pack(layout,after))).run.events),copy(after.events));
  }
});
