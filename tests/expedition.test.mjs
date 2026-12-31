import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRules, weapons as native} from './game-source.mjs';

const {Arena,Replay,Expedition} = loadRules();
const copy = data=>JSON.parse(JSON.stringify(data));
const E = Expedition?.build(Arena.presets(native));
const fight = (run,road=0,tactic='weakest')=>E.act(run,{type:'fight',road,tactic});
const buy = (run,type,id)=>E.act(run,{type,id});
const later = run=>E.act(run,{type:'next'});
const retry = run=>E.act(run,{type:'rally'});

test('four stages have two distinct roads, and each starting crew has a reproducible loadout',()=>{
  assert.ok(E,'missing expedition rules');
  assert.equal(E.crews.length,3);
  assert.equal(E.chapters.length,4);
  for(const {id} of E.crews) {
    const a=E.start(0,id), b=E.start(0,id);
    assert.equal(a.seed,0);
    assert.equal(a.party.length,3);
    assert.equal(a.stage,'camp');
    assert.equal(a.chapter,0);
    assert.equal(a.supply,3);
    assert.deepEqual(a,b);
    assert.notEqual(a.party[0],b.party[0]);
    assert.equal(new Set(a.party.map(m=>m.id)).size,3);
    const roads=E.roads(a);
    assert.equal(roads.length,2);
    assert.notEqual(roads[0].name,roads[1].name);
    assert.ok(roads[1].reward>roads[0].reward);
    assert.ok(roads.every(r=>r.foes.length && r.foes.every(m=>m.team==='blue')));
    assert.ok(E.recruits(a).every(m=>!a.party.some(p=>p.id===m.id)));
    assert.deepEqual(fight(a),fight(b));
  }
  for(const n of [-1,2**32,1.5,NaN,null,'1']) assert.throws(()=>E.start(n,E.crews[0].id));
  assert.throws(()=>E.start(0,'unknown'));
  assert.throws(()=>E.start(1,'constructor'));
});

test('supply is spent on the chosen fighter, respects caps, and pending purchases can be undone',()=>{
  const run=E.start(42,E.crews[0].id), before=copy(run);
  const [hero,ally]=run.party;
  const buffed=buy(run,'armor',hero.id);
  assert.equal(buffed.supply,1);
  assert.equal(buffed.party[0].armor,hero.armor+2);
  assert.deepEqual(buffed.party[1],ally);
  assert.deepEqual(copy(run),before);
  assert.deepEqual(E.undo(buffed),run);
  const trained=buy(run,'train',hero.id);
  assert.equal(trained.party[0].skill,hero.skill+10);
  assert.throws(()=>buy(buffed,'armor',hero.id));
  assert.throws(()=>buy(run,'medic',hero.id));
  assert.throws(()=>buy(run,'recruit',E.recruits(run)[0].id));
  assert.throws(()=>buy(run,'train','not a member'));
  assert.throws(()=>E.undo(run));
  assert.throws(()=>fight(run,2));
  assert.throws(()=>fight(run,0,'__proto__'));
});

test('victory awards once, deaths stick, surviving wounds carry, and recruits fight in the next encounter',()=>{
  let won;
  for(let n=0;n<500 && !won;n++) {
    const run=fight(E.start(n,E.crews[0].id),1);
    if(run.stage==='result' && run.party.length===2 && run.party.some(m=>m.hp<m.maxHp)) won=run;
  }
  assert.ok(won,'no wounded victory');
  const last=won.history.at(-1);
  assert.equal(won.fallen.length,1);
  assert.equal(won.supply,3+last.reward);
  assert.deepEqual(copy(Replay.read(copy(last.record))),copy(last.record));
  assert.throws(()=>fight(won));
  assert.throws(()=>retry(won));
  assert.throws(()=>E.undo(won));
  const camp=later(won);
  assert.throws(()=>later(camp));
  assert.throws(()=>E.undo(camp));
  assert.equal(camp.chapter,1);
  const hurt=camp.party.find(m=>m.hp<m.maxHp);
  const future=fight(camp).history.at(-1).record;
  const start=Replay.start(future).units.find(u=>u.name===hurt.name);
  assert.equal(start.hp,hurt.hp);
  assert.equal(start.maxHp,hurt.maxHp);
  const treated=buy(camp,'medic',hurt.id);
  assert.equal(treated.party.find(m=>m.id===hurt.id).hp,Math.min(hurt.maxHp,hurt.hp+6));
  assert.equal(treated.supply,camp.supply-1);
  const offers=E.recruits(treated);
  const hire=buy(treated,'recruit',offers[0].id);
  assert.equal(hire.party.length,3);
  assert.equal(hire.supply,treated.supply-4);
  assert.throws(()=>buy(hire,'recruit',offers[0].id));
  assert.ok(!hire.party.some(m=>m.id===won.fallen[0].id));
  assert.equal(fight(hire).history.at(-1).record.setup.units.filter(u=>u.team==='red').length,3);
});

test('a single rally restores the pre-fight camp and gives a fresh deterministic battle',()=>{
  let lost;
  for(let n=0;n<400;n++) {
    const run=fight(E.start(n,E.crews[1].id),1);
    if(run.stage==='lost' && fight(retry(run),1).stage==='lost') { lost=run; break; }
  }
  assert.ok(lost);
  assert.throws(()=>later(lost));
  assert.throws(()=>fight(lost));
  const camp=retry(lost);
  assert.equal(camp.rallied,true);
  assert.equal(camp.supply,3);
  assert.equal(camp.party.length,3);
  assert.equal(camp.fallen.length,0);
  assert.throws(()=>retry(camp));
  const again=fight(camp,1);
  assert.equal(again.history.length,2);
  assert.notEqual(again.history[0].record.setup.seed,again.history[1].record.setup.seed);
  assert.throws(()=>retry(again));
  assert.deepEqual(E.read(copy(E.pack(again))),again);
});

test('save files contain decisions, reconstruct every result and reject invalid actions and stale versions',()=>{
  const s=E.start(0xffffffff,E.crews[0].id);
  const trained=buy(s,'train',s.party[1].id);
  const run=fight(trained,1,'fastest');
  const file=copy(E.pack(run));
  assert.equal(file.format,'coc7e-arena-expedition');
  assert.ok(!('party' in file) && !('history' in file));
  assert.deepEqual(E.read(file),run);
  assert.deepEqual(E.read({...file,supply:9999,party:[]}),run);
  for(const bad of [
    null,{}, {...file,format:'coc7e-arena-replay'}, {...file,version:2},
    {...file,seed:-1},{...file,actions:{}}, {...file,actions:[null]},
    {...file,actions:[{type:'rally'}]}, {...file,actions:Array(500).fill({type:'next'})},
    {...file,actions:[{type:'fight',road:0,tactic:'constructor'}]},
    {...file,actions:[{type:'recruit',id:s.party[0].id}]},
    {...file,actions:[{type:'medic',id:s.party[0].id}]},
    {...file,actions:[...file.actions,{type:'fight',road:1,tactic:'random'}]},
    {...file,actions:[{type:'edit',supply:99}]}
  ]) assert.throws(()=>E.read(bad));
});


test('watch starts with its advertised training, without modifying ordinary unit templates',()=>{
  const original = Arena.presets(native).find(u=>u.key==='swat_officer');
  const watch = E.start(0,'watch').party.find(m=>m.id==='guard');
  const iron = E.start(0,'iron').party.find(m=>m.id==='guard');
  assert.equal(watch.skill,original.skill+10);
  assert.equal(watch.armor,original.armor+2);
  assert.equal(iron.skill,original.skill);
  assert.equal(iron.armor,original.armor);
  assert.ok(E.crews[0].team.every((m,i)=>m.skill===E.start(0,'watch').party[i].skill));
});

test('every crew can reach a replayable finale on both routes, and a completed campaign stays closed',()=>{
  for(const crew of E.crews) for(const road of [0,1]) {
    let victory;
    for (let seed=0;seed<160 && !victory;seed++) {
      let s=E.start(seed,crew.id);
      for (let i=0;i<4;i++) {
        if (s.supply>=4 && s.party.length<4 && E.recruits(s).length) s=buy(s,'recruit',E.recruits(s)[0].id);
        for (const m of s.party) {
          if (s.supply>=1 && m.hp<m.maxHp) s=buy(s,'medic',m.id);
          if (s.supply>=2 && m.plates<2) s=buy(s,'armor',m.id);
        }
        s=fight(s,road,'deadliest');
        if (s.stage==='lost' && !s.rallied) s=fight(retry(s),road,'deadliest');
        if (s.stage!=='result') break;
        s=later(s);
      }
      if (s.stage==='won') victory=s;
    }
    assert.ok(victory,crew.id+' road '+road);
    const end=victory.history.at(-1);
    assert.equal(end.chapter,3);
    assert.equal(end.reward,0);
    assert.equal(end.record.setup.units.filter(m=>m.team==='blue').length,3);
    assert.equal(end.record.setup.units.find(m=>m.icon==='SVG:ORACLE').maxHp,58);
    assert.equal(victory.history.filter(h=>h.record.result.winner==='red').length,4);
    assert.deepEqual(E.read(copy(E.pack(victory))),victory);
    assert.throws(()=>retry(victory));
    assert.throws(()=>later(victory));
    assert.throws(()=>fight(victory));
    assert.throws(()=>buy(victory,'train',victory.party[0].id));
  }
});

test('a planned route and tactic survive export, undo and rally without spending a turn or a roll',()=>{
  const original=E.start(3,'raven');
  const chosen=E.plan(original,1,'deadliest');
  assert.deepEqual(copy(original.plan),{road:0,tactic:'deadliest'});
  assert.deepEqual(copy(chosen.plan),{road:1,tactic:'deadliest'});
  assert.equal(chosen.actions.length,0);
  assert.deepEqual(E.read(copy(E.pack(chosen))),chosen);
  assert.deepEqual(E.undo(buy(chosen,'armor',chosen.party[0].id)),chosen);
  const lost=fight(chosen,1,'deadliest');
  assert.deepEqual(lost,fight(original,1,'deadliest'));
  assert.equal(lost.stage,'lost');
  assert.deepEqual(retry(lost).plan,chosen.plan);
  assert.deepEqual(E.read(copy(E.pack(retry(lost)))),retry(lost));
  const saved=copy(E.pack(chosen));
  delete saved.plan;
  assert.deepEqual(E.read(saved),original);
  for(const plan of [null,{}, {road:1,tactic:'constructor'},{road:'0',tactic:'weakest'},{road:0,tactic:['weakest']}])
    assert.throws(()=>E.read({...saved,plan}));
  assert.throws(()=>E.plan(lost,0,'deadliest'));
  const won=fight(E.start(1928,'watch'),0,'weakest');
  assert.equal(won.stage,'result');
  assert.deepEqual(copy(later(won).plan),{road:0,tactic:'weakest'});
});

test('the campaign ledger credits all fighters including recruits and fallen heroes',()=>{
  let s=buy(E.start(1928,'watch'),'armor','guard');
  for(let i=0;i<4;i++){
    if(i===1) s=buy(s,'recruit',E.recruits(s)[0].id);
    s=fight(s,0,'deadliest');
    if(i!==3) s=later(s);
  }
  assert.equal(s.stage,'won');
  const report=E.report(s);
  assert.equal(report.wins,4);
  assert.equal(report.rounds,20);
  assert.equal(report.damage,261);
  assert.equal(report.kills,12);
  assert.deepEqual(copy(report.crew.map(m=>[m.name,m.fights,m.damage,m.kills,m.hp])),[
    ['调查员',4,106,3,0], ['特警',4,82,3,7], ['喷射兵',4,73,6,9], ['爆破手',1,0,0,0]
  ]);
  assert.deepEqual(copy(report.honors),['一鼓作气']);
  assert.deepEqual(E.report(E.read(copy(E.pack(s)))),report);
});

test('a rally keeps the failed sortie in the diary, apart from the campaign totals',()=>{
  let s=E.start(6,'watch');
  const go=(road=0)=>{s=fight(s,road,'deadliest');};
  go(); s=later(s); go(); s=later(s); go();
  assert.equal(s.stage,'lost');
  s=retry(s);
  assert.equal(s.history.length,3);
  assert.ok(s.history[2].withdrawn);
  go(1); s=later(s); go();
  assert.equal(s.stage,'won');
  const report=E.report(s);
  assert.equal(report.wins,4);
  assert.ok(report.honors.includes('绝地反击'));
  assert.ok(report.honors.includes('原班人马'));
  assert.ok(!report.honors.includes('一鼓作气'));
  assert.equal(report.rounds,[0,1,3,4].reduce((total,i)=>total+s.history[i].record.result.rounds,0));
  assert.equal(report.kills,13);
  assert.equal(Math.max(...report.crew.map(m=>m.fights)),4);
  assert.deepEqual(E.report(E.read(copy(E.pack(s)))),report);
  const lost=fight(retry(fight(E.start(3,'raven'),1,'deadliest')),1,'deadliest');
  assert.equal(lost.stage,'lost');
  const last=E.report(lost);
  assert.equal(last.rounds,lost.history.at(-1).record.result.rounds);
  assert.equal(last.wins,0);
  assert.equal(last.honors.length,0);
  assert.ok(last.crew.every(m=>m.fights===1));
});

test('camp forecasts match initial target priorities, show ties and never sample a battle roll',()=>{
  const s=E.start(1928,'watch');
  const original=copy(E.pack(s));
  const fast=E.plan(s,0,'fastest');
  const alley=E.plan(s,1,'weakest');
  assert.deepEqual(copy(E.priorities(fast)),{
    red:['食尸鬼','食尸鬼 #2'], blue:['特警','调查员','喷射兵']
  });
  assert.deepEqual(copy(E.priorities(alley)),{red:['咒术师'],blue:['调查员']});
  assert.deepEqual(copy(E.pack(s)),original);
  for(const {id} of E.crews) for(const tactic of Object.keys(Arena.TACTICS)) for(const road of [0,1]) {
    const camp=E.plan(E.start(0,id),road,tactic);
    const before=fight(camp,road,tactic);
    const targets=E.priorities(camp);
    const turn=Replay.start(before.history[0].record).next();
    assert.ok(targets[turn.actor.team].includes(turn.target.name));
    assert.deepEqual(fight(camp,road,tactic),before);
  }
});

test('the downloadable camp save opens before the finale and reproduces the documented win',()=>{
  const sample=JSON.parse(readFileSync(new URL('../docs/expedition-1928.json',import.meta.url),'utf8'));
  const camp=E.read(sample);
  assert.equal(camp.stage,'camp');
  assert.equal(camp.chapter,3);
  assert.equal(camp.seed,1928);
  assert.equal(camp.crew,'watch');
  assert.deepEqual(copy(E.pack(camp)),sample);
  const end=E.act(camp,{type:'fight',...camp.plan});
  assert.equal(end.stage,'won');
  const total=E.report(end);
  assert.deepEqual([total.rounds,total.damage,total.kills],[20,261,12]);
});

test('story keeps legacy offers and can recruit every other human including the tank and the second scout',()=>{
  const {Arena,Expedition}=loadRules({packs:true});
  const cards=Arena.presets(native);
  const game=Expedition.build(cards);
  const extra=new Set(Arena.packs.filter(p=>p.front).map(p=>p.id));
  const classic=Expedition.build(cards.filter(c=>!extra.has(c.pack)));
  for(const seed of [0,19,52,75,113,1928,4294967295]){
    const s=game.start(seed,'watch');
    const offers=classic.recruits(s);
    assert.deepEqual(game.recruits(s).slice(0,offers.length),offers);
  }
  const names=new Set(cards.filter(c=>c.group==='human').map(c=>c.icon));
  const hired=new Set();
  const saved=JSON.parse(readFileSync(new URL('../docs/expedition-1928.json',import.meta.url),'utf8'));
  const story=game.read(saved);
  assert.deepEqual(copy(game.pack(story)),saved);
  assert.equal(game.report(game.act(story,{type:'fight',...story.plan})).damage,261);
  for (let seed=0;seed<900 && hired.size<names.size;seed++) {
    let s=game.start(seed,['watch','iron','raven'][seed%3]);
    s=game.act(s,{type:'fight',...s.plan});
    if (s.stage!=='result') continue;
    s=game.act(s,{type:'next'});
    for (const member of game.recruits(s)) {
      assert.ok(names.has(member.icon),member.name);
      assert.ok(!s.party.concat(s.fallen).some(other=>other.icon===member.icon));
      const addition=game.act(s,{type:'recruit',id:member.id});
      const unit=addition.party.at(-1);
      if (unit.icon==='SVG:TANK') assert.deepEqual([unit.maxHp,unit.armor,unit.weapon.name],[80,15,'120mm坦克炮(稳定)']);
      if (unit.icon==='CARD:scout') assert.notEqual(unit.id,'scout');
      if (!hired.has(unit.icon)) assert.deepEqual(game.read(copy(game.pack(addition))),addition);
      hired.add(unit.icon);
    }
  }
  assert.deepEqual(hired,names);
});
