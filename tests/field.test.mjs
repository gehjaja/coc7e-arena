import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadRules,weapons} from './game-source.mjs';

const {Arena,Replay,Endless,Sandbox}=loadRules({packs:true});
const cards=Arena.presets(weapons);
const S=Sandbox.build(cards);
const E=Endless.build(cards,()=>S);
const copy=x=>JSON.parse(JSON.stringify(x));
const sample=JSON.parse(readFileSync(new URL('../docs/endless-0.json',import.meta.url)));
const begin=(seed=0)=>E.start(seed,'north');
const load=s=>E.read(copy(E.pack(s)));
const roundtrip=s=>assert.deepEqual(load(s),s);
const tank=()=>{
  const camp=E.read(sample);
  return E.act(camp,{type:'recruit',id:'tank_120mm'});
};

test('each site lays out the actual route and formation at its advertised distance',()=>{
  const shapes=new Map(),distances=new Set();
  for(let seed=0;seed<35;seed++) for(const road of [0,1]) {
    const camp=E.plan(begin(seed),road,'weakest');
    const site=camp.routes[road];
    const {layout,battle}=E.openField(camp);
    const n=camp.party.length;
    const {units,walls,cover,rules}=layout;
    assert.equal(layout.blast,'all');
    assert.equal(layout.mode,'eliminate');
    assert.equal(rules.dodge,site.dodge);
    assert.deepEqual(copy(layout.tactics),{red:'weakest',blue:site.tactic});
    assert.deepEqual(copy(units.map(u=>u.name)),copy([...camp.party,...site.foes].map(u=>u.name)));
    assert.equal(S.band(S.distance(units[0].cell,units[n].cell)),site.distance);
    assert.ok(walls.length && cover.length);
    assert.equal(new Set([...walls,...units.map(u=>u.cell)]).size,walls.length+units.length);
    const shape=JSON.stringify([walls,cover]);
    if(shapes.has(site.scene)) assert.equal(shapes.get(site.scene),shape);
    shapes.set(site.scene,shape);
    distances.add(site.distance);
    assert.equal(battle.seed,E.act(camp,{type:'fight',...camp.plan}).history[0].record.setup.seed);
  }
  assert.equal(new Set(shapes.values()).size,3);
  assert.equal(distances.size,3);
});

test('a tank, wounds, individual upgrades and permanent and one-wave buffs carry over',()=>{
  const run=E.act(tank(),{type:'armor',id:'tank_120mm'});
  run.party[1].hp-=5;
  for(const buff of ['haste','fog','flare']) {
    const field=E.openField({...run,buff});
    const first=field.battle.units[1];
    assert.equal(first.name,'120mm 坦克');
    assert.equal(first.hp,run.party[1].hp);
    assert.equal(first.dex,run.party[1].dex+(buff==='haste'?20:0));
    assert.equal(first.skill,run.party[1].skill);
    assert.equal(first.armor,run.party[1].armor);
    assert.ok(S.radius(first.weapon)>0);
    assert.equal(field.layout.rules.redDice,buff==='flare'?1:0);
    assert.equal(field.layout.rules.blueDice,buff==='fog'?-1:0);
  }
});

test('leaving before an action is free, then the field locks the route and survives a save',()=>{
  const camp=E.plan(tank(),1,'random');
  const r=E.openField(camp);
  assert.strictEqual(E.progress(camp,r),camp);
  r.issue({type:'focus',slot:0,target:2});
  const first=E.progress(camp,r);
  assert.equal(first.stage,'field');
  assert.deepEqual(copy(first.field),{step:0,orders:[{type:'focus',slot:0,target:2,step:0}]});
  r.issue({type:'stance',slot:1,stance:'hold'});
  r.next();
  assert.equal(first.field.orders.length,1);
  const pending=E.progress(first,r);
  const file=E.pack(pending);
  assert.equal(file.version,2);
  assert.equal(file.field.step,1);
  assert.equal(file.field.orders.length,2);
  assert.equal(file.plan.road,1);
  assert.ok(!JSON.stringify(file).includes('units'));
  roundtrip(pending);
  assert.equal(E.canUndo(pending),false);
  assert.throws(()=>E.plan(pending,0,'weakest'));
  for(const type of ['fight','refresh','next','rally','sortie'])
    assert.throws(()=>E.act(pending,{type,...camp.plan}));
  const restored=E.openField(load(pending));
  assert.deepEqual(restored.events,r.events);
  assert.deepEqual(restored.orders,r.orders);
  restored.finish();
  r.finish();
  assert.deepEqual(restored.events,r.events);
  assert.deepEqual(E.progress(pending,restored),E.progress(camp,r));
});

test('the committed field report, casualties, rewards and replay are the actual board result',()=>{
  let wins=0,losses=0;
  for(let seed=0;seed<32;seed++) {
    const camp=E.plan(begin(seed),seed%2,'deadliest');
    const r=E.openField(camp);
    r.issue({type:'focus',slot:1,target:3});
    r.next();
    r.finish();
    const end=E.progress(camp,r);
    const {record,losses:fallen,reward}=end.history.at(-1);
    assert.equal(record.tactical,true);
    assert.equal(end.actions.at(-1).type,'sortie');
    assert.equal(E.pack(end).version,2);
    assert.equal('field' in end,false);
    assert.equal('plan' in E.pack(end),false);
    assert.equal(end.totals.rounds,r.battle.round);
    const red=r.battle.units.slice(0,camp.party.length);
    assert.equal(end.totals.kills,red.reduce((a,u)=>a+u.kills,0));
    assert.equal(end.totals.damage,red.reduce((a,u)=>a+u.totalDamageDealt,0));
    assert.deepEqual(end.party.map(m=>m.hp),red.filter(m=>m.hp>0).map(m=>m.hp));
    assert.deepEqual(fallen.map(m=>m.name),red.filter(m=>m.hp<=0).map(m=>m.name));
    assert.equal(record.result.winner,r.battle.winner);
    const replay=S.start(record.setup,{step:0,limit:record.result.steps,orders:record.orders});
    assert.equal(replay.battle.steps,0);
    replay.finish();
    assert.deepEqual(replay.events,r.events);
    roundtrip(end);
    if (r.battle.winner==='red') {
      assert.equal(end.stage,'result');
      assert.equal(end.supply,camp.supply+reward);
      assert.ok(E.rewards(end).length);
      const next=E.act(end,{type:'next',reward:E.rewards(end)[0].id});
      assert.equal(next.chapter,1);
      roundtrip(next);
      wins++;
    } else {
      assert.equal(end.stage,'lost');
      assert.equal(reward,0);
      const rally=E.act(end,{type:'rally'});
      assert.deepEqual(rally.party,camp.party);
      assert.equal(rally.stage,'camp');
      roundtrip(rally);
      losses++;
    }
  }
  assert.ok(wins && losses);
});

test('untrusted field saves cannot inject results, enemy commands, future steps or extra orders',()=>{
  const camp=begin();
  const r=E.openField(camp);
  r.issue({type:'focus',slot:0,target:3});
  const file=copy(E.pack(E.progress(camp,r)));
  const field=file.field;
  const order=field.orders[0];
  r.finish();
  const done=copy(E.pack(E.progress(camp,r)));
  const act=done.actions[0];
  assert.equal(act.type,'sortie');
  for(const bad of [
    {...file,version:1},{...file,field:null},{...file,field:undefined},{...file,plan:null},
    {...file,field:{...field,step:r.limit}},{...file,field:{...field,step:-1}},
    {...file,field:{step:0,orders:[]}},{...file,field:{step:1,orders:null}},
    {...file,field:{...field,orders:[null]}},
    {...file,field:{...field,orders:[{...order,slot:3,target:0}]}},
    {...file,field:{...field,orders:[{...order,step:1}]}},
    {...file,field:{...field,orders:Array(65).fill(order)}},
    {...done,version:1},{...done,actions:[{...act,step:1}]},
    {...done,actions:[{...act,step:act.step+1}]},
    {...done,actions:[{...act,orders:[{...order,slot:3,target:0}]}]},
    {...done,field}
  ]) assert.throws(()=>E.read(bad));
  const fake={winner:'blue',result:{units:[]},hp:2000};
  const record=E.read({...done,actions:[{...act,...fake}]});
  assert.deepEqual(copy(E.pack(record)),done);
  assert.throws(()=>Endless.build(cards).read(done),/沙盘/);
});

test('legacy games retain their format and do not create a sandbox',()=>{
  const quick=Endless.build(cards,()=>assert.fail('unexpected field load'));
  const run=quick.read(sample);
  assert.deepEqual(copy(quick.pack(run)),sample);
  const end=quick.act(run,{type:'fight',...run.plan});
  assert.equal(quick.pack(end).version,1);
  assert.deepEqual(quick.read(copy(quick.pack(end))),end);
});

test('a mixed campaign no longer needs the board once its last sortie leaves the replay window',()=>{
  const quick=Endless.build(cards,()=>assert.fail('expired sortie was loaded'));
  let run=E.start(72,'west');
  const field=E.openField(run);
  field.finish();
  run=E.progress(run,field);
  for(let wave=1;wave<=10;wave++) {
    assert.equal(run.stage,'result');
    run=E.act(run,{type:'next',reward:E.rewards(run)[0].id});
    assert.equal(E.pack(run).version,wave<10?2:1);
    roundtrip(run);
    if(wave===10) break;
    if(run.party.length<4 && run.supply>=4) run=E.act(run,{type:'recruit',id:E.recruits(run)[0].id});
    run=E.act(run,{type:'fight',...run.plan});
  }
  assert.deepEqual(quick.read(copy(E.pack(run))),run);
});

test('64 commands can still finish and replay, but an enemy order or 65th order cannot be committed',()=>{
  const camp=begin();
  const r=E.openField(camp);
  for(let i=0;i<64;i++) r.issue({slot:i%3,type:'stance',stance:'advance'});
  const full=E.progress(camp,r);
  roundtrip(full);
  r.issue({slot:0,type:'stop'});
  assert.throws(()=>E.progress(full,r));
  const restored=E.openField(full);
  restored.finish();
  roundtrip(E.progress(full,restored));
  const bad=E.openField(camp);
  bad.issue({slot:3,type:'stop'});
  assert.throws(()=>E.progress(camp,bad));
  bad.finish();
  assert.throws(()=>E.progress(camp,bad));
  assert.deepEqual(load(camp),camp);
});

function waveSix(seed) {
  const s=begin(seed);
  const checkpoint={chapter:5,supply:5,buff:null,boosts:s.boosts,
    party:s.party.map(({id,hp,plates,training})=>({id,hp,plates,training})),
    totals:{...s.totals,wins:5,rounds:12,kills:10,damage:80}};
  return E.read({...E.pack(s),checkpoint});
}

test('reinforced ranged monsters keep all three distance bands and effects after movement',()=>{
  const seen=new Set();
  for(const seed of [3,12,14,18,49,55,87,137]) {
    const run=waveSix(seed);
    const r=E.openField(run);
    for(const u of r.layout.units.slice(run.party.length)) {
      const card=cards.find(c=>c.key===u.cardId);
      if(!card || !Arena.damageSpec(card.weapon,'near').isRangedTier) continue;
      seen.add(u.cardId);
      for(const distance of Arena.DISTANCES) {
        const initial=Arena.damageSpec(card.weapon,distance);
        const current=Arena.damageSpec(u.weapon,distance);
        assert.equal(current.expr,'2+'+initial.expr,u.name+' '+distance);
        assert.equal(current.hasBurn,initial.hasBurn);
        assert.equal(current.hasStun,initial.hasStun);
      }
    }
  }
  assert.equal(seen.size,9);
});

test('every formation fits every terrain and range, including the 4 vs 6 late-game deployments',()=>{
  const run=begin();
  const party=run.party.concat(E.recruits(run)[0]);
  const foes=Array.from({length:6},(_,i)=>({...run.routes[0].foes[i%2],name:'守卫'+i}));
  for(const scene of [0,1,2]) for(const distance of Arena.DISTANCES) {
    for (let n=1;n<=4;n++) for(let m=2;m<=6;m++) {
      const site={...run.routes[0],scene,distance,foes:foes.slice(0,m)};
      const {layout}=E.openField({...run,party:party.slice(0,n),routes:[site]});
      const starts=layout.units.map(u=>u.cell);
      assert.equal(starts.length,n+m);
      assert.equal(new Set(starts.concat(layout.walls)).size,n+m+layout.walls.length);
      assert.equal(S.band(S.distance(starts[0],starts[n])),distance);
    }
  }
});

test('the after-action highlight is reconstructed from the real shots and never trusts a saved tally',()=>{
  const s=begin(10);
  const r=E.openField(s);
  r.finish();
  const end=E.progress(s,r);
  const {record}=end.history.at(-1);
  assert.deepEqual(copy(record.blast),{count:1,loss:0,peak:{step:3,hits:1}});
  const file=copy(E.pack(end));
  assert.ok(!('blast' in file.actions[0]));
  file.actions[0].blast={count:10000000};
  assert.deepEqual(E.read(file).history.at(-1).record.blast,record.blast);
  const risk=E.plan(s,1,'deadliest');
  const second=E.openField(risk);
  second.finish();
  const {blast}=E.progress(risk,second).history.at(-1).record;
  assert.equal(blast.count,3);
  assert.equal(blast.peak.step,9);
  assert.equal(blast.peak.hits,3);
  assert.ok(blast.loss>0);
});

test('the published guard save pauses one action before a real choice about friendly fire',()=>{
  const file=JSON.parse(readFileSync(new URL('../docs/endless-field.json',import.meta.url)));
  const pending=E.read(file);
  assert.deepEqual(copy(E.pack(pending)),file);
  assert.equal(pending.stage,'field');
  assert.equal(pending.field.step,6);
  const auto=E.openField(pending);
  assert.equal(auto.battle.upcoming().units[0].name,'榴弹兵');
  assert.equal(auto.finish(),'blue');
  assert.equal(auto.events[6].to,'J5');
  assert.equal(S.blastStats(auto.events).loss,16);
  const command=E.openField(pending);
  const target=S.suggest(command.layout,command.battle.units,0);
  assert.equal(command.battle.units[target].cell,'K5');
  command.issue({type:'focus',slot:0,target});
  assert.equal(command.finish(),'red');
  assert.equal(command.limit,7);
  const won=E.progress(pending,command);
  assert.equal(won.history.at(-1).record.blast.loss,0);
  assert.equal(won.party.length,3);
  roundtrip(won);
});
