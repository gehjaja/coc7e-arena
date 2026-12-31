// 无尽守港。快速出击使用 Replay，选择沙盘出击或读取对应档案时才需要沙盒。
function endlessModule(Arena,Replay,Expedition) {
  'use strict';
  const format='coc7e-arena-endless';
  const frontFormat='coc7e-arena-frontline';
  const crews=[{id:'north',name:'北堤队'},{id:'west',name:'西湾队'},{id:'east',name:'东港队'}];
  const cycle=5, capacity=4, maxSupply=30, maxRefresh=3;
  const {costs,improve,forecast}=Expedition;
  const tank='tank_120mm';
  const callSigns={
    ak_investigator:'调查员', swat_officer:'特警', tank_120mm:'120mm 坦克', sniper_m82:'狙击手',
    minigun_m134:'机枪手', flamethrower:'喷射兵', mobster_tommy:'走私客', demolitionist:'爆破手',
    cultist:'咒术师'
  };
  const projects=[
    {id:'plate',name:'复合装甲',text:'全队护甲 +1',icon:'shield',cap:4},
    {id:'drill',name:'协同训练',text:'全队技能 +5，最高 95',icon:'target',cap:4},
    {id:'radio',name:'前哨电台',text:'全队敏捷 +4',icon:'fast',cap:5},
    {id:'bunker',name:'地下掩体',text:'全队当前和上限生命 +4',icon:'aid',cap:5},
    {id:'ward',name:'战地医院',text:'每胜一波，全队回复 2 HP',icon:'aid',cap:3}
  ];
  const spoils=[
    {id:'supply',name:'打捞物资',text:'立即获得 4 物资',icon:'supply'},
    {id:'repair',name:'紧急救援',text:'全队回复 10 HP，物资 +1',icon:'aid'},
    {id:'flare',name:'照明弹',text:'下一波我方获得 1 个奖励骰',icon:'target'},
    {id:'haste',name:'抢占先机',text:'下一波全队敏捷 +20',icon:'fast'},
    {id:'fog',name:'烟幕掩护',text:'下一波敌方受到 1 个惩罚骰',icon:'shield'}
  ];
  const projectsById=new Map(projects.map(p=>[p.id,p]));
  const buffs=['haste','flare','fog'];
  const terrain=[
    ['西岸浮桥',0],['旧港灯塔',0],['风暴堤岸',0],['沉船峡湾',0],
    ['仓库街',1],['煤烟巷',1],['钟表长街',1],['旧城车站',1],
    ['遗迹深井',2],['封印地窖',2],['潮下石窟',2],['祭坛密道',2]
  ];
  // 堤岸留出射界，街区有两翼掩护，遗迹需要绕过中间的石柱。
  const fronts=[
    ['D1 D9 H2 H8 L1 L9','B5 E3 E7 G4 G6 J5 K3 K7 M5'],
    ['D2 D3 D7 D8 G2 H3 H7 I8 L2 L3 L7 L8','C5 E4 E6 F5 H4 H6 J5 K4 K6 M5'],
    ['C2 C8 F2 F8 H1 H4 H5 H6 H9 J2 J8 M2 M8','B4 B6 E5 G3 G7 I3 I7 K5 M4 M6']
  ];
  const orderLimit=64;
  const tactics=Object.keys(Arena.TACTICS);
  const check=(ok,msg='无尽档案数据无效')=>{ if (!ok) throw new Error(msg); };
  const integer=(n,min,max)=>Number.isSafeInteger(n) && n>=min && n<=max;
  function validSeed(seed) {
    check(integer(seed,0,0xffffffff),'无尽种子应为 0–4294967295 的整数');
    return seed;
  }
  // 开局、增援、两条路线、战利品和实战分别使用独立的随机序列。
  const roll=(seed,chapter,stream)=>Arena.seededRandom((seed+Math.imul(chapter+1,0x9e3779b1)+Math.imul(stream,0x85ebca6b))>>>0);
  function shuffle(items,rng) {
    const copy=items.slice();
    for(let i=copy.length-1;i>0;i--) {
      const j=Math.floor(rng()*(i+1));
      [copy[i],copy[j]]=[copy[j],copy[i]];
    }
    return copy;
  }
  const pick=(items,rng)=>items[Math.floor(rng()*items.length)];
  const bossWave=chapter=>(chapter+1)%cycle===0;
  const supply=(s,add)=>Math.min(maxSupply,s+add);
  const payout=(run,site)=>Math.min(maxSupply-run.supply,site.reward);
  const heal=(party,n)=>party.map(u=>({...u,hp:Math.min(u.maxHp,u.hp+n)}));
  const blankTotals=()=>({wins:0,rounds:0,kills:0,damage:0,deaths:0,hires:0,rallies:0,risks:0});
  const blankBoosts=()=>Object.fromEntries(projects.map(p=>[p.id,0]));

  // 联合防线有独立的种子池和档案。支援只写入本波战斗，整备阶段可反复预览。
  const maxSignal=5, intelGoal=3;
  const supports=[
    {id:'none',name:'保留',cost:0,text:'不花支援点',icon:'supply'},
    {id:'lift',name:'空降突袭',cost:1,text:'全队敏捷 +24',icon:'fast'},
    {id:'shield',name:'装甲掩护',cost:1,text:'全队护甲 +4',icon:'shield'},
    {id:'salvo',name:'舰炮齐射',cost:2,text:'全敌入场 −12 HP，最低 1',icon:'target'}
  ];
  const missions=[
    {id:'safe',name:'全员生还',text:'无人阵亡'},
    {id:'fast',name:'闪电战',text:'2 回合内取胜'},
    {id:'ace',name:'先锋出击',text:'首位队员至少击杀 1 名敌人'},
    {id:'guard',name:'钢铁防线',text:'全队合计损失不超过 10 HP'},
    {id:'save',name:'独立守线',text:'不调用支援'},
    {id:'lead',name:'护住先锋',text:'首位队员保留至少一半生命'},
    {id:'team',name:'坚守阵地',text:'至少 3 人生还'}
  ];
  // 回看与结算共用同一判定。实战单位为对象，回放摘要按固定次序存为数组。
  function taskScore(id,party,support,units,round) {
    const hp=i=>Math.max(0,units[i].hp??units[i][0]);
    if(id==='fast') return {met:round<=2,text:`回合 ${round} / 2`};
    if(id==='save') return {met:support==='none',text:support==='none'?'未用支援':'已用支援'};
    if(id==='ace') {
      const kills=units[0].kills??units[0][6];
      return {met:kills>0,text:`击杀 ${kills} / 1`};
    }
    if(id==='lead') {
      const min=Math.ceil(party[0].maxHp/2);
      return {met:hp(0)>=min,text:`HP ${hp(0)} · 至少 ${min}`};
    }
    if(id==='guard') {
      const loss=party.reduce((n,u,i)=>n+(u.startHp??u.hp??u.maxHp)-hp(i),0);
      return {met:loss<=10,text:`损失 ${loss} / 10 HP`};
    }
    const count=party.reduce((n,u,i)=>n+Number(hp(i)>0),0);
    const min=id==='safe'?party.length:3;
    return {met:count>=min,text:`生还 ${count} 人 · 至少 ${min}`};
  }
  function objective(run,entry) {
    const m=entry?missions.find(m=>m.id===entry.task.mission):run.routes[run.plan.road].mission;
    const party=entry?entry.record.setup.units.filter(u=>u.team==='red'):run.party;
    const support=entry?entry.task.support:run.plan.support;
    return battle=>{
      const score=taskScore(m.id,party,support,battle.units,battle.round);
      const result=battle.winner?(battle.winner==='red' && score.met?' · 任务达成':' · 任务未达成'):'';
      return m.name+' · '+score.text+result;
    };
  }
  const bosses=[
    {id:'dunwich',name:'无形屏障',text:'全敌护甲 +5',armor:5},
    {id:'star_spawn',name:'星辰共鸣',text:'全敌技能 +12，上限 99',skill:12},
    {id:'hunting_horror',name:'黑翼突袭',text:'全敌敏捷 +18',dex:18},
    {id:'dagon',name:'怒涛',text:'全敌生命 +18',hp:18},
    {id:'hydra',name:'深海低语',text:'我方 1 颗惩罚骰',penalty:1}
  ];
  function frontBoss(seed,chapter,front,rescue) {
    const index=(seed+Math.floor(chapter/cycle))%bosses.length;
    return {...bosses[index],blocked:front.intel>=intelGoal && !rescue};
  }
  function signalGain(run,road,cost=supports.find(s=>s.id===run.plan.support).cost) {
    return Math.min(maxSignal-run.front.signal+cost,1+road);
  }
  function resolveTask(run,site,last,won) {
    const {front,plan}=run;
    const {cost}=supports.find(p=>p.id===plan.support);
    const {units,rounds}=last.record.result;
    const ok=won && taskScore(site.mission.id,run.party,plan.support,units,rounds).met;
    const earned=ok?signalGain(run,plan.road,cost):0;
    const rescue=plan.rescue;
    const blocked=site.boss && front.intel>=intelGoal && !rescue;
    const recovered=rescue && won?last.losses.length:0;
    last.task={mission:site.mission.id,support:plan.support,cost,ok,earned,blocked,rescue,recovered};
    return {signal:front.signal-cost+earned,spent:front.spent+cost,cleared:front.cleared+Number(ok),
      intel:Math.min(intelGoal,front.intel+Number(ok && !site.boss)),
      denied:front.denied+Number(won && blocked),recovered:front.recovered+recovered};
  }

  function build(presets,getBoard,{frontline=false}={}) {
    const allies=new Map(), foes=[], vanguard=new Set(), arrivals=new Set();
    for(const spec of presets) {
      const extra=Arena.isFrontPack(spec.pack);
      if(!frontline && extra) continue;
      const human=spec.group==='human';
      const unit=Arena.readUnit({...spec,team:human?'red':'blue',name:callSigns[spec.key]??spec.name},0);
      if(human) allies.set(spec.key,unit);
      else foes.push(unit);
      if(extra && human && typeof spec.weapon==='object' && Arena.frontWeapons.some(w=>w.name===spec.weapon.name))
        vanguard.add(spec.key);
      if(extra && !human) arrivals.add(unit);
    }
    const roster=Array.from(allies.keys());
    const heavy=frontline?[...vanguard]:roster.filter(id=>['炮术','重武器','机枪','爆破'].includes(allies.get(id).weapon.skill) ||
      ['sniper_m82','demolitionist'].includes(id));
    const scouts=foes.filter(m=>m.maxHp<25 && m.armor<5);
    const leaders=foes.filter(m=>m.maxHp>=25);
    const captains=new Map(foes.map(m=>[m.cardId,m]));
    // 卡包请求失败时主战场保留经典阵容。切勿按缩水后的牌池重算同一种子。
    check(roster.length>=9 && heavy.length>=3 && allies.has(tank) && leaders.length && scouts.length>=4 &&
      (!frontline || (arrivals.size===18 && vanguard.size===12 && bosses.every(b=>captains.has(b.id)))),
      '完整卡包尚未载入，请刷新页面后再进入无尽模式');
    function threat(run) {
      const boss=frontBoss(run.seed,run.chapter,run.front,run.plan.rescue);
      return {...boss,foe:captains.get(boss.id)};
    }
    function member(id,boosts,plates=0,training=0) {
      const u=allies.get(id);
      check(u,'不存在的守港队员');
      const maxHp=u.maxHp+4*boosts.bunker;
      return {...u,id,maxHp,hp:maxHp,plates,training,armor:u.armor+boosts.plate+2*plates,
        dex:u.dex+4*boosts.radio,skill:Math.min(95,u.skill+5*boosts.drill+10*training)};
    }
    function draft(seed) {
      const rng=roll(validSeed(seed),0,1);
      const guns=shuffle(heavy,rng).slice(0,3);
      const others=shuffle(roster.filter(id=>!guns.includes(id)),rng);
      const boosts=blankBoosts();
      return crews.map((c,i)=>({...c,team:[guns[i],others[i*2],others[i*2+1]].map(id=>member(id,boosts))}));
    }

    // 找到一次真实抽卡，手动输入同一种子也能复现整队。
    function armored(seed,id=tank) {
      validSeed(seed);
      check(allies.has(id) && (frontline || id===tank),'找不到这名守港队员');
      for(let i=0;i<1024;i++) {
        const n=(seed+i)>>>0;
        const squad=draft(n).find(c=>c.team.some(m=>m.id===id));
        if(squad) return {seed:n,crew:squad.id};
      }
      throw new Error('本批种子未找到指定队员，请再试一次');
    }

    // 增伤写入各段骰式。快速出击读取路线对应的一段，沙盘移动后按当前距离取值。
    function enemy(u,tier,boss,aura) {
      const extra=Math.min(45,tier*2+(boss?5:0));
      let weapon=u.weapon;
      if (extra) {
        const {expr,isRangedTier,hasStun,hasBurn}=Arena.damageSpec(weapon,'near');
        const base=isRangedTier ? Arena.DISTANCES.map(d=>extra+'+'+Arena.damageSpec(weapon,d).expr).join('/') :
          extra+'+'+expr;
        const damage=base+(hasStun?'+眩晕':'')+(hasBurn?'+燃烧':'');
        weapon={...weapon,damage};
        delete weapon.dmg_expr;
      }
      return Arena.readUnit({...u,weapon,name:(boss?'首领 · ':'')+u.name,
        maxHp:Math.min(9999,u.maxHp+(boss?34:0)+tier*(boss?12:3)+(aura?.hp??0)),
        armor:u.armor+Math.min(8,Math.floor(tier/2))+(boss?2:0)+(aura?.armor??0),
        dex:Math.min(110,u.dex+tier*2)+(aura?.dex??0),
        skill:Math.min(99,Math.min(94,u.skill+tier*2+(boss?8:0))+(aura?.skill??0))
      },0);
    }
    function routes(seed,chapter,front,rescue=false) {
      const tier=Math.floor(chapter/cycle), step=chapter%cycle;
      const boss=bossWave(chapter);
      const rng=roll(seed,chapter,2), sites=shuffle(terrain,rng), distances=shuffle(Arena.DISTANCES,rng);
      const omen=boss && front && frontBoss(seed,chapter,front,rescue);
      const aura=omen && !omen.blocked ? omen : null;
      const leader=omen?captains.get(omen.id):boss?pick(leaders,rng):null;
      const tasks=front && shuffle(missions,roll(seed,chapter,12));
      return [0,1].map(road=>{
        const die=roll(seed,chapter,3+road);
        const [name,scene]=sites[road];
        const distance=distances[road];
        const count=Math.min(5,[2,3,3,4,3][step]+Math.min(tier,2))+road;
        const pool=!tier && step<3 ? scouts : foes;
        const candidates=shuffle(pool.filter(u=>u!==leader),die);
        const team=candidates.slice(0,count-Number(boss));
        if(front && !leader && !team.some(u=>arrivals.has(u)))
          team[team.length-1]=candidates.find(u=>arrivals.has(u));
        if (leader) team.unshift(leader);
        const tactic=road ? pick(tactics,die) : pick(['random','strongest','heaviest'],die);
        return {name,scene,tactic,distance,boss,reward:(road?5:3)+(boss?2:0),
          ...(front?{mission:tasks[road],penalty:aura?.penalty??0}:{}),
          dodge:road===1 && die()<.4,foes:team.map((u,i)=>enemy(u,tier,boss && i===0,aura))};
      });
    }
    function camp(run) {
      const {seed,chapter,party}=run;
      const deck=shuffle(roster.filter(id=>!party.some(m=>m.id===id)),roll(seed,chapter,5));
      const at=deck.indexOf(tank);
      if(chapter%cycle===2 && at>0) [deck[0],deck[at]]=[deck[at],deck[0]];
      if(frontline && !deck.slice(0,3).some(id=>vanguard.has(id))) {
        const i=deck.findIndex(id=>vanguard.has(id));
        [deck[2],deck[i]]=[deck[i],deck[2]];
      }
      const plan={road:0,tactic:run.plan.tactic,...(frontline?{support:'none',rescue:false}:{})};
      return {...run,stage:'camp',plan,routes:routes(seed,chapter,run.front),
        deck,refreshes:0,prior:null};
    }
    function start(seed,crew) {
      const squad=draft(seed).find(c=>c.id===crew);
      check(squad,'起始小队不存在');
      return camp({seed,crew,chapter:0,party:squad.team,plan:{tactic:'deadliest'},supply:5,
        ...(frontline?{front:{signal:2,intel:0,cleared:0,spent:0,denied:0,recovered:0}}:{}),
        boosts:blankBoosts(),buff:null,rallied:false,totals:blankTotals(),history:[],actions:[],
        checkpoint:null,pending:null});
    }
    function plan(run,road,tactic,support=run.plan.support,rescue=run.plan.rescue) {
      check(run.stage==='camp' && (road===0 || road===1) && typeof tactic==='string' && Object.hasOwn(Arena.TACTICS,tactic),'路线或战术无效');
      if(frontline) {
        const order=supports.find(s=>s.id===support);
        check(order && order.cost<=run.front.signal,'支援指令无效或支援点不足');
        check(typeof rescue==='boolean' && (!rescue || (bossWave(run.chapter) && run.front.intel>=intelGoal)),
          '搜救需要在首领波集齐情报');
        const sites=rescue===run.plan.rescue?run.routes:routes(run.seed,run.chapter,run.front,rescue);
        return {...run,routes:sites,plan:{road,tactic,support,rescue}};
      }
      check(support===undefined && rescue===undefined);
      return {...run,plan:{road,tactic}};
    }
    function recruits(run) {
      const i=run.refreshes*3;
      return run.deck.slice(i,i+3).filter(Boolean).map(id=>member(id,run.boosts));
    }
    const canRefresh=run=>run.refreshes<maxRefresh && run.deck.length>3*(run.refreshes+1);
    const refreshCost=run=>run.refreshes===0?0:1;
    function purchase(run,{type,id,replace}) {
      const cost=type==='refresh'?refreshCost(run):costs[type];
      check(run.supply>=cost,'物资不足');
      const next={...run,supply:run.supply-cost};
      let action={type,id};
      if (type==='refresh') {
        check(canRefresh(run),'本波刷新已用尽');
        next.refreshes++;
        action={type};
      } else if(type==='recruit') {
        const candidate=recruits(run).find(m=>m.id===id);
        check(candidate,'本批没有这名队员');
        const full=run.party.length===capacity;
        const index=full?run.party.findIndex(m=>m.id===replace):run.party.length;
        check(full?index>=0:replace===undefined,'请选择要替换的队员');
        if(full) action.replace=replace;
        next.party=run.party.slice();
        next.party[index]=candidate;
        next.deck=run.deck.map(key=>key===id?null:key);
        next.totals={...run.totals,hires:run.totals.hires+1};
      } else {
        const i=run.party.findIndex(m=>m.id===id);
        check(i>=0,'队员不在队伍中');
        next.party=run.party.slice();
        next.party[i]=improve(run.party[i],type);
      }
      next.actions=run.actions.concat(action);
      return next;
    }
    function roads(run) {
      if(run.plan.support!=='salvo') return run.routes;
      return run.routes.map(r=>({...r,foes:r.foes.map(u=>({...u,startHp:Math.max(1,u.maxHp-12)}))}));
    }
    function deployParty(run) {
      const {support}=run.plan;
      const dex=(run.buff==='haste'?20:0)+(support==='lift'?24:0);
      return run.party.map(m=>({...m,startHp:m.hp,dex:m.dex+dex,armor:m.armor+(support==='shield'?4:0)}));
    }
    function setup(run) {
      const {road,tactic}=run.plan;
      const site=roads(run)[road];
      const rng=roll(run.seed,run.chapter,8+road+(run.rallied?2:0));
      return {format:'coc7e-arena',version:1,seed:Math.floor(rng()*0x100000000),
        name:`${frontline?'联合防线':'无尽守港'} · 第 ${run.chapter+1} 波 · ${site.name}`,distance:site.distance,
        rules:{dodge:site.dodge,redDice:(run.buff==='flare'?1:0)-(site.penalty??0),blueDice:run.buff==='fog'?-1:0},
        tactics:{red:tactic,blue:site.tactic},units:[...deployParty(run),...site.foes]};
    }
    function validateOrders(run,orders) {
      check(Array.isArray(orders) && orders.length<=orderLimit &&
        orders.every(cmd=>integer(cmd?.slot,0,run.party.length-1)),'沙盘只接受我方指令，每波最多 64 条');
    }
    function openField(run) {
      check(run.stage==='camp' || run.stage==='field','当前无法出击');
      const board=getBoard?.();
      check(board,'沙盘尚未载入');
      const site=run.routes[run.plan.road];
      const layout=board.adopt(setup(run));
      const [left,right]={near:[5,8],mid:[4,10],far:[1,12]}[site.distance];
      const rows=[5,4,6,3,7,5];
      layout.units.forEach((u,i)=>{
        const j=i-run.party.length;
        const x=j<0 ? left-Number(i===3) : right+Number(j===5);
        const y=j<0 ? [5,3,7,6][i] : rows[j];
        u.cell=board.coord((y-1)*board.width+x);
      });
      const [walls,cover]=fronts[site.scene];
      const field=run.field;
      if(field) validateOrders(run,field.orders);
      return board.start({...layout,version:2,blast:'all',walls:walls.split(' '),cover:cover.split(' ')},
        field && {...field,limit:field.step});
    }
    const position=({step,orders})=>({step,orders:orders.map(o=>({...o}))});
    // 实战只存游标和指令。读档时从路线、队员和种子重建地图，战果由引擎复算。
    function progress(run,session) {
      check(run.stage==='camp' || run.stage==='field','本波已结算');
      const {battle,orders}=session;
      validateOrders(run,orders);
      if (!battle.steps && !orders.length) return run;
      const field=position({step:battle.steps,orders});
      if(!battle.winner) return {...run,stage:'field',field};
      const {field:pending,...camp}=run;
      const record={tactical:true,setup:session.layout,result:Replay.resultOf(battle),orders:field.orders,
        blast:getBoard().blastStats(session.events)};
      return settle(camp,record,{type:'sortie',...run.plan,...field});
    }
    function settle(run,record,action) {
      const {road}=run.plan;
      const site=run.routes[road];
      const won=record.result.winner==='red';
      const total={...run.totals},party=[],losses=[];
      total.rounds+=record.result.rounds;
      run.party.forEach((m,i)=>{
        const [hp,,,,,damage,kills]=record.result.units[i];
        total.damage+=damage;
        total.kills+=kills;
        (hp>0?party:losses).push({...m,hp});
      });
      total.deaths+=losses.length;
      if (won) { total.wins++; total.risks+=road; }
      const reward=won?payout(run,site):0;
      const last={chapter:run.chapter,record,road,losses,reward,name:site.name,boss:site.boss};
      const prior=won||run.rallied ? null : {party:run.party,totals:run.totals};
      if(frontline && prior) prior.front=run.front;
      const update=frontline?{front:resolveTask(run,site,last,won)}:{};
      // 任务按战斗结束瞬间判定。搜救不改回放或击杀数，按入场顺序带回本波整队。
      if(won && run.plan.rescue) {
        total.deaths-=losses.length;
        party.splice(0,party.length,...run.party.map(m=>({...m,hp:m.maxHp})));
      }
      return {...run,...update,prior,stage:won?'result':'lost',supply:run.supply+reward,totals:total,party,
        history:run.history.concat(last),actions:run.actions.concat(action)};
    }

    // 两项长期建设和一项当波补给；击退首领会优先提供三项建设。
    function rewards(run) {
      if(run.stage!=='result') return [];
      const rng=roll(run.seed,run.chapter,6);
      const available=shuffle(projects.filter(p=>run.boosts[p.id]<p.cap),rng);
      const other=shuffle(spoils.filter(p=>p.id==='repair'?run.party.some(m=>m.hp<m.maxHp):
        p.id!=='supply' || run.supply<maxSupply),rng);
      const count=bossWave(run.chapter)?3:2;
      return available.slice(0,count).concat(other).slice(0,3);
    }
    function advance(run,id) {
      const choice=rewards(run).find(p=>p.id===id);
      check(choice,'请选择本波提供的奖励');
      const {chapter}=run,boosts={...run.boosts};
      if(projectsById.has(id)) boosts[id]++;
      const party=run.party.map(m=>{
        const u=member(m.id,boosts,m.plates,m.training);
        u.hp=m.hp+u.maxHp-m.maxHp;
        return u;
      });
      const last={...run.history.at(-1),choice:id};
      const next={...run,chapter:chapter+1,boosts,buff:buffs.includes(id)?id:null,
        supply:supply(run.supply,id==='supply'?4:id==='repair'?1:0),
        party:heal(party,run.boosts.ward*2+(id==='repair'?10:0)),rallied:bossWave(chapter)?false:run.rallied,
        history:run.history.slice(0,-1).concat(last),actions:run.actions.concat({type:'next',reward:id})};
      if(bossWave(chapter)) {
        if(frontline) next.front={...run.front,intel:0};
        rotate(next);
      }
      return camp(next);
    }
    function act(run,action) {
      const type=action?.type;
      check(typeof type==='string','无效的无尽指令');
      if (run.stage==='camp') {
        if(type==='refresh'||Object.hasOwn(costs,type)) return purchase(run,action);
        if(type==='fight' || type==='sortie') {
          const camp=plan(run,action.road,action.tactic,action.support,action.rescue);
          if(type==='fight') return settle(camp,Replay.simulate(setup(camp)),{type,...camp.plan});
          const session=openField({...camp,field:action});
          check(session.battle.winner,'沙盘战斗尚未结束');
          return progress(camp,session);
        }
      }
      if (type==='next' && run.stage==='result') return advance(run,action.reward);
      if (type==='rally' && run.stage==='lost' && run.prior) {
        const {party,totals}=run.prior;
        return {...run,...(frontline?{front:run.prior.front}:{}),stage:'camp',prior:null,rallied:true,party,totals:{...totals,rallies:totals.rallies+1},
          history:run.history.slice(0,-1).concat({...run.history.at(-1),withdrawn:true}),actions:run.actions.concat({type})};
      }
      throw new Error('此阶段无法执行该操作');
    }
    // 每五波滚动一次。保留上一轮完整的五波和当前轮，老战斗只占累计计数。
    function rotate(run) {
      if(run.pending) {
        run.checkpoint=run.pending.state;
        run.history=run.history.filter(h=>h.chapter>=run.checkpoint.chapter);
        run.actions=run.actions.slice(run.pending.offset);
      }
      const {chapter,supply,boosts,buff,totals,party}=run;
      run.pending={offset:run.actions.length,state:{chapter,supply,boosts,buff,totals,
        ...(frontline?{front:{...run.front}}:{}),
        party:party.map(({id,hp,plates,training})=>({id,hp,plates,training}))}};
    }
    function pack(run) {
      const {seed,crew,checkpoint,actions,field}=run;
      const version=field || actions.some(a=>a.type==='sortie') ? 2 : 1;
      return {format:frontline?frontFormat:format,version,seed,crew,...(checkpoint?{checkpoint}:{}),
        actions:actions.map(a=>a.type==='sortie'?{...a,...position(a)}:{...a}),
        ...(run.stage==='camp' || field ? {plan:{...run.plan}} : {}),...(field?{field:position(field)}:{})};
    }
    function restore(run,point) {
      const {chapter,totals,party,supply,buff}=point??{};
      check(integer(chapter,cycle,Number.MAX_SAFE_INTEGER-100) && chapter%cycle===0);
      check(integer(supply,0,maxSupply) && (buff===null || buffs.includes(buff)));
      const boosts=blankBoosts();
      for(const {id,cap} of projects) {
        const value=point.boosts?.[id];
        check(integer(value,0,cap));
        boosts[id]=value;
      }
      check(Object.values(boosts).reduce((a,b)=>a+b,0)<=chapter);
      const stats=blankTotals();
      for(const k of Object.keys(stats)) {
        check(integer(totals?.[k],0,Number.MAX_SAFE_INTEGER));
        stats[k]=totals[k];
      }
      check(stats.wins===chapter && stats.risks<=chapter && stats.rallies<=chapter/cycle &&
        stats.rounds>=chapter && stats.rounds<=chapter*Arena.MAX_ROUNDS &&
        stats.kills<=6*chapter && stats.hires<=chapter*12);
      check(Array.isArray(party) && integer(party.length,1,capacity) && new Set(party.map(m=>m?.id)).size===party.length);
      check(stats.deaths+party.length<=3+stats.hires);
      const team=Array.from(party,m=>{
        check(integer(m?.plates,0,2) && integer(m.training,0,2));
        const u=member(m.id,boosts,m.plates,m.training);
        check(integer(m.hp,1,u.maxHp));
        return {...u,hp:m.hp};
      });
      const state={...run,chapter,supply,boosts,buff,totals:stats,party:team};
      const checkpoint={chapter,supply,boosts,buff,totals:stats,party:team.map(({id,hp,plates,training})=>({id,hp,plates,training}))};
      if(frontline) {
        const {signal,intel,spent,cleared,denied,recovered}=point.front??{};
        check(integer(signal,0,maxSignal) && intel===0 && integer(cleared,0,chapter) &&
          integer(spent,0,chapter*2) && integer(denied,0,chapter/cycle) &&
          integer(recovered,0,(chapter/cycle-denied)*(capacity-1)) &&
          (denied+Math.ceil(recovered/(capacity-1)))*intelGoal<=cleared &&
          signal+spent<=2+cleared+Math.min(stats.risks,cleared) && signal+spent>=Math.min(maxSignal,2+cleared));
        state.front=checkpoint.front={signal,intel,spent,cleared,denied,recovered};
      } else check(!Object.hasOwn(point,'front'));
      return camp({...state,checkpoint});
    }
    function read(file) {
      check(file?.format===(frontline?frontFormat:format) && Array.isArray(file.actions) && file.actions.length<=512,
        '无尽档案格式或版本不符');
      const active=Object.hasOwn(file,'field');
      const sorties=file.actions.filter(a=>a?.type==='sortie').length;
      check(file.version===(active || sorties ? 2 : 1) && sorties<=2*(cycle+1),'无尽档案格式或版本不符');
      let run=start(file.seed,file.crew);
      if(Object.hasOwn(file,'checkpoint')) run=restore(run,file.checkpoint);
      for (const action of file.actions) run=act(run,action);
      if(Object.hasOwn(file,'plan')) run=plan(run,file.plan?.road,file.plan?.tactic,file.plan?.support,file.plan?.rescue);
      if(!active) return run;
      check(file.field && file.plan && run.stage==='camp');
      const session=openField({...run,field:file.field});
      check(!session.battle.winner && (session.battle.steps || session.orders.length),'沙盘进度无效');
      return progress(run,session);
    }
    const canUndo=run=>{
      const last=run.actions.at(-1)?.type;
      return run.stage==='camp' && (last==='refresh' || Object.hasOwn(costs,last));
    };
    function undo(run) {
      check(canUndo(run),'没有可撤销的整备');
      return read({...pack(run),actions:run.actions.slice(0,-1)});
    }
    // 与 docs/frontline-13.json 同一场战斗。演练也从第一波复算，不伪造首领、队伍或情报。
    function drill() {
      check(frontline);
      let run=act(start(13,'east'),{type:'recruit',id:'howitzer'});
      for(const reward of ['ward','plate','radio','ward']) {
        run=act(run,{type:'fight',...run.plan});
        run=act(run,{type:'next',reward});
      }
      return run;
    }
    return {start,plan,act,draft,armored,drill,recruits,read,pack,undo,canUndo,crews,costs,projects,spoils,capacity,
      maxSupply,maxRefresh,canRefresh,refreshCost,cycle,bossWave,roster,rewards,payout,openField,progress,orderLimit,
      frontline,threat,deployParty,objective,signalGain,supports,maxSignal,intelGoal,
      choices:()=>roster.map(id=>({id,name:allies.get(id).name,heavy:vanguard.has(id)})),
      roads,priorities:run=>forecast(setup(run)),report:run=>({...run.totals})};
  }
  function createView(game,{art,icon,heading,firepower,escapeHtml,download,portraitArt}) {
    const badges=new Map([...projects,...spoils].map(p=>[p.id,p]));
    const squad=run=>crews.find(c=>c.id===run.crew).name;
    const wave=run=>run.chapter+1;
    const name=game.frontline?'联合防线':'无尽守港';
    const brief=s=>`${name} · 第 ${wave(s)} 波 · ${s.stage==='camp'?'整备中':s.stage==='field'?'沙盘指挥中':s.stage==='result'?'已守住':s.rallied?'守港结束':'可重整'}`;
    // tools/expedition-atlas.mjs 将每组九张卡按四列打包。经典头像沿用首页的两张图。
    const columns=12;
    const positions=new Map();
    const position=(index,total)=>((index+.5)*1.02-.5)*100/(total*1.02-1)+'%';
    for(const front of game.frontline?[false,true]:[false]) {
      const packs=Arena.packs.filter(p=>!!p.front===front),rows=Math.ceil(packs.length/4)*3;
      packs.forEach(({cards},i)=>cards.forEach((card,j)=>{
        const x=position(i%4*3+j%3,columns);
        const y=position(Math.floor(i/4)*3+Math.floor(j/3),rows);
        positions.set(card.key,{sheet:front?'front-art':'squad-art',
          style:`background-position:${x} ${y};background-size:${columns*102}% ${rows*102}%`});
      }));
    }
    function portrait(unit) {
      const pos=positions.get(unit.cardId);
      if (!pos) return portraitArt(unit.icon);
      return `<span aria-hidden="true">${escapeHtml(unit.name[0])}</span><span aria-hidden="true" class="portrait-art ${pos.sheet}" style="${pos.style}"></span>`;
    }

    // 这里只列文学出处与本游戏的战术提示，不复刻规则书数据。
    const dream='梦寻秘境卡达斯', time='超越时间之影';
    const entries=new Map([
      ['elder_thing',['疯狂山脉','厚甲挡得住零散命中。它能连续缠击两次，试试用单发重炮破甲。']],
      ['flying_polyp',[time,'真空风暴能眩晕。它有六点基础护甲，机枪齐射的每一发都要单独扣甲。']],
      ['yithian',[time,'弧光投射在近距多掷一颗伤害骰。若要绕开近战，可以改选另一条路线。']],
      ['colour',['星之彩','虹彩侵蚀会引燃目标。即使对方倒下，火焰仍可能威胁伤员。']],
      ['nightgaunt',[dream,'无面擒抱能眩晕。基础敏捷高达 88，考虑抢占先机或优先瞄准最快的敌人。']],
      ['gug',[dream,'裂颚猛击带有两颗伤害加值骰，一轮可出手两次。用最高火力战术检查开局目标。']],
      ['leng_spider',[dream,'缚魂蛛丝有两次眩晕机会。留意它的出手顺序，烟幕掩护可以降低对方命中率。']],
      ['moon_beast',[dream,'月岩倒钩能连续攻击。基础护甲只有两点，可试试用连续射击对付它。']],
      ['shantak',[dream,'裂空俯冲带伤害加值和眩晕。它行动很快，先用前哨电台提高全队敏捷。']],
      ['hunter_angle',['廷达罗斯猎犬','猎犬一轮能连咬两次，沙盘每次可走 4 格。空降突袭有助于抢先开火。']],
      ['serpent_mage',[null,'蜕皮诅咒射程 10 格，还会眩晕。可用舰炮削掉它一半的基础生命。']],
      ['dunwich',['敦威治恐怖事件','无形践踏单次伤害就有 4D8+5。首领的无形屏障会保护所有随从。']],
      ['lurking_fear',[null,'地道突袭射程仅 1 格，但能连续贯穿。试试在沙盘用掩体拖慢它的接近。']],
      ['star_spawn',['疯狂山脉','坠星凝视近距更疼。切断星辰共鸣，可以同时削弱全部敌人的命中。']],
      ['yig_brood',['伊格的诅咒','高速近战，冠蛇毒牙连续两击。第一轮可以选最高敏捷抢先对付它。']],
      ['magma_borer',[null,'熔岩环齿带燃烧，出手偏慢。厚甲能挡住多数轻火器，适合留给重炮。']],
      ['mi_go_warden',['暗夜呢喃','脑罐脉冲命中可能让主力错过一轮。它的生命较低，可在队伍接近前拦截。']],
      ['spore_queen',[null,'孢子雨会点燃目标。它在主题沙盒会游击，重伤员应尽量保持距离。']],
      ['hunting_horror',[dream,'敏捷 92，还可以连击。首领的黑翼突袭会使整队敌人提早行动。']],
      ['ghoul_elder',['皮克曼的模特','骨杖有两次打出眩晕的机会。把它挡在距重火力 2 格以外。']],
      ['storm_bell',[null,'云中落雷攻击 9 格内的单位。齐射配合轻武器可削弱它的威胁。']],
      ['shrike',[null,'回声穿刺有两次贯穿机会，射程 3 格。可在它接近前尝试集火。']],
      ['dagon',['印斯茅斯的阴霾','掀港巨浪一轮两击。首领的怒涛会让所有敌人的入场生命提高 18 点。']],
      ['hydra',['印斯茅斯的阴霾','沉海挽歌射程 11 格。深海低语的惩罚骰可以和照明弹的奖励骰抵消。']],
      ['deep_priest',['印斯茅斯的阴霾','三叉潮矛能贯穿，护甲只有两点。可让机枪手尽早压制。']],
      ['shoggoth_bud',['疯狂山脉','黑沫腐蚀会点燃目标。分体没有完整修格斯的特殊能力。']],
      ['kraken',[null,'断桅腕击可连续攻击两次。沙盘里注意 3 格的攻击范围，别让它靠近伤员。']]
    ]);
    function sighting(u) {
      const entry=entries.get(u.cardId);
      return entry?`<div class="field-note">${entry[0]?'《'+entry[0]+'》':'雾港原创'} · ${entry[1]}</div>`:'';
    }
    function bestiary() {
      const cards=Arena.packs.filter(p=>game.frontline || !p.front).flatMap(p=>p.cards).filter(c=>entries.has(c.key));
      return `<details id="expCreatures"><summary>神话图鉴 · ${cards.length} 种新敌人</summary>
        <p>书名标明小说灵感来源。变体、招式、属性和首领强化是本游戏的原创设计。桌面跑团时可查阅第七版守秘人规则书第 14 章。</p>
        <dl>${cards.map(c=>`<div><dt><span class="portrait">${portrait({...c,cardId:c.key})}</span>
          <span>${c.name} · ${c.weapon.name}<br/><small lang="en">${c.english}</small></span></dt>
          <dd>${sighting({cardId:c.key})}</dd></div>`).join('')}</dl>
        </details>`;
    }

    const guide=()=>`<h3>${name}</h3>
      <p>从 ${game.roster.length} 张人类卡中抽三支小队，每队有一名火力担当。可以重抽，也能用「坦克开局」找到有坦克的种子。种子、小队和历次选择决定战况。</p>
      ${game.frontline?`<p>「指定队员」能找到带有任意一名队员的真实种子。「海陆空开局」选中 115 号东港队，招募武装直升机即可满编。</p>
      <p><button class="btn" id="expTryBoss">试玩达贡首领战</button> 从第 5 波开始，试试压制和搜救。演练不会改写当前存档或最佳纪录。</p>
      <p>每波两条路线各带一项任务。先赢下本波，再按战斗结束时的生还人数、生命和击杀等判定。任务失败也能前进。先锋指队伍第一位，满编替换会改变人选。</p>
      <p>完成任务获得支援点，普通路线 +1，险路 +2，最多存 ${maxSignal} 点。每波可选一项支援，选定即预览，结算时扣除，重整会退回。舰炮齐射只削减入场生命，不计个人伤害。</p>
      <p>前四波每完成一项任务获得 1 份情报，集满 ${intelGoal} 份可压制第五波首领能力，也可以改派搜救队。搜救保留敌方强化，获胜后本波出击的全队满血归来，包括本波阵亡者。情报每五波清零，支援点保留。</p>`:''}
      <p>没有最后一波。每五波出现一名首领，敌人逐轮变强。第二条险路多给 2 物资，路线只显示仓库能装下的份数。点队员的武器查看原表和装填信息，点敌人查看装备。快速出击按路线距离作战，炮弹只攻击单个目标。</p>
      <p>沙盘出击在堤岸、街区或遗迹交战。路线决定初始间距，之后按站位计算距离。你指挥红方，射击有爆炸范围时也会误伤友军。40 回合未歼灭敌人算守港失败。首次下令或行动后锁定路线并自动保存，每波最多下达 64 条指令。回营可导出进度，战后可回看。</p>
      <p>第 3、8、13… 波，队里还没有坦克时，首批增援必有一辆。招募花 4 物资，满员可替换选中的队员。阵亡或离队的卡以后还能刷到，重新加入时不保留个人整备。每波可刷新 3 次，首刷免费，之后每次消耗 1 物资。</p>
      <p>队员可加固、训练各两次，技能最高 95。治疗每次回复 6 HP，物资最多存 30 份。整备和刷新可逐次撤销。出击即保存战果，每五波有 1 次重整，失败后回到战前再试一次。</p>
      <p>每次获胜可选一项奖励。永久建设也惠及后来的增援。照明弹、烟幕、抢占先机只影响下一波。击败首领补回重整机会，不叠加。</p>
      <p>四站剧情、无尽模式和联合防线各有独立存档。战报保留累计战绩，回放保留本轮及前一轮。浏览器清理数据前请导出 JSON。</p>
      ${bestiary()}`;

    function teams(seed,selected) {
      return game.draft(seed).map(c=>`<button class="crew-option" data-crew="${c.id}" aria-pressed="${selected===c.id}">
        <span class="crew-pics">${c.team.map(u=>`<span>${art(u)}<b>${u.name}</b></span>`).join('')}</span>
        <span class="crew-copy"><span class="crew-heading"><strong>${c.name}</strong>
          <small>${c.team.reduce((hp,u)=>hp+u.hp,0)} HP</small><i></i></span>
          <span class="crew-info">${c.team.map(u=>`<span><b>${u.name}</b>${firepower(u.weapon)}<em>${u.skill}%</em></span>`).join('')}</span>
        </span></button>`).join('');
    }
    function callUp() {
      const options=game.choices();
      return `<div class="front-call">
        <select id="expCall" aria-label="指定一名开局队员" title="找到有这名队员的小队，并更新种子">
          <option value="">指定队员…</option>
          ${[true,false].map(heavy=>`<optgroup label="${heavy?'联合火力':'其他队员'}">
            ${options.filter(u=>u.heavy===heavy).map(u=>`<option value="${u.id}">${escapeHtml(u.name)}</option>`).join('')}
          </optgroup>`).join('')}
        </select>
        <button class="btn" id="expFleet" title="选中种子 115 东港队，开战前可招募武装直升机">${icon('target')}海陆空开局</button>
      </div>`;
    }
    function departure(seed,selected,replacing) {
      return `<section id="expDeparture">
        ${game.frontline?heading(name,'FRONTLINE &nbsp; / &nbsp; 无尽守港',
          `选路线完成任务，呼叫海陆空支援。收集 3 份情报，迎战每五波出现的神话首领。<br>
          <button id="expDemo" class="text-btn">${icon('play')}试玩达贡首领战</button>`,'voyage-opening'):
          heading(name,'ENDLESS &nbsp; / &nbsp; 雾港防线','守住每一波，带着战利品迎战更强的敌人。每五波有一名首领。','voyage-opening')}
        <div class="voyage-padded">
          <div class="voyage-between rollout"><div><h3>选择守港小队</h3><small>${game.roster.length} 张人类卡 · 开局 5 物资 · 每轮 1 次重整</small></div>
            <div class="tools"><button class="btn" id="expRoll">${icon('shuffle')}换一批</button>
              <button class="btn" id="expArmored" title="随机寻找带有 120mm 坦克的小队，更新种子和选中队伍">${icon('shield')}坦克开局</button>
              ${game.frontline?callUp():''}
            </div>
          </div>
          <div class="crew-grid" id="expDraft" role="group" aria-label="随机出发小队">${teams(seed,selected)}</div>
        </div>
        <div class="voyage-bottom">
          <div class="exp-seed-field"><label for="expSeed">无尽种子</label>
            <input id="expSeed" type="text" inputmode="numeric" maxlength="10" autocomplete="off" value="${seed}" aria-describedby="expSeedError" />
            <span id="expSeedError" role="alert" hidden>请输入 0–4294967295 的整数</span>
          </div>
          <small>${replacing?'出发后将替换当前'+(game.frontline?name:'无尽')+'进度。':game.frontline?'独立存档 · 海陆空开局可招募武装直升机。':'修改种子可重新编队，不影响剧情进度。'}</small>
          <div class="tools">${replacing?'<button class="btn" id="expCancelNew">返回原进度</button>':''}
            <button class="btn btn-go" id="expStart">${replacing?'替换并出发':'开始守港'} ${icon('move')}</button>
          </div>
        </div>
      </section>`;
    }
    function banner(run) {
      const n=wave(run), step=run.chapter%cycle, boss=step===4;
      const title=boss?'首领来袭':step===2?'装甲增援':['雾潮初起','防线告急','','暴风前夜'][step];
      const needTank=!run.party.some(u=>u.id===tank);
      let hint=`再守住 ${4-step} 波，首领就会现身。`;
      if(boss) hint='击退首领，补回重整机会。';
      else if(step===1 && needTank) hint='下一波坦克到港，记得留 4 物资。';
      else if(step===2 && needTank && !run.refreshes) hint='坦克已到港，在增援栏中招募。';
      const active=projects.filter(p=>run.boosts[p.id]);
      return `<div class="voyage-cover voyage-station ${boss?'on-alert':''}">
        <div class="voyage-eyebrow">${name} &nbsp; / &nbsp; ${squad(run)} · 种子 ${run.seed}</div>
        <h3>第 ${n} 波 <span>${title}</span></h3><p>${hint}</p>
        <ol class="exp-path" aria-label="本轮五波进度">${['巡防','突袭','装甲','围攻','首领'].map((label,i)=>
          `<li class="${i<step?'done':''}" ${step===i?'aria-current="step"':''}><b>${i<step?'✓':i===4?icon('mission'):n-step+i}</b><span>${label}</span></li>`).join('')}</ol>
      </div>
      ${active.length||run.buff?`<div class="defenses">
        ${active.map(p=>`<span title="${p.text}，新队员同享">${icon(p.icon)}${p.name} ×${run.boosts[p.id]}</span>`).join('')}
        ${run.buff?`<strong>本波 · ${badges.get(run.buff).text.replace('下一波','')}</strong>`:''}</div>`:''}`;
    }
    function mission(run,site,road) {
      const m=site.mission;
      const gain=signalGain(run,road);
      const warning=m.id==='save' && run.plan.support!=='none'?'选「保留」才可完成':
        m.id==='team' && run.party.length<3?'出击前需增援':
        m.id==='lead' && run.party[0].hp*2<run.party[0].maxHp?'先锋生命不足':'';
      return `<span class="front-mission"><b>${icon('mission')}${m.name}</b>
        <span>${m.text}</span><em>${gain?'支援 +'+gain:'支援已满'}</em>${warning?`<strong>${warning}</strong>`:''}</span>`;
    }
    function orders(run) {
      const {intel,signal}=run.front;
      const {support,rescue}=run.plan;
      const boss=game.threat(run),now=bossWave(run.chapter),ready=intel>=intelGoal;
      const selected=supports.find(s=>s.id===support);
      const site=run.routes[run.plan.road];
      const supplyHint=selected.cost?'效果已计入预览':signalGain(run,run.plan.road)?
        '完成任务可获得支援点':'支援已满，本波可先调用';
      const hint=now?ready?(rescue?'保留敌方强化，获胜后全队满血归来，包括本波阵亡者。':'首领能力已压制，敌情已更新。'):'情报不足，首领能力生效。':
        ready?'已获得首领情报，可在首领战选择压制或搜救。':'获胜并完成路线任务，情报 +1。集齐 3 份可压制首领。';
      return `<div class="front-orders">
        <section id="expThreat" aria-label="首领情报">
          ${art(boss.foe)}
          <div><div class="voyage-between"><h3>${now?'首领':'预警'} · ${boss.foe.name}</h3>
            <b class="front-intel ${ready?'ready':''}">情报 ${intel} / ${intelGoal}</b></div>
            <p class="front-effect ${boss.blocked?'blocked':''}">${boss.name} · ${boss.text}</p>
            <small>${hint}</small></div>
          ${now && ready?`<div class="front-rescue" role="group" aria-label="情报用途">
            <button data-rescue="false" aria-pressed="${!rescue}">压制首领</button>
            <button data-rescue="true" aria-pressed="${rescue}">冒险搜救</button></div>`:''}
        </section>
        <section id="expSupport"><div class="voyage-between"><h3>战术支援 <b>${signal} / ${maxSignal}</b></h3>
          <small>每波选一项 · 结算时扣除</small></div>
          <div class="support-list" role="group" aria-label="本波支援">${supports.map(s=>`<button data-support="${s.id}"
            aria-pressed="${support===s.id}" title="${s.text}" ${signal<s.cost?'disabled':''}>
            ${icon(s.icon)}${s.name}<b>${s.cost?'−'+s.cost:''}</b></button>`).join('')}</div>
          <p role="status">${selected.text} · ${supplyHint}</p>
          <button id="expRouteJump">${icon('mission')}<span>${site.mission.name} · ${site.mission.text}</span><b>选路线 ${icon('move')}</b></button>
        </section>
      </div>`;
    }
    function market(run,current,exchange) {
      const recruits=game.recruits(run), cost=game.refreshCost(run);
      const full=run.party.length===capacity, canBuy=run.supply>=costs.recruit;
      const swap=recruits.find(m=>m.id===exchange);
      const left=game.canRefresh(run)?maxRefresh-run.refreshes:0;
      return `<section class="exp-recruits">
        <div class="voyage-between"><h3>招募增援 <small>${icon('supply')} 4 / 人</small></h3>
          <button class="btn" id="expRefresh" ${!left||run.supply<cost?'disabled':''}>
            ${icon('shuffle')}${left?(cost?'刷新 −1':'免费刷新')+' · '+left:'刷新已用尽'}</button>
        </div>
        <div class="offer-list">${recruits.map(u=>`<button data-recruit="${u.id}" ${canBuy?'':'disabled'} class="${u.id===tank?'armor-offer':''}">
          ${art(u)}<span><strong>${u.name}</strong><small>${escapeHtml(u.weapon.name)}</small></span>
          <span class="offer-stats">HP ${u.hp} · 甲 ${u.armor} · ${u.skill}%<small>${firepower(u.weapon,run.routes[run.plan.road].distance)}</small></span>
          ${icon(full?'swap':'plus')}</button>`).join('')||'<small>本批增援已全部入队。</small>'}</div>
        ${swap?`<div id="expExchange"><strong>让${swap.name}接替${current.name}？</strong>
          <small>消耗 4 物资。离队者的个人整备不保留。</small>
          <div class="tools"><button class="btn" id="expKeep">取消</button><button class="btn btn-go" id="expReplace">确认替换</button></div></div>`:
          `<small class="offer-hint">${!canBuy?'物资不足，获胜后可补给。':full?'已满编，选取增援可替换'+current.name+'。':'点选增援加入小队，出击前可撤销。'}</small>`}
      </section>`;
    }
    function rewardPicker(run,selected) {
      const options=game.rewards(run);
      return `<div class="spoils"><div class="voyage-between"><h3>选择战利品</h3><small>三选一 · 进入下一波时领取</small></div>
        <div class="reward-grid" role="group" aria-label="可选战利品">${options.map((p,i)=>{
          const label=p.cap?'永久 · '+(run.boosts[p.id]+1)+'/'+p.cap:buffs.includes(p.id)?'下一波':'立即';
          const title=p.id==='supply'?`获得 ${Math.min(4,maxSupply-run.supply)} 物资`:
            p.id==='repair' && run.supply===maxSupply?'全队回复 10 HP，物资已满':p.text;
          return `<button data-reward="${p.id}" aria-pressed="${selected?p.id===selected:i===0}">
            ${icon(p.icon)}<span><strong>${p.name}</strong><em>${label}</em><small>${title}</small></span></button>`;
        }).join('')}</div></div>`;
    }
    function paused(run,journal) {
      const site=run.routes[run.plan.road];
      return `<section id="expField">
        ${heading(site.name,`第 ${wave(run)} 波 · ${squad(run)} · 沙盘指挥中`,
          `已完成 ${run.field.step} 次行动 · 已下达 ${run.field.orders.length} 条指令`,'voyage-station')}
        ${run.front?`<div class="front-summary">任务 · ${site.mission.name}　${site.mission.text}　/　${supports.find(s=>s.id===run.plan.support).name}${run.plan.rescue?' · 冒险搜救':''}</div>`:''}
        <div class="voyage-padded voyage-between">
          <p>本波已出击。继续指挥，或在沙盘中点「结算」自动打完。</p>
          <button class="btn btn-go" id="expResumeField">${icon('board')}继续指挥</button>
        </div>
        ${journal}
      </section>`;
    }
    const fireReport=({count,loss})=>`爆炸 ${count} 次 · 误伤 ${loss} HP`;
    function highlight({blast}) {
      if (!blast?.count) return '';
      const {peak}=blast;
      return `<div id="expSalvo" class="voyage-between"><span>${fireReport(blast)}</span>
        ${peak?`<button class="btn" id="expHighlight">${icon('play')}回看 #${peak.step} · 波及 ${peak.hits} 人</button>`:''}</div>`;
    }
    function taskText({task,boss,record}) {
      const m=missions.find(m=>m.id===task.mission);
      const order=supports.find(s=>s.id===task.support);
      const party=record.setup.units.filter(u=>u.team==='red');
      const score=taskScore(m.id,party,task.support,record.result.units,record.result.rounds);
      const rescue=task.rescue?(record.result.winner==='red'?'搜救成功 · 救回 '+task.recovered+' 人':'搜救失败'):
        task.blocked?'已压制首领':'首领能力生效';
      const spend=task.cost?`${order.name} −${task.cost} 支援点`:'未用支援';
      const reward=task.earned?' · 支援 +'+task.earned:task.ok?' · 支援点已满':'';
      return `任务${task.ok?'达成':'未达成'} · ${m.name}（${score.text}）${boss?' · '+rescue:''}　/　${spend}${reward}`;
    }
    function frontTotals({front:f}) {
      return `完成任务 ${f.cleared} 次 · 使用支援 ${f.spent} 点 · 压制 ${f.denied} 次 · 救回 ${f.recovered} 人`;
    }
    function result(run,best,summary,journal,selected) {
      const last=run.history.at(-1),n=wave(run),total=run.totals;
      const lost=run.stage==='lost', retry=lost && !run.rallied;
      const title=lost?retry?'防线告急':'守港结束':last.boss?'击退首领':'守住第 '+n+' 波';
      const body=lost?retry?'可以重整一次，回到这场战斗之前，重新选择路线。':'潮水淹没了港口。下一支小队会接过你的旗帜。':
        (last.task?.rescue?'搜救队已接回全队，生命回满。':last.losses.length?last.losses.map(m=>m.name).join('、')+'阵亡。':'全员生还。')+
        (last.boss?'下一轮恢复一次重整机会。':'下一波将补满弹药。');
      return `<section id="expResult">
        ${heading(title,`第 ${n} 波 &nbsp; / &nbsp; ${last.name} · ${squad(run)} · 种子 ${run.seed}${last.record.tactical?' · 沙盘出击':''}`,body,lost?'voyage-defeat':'voyage-victory')}
        ${run.front?`<div class="front-summary ${last.task.ok?'done':''}" id="expTask">${taskText(last)}
          <b>剩余 ${run.front.signal} 支援点${last.boss?'':' · 情报 '+run.front.intel+' / '+intelGoal}</b></div>`:''}
        ${lost?'':rewardPicker(run,selected)}
        ${highlight(last.record)}
        ${summary}
        <div class="endless-score" id="expHonors"><div class="voyage-between"><h3>守港战绩</h3>
          <button id="expReport" class="btn">${icon('down')} 下载战报</button></div>
          <div class="exp-totals"><span>已守住<b>${total.wins} 波</b></span><span>击退首领<b>${Math.floor(total.wins/cycle)}</b></span>
          <span>总击杀<b>${total.kills}</b></span><span>${best==null?'本次演练':'最佳纪录'}<b>${best??total.wins} 波</b></span></div>
          ${run.front?`<p class="front-record">${frontTotals(run)}</p>`:''}
        </div>
        ${journal}
        <div class="voyage-bottom"><button class="btn" id="expRewatch">${icon('play')}重看本战</button>
          <small>${lost?'已重整的战斗不计入战绩。':'永久建设对今后的增援也生效。'}</small>
          ${!lost?`<button class="btn btn-go" id="expContinue">领取 · 第 ${n+1} 波 ${icon('move')}</button>`:
            retry?`<button class="btn btn-go" id="expRally">${icon('reset')}重整队伍 · 1 次</button>`:
              `<button class="btn btn-go" id="expAgain">再次出发 ${icon('move')}</button>`}
        </div></section>`;
    }
    function report(run,best) {
      const t=run.totals;
      const lines=[`雾港远征 · ${name} · ${squad(run)} · 种子 ${run.seed}`,
        `已守住 ${t.wins} 波 · 击退首领 ${Math.floor(t.wins/cycle)} · ${best==null?'达贡演练':'最佳纪录 '+best+' 波'}`,
        `${t.rounds} 回合 · 输出 ${t.damage} · 击杀 ${t.kills} · 阵亡 ${t.deaths} · 招募 ${t.hires} · 重整 ${t.rallies} · 险路胜利 ${t.risks}`,
        ...(run.front?[frontTotals(run)]:[]),
        '', '永久建设',...projects.map(p=>p.name+' × '+run.boosts[p.id]),'','近期战斗（本轮及上一轮）'];
      for(const h of run.history) {
        const {setup,result}=h.record;
        const outcome=h.withdrawn?'已重整，不计入累计战绩':({red:'胜',blue:'负',draw:'平'})[result.winner];
        lines.push(`第 ${h.chapter+1} 波 · ${h.name} · ${outcome} · ${result.rounds} 回合 · 物资 +${h.reward} · 战斗种子 ${setup.seed}`,
          ...(h.record.tactical?[`沙盘出击　${h.record.orders.length} 条指令 · ${result.steps} 次行动 · ${fireReport(h.record.blast)}`]:[]),
          `我方　${setup.units.filter(u=>u.team==='red').map(u=>u.name).join('、')}`,
          `敌方　${setup.units.filter(u=>u.team==='blue').map(u=>u.name).join('、')}`);
        if(h.task) lines.push(taskText(h));
        if(h.choice) lines.push('战利品　'+badges.get(h.choice).name);
      }
      download(`${name}-${t.wins}波-${run.seed}.txt`,lines.join('\n'),'text/plain');
    }
    return {guide,portrait,sighting,brief,teams,departure,banner,orders,mission,market,paused,result,report};
  }
  return {build,format,frontFormat,createView};
}
