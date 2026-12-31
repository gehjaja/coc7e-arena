// Longer playthroughs for the storage bounds and balance notes in docs/performance.md.
// The three fixed policies exercise different paths. Their preferences are test inputs only.
import assert from 'node:assert/strict';
import {loadRules,weapons} from './game-source.mjs';

const {Arena,Endless,Sandbox}=loadRules({packs:true});
const tactical=process.argv[3]==='field';
const frontline=process.argv[4]==='front';
const cards=Arena.presets(weapons);
const board=tactical && Sandbox.build(cards);
const game=Endless.build(cards,()=>board,{frontline});
const samples=Number(process.argv[2]??125);
assert.ok(Number.isSafeInteger(samples) && samples>0 && samples<=0x100000000);
const preferred={tank_120mm:120,naval:90,sniper_m82:74,rocketeer:70,mortar:66,demolitionist:63,
  field_gun:62,minigun_m134:60,sapper:56,saw:44,swat_officer:42};
const rewards=['plate','radio','bunker','drill','ward','flare','haste','fog','repair','supply'];
function rank(m) {
  if (preferred[m.id]) return preferred[m.id];
  const maximum=Arena.damage(Arena.damageSpec(m.weapon,'near').expr,m.db).max;
  return m.armor+m.maxHp*.5+maximum*(m.weapon.attacks==='2'?2:1)*.6+m.skill*.1;
}
const teamScore=crew=>crew.team.reduce((n,u)=>n+rank(u),0);
const pick=units=>units.slice().sort((a,b)=>rank(b)-rank(a))[0];
const counts={runs:0,fights:0,rounds:0,checks:0,maxBytes:0,maxHistory:0,maxActions:0,maxWave:0};
if(tactical) Object.assign(counts,{orders:0,actions:0,blasts:0,incidents:0,draws:0});
if(frontline) Object.assign(counts,{tasks:0,spent:0,bosses:0,denied:0,rescues:0,recovered:0});
function check(s) {
  const file=JSON.stringify(game.pack(s));
  counts.checks++;
  counts.maxBytes=Math.max(counts.maxBytes,Buffer.byteLength(file));
  counts.maxHistory=Math.max(counts.maxHistory,s.history.length);
  counts.maxActions=Math.max(counts.maxActions,s.actions.length);
  counts.maxWave=Math.max(counts.maxWave,s.chapter+1);
  assert.ok(s.history.length<=(game.cycle+1)*2);
  assert.deepEqual(game.read(JSON.parse(file)),s,`seed ${s.seed}, wave ${s.chapter+1}, ${s.stage}`);
}

function play(seed,policy) {
  const choose=policy==='draft', improve=policy!=='basic';
  const teams=game.draft(seed);
  if (choose) teams.sort((a,b)=>teamScore(b)-teamScore(a));
  let s=game.start(seed,teams[0].id);
  const act=(type,fields={})=>{s=game.act(s,{type,...fields});};
  counts.runs++;
  // Limit the stress test itself even if a future balance change makes a squad invincible.
  for (let battle=0;battle<120;battle++) {
    if (choose && !s.refreshes && s.chapter%game.cycle!==2 && rank(pick(game.recruits(s)))<52) act('refresh');
    const offers=game.recruits(s);
    const m=choose?pick(offers):offers.find(u=>u.id==='tank_120mm')??offers[0];
    const lowest=s.party.slice().sort((a,b)=>rank(a)-rank(b))[0];
    const full=s.party.length===game.capacity;
    if (m && s.supply>=game.costs.recruit && (!full || m.id==='tank_120mm' || (choose && rank(m)>15+rank(lowest)))) {
      act('recruit',{id:m.id,replace:full?lowest.id:undefined});
    }
    if (improve) {
      for (const u of s.party) if (s.supply && u.hp<u.maxHp-2) act('medic',{id:u.id});
      if (s.supply>=2 && (s.chapter!==1 || s.supply>=3)) {
        const unit=choose ? pick(s.party.filter(u=>u.plates<2 || (u.training<2 && u.skill<95))) : s.party.find(u=>u.plates<2);
        if (unit) {
          const train=unit.plates===2 || (unit.id==='tank_120mm' && unit.skill<95 && unit.training<2);
          act(train?'train':'armor',{id:unit.id});
        }
      }
    }
    if (seed<4 || battle%5===0) check(s);
    const road=s.history.at(-1)?.withdrawn?1:0,tactic=choose?'fastest':'deadliest';
    if(frontline && improve) {
      const boss=game.bossWave(s.chapter);
      const order=s.routes[road].mission.id==='save' && !boss ? 'none' :
        s.front.signal>=2 && (boss || s.front.signal>=4) ? 'salvo' :
        s.front.signal ? (choose?'lift':'shield') : 'none';
      const rescue=choose && boss && s.front.intel>=game.intelGoal && s.chapter%10===4;
      s=game.plan(s,road,tactic,order,rescue);
    }
    if (tactical) {
      s=game.plan(s,road,tactic);
      let r=game.openField(s);
      if (choose) {
        for (const actor of r.battle.units.slice(0,s.party.length)) {
          const target=board.suggest(r.layout,r.battle.units,actor.slot);
          if (target!=null) r.issue({type:'focus',slot:actor.slot,target});
        }
      }
      r.next();
      if (!r.battle.winner && battle%5===0) {
        s=game.progress(s,r);
        check(s);
        const after=game.openField(s);
        assert.deepEqual(after.events,r.events);
        assert.deepEqual(after.orders,r.orders);
        r=after;
      }
      r.finish();
      s=game.progress(s,r);
      counts.orders+=r.orderCount;
      counts.actions+=r.battle.steps;
      counts.draws+=Number(r.battle.winner==='draw');
      for(const e of r.events) if(e.blast) {
        counts.blasts++;
        counts.incidents+=Number(e.blast.hits.some(h=>h.friendly && h.amount));
      }
    } else act('fight',{road,tactic});
    counts.fights++;
    if(s.front && s.stage==='result' && s.plan.rescue) counts.rescues++;
    counts.rounds+=s.history.at(-1).record.result.rounds;
    if (s.stage==='lost') {
      check(s);
      if (s.rallied) break;
      act('rally');
      check(s);
      continue;
    }
    if (seed<12 || battle%5===4 || battle%5===0) check(s);
    const options=game.rewards(s);
    assert.equal(new Set(options.map(r=>r.id)).size,3);
    if (choose) options.sort((a,b)=>rewards.indexOf(a.id)-rewards.indexOf(b.id));
    act('next',{reward:options[0].id});
    if (s.chapter%game.cycle===0) check(s);
  }
  check(s);
  if(frontline) {
    counts.tasks+=s.front.cleared;
    counts.spent+=s.front.spent;
    counts.bosses+=Math.floor(s.totals.wins/game.cycle);
    counts.denied+=s.front.denied;
    counts.recovered+=s.front.recovered;
  }
  return s.totals.wins;
}

for (const policy of ['basic','upgrade','draft']) {
  const wins=Array.from({length:samples},(_,seed)=>play(seed,policy)).sort((a,b)=>a-b);
  const mean=wins.reduce((sum,n)=>sum+n,0)/samples;
  console.log(policy,{samples,mean:Number(mean.toFixed(2)),min:wins[0],max:wins.at(-1)});
}
console.log(counts);
