// 主战场、回放和远征。挂载前只声明函数，规则测试也使用这个入口。
function arenaModule(Arena) {
  'use strict';
  // 回放文件只包含开局、实际用过的实时随机数和改选指令。战果始终用当前规则复算。
  const Replay = (() => {
    'use strict';
    const FORMAT = 'coc7e-arena-replay';
    const RULES = 'arena-1';
    const UINT = 4294967296;
    const maxSteps = Arena.MAX_UNITS * Arena.MAX_ROUNDS * 4;
    const inRange = (v,low,high) => Number.isInteger(v) && v >= low && v <= high;

    function resultOf(game) {
      return {
        winner:game.winner, rounds:game.round, steps:game.steps,
        units:game.units.map(u => [u.hp,u.san,u.ammo,u.hits,u.checks,u.totalDamageDealt,u.kills])
      };
    }
    function capture(config, game) {
      if (!game.winner) throw new Error('战斗结束后才可保存回放');
      const setup = Arena.readSetup({...config,seed:game.seed});
      const draws = game.tape ? game.tape.slice(0,game.drawsUsed).map(value=>value * UINT) : null;
      const orders = game.orders.map(({step,actor,target})=>({step,actor,target}));
      return {format:FORMAT, version:1, rules:RULES, setup, draws, orders, result:resultOf(game)};
    }
    function start(record, describe = true, strictTape = true, forecast = false) {
      const {setup,draws,orders} = record;
      const tape = draws ? draws.map(n=>n / UINT) : null;
      return Arena.createBattle(Arena.prepare(setup),setup.seed,describe,tape,{orders,strictTape,forecast});
    }
    function simulate(config, orders = [], draws = null) {
      const setup = Arena.readSetup(config);
      const game = start({setup,draws,orders},false,false);
      while (!game.winner) game.next();
      return capture(setup,game);
    }
    function read(file) {
      if (file?.format !== FORMAT || file.version !== 1 || file.rules !== RULES) {
        throw new Error('回放格式或规则版本不兼容，请选择本版本的战局回放文件');
      }
      const setup = Arena.readSetup(file.setup);
      const {draws,result} = file;
      if (!inRange(result?.steps,1,maxSteps) || !inRange(result.rounds,1,Arena.MAX_ROUNDS) ||
          !['red','blue','draw'].includes(result.winner)) throw new Error('回放缺少有效战果');
      if (setup.seed === null
        ? !Array.isArray(draws) || !draws.length || draws.some(n=>!inRange(n,0,UINT-1))
        : draws !== null) throw new Error('回放的投骰数据无效');
      if (!Array.isArray(file.orders) || file.orders.length > result.steps) throw new Error('回放指令数量无效');
      let last = 0;
      const orders = file.orders.map(order=>{
        if (!inRange(order?.step,last+1,result.steps) || !inRange(order.actor,0,setup.units.length-1) ||
            !inRange(order.target,0,setup.units.length-1)) throw new Error('回放指令的序号或单位无效');
        last = order.step;
        return {step:last, actor:order.actor, target:order.target};
      });
      const game = start({setup,draws,orders},false);
      while (!game.winner) game.next();
      const actual = resultOf(game);
      if (result.steps !== actual.steps || result.rounds !== actual.rounds || result.winner !== actual.winner ||
          JSON.stringify(result.units) !== JSON.stringify(actual.units)) {
        throw new Error('复算战果与回放记录不符');
      }
      return capture(setup,game);
    }

    // 只为当前回顾生成每一步的增量数据，不复制整场单位状态。
    function inspect(record) {
      const game = start(record,true,true,true);
      const initial = {red:0,blue:0}, health = {red:0,blue:0}, frames = [];
      for (const u of game.units) initial[u.team] += u.hp;
      Object.assign(health,initial);
      while (!game.winner) {
        const e = game.next();
        if (e.victim) health[e.victim.team] -= e.amount;
        frames.push({
          step:game.steps, round:e.round, kind:e.kind, actor:e.actor.slot,
          target:e.target?.slot, victim:e.victim?.slot, originalTarget:e.originalTarget, targets:e.targets,
          directed:!!e.directed, canChange:!!e.canChange, killed:!!e.killed, wounded:!!e.wounded,
          grade:e.grade, roll:e.roll, rollDice:e.rollDice, diceMod:e.diceMod,
          dodged:!!e.dodged, dodgeRoll:e.dodgeRoll, dodgeSkill:e.dodgeSkill, dodgeGrade:e.dodgeGrade,
          woundStunned:!!e.woundStunned, raw:e.raw, volley:e.volley, amount:e.amount, remaining:e.victim?.hp,
          madness:!!e.madness, stunned:!!e.stunned, suppressed:!!e.suppressed, ignited:!!e.ignited,
          red:health.red, blue:health.blue
        });
      }
      return {initial,frames};
    }
    function targets(record,frames,step) {
      const frame = frames[step-1];
      if (!frame?.canChange) return [];
      if (frame.targets) return frame.targets;
      const units = record.setup.units;
      const hpScale = record.setup.rules?.pulpHp ? 2 : 1;
      const hp = units.map(u=>(u.startHp ?? u.maxHp) * hpScale);
      for (let i=0; i<step-1; i++) {
        const f = frames[i];
        if (f.victim != null) hp[f.victim] = f.remaining;
      }
      const hits = frame.volley ?? [frame.raw];
      return units.flatMap((u,slot)=>{
        if (hp[slot] <= 0 || u.team === units[frame.actor].team) return [];
        const loss = hits.reduce((sum,raw)=>sum+Arena.afterArmor(raw,u.armor),0);
        return [{slot,hp:hp[slot],remaining:Math.max(0,hp[slot]-loss)}];
      });
    }
    function branch(record,step,target) {
      const {frames} = inspect(record);
      const frame = frames[step-1];
      if (!frame?.canChange || frame.target === target || !targets(record,frames,step).some(t=>t.slot===target)) {
        throw new Error('请选择命中前仍存活的其他敌人');
      }
      // 在更早的位置重选时，之后的行动顺序可能变化，因此只保留此前的指令。
      const orders = record.orders.filter(o=>o.step<step);
      if (frame.originalTarget !== target) orders.push({step,actor:frame.actor,target});
      return simulate(record.setup,orders,record.draws);
    }
    return {capture,start,read,simulate,inspect,targets,branch,resultOf};
  })();

  const Challenges = (() => {
    const places = ['风暴旧港','雾夜长街','寂静礼拜堂'];
    function build(presets) {
      const byKey = Object.fromEntries(presets.map(u=>[u.key,u]));
      const investigator = {...byKey.ak_investigator,name:'调查员'};
      const guard = {...byKey.swat_officer,name:'特警'};
      const tank = {...byKey.tank_120mm,name:'受损装甲车',maxHp:20,armor:3,skill:40};
      const ghoul = byKey.ghoul;
      const mage = {...byKey.cultist,name:'咒术师'};
      const beast = byKey.shoggoth;
      const named = (unit,name) => ({...unit,name});
      const cases = [
        {
          id:'beacon', scene:0, name:'熄灯之前', seed:70, distance:'near',
          story:'灯塔只剩最后一束光。装甲车的主炮已经瞄准了码头。',
          hint:'第一轮的炮击足以击倒任何一个敌人。看看谁在下一轮击毁了装甲车。',
          red:[investigator,guard,tank], blue:[ghoul,mage,beast]
        },
        {
          id:'passage', scene:1, name:'长街伏击', seed:119, distance:'mid',
          story:'一人一兽困在巷口。要穿过这条长街，先得突破对面的火力。',
          hint:'最厚的护甲挡得住利爪，却挡不住一次极难成功的齐射。',
          red:[investigator,ghoul], blue:[guard,mage,named(ghoul,'伏击者')]
        },
        {
          id:'incense', scene:2, name:'午夜祷告', seed:350, distance:'far',
          story:'第一声钟响，祭坛前就倒下了一名同伴。红方还剩一次施法机会。',
          hint:'出手最早的敌人本轮已经行动。另一名尚未行动的施法者更危险。',
          red:[guard,mage,named(mage,'学徒')], blue:[named(mage,'教长'),ghoul,named(mage,'司祭')]
        },
        {
          id:'convoy', scene:0, name:'最后的渡口', seed:440, distance:'mid', protect:2,
          story:'渡船还没有靠岸。装甲车必须挺到最后，才能护送幸存者离开。',
          hint:'第一轮的霰弹伤害正好够击倒无甲的施法者。换个目标，战斗的顺序也会改变。',
          red:[investigator,guard,tank], blue:[named(ghoul,'潜伏者'),ghoul,mage,beast]
        },
        {
          id:'witness', scene:1, name:'目击者', seed:435, distance:'near', protect:0,
          story:'唯一见过幕后黑手的调查员即将倒在雨中。找出能阻止这一枪的人。',
          hint:'先找到调查员是被谁击倒的。要在对方下次开火前解决威胁。',
          red:[investigator,guard,ghoul], blue:[named(guard,'重甲卫兵'),named(investigator,'枪手'),mage,named(ghoul,'猎犬')]
        },
        {
          id:'oath', scene:2, name:'破誓者', seed:661, distance:'far', protect:1,
          story:'倒戈的司祭知道封印的秘密。盟友的理智正在崩溃，别让他死于误伤。',
          hint:'第二轮里，试着让司祭转移法术目标。避开厚甲，能改变之后的误伤。',
          red:[investigator,named(mage,'倒戈司祭'),named(mage,'学徒'),guard],
          blue:[named(guard,'守门人'),named(mage,'祭司'),named(mage,'主教'),ghoul]
        }
      ];
      return cases.map(({red,blue,seed,distance,...mission})=>({
        ...mission,
        setup:Arena.readSetup({
          format:'coc7e-arena',version:1,name:mission.name,seed,distance,tactics:{red:'random',blue:'random'},
          units:[...red.map(u=>({...u,team:'red'})),...blue.map(u=>({...u,team:'blue'}))]
        })
      }));
    }
    function won(mission,record) {
      return record.result.winner === 'red' && (mission.protect == null || record.result.units[mission.protect][0] > 0);
    }
    return {places,build,won};
  })();

  // 一次远征只保存种子、起始小队与选择。读档时按相同顺序重新结算，战斗仍使用 Replay。
  const Expedition = (() => {
    'use strict';
    const format = 'coc7e-arena-expedition';
    const crews = [
      {id:'watch', name:'巡夜人', style:'驻港老兵', text:'初始队员护甲 +2、技能 +10。近距作战时，霰弹枪可以打出全部伤害。', members:['guard','scout','flame']},
      {id:'raven', name:'夜鸦', style:'高速先手', text:'狙击与冲锋枪擅长抢攻。护甲单薄，别给对手反击的机会。', members:['sniper','gunner','scout']},
      {id:'iron', name:'铁砧', style:'重装爆破', text:'速射机枪与爆破手火力强劲，最怕被高速敌人抢先压制。', members:['heavy','demo','guard']}
    ];
    const jobs = {
      guard:['swat_officer','特警'], scout:['ak_investigator','调查员'], flame:['flamethrower','喷射兵'],
      sniper:['sniper_m82','狙击手'], gunner:['mobster_tommy','走私客'], heavy:['minigun_m134','机枪手'],
      demo:['demolitionist','爆破手']
    };
    const costs = {medic:1, armor:2, train:2, recruit:4};
    const chapters = [
      {title:'登陆', time:'21:30', line:'末班渡船驶离栈桥。岸上传来断断续续的求救声，信号来自熄灭的灯塔。', routes:[
        {name:'倾斜栈桥', scene:0, distance:'near', foes:['deep_one','ghoul','ghoul'], tactic:'random', reward:3},
        {name:'缉私仓库', scene:1, distance:'mid', foes:['deep_one','ghoul','cultist','deep_one'], tactic:'weakest', reward:5}
      ]},
      {title:'穿城', time:'23:50', line:'一串湿脚印穿过无人值守的岗亭。你们必须赶在涨潮前穿过整座镇子。', routes:[
        {name:'废弃钟楼', scene:1, distance:'far', foes:['byakhee','deep_one','cultist'], tactic:'random', reward:3},
        {name:'地窖暗道', scene:2, distance:'near', foes:['mi_go','ghoul','deep_one','cultist'], tactic:'deadliest', reward:5, dodge:true}
      ]},
      {title:'破阵', time:'02:15', line:'歌声从两处传来，回荡在山崖之间。打断任一处的仪式，通向灯塔的雾就会散去。', routes:[
        {name:'黑礁船坞', scene:0, distance:'mid', foes:['shoggoth','deep_one','ghoul'], tactic:'strongest', reward:3},
        {name:'沉没圣堂', scene:2, distance:'near', foes:['byakhee','mi_go','cultist','deep_one'], tactic:'fastest', reward:6}
      ]},
      {title:'燃灯', time:'04:40', line:'曙光只差一步。潮冠祭主守在透镜前，最后一盏油灯仍握在你们手中。', routes:[
        {name:'螺旋塔梯', scene:2, distance:'near', foes:['oracle','mi_go','deep_one'], tactic:'weakest', reward:0},
        {name:'临海栈道', scene:0, distance:'far', foes:['oracle','byakhee','cultist'], tactic:'deadliest', reward:0}
      ]}
    ];
    // 剧情和无尽共用整备规则与第一轮选敌预览。
    function improve(unit,type) {
      const m = {...unit};
      if (type==='medic' && m.hp<m.maxHp) m.hp = Math.min(m.hp+6,m.maxHp);
      else if (type==='armor' && m.plates<2) { m.plates++; m.armor+=2; }
      else if (type==='train' && m.training<2 && m.skill<95) { m.training++; m.skill=Math.min(m.skill+10,95); }
      else throw new Error('已达到整备上限');
      return m;
    }
    function forecast(setup) {
      const units = Arena.readyUnits(Arena.prepare(setup));
      const targets = team=>Arena.priorityTargets(units.filter(u=>u.team!==team),setup.tactics[team]).map(u=>u.name);
      return {red:targets('red'),blue:targets('blue')};
    }
    function build(presets) {
      const units = new Map(presets.map(p=>[p.key,p]));
      units.set('oracle',{
        name:'潮冠祭主',icon:'SVG:ORACLE',maxHp:58,maxSan:null,armor:3,dex:61,skill:65,db:'0',special:'none',
        weapon:{name:'潮汐之握',damage:'2D6+3+眩晕',attacks:'1(2)',type:'法术'}
      });
      // 保留旧职业的招募次序和档案代号。主题卡 scout 与老版调查员同名，分开标识。
      const registry = new Map(Object.entries(jobs));
      const originalKeys = new Set(Object.values(jobs).map(([key])=>key));
      // 新卡单列。旧档案按种子复算招募名单，原卡池的长度和顺序都不能变。
      const reserves = [], reinforcements = [];
      for (const {group,key,name,pack} of presets) if (group==='human' && !originalKeys.has(key)) {
        const id = key==='tank_120mm' ? key : 'card_'+key;
        registry.set(id,[key,key==='tank_120mm' ? '120mm 坦克' : name]);
        (Arena.isFrontPack(pack) ? reinforcements : reserves).push(id);
      }
      const recruit = id=>{
        const [key,name] = registry.get(id);
        const unit = Arena.readUnit({...units.get(key),team:'red',name},0);
        return {...unit,id,hp:unit.maxHp,plates:0,training:0};
      };
      const squads = crews.map(c=>({...c,team:c.members.map(id=>{
        const m = recruit(id);
        return c.id==='watch' ? {...m,armor:m.armor+2,skill:m.skill+10} : m;
      })}));
      const stops = chapters.map(chapter=>chapter.routes.map(route=>{
        const seen = new Map();
        const foes = route.foes.map((key,i)=>{
          const spec = units.get(key);
          const n = (seen.get(key) || 0)+1;
          seen.set(key,n);
          const name = (key === 'cultist' ? '咒术师' : spec.name)+(n>1 ? ' #'+n : '');
          return Arena.readUnit({...spec,team:'blue',name},i);
        });
        return {...route,foes};
      }));
      const roads = run=>stops[run.chapter];
      function start(seed,crew) {
        if (!Number.isInteger(seed) || seed<0 || seed>0xffffffff) throw new Error('远征种子应为 0–4294967295 的整数');
        const squad = squads.find(c=>c.id===crew);
        if (!squad) throw new Error('起始小队不存在');
        return {seed,crew,stage:'camp',chapter:0,supply:3,rallied:false,
          plan:{road:0,tactic:'deadliest'},party:squad.team.map(m=>({...m})),fallen:[],history:[],actions:[]};
      }
      function recruits(run) {
        const hired = new Set([...run.party,...run.fallen].map(m=>m.id));
        function offers(pool,step) {
          if (!pool.length) return [];
          const offset = (run.seed+run.chapter*step)%pool.length;
          return pool.slice(offset).concat(pool.slice(0,offset)).filter(id=>!hired.has(id)).slice(0,2);
        }
        return [...offers(Object.keys(jobs),3),...offers(reserves,13),...offers(reinforcements,5)].map(recruit);
      }
      function plan(run,road,tactic) {
        if (run.stage!=='camp' || (road!==0 && road!==1) || typeof tactic!=='string' || !Object.hasOwn(Arena.TACTICS,tactic))
          throw new Error('路线或战术无效');
        return {...run,plan:{road,tactic}};
      }
      // 每条路的战斗种子独立。查看路线、改变战术或撤销采购均不消耗随机数。
      function encounter(run,road,tactic) {
        const site = roads(run)[road];
        const seed = (run.seed + Math.imul(1+2*run.chapter+road,0x9e3779b1) + (run.rallied ? 0x85ebca6b : 0)) >>> 0;
        const team = run.party.map(m=>({...m,startHp:m.hp}));
        return {
          format:'coc7e-arena',version:1,seed,name:'雾港远征 · '+site.name,distance:site.distance,
          units:[...team,...site.foes], tactics:{red:tactic,blue:site.tactic}, rules:{dodge:!!site.dodge}
        };
      }
      function priorities(run) {
        const setup = encounter(run,run.plan.road,run.plan.tactic);
        return forecast(setup);
      }
      function purchase(run,type,id) {
        const cost = costs[type];
        if (run.supply<cost) throw new Error('物资不足');
        const party = run.party.slice();
        if (type==='recruit') {
          const candidate = recruits(run).find(m=>m.id===id);
          if (!candidate || party.length>=4) throw new Error('无法招募该队员');
          party.push(candidate);
        } else {
          const i = party.findIndex(m=>m.id===id);
          if (i<0) throw new Error('队员不在队伍中');
          party[i] = improve(party[i],type);
        }
        return {...run,party,supply:run.supply-cost,actions:[...run.actions,{type,id}]};
      }
      function fight(run) {
        const {road,tactic} = run.plan;
        const config = encounter(run,road,tactic);
        const record = Replay.simulate(config);
        const site = roads(run)[road];
        const won = record.result.winner==='red';
        const reward = won ? site.reward : 0;
        const survivors = [], losses = [];
        run.party.forEach((m,i)=>{
          const hp = record.result.units[i][0];
          (hp>0 ? survivors : losses).push({...m,hp});
        });
        const last = {record,chapter:run.chapter,road,reward,losses};
        const stage = won ? run.chapter===chapters.length-1 ? 'won' : 'result' : 'lost';
        return {...run, stage, supply:run.supply+reward, party:survivors, fallen:run.fallen.concat(losses),
          history:run.history.concat(last), actions:[...run.actions,{type:'fight',road,tactic}]};
      }
      function act(run,action) {
        const type = action?.type;
        if (typeof type !== 'string') throw new Error('远征操作无效');
        if (run.stage==='camp') {
          if (Object.hasOwn(costs,type)) return purchase(run,type,action.id);
          if (type==='fight') return fight(plan(run,action.road,action.tactic));
        }
        if (type==='next' && run.stage==='result') {
          return {...run,stage:'camp',plan:{road:0,tactic:run.plan.tactic},chapter:run.chapter+1,actions:[...run.actions,{type}]};
        }
        if (type==='rally' && run.stage==='lost' && !run.rallied) {
          const before = rewind(run);
          const failed = {...run.history.at(-1),withdrawn:true};
          return {...before,plan:run.plan,rallied:true,history:before.history.concat(failed),actions:[...run.actions,{type}]};
        }
        throw new Error('此阶段无法执行该操作');
      }
      // 同一职业只会入队一次。阵亡队员留名，已重整的尝试只留回放。
      function report(run) {
        const totals = {wins:0,rounds:0,damage:0,kills:0,crew:[],honors:[]};
        const fighters = new Map();
        for (const {record,withdrawn} of run.history) {
          if (withdrawn) continue;
          const {setup,result} = record;
          totals.rounds+=result.rounds;
          if (result.winner==='red') totals.wins++;
          setup.units.forEach(({team,name,icon,maxHp},i)=>{
            if (team!=='red') return;
            const [hp,,,,,damage,kills] = result.units[i];
            const m = fighters.get(name) ?? {name,icon,maxHp,fights:0,damage:0,kills:0};
            m.fights++;
            m.hp = hp;
            m.damage+=damage;
            m.kills+=kills;
            totals.damage+=damage;
            totals.kills+=kills;
            fighters.set(name,m);
          });
        }
        totals.crew = Array.from(fighters.values()).sort((a,b)=>b.damage-a.damage || b.kills-a.kills);
        if (run.stage==='won') {
          totals.honors.push(run.rallied ? '绝地反击' : '一鼓作气');
          if (!run.fallen.length) totals.honors.push('全员生还');
          if (!run.actions.some(a=>a.type==='recruit')) totals.honors.push('原班人马');
          if (run.history.every(h=>h.withdrawn || h.road===1)) totals.honors.push('险路突围');
        }
        return totals;
      }
      function pack({seed,crew,stage,plan,actions}) {
        return {format,version:1,seed,crew,actions:actions.map(action=>({...action})),
          ...(stage==='camp' ? {plan:{...plan}} : {})};
      }
      function read(file) {
        if (file?.format!==format || file.version!==1 || !Array.isArray(file.actions) || file.actions.length>40)
          throw new Error('远征档案格式或版本不符');
        const run = file.actions.reduce(act,start(file.seed,file.crew));
        return Object.hasOwn(file,'plan') ? plan(run,file.plan?.road,file.plan?.tactic) : run;
      }
      function rewind(run) {
        return read({...pack(run),actions:run.actions.slice(0,-1)});
      }
      const canUndo = run=>run.stage==='camp' && Object.hasOwn(costs,run.actions.at(-1)?.type);
      function undo(run) {
        if (!canUndo(run)) throw new Error('没有可撤销的整备');
        return rewind(run);
      }
      return {start,plan,priorities,act,read,pack,report,roads,recruits,undo,canUndo,crews:squads,chapters,costs};
    }
    return {build,improve,forecast,costs};
  })();

  function mount({
    els, state, DRIVE_NATIVE_WEAPONS, DIST_META, TEAMS, escapeHtml, icon,
    randomSeed, diceModLabel, activeRuleTags, message, writeText, grades, actions,
    motion, setSound, ensureAudio, releaseAudio, playSfx, readFile, download,
    portraitArt, packNames, addPackOptions, cardTitle, paintCards, cardFilter,
    openSandbox, loadEndless, loadField, FALLBACK_WEAPONS, SCENARIOS, scenarioUnits, uniqueName,
    parseJSON, MAX_FILE_BYTES, portraits, reserveArt, releaseObserver
  }) {
    const DRIVE_FILE_ID = '1WmUdPSTrErJIJCjDcnvq_BE-v1evJe6e';
    const active = () => !!state.battle && !state.battle.winner;
    const empty = value => value == null || ['', '——', '—'].includes(String(value).trim());
    const dispVal = value => empty(value) ? '—' : String(value);
    const teamTag = u => `[${u.team === 'red' ? '红' : '蓝'}]${u.name}`;
    let noticeTimer;
    function notify(text) {
      clearTimeout(noticeTimer);
      els.notice.textContent = text;
      els.notice.hidden = false;
      noticeTimer = setTimeout(() => { els.notice.hidden = true; }, 3600);
    }

    function readSeed() {
      const s = els.seed.value.trim();
      if (!s) return null;
      if (!/^\d{1,10}$/.test(s) || Number(s) > 0xffffffff) throw new Error('种子应为 0–4294967295 的整数，或留空使用时间实时随机');
      return Number(s);
    }

    function setup(name = state.name) {
      const config = {
        format:'coc7e-arena', version:1, name,
        units:state.roster, distance:state.distance, tactics:{...state.tactics},
        seed:state.battle?.seed ?? readSeed()
      };
      if (Arena.hasCustomRules(state.rules)) config.rules = {...state.rules};
      return config;
    }

    function applySetup(config, scenario = 'custom') {
      if (active()) return;
      state.name = config.name;
      state.scenario = scenario;
      state.roster = config.units;
      state.tactics = {...config.tactics};
      state.rules = Arena.readRules(config.rules);
      state.distance = config.distance;
      els.seed.value = config.seed ?? '';
      els.seed.setCustomValidity('');
      const note = scenario === 'harbor' ? ' · 装甲车受损，主炮仍可射击。切换到「经典全员混战」可使用完整装甲。' : '';
      resetBattle(`${config.name} · 已部署 ${state.roster.length} 个单位${note}`);
    }

    function loadScenario(key) {
      if (active()) return;
      if (key === 'custom') {
        applySetup({name:'自定义阵容', units:[], tactics:{...state.tactics}, distance:state.distance, seed:readSeed(), rules:state.rules}, 'custom');
        notify('已进入自定义阵容：点击双方「＋ 部署」或「新建单位」自由编队，也可在「阵容档案」载入已存阵容');
        return;
      }
      if (!Object.hasOwn(SCENARIOS, key)) return;
      const units = scenarioUnits(key, getPresetDefinitions());
      const name = els.scenario.querySelector(`option[value="${key}"]`).textContent;
      applySetup({name, units, tactics:{red:'random', blue:'random'}, distance:state.distance, seed:readSeed(), rules:state.rules}, key);
    }

    function rosterChanged(text) {
      if (state.scenario !== 'custom') state.name = '自定义阵容';
      state.scenario = 'custom';
      resetBattle(text);
    }

    function getPresetDefinitions() {
      return Arena.presets(state.dataSource.weapons, DRIVE_NATIVE_WEAPONS, FALLBACK_WEAPONS);
    }

    /* 战斗特效按需创建画布，跟随浏览器刷新。 */
    const effectPadding={particle:10,tracer:9,lock:31,lightning:22,slash:40,smoke:40};
    const vfx = {
      ctx: null,
      w: 0,
      h: 0,
      effects: [],
      rafId: 0,
      wakeId: 0,
      releaseTimer: 0,
      lastTs: 0,
      lastFrame: null,
      refreshMs: 1000/60,
      nextPaint: 0,
      painted: false,
      hitDelay: 0,
      offscreen: false,
      anchors: new Map(),
      get reducedMotion() { return this.offscreen || motion.matches || document.hidden; },

      init() {
        this.frame = ts=>this.tick(ts);
        this.wake = () => {
          clearTimeout(this.wakeId);
          this.wakeId=0;
          if (!this.rafId) this.rafId=requestAnimationFrame(this.frame);
        };
        if (typeof ResizeObserver !== 'undefined') {
          new ResizeObserver(() => this.resize()).observe(els.arenaStage);
        }
        if (window.IntersectionObserver) {
          new IntersectionObserver(entries => {
            this.offscreen = !entries.at(-1).isIntersecting;
            els.arenaStage.classList.toggle('offscreen',this.offscreen);
            if (this.offscreen) clearEffects();
          }).observe(els.arenaStage);
        }
        // 滚动时只在有活动特效的下一帧重新读取位置。
        window.addEventListener('scroll', () => {
          if (!this.effects.length) return;
          this.scrolled=true;
          this.wake();
        }, {passive:true});
        window.addEventListener('resize', () => this.resize());
        const respectMotion = () => { if (this.reducedMotion) clearEffects(); };
        motion.addEventListener?.('change',respectMotion);
        document.addEventListener('visibilitychange',respectMotion);
      },

      invalidateAnchors() {
        this.anchors.clear();
      },

      resize(scrollOnly = false) {
        if (!scrollOnly) this.anchors.clear();
        if (!this.ctx || !this.effects.length) return;
        const rect = els.arenaStage.getBoundingClientRect();
        this.stageW = Math.max(1,Math.floor(rect.width));
        this.stageH = Math.max(1,Math.floor(rect.height));
        this.clipTop = Math.max(0,Math.floor(-rect.top)-64);
        this.clipBottom = Math.min(this.stageH,Math.ceil(window.innerHeight-rect.top)+64);
        this.scrolled = false;
        this.fitNext = true;
        if (this.wakeId) this.wake();
      },

      // 坐标保持相对整个战场。缓冲区仅覆盖正在绘制的轨迹、粒子及其光晕。
      fit() {
        const {stageW,stageH,clipTop,clipBottom}=this;
        const refit=this.fitNext;
        this.fitNext=false;
        let x0=stageW,y0=stageH,x1=0,y1=0;
        for (const e of this.effects) {
          // 准星只出现在目标端，起点仅有虚线。
          const r=e.pad, start=e.type==='lock' ? 2 : r;
          const ax=e.x1 ?? e.x, ay=e.y1 ?? e.y, bx=e.x2 ?? ax, by=e.y2 ?? ay;
          x0=Math.min(x0,ax-start,bx-r);
          y0=Math.min(y0,ay-start,by-r);
          x1=Math.max(x1,ax+start,bx+r);
          y1=Math.max(y1,ay+start,by+r);
        }
        x0=Math.max(0,x0);
        // 纵向长阵也保留完整弹道坐标，只为可见部分及上下各 64 像素分配缓冲区。
        y0=Math.max(clipTop,y0);
        x1=Math.min(stageW,x1);
        y1=Math.min(clipBottom,y1);
        if (x1<=x0 || y1<=y0) return false;
        // 按 32 像素分档，给粒子留出移动余量。弹道消失后及时收窄到命中点。
        const extent=n=>Math.max(128,Math.ceil((n+24)/32)*32);
        const w=Math.min(stageW,extent(x1-x0)),h=Math.min(clipBottom-clipTop,extent(y1-y0));
        if (!refit && x0>=this.left && y0>=this.top && x1<=this.left+this.w && y1<=this.top+this.h
            && this.w*this.h<=w*h*2) return true;
        const left=Math.max(0,Math.min(stageW-w,Math.floor((x0+x1-w)/2)));
        const top=Math.max(clipTop,Math.min(clipBottom-h,Math.floor((y0+y1-h)/2)));
        const scale=Math.min(window.devicePixelRatio || 1,2,8192/Math.max(w,h),Math.sqrt(8000000/(w*h)));
        const canvas=els.vfxCanvas;
        const width=Math.max(1,Math.floor(w*scale)),height=Math.max(1,Math.floor(h*scale));
        if (canvas.width!==width) canvas.width=width;
        if (canvas.height!==height) canvas.height=height;
        Object.assign(canvas.style,{left:left+'px',top:top+'px',width:w+'px',height:h+'px'});
        this.w=w;
        this.h=h;
        this.left=left;
        this.top=top;
        this.ctx.setTransform(scale,0,0,scale,-left*scale,-top*scale);
        return true;
      },

      clear() {
        clearTimeout(this.releaseTimer);
        clearTimeout(this.wakeId);
        cancelAnimationFrame(this.rafId);
        this.rafId = this.wakeId = 0;
        this.refreshMs=1000/60;
        this.lastFrame=null;
        this.effects.length = 0;
        this.painted=false;
        this.w=this.h=0;
        if (els.vfxCanvas.width) {
          els.vfxCanvas.width = els.vfxCanvas.height = 0;
          els.vfxCanvas.removeAttribute('style');
        }
      },

      getAnchor(unitId, edge = 'center') {
        if (this.reducedMotion) return null;
        let box = this.anchors.get(unitId);
        if (!box) {
          const card = getCardEl(unitId);
          if (!card) return null;
          const sr = els.arenaStage.getBoundingClientRect();
          const cr = card.getBoundingClientRect();
          box = { left: cr.left - sr.left, top: cr.top - sr.top, w: cr.width, h: cr.height };
          this.anchors.set(unitId, box);
        }
        const cy = box.top + box.h * 0.48;
        const cx = edge === 'right' ? box.left + box.w - 6 : edge === 'left' ? box.left + 6 : box.left + box.w * 0.5;
        return { x: cx, y: cy, w: box.w, h: box.h };
      },

      push(eff) {
        if (this.reducedMotion) return;
        this.ctx ??= els.vfxCanvas.getContext('2d');
        if (!this.ctx) return;
        eff.pad=effectPadding[eff.type] ?? (eff.type==='ring' ? eff.maxR+7 : eff.size*2);
        eff.t-=this.hitDelay;
        this.effects.push(eff);
        if (this.effects.length===1) {
          clearTimeout(this.releaseTimer);
          this.resize(true);
          this.lastTs = performance.now();
          this.wake();
        } else if (this.wakeId) {
          // 等待余焰的下一帧时也允许立即发起新一击。
          this.fitNext=true;
          this.wake();
        }
      },

      // 锁定目标虚线与旋转十字准星
      spawnTargetLock(attackerId, targetId, color = '#f5b038') {
        const a = this.getAnchor(attackerId, 'center');
        const t = this.getAnchor(targetId, 'center');
        if (!a || !t) return;
        this.push({ type: 'lock', x1: a.x, y1: a.y, x2: t.x, y2: t.y, color, t: 0, dur: 0.42 / state.speed });
      },

      // 曳光弹道 + 枪口火光 + 退壳
      spawnBulletVolley(attackerId, targetId, count = 1, hit = true, isCrit = false, blocked = false) {
        const attUnit = state.units.find(u => u.id === attackerId);
        const edge = attUnit?.team === 'red' ? 'right' : 'left';
        const a = this.getAnchor(attackerId, edge);
        const t = this.getAnchor(targetId, 'center');
        if (!a || !t) return;

        const total = Math.min(7, Math.max(1, count));
        for (let i = 0; i < total; i++) {
          const spreadY = (Math.random() - 0.5) * (hit ? 22 : 76);
          const tx = hit ? t.x + (Math.random() - 0.5) * 18 : t.x + (edge === 'right' ? 45 : -45);
          const ty = t.y + spreadY + (hit ? 0 : (Math.random() > 0.5 ? 42 : -42));
          const delay = (i * 0.048) / state.speed;
          this.push({
            type: 'tracer', x1: a.x, y1: a.y + (Math.random() - 0.5) * 10, x2: tx, y2: ty,
            color: isCrit ? '#ffd447' : '#ffcf66',
            t: -delay, dur: 0.21 / state.speed, width: isCrit ? 3.2 : 2.1,
            onDone: () => {
              if (!hit) return;
              if (blocked) this.spawnShieldFlash(tx, ty);
              else this.spawnImpactSparks(tx, ty, isCrit ? '#ffd447' : '#ff4d5e', isCrit ? 18 : 9);
            }
          });
          // 枪口火光 + 弹壳
          this.push({ type: 'muzzle', x: a.x, y: a.y, dir: edge === 'right' ? 1 : -1, t: -delay, dur: 0.11 / state.speed, size: isCrit ? 18 : 13 });
          this.push({
            type: 'particle', x: a.x, y: a.y - 4,
            vx: (edge === 'right' ? -1 : 1) * (45 + Math.random() * 40),
            vy: -90 - Math.random() * 55, gravity: 380,
            color: '#eab308', size: 2.6, t: -delay, dur: 0.45 / state.speed
          });
        }
      },

      // 霰弹扇形弹丸
      spawnShotgunBlast(attackerId, targetId, hit = true, isCrit = false, blocked = false) {
        const attUnit = state.units.find(u => u.id === attackerId);
        const edge = attUnit?.team === 'red' ? 'right' : 'left';
        const a = this.getAnchor(attackerId, edge);
        const t = this.getAnchor(targetId, 'center');
        if (!a || !t) return;

        this.push({ type: 'muzzle', x: a.x, y: a.y, dir: edge === 'right' ? 1 : -1, t: 0, dur: 0.16 / state.speed, size: 24 });
        const pellets = 8;
        for (let i = 0; i < pellets; i++) {
          const spread = (i - (pellets - 1) / 2) * (state.distance === 'near' ? 6 : (state.distance === 'mid' ? 11 : 16));
          this.push({
            type: 'tracer', x1: a.x, y1: a.y,
            x2: t.x + (Math.random() - 0.5) * 16, y2: t.y + spread + (hit ? 0 : 48),
            color: isCrit ? '#ffd447' : '#ff9f43',
            t: 0, dur: 0.22 / state.speed, width: 1.8,
            onDone: i === 3 && hit ? () => {
              if (blocked) this.spawnShieldFlash(t.x, t.y);
              else this.spawnImpactSparks(t.x, t.y, '#ff6b35', 22);
            } : null
          });
        }
      },

      // 120mm 坦克重炮 / 爆炸物冲击波大爆炸
      spawnCannonExplosion(attackerId, targetId, hit = true, isCrit = false) {
        const attUnit = state.units.find(u => u.id === attackerId);
        const edge = attUnit?.team === 'red' ? 'right' : 'left';
        const a = this.getAnchor(attackerId, edge);
        const t = this.getAnchor(targetId, 'center');
        if (!a || !t) return;

        this.push({ type: 'muzzle', x: a.x, y: a.y, dir: edge === 'right' ? 1 : -1, t: 0, dur: 0.24 / state.speed, size: 32 });
        const tx = hit ? t.x : t.x + (edge === 'right' ? 35 : -35);
        const ty = hit ? t.y : t.y - 48;

        this.push({
          type: 'tracer', x1: a.x, y1: a.y, x2: tx, y2: ty,
          color: '#ffd447', width: 5, t: 0, dur: 0.24 / state.speed,
          onDone: () => {
            this.push({ type: 'ring', x: tx, y: ty, maxR: isCrit ? 98 : 74, color: '#ffd447', t: 0, dur: 0.44 / state.speed, lw: 4 });
            this.push({ type: 'ring', x: tx, y: ty, maxR: isCrit ? 128 : 96, color: '#ff6b35', t: -0.05 / state.speed, dur: 0.52 / state.speed, lw: 2.5 });
            this.spawnImpactSparks(tx, ty, '#ff8c38', 32);
            this.spawnImpactSparks(tx, ty, '#ffd447', 16);
            // 爆炸黑烟
            for (let i = 0; i < 12; i++) {
              const ang = Math.random() * Math.PI * 2;
              const spd = 25 + Math.random() * 75;
              this.push({
                type: 'smoke', x: tx, y: ty,
                vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 20,
                size: 10 + Math.random() * 14, t: 0, dur: 0.65 / state.speed
              });
            }
          }
        });
      },

      // 克苏鲁法术符文 + 闪电射线
      spawnEldritchBolt(attackerId, targetId, hit = true) {
        const a = this.getAnchor(attackerId, 'center');
        const t = this.getAnchor(targetId, 'center');
        if (!a || !t) return;

        this.push({ type: 'ring', x: a.x, y: a.y, maxR: 46, color: '#e056c2', t: 0, dur: 0.42 / state.speed, lw: 2 });
        this.push({
          type: 'lightning', x1: a.x, y1: a.y, x2: hit ? t.x : t.x + 25, y2: hit ? t.y : t.y - 45,
          color: '#e056c2', core: '#5eead4', t: 0, dur: 0.34 / state.speed
        });
        if (hit) {
          this.push({ type: 'ring', x: t.x, y: t.y, maxR: 54, color: '#5eead4', t: -0.08 / state.speed, dur: 0.38 / state.speed, lw: 2.5 });
          this.spawnImpactSparks(t.x, t.y, '#e056c2', 18);
        }
      },

      // 近战利爪 / 刀刃斩击弧线
      spawnMeleeSlash(attackerId, targetId, isShoggoth = false, isCrit = false) {
        const a = this.getAnchor(attackerId, 'center');
        const t = this.getAnchor(targetId, 'center');
        if (!a || !t) return;

        if (isShoggoth) {
          this.push({ type: 'lightning', x1: a.x, y1: a.y, x2: t.x, y2: t.y, color: '#46f092', core: '#166534', t: 0, dur: 0.34 / state.speed });
          this.push({ type: 'ring', x: t.x, y: t.y, maxR: 66, color: '#46f092', t: -0.06 / state.speed, dur: 0.4 / state.speed, lw: 3 });
          this.spawnImpactSparks(t.x, t.y, '#46f092', 20);
        } else {
          this.push({ type: 'slash', x: t.x, y: t.y, color: isCrit ? '#ffd447' : '#ef4454', t: 0, dur: 0.28 / state.speed });
          this.spawnImpactSparks(t.x, t.y, isCrit ? '#ffd447' : '#ef4454', isCrit ? 22 : 12);
        }
      },

      // 故障 / 炸膛烟雾火花
      spawnMalfunctionBurst(unitId, severe = false) {
        const a = this.getAnchor(unitId, 'center');
        if (!a) return;
        this.spawnImpactSparks(a.x, a.y, '#e056c2', severe ? 24 : 12);
        if (severe) this.push({ type: 'ring', x: a.x, y: a.y, maxR: 55, color: '#e056c2', t: 0, dur: 0.38 / state.speed, lw: 3 });
        for (let i = 0; i < (severe ? 8 : 5); i++) {
          this.push({
            type: 'smoke', x: a.x, y: a.y,
            vx: (Math.random() - 0.5) * 60, vy: -30 - Math.random() * 50,
            size: 8 + Math.random() * 9, t: 0, dur: 0.55 / state.speed
          });
        }
      },

      spawnShieldFlash(x, y) {
        this.push({ type: 'ring', x, y, maxR: 38, color: '#4eb8f0', t: 0, dur: 0.28 / state.speed, lw: 3 });
        this.spawnImpactSparks(x, y, '#7dd3fc', 10);
      },

      spawnImpactSparks(x, y, color, count) {
        const total = state.speed > 4 ? Math.ceil(count / 2) : count;
        for (let i = 0; i < total; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 60 + Math.random() * 190;
          this.push({
            type: 'particle', x, y,
            vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 35,
            gravity: 340, color, size: 1.8 + Math.random() * 2.4,
            t: 0, dur: (0.28 + Math.random() * 0.22) / state.speed
          });
        }
      },

      // 时间戳可能被浏览器取整。允许 1/10 个刷新周期的误差，避免跳过本该画的帧。
      framesUntilPaint(ts) {
        return Math.ceil((this.nextPaint-ts)/this.refreshMs-.1);
      },

      // 只提前半个刷新周期唤醒，给 90 / 144 Hz 等屏幕留出对齐下一帧的时间。
      schedule(ts,frames=this.framesUntilPaint(ts)) {
        const wait=ts+(frames-.5)*this.refreshMs-performance.now();
        if (frames>1 && wait>3) this.wakeId=setTimeout(this.wake,wait);
        else this.wake();
      },

      // 擦除上一帧时沿用原坐标。若仅剩两端的弹壳和火花，跳过中间的大片透明区域。
      erase() {
        if (!this.painted) return;
        const {ctx,left,top,w,h}=this;
        if (w>=512) {
          const mid=left+w/2, right=left+w;
          let leftEnd=left, rightStart=right;
          for (const e of this.effects) {
            if (e.type!=='particle') { leftEnd=right; break; }
            if (e.x<mid) leftEnd=Math.max(leftEnd,e.x+e.pad);
            else rightStart=Math.min(rightStart,e.x-e.pad);
          }
          if (rightStart-leftEnd>w/3) {
            if (leftEnd>left) ctx.clearRect(left,top,Math.ceil(leftEnd)-left,h);
            if (rightStart<right) ctx.clearRect(Math.floor(rightStart),top,right-Math.floor(rightStart),h);
            return;
          }
        }
        ctx.clearRect(left,top,w,h);
      },

      tick(ts) {
        this.rafId=0;
        if (this.lastFrame!=null) {
          const gap=ts-this.lastFrame;
          if (gap>=2) this.refreshMs=Math.min(this.refreshMs,gap);
        }
        this.lastFrame=ts;
        if (this.scrolled) this.resize(true);
        const remaining=this.fitNext ? 0 : this.framesUntilPaint(ts);
        if (remaining>0) {
          this.schedule(ts,remaining);
          return;
        }
        const dt = Math.max(0,Math.min(0.05, (ts - this.lastTs) / 1000));
        this.lastTs = ts;
        const ctx = this.ctx;
        this.erase();
        // 先更新位置，再决定画布范围。onDone 新加的特效也会在本帧进入循环。
        let count=0, fast=state.speed>1;
        for (const e of this.effects) {
          e.t += dt;
          if (e.t >= e.dur) {
            if (e.onDone) {
              // 命中后新生的特效只走本帧剩余的时间。
              this.hitDelay=dt-(e.t-e.dur);
              e.onDone();
              this.hitDelay=0;
            }
            continue;
          }
          if (e.t >= 0 && e.vx!=null) {
            // 延迟发射的弹壳从实际出膛时刻起算，匀加速位移与刷新率无关。
            const elapsed=Math.min(e.t,dt);
            const dv=(e.gravity || 0)*elapsed;
            e.x+=e.vx*elapsed;
            e.y+=(e.vy+dv/2)*elapsed;
            e.vy+=dv;
          }
          if (e.type==='lightning' || (e.type==='tracer' && e.t<e.dur*.8)) fast=true;
          this.effects[count++]=e;
        }
        this.effects.length=count;
        // 飞行弹道、电光及加速播放保持 60 Hz，低速准星和余焰保持 30 Hz。
        if (count) {
          const interval=1000/(fast ? 60 : 30);
          this.nextPaint=(this.fitNext || ts-this.nextPaint>=interval ? ts : this.nextPaint)+interval;
          this.schedule(ts);
        }
        this.painted=count>0 && this.fit();
        if (this.painted) {
          for (const e of this.effects) if (e.t>=0) this.drawEffect(ctx,e,e.t/e.dur);
          ctx.globalAlpha = 1;
        }
        if (!count) {
          // 相邻行动复用缓冲区。停播后将画布归零，避免长时间持有像素内存。
          this.releaseTimer = setTimeout(()=>this.clear(),1100);
        }
      },

      // 用双层半透明光晕替代 shadowBlur 高斯模糊，减少软件光栅化与每帧状态保存开销。
      drawEffect(ctx, e, p) {
        if (e.type === 'particle') {
          const alpha = 1 - p;
          const r = e.size * (1 - p * 0.4);
          ctx.fillStyle = e.color;
          if (r >= 2.2) {
            ctx.globalAlpha = alpha * 0.25;
            ctx.beginPath();
            ctx.arc(e.x, e.y, r * 1.85, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
          ctx.fill();
          return;
        }
        if (e.type === 'smoke') {
          ctx.globalAlpha = (1 - p) * 0.42;
          ctx.fillStyle = '#3a4a44';
          ctx.beginPath();
          ctx.arc(e.x, e.y, e.size * (0.7 + p * 0.9), 0, Math.PI * 2);
          ctx.fill();
          return;
        }
        if (e.type === 'tracer') {
          const headP = Math.min(1, p * 1.25);
          const tailP = Math.max(0, headP - 0.34);
          const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
          const hx = e.x1 + dx * headP, hy = e.y1 + dy * headP;
          const tx = e.x1 + dx * tailP, ty = e.y1 + dy * tailP;
          const mx = tx + (hx - tx) * 0.65, my = ty + (hy - ty) * 0.65;
          ctx.lineCap = 'round';
          ctx.strokeStyle = e.color;
          ctx.globalAlpha = 0.24;
          ctx.lineWidth = e.width * 2.8;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.globalAlpha = 0.92;
          ctx.lineWidth = e.width;
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1.2, e.width * 0.72);
          ctx.beginPath();
          ctx.moveTo(mx, my);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          return;
        }
        if (e.type === 'ring') {
          const r = 6 + (e.maxR - 6) * (1 - Math.pow(1 - p, 2));
          const alpha = 1 - p;
          const lw = e.lw * (1 - p * 0.6);
          ctx.strokeStyle = e.color;
          ctx.beginPath();
          ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
          ctx.globalAlpha = alpha * 0.26;
          ctx.lineWidth = lw * 2.8;
          ctx.stroke();
          ctx.globalAlpha = alpha;
          ctx.lineWidth = lw;
          ctx.stroke();
          return;
        }
        if (e.type === 'lightning') {
          const alpha = 1 - p;
          const segs = 10;
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(e.x1, e.y1);
          for (let i = 1; i <= segs; i++) {
            const f = i / segs;
            const jitter = i === segs ? 0 : (Math.random() - 0.5) * 28;
            ctx.lineTo(e.x1 + (e.x2 - e.x1) * f, e.y1 + (e.y2 - e.y1) * f + jitter);
          }
          ctx.strokeStyle = e.color;
          ctx.globalAlpha = alpha * 0.24;
          ctx.lineWidth = 10;
          ctx.stroke();
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.strokeStyle = e.core;
          ctx.lineWidth = 1.6;
          ctx.stroke();
          return;
        }
        ctx.save();
        if (e.type === 'lock') {
          const alpha = Math.sin(p * Math.PI) * 0.75;
          ctx.globalAlpha = alpha;
          ctx.strokeStyle = e.color;
          ctx.lineWidth = 1.3;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.moveTo(e.x1, e.y1);
          ctx.lineTo(e.x2, e.y2);
          ctx.stroke();
          ctx.setLineDash([]);
          // 旋转准星
          ctx.translate(e.x2, e.y2);
          ctx.rotate(p * Math.PI * 1.4);
          const r = 24 - p * 8;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(-r - 5, 0); ctx.lineTo(-r + 4, 0);
          ctx.moveTo(r - 4, 0); ctx.lineTo(r + 5, 0);
          ctx.moveTo(0, -r - 5); ctx.lineTo(0, -r + 4);
          ctx.moveTo(0, r - 4); ctx.lineTo(0, r + 5);
          ctx.stroke();

        } else if (e.type === 'muzzle') {
          const alpha = 1 - p;
          const sz = e.size * (1 - p * 0.4);
          ctx.translate(e.x, e.y);
          const halo = sz * 1.45;
          ctx.globalAlpha = alpha * 0.34;
          ctx.fillStyle = '#f5b038';
          ctx.beginPath();
          ctx.moveTo(0, -halo * 0.42);
          ctx.lineTo(e.dir * halo * 1.25, 0);
          ctx.lineTo(0, halo * 0.42);
          ctx.lineTo(-e.dir * halo * 0.25, 0);
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = '#fff5cc';
          ctx.beginPath();
          ctx.moveTo(0, -sz * 0.35);
          ctx.lineTo(e.dir * sz * 1.25, 0);
          ctx.lineTo(0, sz * 0.35);
          ctx.lineTo(-e.dir * sz * 0.25, 0);
          ctx.closePath();
          ctx.fill();

        } else if (e.type === 'slash') {
          const alpha = 1 - p;
          const lw = 3.6 * (1 - p * 0.5);
          ctx.translate(e.x, e.y);
          ctx.strokeStyle = e.color;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (const off of [-10, 0, 10]) {
            ctx.moveTo(-26 + off * 0.4, -22 + off);
            ctx.quadraticCurveTo(4, off - 6, 28 + off * 0.4, 20 + off);
          }
          ctx.globalAlpha = alpha * 0.26;
          ctx.lineWidth = lw * 2.4;
          ctx.stroke();
          ctx.globalAlpha = alpha;
          ctx.lineWidth = lw;
          ctx.stroke();
        }
        ctx.restore();
      }
    };

    const arenaCards=new Map();
    const getCardEl = id=>arenaCards.get(id);

    // 卡片可跨局复用。相同动效只留下最近的计时器，回看、隐藏或切换场景时立即清理。
    const transientEffects=new Map();
    function expireEffect(key,ms,remove) {
      const current=transientEffects.get(key);
      if (current) clearTimeout(current.timer);
      const timer=setTimeout(()=>{
        transientEffects.delete(key);
        remove();
      },ms);
      transientEffects.set(key,{timer,remove});
    }
    function clearEffects() {
      vfx.clear();
      for (const {timer,remove} of transientEffects.values()) {
        clearTimeout(timer);
        remove();
      }
      transientEffects.clear();
    }
    function triggerClassAnim(el, cls, ms) {
      if (!el || vfx.reducedMotion) return;
      if (el.classList.contains(cls)) {
        el.classList.remove(cls);
        void el.offsetWidth;
      }
      el.classList.add(cls);
      expireEffect((el.dataset.unitId || 'stage')+cls, Math.max(70, ms / state.speed), ()=>el.classList.remove(cls));
    }

    const triggerShake = (heavy = false) => triggerClassAnim(els.arenaPanel, heavy ? 'shake-heavy' : 'shake-light', heavy ? 460 : 280);

    function spawnFloatText(unitId, text, variant = 'dmg') {
      if (vfx.reducedMotion) return;
      const layer = getCardEl(unitId)?.querySelector('.float-layer');
      if (!layer) return;
      const el = document.createElement('div');
      el.className = `float-text ${variant}`;
      el.textContent = text;
      el.style.left = `calc(50% + ${Math.round(Math.random() * 44) - 22}px)`;
      layer.appendChild(el);
      expireEffect(el,Math.max(300, 1000 / state.speed),()=>el.remove());
    }

    function fireAttackVfx(attacker, target, audioType, hit, isCrit, blocked, bulletCount = 1) {
      if (audioType === 'cannon') vfx.spawnCannonExplosion(attacker.id, target.id, hit, isCrit);
      else if (audioType === 'shotgun') vfx.spawnShotgunBlast(attacker.id, target.id, hit, isCrit, blocked);
      else if (audioType === 'gunshot') vfx.spawnBulletVolley(attacker.id, target.id, bulletCount, hit, isCrit, blocked);
      else if (audioType === 'magic') vfx.spawnEldritchBolt(attacker.id, target.id, hit);
      else vfx.spawnMeleeSlash(attacker.id, target.id, attacker.special === 'shoggoth', isCrit);
    }

    /* 武器库与部署。整份数据校验成功后再切换来源。 */
    let sourceRequest = 0;
    function loadWeaponsDataset(raw, mode, label) {
      if (!Array.isArray(raw) || !raw.length || raw.length > 2000) throw new Error('需要包含 1–2000 条记录的武器数组');
      let currentType = '';
      const weapons = raw.map((w,i) => {
        try { return Arena.readWeapon(w); }
        catch (error) { throw new Error(`第 ${i+1} 条：${error.message}`, { cause: error }); }
      });
      const types = weapons.map(w => {
        if (!empty(w.type)) currentType = String(w.type);
        return currentType || String(w.skill || '未分类');
      });
      state.dataSource = {weapons, types, label, mode};
      els.sourceBadgeText.textContent = weapons.length;
      const description = `${label} · ${weapons.length} 件武器`;
      els.btnOpenData.title = description;
      els.sourceCaption.dataset.mode = mode;
      els.sourceCaption.textContent = description;
      console.info(`[CoC 7e 模拟器] 当前武器数据源: ${label} (mode=${mode}, 共 ${weapons.length} 条记录)`);
      if (els.dataDialog) {
        els.dataDialogStatus.textContent=description;
        els.dataTableSearch.value='';
        if (els.dataDialog.open) renderDataPreviewTable();
      }
    }

    async function changeSource(load, mode, label) {
      const request = ++sourceRequest;
      message(els.dataOpMsg, '正在读取武器数据…');
      try {
        const raw = await load();
        if (request !== sourceRequest || !els.dataDialog.open) return;
        loadWeaponsDataset(raw, mode, label);
        message(els.dataOpMsg, `已切换至${label}，共 ${raw.length} 件。已部署单位保留原装备。`);
      } catch (err) {
        if (request !== sourceRequest) return;
        message(els.dataOpMsg, `加载失败：${err.message}。仍使用${state.dataSource.label}。`, true);
      }
    }

    function matchesWeapon(w, idx, term) {
      if (!term) return true;
      return [w.name, w.skill, w.damage, w.dmg_expr, w.era, state.dataSource.types[idx]]
        .some(value => String(value ?? '').toLowerCase().includes(term));
    }

    let weaponPage = 0;
    function renderDataPreviewTable(page = 0) {
      const pageSize = 120;
      const filter = els.dataTableSearch.value.trim().toLowerCase();
      const fields = ['name','type','skill','damage','dmg_expr','range','impale','attacks','ammo','malfunction','era'];
      const {weapons} = state.dataSource;
      const matches = [];
      for (let i=0;i<weapons.length;i++) {
        if (!filter || matchesWeapon(weapons[i],i,filter)) matches.push(i);
      }
      weaponPage = Math.max(0,Math.min(page,Math.ceil(matches.length/pageSize)-1));
      const first = weaponPage*pageSize;
      const rows = matches.slice(first,first+pageSize).map(i=>{
        const w = weapons[i];
        return `<tr><td>${i+1}</td>${fields.map(key=>`<td>${escapeHtml(dispVal(w[key]))}</td>`).join('')}</tr>`;
      });
      els.dataTableBody.innerHTML = rows.join('') || '<tr><td colspan="12">未找到匹配的武器</td></tr>';
      els.dataTableBody.closest('.data-table-wrap').scrollTop = 0;
      els.dataPages.hidden = matches.length<=pageSize;
      els.dataPrev.disabled = first===0;
      els.dataNext.disabled = first+pageSize>=matches.length;
      els.dataRange.textContent = `${first+1}–${first+rows.length} / ${matches.length}`;
    }

    let deployTeam = 'red', deployPicker, deployCards, deployTheme;
    function renderDeployOptions() {
      els.deployOptions.scrollTop=0;
      deployPicker.render(deployCards,deployTheme,(p,i)=>`<button class="deploy-option" data-preset="${i}"
        title="${escapeHtml(p.weapon.name+' · '+p.weapon.damage+' · 护甲 '+p.armor)}">
        <span class="portrait">${portraitArt(p.icon)}</span>
        <span class="ellipsis"><strong class="ellipsis">${escapeHtml(p.name)}${p.pack ? `<span class="deck-label">${packNames.get(p.pack)}</span>` : ''}</strong>
        <small class="ellipsis">${escapeHtml(p.weapon.name)}</small>
        <small>HP ${p.maxHp} · DEX ${p.dex} · 技能 ${p.skill}%</small></span>${icon('plus')}
      </button>`);
    }
    function openDeployment(team) {
      if (active()) return;
      mountDeployDialog();
      deployTeam = team;
      deployCards = getPresetDefinitions();
      // 首次部署会将剧本改成自定义，本次选卡期间仍保持原主题在前。
      deployTheme = state.scenario;
      deployPicker.reset();
      els.deployTitle.textContent = `部署${TEAMS[team]}单位`;
      els.deployMsg.textContent = '点击卡片可连续部署';
      renderDeployOptions();
      els.deployDialog.showModal();
    }

    function deployPreset(i) {
      if (state.roster.length >= Arena.MAX_UNITS) {
        message(els.deployMsg, `战场最多容纳 ${Arena.MAX_UNITS} 个单位`, true);
        return;
      }
      const p = deployCards[i];
      const name = uniqueName(p.name,deployTeam);
      state.roster.push(Arena.readUnit({...p,team:deployTeam,name},state.roster.length));
      rosterChanged(`${TEAMS[deployTeam]}部署了 ${name}`);
      message(els.deployMsg, `已部署 ${name} · 共 ${state.roster.length} 个单位`);
    }

    let editing = -1;
    const originalWeapon = () => state.roster[editing]?.weapon;
    function customFields(w) {
      const damage = String(w.damage ?? '');
      const raw = Arena.damageSpec(w,'near').isRangedTier || /燃烧|眩晕/.test(damage);
      return {
        name:w.name, expr:raw && damage ? damage : String(empty(w.dmg_expr) ? damage : w.dmg_expr),
        impale:w.impale === '√' ? '√' : '×', attacks:empty(w.attacks) ? '1' : String(w.attacks),
        ammo:empty(w.ammo) ? '——' : String(w.ammo), malfunction:empty(w.malfunction) ? '' : String(w.malfunction)
      };
    }

    function selectedWeapon() {
      const val = els.ufWeaponSelect.value;
      if (val === '__CURRENT__') return originalWeapon();
      if (val === '__CUSTOM__') {
        const expr = els.cwExpr.value.trim();
        const fields = {
          name:els.cwName.value.trim() || '自定义武器', impale:els.cwImpale.value,
          attacks:els.cwAttacks.value.trim() || '1', ammo:els.cwAmmo.value.trim() || '——',
          malfunction:els.cwMalfunction.value.trim()
        };
        const w = originalWeapon();
        if (w?.type === '自定义') {
          // 只覆盖手动改过的字段，保留导入档案的扩展信息和独立结算式。
          const before = customFields(w);
          const updated = {...w};
          for (const [key,value] of Object.entries(fields)) {
            if (value !== before[key].trim()) updated[key] = value || '——';
          }
          if (expr !== before.expr.trim()) updated.damage = updated.dmg_expr = expr;
          return updated;
        }
        return {...fields, skill:'自定义', type:'自定义', damage:expr, dmg_expr:expr,
          malfunction:fields.malfunction || '——', range:'——', era:'自定义', year:null, price:'——'};
      }
      return val === '' ? null : state.dataSource.weapons[Number(val)];
    }

    function renderSelectedWeaponSpec() {
      const w = selectedWeapon();
      els.customWeaponFields.hidden = els.ufWeaponSelect.value !== '__CUSTOM__';
      if (!w) {
        els.ufWeaponSpec.textContent = '未匹配到武器，请更换分类或搜索词。';
        return;
      }
      const spec = Arena.damageSpec(w, state.distance);
      const db = els.ufDb.value.trim() || '0';
      const calc = spec.expr ? Arena.damage(spec.expr, db) : null;
      const skill = els.ufSkill.valueAsNumber;
      const calcParts = [];
      if (calc) {
        const fmtAvg = v => Number.isInteger(v) ? String(v) : v.toFixed(1);
        const avg = fmtAvg(calc.mean);
        const critInfo = w.impale === '√'
          ? `贯穿均 ${fmtAvg(calc.max + calc.mean)}`
          : `极难满伤 ${calc.max}`;
        calcParts.push(`<span>${DIST_META[state.distance].label}单发 <strong>${calc.min}–${calc.max}</strong>（均 ${avg} · ${critInfo}）</span>`);
      }
      if (Number.isFinite(skill) && skill >= 1 && skill <= 99) {
        const fumble = skill < 50 ? 96 : 100;
        const malf = !empty(w.malfunction) && Number.isFinite(Number(w.malfunction)) ? ` · 故障 >${Number(w.malfunction)}` : '';
        calcParts.push(`<span>检定 <strong>极难 ≤${Math.floor(skill / 5)}</strong> · 困难 ≤${Math.floor(skill / 2)} · 普通 ≤${skill} · 大失败 ≥${fumble}${malf}</span>`);
      }
      const fields = [
        ['当前伤害',spec.expr], ['攻击',w.attacks], ['装弹',w.ammo], ['贯穿',w.impale],
        ['故障',w.malfunction], ['射程',w.range], ['伤害原文',w.damage], ['结算式',w.dmg_expr],
        ['技能',w.skill], ['类型',w.type], ['年代',w.era], ['年份',w.year], ['价格',w.price]
      ];
      const preview = calcParts.length ? `<div class="spec-calc">${calcParts.join('')}</div>` : '';
      els.ufWeaponSpec.innerHTML = preview + fields.map(([key,val]) =>
        `<div class="spec-item"><span>${key} </span><strong>${escapeHtml(dispVal(val))}</strong></div>`).join('');
    }

    function refreshWeaponSelectOptions(preferred) {
      const {weapons,types} = state.dataSource;
      const cat = els.ufWeaponCat.value;
      const filter = els.ufWeaponSearch.value.trim().toLowerCase();
      const select = els.ufWeaponSelect;
      const options = document.createDocumentFragment();
      if (cat !== '__CUSTOM__') {
        weapons.forEach((w,i) => {
          if ((cat !== '__ALL__' && cat !== types[i]) || !matchesWeapon(w,i,filter)) return;
          options.append(new Option(`[${types[i]}] ${w.name} · ${dispVal(w.damage)} · 攻 ${dispVal(w.attacks)} · 弹 ${dispVal(w.ammo)}`, String(i)));
        });
      }
      if (!options.firstChild && cat !== '__CUSTOM__') options.append(new Option('没有匹配的武器',''));
      options.append(new Option('自定义 / 天然武器 / 法术（手动填写）','__CUSTOM__'));
      select.replaceChildren(options);
      if (preferred) {
        const key=JSON.stringify(preferred);
        const id = weapons.findIndex(w => w === preferred || JSON.stringify(w) === key);
        if (id >= 0) select.value = String(id);
        else if (preferred.type === '自定义') select.value = '__CUSTOM__';
        else {
          select.add(new Option(`当前装备 · ${preferred.name}（随单位保留）`, '__CURRENT__'));
          select.value = '__CURRENT__';
        }
      }
      renderSelectedWeaponSpec();
    }


    function openUnitModal(index = -1, team = 'red') {
      if (active()) return;
      if (index < 0 && state.roster.length >= Arena.MAX_UNITS) {
        notify(`战场最多容纳 ${Arena.MAX_UNITS} 个单位`);
        return;
      }
      mountUnitDialog();
      editing = index;
      const u = state.roster[editing];
      els.unitForm.reset();
      els.unitError.textContent = '';
      els.unitDialogTitle.textContent = u ? `编辑单位 · ${u.name}` : '新建战斗单位';
      els.ufSubmitBtn.textContent = u ? '保存修改' : '确认部署';
      els.ufTeam.value = u?.team || team;
      const categories=new Set(state.dataSource.types);
      els.ufWeaponCat.replaceChildren(new Option('全部分类','__ALL__'),
        ...Array.from(categories,c=>new Option(c,c)),new Option('自定义 / 天然武器 / 法术','__CUSTOM__'));
      if (u) {
        els.ufName.value = u.name;
        els.ufHp.value = u.maxHp;
        els.ufStartHp.value = u.startHp ?? '';
        els.ufSan.value = u.maxSan ?? '';
        els.ufArmor.value = u.armor;
        els.ufDex.value = u.dex;
        els.ufSkill.value = u.skill;
        els.ufDb.value = u.db;
        els.ufIcon.value = u.icon;
        els.ufSpecial.value = u.special;
        const fields = customFields(u.weapon);
        els.cwName.value = fields.name;
        els.cwExpr.value = fields.expr;
        els.cwImpale.value = fields.impale;
        els.cwAttacks.value = fields.attacks;
        els.cwAmmo.value = fields.ammo;
        els.cwMalfunction.value = fields.malfunction;
      }
      refreshWeaponSelectOptions(u?.weapon || state.dataSource.weapons.find(w=>w.name.includes('AK-47')));
      syncPalette();
      els.unitDialog.showModal();
      els.palette.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
      els.unitDialog.scrollTop = 0;
    }

    const paletteEntries = [
      ['SVG:INVESTIGATOR','调查员'],['SVG:SWAT','特警'],['SVG:TANK','装甲车'],
      ['SVG:GHOUL','食尸鬼'],['SVG:CULTIST','邪教徒'],['SVG:SHOGGOTH','修格斯'],
      ['SVG:SNIPER','狙击手'],['SVG:MINIGUN','机枪手'],['SVG:FLAMER','喷火兵'],
      ['SVG:MOBSTER','黑帮'],['SVG:DEMO','爆破手'],['SVG:DEEPONE','深潜者'],
      ['SVG:BYAKHEE','拜亚基'],['SVG:MIGO','米·戈'],
      ...Array.from(reserveArt,([key,art])=>[key,art.name]), ['🤖','机器人'],['👁️','古神之眼'],['🦖','巨兽']
    ];
    function syncPalette() {
      if (!els.palette.childElementCount) {
        paintCards(els.palette,paletteEntries.map(([key,label]) =>
          `<button type="button" class="emoji-pick portrait" title="${label}" aria-label="${label}" data-emoji="${key}">${portraitArt(key)}</button>`
        ).join(''));
      }
      els.palette.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.emoji === els.ufIcon.value)));
    }

    function submitUnit(event) {
      event.preventDefault();
      if (active()) return;
      try {
        const u = Arena.readUnit({
          name:els.ufName.value.trim(), team:els.ufTeam.value, icon:els.ufIcon.value.trim() || portraits[0],
          cardId:state.roster[editing]?.cardId,
          maxHp:els.ufHp.valueAsNumber, maxSan:els.ufSan.value === '' ? null : els.ufSan.valueAsNumber,
          startHp:els.ufStartHp.value === '' ? undefined : els.ufStartHp.valueAsNumber,
          dex:els.ufDex.valueAsNumber, skill:els.ufSkill.valueAsNumber, armor:els.ufArmor.valueAsNumber,
          db:els.ufDb.value.trim() || '0', special:els.ufSpecial.value, weapon:selectedWeapon()
        }, editing >= 0 ? editing : state.roster.length);
        u.name = uniqueName(u.name,u.team,state.roster.filter((_,i) => i !== editing));
        if (editing >= 0) state.roster[editing] = u;
        else state.roster.push(u);
        rosterChanged(`${editing >= 0 ? '更新' : '部署'} ${teamTag(u)} · ${u.weapon.name}`);
        els.unitDialog.close();
      } catch (error) {
        message(els.unitError, error.message, true);
        els.unitError.scrollIntoView({block:'nearest'});
      }
    }

    /* 战场视图 */
    function unitTags(u) {
      if (!u.alive) return '';
      const labels = [];
      if (u.jammed) labels.push('卡壳');
      if (u.misfire) labels.push('哑弹');
      if (u.insane) labels.push('疯狂');
      if (u.majorWound) labels.push('重伤');
      if (u.hp <= 2 || u.hp <= u.maxHp * .2) labels.push('濒死');
      if (u.stunned) labels.push('眩晕');
      if (u.suppressed) labels.push('压制');
      if (u.burnTurns) labels.push(`燃烧 ×${u.burnTurns}`);
      if (u.reloadCooldown) labels.push(`装填 ×${u.reloadCooldown}`);
      return labels.map(label => `<span class="tag${/伤|死|燃/.test(label) ? ' danger' : ''}">${label}</span>`).join('');
    }

    function vitalRow(type, label) {
      return `<div class="vital ${type}"><label>${label}</label>
        <div class="track">${type === 'hp' ? '<span class="ghost"></span>' : ''}<span class="bar"></span></div>
        <strong class="${type}-text"></strong></div>`;
    }

    function cardMarkup(u, index) {
      const name = escapeHtml(u.name);
      const weapon = escapeHtml(u.weapon.name);
      const expr = escapeHtml(u.spec.expr.replace(/\[DB\]/gi,'DB'));
      const details = `${expr} · ${u.weapon.impale === '√' ? '可贯穿' : '不贯穿'} · DB ${escapeHtml(u.db)} · 每轮 ${escapeHtml(dispVal(u.weapon.attacks))}`;
      return `<article class="unit-card" data-unit-id="${u.id}" aria-label="${name}">
        <div class="float-layer" aria-hidden="true"></div>
        <div class="portrait">
          ${portraitArt(u.icon)}
          <div class="output"><span>输出</span><strong class="damage-count"></strong></div>
          <span class="kia-stamp">阵亡</span>
        </div>
        <div class="card-body">
          <div class="name-row">
            <h3 class="card-name" title="${name}">${name}</h3>
            <div class="card-tools">
              <button class="icon-btn tool-btn" data-clone="${index}" aria-label="复制 ${name}" title="复制同配置单位">${icon('copy')}</button>
              <button class="icon-btn tool-btn" data-edit="${index}" aria-label="编辑 ${name}" title="编辑单位与装备">${icon('edit')}</button>
              <button class="icon-btn tool-btn del" data-remove="${index}" aria-label="移除 ${name}" title="移除单位">${icon('close')}</button>
            </div>
          </div>
          <div class="weapon-row">
            <span class="weapon-title" title="${weapon} · ${details}">${weapon}</span>
            <span class="ammo-readout" title="剩余弹药"></span>
          </div>
          <div class="vitals">
            ${vitalRow('hp','HP')}
            ${u.maxSan !== null ? vitalRow('san','SAN') : ''}
          </div>
          <div class="stat-row">
            <span>DEX <b>${u.dex}</b></span>
            <span>技能 <b>${u.skill}%</b></span>
            <span>护甲 <b>${u.armor}</b></span>
            <span title="${details}">伤害 <b>${expr}</b></span>
          </div>
          <div class="tag-list"></div>
        </div>
      </article>`;
    }

    const cardValues = new WeakMap();
    function syncCard(u) {
      const card = getCardEl(u.id);
      const isActive = active() && u.alive;
      card.classList.toggle('is-dead', !u.alive);
      card.classList.toggle('is-acting', isActive && state.last?.actor === u);
      card.classList.toggle('is-targeted', isActive && state.last?.target === u);
      card.classList.toggle('is-insane', u.alive && u.insane);
      const old = cardValues.get(card) || {};
      function setVital(key, value, max) {
        if (old[key] === value) return;
        const row = card.querySelector('.' + key);
        if (!row) return;
        const ratio = max ? value / max : 0;
        row.querySelector('strong').innerHTML = `${value}<small> / ${max}</small>`;
        row.querySelectorAll('.bar,.ghost').forEach(el => { el.style.transform = `scaleX(${ratio})`; });
      }
      setVital('hp',u.hp,u.maxHp);
      setVital('san',u.san,u.maxSan);
      if (old.ammo !== u.ammo) {
        const ammo = card.querySelector('.ammo-readout');
        const pips = u.maxAmmo && u.maxAmmo <= 6 ?
          `<span class="ammo-pips">${Array.from({length:u.maxAmmo},(_,i)=>`<i class="${i < u.ammo ? '' : 'spent'}"></i>`).join('')}</span>` : '';
        ammo.innerHTML = u.ammo === null ? '' : `${pips}${icon('ammo')}${u.ammo}/${u.maxAmmo}`;
        ammo.classList.toggle('empty',u.ammo === 0);
      }
      const tags=unitTags(u), damage=u.totalDamageDealt;
      if (old.tags!==tags) {
        card.querySelector('.tag-list').innerHTML=tags;
        vfx.invalidateAnchors();
      }
      if (old.damage!==damage) card.querySelector('.damage-count').textContent=damage;
      cardValues.set(card,{hp:u.hp,san:u.san,ammo:u.ammo,tags,damage});
    }

    function renderArena() {
      arenaCards.clear();
      for (const team of ['red','blue']) {
        const cards = state.units.map((u,i) => u.team === team ? cardMarkup(u,i) : '').join('');
        const grid = els[team + 'Cards'];
        const count = state.units.filter(u=>u.team === team).length;
        grid.classList.toggle('solo',count === 1);
        grid.classList.toggle('pair',count === 2);
        grid.classList.toggle('squad',count > 3);
        grid.innerHTML = cards || `<button class="empty-slot" data-deploy="${team}">＋ 部署${TEAMS[team]}单位（预置或新建）</button>`;
        for (const card of grid.querySelectorAll('.unit-card')) arenaCards.set(card.dataset.unitId,card);
      }
      state.units.forEach(syncCard);
      vfx.resize();
    }

    const initiativeTokens = new WeakMap();
    function renderInitiative() {
      const order = state.battle?.order.length ? state.battle.order : state.units.toSorted((a,b) => b.dex - a.dex);
      const queue=els.initQueue;
      const tokens=[];
      for (const u of order) {
        if (!u.alive) continue;
        const card=getCardEl(u.id);
        let token=initiativeTokens.get(card);
        if (!token) {
          token=document.createElement('span');
          token.className='init-token '+u.team;
          token.title=`${teamTag(u)} · DEX ${u.dex}`;
          token.innerHTML=`<span class="portrait">${portraitArt(u.icon)}</span><span class="ellipsis">${escapeHtml(u.name)}</span><strong>${u.dex}</strong>`;
          initiativeTokens.set(card,token);
        }
        token.classList.toggle('active',active() && u===state.last?.actor);
        tokens.push(token);
      }
      if (!tokens.length) queue.innerHTML='<span class="hint-dim">暂无单位</span>';
      else if (tokens.length!==queue.childElementCount || tokens.some((t,i)=>queue.children[i]!==t)) {
        queue.replaceChildren(...tokens);
      }
      writeText(els.initiativeHint,active() ? '本轮行动顺序' : 'DEX 高者先攻');
      const current = els.initQueue.querySelector('.active');
      if (current) {
        const viewport = els.initQueue.parentElement;
        const tokenBox = current.getBoundingClientRect(), box = viewport.getBoundingClientRect();
        if (tokenBox.right > box.right) viewport.scrollLeft += tokenBox.right - box.right;
        if (tokenBox.left < box.left) viewport.scrollLeft -= box.left - tokenBox.left;
      }
    }

    function displayGauge(event) {
      const scope = els.gauge.closest('.scope');
      let text = '等待检定';
      if (event?.roll) {
        const {skill,malfunction} = event.actor;
        const hard = Math.floor(skill/2), extreme = Math.floor(skill/5);
        const fumble = skill < 50 ? 96 : 100;
        const failure = Math.min(malfunction !== null ? malfunction + 1 : 101, fumble);
        const widths = {zoneRegular:skill, zoneHard:hard, zoneExtreme:extreme, zoneFailure:101-failure};
        for (const [id,width] of Object.entries(widths)) els[id].setAttribute('stroke-dasharray', width + ' 100');
        els.needle.setAttribute('transform','rotate(' + ((event.roll - 0.5) * 3.6) + ')');
        text = `骰点 ${event.roll} · ${grades[event.grade]} · 极难 ≤${extreme} · 困难 ≤${hard} · 成功 ≤${skill} · 大失败 ≥${fumble}`;
        if (malfunction !== null) text += ` · 故障 >${malfunction}`;
      } else if (event) text = actions[event.kind];
      els.gauge.setAttribute('visibility',event?.roll ? 'visible' : 'hidden');
      scope.setAttribute('aria-label',text);
      scope.title = text;
    }

    function updateReviewBar() {
      els.reviewBar.hidden = !(state.paused || state.battle?.winner) || state.furthest < 2;
      els.reviewStep.max = Math.max(1,state.furthest);
      els.reviewStep.value = state.step;
      els.reviewIndex.textContent = `${state.step} / ${state.furthest}`;
      els.prevReview.disabled = state.step <= 1;
      els.nextReview.disabled = state.step >= state.furthest;
    }

    // 自动播放途中只刷新战况。阵容、按钮和规则在开局、暂停、恢复和结束时同步。
    function updateHud(controls=true) {
      const game = state.battle;
      for (const team of ['red','blue']) {
        const all = state.units.filter(u => u.team === team);
        const live = all.filter(u => u.alive);
        const label = team === 'red' ? els.hudRedAlive : els.hudBlueAlive;
        const count = `${live.length}/${all.length}`;
        if (label.textContent!==count) {
          label.textContent=count;
          label.title=`${TEAMS[team]}存活 ${live.length} 个单位`;
        }
      }
      writeText(els.hudRound,String(game?.round || 0).padStart(2,'0'));
      for (const key of ['Crits','Impales','Malfs','Kills']) writeText(els['stat'+key],game?.stats[key.toLowerCase()] || 0);
      if (controls) updateControls();
      displayGauge(state.last);
      updateReviewBar();
      renderInitiative();
    }
    function updateControls() {
      const locked=active(),game=state.battle;
      const ready=['red','blue'].every(team=>state.units.some(u=>u.team===team));
      for (const team of ['red','blue']) els[team+'Tactic'].value=state.tactics[team];
      els.hudStatus.textContent = locked ? (state.paused ? '暂停' : '交战') : game ? '结束' : '待命';
      els.hudStatus.title = state.paused ? '暂停中：点击「重置」或「结算」后可解锁编辑阵容' : '';
      els.hudStatus.classList.toggle('paused',state.paused);
      els.arenaStage.classList.toggle('is-playing',locked && !state.paused);
      writeText(els.scenario.querySelector('[value="custom"]'),state.scenario === 'custom' && state.name !== '自定义阵容' ? `自定义阵容 · ${state.name}` : '自定义阵容');
      if (els.scenario.value!==state.scenario) els.scenario.value = state.scenario;
      els.seed.placeholder = game && game.seed != null ? String(game.seed) : '实时随机';
      els.btnStart.hidden = locked;
      els.btnStart.disabled = !ready;
      els.btnPause.hidden = !locked;
      els.btnPause.innerHTML = state.paused ? icon('play') + '继续推演' : icon('pause') + '暂停推演';
      els.btnStep.disabled = !ready || (locked && !state.paused);
      els.btnFinish.disabled = !ready || !!game?.winner;
      els.btnAnalysis.disabled = locked || !ready;
      els.btnClearArena.disabled = locked || !state.roster.length;
      els.btnExpedition.disabled = locked;
      els.btnFrontline.disabled = locked;
      els.btnExpedition.title = locked ? '先重置或结算当前战斗，再进入远征' : '雾港远征 · 四站剧情与无尽守港';
      const activeRules = activeRuleTags(state.rules);
      els.optionsBadge.textContent = String(activeRules.length);
      els.optionsBadge.hidden = !activeRules.length;
      const galleryBtns = new Set([els.btnHistory, els.btnChallenges]);
      for (const el of [els.btnNewUnit, els.btnOptions, els.btnArchive, els.btnOpenData, els.btnAddRed, els.btnAddBlue,
          els.btnHistory, els.btnChallenges, els.btnFooterRandom, els.btnFooterMirror,
          els.redTactic, els.blueTactic, els.scenario, els.seed, els.rollSeed, ...document.querySelectorAll('[data-dist],.tool-btn')]) {
        if (el.dataset.baseTitle === undefined) el.dataset.baseTitle = el.title || '';
        el.disabled = locked;
        el.title = locked
          ? (galleryBtns.has(el) ? '交战/暂停中已锁定，请先点击「重置」或「结算」后再打开回放或挑战' : '交战/暂停中已锁定，请先点击「重置」或「结算」后再修改阵容')
          : el.dataset.baseTitle;
      }
      document.querySelectorAll('[data-dist]').forEach(el=>el.setAttribute('aria-pressed',String(state.distance === el.dataset.dist)));
      const distance = DIST_META[state.distance];
      els.redDot.setAttribute('cx', -distance.radius);
      els.blueDot.setAttribute('cx', distance.radius);
      if (!state.last) {
        els.diceReadout.textContent = '--';
        els.diceReadout.parentElement.className = 'dice-block';
        els.diceVerdict.textContent = '等待检定';
        els.duelPair.title = '';
        els.duelPair.textContent = ready ? '推演就绪' : '等待部署';
        const ruleHint = activeRules.length ? ` · ${activeRules.join(' / ')}` : '';
        els.duelWeapon.textContent = ready ? `${distance.label}交战 · ${distance.range}${ruleHint}` : '双方至少各需一个单位';
      }
    }

    /* 战报与回放。保留本局全量战报，仅在页面渲染最近 450 条。 */
    const logTypes = {system:'系统', normal:'检定', crit:'大成功', impale:'极难', fumble:'故障', blood:'伤亡', amber:'状态', result:'结局'};
    const logLines = [];
    let screenFrom = 0;
    function visibleLine(entry, filter, query = '') {
      const okType = filter === 'all' || entry.type === filter || (filter === 'key' && !['normal','system'].includes(entry.type));
      return okType && (!query || entry.text.toLowerCase().includes(query) || entry.stamp.toLowerCase().includes(query));
    }
    function lineMarkup({type, stamp, text}) {
      return `<div class="log-line ${type}"><span class="log-time">${stamp}</span><span class="log-kind">${logTypes[type]}</span><span class="log-msg">${escapeHtml(text)}</span></div>`;
    }
    function renderLog() {
      syncLog(screenFrom,true);
      els.logBody.scrollTop=els.logBody.scrollHeight;
    }
    function syncLog(from,replace) {
      const log = els.logBody;
      // 从末尾收集可见行。万步结算或切换筛选时不复制整局记录。
      const lines=[], filter=els.logFilter.value, query=els.logSearch.value.trim().toLowerCase(), start=Math.max(from,screenFrom);
      for (let i=logLines.length-1;i>=start && lines.length<450;i--) {
        if (visibleLine(logLines[i],filter,query)) lines.push(lineMarkup(logLines[i]));
      }
      if (replace) log.replaceChildren();
      else if (lines.length) log.querySelector('.log-empty')?.remove();
      if (lines.length) log.insertAdjacentHTML('beforeend',lines.reverse().join(''));
      else if (replace && (query || filter !== 'all') && logLines.length > screenFrom) {
        log.innerHTML = `<div class="log-empty">未找到匹配「${escapeHtml(els.logSearch.value.trim() || els.logFilter.selectedOptions[0]?.textContent || '')}」的战报</div>`;
      }
      while (log.childElementCount > 450) log.firstElementChild.remove();
      els.btnExportLog.disabled = !logLines.length;
    }
    function appendLog(type, text) {
      const round = state.battle?.round;
      const stamp = round ? 'R' + String(round).padStart(2,'0') : 'SYS';
      logLines.push({type,stamp,text});
    }
    function startLog(filter='all', query='') {
      logLines.length = 0;
      screenFrom = 0;
      els.logFilter.value = filter;
      els.logSearch.value = query;
      els.logBody.replaceChildren();
    }

    function eventStyle(e) {
      if (e.grade === 'critical') return 'crit';
      if (e.grade === 'extreme') return 'impale';
      if (['fumble','malfunction'].includes(e.grade)) return 'fumble';
      return e.grade === 'miss' ? 'miss' : 'hit';
    }
    function writeEvent(e) {
      const {actor:a, target:t, victim:v} = e;
      const actor = teamTag(a);
      if (e.sanLoss) appendLog('amber', `${actor} 施法消耗 ${e.sanLoss} SAN，剩余 ${a.san}/${a.maxSan}。`);
      if (e.madness) appendLog('amber', `${actor} 理智归零，陷入疯狂，此后可能攻击同伴。`);
      if (e.kind === 'burn') appendLog('blood', `${actor} 受到 ${e.amount} 点燃烧伤害，无视护甲。`);
      else if (e.kind === 'reload') appendLog('amber', `${actor} 正在装填 ${a.weapon.name}，${a.reloadCooldown ? '还需 ' + a.reloadCooldown + ' 回合' : '装填完成'}。`);
      else if (e.kind === 'unjam') appendLog('amber', `${actor} 花费本回合排除卡壳。`);
      else if (!t) appendLog('amber', `${actor} 受到${actions[e.kind]}，跳过本回合。`);
      else {
        if (e.retried) appendLog('amber', `${actor} 重扣扳机，越过哑弹。`);
        const mode = a.profile.auto ? ` · 全自动 ${e.spent} 发` : e.shots > 1 ? ` · 第 ${e.shot}/${e.shots} 发` : '';
        const modText = e.rollDice ? `（${e.diceMod > 0 ? '奖励骰' : '惩罚骰'} [${e.rollDice.join('/')}]）` : '';
        if (e.directed) appendLog('amber',`${actor} 改选目标，从 ${teamTag(state.units[e.originalTarget])} 转向 ${teamTag(t)}。`);
        const label = `${actor} → ${teamTag(t)} ｜ ${a.weapon.name}${mode} ｜ ${String(e.roll).padStart(2,'0')}/${a.skill} ${grades[e.grade]}${modText}`;
        if (e.grade === 'malfunction') {
          appendLog('fumble', `${label}，超过故障值 ${a.malfunction}，${a.misfire ? '哑弹，下回合重扣' : '卡壳，下回合排障'}。`);
        } else if (e.grade === 'fumble') {
          const reason = a.special === 'cultist' ? '法术反噬' : a.jammed ? '炸膛卡壳' :
            a.kind === 'cannon' ? '炮闩炸膛' : v !== a ? '误伤友军' : '失衡摔倒';
          appendLog('fumble', `${label}，${reason}，${teamTag(v)} 损失 ${e.amount} HP。`);
        } else if (e.grade === 'miss') appendLog('normal',label);
        else if (e.dodged) {
          appendLog('amber', `${label}，但被 ${teamTag(t)} 闪避（${String(e.dodgeRoll).padStart(2,'0')}/${e.dodgeSkill} ${grades[e.dodgeGrade]}）！`);
        } else {
          const style = eventStyle(e);
          const hits = e.volley ? `，命中 ${e.hits} 发` : '';
          const detail = e.impales ? `，贯穿 ×${e.impales}` : ['crit','impale'].includes(style) ?
            (e.volley ? `，满伤 ×${Math.ceil(e.hits / 2)}` : '，满伤') : '';
          const dice = e.volley ? ` · 各发原伤 [${e.volley.join('、')}]，合计` :
            (e.detail ? ` ${e.impales ? a.evaluator.max + '+' : ''}${e.detail}` : '') + ' → 原伤';
          const loss = e.amount ? `${a.team === t.team ? '误伤友军，' : ''}损失 ${e.amount} HP` :
            e.raw ? '护甲抵挡全部伤害' : '未造成直接伤害';
          appendLog(style === 'hit' ? 'normal' : style,
            `${label}${hits}${detail} ｜ ${a.spec.expr}${dice} ${e.raw}，${e.volley ? '逐发' : ''}扣甲 ${t.armor}，${loss}。`);
        }
        if (e.ignited) appendLog('amber', `${teamTag(t)} 被点燃，持续 2 回合。`);
        if (e.stunned || e.suppressed) appendLog('amber', `${teamTag(t)} 陷入${e.stunned ? '眩晕' : '压制'}，下回合无法行动。`);
      }
      if (e.wounded) appendLog('blood', `${teamTag(v)} 受到重伤，剩余 ${v.hp} HP${e.woundStunned ? '，重伤休克眩晕 1 回合' : ''}。`);
      if (e.killed) appendLog('blood', `${teamTag(v)} 阵亡。`);
    }

    function showEvent(e) {
      const {actor:a,target:t} = e;
      const style = e.dodged ? 'miss' : eventStyle(e);
      writeText(els.diceReadout,e.roll ? String(e.roll).padStart(2,'0') : '--');
      els.diceReadout.parentElement.className = 'dice-block ' + style;
      writeText(els.diceVerdict,e.dodged ? '目标闪避' : (grades[e.grade] || actions[e.kind]));
      writeText(els.duelPair,t ? `${a.name} → ${t.name}` : a.name);
      writeText(els.duelWeapon,t ? `${a.weapon.name} · 技能 ${a.skill}%` : `${a.weapon.name} · ${actions[e.kind]}`);
      els.duelPair.title = els.duelPair.textContent;
      return style;
    }
    function animateEvent(e,style) {
      const {actor:a,target:t,victim:v} = e;
      const card = getCardEl(a.id);
      const sfx = state.speed <= 4;
      if (sfx && e.madness) playSfx('madness');
      if (style === 'fumble') {
        if (sfx) playSfx(e.grade === 'fumble' ? 'fumble' : 'jam');
        vfx.spawnMalfunctionBurst(a.id,e.grade === 'fumble');
        if (v && a !== v) vfx.spawnMeleeSlash(a.id,v.id,false,false);
        triggerClassAnim(card,'fumble-flash',400);
        if (!v) spawnFloatText(a.id,a.jammed ? '卡壳' : '哑弹','fumble');
      } else if (t) {
        const hit = e.grade !== 'miss' && !e.dodged;
        const boosted = hit && ['crit','impale'].includes(style);
        const dir = a.team === t.team ? 'self' : a.team === 'red' ? 'right' : 'left';
        vfx.spawnTargetLock(a.id,t.id,t.team === a.team ? '#e056c2' : '#f5b038');
        fireAttackVfx(a,t,a.kind,hit,boosted,hit && !e.amount,e.spent);
        triggerClassAnim(card,'lunge-' + dir,290);
        if (sfx) playSfx(hit ? a.kind : 'miss',e.spent);
        if (boosted) {
          if (sfx) playSfx(style);
          triggerClassAnim(card,'crit-flash',420);
        }
        if (hit && (a.kind === 'cannon' || boosted || a.kind === 'shotgun')) triggerShake(a.kind === 'cannon' || style === 'crit');
        if (!hit) spawnFloatText(t.id,e.dodged ? '闪避' : '未命中',e.dodged ? 'block' : 'miss');
      } else if (e.kind !== 'burn') {
        if (sfx && (e.kind === 'reload' || e.kind === 'unjam')) playSfx('reload');
        spawnFloatText(a.id,actions[e.kind],'status');
      }
      if (v) {
        if (e.amount) {
          triggerClassAnim(getCardEl(v.id),'hit-flash',320);
          triggerClassAnim(getCardEl(v.id),'recoil-hit',270);
        }
        const text = e.amount ? `${e.impales ? '贯穿 ' : ''}−${e.amount}` : e.stunned ? '眩晕' : e.ignited ? '点燃' : '格挡';
        spawnFloatText(v.id,text,e.amount ? (style === 'hit' ? 'dmg' : style) : 'block');
      }
      if (sfx && e.killed) playSfx('kill');
    }


    function describeFight() {
      const ruleTag = activeRuleTags(state.rules).join(' · ');
      const extra = ruleTag ? ` · 规则 ${ruleTag}` : '';
      return `${state.name} · ${DIST_META[state.distance].label} · 红方${Arena.TACTICS[state.tactics.red]} / 蓝方${Arena.TACTICS[state.tactics.blue]}${extra} · 种子 ${state.battle.seed ?? '实时随机'}`;
    }
    function finishBattle(animate) {
      const {winner,round} = state.battle;
      if (!state.record) {
        state.record = Replay.capture(setup(),state.battle);
        rememberFilm(state.record);
      }
      const mvp = state.units.toSorted((a,b) => b.totalDamageDealt - a.totalDamageDealt)[0];
      const survivors = state.units.filter(u => u.team === winner && u.alive).length;
      const outcome = winner === 'draw' ? `平局 · 达到 ${round} 回合上限` : `${TEAMS[winner]}获胜 · ${round} 回合 · ${survivors} 人存活`;
      const summary = mvp.totalDamageDealt ? `${outcome} ｜ MVP ${teamTag(mvp)} · 输出 ${mvp.totalDamageDealt}` : outcome;
      state.paused = false;
      els.victoryText.textContent = summary;
      els.victoryBanner.hidden = false;
      appendLog('result',summary);
      if (animate) playSfx('victory');
    }

    let clearArmTimer = 0;
    function disarmClear() {
      clearTimeout(clearArmTimer);
      clearArmTimer = 0;
      els.btnClearArena.textContent = '清空阵容';
    }
    function stopPlayback() {
      clearTimeout(state.timer);
      state.timer = null;
      disarmClear();
      clearEffects();
    }
    function resetBattle(text = '战局已重置，全员恢复至入场状态。') {
      stopPlayback();
      const scene = {
        duel:1, swat_ak_vs_shoggoth:1, heavy_firepower:1, chicago_1920s:1,
        cultist_chaos:2, tank_vs_mythos:2, flamer_purge:2, sky_horrors:2
      };
      els.mastRow.dataset.scene = missions.find(m=>m.name===state.name)?.scene ?? scene[state.scenario] ?? 0;
      state.battle = state.record = state.last = null;
      state.step = state.furthest = 0;
      state.paused = false;
      state.units = Arena.readyUnits(Arena.prepare({units:state.roster, distance:state.distance, tactics:state.tactics, rules:state.rules}));
      els.victoryBanner.hidden = true;
      startLog();
      appendLog('system', text);
      renderLog();
      renderArena();
      updateHud();
    }

    function begin(paused, seed = readSeed(), tape = null, record = null, filter = 'all', query = '') {
      stopPlayback();
      const game = record ? Replay.start(record) : Arena.createBattle(Arena.prepare(setup()), seed, true, tape);
      state.record = record;
      state.step = state.furthest = 0;
      state.battle = game;
      state.last = null;
      state.paused = paused;
      state.units = game.units;
      els.victoryBanner.hidden = true;
      startLog(filter, query);
      appendLog('system',describeFight());
      // 部署发生变化时 resetBattle 已重建卡片。单步、结算和回看会立即交给 advance 绘制。
      if (!paused) {
        renderLog();
        state.units.forEach(syncCard);
        updateHud();
      }
    }

    function advance(fast = false, limit = Infinity) {
      if (!active()) return;
      const game = state.battle;
      const from = logLines.length;
      const previous = state.last;
      const initial = state.paused && !previous;
      const log=els.logBody;
      const follow=initial || log.scrollTop+log.clientHeight>=log.scrollHeight-12;
      do {
        const round = game.round;
        state.last = game.next();
        state.step++;
        if (game.round !== round) appendLog('system', `第 ${game.round} 回合 · ${game.order.map(teamTag).join(' → ')}`);
        writeEvent(state.last);
      } while (fast && !game.winner && state.step < limit);
      state.furthest = Math.max(state.step,state.furthest);
      if (game.winner) finishBattle(!fast);
      if (initial || fast || game.winner) state.units.forEach(syncCard);
      else {
        const changed = new Set([previous?.actor,previous?.target,previous?.victim,state.last.actor,state.last.target,state.last.victim]);
        for (const u of changed) if (u) syncCard(u);
      }
      // 先写完卡片、战报和检定结果，再统一读取先攻条、战报和弹道的布局。
      syncLog(initial ? screenFrom : from,initial);
      const style=showEvent(state.last);
      updateHud(initial || !!game.winner);
      if (follow) log.scrollTop=log.scrollHeight;
      if (!fast) animateEvent(state.last,style);
      if (active() && !state.paused) scheduleStep(state.last.more ? 520 : 900);
    }
    function scheduleStep(delay) {
      clearTimeout(state.timer);
      state.timer = setTimeout(() => {
        if (active() && !state.paused) advance();
      },delay / state.speed);
    }
    function play(mode) {
      try {
        if (mode === 'fast') stopPlayback();
        if (!active()) begin(mode !== 'auto');
        if (mode === 'auto') {
          ensureAudio();
          scheduleStep(310);
        } else advance(mode === 'fast');
      } catch (err) {
        notify(err.message);
      }
    }
    function pauseOrResume() {
      if (!active()) return;
      clearTimeout(state.timer);
      state.paused = !state.paused;
      if (state.paused) clearEffects();
      else scheduleStep(300);
      updateHud();
    }
    // 从本局种子或实时投骰记录快速重算到目标步，避免为每一击保存全场快照。
    function seek(step) {
      if (!state.battle || (active() && !state.paused) || step < 1 || step > state.furthest || step === state.step) return;
      const {seed, tape} = state.battle;
      const furthest = state.furthest;
      begin(true, seed, tape, state.record, els.logFilter.value, els.logSearch.value);
      state.furthest = furthest;
      advance(true,step);
    }

    function replay(seed, distance, record = null) {
      if (active()) return;
      els.seed.value = seed ?? '';
      els.seed.setCustomValidity('');
      state.distance = distance;
      resetBattle();
      if (seed == null && !record) {
        play('auto');
      } else {
        try {
          begin(true, seed, null, record);
          advance(false);
        } catch (err) {
          notify(err.message);
        }
      }
      // 同种子的分析样本可能没有本局的改选，只有完整回放才携带已知进度。
      if (record) {
        state.furthest = record.result.steps;
        updateReviewBar();
      }
    }
    function exportLog() {
      const details = state.units.map(u => `${teamTag(u)} · ${u.weapon.name} · HP ${u.hp}/${u.maxHp} · 命中 ${u.hits}/${u.checks} · 输出 ${u.totalDamageDealt} · 击杀 ${u.kills}`);
      const lines = logLines.map(row => `[${row.stamp}] ${logTypes[row.type]} ｜ ${row.text}`);
      const tag = state.battle ? (state.battle.seed ?? '实时随机') : '待命';
      download(`战术战报-${tag}.txt`, ['克苏鲁电子斗蛐蛐',...details,'',...lines].join('\n'),'text/plain');
    }

    // 最近战局只存在于本页。用户点击收藏后才写入浏览器。
    const recentFilms = [];
    function rememberFilm(record) {
      if (!recentFilms.includes(record)) recentFilms.unshift(record);
      if (recentFilms.length > 12) recentFilms.pop();
    }

    /* 阵容档案：仅显式保存，浏览器不允许存储时仍可用文件。 */
    const STORAGE_KEY = 'coc7e-arena.setups.v1';
    let archiveRequest = 0;
    function readArchive() {
      try {
        const rows = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
        if (!Array.isArray(rows)) throw new Error();
        return rows.map(Arena.readSetup);
      } catch {
        throw new Error('无法读取浏览器档案，仍可导出或导入 JSON 文件。');
      }
    }
    function writeArchive(rows) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(rows)); }
      catch { throw new Error('浏览器存储不可用或空间不足，请导出 JSON 文件。'); }
      renderArchive();
    }
    function renderArchive() {
      try {
        const rows = readArchive();
        els.savedSetups.innerHTML = rows.map((row,i) => `
          <div class="saved-row">
            <span class="ellipsis"><strong>${escapeHtml(row.name)}</strong>
              <small>${row.units.length} 个单位 · ${DIST_META[row.distance].label} · 种子 ${row.seed ?? '随机'}</small>
            </span>
            <button class="btn" data-load-setup="${i}">载入</button>
            <button class="icon-btn" data-delete-setup="${i}" aria-label="删除 ${escapeHtml(row.name)}">${icon('clear')}</button>
          </div>`).join('') || '<p class="hint-dim">暂无本机档案</p>';
      } catch (err) {
        els.savedSetups.textContent = err.message;
      }
    }
    function openArchive() {
      mountArchiveDialog();
      els.setupName.value = state.name;
      els.archiveMsg.textContent = '';
      els.exportSetup.disabled = els.saveSetup.disabled = !state.roster.length;
      renderArchive();
      els.archiveDialog.showModal();
    }
    function saveSetup(file) {
      try {
        const config = Arena.readSetup(setup(els.setupName.value.trim()));
        if (file) {
          const body = JSON.stringify(config,null,2);
          if (new Blob([body]).size > MAX_FILE_BYTES) throw new Error('阵容档案超过 2 MiB');
          download(`阵容-${config.name}.json`, body, 'application/json');
          message(els.archiveMsg, '已准备好 JSON 档案。');
          return;
        }
        const rows = readArchive();
        const exists = rows.some(row => row.name === config.name);
        if (exists && !window.confirm(`覆盖已有档案「${config.name}」？`)) return;
        writeArchive([config, ...rows.filter(row => row.name !== config.name)]);
        message(els.archiveMsg, `已保存「${config.name}」。`);
      } catch (err) {
        message(els.archiveMsg,err.message,true);
      }
    }
    function loadSaved(config) {
      applySetup(config);
      els.archiveDialog.close();
      notify(`已载入「${config.name}」`);
    }
    function handleSavedClick(event) {
      const button = event.target.closest('button');
      if (!button) return;
      try {
        const rows = readArchive();
        const id = Number(button.dataset.loadSetup ?? button.dataset.deleteSetup);
        const target = rows[id];
        if (!target) return renderArchive();
        if (button.hasAttribute('data-load-setup')) loadSaved(target);
        else if (window.confirm(`删除本机档案「${target.name}」？`)) {
          rows.splice(id,1);
          writeArchive(rows);
          message(els.archiveMsg,'档案已删除。');
        }
      } catch (err) {
        message(els.archiveMsg,err.message,true);
      }
    }
    async function importSetup() {
      const file = els.importSetup.files[0];
      if (!file) return;
      const request = ++archiveRequest;
      els.importSetup.value = '';
      try {
        const config = Arena.readSetup(await readFile(file));
        if (els.archiveDialog.open && request === archiveRequest) loadSaved(config);
      } catch (err) {
        if (request === archiveRequest) message(els.archiveMsg, `导入失败：${err.message}。原阵容未变。`, true);
      }
    }

    /* 统计与三档距离对比 */
    const percent = (n,total) => (100 * n / total).toFixed(1) + '%';
    function scoreTable(headers, values) {
      return `<table>
        <thead><tr><th scope="col">单位</th>${headers.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${state.units.map((u,i) => `<tr class="${u.team}">
          <td>${escapeHtml(teamTag(u))}</td>${values(u,i).map(value=>`<td>${escapeHtml(value)}</td>`).join('')}
        </tr>`).join('')}</tbody>
      </table>`;
    }
    function teamSummary(team) {
      const units = state.units.filter(u => u.team === team);
      const damage = units.reduce((sum,u) => sum + u.totalDamageDealt, 0);
      const kills = units.reduce((sum,u) => sum + u.kills, 0);
      const hits = units.reduce((sum,u) => sum + u.hits, 0);
      const checks = units.reduce((sum,u) => sum + u.checks, 0);
      const alive = units.filter(u => u.alive).length;
      return { team, total:units.length, alive, damage, kills, hits, checks, rate:checks ? percent(hits,checks) : '—' };
    }
    function summaryPlainText() {
      const {stats} = state.battle;
      const sides = ['red','blue'].map(teamSummary);
      const header = `${els.victoryText.textContent} · 种子 ${state.battle.seed ?? '实时随机'}`;
      const overview = sides.map(s => `${TEAMS[s.team]}：总输出 ${s.damage} · 存活 ${s.alive}/${s.total} · 命中 ${s.hits}/${s.checks}（${s.rate}） · 击杀 ${s.kills}`);
      const highlights = `亮点：大成功 ${stats.crits} · 贯穿 ${stats.impales} · 故障/大失败 ${stats.malfs} · 阵亡 ${stats.kills}`;
      const rows = state.units.map(u => {
        const rate = u.checks ? `（${percent(u.hits,u.checks)}）` : '';
        return `- ${teamTag(u)}｜HP ${u.hp}/${u.maxHp}｜命中 ${u.hits}/${u.checks}${rate}｜输出 ${u.totalDamageDealt}｜击杀 ${u.kills}`;
      });
      return ['克苏鲁电子斗蛐蛐 · 战绩明细', header, ...overview, highlights, '', ...rows].join('\n');
    }
    async function copySummary() {
      try {
        if (!navigator.clipboard?.writeText) throw new Error();
        await navigator.clipboard.writeText(summaryPlainText());
        message(els.summaryMsg, '已复制战报摘要到剪贴板。');
      } catch {
        message(els.summaryMsg, '当前环境无法写入剪贴板，请使用「导出完整战报」。', true);
      }
    }
    function showSummary() {
      mountSummaryDialog();
      els.summaryMsg.textContent = '';
      els.finalScore.textContent = `${els.victoryText.textContent} · 种子 ${state.battle.seed ?? '实时随机'}`;
      const red = teamSummary('red'), blue = teamSummary('blue');
      const totalDamage = red.damage + blue.damage;
      const redShare = totalDamage ? percent(red.damage, totalDamage) : '50.0%';
      const blueShare = totalDamage ? percent(blue.damage, totalDamage) : '50.0%';
      const topDamage = Math.max(...state.units.map(u => u.totalDamageDealt), 0);
      const mvp = topDamage > 0 ? state.units.find(u => u.totalDamageDealt === topDamage) : null;
      const {stats} = state.battle;
      const overview = `<div class="summary-overview">
        <div class="summary-teams">${[red,blue].map(s => `<div class="summary-card ${s.team}">
          <div class="summary-card-head"><strong>${TEAMS[s.team]}总输出</strong><b>${s.damage}</b></div>
          <div class="summary-card-meta"><span>存活 ${s.alive}/${s.total}</span><span>命中 ${s.hits}/${s.checks} (${s.rate})</span><span>击杀 ${s.kills}</span></div>
        </div>`).join('')}</div>
        ${totalDamage ? `<div class="proportions" aria-hidden="true"><i class="red" style="width:${redShare}"></i><i class="blue" style="width:${blueShare}"></i></div>` : ''}
        <div class="summary-highlights">
          <span>大成功<strong>${stats.crits}</strong></span>
          <span>贯穿<strong>${stats.impales}</strong></span>
          <span>故障 / 大失败<strong>${stats.malfs}</strong></span>
          <span>阵亡<strong>${stats.kills}</strong></span>
        </div>
      </div>`;
      const teamTotals = { red:red.damage, blue:blue.damage };
      const table = `<table>
        <thead><tr><th scope="col">单位</th><th scope="col">剩余 HP</th><th scope="col">命中 / 检定</th><th scope="col">输出</th><th scope="col">击杀</th></tr></thead>
        <tbody>${state.units.map(u => {
          const hitPct = u.checks ? `<small>${Math.round(100 * u.hits / u.checks)}%</small>` : '';
          const dmgPct = teamTotals[u.team] ? `<small>${Math.round(100 * u.totalDamageDealt / teamTotals[u.team])}%</small>` : '';
          const badge = u === mvp ? '<span class="mvp-tag">MVP</span>' : '';
          return `<tr class="${u.team}">
            <td>${escapeHtml(teamTag(u))}${badge}</td>
            <td>${u.hp}<small>/${u.maxHp}</small></td>
            <td>${u.hits} / ${u.checks}${hitPct}</td>
            <td>${u.totalDamageDealt}${dmgPct}</td>
            <td>${u.kills}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>`;
      els.scoreSummary.innerHTML = overview + table;
      els.summaryDialog.showModal();
    }

    let lab = null;
    let baseline = null;
    let comparison = null;
    let displayedRange;
    function updateBaseline() {
      els.baselineInfo.hidden = !baseline;
      els.pinBaseline.textContent = baseline ? '用当前阵容替换对照' : '设为对照';
      if (baseline) {
        const {name,units,tactics} = baseline;
        els.baselineName.textContent = `对照 · ${name}（${units.length} 个单位） · 红方${Arena.TACTICS[tactics.red]} / 蓝方${Arena.TACTICS[tactics.blue]}`;
      }
    }
    function pinBaseline() {
      baseline = lab.setup;
      comparison = null;
      updateBaseline();
      renderRanges();
      renderAnalysis(displayedRange);
      els.labHint.textContent = '已固定本页对照。关闭面板调整阵容，再次分析时将以相同种子和场数对比。';
    }
    function clearBaseline() {
      baseline = comparison = null;
      updateBaseline();
      if (!els.labResults.hidden) {
        renderRanges();
        renderAnalysis(displayedRange);
        els.labHint.textContent = `每档 ${lab.results.near.total} 场。选择距离查看单位表现。`;
      } else els.labHint.textContent = labHelp;
    }
    function exportAnalysis() {
      const report = data => data && ({setup:data.setup, results:data.results});
      const file = {format:'coc7e-arena-analysis',version:1,current:report(lab),baseline:report(comparison)};
      download(`胜率分析-${labSeed}.json`,JSON.stringify(file,null,2),'application/json');
    }
    let labFrame = 0;
    let labSeed;
    let labHelp;
    function openAnalysis() {
      try {
        labSeed = state.battle?.seed ?? readSeed() ?? baseline?.seed ?? randomSeed();
      } catch (err) {
        notify(err.message);
        return;
      }
      lab = comparison = null;
      mountAnalysisDialog();
      updateBaseline();
      els.firstSeed.textContent = `起始种子 ${labSeed}`;
      els.labHint.textContent = state.record?.orders.length ? '分析由双方策略自动选敌，不沿用回放中的单次改选。'+labHelp : labHelp;
      els.labResults.hidden = true;
      els.analysisDialog.showModal();
    }
    function stopAnalysis() {
      cancelAnimationFrame(labFrame);
      labFrame = 0;
      els.runAnalysis.textContent = '开始分析';
      els.sampleSize.disabled = els.clearBaseline.disabled = false;
      els.labProgress.hidden = true;
    }
    function runAnalysis() {
      if (labFrame) {
        stopAnalysis();
        els.labHint.textContent = '分析已取消。当前战局未改变。';
        return;
      }
      const total = Number(els.sampleSize.value) * Arena.DISTANCES.length;
      const prepareReport = data => {
        const config = Arena.readSetup({...data,seed:labSeed});
        return {setup:config, ...Arena.analysis(config, labSeed)};
      };
      lab = prepareReport(setup());
      comparison = baseline && prepareReport(baseline);
      els.labResults.hidden = true;
      els.labProgress.max = total;
      els.labProgress.value = 0;
      els.labProgress.hidden = false;
      els.sampleSize.disabled = els.clearBaseline.disabled = true;
      els.runAnalysis.textContent = '取消分析';
      els.labHint.textContent = `正在推演 ${comparison ? total * 2 : total} 场战斗…`;
      let completed = 0;
      // 每帧按时间分片，长战局和低性能设备仍能响应取消。
      function work() {
        if (!els.analysisDialog.open) return stopAnalysis();
        const until = performance.now() + 10;
        do {
          lab.next();
          comparison?.next();
          completed++;
        } while (completed < total && performance.now() < until);
        els.labProgress.value = completed;
        if (completed < total) {
          labFrame = requestAnimationFrame(work);
          return;
        }
        stopAnalysis();
        els.labHint.textContent = comparison
          ? `两个阵容每档各 ${total / 3} 场。差值为当前红方胜率减去对照红方胜率。`
          : `已完成 ${total} 场，每档 ${total / 3} 场。选择距离查看单位表现，平局计入样本总数。`;
        renderRanges();
        renderAnalysis(state.distance);
      }
      labFrame = requestAnimationFrame(work);
    }
    const sides = ['red','draw','blue'];
    function renderRanges() {
      els.labResults.hidden = false;
      els.rangeResults.innerHTML = Arena.DISTANCES.map(key => {
        const result = lab.results[key];
        const base = comparison?.results[key];
        const delta = base && 100 * (result.red - base.red) / result.total;
        const widths = sides.map(side => percent(result[side],result.total));
        const label = sides.map((side,i)=>`${TEAMS[side]} ${result[side]} 场 ${widths[i]}`).join('，');
        const change = base ? `对照红方 ${percent(base.red,base.total)} · 差值 ${delta >= 0 ? '+' : ''}${delta.toFixed(1)} 个百分点` : '';
        return `<button class="result-row" data-result-distance="${key}" aria-label="${DIST_META[key].label}，${label} ${change}" title="${label}">
          <strong>${DIST_META[key].label}</strong>
          <span class="rates">${sides.map((side,i)=>`<span class="${side}">${widths[i]}</span>`).join('')}</span>
          <span class="proportions">${sides.map((side,i)=>`<i class="${side}" style="width:${widths[i]}"></i>`).join('')}</span>
          ${change ? `<span class="baseline-diff">${change}</span>` : ''}
        </button>`;
      }).join('');
    }
    function renderAnalysis(dist) {
      displayedRange = dist;
      els.rangeResults.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.resultDistance === dist)));
      const r = lab.results[dist];
      els.sampleTitle.textContent = `${DIST_META[dist].label} · 单位表现`;
      els.sampleRounds.textContent = `平均 ${(r.rounds/r.total).toFixed(2)} 回合`;
      els.unitResults.innerHTML = scoreTable(['生还率','场均输出','场均击杀'], (_,i) => [
        percent(r.units[i].survived,r.total),
        (r.units[i].damage/r.total).toFixed(1),
        (r.units[i].kills/r.total).toFixed(2)
      ]);
      els.sampleList.innerHTML = sides.filter(side=>r[side]).map(side=>
        `<button class="btn ${side}" data-sample-seed="${r.examples[side]}" data-range="${dist}" data-winner="${side}">
          ${icon('step')}${TEAMS[side]}${side === 'draw' ? '' : '胜'} · ${r.examples[side]}
        </button>`).join('');
    }

    /* 回放库和挑战。只把用户明确收藏的战局写入本机，不自动覆盖已存内容。 */
    const FILM_KEY = 'coc7e-arena.films.v1';
    const PROGRESS_KEY = 'coc7e-arena.challenges.v1';
    const FILM_LIMIT = 16 * 1024 * 1024;
    let missions,solved;
    let libraryMode = 'history', film = null, filmRequest = 0, savedFilms = null;
    function readProgress() {
      try {
        const data = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '[]');
        if (Array.isArray(data)) return missions.filter(m=>data.includes(m.id)).map(m=>m.id);
      } catch { /* 存储不可用时仅记在当前页面。 */ }
      return [];
    }

    const movieName = record => record.setup.name + (record.orders.length ? ' · 改选版' : '');
    const outcome = result => result.winner === 'draw' ? '平局' : TEAMS[result.winner] + '获胜';
    const movieMeta = record => [
      DIST_META[record.setup.distance].label, record.result.rounds+' 回合', record.result.steps+' 步',
      record.setup.seed === null ? '实时随机' : '种子 '+record.setup.seed
    ].join(' · ');
    function filmMessage(content = '', error = false) {
      message(els.filmMessage,content,error);
      if (content) els.filmMessage.scrollIntoView({block:'nearest'});
    }
    function getFavorites() {
      if (savedFilms) return savedFilms;
      const files = JSON.parse(localStorage.getItem(FILM_KEY) || '[]');
      if (!Array.isArray(files)) throw new Error();
      savedFilms = files.map(Replay.read);
      return savedFilms;
    }
    function favoriteIndex(record) {
      const key = JSON.stringify(record);
      return getFavorites().findIndex(row=>row===record || JSON.stringify(row)===key);
    }
    function updateStar() {
      let selected = false;
      try { selected = favoriteIndex(film.record) !== -1; } catch { /* 用户收藏时再提示。 */ }
      els.filmStar.setAttribute('aria-pressed',String(selected));
      els.filmStar.innerHTML = icon('star') + (selected ? '已收藏' : '收藏');
      els.filmStar.title = selected ? '取消本机收藏' : '收藏到本机';
    }
    function toggleFavorite() {
      try {
        const {record} = film;
        const copies = getFavorites().slice();
        const index = favoriteIndex(record);
        if (index < 0) copies.unshift(record);
        else copies.splice(index,1);
        localStorage.setItem(FILM_KEY,JSON.stringify(copies));
        savedFilms = copies;
        updateStar();
        filmMessage(index < 0 ? '已收藏到本机。' : '已取消收藏，再次点击可恢复。');
      } catch {
        filmMessage('无法保存到本机，请检查浏览器存储或用「导出回放」保存文件。',true);
      }
    }
    function filmRows(rows,emptyText) {
      return rows.map((record,i)=>{
        const {setup,result} = record;
        const count = team => setup.units.filter(u=>u.team===team).length;
        return `<button class="movie-row" data-film="${i}">
          <span class="movie-match"><strong class="red">${count('red')}</strong> vs <strong class="blue">${count('blue')}</strong></span>
          <span class="movie-name"><strong class="ellipsis">${escapeHtml(movieName(record))}</strong>
            <small>${movieMeta(record)}</small></span>
          <span class="winner ${result.winner}">${outcome(result)}</span>${icon('step')}
        </button>`;
      }).join('') || `<div class="empty-films">${emptyText}</div>`;
    }
    function renderLibrary() {
      els.recentList.innerHTML = filmRows(recentFilms,'还没有战局。完成一场战斗，或导入回放文件。');
      try { els.savedFilms.innerHTML = filmRows(getFavorites(),'打开任意战局，点「收藏」即可保存到本机。'); }
      catch { els.savedFilms.textContent = '本机收藏读取失败，仍可导入或导出回放文件。'; }
    }
    function renderMissions() {
      solved ??= new Set(readProgress());
      els.missionCount.textContent = `${solved.size} / ${missions.length} 已通过`;
      els.missionList.innerHTML = Challenges.places.map((place,scene)=>{
        const levels = missions.filter(entry=>entry.scene===scene);
        return `<article class="episode">
          <div class="episode-visual scene-${scene}">
            <div class="scene-art"></div>
            <div><small>CASE &nbsp; 0${scene+1}</small><h3>${place}</h3></div>
          </div>
          ${levels.map(level=>{
            const done = solved.has(level.id);
            return `<button class="mission-option" data-mission="${level.id}">
              <span><small>${level.protect == null ? '初阶' : '进阶'} · ${DIST_META[level.setup.distance].label}</small>
                <strong>${level.name}</strong></span>
              ${done ? '<small class="cleared">已通过</small>' : icon('step')}
            </button>`;
          }).join('')}
        </article>`;
      }).join('');
    }
    function revealGallery(title,details) {
      filmMessage();
      els.galleryTitle.textContent = title;
      els.filmBack.hidden = els.filmView.hidden = !details;
      els.galleryTabs.hidden = details;
      els.filmLibrary.hidden = details || libraryMode !== 'history';
      els.missionLibrary.hidden = details || libraryMode !== 'missions';
      if (!els.recordDialog.open) els.recordDialog.showModal();
      els.recordDialog.scrollTop = 0;
      els.galleryTitle.focus({preventScroll:true});
    }
    function openGallery(mode = libraryMode) {
      mountRecordDialog();
      ++filmRequest;
      film = null;
      libraryMode = mode;
      const history = mode === 'history';
      els.showHistory.setAttribute('aria-pressed',String(history));
      els.showMissions.setAttribute('aria-pressed',String(!history));
      if (history) renderLibrary();
      else renderMissions();
      revealGallery(history ? '战局回放' : '逆转挑战',false);
    }
    async function importFilm() {
      const file = els.filmFile.files[0];
      if (!file) return;
      const request = ++filmRequest;
      els.filmFile.value = '';
      filmMessage('正在复算战局…');
      try {
        if (file.size > FILM_LIMIT) throw new Error('回放文件不能超过 16 MiB');
        const data = await file.text();
        if (request !== filmRequest || !els.recordDialog.open) return;
        let raw;
        try { raw = JSON.parse(data.replace(/^\uFEFF/,'')); }
        catch { throw new Error('无法解析回放 JSON'); }
        const record = Replay.read(raw);
        rememberFilm(record);
        openFilm(record);
      } catch (error) {
        if (request === filmRequest) filmMessage(`导入失败，${error.message}。场上阵容未改变。`,true);
      }
    }
    function exportFilm() {
      const {record} = film;
      const data = JSON.stringify(record);
      if (new Blob([data]).size > FILM_LIMIT) {
        filmMessage('此局投骰记录超过 16 MiB，无法导出，请改用战报 TXT。',true);
        return;
      }
      const name = movieName(record).replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_');
      download(`战局回放-${name}-${record.setup.seed ?? '实时'}.json`,data,'application/json');
    }
    function playFilm(step) {
      if (active()) return;
      const {record} = film;
      // 不把回放里保存的阵容对象直接交给编辑器，以免后续删改污染历史。
      applySetup(Arena.readSetup(record.setup));
      els.recordDialog.close();
      if (els.expeditionDialog.open) els.expeditionDialog.close();
      begin(true,record.setup.seed,null,record);
      state.furthest = record.result.steps;
      advance(true,step);
      els.arenaPanel.scrollIntoView({block:'start'});
    }

    /* 曲线以双方各自入场时的总 HP 为 100%。阶梯线只在实际损失生命时转折。 */
    function drawPlot() {
      const {frames,initial} = film;
      for (const [team,suffix] of [['red','Red'],['blue','Blue']]) {
        let path = 'M0 0', hp = initial[team];
        for (const f of frames) {
          if (f[team] === hp) continue;
          hp = f[team];
          const x = (1000 * f.step / frames.length).toFixed(2);
          const y = (100 * (1 - hp/initial[team])).toFixed(2);
          path += `H${x}V${y}`;
        }
        els['curve'+suffix].setAttribute('d',path+'H1000');
        els['area'+suffix].setAttribute('d',path+'H1000V100H0Z');
      }
      els.filmStep.max = frames.length;
      els.filmRail.style.setProperty('--first',100/frames.length+'%');
    }
    function moveCursor(f) {
      const {frames,initial} = film;
      els.graphCursor.style.left = 100*f.step/frames.length+'%';
      els.filmRail.style.setProperty('--at',100*f.step/frames.length+'%');
      for (const [team,suffix] of [['red','Red'],['blue','Blue']]) {
        els.graphCursor.querySelector('.'+team).style.top = 100*(1-f[team]/initial[team])+'%';
        els['plot'+suffix].textContent = `${TEAMS[team]} ${f[team]} / ${initial[team]}`;
      }
      els.filmRound.textContent = `第 ${f.round} 回合`;
      els.filmPrev.disabled = f.step === 1;
      els.filmNext.disabled = f.step === frames.length;
      els.filmStep.value = f.step;
      els.filmStep.setAttribute('aria-valuetext',`第 ${f.step} 步，红方 ${f.red} HP，蓝方 ${f.blue} HP`);
      els.filmIndex.textContent = `${f.step} / ${frames.length}`;
    }
    function changeable(f) {
      return f.canChange && (!film.mission || film.record.setup.units[f.actor].team === 'red');
    }
    function frameLabel(f) {
      if (f.killed) return '阵亡';
      if (f.dodged) return '闪避';
      if (f.directed) return '改选';
      if (f.madness) return '疯狂';
      if (f.grade === 'critical') return '大成功';
      if (f.grade === 'extreme') return '极难';
      if (f.amount != null) return f.amount ? '−'+f.amount : '抵挡';
      return grades[f.grade] || actions[f.kind];
    }
    function updateList() {
      const {frames} = film;
      const filter = els.filmFilter.value;
      film.filtered = frames.filter(f=>{
        if (filter === 'choice') return changeable(f);
        if (filter === 'death') return f.killed;
        if (filter === 'highlight') return f.killed || f.wounded || f.dodged || f.directed || f.madness ||
          ['fumble','malfunction','extreme','critical'].includes(f.grade);
        return true;
      });
      film.offset = 0;
      els.actionTitle.textContent = `行动 · ${film.filtered.length}`;
      listFrames(true);
    }
    // 超长对局分段浏览，避免在 DOM 中创建数千个按钮。
    const framePageSize = 40;
    function listFrames(follow = false) {
      const {filtered,record} = film;
      const units = record.setup.units;
      const selected = filtered.findIndex(f=>f.step===film.step);
      if (follow && selected >= 0) film.offset = Math.floor(selected/framePageSize)*framePageSize;
      const offset = film.offset;
      const buttons = filtered.slice(offset,offset+framePageSize).map(f=>{
        const actor = units[f.actor], victim = units[f.victim ?? f.target];
        const line = actor.name + (victim && victim!==actor ? ' → '+victim.name : '');
        return `<button class="frame-option ${actor.team}" data-film-step="${f.step}" aria-pressed="${f.step===film.step}">
          <small>${String(f.step).padStart(2,'0')}</small>
          <span class="ellipsis" title="${escapeHtml(line)}">${escapeHtml(line)}</span>
          <span class="event-impact${f.killed ? ' lethal' : ''}">${frameLabel(f)}</span>
        </button>`;
      });
      if (offset > 0) buttons.unshift('<button class="frame-page" data-page="-1">上一组</button>');
      if (filtered.length > offset+framePageSize) buttons.push('<button class="frame-page" data-page="1">下一组</button>');
      els.filmActions.innerHTML = buttons.join('') || '<div class="no-frame">没有符合条件的行动</div>';
      if (!follow) els.filmActions.scrollTop = 0;
      else followFrame();
    }
    function followFrame() {
      const box = els.filmActions;
      const row = box.querySelector('[aria-pressed="true"]');
      if (!row) return;
      const {top,bottom} = row.getBoundingClientRect(), rect = box.getBoundingClientRect();
      if (top < rect.top) box.scrollTop += top-rect.top;
      if (bottom > rect.bottom) box.scrollTop += bottom-rect.bottom;
    }
    function shotDescription(f) {
      const units = film.record.setup.units, actor = units[f.actor];
      const victim = units[f.victim], target = units[f.target];
      const title = actor.name + (target ? ' → '+target.name : ' · '+actions[f.kind]);
      const details = [];
      if (f.roll) {
        const diceTag = f.rollDice ? ` (${f.diceMod > 0 ? '奖励骰' : '惩罚骰'} ${f.rollDice.join('/')})` : '';
        details.push(`${actor.weapon.name} · ${f.roll}/${actor.skill} ${grades[f.grade]}${diceTag}`);
      }
      if (f.directed) details.push('改选前指向 '+units[f.originalTarget].name);
      if (f.dodged && target) details.push(`被 ${target.name} 闪避（${f.dodgeRoll}/${f.dodgeSkill} ${grades[f.dodgeGrade]}）`);
      if (f.volley) details.push(`各发原伤 [${f.volley.join('、')}]`);
      else if (f.raw != null) details.push('原伤 '+f.raw);
      if (victim) details.push(`${victim.name} 损失 ${f.amount} HP${f.killed ? '，阵亡' : '，剩余 '+f.remaining}`);
      if (f.madness) details.push('陷入疯狂');
      if (f.ignited) details.push('点燃');
      if (f.stunned) details.push('眩晕');
      if (f.woundStunned) details.push('重伤休克');
      if (f.suppressed) details.push('压制');
      return `<span class="portrait">${portraitArt(actor.icon)}</span>
        <div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(details.join(' · ') || actor.weapon.name)}</p></div>`;
    }
    function chooseStep(step) {
      const {record,frames,mission,trial} = film;
      const f = frames[step-1];
      if (!f) return;
      film.step = step;
      film.target = null;
      moveCursor(f);
      if (film.filtered) {
        const button = els.filmActions.querySelector(`[data-film-step="${step}"]`);
        if (!button && film.filtered.length > framePageSize) listFrames(true);
        else {
          const last = els.filmActions.querySelector('[aria-pressed="true"]');
          last?.setAttribute('aria-pressed','false');
          button?.setAttribute('aria-pressed','true');
          followFrame();
        }
      }
      els.shotDetail.innerHTML = shotDescription(f);
      const possible = !trial && changeable(f);
      els.tryTarget.hidden = !possible;
      els.tryTarget.disabled = true;
      els.targetList.hidden = !possible;
      els.targetList.replaceChildren();
      if (!possible) {
        let info;
        if (trial) info = '终局生命变化 · 原局 → 改选后';
        else if (!frames.some(changeable)) info = '没有可改选的命中。需要攻击者理智正常，且命中前至少有两名敌人存活。';
        else info = mission ? '请从可改选的行动中选择一次红方命中。' : '此步无法改选。请在行动列表中选择「可以改选」。';
        els.targetTitle.textContent = info;
        return;
      }
      els.targetTitle.textContent = '改选一个目标 · 预览本次攻击前后的 HP';
      els.targetList.innerHTML = Replay.targets(record,frames,step).map(({slot,hp,remaining,dodged})=>{
        const u = record.setup.units[slot];
        const selected = slot === f.target;
        const after = dodged ? '闪避' : remaining ?? '待续掷';
        return `<button class="target-option ${u.team}" data-target-slot="${slot}" aria-pressed="false" ${selected ? 'disabled' : ''}>
          <span class="portrait">${portraitArt(u.icon)}</span>
          <span class="target-text"><strong class="ellipsis" title="${escapeHtml(u.name)}">${escapeHtml(u.name)}</strong>
            <small><span class="${remaining === 0 ? 'knockout' : ''}">HP ${hp} → ${after}</span><span>护甲 ${u.armor}</span></small></span>
          ${selected ? '<small>原目标</small>' : icon('target')}
        </button>`;
      }).join('');
      els.targetList.scrollTop = 0;
    }

    function showFates(source,branch) {
      const rows = branch.setup.units.map((u,i)=>{
        const before = source.result.units[i][0], after = branch.result.units[i][0];
        const status = !before && after ? 'rescued' : before && !after ? 'lost' : '';
        return {u,before,after,status};
      }).filter(r=>r.before!==r.after).sort((a,b)=>Number(!!b.status)-Number(!!a.status));
      els.fateList.innerHTML = rows.map(({u,before,after,status})=>`
        <div class="fate ${u.team}">
          <span class="portrait">${portraitArt(u.icon)}</span>
          <span class="ellipsis" title="${escapeHtml(teamTag(u))}">${escapeHtml(teamTag(u))}</span>
          <small>${before} → ${after}</small>
          <b class="${status}">${status === 'rescued' ? '生还' : status === 'lost' ? '阵亡' : 'HP'}</b>
        </div>`).join('') || '<p class="fine-print">所有单位的终局 HP 保持不变。</p>';
      els.fateList.scrollTop = 0;
    }
    function showComparison() {
      const {mission,trial,record} = film;
      els.changePanel.hidden = els.fateList.hidden = !trial;
      if (!trial) return;
      const {source,step} = trial;
      showFates(source,record);
      const start = source.result, end = record.result;
      const success = mission && Challenges.won(mission,record);
      let heading = `第 ${step} 步改选 · ${outcome(start)} → ${outcome(end)}`;
      if (mission) heading = (success ? '挑战成功' : '目标未达成') + ' · ' + heading;
      els.changeTitle.textContent = heading;
      const deaths = game => game.units.filter(row=>!row[0]).length;
      const details = [`用时 ${start.rounds} → ${end.rounds} 回合`, `阵亡 ${deaths(start)} → ${deaths(end)} 人`];
      if (mission?.protect != null) {
        const hp = end.units[mission.protect][0];
        details.push(mission.setup.units[mission.protect].name + (hp ? ` 生还，剩余 ${hp} HP` : ' 阵亡'));
      }
      els.changeSummary.textContent = details.join(' · ');
      els.changePanel.classList.toggle('success',!!success);
      els.retryChange.textContent = mission ? '重新尝试' : '回到原局';
      els.adoptChange.hidden = !!mission;
      els.nextMission.hidden = !success;
      els.nextMission.textContent = mission === missions.at(-1) ? '返回挑战' : '下一关';
      if (success) {
        for (const id of readProgress()) solved.add(id);
        solved.add(mission.id);
        try { localStorage.setItem(PROGRESS_KEY,JSON.stringify([...solved])); }
        catch { filmMessage('无法保存进度，本页仍会记住已通过的挑战。',true); }
      }
    }

    function openFilm(record, mission = null, startStep = null, trial = null) {
      mountRecordDialog();
      ++filmRequest;
      film = {record,mission,trial,...Replay.inspect(record)};
      const {frames} = film;
      const candidates = frames.filter(changeable);
      film.step = startStep ?? candidates[0]?.step ?? frames.find(f=>f.killed)?.step ?? 1;
      revealGallery(mission ? '逆转挑战' : '战局回顾',true);
      els.filmTitle.textContent = movieName(record) + ' · ' + outcome(record.result);
      els.filmMeta.textContent = movieMeta(record);
      els.missionPanel.hidden = !mission || !!trial;
      if (mission && !trial) {
        els.missionPanel.className = 'scene-'+mission.scene;
        els.missionGoal.textContent = '只改选一次，让红方获胜' +
          (mission.protect != null ? '并保住'+mission.setup.units[mission.protect].name : '');
        els.missionStory.textContent = mission.story;
        els.missionClue.textContent = mission.hint;
        els.missionClue.hidden = true;
        els.hintToggle.textContent = '查看提示';
        els.hintToggle.setAttribute('aria-expanded','false');
      }
      const note = record.setup.seed === null ? '沿用原投骰，记录用尽后实时续掷。' : '沿用同一固定种子。';
      const warning = !trial && record.orders.length ? '从较早一步改选会取消后续指令。' : '改选可能改变后续行动和骰点。';
      els.filmNote.textContent = note + warning + '载入将替换场上阵容。';
      els.filmFilter.value = !trial && candidates.length ? 'choice' : 'all';
      els.filmFilter.querySelector('[value="choice"]').disabled = !candidates.length;
      updateStar();
      showComparison();
      drawPlot();
      updateList();
      chooseStep(film.step);
    }
    function openMission(mission) {
      openFilm(Replay.simulate(mission.setup),mission);
    }
    function tryChange() {
      if (!film || film.target == null || film.trial) return;
      const {record,step,target,mission} = film;
      try {
        const branch = Replay.branch(record,step,target);
        if (!mission || Challenges.won(mission,branch)) rememberFilm(branch);
        openFilm(branch,mission,step,{source:record,step});
      } catch (error) { filmMessage(error.message,true); }
    }
    /* 这些列表都由数据重新生成。close 是异步事件，快速重开时保留新内容。 */
    function clearOnClose(dialog,...lists) {
      dialog.addEventListener('close',()=>{
        if (!dialog.open) for (const list of lists) {
          releaseObserver(list);
          list.replaceChildren();
        }
      });
    }

    function bindArenaControls() {
      els.btnSandbox.addEventListener('click',()=>openSandbox());
      els.btnHistory.addEventListener('click',()=>openGallery('history'));
      els.btnChallenges.addEventListener('click',()=>openGallery('missions'));
      els.btnReview.addEventListener('click',()=>{
        libraryMode = 'history';
        openFilm(state.record);
      });

      /* 控件与快捷操作 */
      els.btnStart.addEventListener('click',()=>play('auto'));
      els.btnPause.addEventListener('click',pauseOrResume);
      els.btnStep.addEventListener('click',()=>play('step'));
      els.btnFinish.addEventListener('click',()=>play('fast'));
      els.btnReset.addEventListener('click',()=>resetBattle());
      els.btnReplay.addEventListener('click',()=>replay(state.battle.seed,state.distance,state.record));
      els.btnRematch.addEventListener('click',()=>replay(null,state.distance));
      els.btnSummary.addEventListener('click',showSummary);
      els.btnRules.addEventListener('click',() => {
        if (active() && !state.paused) pauseOrResume();
        if (!els.rulesDialog) insert(rulesMarkup());
        els.rulesDialog.showModal();
      });
      for (const button of [els.btnSound,els.expSound]) button.addEventListener('click',() => {
        setSound(!state.soundEnabled);
        if (state.soundEnabled) ensureAudio();
      });
      els.seed.addEventListener('input',() => {
        try { readSeed(); els.seed.setCustomValidity(''); }
        catch (error) { els.seed.setCustomValidity(error.message); }
        if (state.battle && !active()) resetBattle('种子已更改。');
      });
      els.rollSeed.addEventListener('click',() => {
        els.seed.value = randomSeed();
        els.seed.dispatchEvent(new Event('input'));
      });
      els.scenario.addEventListener('change',() => {
        try { loadScenario(els.scenario.value); }
        catch (error) { els.scenario.value = state.scenario; notify(error.message); }
      });
      document.querySelectorAll('[data-dist]').forEach(b=>b.addEventListener('click',()=>{
        if (active() || b.dataset.dist === state.distance) return;
        state.distance = b.dataset.dist;
        resetBattle(`交战距离已切换至${DIST_META[state.distance].label}，分档武器伤害已更新。`);
      }));
      function setSpeed(val) {
        if (![1,2,4,8].includes(val)) return;
        state.speed = val;
        document.documentElement.style.setProperty('--speed-mult',state.speed);
        document.querySelectorAll('[data-speed]').forEach(el => el.setAttribute('aria-pressed',String(Number(el.dataset.speed) === val)));
      }
      document.querySelectorAll('[data-speed]').forEach(b=>b.addEventListener('click',()=>setSpeed(Number(b.dataset.speed))));
      for (const team of ['red','blue']) {
        const field = els[team + 'Tactic'];
        for (const [value,label] of Object.entries(Arena.TACTICS)) field.add(new Option(label,value));
        field.addEventListener('change',() => {
          state.tactics[team] = field.value;
          resetBattle(`${TEAMS[team]}策略已改为${Arena.TACTICS[field.value]}。`);
        });
      }

      els.btnAddRed.addEventListener('click',()=>openDeployment('red'));
      els.btnAddBlue.addEventListener('click',()=>openDeployment('blue'));

      function syncOptionsUI() {
        document.querySelectorAll('[data-red-dice]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.redDice) === state.rules.redDice)));
        document.querySelectorAll('[data-blue-dice]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.blueDice) === state.rules.blueDice)));
        els.ruleDodge.checked = state.rules.dodge;
        els.ruleWoundStun.checked = state.rules.majorWoundStun;
        els.rulePulpHp.checked = state.rules.pulpHp;
        els.btnResetRules.disabled = !Arena.hasCustomRules(state.rules);
        els.btnQuickSwap.disabled = !state.roster.length;
      }
      function openOptions() {
        if (active()) return;
        if (!els.optionsDialog) {
          insert(optionsMarkup());
          bindOptions();
        }
        syncOptionsUI();
        els.optionsDialog.showModal();
      }
      function updateRules(patch, note) {
        if (active()) return;
        state.rules = Arena.readRules({...state.rules, ...patch});
        syncOptionsUI();
        resetBattle(note);
      }
      function quickRandomBrawl(perSide) {
        if (active()) return;
        const presets = getPresetDefinitions();
        const units = [];
        for (const team of ['red','blue']) {
          for (let i = 0; i < perSide; i++) {
            const p = presets[Math.floor(Arena.timeRandom() * presets.length)];
            units.push(Arena.readUnit({...p, name:uniqueName(p.name,team,units), team}, units.length));
          }
        }
        applySetup({
          name:`随机大乱斗 ${perSide}v${perSide}`, units,
          tactics:{...state.tactics}, distance:state.distance, seed:readSeed(), rules:state.rules
        }, 'custom');
        if (els.optionsDialog?.open) els.optionsDialog.close();
        notify(`已生成 ${perSide}v${perSide} 随机大乱斗阵容`);
      }
      function quickMirror() {
        if (active()) return;
        const cap = Math.floor(Arena.MAX_UNITS / 2);
        let source = state.roster.filter(u => u.team === 'red').slice(0, cap);
        if (!source.length) source = state.roster.filter(u => u.team === 'blue').slice(0, cap);
        if (!source.length) {
          const presets = getPresetDefinitions();
          for (let i = 0; i < 3; i++) {
            const p = presets[Math.floor(Arena.timeRandom() * presets.length)];
            source.push(Arena.readUnit({...p, name:uniqueName(p.name,'red',source), team:'red'}, source.length));
          }
        }
        const units = [];
        for (const team of ['red','blue']) {
          for (const u of source) {
            units.push(Arena.readUnit({...u, name:uniqueName(u.name,team,units), team}, units.length));
          }
        }
        applySetup({
          name:'镜像对决', units,
          tactics:{...state.tactics}, distance:state.distance, seed:readSeed(), rules:state.rules
        }, 'custom');
        if (els.optionsDialog?.open) els.optionsDialog.close();
        notify(`已生成 ${source.length}v${source.length} 镜像对决阵容`);
      }
      function quickSwap() {
        if (active() || !state.roster.length) return;
        state.roster = state.roster.map((u,i) => Arena.readUnit({...u, team:u.team === 'red' ? 'blue' : 'red'}, i));
        state.tactics = { red:state.tactics.blue, blue:state.tactics.red };
        state.rules = Arena.readRules({...state.rules, redDice:state.rules.blueDice, blueDice:state.rules.redDice});
        syncOptionsUI();
        rosterChanged('已互换红蓝阵营、策略与奖惩骰。');
        if (els.optionsDialog?.open) els.optionsDialog.close();
        notify('已互换红蓝双方阵营');
      }

      els.btnOptions.addEventListener('click', openOptions);
      function bindOptions() {
        document.querySelectorAll('[data-red-dice]').forEach(b => b.addEventListener('click', () => {
          const val = Number(b.dataset.redDice);
          if (val !== state.rules.redDice) updateRules({redDice:val}, `红方检定调整为${diceModLabel(val)}。`);
        }));
        document.querySelectorAll('[data-blue-dice]').forEach(b => b.addEventListener('click', () => {
          const val = Number(b.dataset.blueDice);
          if (val !== state.rules.blueDice) updateRules({blueDice:val}, `蓝方检定调整为${diceModLabel(val)}。`);
        }));
        els.ruleDodge.addEventListener('change', () => updateRules({dodge:els.ruleDodge.checked}, `CoC 7e 闪避对抗已${els.ruleDodge.checked ? '开启' : '关闭'}。`));
        els.ruleWoundStun.addEventListener('change', () => updateRules({majorWoundStun:els.ruleWoundStun.checked}, `重伤休克检定已${els.ruleWoundStun.checked ? '开启' : '关闭'}。`));
        els.rulePulpHp.addEventListener('change', () => updateRules({pulpHp:els.rulePulpHp.checked}, `低俗克苏鲁双倍生命已${els.rulePulpHp.checked ? '开启' : '关闭'}。`));
        els.btnResetRules.addEventListener('click', () => updateRules({...Arena.DEFAULT_RULES}, '已恢复标准 CoC 7e 规则。'));
        els.btnQuickBrawl3.addEventListener('click', () => quickRandomBrawl(3));
        els.btnQuickBrawl5.addEventListener('click', () => quickRandomBrawl(5));
        els.btnQuickMirror.addEventListener('click', quickMirror);
        els.btnQuickSwap.addEventListener('click', quickSwap);
      }
      els.btnFooterRandom.addEventListener('click', () => quickRandomBrawl(3));
      els.btnFooterMirror.addEventListener('click', quickMirror);

      els.btnClearArena.addEventListener('click',() => {
        if (active()) return;
        if (!clearArmTimer) {
          els.btnClearArena.textContent = '再次点击确认清空';
          clearArmTimer = setTimeout(disarmClear, 3500);
          return;
        }
        disarmClear();
        state.roster = [];
        rosterChanged('已清空阵容。');
        notify('已清空场上单位，可重新部署或新建角色');
      });
      els.arenaStage.addEventListener('click',e=>{
        if (active()) return;
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.clone !== undefined) {
          if (state.roster.length >= Arena.MAX_UNITS) {
            notify(`战场最多容纳 ${Arena.MAX_UNITS} 个单位`);
            return;
          }
          const src = state.roster[Number(b.dataset.clone)];
          if (!src) return;
          const name = uniqueName(src.name, src.team);
          state.roster.push(Arena.readUnit({...src, name}, state.roster.length));
          rosterChanged(`已复制 ${teamTag(src)} → ${name}。`);
          return;
        }
        if (b.dataset.edit !== undefined) openUnitModal(Number(b.dataset.edit));
        if (b.dataset.deploy) openDeployment(b.dataset.deploy);
        if (b.dataset.remove !== undefined) {
          const [u] = state.roster.splice(Number(b.dataset.remove),1);
          rosterChanged(`已移除 ${teamTag(u)}。`);
        }
      });

      els.btnNewUnit.addEventListener('click',()=>openUnitModal());
      els.btnOpenData.addEventListener('click',()=>{
        mountDataDialog();
        renderDataPreviewTable(weaponPage);
        els.dataDialog.showModal();
      });
      els.reviewStep.addEventListener('input',()=>{ els.reviewIndex.textContent = `${els.reviewStep.value} / ${state.furthest}`; });
      els.reviewStep.addEventListener('change',()=>seek(els.reviewStep.valueAsNumber));
      els.prevReview.addEventListener('click',()=>seek(state.step - 1));
      els.nextReview.addEventListener('click',()=>seek(state.step + 1));
      els.logFilter.addEventListener('change',()=>renderLog());
      els.logSearch.addEventListener('input',()=>renderLog());
      els.btnClearLog.addEventListener('click',()=>{ screenFrom = logLines.length; renderLog(); });
      els.btnExportLog.addEventListener('click',exportLog);
      els.btnArchive.addEventListener('click',openArchive);
      els.btnAnalysis.addEventListener('click',openAnalysis);

      // 主战场快捷键：仅在无弹窗且焦点不在输入控件时生效，保留原生按钮的 Space/Enter 语义。
      document.addEventListener('keydown', e => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
        if (document.querySelector('dialog[open]')) return;
        const target = e.target;
        if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input,textarea,select'))) return;
        if (e.key === ' ') {
          if (target instanceof HTMLElement && target.closest('button,a,summary,[role="button"]')) return;
          if (active()) { e.preventDefault(); pauseOrResume(); }
          else if (!els.btnStart.disabled) { e.preventDefault(); play('auto'); }
          return;
        }
        const key = e.key.toLowerCase();
        if (key === 'n' || key === '.') {
          if (!els.btnStep.disabled) { e.preventDefault(); play('step'); }
        } else if (key === 'f') {
          if (!els.btnFinish.disabled) { e.preventDefault(); play('fast'); }
        } else if (key === 'r') {
          e.preventDefault();
          resetBattle();
        } else if (key === 'm') {
          e.preventDefault();
          els.btnSound.click();
        } else if (key === '1' || key === '2' || key === '4' || key === '8') {
          e.preventDefault();
          setSpeed(Number(key));
        } else if (key === '[' && !els.reviewBar.hidden && !els.prevReview.disabled) {
          e.preventDefault();
          seek(state.step - 1);
        } else if (key === ']' && !els.reviewBar.hidden && !els.nextReview.disabled) {
          e.preventDefault();
          seek(state.step + 1);
        }
      });
    }

    /* 雾港远征独立运行，只有主动载入单场回放才交给主战场。 */
    function initExpedition() {
      const presets = Arena.presets(DRIVE_NATIVE_WEAPONS);
      const story = Expedition.build(presets);
      const keys = {story:'coc7e-arena.expedition.v1',endless:'coc7e-arena.endless.v1',frontline:'coc7e-arena.frontline.v1'};
      const memory = new Map(), modes = new Map([['story',{game:story}]]);
      const rulesFor=target=>modes.get(target==='dagon'?'frontline':target);
      let mode = 'story', standard = mode, key = keys.story, bestKey = null;
      let game = story, endless = false, kit, sandbox;
      let fieldView = 'graph';
      let best = 0, exchange = null, rewardChoice = null, draftSeed;
      const dialog = els.expeditionDialog;
      const find = id=>document.getElementById(id);
      const art = (unit,extra='')=>`<span class="portrait ${extra}" title="${escapeHtml(unit.name)}">${endless?kit.portrait(unit):portraitArt(unit.icon)}</span>`;
      const pad = n=>String(n).padStart(2,'0');
      const squad = id=>game.crews.find(c=>c.id===id);
      const stageName = s=>({won:'灯塔重燃',lost:'远征受挫',result:'战后休整',camp:'准备出发'})[s.stage];
      const brief = (s,target=mode)=>target!=='story' ? rulesFor(target).kit.brief(s) :
        `${story.crews.find(c=>c.id===s.crew).name} · 第 ${s.chapter+1}/4 站 · ${stageName(s)}`;
      const toast = (content='',error=false)=>{
        message(els.expNotice,content,error);
        if (content) dialog.scrollTop = 0;
      };
      let run = null, draft = false, pending = null, revision = 0, storageNote = '';
      let selected = 'watch', member = null;
      let show = null, speed = 1;
      const storageError = '浏览器存储不可用，进度仅在本页保留。请导出远征档案。';
      function bestScore() {
        try {
          const value = Number(localStorage.getItem(bestKey));
          if (Number.isSafeInteger(value) && value>0) return value;
        } catch {}
        return 0;
      }
      function badge() {
        dialog.classList.toggle('is-endless',endless);
        dialog.classList.toggle('is-frontline',!!game.frontline);
        els.expStory.setAttribute('aria-pressed',String(!endless));
        els.expEndless.setAttribute('aria-pressed',String(mode==='endless'));
        els.expFrontline.setAttribute('aria-pressed',String(!!game.frontline));
        els.expStoryHelp.hidden = endless;
        els.expEndlessHelp.hidden = !endless;
        els.expBest.textContent = mode==='dagon'?'演练中':endless ? `最佳 ${best} 波` : '独立存档';
        els.expStorage.textContent = storageNote;
        els.expStorage.hidden = !storageNote;
        if (mode==='dagon') return;
        const front=mode==='frontline';
        const label=!run ? '选择小队' : run.stage==='won' || (run.stage==='lost' && run.rallied) ? '查看战绩' : '继续远征';
        if(front) {
          els.expFrontLabel.textContent=run?label:'联合出击';
          els.btnFrontline.title=run?brief(run):'无尽守港 · 联合防线';
        } else {
          els.expTagline.textContent = run ? brief(run) : '四站点灯\n坦克守港';
          els.btnExpedition.title = run ? brief(run) : '雾港远征 · 四站剧情与无尽守港';
          els.expLabel.textContent=label;
        }
      }
      function restore() {
        run = null;
        let file;
        try { file = localStorage.getItem(key); }
        catch { storageNote=storageError; return; }
        try {
          run = file ? game.read(JSON.parse(file)) : null;
          if (endless && run) best = Math.max(best,run.totals.wins);
          storageNote = '';
        } catch {
          storageNote = '本机远征存档损坏或版本不兼容。可导入备份，开始新远征将替换旧档。';
        }
      }
      function persist(next) {
        revision++;
        run = next;
        exchange = rewardChoice = null;
        if (mode==='dagon') return;
        if (endless) best = Math.max(best,run.totals.wins);
        try {
          localStorage.setItem(key,JSON.stringify(game.pack(run)));
          if (endless && best>bestScore()) localStorage.setItem(bestKey,String(best));
          storageNote = '';
        } catch { storageNote=storageError; }
        badge();
      }
      // 只在主动切换、直达或导入无尽档案时加载这套规则。
      async function ensureEndless(target) {
        if (target==='dagon') target='frontline';
        if (modes.has(target)) return;
        if (!await loadEndless()) throw new Error('无尽资源加载失败，请检查网络后重试');
        if (modes.has(target)) return;
        const rules=endlessModule(Arena,Replay,Expedition);
        const defense=rules.build(presets,()=>sandbox?.board,{frontline:target==='frontline'});
        const view=rules.createView(defense,{art,icon,heading,firepower,escapeHtml,download,portraitArt});
        modes.set(target,{game:defense,kit:view});
      }
      function needsField(target=mode) {
        if (sandbox || target==='dagon') return false;
        try { return JSON.parse(localStorage.getItem(keys[target]))?.version===2; }
        catch { return false; }
      }
      async function command(entry=null,step=0) {
        let ticket = ++revision;
        if (!sandbox) toast('正在载入指挥沙盘…');
        try {
          sandbox ??= await loadField();
          if (!dialog.open || ticket!==revision) return;
          toast();
          const {record} = entry ?? {};
          const session = entry ? sandbox.board.start(record.setup,{
            step,limit:record.result.steps,orders:record.orders
          }) : game.openField(run);
          const {chapter,name} = entry ?? {chapter:run.chapter,name:run.routes[run.plan.road].name};
          let changed = false;
          sandbox.show(fieldView,{
            session, title:`第 ${chapter+1} 波 · ${name}`, portrait:kit.portrait,
            objective:game.frontline?game.objective(run,entry):null,
            orderLimit:game.orderLimit, readOnly:!!entry, temporary:mode==='dagon' || !!storageNote,
            save() {
              if (!dialog.open || ticket!==revision) throw new Error('远征进度已更新，请返回营地');
              persist(game.progress(run,session));
              changed = true;
              ticket = revision;
              return mode==='dagon' || !!storageNote;
            },
            leave(view) {
              fieldView = view;
              if (changed && ticket===revision && dialog.open) render();
            }
          });
        } catch(error) {
          if (dialog.open && ticket===revision) toast(error.message,true);
        }
      }
      function route(want) {
        const hash=want==='story'?'':'#'+want;
        if (location.hash===hash || (!hash && !['#endless','#frontline','#dagon'].includes(location.hash))) return;
        try { history.replaceState(history.state,'',location.pathname+location.search+hash); }
        catch { /* 嵌入页可能禁用地址栏更新，保留当前对局。 */ }
      }
      function setMode(want) {
        if (want!==mode || want==='dagon') {
          // 禁用了浏览器存储时，仍可在本页来回切换。
          if(mode!=='dagon') memory.set(key,{run,storageNote,best});
          mode=want;
          if(mode==='endless' || mode==='story') standard=mode;
          endless=mode!=='story';
          key=keys[mode];
          bestKey=endless && key?'coc7e-arena.'+mode+'.best.v1':null;
          ({game,kit}=rulesFor(mode));
          els.expEndlessHelp.replaceChildren();
          best=bestKey?Math.max(memory.get(key)?.best??0,bestScore()):null;
          if (mode==='dagon') {
            run=game.drill();
            storageNote='';
          } else if (memory.has(key)) {
            ({run,storageNote}=memory.get(key));
            memory.delete(key);
          } else restore();
          badge();
        }
        route(want);
      }
      async function switchMode(want) {
        const ticket = ++revision;
        if (want!=='story' && (!rulesFor(want) || needsField(want))) {
          toast('正在载入无尽守港…');
          try {
            await ensureEndless(want);
            if (ticket===revision && needsField(want)) sandbox = await loadField();
          }
          catch (error) {
            if (dialog.open && ticket===revision) toast(error.message,true);
            return;
          }
        }
        if (!dialog.open || ticket!==revision) return;
        setMode(want);
        draft = false;
        resetChoice();
        render();
      }
      function resetChoice() {
        exchange = rewardChoice = null;
        if (endless && !run) draftSeed = randomSeed();
        selected = run?.crew ?? game.crews[0].id;
        member = run?.party[0]?.id;
      }
      function heading(title,kicker,text,kind='') {
        return `<div class="voyage-cover ${kind}">
          <div class="voyage-eyebrow">${kicker}</div>
          <h3>${title}</h3><p>${text}</p>
        </div>`;
      }
      function departure() {
        if (endless) return kit.departure(draftSeed,selected,!!run);
        return `<section id="expDeparture">
          ${heading('雾港远征','EXPEDITION &nbsp; / &nbsp; 01 — 04','带着伤势和物资穿过四道封锁，在破晓前点亮灯塔。','voyage-opening')}
          <div class="voyage-padded">
            <div class="voyage-between">
              <h3>选择出发小队</h3>
              <span class="voyage-muted">初始物资 × 3　重整机会 × 1</span>
            </div>
            <div class="crew-grid" role="group" aria-label="出发小队">
              ${game.crews.map(c=>`<button data-crew="${c.id}" aria-pressed="${selected===c.id}" class="crew-option">
                <span class="crew-pics">${c.team.map(m=>`<span>${art(m)}<b>${m.name}</b></span>`).join('')}</span>
                <span class="crew-copy"><span class="crew-heading"><strong>${c.name}</strong><small>${c.style}</small><i></i></span>
                <span class="crew-info">${c.text}</span></span>
              </button>`).join('')}
            </div>
          </div>
          <div class="voyage-bottom">
            <div class="exp-seed-field">
              <label for="expSeed">远征种子</label>
              <div class="seed-input">
                <input id="expSeed" type="text" inputmode="numeric" maxlength="10" autocomplete="off" placeholder="留空随机" />
                <button class="icon-btn" id="expRoll" aria-label="随机远征种子" title="随机远征种子">${icon('shuffle')}</button>
              </div>
            </div>
            <span class="voyage-muted">${run ? '出发后将替换当前远征进度。' : '与场上阵容独立，进度自动保存。'}</span>
            <div class="tools">${run ? '<button class="btn" id="expCancelNew">返回原进度</button>' : ''}
              <button class="btn btn-go" id="expStart">${run ? '替换并出发' : '准备出发'} ${icon('move')}</button>
            </div>
          </div>
        </section>`;
      }
      function milestones() {
        return `<ol class="exp-path" aria-label="远征路线">${game.chapters.map((c,i)=>{
          const complete = i<run.chapter || i===run.chapter && ['won','result'].includes(run.stage);
          return `<li class="${complete ? 'done' : ''}" ${i===run.chapter ? 'aria-current="step"' : ''}>
            <b>${complete ? '✓' : pad(i+1)}</b><span>${c.title}</span></li>`;
        }).join('')}</ol>`;
      }
      function journal() {
        if (!run.history.length) return '';
        return `<div class="exp-diary"><strong>${icon('history')} 战局回顾</strong>
          ${run.history.map(({record,road,chapter,withdrawn,name},i)=>{
            const title = endless ? `第 ${chapter+1} 波 · ${name}` : game.chapters[chapter].routes[road].name;
            const won = record.result.winner==='red';
            return `<button class="diary-entry" data-diary="${i}"><span class="${won?'won':'lost'}">${won?'胜':record.result.winner==='draw'?'平':'负'}</span>
              ${title}${record.tactical?' · 沙盘':''}${withdrawn?'（已重整）':''} ${icon('play')}</button>`;
          }).join('')}
        </div>`;
      }
      function healthBar(hp,max) {
        const ratio = hp*100/max;
        return `<span class="exp-life"><i style="width:${ratio}%" class="${ratio<=35 ? 'critical' : ratio<=65 ? 'hurt' : ''}"></i></span>`;
      }
      // 有的武器表标注了爆炸半径，单发骰式另存于 dmg_expr。与实战选同一档。
      function firepower(weapon,distance) {
        const {expr,isRangedTier,hasStun,hasBurn} = Arena.damageSpec(weapon,distance);
        if (!distance && isRangedTier) return escapeHtml(weapon.damage);
        return escapeHtml(expr+(hasStun?'+眩晕':'')+(hasBurn?'+燃烧':''));
      }
      function loadout(m) {
        const w = m.weapon, distance = game.roads(run)[run.plan.road].distance;
        const capacity = Arena.ammoCapacity(w.ammo), {auto,cooldown,shots} = Arena.attackProfile(w.attacks);
        const rate = auto ? '全自动' : cooldown ? `每 ${cooldown+1} 回合 1 次` : `每回合最多 ${Math.min(shots,capacity ?? shots)} 次`;
        const ammo = capacity==null ? '' : ` · 弹量 ${capacity} 发`;
        return `<details id="expLoadout">
          <summary><strong>${m.name}</strong> · ${escapeHtml(w.name)} · ${DIST_META[distance].label} ${firepower(w,distance)}</summary>
          <div>${rate}${ammo}${w.impale==='√'?' · 可贯穿':''}${m.db!=='0'?' · DB '+m.db:''}<br>
            ${w.type==='联合防线'?'扩展':'原表'} ${escapeHtml(w.damage)} · 快速出击按单个目标结算</div>
        </details>`;
      }
      function crewPanel() {
        const m = run.party.find(u=>u.id===member) ?? run.party[0];
        const {costs} = game;
        const purchase = (type,symbol,label,allowed)=>{
          const enabled = allowed && run.supply>=costs[type];
          return `<button class="btn" data-buy="${type}" ${enabled ? '' : 'disabled'}
            title="${!allowed ? '已达上限' : enabled ? '消耗 '+costs[type]+' 物资' : '物资不足'}">
            ${icon(symbol)} ${label}<span>${icon('supply')}${costs[type]}</span></button>`;
        };
        return `<section id="expTeam" class="exp-pane">
          <div class="voyage-between">
            <h3>${squad(run.crew).name} <small>${run.party.length} / 4</small></h3>
            <span class="exp-balance">${icon('supply')} 物资 <b id="expSupply">${run.supply}</b></span>
            <button class="text-btn" id="expUndo" ${game.canUndo(run) ? '' : 'disabled'}>${icon('reset')} 撤销</button>
          </div>
          <div class="exp-members" role="group" aria-label="选择整备队员">
            ${(endless?game.deployParty(run):run.party).map(u=>`<button class="exp-member" data-member="${u.id}" aria-pressed="${u.id===m.id}">
              ${art(u)}
              <span class="exp-member-copy">
                <span class="voyage-between"><strong>${u.name}</strong><small>HP ${u.hp} / ${u.maxHp}</small></span>
                ${healthBar(u.hp,u.maxHp)}
              </span>
              <span class="exp-traits"><span>护甲 <b>${u.armor}</b></span><span>技能 <b>${u.skill}%</b></span><span>敏捷 <b>${u.dex}</b></span></span>
            </button>`).join('')}
          </div>
          <div class="exp-treatment">
            ${loadout(m)}
            <div class="exp-purchases">
              ${purchase('medic','aid','治疗 +6',m.hp<m.maxHp)}
              ${purchase('armor','shield','护甲 +2',m.plates<2)}
              ${purchase('train','target','技能 +'+Math.min(10,95-m.skill),m.training<2 && m.skill<95)}
            </div>
          </div>
          ${endless ? kit.market(run,m,exchange) : storyMarket()}
        </section>`;
      }
      function storyMarket() {
        const {costs} = game;
        const recruits = game.recruits(run);
        return `<div class="exp-recruits">
            <div class="voyage-between"><h3>招募增援</h3>
              <small>${run.party.length>=4 ? '小队已满' : !recruits.length ? '暂无增援' : '每人消耗 4 物资'}</small></div>
            ${run.party.length<4 && recruits.length ? `<div class="exp-offers">${recruits.map(u=>`<button data-recruit="${u.id}"
              title="${escapeHtml(u.weapon.name)} · 护甲 ${u.armor} · 敏捷 ${u.dex}"
              ${run.supply<costs.recruit ? 'disabled' : ''}>${art(u)}<span><strong>${u.name}</strong>
              <small>HP ${u.hp} · 技能 ${u.skill}%</small></span>${icon('plus')}</button>`).join('')}</div>` : ''}
          </div>`;
      }
      function openingTargets() {
        const {red,blue} = game.priorities(run);
        const describe = (names,tactic)=>tactic==='random' ? '随机选敌' :
          names.length===1 ? names[0] : names.join('、')+'（随机）';
        return `<div><strong>我方开局首选</strong>${describe(red,run.plan.tactic)}</div>
          <div><strong>敌方开局首选</strong>${describe(blue,game.roads(run)[run.plan.road].tactic)}</div>`;
      }
      function routePanel() {
        const {road} = run.plan;
        const nodes = game.roads(run), site = nodes[road];
        function rewardLabel(route) {
          if (!route.reward) return icon('flag')+' 终战';
          const gain = endless ? game.payout(run,route) : route.reward;
          return icon('supply')+(gain?' +'+gain:' 已满');
        }
        return `<section class="exp-pane exp-roads">
          <div class="voyage-between"><h3>选择路线 <small>${road+1} / 2</small></h3><small>${run.rallied ? '重整已用尽' : '剩余 1 次重整'}</small></div>
          <div class="exp-options" role="group" aria-label="选择路线">
            ${nodes.map((r,i)=>`<button class="road-choice scene-${r.scene}" data-road="${i}" aria-pressed="${i===road}">
              <span class="scene-art"></span>
              <span class="road-title"><i></i><strong>${r.name}</strong><small>${DIST_META[r.distance].label}</small>
                <b>${rewardLabel(r)}</b>
              </span>
              <span class="road-line"><span class="foe-line">${r.foes.map(u=>art(u)).join('')}</span>
                <span>${r.foes.length} 名敌人<br/>${r.dodge ? '闪避 · ' : ''}${Arena.TACTICS[r.tactic]}</span>
              </span>
              ${r.mission?kit.mission(run,r,i):''}
            </button>`).join('')}
          </div>
          <div class="exp-intel">
            <div class="voyage-between"><strong>${site.name} · 敌情</strong><small>${site.dodge?'双方启用闪避':'标准规则'}</small></div>
            ${site.foes.map(u=>`<details>
              <summary class="intel-row">${art(u)}<span class="intel-name">${u.name}</span>
                <small>HP ${u.startHp??u.maxHp}</small><small>甲 ${u.armor}</small>
                <small>伤害 ${firepower(u.weapon,site.distance)}</small></summary>
              <div class="intel-detail">${escapeHtml(u.weapon.name)} · 敏捷 ${u.dex} · 技能 ${u.skill}%${u.db!=='0' ? ' · DB '+u.db : ''}${u.startHp?' · 齐射前 '+u.maxHp+' HP':''}
                ${endless ? kit.sighting(u) : ''}</div>
            </details>`).join('')}
          </div>
          <div id="expFocus" role="status">${openingTargets()}</div>
          ${endless?'<p id="expFieldInfo">沙盘出击可指挥走位和集火。炮火会误伤友军，胜负和伤亡计入守港。</p>':''}
        </section>`;
      }
      function camp() {
        const {road,tactic} = run.plan;
        const c = game.chapters?.[run.chapter];
        return `<section id="expCamp">
          ${endless ? kit.banner(run) : `<div class="voyage-cover voyage-station">
            <div class="voyage-eyebrow">${c.time} &nbsp; / &nbsp; 第 ${pad(run.chapter+1)} 站 &nbsp; · &nbsp; 种子 ${run.seed}</div>
            <h3>${c.title}</h3><p>${c.line}</p>
            ${milestones()}
          </div>`}
          ${game.frontline?kit.orders(run):''}
          <div class="exp-columns">${crewPanel()}${routePanel()}</div>
          ${journal()}
          <div class="voyage-bottom">
            <label for="expTactic">选敌战术</label>
            <select id="expTactic" aria-label="远征选敌战术">
              ${Object.entries(Arena.TACTICS).map(([id,t])=>`<option value="${id}" ${tactic===id?'selected':''}>${t}</option>`).join('')}
            </select>
            <button class="btn" id="expIntelJump">敌情</button>
            <small>生命与整备跨战保留，弹药自动补满。</small>
            ${endless?`<button class="btn" id="expCommand" aria-describedby="expFieldInfo">${icon('board')}沙盘出击</button>`:''}
            <button class="btn btn-go" id="expFight">${endless?'快速':''}出击<span> · ${game.roads(run)[road].name}</span> ${icon('move')}</button>
          </div>
        </section>`;
      }
      function scoreRow(unit) {
        const {hp,maxHp,fights,damage,kills,rescued} = unit;
        return `<div class="exp-survivor ${hp?'':'gone'}">${art(unit)}
          <div><strong>${unit.name}</strong><small>${fights ? fights+' 战 · ' : ''}输出 ${damage} · 击杀 ${kills}</small></div>
          <b>${rescued?'已救回 · '+hp+' HP':hp?'HP '+hp+' / '+maxHp:'阵亡'}</b></div>`;
      }
      function battleReport(record,reward) {
        const end = record.result;
        const allies = record.setup.units.filter(u=>u.team==='red');
        const rescued=run.plan.rescue && end.winner==='red';
        return `<div class="exp-report">
          <div class="exp-totals">
            <span>${end.winner==='draw' ? '平局' : '本战回合'}<b>${end.rounds}</b></span>
            <span>${rescued?'搜救后归队':'本战生还'}<b>${run.party.length} / ${allies.length}</b></span>
            <span>累计阵亡<b>${endless ? run.totals.deaths : run.fallen.length}</b></span>
            <span>物资余额<b>${reward ? '<em>'+(run.supply-reward)+' → </em>' : ''}${run.supply}</b></span>
          </div>
          <div class="exp-end-crew">
            ${allies.map((m,i)=>{
              const [hp,,,,,damage,kills]=end.units[i];
              return scoreRow({...m,hp:rescued?run.party[i].hp:hp,damage,kills,rescued:rescued && hp<=0});
            }).join('')}
          </div>
        </div>`;
      }
      const howToEarn = {
        '一鼓作气':'没有使用重整', '绝地反击':'重整后成功通关', '全员生还':'无人阵亡',
        '原班人马':'没有招募增援', '险路突围':'四站都从第二条路线突破'
      };
      function campaignReport() {
        const total = game.report(run);
        return `<div id="expHonors" class="exp-report">
          <div class="voyage-between">
            <h3>全程战绩</h3>
            <button id="expReport" class="btn">${icon('down')} 下载战报</button>
          </div>
          ${total.honors.length ? `<div class="exp-ribbons">${total.honors.map(name=>
            `<span title="${howToEarn[name]}">${icon('star')} ${name}</span>`).join('')}</div>` : ''}
          <div class="exp-totals">
            <span>突破关卡<b>${total.wins} / 4</b></span><span>总回合<b>${total.rounds}</b></span>
            <span>总输出<b>${total.damage}</b></span><span>总击杀<b>${total.kills}</b></span>
          </div>
          <div class="exp-end-crew">${total.crew.map(scoreRow).join('')}</div>
          ${run.rallied ? '<small>已重整的战斗保留回放，不计入全程战绩。</small>' : ''}
        </div>`;
      }
      function downloadReport() {
        const total = game.report(run);
        const team = squad(run.crew).name;
        const title = run.stage==='won' ? '灯塔重燃' : '长夜未尽';
        const lines = [
          `雾港远征 · ${title}`, `${team} · 种子 ${run.seed} · 剩余物资 ${run.supply}`,
          `突破 ${total.wins}/4 站 · ${total.rounds} 回合 · 输出 ${total.damage} · 击杀 ${total.kills}`,
          ...total.honors.map(name=>name+' · '+howToEarn[name]), '', '全程战绩',
          ...total.crew.map(m=>`${m.name} · ${m.fights} 战 · 输出 ${m.damage} · 击杀 ${m.kills} · ${m.hp?'HP '+m.hp+'/'+m.maxHp:'阵亡'}`),
          '', '远征日志'
        ];
        const names = new Map([...run.party,...run.fallen].map(m=>[m.id,m.name]));
        const labels = {recruit:'招募',train:'训练',armor:'加固',medic:'治疗'};
        const outcomes = {red:'胜',blue:'负',draw:'平'};
        let battle = 0;
        for (const action of run.actions) {
          if (action.type==='fight') {
            const {record,chapter,road,reward,withdrawn} = run.history[battle++];
            const {setup,result} = record;
            const site = game.chapters[chapter].routes[road];
            lines.push(`第 ${chapter+1} 站 · ${site.name} · ${Arena.TACTICS[setup.tactics.red]} · ${outcomes[result.winner]} · ${result.rounds} 回合 · 物资 +${reward} · 战斗种子 ${setup.seed}${withdrawn?'（已重整，不计入全程战绩）':''}`);
          } else if (action.type==='rally') lines.push('重整队伍');
          else if (action.type==='next') lines.push('');
          else lines.push(`${labels[action.type]}${names.get(action.id)} · 物资 −${game.costs[action.type]}`);
        }
        download(`远征战报-${team}-${run.seed}.txt`,lines.join('\n'),'text/plain');
      }

      function result() {
        const {record,chapter,road:lane,reward,losses} = run.history.at(-1);
        if (endless) return kit.result(run,best,battleReport(record,reward),journal(),rewardChoice);
        const site = game.chapters[chapter].routes[lane];
        const won = run.stage==='won', lost = run.stage==='lost', retry = lost && !run.rallied;
        const finished = won || (lost && !retry);
        const title = won ? '灯塔重燃' : retry ? '远征受挫' : lost ? '长夜未尽' : '突破 · '+site.name;
        const body = won ? '第一束灯光划开海雾。海岸那头，失踪已久的渡船终于鸣笛回应。' :
          retry ? '还剩一次重整机会。全队回到本战前的状态，重新掷骰。可以调整战术，或另选路线。' :
          lost ? '潮水没过了最后一级台阶。重整机会已用尽，下一队人会沿你们的足迹出发。' :
          (losses.length ? losses.map(m=>m.name).join('、')+'阵亡。幸存者带着伤势继续前行。' : '全员生还。补满弹药，准备前往下一站。');
        const summary = battleReport(record,reward);
        return `<section id="expResult">
          ${heading(title,`${won?'05:12':game.chapters[chapter].time} &nbsp; / &nbsp; ${site.name} · ${squad(run.crew).name} · 种子 ${run.seed}`,body,lost?'voyage-defeat':won?'voyage-victory':'')}
          ${milestones()}
          ${finished ? `${campaignReport()}<details id="expLast"><summary>本战明细 · ${site.name}</summary>${summary}</details>` : summary}
          ${journal()}
          <div class="voyage-bottom">
            <button id="expRewatch" class="btn">${icon('play')} 重看本战</button>
            <small>回顾与改选不会改变远征战果。</small>
            ${run.stage==='result' ? `<button id="expContinue" class="btn btn-go">下一站 · ${game.chapters[chapter+1].title} ${icon('move')}</button>` :
              retry ? `<button id="expRally" class="btn btn-go">${icon('reset')} 重整队伍 · 1 次</button>` :
              `<button id="expAgain" class="btn btn-go">再次出发 ${icon('move')}</button>`}
          </div>
        </section>`;
      }
      // 播放已结算的单场记录，不改写营地。停播、关窗和切换页面都取消计时器。
      function stopShow() {
        clearTimeout(show?.timer);
        show = null;
      }
      function queueStep() {
        if (!show || show.paused) return;
        clearTimeout(show.timer);
        show.timer = setTimeout(playStep, (show.battle.winner ? 950 : 800)/speed);
      }
      function combatRows(team) {
        return show.battle.units.filter(u=>u.team===team).map(u=>`<div class="exp-combatant ${team}" data-slot="${u.slot}">
          ${art(u)}<div><strong>${u.name}</strong>${healthBar(u.hp,u.maxHp)}
            <small>HP ${u.hp} / ${u.maxHp}</small></div>
        </div>`).join('');
      }
      // 位置在整场战斗中不变。保留头像和血条，只改动行动者、受击者和最近三行日志。
      function drawBattle(e) {
        const {battle,record,rows} = show;
        const {actor,target,victim,amount} = e;
        find('expCounter').textContent = `${battle.steps} / ${record.result.steps}`;
        find('expProgress').value = battle.steps;
        if(show.objective) {
          const label=show.objective(battle);
          if(show.tracker.textContent!==label) show.tracker.textContent=label;
        }
        if (battle.round!==show.round) {
          show.round = battle.round;
          find('expTurn').textContent = '第 '+battle.round+' 回合';
        }
        show.acting?.classList.remove('acting');
        show.struck?.classList.remove('struck');
        for (const impact of show.impacts) impact.remove();
        show.impacts.length = 0;
        show.acting = rows[actor.slot];
        show.acting.classList.add('acting');
        function mark(row,text) {
          const el = document.createElement('b');
          el.className = 'exp-impact';
          el.textContent = text;
          row.append(el);
          show.impacts.push(el);
        }
        if (victim) {
          const row = rows[victim.slot];
          mark(row,amount?'−'+amount:'抵挡');
          if (amount) {
            const ratio = victim.hp*100/victim.maxHp;
            const bar = row.querySelector('.exp-life i');
            bar.style.width = ratio+'%';
            bar.className = ratio<=35 ? 'critical' : ratio<=65 ? 'hurt' : '';
            row.querySelector('small').textContent = victim.alive ? `HP ${victim.hp} / ${victim.maxHp}` : '阵亡';
            if (!victim.alive) row.classList.add('gone');
            row.classList.add('struck');
            show.struck = row;
          }
        }
        if (target && target!==victim) mark(rows[target.slot],e.dodged?'闪避':'未中');
        const grade = grades[e.grade] || actions[e.kind];
        find('expRollValue').textContent = e.roll ? pad(e.roll) : '—';
        find('expGrade').textContent = e.dodged ? '闪避' : grade;
        find('expActor').textContent = actor.name;
        find('expWeapon').textContent = actor.weapon.name;

        const name = actor.name+(target?' → '+target.name:'');
        let note = e.dodged?'目标闪避':grade;
        if (victim) note+=` · ${victim.name} −${amount} HP${e.killed?'，阵亡':e.ignited?'，点燃':e.stunned?'，眩晕':e.suppressed?'，压制':''}`;
        const log = find('expPlays');
        if (battle.steps===1) log.replaceChildren();
        if (log.childElementCount===3) log.lastElementChild.remove();
        log.insertAdjacentHTML('afterbegin',`<div class="${actor.team}"><b>${pad(battle.steps)}</b>
          <span>${escapeHtml(name)}</span><small>${escapeHtml(note)}</small></div>`);
      }
      function playStep() {
        if (!show) return;
        if (!dialog.open) { stopShow(); return; }
        if (show.battle.winner) { render(); return; }
        const e = show.battle.next();
        drawBattle(e);
        if (e.kind==='attack') playSfx(e.grade==='malfunction'?'jam':e.actor.kind,e.spent);
        else if (e.kind==='reload') playSfx('reload');
        if (show.battle.winner) find('expStep').textContent='查看结果';
        queueStep();
      }
      function watch() {
        stopShow();
        const {record} = run.history.at(-1);
        show = {record,battle:Replay.start(record),rows:[],impacts:[],round:1,timer:null,paused:false};
        els.expDrill.hidden = els.expModes.hidden = els.expGuide.hidden = els.expNew.hidden = els.expLoad.hidden = els.expSave.hidden = true;
        els.expSound.hidden = false;
        els.expScene.innerHTML = `<section id="expLive">
          <div class="live-caption voyage-cover">
            <div class="voyage-eyebrow">${findSite()} · ${DIST_META[record.setup.distance].label} · ${Arena.TACTICS[record.setup.tactics.red]}</div>
            <div class="voyage-between"><h3 id="expTurn">第 1 回合</h3><span id="expCounter">0 / ${record.result.steps}</span></div>
            <progress id="expProgress" aria-label="当前战斗进度" value="0" max="${record.result.steps}"></progress>
            ${game.frontline?'<span id="expObjective"></span>':''}
          </div>
          <div id="expBattle">
            <div class="combat-side"><h3>${squad(run.crew).name}</h3>${combatRows('red')}</div>
            <div class="combat-die">
              <div class="exp-roll"><small>1D100</small>
                <strong id="expRollValue">—</strong><span id="expGrade">准备行动</span></div>
              <p id="expActor">等待检定</p><small id="expWeapon">${Arena.TACTICS[record.setup.tactics.red]}</small>
            </div>
            <div class="combat-side"><h3>敌方</h3>${combatRows('blue')}</div>
          </div>
          <div id="expPlays" role="log"><div class="exp-ready">双方已就位</div></div>
          <div class="voyage-bottom">
            <button class="btn" id="expPause">${icon('pause')} 暂停</button>
            <button class="btn" id="expStep" disabled>${icon('step')} 单步</button>
            <button class="btn" id="expSpeed" title="播放速度">${speed}×</button>
            <button class="btn btn-go" id="expFinish">${icon('fast')} 结算</button>
          </div>
        </section>`;
        for (const row of find('expBattle').querySelectorAll('.exp-combatant')) show.rows[row.dataset.slot]=row;
        if(game.frontline) {
          show.objective=game.objective(run,run.history.at(-1));
          show.tracker=find('expObjective');
          show.tracker.textContent=show.objective(show.battle);
        }
        focusHeader();
        queueStep();
      }
      function findSite() {
        const last = run.history.at(-1);
        return endless ? `第 ${last.chapter+1} 波 · ${last.name}` : game.chapters[last.chapter].routes[last.road].name;
      }
      function pause() {
        clearTimeout(show.timer);
        show.paused = !show.paused;
        find('expPause').innerHTML = show.paused ? icon('play')+' 继续' : icon('pause')+' 暂停';
        find('expStep').disabled = !show.paused;
        queueStep();
      }
      function help(open) {
        if (open && endless && !els.expEndlessHelp.hasChildNodes()) els.expEndlessHelp.innerHTML = kit.guide();
        els.expHelp.hidden = !open;
        els.expGuide.setAttribute('aria-expanded',String(open));
        if (open) dialog.scrollTop = 0;
      }
      function focusHeader() {
        help(false);
        dialog.scrollTop = 0;
        els.expTitle.focus({preventScroll:true});
      }
      function previewImport(next,target=mode) {
        pending = next ? {next,target} : null;
        els.expModes.inert = !!next;
        els.expDrill.inert = !!next;
        els.expImport.hidden = !next;
        els.expScene.inert = !!next;
        els.expNew.disabled = !!next;
        if (!next) return;
        const label = {endless:'无尽',frontline:'联合防线',story:'剧情'}[target];
        els.expImportInfo.textContent = `${brief(next,target)} · 种子 ${next.seed}。确认后将替换${label}进度。`;
        dialog.scrollTop = 0;
        els.expCancelImport.focus({preventScroll:true});
      }
      function render(focus=null) {
        stopShow();
        previewImport(null);
        toast();
        const setup = draft || !run;
        els.expModes.hidden = els.expGuide.hidden = els.expLoad.hidden = false;
        els.expSound.hidden = true;
        els.expSave.hidden = !run;
        els.expNew.hidden = setup || mode==='dagon';
        els.expDrill.hidden = mode!=='dagon';
        const y = dialog.scrollTop;
        els.expScene.innerHTML = setup ? departure() : run.stage==='camp' ? camp() :
          run.stage==='field' ? kit.paused(run,journal()) : result();
        if (!focus) focusHeader();
        else {
          dialog.scrollTop = y;
          els.expScene.querySelector(focus)?.focus({preventScroll:true});
        }
      }
      function act(action,focus) {
        const next = game.act(run,action);
        persist(next);
        if (action.type==='fight') {
          rememberFilm(run.history.at(-1).record);
          watch();
          return;
        }
        if (action.type==='rally' || action.type==='next') resetChoice();
        if (action.type==='recruit') member=action.id;
        render(focus);
      }
      async function importRun(file) {
        if (!file) return;
        const ticket = ++revision;
        previewImport(null);
        toast('正在重新推演档案中的战斗…');
        try {
          const data = await readFile(file);
          if (!dialog.open || ticket!==revision) return;
          const target = data?.format==='coc7e-arena-frontline'?'frontline':
            data?.format==='coc7e-arena-endless'?'endless':'story';
          if (target!=='story') await ensureEndless(target);
          if (target!=='story' && data.version===2 && ticket===revision) sandbox ??= await loadField();
          if (!dialog.open || ticket!==revision) return;
          const next = modes.get(target).game.read(data);
          toast();
          help(false);
          previewImport(next,target);
        } catch (error) {
          if (dialog.open && ticket===revision) toast('导入失败，'+error.message+'。当前进度未变。',true);
        }
      }
      function previewTeams() {
        const raw = find('expSeed').value.trim();
        const valid = /^\d{1,10}$/.test(raw) && Number(raw)<=0xffffffff;
        find('expStart').disabled = !valid;
        find('expSeed').setAttribute('aria-invalid',String(!valid));
        find('expSeedError').hidden = valid;
        find('expDraft').classList.toggle('invalid',!valid);
        if (valid) {
          draftSeed = Number(raw);
          find('expDraft').innerHTML = kit.teams(draftSeed,selected);
        }
      }
      function beginJourney() {
        const raw = find('expSeed').value.trim();
        if (raw && !/^\d{1,10}$/.test(raw)) throw new Error('远征种子必须是整数，或留空随机');
        persist(game.start(raw ? Number(raw) : randomSeed(),selected));
        draft = false;
        resetChoice();
        render();
      }
      function handleButton(b) {
        const data = b.dataset;
        if (data.crew) {
          selected = data.crew;
          dialog.querySelectorAll('[data-crew]').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
        } else if (data.reward) {
          rewardChoice = data.reward;
          dialog.querySelectorAll('[data-reward]').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
        } else if (data.member) {
          exchange = null;
          member = data.member;
          render(`[data-member="${member}"]`);
        } else if (data.support || data.rescue!=null) {
          const {road,tactic,support,rescue}=run.plan;
          persist(game.plan(run,road,tactic,data.support??support,data.rescue==null?rescue:data.rescue==='true'));
          render(data.support?`[data-support="${data.support}"]`:`[data-rescue="${data.rescue}"]`);
        } else if (data.road!=null) {
          persist(game.plan(run,Number(data.road),run.plan.tactic));
          render(`[data-road="${run.plan.road}"]`);
        } else if (data.buy) {
          act({type:data.buy,id:member},`[data-member="${member}"]`);
        } else if (data.recruit) {
          if (endless && run.party.length===game.capacity) {
            exchange = data.recruit;
            render('#expReplace');
            find('expExchange').scrollIntoView({block:'nearest'});
          } else act({type:'recruit',id:data.recruit},`[data-member="${data.recruit}"]`);
        } else if (data.diary!=null) {
          const entry = run.history[Number(data.diary)];
          const {record} = entry;
          if (record.tactical) return command(entry);
          libraryMode = 'history';
          rememberFilm(record);
          openFilm(record);
        } else switch (b.id) {
          case 'expGuide': help(els.expHelp.hidden); break;
          case 'expStory': switchMode('story'); break;
          case 'expEndless': switchMode('endless'); break;
          case 'expFrontline': switchMode('frontline'); break;
          case 'expTryBoss':
          case 'expDemo':
          case 'expRestartDrill': switchMode('dagon'); break;
          case 'expEndDrill': switchMode('frontline'); break;
          case 'expReport': endless ? kit.report(run,best) : downloadReport(); break;
          case 'expLoad': els.expFile.click(); break;
          case 'expSave':
            download(`${game.frontline?'联合防线':'雾港远征'}-${squad(run.crew).name}-${run.seed}.json`,JSON.stringify(game.pack(run),null,2),'application/json');
            break;
          case 'expRoll':
            find('expSeed').value=randomSeed();
            if (endless) previewTeams();
            break;
          case 'expFleet':
          case 'expArmored': {
            const start = b.id==='expFleet'?{seed:115,crew:'east'}:game.armored(randomSeed());
            selected = start.crew;
            find('expSeed').value = start.seed;
            previewTeams();
            break;
          }
          case 'expRefresh': act({type:'refresh'},'#expRefresh'); break;
          case 'expKeep': {
            const id = exchange;
            exchange = null;
            render(`[data-recruit="${id}"]`);
            break;
          }
          case 'expReplace':
            act({type:'recruit',id:exchange,replace:member},`[data-member="${exchange}"]`);
            break;
          case 'expNew':
          case 'expAgain':
            if (mode==='dagon') { switchMode('dagon'); break; }
            draft=true;
            selected=run.crew;
            if (endless) draftSeed=randomSeed();
            exchange=null;
            render();
            break;
          case 'expCancelNew': draft=false; render(); break;
          case 'expStart': beginJourney(); break;
          case 'expCancelImport': previewImport(null); focusHeader(); break;
          case 'expAccept':
            setMode(pending.target);
            persist(pending.next);
            draft=false;
            resetChoice();
            render();
            break;
          case 'expUndo':
            persist(game.undo(run));
            if (!run.party.some(m=>m.id===member)) member=run.party[0].id;
            render(`[data-member="${member}"]`);
            break;
          case 'expRouteJump':
          case 'expIntelJump':
            dialog.querySelector('.exp-roads').scrollIntoView({block:'start'});
            dialog.querySelector('[data-road][aria-pressed="true"]').focus({preventScroll:true});
            break;
          case 'expCommand':
          case 'expResumeField': command(); break;
          case 'expFight': act({type:'fight',...run.plan}); break;
          case 'expPause': pause(); break;
          case 'expSpeed':
            speed = speed===8 ? 1 : speed*2;
            b.textContent=speed+'×';
            queueStep();
            break;
          case 'expStep': playStep(); break;
          case 'expFinish': render(); break;
          case 'expHighlight': {
            const last=run.history.at(-1);
            command(last,last.record.blast.peak.step);
            break;
          }
          case 'expRewatch': {
            const last=run.history.at(-1);
            if(last.record.tactical) command(last);
            else watch();
            break;
          }
          case 'expRally': act({type:'rally'}); break;
          case 'expContinue':
            act(endless ? {type:'next',reward:rewardChoice ?? game.rewards(run)[0].id} : {type:'next'});
            break;
        }
      }
      dialog.addEventListener('click',e=>{
        const button = e.target.closest('button');
        if (!button || button.disabled || !dialog.open) return;
        try { handleButton(button); }
        catch (error) { toast(error.message,true); }
      });
      dialog.addEventListener('keydown',e=>{
        if (!dialog.open || !show || e.defaultPrevented || e.isComposing || e.keyCode===229 || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key===' ' && !e.target.closest('input,select,textarea,button,a,[role="button"]')) {
          e.preventDefault();
          pause();
        }
      });
      dialog.addEventListener('input',e=>{
        if (endless && e.target.id==='expSeed') previewTeams();
      });
      dialog.addEventListener('change',e=>{
        if (e.target.id==='expCall' && e.target.value) {
          try {
            const start=game.armored(randomSeed(),e.target.value);
            selected=start.crew;
            find('expSeed').value=start.seed;
            previewTeams();
            toast();
          } catch(error) { toast(error.message,true); }
          e.target.value='';
        }
        if (e.target.id==='expTactic') {
          persist(game.plan(run,run.plan.road,e.target.value));
          find('expFocus').innerHTML = openingTargets();
        }
        if (e.target===els.expFile) {
          const file = els.expFile.files[0];
          els.expFile.value = '';
          importRun(file);
        }
      });
      // close 回调在下一帧触发，先同步移除直达地址，避免立即刷新时重开弹窗。
      dialog.addEventListener('beforetoggle',e=>{
        if (e.newState==='closed') route('story');
      });
      dialog.addEventListener('close',()=>{
        if (dialog.open) return;
        revision++;
        stopShow();
        releaseAudio();
        previewImport(null);
        els.expScene.replaceChildren();
        route('story');
      });
      function openExpedition(want) {
        if (active()) return;
        if (!dialog.open) {
          dialog.showModal();
          draft = false;
          resetChoice();
          render();
        }
        if (want!==mode || want==='dagon') switchMode(want);
        else route(want);
      }
      els.btnExpedition.addEventListener('click',()=>openExpedition(standard));
      els.btnFrontline.addEventListener('click',()=>openExpedition('frontline'));
      window.addEventListener('storage',async e=>{
        if (mode==='dagon') {
          if(e.key===null) memory.clear();
          else memory.delete(e.key);
          return;
        }
        if (e.key===null) {
          memory.clear();
          best = 0;
        } else if (e.key===bestKey) {
          best = Math.max(bestScore(),endless && run ? run.totals.wins : 0);
          badge();
          return;
        } else if (e.key!==key) {
          memory.delete(e.key);
          return;
        }
        const ticket=++revision;
        if (els.sandboxDialog.open && dialog.open) els.sandboxDialog.close();
        if (endless && needsField()) {
          try { sandbox = await loadField(); }
          catch (error) {
            if (ticket!==revision) return;
            const failed=key;
            setMode('story');
            memory.delete(failed);
            if (dialog.open) { resetChoice(); render(); toast(error.message,true); }
            return;
          }
          if (ticket!==revision) return;
        }
        restore();
        badge();
        if (dialog.open) {
          draft=false;
          resetChoice();
          render();
          toast('远征进度已随其他标签页更新。');
        }
      });
      restore();
      badge();
      return openExpedition;
    }

    function mountRecordDialog() {
      if (els.recordDialog) return;
      insert(`
  <dialog id="recordDialog" aria-labelledby="galleryTitle" closedby="any">
    <div class="dialog-head">
      <div class="gallery-caption">
        <button class="icon-btn" id="filmBack" title="返回列表" aria-label="返回列表" hidden><svg class="ic"><use href="#i-left"/></svg></button>
        <h2 id="galleryTitle" tabindex="-1">战局回放</h2>
      </div>
      <div class="seg" id="galleryTabs" role="group" aria-label="查看内容">
        <button id="showHistory" aria-pressed="true">战局回放</button>
        <button id="showMissions" aria-pressed="false">逆转挑战</button>
      </div>
      <button type="button" class="icon-btn" data-close-dialog commandfor="recordDialog" command="close" aria-label="关闭"><svg class="ic"><use href="#i-close"/></svg></button>
    </div>
    <div class="dialog-body">
      <div id="filmMessage" role="status"></div>
      <section id="filmLibrary">
        <div class="shelf-head">
          <div><h3>最近战局</h3><span class="hint-dim">本页保留最近 12 局。收藏后可在本机再次打开。</span></div>
          <button class="btn accent" id="filmImport"><svg class="ic"><use href="#i-import"/></svg>导入回放</button>
          <input type="file" id="filmFile" accept=".json,application/json" hidden />
        </div>
        <div id="recentList" class="film-list custom-scroll"></div>
        <div class="shelf-head">
          <h3>本机收藏</h3><span class="hint-dim">打开回放后可取消收藏</span>
        </div>
        <div id="savedFilms" class="film-list custom-scroll"></div>
        <p class="fine-print">回放文件包含初始阵容、固定种子或实时投骰记录，以及所有改选指令。打开回顾不会改变场上的阵容。</p>
      </section>
      <section id="missionLibrary" hidden>
        <div class="shelf-head">
          <div><h3>一次改选，扭转败局</h3><span class="hint-dim">从红方命中过的行动中挑一次，改变它的目标。每关只有一种解法，可以反复尝试。</span></div>
          <strong id="missionCount"></strong>
        </div>
        <div id="missionList"></div>
        <p class="fine-print">进阶关还需保护指定队员。挑战使用内置装备和固定种子，通关进度保存在本机。</p>
      </section>
      <section id="filmView" hidden>
        <div class="film-head">
          <div>
            <h3 id="filmTitle"></h3>
            <div id="filmMeta"></div>
          </div>
          <div class="tools">
            <button type="button" id="filmStar" class="btn plain" aria-pressed="false"></button>
            <button type="button" id="filmExport" class="btn"><svg class="ic"><use href="#i-down"/></svg>导出回放</button>
          </div>
        </div>
        <div id="missionPanel" hidden>
          <div class="mission-content">
            <strong id="missionGoal"></strong>
            <p id="missionStory"></p>
          </div>
          <button class="btn" id="hintToggle" aria-expanded="false" aria-controls="missionClue">查看提示</button>
          <p id="missionClue" hidden></p>
        </div>
        <div id="changePanel" hidden>
          <div role="status"><strong id="changeTitle"></strong><p id="changeSummary"></p></div>
          <div class="tools">
            <button id="retryChange" class="btn">回到原局</button>
            <button id="adoptChange" class="btn accent">继续改选</button>
            <button id="nextMission" class="btn btn-go">下一关</button>
          </div>
        </div>
        <div class="plot-wrap">
          <div class="plot-caption">
            <strong>双方剩余生命</strong>
            <span id="plotRed" class="red"></span><span id="plotBlue" class="blue"></span>
            <span id="filmRound"></span><output for="filmStep" id="filmIndex"></output>
          </div>
          <div class="plot-body">
            <div class="scale-labels" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>
            <div id="lifeGraph" title="点击曲线定位行动">
              <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <linearGradient id="fillRed" x2="0" y2="1"><stop stop-color="#ff7568" stop-opacity=".13"/><stop offset="1" stop-color="#ff7568" stop-opacity=".01"/></linearGradient>
                  <linearGradient id="fillBlue" x2="0" y2="1"><stop stop-color="#69b9fa" stop-opacity=".14"/><stop offset="1" stop-color="#69b9fa" stop-opacity=".01"/></linearGradient>
                </defs>
                <path d="M0 0H1000 M0 50H1000 M0 100H1000" stroke="#35383e" vector-effect="non-scaling-stroke"/>
                <path id="areaRed" fill="url(#fillRed)"/><path id="areaBlue" fill="url(#fillBlue)"/>
                <path id="curveRed" stroke="var(--red-team)" fill="none" vector-effect="non-scaling-stroke"/>
                <path id="curveBlue" stroke="var(--blue-team)" fill="none" vector-effect="non-scaling-stroke"/>
              </svg>
              <div id="graphCursor"><i class="red"></i><i class="blue"></i></div>
            </div>
          </div>
          <div class="scrubber">
            <button class="icon-btn" id="filmPrev" aria-label="上一步"><svg class="ic"><use href="#i-step"/></svg></button>
            <div id="filmRail">
              <input id="filmStep" type="range" min="1" max="1" value="1" aria-label="回顾行动" />
            </div>
            <button class="icon-btn" id="filmNext" aria-label="下一步"><svg class="ic"><use href="#i-step"/></svg></button>
          </div>
        </div>
        <div class="film-grid">
          <section class="event-picker">
            <div class="picker-head">
              <h3 id="actionTitle">行动</h3>
              <select id="filmFilter" aria-label="选择行动类型">
                <option value="choice">可以改选</option><option value="death">阵亡</option>
                <option value="highlight">关键事件</option><option value="all">全部行动</option>
              </select>
            </div>
            <div id="filmActions" class="custom-scroll"></div>
          </section>
          <section id="shotPanel">
            <div id="shotDetail" aria-live="polite"></div>
            <div id="targetTitle"></div>
            <div id="fateList" class="custom-scroll" hidden></div>
            <div id="targetList" class="custom-scroll" role="group" aria-label="改选攻击目标"></div>
            <button id="tryTarget" class="btn btn-go" disabled>改选目标并推演</button>
          </section>
        </div>
        <div class="film-foot">
          <span id="filmNote" class="fine-print"></span>
          <div class="tools">
            <button class="btn" id="filmStart"><svg class="ic"><use href="#i-history"/></svg>从头回放</button>
            <button class="btn accent" id="filmJump"><svg class="ic"><use href="#i-step"/></svg>载入此步</button>
          </div>
        </div>
      </section>
    </div>
  </dialog>
      `);
      window.addEventListener('storage',event=>{
        if (event.key === FILM_KEY || event.key === null) {
          savedFilms = null;
          if (els.recordDialog.open && film) updateStar();
          else if (els.recordDialog.open && libraryMode === 'history') renderLibrary();
        }
        if (solved && (event.key === PROGRESS_KEY || event.key === null)) {
          if (event.newValue === null) solved.clear();
          for (const id of readProgress()) solved.add(id);
          if (els.recordDialog.open && !film && libraryMode === 'missions') renderMissions();
        }
      });
      els.filmBack.addEventListener('click',()=>openGallery());
      els.showHistory.addEventListener('click',()=>openGallery('history'));
      els.showMissions.addEventListener('click',()=>openGallery('missions'));
      els.recordDialog.addEventListener('close',()=>{
        if (els.recordDialog.open) return;
        filmRequest++;
        film=null;
      });
      els.filmFile.addEventListener('change',importFilm);
      els.filmImport.addEventListener('click',()=>els.filmFile.click());
      els.filmExport.addEventListener('click',exportFilm);
      els.filmStar.addEventListener('click',toggleFavorite);
      els.filmLibrary.addEventListener('click',event=>{
        const btn = event.target.closest('[data-film]');
        if (!btn) return;
        try {
          const collection = els.savedFilms.contains(btn) ? getFavorites() : recentFilms;
          const target = collection[Number(btn.dataset.film)];
          if (!target) return renderLibrary();
          openFilm(target);
        } catch {
          renderLibrary();
          filmMessage('本机收藏读取失败，请检查浏览器存储或使用导入/导出回放文件。',true);
        }
      });
      els.missionList.addEventListener('click',event=>{
        const button = event.target.closest('[data-mission]');
        if (button) openMission(missions.find(m=>m.id===button.dataset.mission));
      });
      els.hintToggle.addEventListener('click',()=>{
        els.missionClue.hidden = !els.missionClue.hidden;
        els.hintToggle.setAttribute('aria-expanded',String(!els.missionClue.hidden));
        els.hintToggle.textContent = els.missionClue.hidden ? '查看提示' : '收起提示';
      });
      els.lifeGraph.addEventListener('click',event=>{
        const rect = els.lifeGraph.getBoundingClientRect();
        const count = film.frames.length;
        const step = Math.round((event.clientX-rect.left)*count/rect.width);
        chooseStep(Math.min(count,Math.max(1,step)));
      });
      els.filmPrev.addEventListener('click',()=>chooseStep(film.step-1));
      els.filmNext.addEventListener('click',()=>chooseStep(film.step+1));
      els.filmStep.addEventListener('input',()=>chooseStep(els.filmStep.valueAsNumber));
      els.filmFilter.addEventListener('change',updateList);
      els.filmActions.addEventListener('click',event=>{
        const b = event.target.closest('button');
        if (!b) return;
        if (b.dataset.page) {
          film.offset += Number(b.dataset.page)*framePageSize;
          listFrames();
        } else chooseStep(Number(b.dataset.filmStep));
      });
      els.targetList.addEventListener('click',event=>{
        const b = event.target.closest('[data-target-slot]');
        if (!b || b.disabled) return;
        film.target = Number(b.dataset.targetSlot);
        els.targetList.querySelectorAll('button').forEach(btn=>btn.setAttribute('aria-pressed',String(btn===b)));
        els.tryTarget.disabled = false;
        els.tryTarget.scrollIntoView({block:'nearest'});
      });
      els.tryTarget.addEventListener('click',tryChange);
      els.retryChange.addEventListener('click',()=>openFilm(film.trial.source,film.mission,film.trial.step));
      els.adoptChange.addEventListener('click',()=>openFilm(film.record,null,film.step));
      els.nextMission.addEventListener('click',()=>{
        const next = missions[missions.indexOf(film.mission)+1];
        if (next) openMission(next);
        else openGallery('missions');
      });
      els.filmStart.addEventListener('click',()=>playFilm(1));
      els.filmJump.addEventListener('click',()=>playFilm(film.step));
      clearOnClose(els.recordDialog,els.savedFilms,els.recentList,els.missionList,els.filmActions,
        els.shotDetail,els.fateList,els.targetList);
    }

    function mountDeployDialog() {
      if (els.deployDialog) return;
      insert(`
  <dialog id="deployDialog" aria-labelledby="deployTitle" closedby="any">
    <div class="dialog-head">
      <h2 id="deployTitle">部署单位</h2>
      <button type="button" class="icon-btn" data-close-dialog commandfor="deployDialog" command="close" aria-label="关闭"><svg class="ic"><use href="#i-close"/></svg></button>
    </div>
    <div class="dialog-body">
      <div class="card-filter" id="deployFilter"></div>
      <div class="deploy-options custom-scroll" id="deployOptions"></div>
      <div class="dialog-actions">
        <span id="deployMsg" class="hint-dim" role="status"></span>
        <button id="newForTeam" class="btn">新建单位</button>
        <button type="button" class="btn btn-go" data-close-dialog commandfor="deployDialog" command="close">完成</button>
      </div>
    </div>
  </dialog>
      `);
      deployPicker=cardFilter('deploy',els.deployFilter,els.deployOptions,renderDeployOptions);
      els.deployDialog.addEventListener('close',()=>{ if (!els.deployDialog.open) deployCards=null; });
      els.deployOptions.addEventListener('click',e=>{
        const b = e.target.closest('[data-preset]');
        if (b) deployPreset(Number(b.dataset.preset));
      });
      els.newForTeam.addEventListener('click',() => {
        els.deployDialog.close();
        openUnitModal(-1,deployTeam);
      });
      clearOnClose(els.deployDialog,els.deployOptions);
    }

    function optionsMarkup() {
      return `
  <dialog id="optionsDialog" aria-labelledby="optionsTitle" closedby="any">
    <div class="dialog-head">
      <h2 id="optionsTitle">战局选项与快捷开局</h2>
      <button type="button" class="icon-btn" data-close-dialog commandfor="optionsDialog" command="close" aria-label="关闭"><svg class="ic"><use href="#i-close"/></svg></button>
    </div>
    <div class="dialog-body">
      <section class="options-section">
        <h3>快捷整活开局</h3>
        <div class="quick-grid">
          <button type="button" id="btnQuickBrawl3" class="btn"><svg class="ic"><use href="#i-shuffle"/></svg>随机大乱斗 3v3</button>
          <button type="button" id="btnQuickBrawl5" class="btn"><svg class="ic"><use href="#i-shuffle"/></svg>随机大混战 5v5</button>
          <button type="button" id="btnQuickMirror" class="btn accent"><svg class="ic"><use href="#i-swap"/></svg>镜像对决（复制红方）</button>
          <button type="button" id="btnQuickSwap" class="btn"><svg class="ic"><use href="#i-swap"/></svg>互换红蓝阵营</button>
        </div>
      </section>
      <section class="options-section">
        <div class="options-head">
          <h3>CoC 7e 进阶规则</h3>
          <button type="button" id="btnResetRules" class="text-btn">恢复默认规则</button>
        </div>
        <div class="rule-row">
          <div>
            <strong class="red">红方奖惩骰</strong>
            <small>掷多枚十位骰：奖励取最小，惩罚取最大</small>
          </div>
          <div class="seg" role="group" aria-label="红方奖惩骰">
            <button type="button" data-red-dice="-2" aria-pressed="false">−2罚</button>
            <button type="button" data-red-dice="-1" aria-pressed="false">−1罚</button>
            <button type="button" data-red-dice="0" aria-pressed="true">标准</button>
            <button type="button" data-red-dice="1" aria-pressed="false">+1奖</button>
            <button type="button" data-red-dice="2" aria-pressed="false">+2奖</button>
          </div>
        </div>
        <div class="rule-row">
          <div>
            <strong class="blue">蓝方奖惩骰</strong>
            <small>与 CoC 7e 奖惩骰规则一致，00 视为 100</small>
          </div>
          <div class="seg" role="group" aria-label="蓝方奖惩骰">
            <button type="button" data-blue-dice="-2" aria-pressed="false">−2罚</button>
            <button type="button" data-blue-dice="-1" aria-pressed="false">−1罚</button>
            <button type="button" data-blue-dice="0" aria-pressed="true">标准</button>
            <button type="button" data-blue-dice="1" aria-pressed="false">+1奖</button>
            <button type="button" data-blue-dice="2" aria-pressed="false">+2奖</button>
          </div>
        </div>
        <label class="rule-toggle" for="ruleDodge">
          <div>
            <strong>闪避对抗（DEX / 2）</strong>
            <small>受击方未受眩晕或压制时检定闪避，成功等级 ≥ 攻击等级即闪过本击</small>
          </div>
          <input id="ruleDodge" type="checkbox" switch />
          <span class="switch-mark" aria-hidden="true"></span>
        </label>
        <label class="rule-toggle" for="ruleWoundStun">
          <div>
            <strong>重伤休克检定（CON 50%）</strong>
            <small>单次受伤 ≥ 半血触发重伤时额外检定 50% 体质，失败则下回合眩晕</small>
          </div>
          <input id="ruleWoundStun" type="checkbox" switch />
          <span class="switch-mark" aria-hidden="true"></span>
        </label>
        <label class="rule-toggle" for="rulePulpHp">
          <div>
            <strong>低俗克苏鲁（Pulp 双倍生命）</strong>
            <small>全员初始与上限 HP 翻倍，拉长高火力对轰回合，适合重武器整活</small>
          </div>
          <input id="rulePulpHp" type="checkbox" switch />
          <span class="switch-mark" aria-hidden="true"></span>
        </label>
        <p class="hint-dim">进阶规则会随「阵容档案」「战局回放」和「胜率分析」一起保存与生效；恢复默认后与标准模式完全兼容。</p>
      </section>
      <div class="dialog-actions">
        <button type="button" class="btn btn-go" data-close-dialog commandfor="optionsDialog" command="close">完成</button>
      </div>
    </div>
  </dialog>
      `;
    }

    function mountArchiveDialog() {
      if (els.archiveDialog) return;
      insert(`
  <dialog id="archiveDialog" aria-labelledby="archiveTitle" closedby="any">
    <div class="dialog-head">
      <h2 id="archiveTitle">阵容档案</h2>
      <button type="button" class="icon-btn" data-close-dialog commandfor="archiveDialog" command="close" aria-label="关闭"><svg class="ic"><use href="#i-close"/></svg></button>
    </div>
    <div class="dialog-body">
      <div class="form-field">
        <label for="setupName">当前阵容名称</label>
        <input id="setupName" maxlength="40" placeholder="给阵容命名" />
      </div>
      <div class="tools">
        <button class="btn btn-go" id="saveSetup">保存到此浏览器</button>
        <button class="btn" id="exportSetup">导出 JSON</button>
        <button class="btn" id="chooseSetup">导入 JSON</button>
        <input type="file" id="importSetup" accept=".json,application/json" hidden />
      </div>
      <p class="hint-dim">档案包含双方初始属性、武器、策略、距离和种子。载入会替换当前阵容。跨设备使用时请导出 JSON。</p>
      <div id="archiveMsg" role="status"></div>
      <h3>本机档案</h3>
      <div id="savedSetups"></div>
    </div>
  </dialog>
      `);
      els.archiveDialog.addEventListener('close',()=>{ archiveRequest++; });
      els.saveSetup.addEventListener('click',()=>saveSetup(false));
      els.exportSetup.addEventListener('click',()=>saveSetup(true));
      els.chooseSetup.addEventListener('click',()=>els.importSetup.click());
      els.importSetup.addEventListener('change',importSetup);
      els.savedSetups.addEventListener('click',handleSavedClick);
      clearOnClose(els.archiveDialog,els.savedSetups);
    }

    function mountAnalysisDialog() {
      if (els.analysisDialog) return;
      insert(`
  <dialog id="analysisDialog" aria-labelledby="analysisTitle" closedby="any">
    <div class="dialog-head">
      <h2 id="analysisTitle">胜率分析</h2>
      <button type="button" class="icon-btn" data-close-dialog commandfor="analysisDialog" command="close" aria-label="关闭"><svg class="ic"><use href="#i-close"/></svg></button>
    </div>
    <div class="dialog-body">
      <div class="batch-controls">
        <label>每档场数
          <select id="sampleSize"><option value="100">100 场</option><option value="500" selected>500 场</option><option value="1000">1,000 场</option></select>
        </label>
        <span id="firstSeed"></span>
        <button id="runAnalysis" class="btn btn-go">开始分析</button>
      </div>
      <div class="baseline" id="baselineInfo" hidden>
        <span id="baselineName"></span>
        <button class="text-btn" id="clearBaseline">清除对照</button>
      </div>
      <p id="labHint" class="hint-dim" role="status">用同一组种子对比三个距离。各场沿用设定的入场生命，100 回合未分胜负记为平局。</p>
      <progress id="labProgress" hidden aria-label="分析进度"></progress>
      <div id="labResults" hidden>
        <div class="result-legend"><span class="red">红方胜</span><span>平局</span><span class="blue">蓝方胜</span></div>
        <div id="rangeResults"></div>
        <div class="report-head"><h3 id="sampleTitle"></h3><span id="sampleRounds"></span></div>
        <div class="score-table" id="unitResults"></div>
        <div class="report-head"><h3>单局复盘</h3><span>从第一步查看示例战局</span></div>
        <div class="tools" id="sampleList"></div>
        <div class="report-actions">
          <button class="btn" id="pinBaseline" title="本页内保留此阵容，下次分析时按相同种子和场数重算">设为对照</button>
          <button class="btn" id="exportAnalysis">导出分析 JSON</button>
        </div>
      </div>
    </div>
  </dialog>
      `);
      labHelp=els.labHint.textContent;
      els.runAnalysis.addEventListener('click',runAnalysis);
      els.sampleSize.addEventListener('change',()=>{
        els.labResults.hidden = true;
        els.labHint.textContent = labHelp;
      });
      els.analysisDialog.addEventListener('close',()=>{
        if (els.analysisDialog.open) return;
        stopAnalysis();
        lab=comparison=null;
      });
      els.pinBaseline.addEventListener('click',pinBaseline);
      els.clearBaseline.addEventListener('click',clearBaseline);
      els.exportAnalysis.addEventListener('click',exportAnalysis);
      els.rangeResults.addEventListener('click',event=>{
        const row = event.target.closest('[data-result-distance]');
        if (row) renderAnalysis(row.dataset.resultDistance);
      });
      els.sampleList.addEventListener('click',event=>{
        const b = event.target.closest('[data-sample-seed]');
        if (!b) return;
        els.analysisDialog.close();
        replay(Number(b.dataset.sampleSeed), b.dataset.range);
      });
      clearOnClose(els.analysisDialog,els.unitResults,els.sampleList,els.rangeResults);
    }

    function mountSummaryDialog() {
      if (els.summaryDialog) return;
      insert(`
  <dialog id="summaryDialog" aria-labelledby="summaryTitle" closedby="any">
    <div class="dialog-head">
      <h2 id="summaryTitle">战绩明细</h2>
      <button type="button" class="icon-btn" data-close-dialog commandfor="summaryDialog" command="close" aria-label="关闭"><svg class="ic"><use href="#i-close"/></svg></button>
    </div>
    <div class="dialog-body">
      <div id="finalScore"></div>
      <div class="score-table" id="scoreSummary"></div>
      <p class="hint-dim">命中按攻击检定计数。输出和击杀只统计对敌人造成的实际生命损失，包含燃烧，排除溢出伤害。</p>
      <div class="dialog-actions">
        <span id="summaryMsg" class="hint-ok" role="status"></span>
        <button type="button" class="btn" id="btnCopySummary">复制战报摘要</button>
        <button type="button" class="btn plain" id="btnSummaryExport">导出完整战报</button>
      </div>
    </div>
  </dialog>
      `);
      els.btnCopySummary.addEventListener('click',copySummary);
      els.btnSummaryExport.addEventListener('click',exportLog);
      els.summaryDialog.addEventListener('close',()=>{ if (!els.summaryDialog.open) els.summaryMsg.textContent = ''; });
      clearOnClose(els.summaryDialog,els.scoreSummary);
    }

    function rulesMarkup() {
      return `
  <dialog id="rulesDialog" aria-labelledby="rulesTitle" closedby="any">
    <div class="dialog-head">
      <h2 id="rulesTitle">推演规则</h2>
      <button type="button" class="icon-btn" data-close-dialog commandfor="rulesDialog" command="close" aria-label="关闭"><svg class="ic"><use href="#i-close"/></svg></button>
    </div>
    <div class="dialog-body rules">
      ${motion.control()}
      <p>这是基于 CoC 7 版的简化自动战斗。选择剧本，或为两队部署单位，点击「开始推演」。</p>
      <h3>行动顺序与目标</h3>
      <p>每轮按 DEX 从高到低行动，同敏捷随机决定先后。两方可独立选择目标策略，同优先级随机选敌。邪教徒施法消耗 1D4+2 点 SAN，归零后可能误伤友军。</p>
      <h3>检定与伤害</h3>
      <p>掷 1D100，01 为大成功，技能的 1/5 以内为极难，1/2 以内为困难，技能值以内为普通成功。大成功和极难造成满伤，可贯穿武器额外再掷一次伤害。</p>
      <p>骰点大于武器故障值触发哑弹或卡壳。技能低于 50 时 96–100 为大失败，其他情况仅 100 为大失败。大失败优先于故障结算。</p>
      <h3>距离与弹药</h3>
      <p>距离只切换分档伤害，如霰弹枪的 4D6 / 2D6 / 1D6。单段武器和近战仍可行动。单段优先使用武器库的 dmg_expr 字段。全自动逐发扣甲，极难以上全部命中，向上取半数子弹享受满伤或贯穿。</p>
      <p>弹匣打空后消耗一回合装填。慢速武器在冷却期内同时装填。单位编辑器可设定入场 HP，留空使用上限。生命归零即阵亡，100 回合未决记为平局。</p>
      <h3>复盘与保存</h3>
      <p>「单步」推进一发、一次齐射或一次状态结算。「结算」直接跳到结局。暂停或结束后可拖动战报上方的进度条，回看已发生的行动。</p>
      <p>种子留空时每次投骰使用实时随机。结算后可点「战局回顾」查看生命曲线，点「收藏」保存到本机，或导出回放文件。未收藏的最近 12 局只在当前页面保留。仅保存阵容不会记录实时骰点。</p>
      <h3>改选目标与逆转挑战</h3>
      <p>在回顾中选择「可以改选」的行动，再选一个目标。要求攻击者未陷入疯狂、原攻击命中且至少两名敌人存活。当次攻击沿用原检定，按新目标重新判定闪避和伤害。实时记录不足时预览会标明「待续掷」。从更早一步改选会取消后续指令。</p>
      <p>「逆转挑战」每关只能改选一次红方的命中。让红方获胜，并留意是否需要保护特定单位。可以反复尝试，也能查看提示。只有主动载入回放才会替换场上的阵容。</p>
      <h3>雾港远征</h3>
      <p>四站剧情中，带一支小队在破晓前点亮灯塔。无尽模式中，从全部人类卡中抽取小队与增援，带上坦克抵挡神话生物，每五波迎战首领。两种模式各自存档。点击远征里的「手册」查看玩法。</p>
      <h3>胜率分析</h3>
      <p>分析按双方的自动选敌策略模拟，不采用回放中的改选指令。设为对照后，可返回战场换装或调整策略，再次分析会用同一批种子重算两个阵容。对照只在当前页面保留。</p>
      <h3>进阶规则与快捷开局</h3>
      <p>点击「选项」可随机开局、复制红方组成镜像对决或互换阵营。双方可独立设置 −2 至 +2 奖惩骰。额外掷十位骰，奖励取最小、惩罚取最大，00 视为 100。</p>
      <p>开启「闪避对抗」后，目标用 DEX/2 检定，成功等级不低于攻击等级即可闪过。眩晕或受压制时无法闪避。「重伤休克」在首次受到重伤时检定 50% 体质，失败则眩晕。「双倍生命」同时翻倍入场 HP 和上限。进阶规则会随档案、回放与胜率分析一起保存。</p>
      <h3>快捷键</h3>
      <p>主战场无弹窗打开时，可用 <strong>Space</strong> 开始/暂停推演，<strong>N</strong> 或 <strong>.</strong> 单步推进，<strong>F</strong> 立即结算，<strong>R</strong> 重置战局，<strong>1 / 2 / 4 / 8</strong> 切换推演速度，<strong>[ / ]</strong> 回看上/下一步，<strong>M</strong> 开关音效。</p>
    </div>
  </dialog>
      `;
    }

    function mountUnitDialog() {
      if (els.unitDialog) return;
      insert(`
  <dialog id="unitDialog" closedby="any" aria-labelledby="unitDialogTitle">
    <div class="dialog-head">
      <h1 id="unitDialogTitle">新建战斗单位</h1>
      <button type="button" class="btn plain" data-close-dialog="unitDialog" commandfor="unitDialog" command="close">关闭</button>
    </div>

    <form id="unitForm" class="dialog-body">
      <div class="form-grid">
        <div class="form-field span-2">
          <label for="ufName">单位名称 *</label>
          <input id="ufName" type="text" required maxlength="40" placeholder="例：持霰弹枪的老侦探 / 深潜者" autofocus />
        </div>
        <div class="form-field">
          <label for="ufTeam">阵营 *</label>
          <select id="ufTeam">
            <option value="red">红方 (ALPHA)</option>
            <option value="blue">蓝方 (OMEGA)</option>
          </select>
        </div>

        <div class="hp-fields">
          <div class="form-field">
            <label for="ufHp">HP 上限 *</label>
            <input id="ufHp" type="number" min="1" max="9999" value="14" required />
          </div>
          <div class="form-field">
            <label for="ufStartHp">入场 HP</label>
            <input id="ufStartHp" type="number" min="1" max="9999" placeholder="满值" title="可设为带伤入场。留空时使用 HP 上限" />
          </div>
        </div>
        <div class="form-field">
          <label for="ufSan">理智值 (SAN，留空=无)</label>
          <input id="ufSan" type="number" min="0" max="99" placeholder="非人/机械留空" value="60" />
        </div>
        <div class="form-field">
          <label for="ufArmor">护甲 (Armor) *</label>
          <input id="ufArmor" type="number" min="0" max="999" value="0" required />
        </div>

        <div class="form-field">
          <label for="ufDex">敏捷 (DEX) *</label>
          <input id="ufDex" type="number" min="1" max="999" value="60" required />
        </div>
        <div class="form-field">
          <label for="ufSkill">技能 (%) *</label>
          <input id="ufSkill" type="number" min="1" max="99" value="65" required />
        </div>
        <div class="form-field">
          <label for="ufDb">伤害加值 (DB)</label>
          <input id="ufDb" maxlength="32" type="text" list="dbPresets" value="0" placeholder="0 / +1D4 / -1" />
          <datalist id="dbPresets">
            <option value="-2"></option><option value="-1"></option><option value="0"></option>
            <option value="+1D4"></option><option value="+1D6"></option><option value="+2D6"></option>
            <option value="+3D6"></option><option value="+4D6"></option>
          </datalist>
        </div>

        <div class="form-field span-2">
          <label for="ufIcon">头像代号或表情</label>
          <input id="ufIcon" type="text" maxlength="32" value="SVG:INVESTIGATOR" />
          <div class="emoji-palette" id="palette"></div>
        </div>

        <div class="form-field">
          <label for="ufSpecial">特殊机制</label>
          <select id="ufSpecial">
            <option value="none">无（标准单位）</option>
            <option value="cultist">禁忌施法（扣SAN，归零疯狂）</option>
            <option value="shoggoth">旧日压制（35%概率压制）</option>
          </select>
        </div>

        <div class="form-field">
          <label for="ufWeaponCat">武器分类筛选</label>
          <select id="ufWeaponCat"></select>
        </div>
        <div class="form-field span-2">
          <label for="ufWeaponSearch">搜索武器（名称 / 技能 / 年代 / 伤害）</label>
          <input id="ufWeaponSearch" type="search" placeholder="输入 AK / 霰弹 / 120mm / 左轮 / 电锯 / 巴雷特..." />
        </div>

        <div class="form-field full">
          <label for="ufWeaponSelect">选择装备武器</label>
          <select id="ufWeaponSelect"></select>
        </div>

        <div id="customWeaponFields" class="form-field full" hidden>
          <div class="form-grid">
            <div class="form-field span-2">
              <label for="cwName">自定义武器/法术名称</label>
              <input id="cwName" maxlength="100" type="text" value="帕祖祖之怒 / 天然利爪" />
            </div>
            <div class="form-field">
              <label for="cwExpr">伤害表达式（支持DB与/分档）</label>
              <input id="cwExpr" maxlength="96" type="text" value="3D6" />
            </div>
            <div class="form-field">
              <label for="cwImpale">可贯穿</label>
              <select id="cwImpale"><option value="×">×（满点）</option><option value="√">√（满伤+再掷）</option></select>
            </div>
            <div class="form-field">
              <label for="cwAttacks">每轮攻击</label>
              <input id="cwAttacks" type="text" value="1" placeholder="1 / 1(2) / 全自动" />
            </div>
            <div class="form-field">
              <label for="cwAmmo">装弹量（——为无限）</label>
              <input id="cwAmmo" type="text" value="——" maxlength="32" />
            </div>
            <div class="form-field">
              <label for="cwMalfunction">故障值（留空为无）</label>
              <input id="cwMalfunction" type="text" inputmode="numeric" maxlength="3" placeholder="1–100" />
            </div>
          </div>
        </div>

        <div class="form-field full">
          <div id="ufWeaponSpec" class="weapon-spec-box"></div>
        </div>
      </div>

      <div class="hint-err" id="unitError" role="alert"></div>
      <div class="dialog-actions">
        <button type="button" class="btn plain" data-close-dialog="unitDialog" commandfor="unitDialog" command="close">取消</button>
        <button type="submit" id="ufSubmitBtn" class="btn btn-go">确认部署</button>
      </div>
    </form>
  </dialog>
      `);
      els.ufWeaponCat.addEventListener('change',()=>refreshWeaponSelectOptions());
      els.ufWeaponSearch.addEventListener('input',()=>refreshWeaponSelectOptions());
      els.ufWeaponSelect.addEventListener('change',renderSelectedWeaponSpec);
      els.customWeaponFields.addEventListener('input',renderSelectedWeaponSpec);
      els.ufSkill.addEventListener('input',renderSelectedWeaponSpec);
      els.ufDb.addEventListener('input',renderSelectedWeaponSpec);
      els.unitForm.addEventListener('submit',submitUnit);
      els.unitForm.addEventListener('input',()=>{ els.unitError.textContent = ''; });
      els.palette.addEventListener('click',event=>{
        const option = event.target.closest('[data-emoji]');
        if (option) {
          els.ufIcon.value = option.dataset.emoji;
          syncPalette();
        }
      });
      els.ufIcon.addEventListener('input',syncPalette);
      clearOnClose(els.unitDialog,els.ufWeaponCat,els.ufWeaponSelect,els.ufWeaponSpec,els.palette);
    }

    function mountDataDialog() {
      if (els.dataDialog) return;
      insert(`
  <dialog id="dataDialog" closedby="any" aria-labelledby="dataDialogTitle">
    <div class="dialog-head">
      <h1 id="dataDialogTitle">武器库</h1>
      <button type="button" class="btn plain" data-close-dialog="dataDialog" commandfor="dataDialog" command="close">关闭</button>
    </div>

    <div class="dialog-body">
      <div class="data-card">
        <div>当前数据源：<strong id="dataDialogStatus"></strong></div>
        <div class="hint-dim">
          原始数据：<a href="https://drive.google.com/file/d/1WmUdPSTrErJIJCjDcnvq_BE-v1evJe6e/view?usp=drivesdk" target="_blank" rel="noopener" style="color:var(--blue-team);">Google Drive / weapons_coc7.json</a>
          <br>切换数据源只影响后续选装。预置武器缺失时沿用完整内置库。
        </div>
        <div class="tools">
          <button type="button" id="btnUseDriveNative" class="btn btn-go">Drive 原生数据 (104件)</button>
          <button type="button" id="btnUseFront" class="btn" ${Arena.frontWeapons.length?'':'hidden'}>原表 + 联合防线 (116件)</button>
          <button type="button" id="btnUseFallback" class="btn btn-amber">兜底内置数据 (19件)</button>
          <button type="button" id="btnTryFetchDrive" class="btn plain">从云盘更新</button>
        </div>
        <div id="dataOpMsg" role="status" class="hint-ok"></div>
      </div>

      <div class="data-card">
        <label for="jsonFileInput"><strong>导入本地 JSON</strong></label>
        <input id="jsonFileInput" type="file" accept=".json,application/json" />
      </div>

      <div class="data-card">
        <label for="jsonPasteArea"><strong>粘贴 JSON 数组</strong></label>
        <textarea id="jsonPasteArea" maxlength="2097152" rows="4" class="custom-scroll" placeholder='粘贴 [{"name":"...","skill":"...","damage":"...","dmg_expr":"..."}] 格式 JSON'></textarea>
        <div style="display:flex; justify-content:flex-end;">
          <button type="button" id="btnParsePaste" class="btn btn-go">导入粘贴内容</button>
        </div>
      </div>

      <div class="data-card">
        <div class="data-toolbar">
          <strong>武器数据预览</strong>
          <input id="dataTableSearch" type="search" placeholder="筛选武器..." aria-label="筛选武器" />
        </div>
        <div class="data-table-wrap custom-scroll">
          <table class="data-table">
            <thead>
              <tr><th>#</th><th>name</th><th>type</th><th>skill</th><th>damage</th><th>dmg_expr</th><th>range</th><th>impale</th><th>attacks</th><th>ammo</th><th>malfunction</th><th>era</th></tr>
            </thead>
            <tbody id="dataTableBody"></tbody>
          </table>
        </div>
        <div id="dataPages" hidden>
          <span id="dataRange" role="status"></span>
          <button id="dataPrev" class="btn">上一页</button>
          <button id="dataNext" class="btn">下一页</button>
        </div>
      </div>
    </div>
  </dialog>
      `);
      els.dataDialogStatus.textContent=els.btnOpenData.title;
      els.dataDialog.addEventListener('close',()=>{
        sourceRequest++;
        els.dataOpMsg.textContent = '';
        if (!els.dataDialog.open) els.dataTableBody.replaceChildren();
      });
      els.dataTableSearch.addEventListener('input',()=>renderDataPreviewTable());
      els.dataPrev.addEventListener('click',()=>renderDataPreviewTable(weaponPage-1));
      els.dataNext.addEventListener('click',()=>renderDataPreviewTable(weaponPage+1));
      els.btnUseDriveNative.addEventListener('click',()=>changeSource(()=>DRIVE_NATIVE_WEAPONS,'drive','Drive 原生数据'));
      els.btnUseFront.addEventListener('click',()=>changeSource(()=>[...DRIVE_NATIVE_WEAPONS,...Arena.frontWeapons],'front','原表 + 联合防线'));
      els.btnUseFallback.addEventListener('click',()=>changeSource(()=>FALLBACK_WEAPONS,'fallback','兜底内置数据'));
      els.btnTryFetchDrive.addEventListener('click',()=>changeSource(async()=>{
        const res = await fetch(`https://drive.google.com/uc?export=download&id=${DRIVE_FILE_ID}`);
        if (!res.ok) throw new Error(`云盘请求失败 HTTP ${res.status}`);
        return parseJSON(await res.text());
      },'online','Drive 在线拉取'));
      els.jsonFileInput.addEventListener('change',()=>{
        const file = els.jsonFileInput.files[0];
        els.jsonFileInput.value = '';
        if (file) changeSource(()=>readFile(file),'local',file.name);
      });
      els.btnParsePaste.addEventListener('click',()=>changeSource(()=>parseJSON(els.jsonPasteArea.value),'paste','粘贴数据'));
    }

    // 只解析本地固定模板。每个弹窗首次使用时才创建控件和监听器。
    function insert(markup) {
      const template=document.createElement('template');
      template.innerHTML=markup;
      for (const node of template.content.querySelectorAll('[id]')) els[node.id]=node;
      if (!('commandForElement' in HTMLButtonElement.prototype)) {
        for (const b of template.content.querySelectorAll('[data-close-dialog]')) {
          b.addEventListener('click',()=>b.closest('dialog')?.close());
        }
      }
      els.sandboxDialog.before(template.content);
    }
    insert(`
  <header class="mast">
    <div id="mastRow" class="wrap mast-row">
      <div class="brand">
        <svg class="seal" viewBox="0 0 64 64" fill="none" stroke="currentColor" aria-hidden="true">
          <circle cx="32" cy="32" r="24"/><circle cx="32" cy="32" r="29" stroke-dasharray="1 3"/>
          <path d="M32 2 58 48H6Z" stroke-width="2"/><path d="M32 62 8 19H56ZM4 32h56M32 7v48"/>
          <path d="M12 32Q32 10 52 32Q32 54 12 32Z" fill="#111316" stroke-width="2"/>
          <circle cx="32" cy="32" r="9"/><path d="M32 24Q22 32 32 40Q42 32 32 24" fill="currentColor"/>
        </svg>
        <div><h1>克苏鲁电子斗蛐蛐</h1><div class="kicker">COC 7E &nbsp; / &nbsp; TACTICAL ARENA</div></div>
      </div>
      <div class="mast-tools">
        <button id="btnRules" class="btn plain" title="推演规则" aria-label="推演规则"><svg class="ic"><use href="#i-book"/></svg><span>规则</span></button>
        <button id="btnOpenData" class="btn plain" title="武器库" aria-label="武器库"><svg class="ic"><use href="#i-weapon"/></svg><span>武器库</span><small id="sourceBadgeText">104</small></button>
        <button id="btnArchive" class="btn plain" title="阵容档案" aria-label="阵容档案"><svg class="ic"><use href="#i-box"/></svg><span>阵容档案</span></button>
        <button id="btnHistory" class="btn plain" title="战局回放" aria-label="战局回放"><svg class="ic"><use href="#i-history"/></svg><span>战局回放</span></button>
        <button id="btnChallenges" class="btn accent" title="逆转挑战" aria-label="逆转挑战"><svg class="ic"><use href="#i-mission"/></svg><span>逆转挑战</span></button>
        <button id="btnSound" class="btn sound" aria-label="音效" aria-pressed="true" title="关闭音效"><svg class="ic"><use href="#i-volume"/></svg></button>
      </div>
    </div>
  </header>

  <main class="wrap">
    <nav class="game-portals" aria-label="更多玩法">
      <button id="btnSandbox" title="沙盒对战 · 15 × 9 自由布阵，随时切换图形和纯文字">
        <span class="scene-art scene-1"></span>
        <span class="voyage-emblem"><svg class="ic"><use href="#i-board"/></svg></span>
        <span class="voyage-brand"><strong>沙盒对战</strong><small>SANDBOX</small></span>
        <span class="sb-tagline">炮火封锁<br>图形 / 纯文字</span>
        <span class="voyage-cta"><span>进入沙盒</span><svg class="ic"><use href="#i-move"/></svg></span>
      </button>
      <button id="btnExpedition" title="雾港远征 · 四站剧情与无尽守港">
        <span class="voyage-emblem"><svg class="ic"><use href="#i-compass"/></svg></span>
        <span class="voyage-brand"><strong>雾港远征</strong><small>剧情 / 无尽</small></span>
        <span id="expTagline">四站点灯<br>坦克守港</span>
        <span class="voyage-cta"><span id="expLabel">选择小队</span><svg class="ic"><use href="#i-move"/></svg></span>
      </button>
      <button id="btnFrontline" title="无尽守港 · 联合防线">
        <span class="scene-art scene-0"></span>
        <span class="voyage-emblem"><svg class="ic"><use href="#i-shield"/></svg></span>
        <span class="voyage-brand"><strong>联合防线</strong><small>无尽守港</small></span>
        <span class="front-tagline">海陆空增援<br>每五波首领战</span>
        <span class="voyage-cta"><span id="expFrontLabel">联合出击</span><svg class="ic"><use href="#i-move"/></svg></span>
      </button>
    </nav>

    <section class="command" aria-label="战场设置">
      <label class="scenario-control">
        <svg class="ic"><use href="#i-scenario"/></svg><span class="muted">剧本</span>
        <select id="scenario" aria-label="选择剧本">
          <option value="harbor">旧港防线</option>
          <option value="default">经典全员混战</option>
          <option value="swat_ak_vs_shoggoth">围剿修格斯</option>
          <option value="tank_vs_mythos">装甲车对抗神话小队</option>
          <option value="cultist_chaos">邪教徒大乱斗</option>
          <option value="duel">迷雾巷战</option>
          <option value="innsmouth_raid">印斯茅斯突袭</option>
          <option value="heavy_firepower">重火力清除神话</option>
          <option value="chicago_1920s">1920s 芝加哥火并</option>
          <option value="flamer_purge">烈焰净化祭坛</option>
          <option value="sky_horrors">星际骇兽突袭</option>
          <option value="bullet_hell">加特林弹幕 vs 尸潮</option>
          <option value="custom">自定义阵容</option>
        </select>
      </label>
      <div class="distance-control">
        <span class="muted">交战距离</span>
        <div class="seg" role="group" aria-label="交战距离">
          <button data-dist="near" aria-pressed="true" title="近距 · 10 码以内">近距</button>
          <button data-dist="mid" aria-pressed="false" title="中距 · 约 30 码">中距</button>
          <button data-dist="far" aria-pressed="false" title="远距 · 50 码以上">远距</button>
        </div>
      </div>
      <div class="seed-control">
        <label for="seed" class="muted">种子</label>
        <div class="seed-input">
          <input id="seed" type="text" inputmode="numeric" autocomplete="off" maxlength="10" placeholder="实时随机" title="留空则每次投骰实时结合时间戳随机；输入相同数字可锁定固定种子复盘" />
          <button id="rollSeed" class="icon-btn" title="按当前时间生成固定种子（用于锁定与复盘）" aria-label="生成随机种子"><svg class="ic"><use href="#i-die"/></svg></button>
        </div>
      </div>
      <div class="tools">
        <button id="btnNewUnit" class="btn"><svg class="ic"><use href="#i-plus"/></svg>新建单位</button>
        <button id="btnOptions" class="btn" title="CoC 7e 规则开关与快捷整活开局"><svg class="ic"><use href="#i-sliders"/></svg>选项<small id="optionsBadge" hidden></small></button>
        <button id="btnAnalysis" class="btn accent"><svg class="ic"><use href="#i-chart"/></svg>胜率分析</button>
      </div>
    </section>

    <section id="arenaPanel" aria-label="战斗推演">
      <div id="victoryBanner" class="victory-banner" hidden>
        <strong id="victoryText" role="status"></strong>
        <div class="tools">
          <button id="btnSummary" class="btn plain">战绩明细</button>
          <button id="btnReview" class="btn accent"><svg class="ic"><use href="#i-history"/></svg>战局回顾</button>
          <button id="btnReplay" class="btn" title="使用本局种子，暂停在第一步">同局复盘</button>
          <button id="btnRematch" class="btn accent">随机再战</button>
        </div>
      </div>
      <div id="arenaStage" class="arena-stage">
        <canvas id="vfxCanvas" aria-hidden="true" width="0" height="0"></canvas>
        <section class="team red" aria-label="红方阵营">
          <div class="team-head">
            <div class="team-name"><i class="rank"></i><h2>红方</h2><span>ALPHA</span><strong id="hudRedAlive">3/3</strong></div>
            <div class="team-tools">
              <label class="tactic"><svg class="ic"><use href="#i-target"/></svg><select id="redTactic" aria-label="红方目标优先级"></select></label>
              <button class="add-unit btn" id="btnAddRed" aria-label="部署红方单位"><svg class="ic"><use href="#i-plus"/></svg><span>部署</span></button>
            </div>
          </div>
          <div id="redCards" class="unit-grid"></div>
        </section>
        <aside class="center" aria-label="战斗仪表与控制">
          <div class="round-info">
            <span class="round-text">ROUND <strong id="hudRound">00</strong></span>
            <span id="hudStatus">待命</span>
          </div>
          <div class="scope" role="img" aria-label="等待检定">
            <svg class="dial" viewBox="-125 -125 250 250" aria-hidden="true">
              <defs>
                <radialGradient id="glow"><stop offset="35%" stop-color="#c49b54" stop-opacity=".05"/><stop offset="86%" stop-color="#c49b54" stop-opacity=".12"/><stop offset="100%" stop-color="#c49b54" stop-opacity="0"/></radialGradient>
                <radialGradient id="glass"><stop stop-color="#2d2820"/><stop offset="100%" stop-color="#101115"/></radialGradient>
                <path id="spoke" d="M0-114V-95M-3-116 0-122 3-116 0-109Z" fill="currentColor"/>
              </defs>
              <circle r="122" fill="url(#glow)" stroke="none"/>
              <g fill="none" stroke="currentColor" stroke-width=".8">
                <circle r="113" opacity=".45"/><circle r="106" opacity=".8"/><circle r="95" opacity=".4"/>
              </g>
            </svg>
            <div class="rotor" aria-hidden="true">
              <svg class="dial" viewBox="-125 -125 250 250" fill="none" stroke="currentColor" stroke-width=".8">
                  <circle r="109" opacity=".6" stroke-dasharray="1 4.7" stroke-width="3"/>
                  <circle r="101" opacity=".7" stroke-dasharray=".9 9.68" stroke-width="6"/>
                  <path d="M0-94 89.4 29-55.3 76 0-94 55.3 76-89.4 29 0-94M-89.4 29H89.4L-55.3 76H55.3Z" opacity=".45"/>
                  <path d="M-67-67H67V67H-67ZM0-95 95 0 0 95-95 0Z" opacity=".6"/>
              </svg>
            </div>
            <svg class="dial" viewBox="-125 -125 250 250" aria-hidden="true">
              <g fill="none" stroke="currentColor" stroke-width=".8">
                <path opacity=".42" d="M0-95 82 47H-82ZM0 95 82-47H-82Z"/>
                <circle r="81" stroke-dasharray="3 4" opacity=".62"/>
                <circle r="70" opacity=".7"/><circle r="62" fill="url(#glass)" stroke-width="1.25"/>
                <circle r="57" opacity=".4"/>
                <use href="#spoke"/><use href="#spoke" transform="rotate(90)"/><use href="#spoke" transform="rotate(180)"/><use href="#spoke" transform="rotate(270)"/>
                <path d="M-17-78H17M-17 78H17M-6-78 0-85 6-78 0-71ZM-6 78 0 85 6 78 0 71Z"/>
              </g>
              <g id="gauge" transform="rotate(-90)" fill="none" stroke-width="4" visibility="hidden">
                <circle r="65" pathLength="100" stroke="#3c3c3f"/>
                <circle r="65" pathLength="100" id="zoneRegular" stroke="#809a92"/>
                <circle r="65" pathLength="100" id="zoneHard" stroke="#74d5ac"/>
                <circle r="65" pathLength="100" id="zoneExtreme" stroke="#ffb764"/>
                <circle r="65" pathLength="100" id="zoneFailure" stroke="#dd6594" transform="scale(1 -1)"/>
                <path id="needle" d="M59 0H74" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>
              </g>
              <g class="ring-point"><circle id="redDot" cx="-68" r="4.5" fill="var(--red-team)"/><circle id="blueDot" cx="68" r="4.5" fill="var(--blue-team)"/></g>
            </svg>
            <div class="dice-block">
              <span class="check-label">1D100</span>
              <span id="diceReadout">--</span>
              <span id="diceVerdict">等待检定</span>
            </div>
          </div>
          <div class="matchup">
            <div id="duelPair">推演就绪</div>
            <div id="duelWeapon"></div>
          </div>
          <div class="playback">
            <button id="btnStart" class="btn primary" title="开始或继续推演 (Space)"><svg class="ic"><use href="#i-play"/></svg>开始推演</button>
            <button id="btnPause" class="btn primary" title="暂停或继续推演 (Space)" hidden></button>
            <div class="play-tools">
              <button id="btnStep" class="btn" title="前进一次行动 (N)"><svg class="ic"><use href="#i-step"/></svg>单步</button>
              <button id="btnFinish" class="btn" title="跳过动画，立即结算至战斗结束 (F)"><svg class="ic"><use href="#i-fast"/></svg>结算</button>
              <button id="btnReset" class="btn" title="恢复开战前状态 (R)"><svg class="ic"><use href="#i-reset"/></svg>重置</button>
            </div>
            <div class="speeds">
              <span>推演速度</span>
              <div class="seg" role="group" aria-label="播放倍速">
                <button data-speed="1" aria-pressed="true" title="1× 速度 (1)">1×</button>
                <button data-speed="2" aria-pressed="false" title="2× 速度 (2)">2×</button>
                <button data-speed="4" aria-pressed="false" title="4× 速度 (4)">4×</button>
                <button data-speed="8" aria-pressed="false" title="8× 极速 (8)">8×</button>
              </div>
            </div>
          </div>
        </aside>
        <section class="team blue" aria-label="蓝方阵营">
          <div class="team-head">
            <div class="team-name"><i class="rank"></i><h2>蓝方</h2><span>OMEGA</span><strong id="hudBlueAlive">3/3</strong></div>
            <div class="team-tools">
              <label class="tactic"><svg class="ic"><use href="#i-target"/></svg><select id="blueTactic" aria-label="蓝方目标优先级"></select></label>
              <button class="add-unit btn" id="btnAddBlue" aria-label="部署蓝方单位"><svg class="ic"><use href="#i-plus"/></svg><span>部署</span></button>
            </div>
          </div>
          <div id="blueCards" class="unit-grid"></div>
        </section>
      </div>
    </section>

    <section class="initiative" aria-label="先攻序列">
      <h2><svg class="ic"><use href="#i-turn"/></svg>先攻序列</h2>
      <div class="init-scroll custom-scroll"><div id="initQueue"></div></div>
      <small id="initiativeHint">按 DEX 降序</small>
    </section>

    <section class="log-panel" aria-label="战术战报">
      <div class="log-head">
        <h2><svg class="ic"><use href="#i-log"/></svg>战术战报</h2>
        <div class="log-metrics">
          <span>大成功 <strong id="statCrits">0</strong></span>
          <span>贯穿 <strong id="statImpales">0</strong></span>
          <span>故障 / 大失败 <strong id="statMalfs">0</strong></span>
          <span>阵亡 <strong id="statKills">0</strong></span>
        </div>
        <div class="tools">
          <input id="logSearch" type="search" placeholder="筛选单位/词条…" aria-label="按单位或关键词筛选战报" autocomplete="off" />
          <select id="logFilter" aria-label="筛选战报">
            <option value="all">全部事件</option><option value="key">关键事件</option><option value="blood">伤亡</option><option value="fumble">故障 / 大失败</option>
          </select>
          <button class="icon-btn" id="btnExportLog" title="导出完整战报" aria-label="导出完整战报"><svg class="ic"><use href="#i-down"/></svg></button>
          <button class="icon-btn" id="btnClearLog" title="清屏" aria-label="清屏"><svg class="ic"><use href="#i-clear"/></svg></button>
        </div>
      </div>
      <div id="reviewBar" class="review-bar" hidden>
        <button class="icon-btn" id="prevReview" aria-label="回看上一步" title="上一步"><svg class="ic"><use href="#i-step"/></svg></button>
        <label for="reviewStep">行动回看</label>
        <input type="range" id="reviewStep" aria-label="战局回看进度" min="1" max="1" value="1" />
        <output for="reviewStep" id="reviewIndex"></output>
        <button class="icon-btn" id="nextReview" aria-label="回看下一步" title="下一步"><svg class="ic"><use href="#i-step"/></svg></button>
      </div>
      <div class="log-body custom-scroll" id="logBody" role="log" aria-live="polite"></div>
    </section>
    <footer>
      <span id="sourceCaption"></span>
      <div class="footer-tools">
        <button id="btnFooterRandom" class="text-btn" title="随机生成 3v3 整活混战">随机 3v3</button>
        <button id="btnFooterMirror" class="text-btn" title="镜像复制当前红方阵容到双方">镜像对战</button>
        <button id="btnClearArena" class="text-btn">清空阵容</button>
      </div>
    </footer>
  </main>
  <div id="notice" role="status" hidden></div>
  <dialog id="expeditionDialog" aria-labelledby="expTitle" closedby="any">
    <div class="dialog-head">
      <h2 id="expTitle" tabindex="-1"><svg class="ic"><use href="#i-compass"/></svg>雾港远征</h2>
      <div class="tools">
        <button class="btn plain" id="expGuide" aria-label="远征手册" title="远征手册" aria-expanded="false" aria-controls="expHelp"><svg class="ic"><use href="#i-book"/></svg><span>手册</span></button>
        <button class="btn plain" id="expLoad" aria-label="导入远征档案" title="导入远征档案"><svg class="ic"><use href="#i-import"/></svg><span>导入</span></button>
        <button class="btn sound" id="expSound" aria-label="远征音效" aria-pressed="true" title="关闭音效" hidden><svg class="ic"><use href="#i-volume"/></svg></button>
        <button class="btn plain" id="expSave" aria-label="导出远征档案" title="导出远征档案" hidden><svg class="ic"><use href="#i-down"/></svg><span>导出</span></button>
        <button class="btn plain" id="expNew" title="重新出发" aria-label="重新出发" hidden><svg class="ic"><use href="#i-reset"/></svg><span>重新出发</span></button>
        <button type="button" class="icon-btn" data-close-dialog commandfor="expeditionDialog" command="close" aria-label="离开远征"><svg class="ic"><use href="#i-close"/></svg></button>
      </div>
    </div>
    <div id="expModes" class="voyage-between">
      <div class="seg" role="group" aria-label="远征模式">
        <button id="expStory" aria-pressed="true">四站剧情</button>
        <button id="expEndless" aria-pressed="false"><span aria-hidden="true">∞</span> 无尽模式</button>
        <button id="expFrontline" aria-pressed="false">联合防线</button>
      </div>
      <small id="expBest">独立存档</small>
    </div>
    <input type="file" id="expFile" accept=".json,application/json" hidden />
    <div id="expHelp" hidden>
      ${motion.control()}
      <section id="expStoryHelp">
        <h3>在天亮前登上灯塔</h3>
        <p>选一支三人小队。每站从两条路中选一条，打赢四场即可通关。留意双方的武器射程、选敌战术和特殊规则。</p>
        <p>点击敌人查看装备和属性。开局首选按入场状态计算，并列时随机选取。实际攻击会随战况重新选敌。</p>
        <p>生命、护甲、技能和物资会带到下一站，弹药自动补满。每站可从原有小队和全体人类预设中招募增援，包括坦克。阵亡者不能再招募。每人可加固两次、训练两次，技能上限为 95。队伍最多四人。出战前可以撤销本次整备。</p>
        <p>每次远征有一次重整机会。落败或平局后可回到本战前的状态，获得一组新骰点，也可以改道。已重整的战斗可回放，不计入全程战绩。回放里的改选不影响远征结果。</p>
        <p>通关后根据是否重整获得「绝地反击」或「一鼓作气」。无人阵亡可获「全员生还」，不招募增援可获「原班人马」，四站都从第二条路线突破可获「险路突围」。旅程结束时可下载战报。</p>
        <p>远征使用独立的内置装备和规则，开战即保存战果。相同版本、小队、种子和选择可复现整次远征。剧情和无尽各保留一份进度，换设备前请先导出。</p>
      </section>
      <section id="expEndlessHelp" hidden></section>
    </div>
    <div id="expStorage" role="status" hidden></div>
    <div id="expDrill" class="voyage-between" hidden>
      <span><strong>达贡演练</strong> · 仅本页保留，不改存档和纪录</span>
      <div class="tools"><button class="btn" id="expRestartDrill">重试第五波</button>
        <button class="btn" id="expEndDrill">返回联合防线</button></div>
    </div>
    <div id="expNotice" role="status"></div>
    <section id="expImport" hidden>
      <div><h3>载入远征档案</h3><p id="expImportInfo"></p></div>
      <div class="tools">
        <button class="btn" id="expCancelImport">取消</button>
        <button class="btn btn-go" id="expAccept">确认载入</button>
      </div>
    </section>
    <div id="expScene"></div>
  </dialog>
    `);
    addPackOptions(els.scenario,els.scenario.querySelector('[value="custom"]'));
    missions=Challenges.build(Arena.presets(DRIVE_NATIVE_WEAPONS));
    bindArenaControls();
    setSound(state.soundEnabled);
    const openEndless = initExpedition();
    vfx.init();
    loadWeaponsDataset(DRIVE_NATIVE_WEAPONS,'drive','Drive 原生数据');
    loadScenario(state.scenario);
    return {setup, openEndless, suspend() {
      if (active() && !state.paused) pauseOrResume();
      else clearEffects();
    }};
  }
  return {Replay, Challenges, Expedition, mount};
}
