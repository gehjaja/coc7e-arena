// 无尽守港。快速出击使用 Replay，选择沙盘出击或读取对应档案时才需要沙盒。
function endlessModule(Arena,Replay,Expedition) {
  'use strict';
  const format='coc7e-arena-endless';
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

  function build(presets,getBoard) {
    const allies=new Map(), foes=[];
    for(const spec of presets) {
      const human=spec.group==='human';
      const unit=Arena.readUnit({...spec,team:human?'red':'blue',name:callSigns[spec.key]??spec.name},0);
      if(human) allies.set(spec.key,unit);
      else foes.push(unit);
    }
    const roster=Array.from(allies.keys());
    const heavy=roster.filter(id=>['炮术','重武器','机枪','爆破'].includes(allies.get(id).weapon.skill) ||
      ['sniper_m82','demolitionist'].includes(id));
    const scouts=foes.filter(m=>m.maxHp<25 && m.armor<5);
    const leaders=foes.filter(m=>m.maxHp>=25);
    // 卡包请求失败时主战场保留经典阵容。切勿按缩水后的牌池重算同一种子。
    check(roster.length>=9 && heavy.length>=3 && allies.has(tank) && leaders.length && scouts.length>=4,
      '完整卡包尚未载入，请刷新页面后再进入无尽模式');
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
    function armored(seed) {
      validSeed(seed);
      for(let i=0;i<1024;i++) {
        const n=(seed+i)>>>0;
        const squad=draft(n).find(c=>c.team.some(m=>m.id===tank));
        if(squad) return {seed:n,crew:squad.id};
      }
      throw new Error('本批种子未找到坦克，请再试一次');
    }

    // 增伤写入各段骰式。快速出击读取路线对应的一段，沙盘移动后按当前距离取值。
    function enemy(u,tier,boss) {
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
        maxHp:Math.min(9999,u.maxHp+(boss?34:0)+tier*(boss?12:3)),
        armor:u.armor+Math.min(8,Math.floor(tier/2))+(boss?2:0),
        dex:Math.min(110,u.dex+tier*2),skill:Math.min(94,u.skill+tier*2+(boss?8:0))
      },0);
    }
    function routes(seed,chapter) {
      const tier=Math.floor(chapter/cycle), step=chapter%cycle;
      const boss=bossWave(chapter);
      const rng=roll(seed,chapter,2), sites=shuffle(terrain,rng), distances=shuffle(Arena.DISTANCES,rng);
      const leader=boss ? pick(leaders,rng) : null;
      return [0,1].map(road=>{
        const die=roll(seed,chapter,3+road);
        const [name,scene]=sites[road];
        const distance=distances[road];
        const count=Math.min(5,[2,3,3,4,3][step]+Math.min(tier,2))+road;
        const pool=!tier && step<3 ? scouts : foes;
        const team=shuffle(pool.filter(u=>u!==leader),die).slice(0,count-Number(boss));
        if (leader) team.unshift(leader);
        const tactic=road ? pick(tactics,die) : pick(['random','strongest','heaviest'],die);
        return {name,scene,tactic,distance,boss,reward:(road?5:3)+(boss?2:0),
          dodge:road===1 && die()<.4,foes:team.map((u,i)=>enemy(u,tier,boss && i===0))};
      });
    }
    function camp(run) {
      const {seed,chapter,party}=run;
      const deck=shuffle(roster.filter(id=>!party.some(m=>m.id===id)),roll(seed,chapter,5));
      const at=deck.indexOf(tank);
      if(chapter%cycle===2 && at>0) [deck[0],deck[at]]=[deck[at],deck[0]];
      return {...run,stage:'camp',plan:{road:0,tactic:run.plan.tactic},routes:routes(seed,chapter),
        deck,refreshes:0,prior:null};
    }
    function start(seed,crew) {
      const squad=draft(seed).find(c=>c.id===crew);
      check(squad,'起始小队不存在');
      return camp({seed,crew,chapter:0,party:squad.team,plan:{tactic:'deadliest'},supply:5,
        boosts:blankBoosts(),buff:null,rallied:false,totals:blankTotals(),history:[],actions:[],
        checkpoint:null,pending:null});
    }
    function plan(run,road,tactic) {
      check(run.stage==='camp' && (road===0 || road===1) && typeof tactic==='string' && Object.hasOwn(Arena.TACTICS,tactic),'路线或战术无效');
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
    function setup(run) {
      const {road,tactic}=run.plan;
      const site=run.routes[road];
      const rng=roll(run.seed,run.chapter,8+road+(run.rallied?2:0));
      return {format:'coc7e-arena',version:1,seed:Math.floor(rng()*0x100000000),
        name:`无尽守港 · 第 ${run.chapter+1} 波 · ${site.name}`,distance:site.distance,
        rules:{dodge:site.dodge,redDice:run.buff==='flare'?1:0,blueDice:run.buff==='fog'?-1:0},
        tactics:{red:tactic,blue:site.tactic},units:[...run.party.map(m=>({...m,startHp:m.hp,dex:m.dex+(run.buff==='haste'?20:0)})),...site.foes]};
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
      return {...run,prior,stage:won?'result':'lost',supply:run.supply+reward,totals:total,party,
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
      if(bossWave(chapter)) rotate(next);
      return camp(next);
    }
    function act(run,action) {
      const type=action?.type;
      check(typeof type==='string','无效的无尽指令');
      if (run.stage==='camp') {
        if(type==='refresh'||Object.hasOwn(costs,type)) return purchase(run,action);
        if(type==='fight' || type==='sortie') {
          const camp=plan(run,action.road,action.tactic);
          if(type==='fight') return settle(camp,Replay.simulate(setup(camp)),{type,...camp.plan});
          const session=openField({...camp,field:action});
          check(session.battle.winner,'沙盘战斗尚未结束');
          return progress(camp,session);
        }
      }
      if (type==='next' && run.stage==='result') return advance(run,action.reward);
      if (type==='rally' && run.stage==='lost' && run.prior) {
        const {party,totals}=run.prior;
        return {...run,stage:'camp',prior:null,rallied:true,party,totals:{...totals,rallies:totals.rallies+1},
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
        party:party.map(({id,hp,plates,training})=>({id,hp,plates,training}))}};
    }
    function pack(run) {
      const {seed,crew,checkpoint,actions,field}=run;
      const version=field || actions.some(a=>a.type==='sortie') ? 2 : 1;
      return {format,version,seed,crew,...(checkpoint?{checkpoint}:{}),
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
      return camp({...state,checkpoint});
    }
    function read(file) {
      check(file?.format===format && Array.isArray(file.actions) && file.actions.length<=512,
        '无尽档案格式或版本不符');
      const active=Object.hasOwn(file,'field');
      const sorties=file.actions.filter(a=>a?.type==='sortie').length;
      check(file.version===(active || sorties ? 2 : 1) && sorties<=2*(cycle+1),'无尽档案格式或版本不符');
      let run=start(file.seed,file.crew);
      if(Object.hasOwn(file,'checkpoint')) run=restore(run,file.checkpoint);
      for (const action of file.actions) run=act(run,action);
      if(Object.hasOwn(file,'plan')) run=plan(run,file.plan?.road,file.plan?.tactic);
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
    return {start,plan,act,draft,armored,recruits,read,pack,undo,canUndo,crews,costs,projects,spoils,capacity,
      maxSupply,maxRefresh,canRefresh,refreshCost,cycle,bossWave,roster,rewards,payout,openField,progress,orderLimit,
      roads:run=>run.routes,priorities:run=>forecast(setup(run)),report:run=>({...run.totals})};
  }
  function createView(game,{art,icon,heading,firepower,escapeHtml,download,portraitArt}) {
    const badges=new Map([...projects,...spoils].map(p=>[p.id,p]));
    const squad=run=>crews.find(c=>c.id===run.crew).name;
    const wave=run=>run.chapter+1;
    const brief=s=>`无尽守港 · 第 ${wave(s)} 波 · ${s.stage==='camp'?'整备中':s.stage==='field'?'沙盘指挥中':s.stage==='result'?'已守住':s.rallied?'守港结束':'可重整'}`;
    // tools/expedition-atlas.mjs 将每组九张卡按四列打包。经典头像沿用首页的两张图。
    const columns=12, rows=Math.ceil(Arena.packs.length/4)*3;
    const positions=new Map();
    const position=(index,total)=>((index+.5)*1.02-.5)*100/(total*1.02-1)+'%';
    Arena.packs.forEach(({cards},i)=>cards.forEach((card,j)=>{
      const x=position(i%4*3+j%3,columns);
      const y=position(Math.floor(i/4)*3+Math.floor(j/3),rows);
      positions.set(card.key,`background-position:${x} ${y};background-size:${columns*102}% ${rows*102}%`);
    }));
    function portrait(unit) {
      const pos=positions.get(unit.cardId);
      if (!pos) return portraitArt(unit.icon);
      return `<span aria-hidden="true">${escapeHtml(unit.name[0])}</span><span aria-hidden="true" class="portrait-art squad-art" style="${pos}"></span>`;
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
      ['shantak',[dream,'裂空俯冲带伤害加值和眩晕。它行动很快，先用前哨电台提高全队敏捷。']]
    ]);
    function sighting(u) {
      const entry=entries.get(u.cardId);
      return entry?`<div class="field-note">《${entry[0]}》 · ${entry[1]}</div>`:'';
    }
    function bestiary() {
      const cards=Arena.packs.flatMap(p=>p.cards).filter(c=>entries.has(c.key));
      return `<details id="expCreatures"><summary>神话图鉴 · ${cards.length} 种新敌人</summary>
        <p>书名指小说原作。招式、属性和首领强化是本游戏的原创设计。桌面跑团时可查阅第七版守秘人规则书第 14 章。</p>
        <dl>${cards.map(c=>`<div><dt><span class="portrait">${portrait({...c,cardId:c.key})}</span>
          <span>${c.name} · ${c.weapon.name}<br/><small lang="en">${c.english}</small></span></dt>
          <dd>${sighting({cardId:c.key})}</dd></div>`).join('')}</dl>
        </details>`;
    }

    const guide=()=>`<h3>无尽守港</h3>
      <p>从 ${game.roster.length} 张人类卡中抽三支小队，每队有一名火力担当。可以重抽，也能用「坦克开局」找到有坦克的种子。种子、小队和历次选择决定战况。</p>
      <p>没有最后一波。每五波出现一名首领，敌人逐轮变强。第二条险路多给 2 物资，路线只显示仓库能装下的份数。点队员的武器查看原表和装填信息，点敌人查看装备。快速出击按路线距离作战，炮弹只攻击单个目标。</p>
      <p>沙盘出击在堤岸、街区或遗迹交战。路线决定初始间距，之后按站位计算距离。你指挥红方，射击有爆炸范围时也会误伤友军。40 回合未歼灭敌人算守港失败。首次下令或行动后锁定路线并自动保存，每波最多下达 64 条指令。回营可导出进度，战后可回看。</p>
      <p>第 3、8、13… 波，队里还没有坦克时，首批增援必有一辆。招募花 4 物资，满员可替换选中的队员。阵亡或离队的卡以后还能刷到，重新加入时不保留个人整备。每波可刷新 3 次，首刷免费，之后每次消耗 1 物资。</p>
      <p>队员可加固、训练各两次，技能最高 95。治疗每次回复 6 HP，物资最多存 30 份。整备和刷新可逐次撤销。出击即保存战果，每五波有 1 次重整，失败后回到战前再试一次。</p>
      <p>每次获胜可选一项奖励。永久建设也惠及后来的增援。照明弹、烟幕、抢占先机只影响下一波。击败首领补回重整机会，不叠加。</p>
      <p>剧情和无尽各有独立存档。战报保留累计战绩，回放保留本轮及前一轮。浏览器清理数据前请导出 JSON。</p>
      ${bestiary()}`;

    function teams(seed,selected) {
      return game.draft(seed).map(c=>`<button class="crew-option" data-crew="${c.id}" aria-pressed="${selected===c.id}">
        <span class="crew-pics">${c.team.map(u=>`<span>${art(u)}<b>${u.name}</b></span>`).join('')}</span>
        <span class="crew-copy"><span class="crew-heading"><strong>${c.name}</strong>
          <small>${c.team.reduce((hp,u)=>hp+u.hp,0)} HP</small><i></i></span>
          <span class="crew-info">${c.team.map(u=>`<span><b>${u.name}</b>${firepower(u.weapon)}<em>${u.skill}%</em></span>`).join('')}</span>
        </span></button>`).join('');
    }
    function departure(seed,selected,replacing) {
      return `<section id="expDeparture">
        ${heading('无尽守港','ENDLESS &nbsp; / &nbsp; 雾港防线','守住每一波，带着战利品迎战更强的敌人。每五波有一名首领。','voyage-opening')}
        <div class="voyage-padded">
          <div class="voyage-between rollout"><div><h3>选择守港小队</h3><small>${game.roster.length} 张人类卡 · 开局 5 物资 · 每轮 1 次重整</small></div>
            <div class="tools"><button class="btn" id="expRoll">${icon('shuffle')}换一批</button>
              <button class="btn" id="expArmored" title="随机寻找带有 120mm 坦克的小队，更新种子和选中队伍">${icon('shield')}坦克开局</button>
            </div>
          </div>
          <div class="crew-grid" id="expDraft" role="group" aria-label="随机出发小队">${teams(seed,selected)}</div>
        </div>
        <div class="voyage-bottom">
          <div class="exp-seed-field"><label for="expSeed">无尽种子</label>
            <input id="expSeed" type="text" inputmode="numeric" maxlength="10" autocomplete="off" value="${seed}" aria-describedby="expSeedError" />
            <span id="expSeedError" role="alert" hidden>请输入 0–4294967295 的整数</span>
          </div>
          <small>${replacing?'出发后将替换当前无尽进度。':'修改种子可重新编队，不影响剧情进度。'}</small>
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
        <div class="voyage-eyebrow">无尽守港 &nbsp; / &nbsp; ${squad(run)} · 种子 ${run.seed}</div>
        <h3>第 ${n} 波 <span>${title}</span></h3><p>${hint}</p>
        <ol class="exp-path" aria-label="本轮五波进度">${['巡防','突袭','装甲','围攻','首领'].map((label,i)=>
          `<li class="${i<step?'done':''}" ${step===i?'aria-current="step"':''}><b>${i<step?'✓':i===4?icon('mission'):n-step+i}</b><span>${label}</span></li>`).join('')}</ol>
      </div>
      ${active.length||run.buff?`<div class="defenses">
        ${active.map(p=>`<span title="${p.text}，新队员同享">${icon(p.icon)}${p.name} ×${run.boosts[p.id]}</span>`).join('')}
        ${run.buff?`<strong>本波 · ${badges.get(run.buff).text.replace('下一波','')}</strong>`:''}</div>`:''}`;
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
    function result(run,best,summary,journal,selected) {
      const last=run.history.at(-1),n=wave(run),total=run.totals;
      const lost=run.stage==='lost', retry=lost && !run.rallied;
      const title=lost?retry?'防线告急':'守港结束':last.boss?'击退首领':'守住第 '+n+' 波';
      const body=lost?retry?'可以重整一次，回到这场战斗之前，重新选择路线。':'潮水淹没了港口。下一支小队会接过你的旗帜。':
        (last.losses.length?last.losses.map(m=>m.name).join('、')+'阵亡。':'全员生还。')+
        (last.boss?'下一轮恢复一次重整机会。':'下一波将补满弹药。');
      return `<section id="expResult">
        ${heading(title,`第 ${n} 波 &nbsp; / &nbsp; ${last.name} · ${squad(run)} · 种子 ${run.seed}${last.record.tactical?' · 沙盘出击':''}`,body,lost?'voyage-defeat':'voyage-victory')}
        ${lost?'':rewardPicker(run,selected)}
        ${highlight(last.record)}
        ${summary}
        <div class="endless-score" id="expHonors"><div class="voyage-between"><h3>守港战绩</h3>
          <button id="expReport" class="btn">${icon('down')} 下载战报</button></div>
          <div class="exp-totals"><span>已守住<b>${total.wins} 波</b></span><span>击退首领<b>${Math.floor(total.wins/cycle)}</b></span>
          <span>总击杀<b>${total.kills}</b></span><span>最佳纪录<b>${best} 波</b></span></div>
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
      const lines=[`雾港远征 · 无尽守港 · ${squad(run)} · 种子 ${run.seed}`,
        `已守住 ${t.wins} 波 · 击退首领 ${Math.floor(t.wins/cycle)} · 最佳纪录 ${best} 波`,
        `${t.rounds} 回合 · 输出 ${t.damage} · 击杀 ${t.kills} · 阵亡 ${t.deaths} · 招募 ${t.hires} · 重整 ${t.rallies} · 险路胜利 ${t.risks}`,
        '', '永久建设',...projects.map(p=>p.name+' × '+run.boosts[p.id]),'','近期战斗（本轮及上一轮）'];
      for(const h of run.history) {
        const {setup,result}=h.record;
        const outcome=h.withdrawn?'已重整，不计入累计战绩':({red:'胜',blue:'负',draw:'平'})[result.winner];
        lines.push(`第 ${h.chapter+1} 波 · ${h.name} · ${outcome} · ${result.rounds} 回合 · 物资 +${h.reward} · 战斗种子 ${setup.seed}`,
          ...(h.record.tactical?[`沙盘出击　${h.record.orders.length} 条指令 · ${result.steps} 次行动 · ${fireReport(h.record.blast)}`]:[]),
          `我方　${setup.units.filter(u=>u.team==='red').map(u=>u.name).join('、')}`,
          `敌方　${setup.units.filter(u=>u.team==='blue').map(u=>u.name).join('、')}`);
        if(h.choice) lines.push('战利品　'+badges.get(h.choice).name);
      }
      download(`无尽守港-${t.wins}波-${run.seed}.txt`,lines.join('\n'),'text/plain');
    }
    return {guide,portrait,sighting,brief,teams,departure,banner,market,paused,result,report};
  }
  return {build,format,createView};
}
