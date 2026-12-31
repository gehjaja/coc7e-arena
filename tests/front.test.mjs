import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRules,weapons} from './game-source.mjs';

const {Arena,Replay,Endless,Sandbox}=loadRules({packs:true});
const cards=Arena.presets(weapons), board=Sandbox.build(cards);
const G=Endless.build(cards,()=>board,{frontline:true});
const old=Endless.build(cards,()=>board);
const copy=x=>JSON.parse(JSON.stringify(x));
const start=(seed=0,crew='north')=>G.start(seed,crew);
const go=(s,road=0,support='none')=>G.act(s,{type:'fight',road,support,tactic:'deadliest'});
const next=s=>G.act(s,{type:'next',reward:G.rewards(s)[0].id});
const roundtrip=s=>assert.deepEqual(G.read(copy(G.pack(s))),s);
const people=cards.filter(c=>c.group==='human');
const heavy=new Set(people.filter(c=>c.weapon.type==='联合防线').map(c=>c.key));
const foes=cards.filter(c=>c.group==='mythos');
const fresh=new Set(foes.filter(c=>Arena.isFrontPack(c.pack)).map(c=>c.icon));
const bossIds=['dunwich','star_spawn','hunting_horror','dagon','hydra'];

test('the fleet shortcut and the wave-five save reproduce the guide, including a tactical rescue',()=>{
  const crew=start(115,'east');
  const fleet=G.act(crew,{type:'recruit',id:'gunship'});
  assert.deepEqual(Array.from(fleet.party,u=>u.id),['mlrs','tank_120mm','missile_boat','gunship']);
  roundtrip(fleet);
  const file=JSON.parse(readFileSync(new URL('../docs/frontline-13.json',import.meta.url)));
  assert.deepEqual(copy(G.pack(G.drill())),file);
  assert.throws(()=>old.drill());
  const s=G.read(file);
  assert.deepEqual(copy(G.pack(s)),file);
  assert.equal(G.threat(s).id,'dagon');
  assert.ok(G.threat(s).blocked);
  assert.equal(s.front.signal,5);
  assert.equal(G.signalGain(s,0),0);
  assert.equal(G.signalGain(G.plan(s,1,'deadliest','lift'),1),1);
  assert.equal(G.signalGain(G.plan(s,1,'deadliest','salvo'),1),2);
  const ready=G.plan(s,0,'deadliest','none',true);
  const quick=G.act(ready,{type:'fight',...ready.plan});
  assert.equal(quick.front.recovered,1);
  const field=G.openField(ready);
  field.next();
  const halfway=G.progress(ready,field);
  roundtrip(halfway);
  field.finish();
  const won=G.progress(halfway,field);
  assert.equal(won.history.at(-1).record.result.steps,30);
  assert.equal(won.front.recovered,3);
  assert.equal(won.front.signal,5);
  assert.equal(won.party.length,4);
  assert.equal(won.history.at(-1).task.ok,false);
  roundtrip(won);
  roundtrip(next(won));
});

test('the fleet reaches West Pier with full intelligence and can save the tank by risking the boss aura',()=>{
  let s=G.act(start(115,'east'),{type:'recruit',id:'gunship'});
  for(const id of ['plate','drill','drill','bunker']) {
    const result=go(s);
    assert.equal(G.rewards(result)[0].id,id);
    s=next(result);
  }
  const high=G.plan(s,1,'deadliest');
  const file=JSON.parse(readFileSync(new URL('../docs/frontline-115.json',import.meta.url)));
  assert.deepEqual(file,copy(G.pack(high)));
  assert.equal(G.threat(high).id,'dunwich');
  assert.equal(high.routes[1].name,'西岸浮桥');
  assert.equal(high.front.intel,3);
  assert.equal(high.front.signal,5);
  for(const rescue of [false,true]) {
    const camp=G.plan(G.read(file),1,'deadliest','none',rescue);
    const r=G.act(camp,{type:'fight',...camp.plan});
    const last=r.history.at(-1);
    assert.equal(last.record.result.rounds,5);
    assert.equal(last.task.ok,true);
    assert.equal(r.supply,20);
    assert.deepEqual(Array.from(last.losses,m=>m.id),rescue?['tank_120mm','missile_boat']:['tank_120mm']);
    assert.equal(r.front.recovered,rescue?2:0);
    assert.equal(r.party.length,rescue?4:3);
    if(rescue) assert.ok(r.party.every(m=>m.hp===m.maxHp));
    roundtrip(r);
  }
});

function checkpoint(chapter=5,seed=0) {
  const base=start(seed);
  return {...copy(G.pack(base)),checkpoint:{chapter,boosts:base.boosts,supply:12,buff:null,
    party:base.party,front:{...base.front},totals:{...base.totals,rounds:chapter*3,wins:chapter}}};
}

test('frontline and classic saves have disjoint formats and validated pools',()=>{
  assert.equal(G.frontline,true);
  assert.equal(G.roster.length,79);
  assert.equal(old.roster.length,61);
  const camp=start(),classic=old.start(0,'north');
  assert.equal(G.pack(camp).format,'coc7e-arena-frontline');
  assert.throws(()=>old.read(G.pack(camp)));
  assert.throws(()=>G.read(old.pack(classic)));
  assert.throws(()=>old.plan(classic,0,'deadliest','lift'));
  assert.throws(()=>Endless.build(cards.filter(c=>c.pack!=='blockade'),()=>board,{frontline:true}));
  assert.throws(()=>G.armored(0,'dagon'));
  roundtrip(camp);
});

test('all 79 humans can start and reinforce, all 79 adversaries appear, and both routes showcase new threats',()=>{
  const starters=new Set(),recruited=new Set(),seen=new Set();
  for(let seed=0;seed<500;seed++) {
    const draft=G.draft(seed),s=start(seed),offers=G.recruits(s);
    assert.equal(new Set(draft.flatMap(c=>c.team.map(u=>u.id))).size,9);
    for (const {team} of draft) {
      assert.ok(team.some(m=>heavy.has(m.id)));
      team.forEach(u=>starters.add(u.id));
    }
    assert.ok(offers.some(m=>heavy.has(m.id)));
    for(const u of offers) {
      assert.ok(!s.party.some(m=>m.id===u.id));
      if(!recruited.has(u.id)) {
        const full=G.act(s,{type:'recruit',id:u.id});
        assert.equal(full.party[3].id,u.id);
        assert.deepEqual(G.undo(full),s);
      }
      recruited.add(u.id);
    }
    for(const r of [s,G.read(checkpoint(5,seed))]) {
      assert.notEqual(r.routes[0].mission.id,r.routes[1].mission.id);
      for(const site of r.routes) {
        assert.ok(site.foes.some(u=>fresh.has(u.icon)));
        assert.equal(new Set(site.foes.map(u=>u.icon)).size,site.foes.length);
        site.foes.forEach(u=>seen.add(u.icon));
      }
    }
  }
  const all=new Set(people.map(c=>c.key));
  assert.deepEqual(starters,all);
  assert.deepEqual(recruited,all);
  assert.deepEqual(seen,new Set(foes.map(c=>c.icon)));
  for(const id of all) {
    const match=G.armored(0xffffffff,id);
    assert.ok(start(match.seed,match.crew).party.some(u=>u.id===id));
  }
});

test('support previews affect both engines once, preserve purchases and are charged only at settlement',()=>{
  const camp=start(3);
  assert.equal(camp.front.signal,2);
  assert.equal(camp.plan.support,'none');
  for(const [id,cost] of [['none',0],['lift',1],['shield',1],['salvo',2]]) {
    const planned=G.plan(camp,0,'fastest',id);
    const s=G.plan(planned,1,'weakest');
    const field=G.openField(s);
    assert.equal(s.plan.support,id);
    assert.equal(s.front.signal,2);
    const bought=G.act(s,{type:'refresh'});
    assert.equal(bought.plan.support,id);
    assert.deepEqual(G.undo(bought),s);
    const result=G.act(s,{type:'fight',...s.plan});
    const {record,task}=result.history.at(-1);
    assert.equal(task.support,id);
    assert.equal(task.cost,cost);
    assert.equal(result.front.spent,cost);
    assert.equal(result.front.signal,2-cost+task.earned);
    for(const layout of [record.setup,field.layout]) {
      const units=layout.units;
      camp.party.forEach((u,i)=>{
        assert.equal(units[i].dex,u.dex+(id==='lift'?24:0));
        assert.equal(units[i].armor,u.armor+(id==='shield'?4:0));
        assert.equal(units[i].startHp,u.hp);
      });
      camp.routes[1].foes.forEach((u,i)=>{
        const enemy=units[camp.party.length+i];
        assert.equal(enemy.startHp??enemy.maxHp,id==='salvo'?Math.max(1,u.maxHp-12):u.maxHp);
        assert.equal(enemy.startHp,G.roads(s)[1].foes[i].startHp);
      });
    }
    assert.deepEqual(copy(Replay.read(copy(record))),copy(record));
    roundtrip(result);
    field.next();
    const midway=G.progress(s,field);
    assert.equal(midway.stage,'field');
    assert.equal(midway.front.signal,2);
    roundtrip(midway);
    const resumed=G.openField(G.read(copy(G.pack(midway))));
    resumed.finish();
    const final=G.progress(midway,resumed);
    assert.equal(final.front.spent,cost);
    assert.equal(final.history.at(-1).task.support,id);
    roundtrip(final);
  }
});

test('a single helicopter strike can finish an artillery-softened wave without a pending save',()=>{
  const s=G.plan(start(13),1,'weakest','salvo');
  const field=G.openField(s);
  field.next();
  const result=G.progress(s,field);
  assert.equal(result.stage,'result');
  assert.equal(result.front.spent,2);
  assert.equal(result.history[0].record.result.steps,1);
  assert.ok(!G.pack(result).field);
  assert.throws(()=>G.progress(result,field));
  roundtrip(result);
});

test('route objectives, signal cap, boss intelligence, and rally are derived from battle records',()=>{
  const covered=new Set(),failed=new Set();
  let rally=false;
  for(let seed=0;seed<150;seed++) for(const road of [0,1]) {
    const s=start(seed);
    const support=['none','lift','salvo'][seed%3];
    const end=go(s,road,support);
    const {task,record,losses}=end.history.at(-1);
    const {result}=record;
    assert.equal(task.mission,s.routes[road].mission.id);
    const conditions={safe:!losses.length,fast:result.rounds<=2,save:support==='none',
      lead:result.units[0][0]*2>=s.party[0].maxHp,team:end.party.length>=3,
      ace:result.units[0][6]>0,guard:s.party.reduce((n,u,i)=>n+u.hp-Math.max(0,result.units[i][0]),0)<=10};
    assert.ok(Object.hasOwn(conditions,task.mission));
    const success=result.winner==='red' && conditions[task.mission];
    assert.equal(task.ok,success);
    assert.equal(task.earned,success?1+road:0);
    if(success) assert.equal(task.earned,G.signalGain(G.plan(s,road,'deadliest',support),road));
    assert.equal(end.front.intel,+success);
    assert.equal(end.front.cleared,+success);
    if(success) covered.add(task.mission);
    else if(end.stage==='result') failed.add(task.mission);
    if(end.stage==='lost' && task.cost && !rally) {
      const again=G.act(end,{type:'rally'});
      assert.deepEqual(again.front,s.front);
      assert.equal(again.plan.support,support);
      roundtrip(again);
      roundtrip(go(again,1-road,'none'));
      rally=true;
    }
  }
  assert.ok(rally);
  assert.equal(covered.size,7);
  assert.ok(failed.size>=3);
});

test('every five waves a different named boss brings a real effect that three completed tasks cancel',()=>{
  const visited=new Set();
  for(let i=0;i<5;i++) {
    const base=i?G.read(checkpoint(i*5)):start();
    const threat=G.threat(base);
    visited.add(threat.id);
    const fight=blocked=>{
      // Advance just the generator to compare both possible states of this cycle.
      const won=go(base);
      const prev={...won,stage:'result',party:base.party,chapter:base.chapter+3,front:{...base.front,intel:blocked?3:2}};
      return next(prev);
    };
    const full=fight(false),weak=fight(true);
    assert.equal(G.threat(full).blocked,false);
    assert.equal(G.threat(weak).blocked,true);
    assert.throws(()=>G.plan(full,0,'deadliest','none',true));
    const rescue=G.plan(weak,0,'deadliest','none',true);
    assert.equal(G.threat(rescue).blocked,false);
    assert.deepEqual(rescue.routes,full.routes);
    assert.deepEqual(G.plan(rescue,0,weak.plan.tactic,'none',false),weak);
    for(const road of [0,1]) {
      const a=full.routes[road],b=weak.routes[road];
      assert.ok(a.boss);
      assert.equal(a.foes[0].cardId,threat.id);
      assert.deepEqual(a.foes.map(u=>u.icon),b.foes.map(u=>u.icon));
      const f=go(full,road).history.at(-1).record.setup,w=go(weak,road).history.at(-1).record.setup;
      const leader=f.units.at(-a.foes.length),normal=w.units.at(-b.foes.length);
      if(threat.id==='dunwich') assert.equal(leader.armor,normal.armor+5);
      if(threat.id==='star_spawn') assert.equal(leader.skill,Math.min(99,normal.skill+12));
      if(threat.id==='hunting_horror') assert.equal(leader.dex,normal.dex+18);
      if(threat.id==='dagon') assert.equal(leader.maxHp,normal.maxHp+18);
      if(threat.id==='hydra') assert.equal(Arena.readRules(f.rules).redDice,Arena.readRules(w.rules).redDice-1);
    }
  }
  assert.deepEqual(visited,new Set(bossIds));
});

test('rescue is a boss-only trade, costs the aura suppression and revives only on victory',()=>{
  const initial=start();
  assert.throws(()=>G.plan(initial,0,'fastest','none',true));
  assert.throws(()=>G.plan(initial,0,'fastest','none','false'));
  let won=false,lost=false;
  for(let seed=0;seed<150 && !(won && lost);seed++) {
    let s=start(seed);
    for(let n=0;n<4 && s.stage==='camp';n++) {
      if(s.party.length<4 && s.supply>=4) s=G.act(s,{type:'recruit',id:G.recruits(s)[0].id});
      const r=go(s);
      s=r.stage==='result'?next(r):r;
    }
    if(s.stage!=='camp' || s.front.intel<3) continue;
    const selected=G.plan(s,0,'fastest','none',true);
    const ready=G.plan(selected,1,'weakest','shield');
    assert.ok(ready.plan.rescue);
    roundtrip(ready);
    const result=G.act(ready,{type:'fight',...ready.plan});
    const {task,losses}=result.history.at(-1);
    assert.equal(task.blocked,false);
    assert.equal(task.rescue,true);
    roundtrip(result);
    if(result.stage==='lost'){
      assert.equal(task.recovered,0);
      const again=G.act(result,{type:'rally'});
      assert.equal(again.plan.rescue,true);
      roundtrip(again);
      lost=true;
    } else if(losses.length) {
      assert.equal(task.recovered,losses.length);
      assert.equal(result.front.recovered,losses.length);
      assert.equal(result.front.denied,0);
      assert.equal(result.totals.deaths,s.totals.deaths);
      assert.deepEqual(result.party.map(u=>u.id),s.party.map(u=>u.id));
      assert.ok(result.party.every(u=>u.hp===u.maxHp));
      const advance=next(result);
      assert.equal(advance.front.intel,0);
      assert.equal(advance.plan.rescue,false);
      roundtrip(advance);
      won=true;
    }
  }
  assert.ok(won && lost);
});

test('unaffordable or forged orders and malformed rotating checkpoints cannot mint support',()=>{
  const file=checkpoint();
  const s=G.read(file);
  for(const id of ['__proto__','',true,null,'naval',23]) {
    assert.throws(()=>G.plan(s,0,'fastest',id));
    assert.throws(()=>G.read({...file,plan:{...s.plan,support:id}}));
  }
  const point=file.checkpoint;
  for(const [k,v] of [['signal',-1],['signal',6],['signal',.4],['intel',1],['cleared',6],['spent',11],['denied',2]]) {
    assert.throws(()=>G.read({...file,checkpoint:{...point,front:{...point.front,[k]:v}}}));
  }
  const empty=G.read({...file,checkpoint:{...point,front:{...point.front,signal:0,spent:2}}});
  assert.throws(()=>go(empty,0,'lift'));
  assert.throws(()=>G.read({...G.pack(empty),plan:{...empty.plan,support:'salvo'}}));
  assert.throws(()=>G.read({...file,actions:[{type:'fight',road:0,tactic:'deadliest',support:'toString'}]}));
});

test('live task progress at each cursor agrees with the original result before rescue or healing',()=>{
  const seen=new Set();
  for(let i=0;i<55 && seen.size<7;i++) for(const road of [0,1]) {
    const camp=G.plan(start(i),road,'fastest',i%2?'lift':'none');
    const m=camp.routes[road].mission;
    if(seen.has(m.id)) continue;
    seen.add(m.id);
    const progress=G.objective(camp);
    const field=G.openField(camp);
    const first=progress(field.battle);
    assert.ok(first.includes(m.name));
    field.finish();
    const f=G.progress(camp,field);
    const quick=G.act(camp,{type:'fight',...camp.plan});
    for(const end of [quick,f]) {
      const entry=end.history.at(-1);
      const track=G.objective(end,entry);
      const replay=entry.record.tactical?board.start(entry.record.setup):Replay.start(entry.record);
      const battle=replay.battle??replay;
      assert.equal(track(battle),first);
      while(!battle.winner) replay.next();
      assert.equal(progress(battle),track(battle));
      assert.ok(track(battle).includes(entry.task.ok?'任务达成':'任务未达成'));
    }
  }
  assert.equal(seen.size,7);
});
