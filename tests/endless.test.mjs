import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRules, weapons} from './game-source.mjs';

const {Arena,Replay,Endless}=loadRules({packs:true});
const allCards=Arena.presets(weapons);
const frontPacks=new Set(Arena.packs.filter(p=>p.front).map(p=>p.id));
const cards=allCards.filter(c=>!frontPacks.has(c.pack));
const humans=cards.filter(u=>u.group==='human');
const roster=new Set(humans.map(m=>m.key));
const copy=x=>JSON.parse(JSON.stringify(x));
const E=Endless?.build(allCards);
const go=(run,road=0,tactic='deadliest')=>E.act(run,{type:'fight',road,tactic});
const next=(run,choice=0)=>E.act(run,{type:'next',reward:E.rewards(run)[choice].id});
const hire=(run,id,replace)=>E.act(run,{type:'recruit',id,replace});
const refresh=s=>E.act(s,{type:'refresh'});
const rally=s=>E.act(s,{type:'rally'});
const roundtrip=s=>assert.deepEqual(E.read(copy(E.pack(s))),s);
const begin=(seed=0)=>E.start(seed,E.crews[0].id);

test('all human units can start or arrive as reinforcements, including armor and both scouts',()=>{
  assert.ok(E,'missing endless expedition');
  assert.equal(E.roster.length,61);
  const starters=new Set(),recruits=new Set();
  for(let seed=0;seed<450;seed++) {
    const draft=E.draft(seed);
    assert.deepEqual(draft,E.draft(seed));
    const first=draft.flatMap(c=>c.team.map(u=>u.id));
    assert.equal(new Set(first).size,9);
    for (const id of first) starters.add(id);
    const s=begin(seed);
    assert.deepEqual(s.party,draft[0].team);
    const offers=E.recruits(s);
    assert.equal(new Set(offers.map(u=>u.id)).size,3);
    for (const m of offers) {
      assert.ok(!s.party.some(u=>u.id===m.id));
      if (!recruits.has(m.id)) {
        const hired=hire(s,m.id);
        const u=hired.party.at(-1);
        const card=humans.find(c=>c.key===u.id);
        assert.equal(u.weapon.name,card.weapon.name);
        assert.equal(u.icon,card.icon);
        assert.equal(u.hp,card.maxHp);
        assert.equal(u.team,'red');
        if (u.id==='tank_120mm') assert.deepEqual([u.hp,u.armor,u.weapon.name],[80,15,'120mm坦克炮(稳定)']);
        roundtrip(hired);
      }
      recruits.add(m.id);
    }
  }
  assert.deepEqual(starters,roster);
  assert.deepEqual(recruits,roster);
});

test('the three quick starts in the guide field all nine new humans without refreshing',()=>{
  const seen=new Set();
  for (const [seed,crew,team,id,site,rounds] of [
    [4750,'west',['mortar','field_gun','tank_120mm'],'naval','煤烟巷',2],
    [1586,'north',['saw','marksman','rocketeer'],'mortar','潮下石窟',3],
    [2092,'west',['grenadier','sapper','breacher'],'field_gun','祭坛密道',2]
  ]) {
    const camp=E.start(seed,crew);
    assert.deepEqual(Array.from(camp.party,m=>m.id),team);
    const won=go(hire(camp,id),1);
    const last=won.history.at(-1);
    assert.deepEqual([won.stage,won.party.length,won.supply,last.name,last.reward,last.record.result.rounds],
      ['result',4,6,site,5,rounds]);
    for (const m of won.party) seen.add(m.id);
    roundtrip(won);
  }
  assert.equal(seen.size,10);
  for (const m of humans.filter(c=>['barrage','rift'].includes(c.pack))) assert.ok(seen.has(m.key),m.key);
});

test('market refresh is deterministic, first free, later paid, and swap/undo preserve every camp choice',()=>{
  assert.ok(E);
  const s=E.plan(begin(77),1,'fastest');
  const a=refresh(s), b=refresh(a), c=refresh(b);
  assert.equal(a.supply,s.supply);
  assert.equal(c.supply,s.supply-2);
  assert.equal(new Set([s,a,b,c].flatMap(state=>E.recruits(state).map(m=>m.id))).size,12);
  assert.throws(()=>refresh(c));
  assert.deepEqual(E.undo(c),b);
  const m=E.recruits(s)[0];
  assert.throws(()=>hire(a,m.id));
  const team=hire(s,m.id);
  assert.equal(team.party.length,4);
  assert.equal(team.supply,s.supply-4);
  assert.deepEqual(E.undo(team),s);
  assert.ok(!E.recruits(team).some(u=>u.id===m.id));
  assert.throws(()=>hire(team,m.id));
  assert.throws(()=>hire(team,'shoggoth',s.party[0].id));
  assert.throws(()=>hire(team,E.recruits(team)[0].id));
  roundtrip(c);
  roundtrip(team);
});

test('preview and playback use identical rolls, the third wave offers a full tank even when the party is full',()=>{
  assert.ok(E);
  let found=false;
  for (let seed=0;seed<120 && !found;seed++) {
    let s=begin(seed);
    s=hire(s,E.recruits(s)[0].id);
    if(s.party.some(m=>m.id==='tank_120mm')) continue;
    for (let i=0;i<2;i++) {
      const targets=E.priorities(s);
      const result=go(s);
      const record=result.history.at(-1).record;
      assert.deepEqual(copy(Replay.read(copy(record))),copy(record));
      const turn=Replay.start(record).next();
      assert.ok(targets[turn.actor.team].includes(turn.target.name));
      if(result.stage!=='result') break;
      s=next(result);
    }
    if(s.chapter!==2 || s.party.length!==4) continue;
    found=true;
    const tank=E.recruits(s).find(u=>u.id==='tank_120mm');
    assert.ok(tank);
    assert.throws(()=>hire(s,tank.id));
    assert.throws(()=>hire(s,tank.id,'not-there'));
    const replacement=hire(s,tank.id,s.party[1].id);
    assert.equal(replacement.party.length,4);
    assert.equal(replacement.party[1].id,tank.id);
    assert.deepEqual(E.undo(replacement),s);
    const record=go(replacement).history.at(-1).record;
    assert.equal(record.setup.units[1].icon,'SVG:TANK');
    roundtrip(replacement);
  }
  assert.ok(found,'no full team reached the third wave');
});

test('the four story stops do not limit an endless run and boss victories offer a single lasting choice',()=>{
  assert.ok(E);
  let beyond=false;
  for (let seed=0;seed<150 && !beyond;seed++) {
    let s=begin(seed);
    for(let i=0;i<6;i++) {
      const sites=E.roads(s);
      assert.equal(sites.length,2);
      assert.ok(sites[1].reward>sites[0].reward);
      assert.notEqual(sites[0].name,sites[1].name);
      for(const site of sites) {
        assert.equal(site.boss,i===4);
        assert.ok(site.foes.every(u=>u.team==='blue' && !humans.some(h=>h.icon===u.icon)));
        if(site.boss) assert.match(site.foes[0].name,/首领/);
      }
      const tank=E.recruits(s).find(m=>m.id==='tank_120mm');
      if (s.supply>=4 && (s.party.length<4 || tank)) s=hire(s,(tank||E.recruits(s)[0]).id,s.party.length===4?s.party[0].id:undefined);
      const result=go(s);
      if(result.stage==='lost') break;
      assert.equal(result.stage,'result');
      const rewards=E.rewards(result);
      assert.equal(new Set(rewards.map(r=>r.id)).size,3);
      assert.throws(()=>E.act(result,{type:'next',reward:'constructor'}));
      assert.throws(()=>go(result));
      s=next(result);
      assert.throws(()=>E.act(s,{type:'next',reward:rewards[0].id}));
      assert.equal(s.chapter,i+1);
      assert.equal(E.report(s).wins,i+1);
      assert.equal(s.stage,'camp');
      if(i===4) {
        assert.equal(s.rallied,false);
        assert.ok(Object.values(s.boosts).some(n=>n>0));
      }
      if(i===5) { beyond=true;roundtrip(s); }
    }
  }
  assert.ok(beyond,'no test squad could survive the first boss');
});

test('rally restores the exact pre-battle camp, leaves one withdrawn replay and cannot credit the loss',()=>{
  assert.ok(E);
  let loss;
  for(let i=0;i<120 && !loss;i++) {
    const s=E.plan(begin(i),1,'fastest');
    const hurt=go(s,1,'fastest');
    if(hurt.stage==='lost') loss=[s,hurt];
  }
  assert.ok(loss);
  const [before,failed]=loss,again=rally(failed);
  assert.deepEqual(again.party,before.party);
  assert.deepEqual(again.plan,before.plan);
  assert.equal(again.supply,before.supply);
  assert.ok(again.history[0].withdrawn);
  assert.equal(E.report(again).damage,0);
  assert.throws(()=>rally(again));
  const second=go(again,1,'fastest');
  assert.notEqual(second.history[0].record.setup.seed,second.history[1].record.setup.seed);
  assert.throws(()=>rally(second));
  roundtrip(again);
  roundtrip(second);
});

test('the endless save reader rejects invalid types, decisions, fake reinforcements and impossible checkpoints',()=>{
  assert.ok(E);
  for (const n of [-1,2**32,1.5,null,'40',false]) assert.throws(()=>begin(n));
  const file=copy(E.pack(begin(0xffffffff)));
  assert.equal(file.format,'coc7e-arena-endless');
  for(const bad of [
    null,{}, {...file,version:2}, {...file,crew:'__proto__'}, {...file,seed:-1},
    {...file,plan:{road:0,tactic:'__proto__'}}, {...file,actions:[{type:'rally'}]},
    {...file,actions:[{type:'recruit',id:'cultist'}]}, {...file,actions:[{type:'next',reward:'aid'}]},
    {...file,actions:Array(2000).fill({type:'refresh'})}, {...file,actions:[{type:'refresh'},null]},
    {...file,checkpoint:{chapter:5,party:[]}}, {...file,checkpoint:{chapter:3,supply:99}},
  ]) assert.throws(()=>E.read(bad));
  assert.deepEqual(E.read({...file,party:[],supply:9999}),begin(0xffffffff));
});

function playUntil(n,seed) {
  let s=begin(seed);
  while (s.chapter<n) {
    const offers=E.recruits(s);
    const armor=offers.find(u=>u.id==='tank_120mm');
    if(s.supply>=4 && (s.party.length<4 || armor)) {
      const candidate=armor||offers[0];
      const replace=s.party.length===4?s.party.at(-1).id:undefined;
      s=hire(s,candidate.id,replace);
    }
    s=go(s,s.history.at(-1)?.withdrawn?1:0);
    if(s.stage==='lost') {
      if(s.rallied) break;
      s=rally(s);
    } else s=next(s);
  }
  return s;
}

test('rolling a checkpoint retains a complete cycle of replayable fights and a fully restorable save',()=>{
  const s=playUntil(10,0);
  assert.equal(s.chapter,10);
  assert.equal(s.history.filter(h=>!h.withdrawn).length,5);
  assert.equal(s.totals.wins,10);
  roundtrip(s);
  const saved=copy(E.pack(s));
  assert.equal(saved.checkpoint.chapter,5);
  for(const corrupt of [m=>m.hp=9000,m=>m.id='moon_beast',m=>m.id='constructor',m=>m.plates=5]) {
    const bad=copy(saved);
    corrupt(bad.checkpoint.party[0]);
    assert.throws(()=>E.read(bad));
  }
  for (const h of s.history) assert.deepEqual(copy(Replay.read(copy(h.record))),copy(h.record));
  const upgraded=E.act(s,{type:'train',id:s.party[0].id});
  assert.deepEqual(E.undo(upgraded),s);
});

// A late-game checkpoint avoids relying on a perfect string of rolls to exercise saturated rewards.
function lateGame(chapter=50) {
  const file=copy(E.pack(begin(15)));
  file.checkpoint={chapter,supply:30,buff:null,boosts:{plate:4,drill:4,radio:5,bunker:5,ward:3},
    party:[{id:'tank_120mm',hp:100,plates:2,training:2},{id:'naval',hp:47,plates:2,training:2}],
    totals:{wins:chapter,rounds:chapter*2,damage:chapter*90,kills:chapter*4,deaths:1,hires:0,rallies:0,risks:0}};
  return file;
}
test('after upgrades are capped and supplies full there are still three usable and distinct rewards',()=>{
  const camp=E.read(lateGame());
  const won={...camp,stage:'result'};
  const choices=E.rewards(won);
  assert.equal(new Set(choices.map(r=>r.id)).size,3);
  assert.ok(choices.every(c=>c.id!=='repair'&&c.id!=='supply'));
});

test('very long games survive a checkpoint even if enemy friendly fire reduced credited kills',()=>{
  const file=lateGame(100000);
  file.checkpoint.totals.kills=195000;
  const camp=E.read(file);
  assert.equal(camp.chapter,100000);
  const s=go(camp);
  assert.equal(s.history.length,1);
  assert.ok(s.history[0].record.setup.units.filter(m=>m.team==='blue').every(m=>m.maxHp<=9999));
  assert.ok(JSON.stringify(E.pack(s)).length<2200);
  roundtrip(s);
});

test('one click armored start chooses a real seed and team, reproducible without a special save flag',()=>{
  assert.ok(E.armored);
  for (const n of [0,1,72,8888,0xffffffff]) {
    const {seed,crew}=E.armored(n);
    const run=E.start(seed,crew);
    assert.ok(run.party.some(m=>m.id==='tank_120mm'));
    assert.equal(new Set(run.party.map(m=>m.id)).size,3);
    roundtrip(run);
  }
});

test('both routes draw from the full mythos roster, with no duplicate enemies in a fight',()=>{
  const monsters=new Set(cards.filter(c=>c.group==='mythos').map(c=>c.icon));
  const sightings=new Set();
  const file=lateGame(25);
  for(let seed=0;seed<150 && sightings.size<monsters.size;seed++) {
    const s=E.read({...file,seed});
    const [coast,pass]=E.roads(s);
    assert.notEqual(coast.distance,pass.distance);
    for (const site of [coast,pass]) {
      assert.ok(site.foes.length<=6);
      assert.equal(new Set(site.foes.map(u=>u.icon)).size,site.foes.length);
      for(const m of site.foes) sightings.add(m.icon);
    }
  }
  assert.deepEqual(sightings,monsters);
});

test('every reward changes the next camp or combat as advertised and can be saved',()=>{
  const seen=new Set();
  for(let seed=0;seed<300 && seen.size<10;seed++) {
    const result=go(begin(seed));
    if(result.stage!=='result') continue;
    for (const [i,r] of E.rewards(result).entries()) {
      if (seen.has(r.id)) continue;
      const camp=next(result,i);
      const [a]=result.party,[b]=camp.party;
      assert.equal(camp.history.at(-1).choice,r.id);
      assert.equal(camp.supply,result.supply+({supply:4,repair:1}[r.id]||0));
      assert.equal(b.armor-a.armor,r.id==='plate'?1:0);
      assert.equal(b.dex-a.dex,r.id==='radio'?4:0);
      assert.equal(b.maxHp-a.maxHp,r.id==='bunker'?4:0);
      assert.equal(b.skill,r.id==='drill'?Math.min(95,a.skill+5):a.skill);
      assert.equal(b.hp,r.id==='repair'?Math.min(a.hp+10,a.maxHp):a.hp+(r.id==='bunker'?4:0));
      if (r.cap) {
        assert.equal(camp.boosts[r.id],1);
        const [recruit]=E.recruits(camp);
        const original=humans.find(u=>u.key===recruit.id);
        assert.equal(recruit.maxHp-original.maxHp,r.id==='bunker'?4:0);
        assert.equal(recruit.armor-original.armor,r.id==='plate'?1:0);
      }
      const battle=go(camp).history.at(-1).record.setup;
      assert.equal(Arena.readRules(battle.rules).redDice,r.id==='flare'?1:0);
      assert.equal(Arena.readRules(battle.rules).blueDice,r.id==='fog'?-1:0);
      assert.equal(battle.units[0].dex,b.dex+(r.id==='haste'?20:0));
      roundtrip(camp);
      seen.add(r.id);
    }
  }
  assert.equal(seen.size,10);
});

test('a failed theme download must never reinterpret the save with only classic cards',()=>{
  const classic=cards.filter(c=>!c.pack);
  assert.equal(classic.length,14);
  assert.throws(()=>Endless.build(classic),/卡包/);
});

test('the route payout and the winning report agree when only one supply fits',()=>{
  const s=playUntil(12,0);
  assert.equal(s.supply,29);
  assert.ok(E.roads(s).every(site=>E.payout(s,site)===1));
  const win=go(s);
  assert.equal(win.supply,30);
  assert.equal(win.history.at(-1).reward,1);
  const full=next(win);
  assert.ok(E.roads(full).every(site=>E.payout(full,site)===0));
  const spent=E.act(full,{type:'armor',id:full.party[0].id});
  assert.ok(E.roads(spent).every(site=>E.payout(spent,site)===2));
  assert.deepEqual(E.undo(spent),full);
});
