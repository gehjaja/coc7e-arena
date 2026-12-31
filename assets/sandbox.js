// 沙盒规则和两种视图，只在首次打开时挂载。
function sandboxModule(Arena) {
  'use strict';
  // 棋盘和命令记录独立于显示方式。投骰、弹药、先攻和异常状态交给 Arena。
  const Sandbox = (() => {
    'use strict';
    const width = 15, height = 9, size = width*height, rounds = 40, goal = 6;
    const format = 'coc7e-arena-sandbox';
    const beacons = ['H2','H5','H8'];
    const stances = {advance:'稳进',rush:'突进',hold:'固守',kite:'游击'};
    const tactics = {closest:'最近敌人',...Arena.TACTICS};
    const maps = [
      {id:'quay',name:'旧港遭遇战',mode:'eliminate',
        walls:'E2 E3 F3 J7 K7 K8 H4 H6',cover:'D5 D8 F7 J3 L2 L5',
        red:[['ak_investigator','B3'],['swat_officer','C5'],['flamethrower','B7']],
        blue:[['deep_one','M3'],['cultist','N4'],['mi_go','M8'],['shoggoth','M5']]},
      {id:'signal',name:'信标争夺',mode:'control',
        walls:'E3 E4 E6 E7 K3 K4 K6 K7',cover:'F2 F8 G5 I5 J2 J8',
        red:[['mobster_tommy','B2'],['swat_officer','B5'],['deep_one','B8']],
        blue:[['byakhee','N2'],['ak_investigator','N5'],['mi_go','N8']]},
      {id:'siege',name:'仓库守夜',mode:'eliminate',
        walls:'D1 D2 D4 D6 D8 D9 I2 I3 I7 I8 L5',cover:'C3 C5 C7 G5 M2 M8',
        red:[['minigun_m134','C5','hold'],['swat_officer','C3','hold'],['swat_officer','C7','hold']],
        blue:[['ghoul','K3'],['ghoul','K7'],['deep_one','M1'],['deep_one','M9'],['shoggoth','N5'],['byakhee','O4'],['byakhee','O6']]},
      ...(Arena.packs.some(p=>p.id==='barrage') && Arena.packs.some(p=>p.id==='rift') ? [
        {id:'salvo',name:'炮火封锁',mode:'eliminate',blast:'all',
          walls:'D2 E2 E3 D8 E8 E7 H1 H9 K3 K7 M4 M6',cover:'B5 C6 E4 E6 G5 H3 H7 J2 J8 L5',
          red:[['grenadier','C5','hold'],['tank_120mm','B5','hold'],['mortar','C6','hold'],['ak_investigator','G5']],
          blue:[['flying_polyp','H5'],['elder_thing','I5'],['ghoul','I4'],['ghoul','I6'],['yithian','J5'],
            ['colour','H2'],['flying_polyp','H8'],['moon_beast','L5'],['deep_one','J4']]}
      ] : []),
      ...Arena.packs.map(({id,name,mode,walls,cover,cards,front})=>{
        const side=group=>cards.filter(c=>c.group===group).map(c=>[c.key,c.cell,c.stance]);
        return {id,name,mode,walls,cover,...(front?{blast:'all'}:{}),red:side('human'),blue:side('mythos')};
      }),
      {id:'empty',name:'空白场地',mode:'eliminate',walls:'',cover:'',red:[],blue:[]}
    ];
    const check = (ok,text)=>{ if (!ok) throw new Error(text); };
    const int = (v,min,max)=>Number.isInteger(v) && v>=min && v<=max;
    const known = (obj,k)=>typeof k==='string' && Object.hasOwn(obj,k);
    const x = n=>n%width, y = n=>Math.floor(n/width);
    const coordinates=Array.from({length:size},(_,n)=>String.fromCharCode(65+x(n))+(y(n)+1));
    function coord(n) {
      check(int(n,0,size-1),'格子越界');
      return coordinates[n];
    }
    function index(s) {
      check(typeof s==='string' && /^[A-O][1-9]$/.test(s),'坐标应为 A1 到 O9');
      return (s.charCodeAt(1)-49)*width+s.charCodeAt(0)-65;
    }
    // 135 个格子的距离表只计算一次，所有布局复用。
    const gaps=new Uint8Array(size*size);
    for (let a=0;a<size;a++) for (let b=0;b<a;b++) {
      gaps[a*size+b]=gaps[b*size+a]=Math.max(Math.abs(x(a)-x(b)),Math.abs(y(a)-y(b)));
    }
    const gap = (a,b)=>gaps[a*size+b];
    const distance = (a,b)=>gap(index(a),index(b));
    const band = d=>d<=3 ? 'near' : d<=6 ? 'mid' : 'far';
    const teams = ['red','blue'];
    const points = beacons.map(index);

    // 从格心到格心检查线段经过的每一格。恰好穿角时，任意一侧的墙都会挡住。
    function visible(walls,a,b) {
      if (walls.has(a) || walls.has(b)) return false;
      const dx=x(b)-x(a),dy=y(b)-y(a),nx=Math.abs(dx),ny=Math.abs(dy);
      const sx=Math.sign(dx),sy=Math.sign(dy)*width;
      let i=0,j=0;
      while (i<nx || j<ny) {
        const cross=(2*i+1)*ny-(2*j+1)*nx;
        if (cross===0 && (walls.has(a+sx) || walls.has(a+sy))) return false;
        if (cross<=0) { a+=sx; i++; }
        if (cross>=0) { a+=sy; j++; }
        if (walls.has(a)) return false;
      }
      return true;
    }
    function los(map,from,to) {
      return visible(new Set(map.walls.map(index)),index(from),index(to));
    }

    function read(file) {
      // 带范围伤害的对局使用新版格式，避免旧客户端把同一存档按单体规则重算。
      check(file?.format===format && (file.version===1 && file.blast===undefined ||
        file.version===2 && ['enemy','all'].includes(file.blast)),'沙盒档案格式或版本无效');
      check(int(file.seed,0,0xffffffff),'种子应为 0–4294967295 的整数');
      check(maps.some(m=>m.id===file.scene) && ['eliminate','control'].includes(file.mode),'场地或目标无效');
      check(teams.every(t=>known(tactics,file.tactics?.[t])),'选敌策略无效');
      const terrain = new Set();
      function tiles(entries) {
        check(Array.isArray(entries) && entries.length<=size,'地形数据无效');
        return entries.map(cell=>{
          index(cell);
          check(!terrain.has(cell),'同一格不能重复放置地形');
          terrain.add(cell);
          return cell;
        });
      }
      const walls=tiles(file.walls), cover=tiles(file.cover);
      check(file.mode!=='control' || !walls.some(c=>beacons.includes(c)),'据点上不能放置路障');
      check(Array.isArray(file.units) && file.units.length<=Arena.MAX_UNITS,'战场最多容纳 40 个单位');
      const occupied=new Set(walls);
      const units=file.units.map((u,i)=>{
        const m=Arena.readUnit(u,i);
        const {cell,range,stride,stance}=u;
        index(cell);
        check(!occupied.has(cell),cell+' 已有单位或路障');
        occupied.add(cell);
        check(int(range,1,14) && int(stride,1,4) && known(stances,stance),'射程、步幅或行动方式无效');
        return {...m,cell,range,stride,stance};
      });
      return {format,version:file.version,...(file.blast ? {blast:file.blast} : {}),scene:file.scene,mode:file.mode,seed:file.seed,
        rules:Arena.readRules(file.rules),tactics:{red:file.tactics.red,blue:file.tactics.blue},walls,cover,units};
    }
    function unique(units,base,team) {
      const names = new Set(units.filter(u=>u.team===team).map(u=>u.name));
      let name=base,i=1;
      while(names.has(name)) name=base.slice(0,34)+' #'+(++i);
      return name;
    }
    function kit(u,preset) {
      const w=u.weapon;
      let range = 8;
      if (/火焰喷射/.test(w.name)) range=3;
      else if (/M82|巴雷特|坦克炮/i.test(w.name)) range=14;
      else if (u.special==='cultist' || w.type==='法术') range=7;
      else if (w.range==='接触' || /斗殴|格斗/.test(w.skill) || /利爪|撕裂|触须|电击钳/.test(w.name)) range=1;
      else if (/霰弹枪|手榴弹/.test(w.name)) range=6;
      else if (/步枪|机枪|AK-47/.test(w.name+' '+w.skill)) range=10;
      // 沿用阵容时保留原卡的射程与步幅。换装或改敏捷后，按新属性重新推断对应值。
      if (preset?.range && preset.weapon.name===w.name) range=preset.range;
      const stride=preset?.stride && preset.dex===u.dex ? preset.stride : u.dex>=70 ? 3 : u.dex<45 ? 1 : 2;
      return {range,stride};
    }
    function build(presets) {
      const list=new Map(presets.map(p=>[p.key,p]));
      const stats=u=>kit(u,list.get(u.cardId));
      function place(units,key,team,cell,stance='advance') {
        const p=list.get(key);
        check(p,'找不到预置单位');
        return {...p,...stats(p),name:unique(units,p.name,team),team,cell,stance};
      }
      function make(scene='quay',seed=1928) {
        const m=maps.find(m=>m.id===scene);
        check(m,'找不到场地');
        const units=[];
        for (const team of teams) for (const [key,cell,stance] of m[team]) units.push(place(units,key,team,cell,stance));
        const cells = s=>s ? s.split(' ') : [];
        return read({format,version:m.blast?2:1,blast:m.blast,scene,mode:m.mode,seed,units,walls:cells(m.walls),cover:cells(m.cover),
          tactics:{red:'closest',blue:'closest'}});
      }
      function adopt({units,seed,tactics,rules}) {
        check(Array.isArray(units) && units.length<=Arena.MAX_UNITS,'阵容无效');
        const counts={red:0,blue:0};
        const rows=[4,2,6,0,8,3,5,1,7];
        const placed=units.map((u,i)=>{
          const m=Arena.readUnit(u,i);
          const n=counts[m.team]++, col=1+Math.floor(n/height);
          const cell=coord((m.team==='red' ? col : width-1-col)+rows[n%height]*width);
          return {...m,...stats(m),cell,stance:'advance'};
        });
        const blank=make('empty',seed ?? Arena.timeSeed());
        return read({...blank,units:placed,rules,tactics:tactics ?? blank.tactics});
      }
      function edit(layout,action) {
        const {type,cell,slot}=action;
        const units=layout.units.slice();
        const changed={...layout,units};
        if (['wall','cover','erase','move','add','copy'].includes(type)) index(cell);
        if (['move','set','copy','remove'].includes(type)) check(int(slot,0,units.length-1),'请先选择单位');
        if (type==='wall' || type==='cover' || type==='erase') {
          changed.walls=layout.walls.filter(t=>t!==cell);
          changed.cover=layout.cover.filter(t=>t!==cell);
          if (type==='wall') changed.walls.push(cell);
          else if (type==='cover') changed.cover.push(cell);
          else if (units.some(u=>u.cell===cell)) {
            changed.units=units.filter(u=>u.cell!==cell);
            changed.cover=layout.cover;
          }
        } else if (type==='move') units[slot]={...units[slot],cell};
        else if (type==='remove') units.splice(slot,1);
        else if (type==='copy') {
          const m=units[slot];
          units.push({...m,cell,name:unique(units,m.name,m.team)});
        } else if (type==='add') units.push(place(units,action.key,action.team,cell));
        else if (type==='set') units[slot]={...units[slot],...action.changes};
        else throw new Error('编辑操作无效');
        return read(changed);
      }
      return {width,height,maps,stances,tactics,beacons,rounds,goal,index,coord,distance,band,los,
        make,adopt,edit,read,preview,start,open,pack,analysis,stats,radius,footprint,suggest,blastStats};
    }

    // 先固定无障碍时的邻接顺序。等距时，原来的方向顺序决定选格及路径。
    const directions=[1,-1,width,-width,width+1,1-width,width-1,-width-1];
    const adjacent=Array.from({length:size},(_,a)=>
      directions.map(d=>a+d).filter(b=>b>=0 && b<size && gap(a,b)===1));

    // 相同路障下，预览、推演和读档共用射线。只记最近一种地形，不保留单位或布局。
    let lastTerrain;
    function terrain(cells) {
      if (lastTerrain && lastTerrain.cells.length===cells.length &&
          cells.every((cell,i)=>cell===lastTerrain.cells[i])) return lastTerrain;
      const walls=new Set(cells.map(index));
      const rays=walls.size ? new Uint8Array(size*size) : null;
      function clear(a,b) {
        if (!rays) return true;
        const key=a*size+b;
        if (!rays[key]) rays[key]=rays[b*size+a]=visible(walls,a,b) ? 1 : 2;
        return rays[key]===1;
      }
      const neighbors=rays ? adjacent.map((row,a)=>row.filter(b=>clear(a,b))) : adjacent;
      lastTerrain={cells:cells.slice(),clear,neighbors};
      return lastTerrain;
    }

    // 瞄准只检查视线和掩体，不创建寻路队列。
    function sight(layout) {
      const {clear,neighbors}=terrain(layout.walls);
      const cover=new Set(layout.cover.map(index));
      return {clear,neighbors,cover};
    }

    // 队列属于当前棋盘，每次搜索都按最新站位重置。需要时才向外多搜一层。
    function board(layout) {
      const {clear,neighbors,cover}=sight(layout);
      const previous=new Uint8Array(size), depth=new Int16Array(size);
      const queue=new Uint8Array(size);
      let head,count;
      function begin(origin,units) {
        depth.fill(-1);
        for (const u of units) if (u.alive!==false) depth[u.pos ?? index(u.cell)]=-2;
        depth[origin]=0;
        queue[0]=origin;
        head=0;
        count=1;
      }
      function expand() {
        const end=count;
        while (head<end) {
          const cell=queue[head++];
          for (const n of neighbors[cell]) {
            if (depth[n]!==-1) continue;
            depth[n]=depth[cell]+1;
            previous[n]=cell;
            queue[count++]=n;
          }
        }
        return count>end;
      }
      function walk(steps) {
        for (let i=0;i<steps;i++) if (!expand()) break;
        return Array.from(queue.subarray(1,count),coord);
      }
      function reachable(cell) {
        while (depth[cell]===-1) if (!expand()) break;
        return depth[cell]>0;
      }
      function best(score,nearest=false,limit=size) {
        let cost=Infinity,dest=-1,i=0;
        // 指令不可达、据点被堵等情况下可以重新比较已搜索的格子。
        do {
          for (;i<count;i++) {
            const cell=queue[i];
            if (depth[cell]>limit || (nearest && dest>=0 && depth[cell]>depth[dest])) return dest;
            const value=score(cell);
            // 据点和带掩体的射击格得 0 分，同层不会出现更优落点。
            if (nearest && value===0) return cell;
            if (value<cost) { dest=cell; cost=value; }
          }
          // 未找到最优分值时仍须比较完整层，避免遗漏同距离的掩体。
          if ((nearest && dest>=0) || depth[queue[count-1]]>=limit) break;
        } while (expand());
        return dest;
      }
      function path(origin,dest,steps) {
        const route=[];
        while(dest!==origin) {
          if (depth[dest]<=steps) route.push(coord(dest));
          dest=previous[dest];
        }
        route.push(coord(origin));
        return route.reverse();
      }
      return {cover,clear,begin,walk,reachable,best,path,depth,neighbors};
    }
    function preview(layout,slot,units=layout.units) {
      const m=units[slot];
      if (!m || m.alive===false) return {walk:[],fire:[]};
      const g=board(layout),origin=index(m.cell);
      g.begin(origin,units);
      const walk=g.walk(m.stride);
      const fire=[];
      for(let i=0;i<size;i++) if (i!==origin && gap(origin,i)<=m.range && g.clear(origin,i)) fire.push(coord(i));
      return {walk,fire};
    }
    // 武器表的「/N码」是爆炸范围，不能从射程或多档骰式猜测。每 3 码折一格。
    function radius(weapon) {
      const yards=Number(/\/\s*(\d+)\s*码\s*$/.exec(weapon.damage)?.[1] ?? 0);
      return Math.min(3,Math.ceil(yards/3));
    }
    const inBlast=(g,from,to,r)=>from!==to && gap(from,to)<=r && g.clear(from,to);
    function affected(mode,g,units,actor,center,r) {
      const hits=[];
      for (let i=0;i<units.length;i++) {
        const u=units[i],friendly=u.team===actor.team;
        if (u.alive===false || (friendly && mode!=='all')) continue;
        const pos=u.pos ?? index(u.cell);
        if (inBlast(g,center,pos,r)) hits.push({slot:i,cell:u.cell,distance:gap(center,pos),
          friendly,cover:g.cover.has(pos)?2:0});
      }
      return hits;
    }
    function footprint(layout,units,slot,target) {
      const actor=units[slot],other=units[target];
      if (!layout.blast || !actor || !other || actor.alive===false || other.alive===false || actor.team===other.team) return null;
      const r=radius(actor.weapon);
      if (!r) return null;
      const g=sight(layout),from=index(actor.cell),center=index(other.cell),cells=[];
      for (let pos=0;pos<size;pos++) if (inBlast(g,center,pos,r)) cells.push(coord(pos));
      return {radius:r,center:other.cell,cells,inRange:gap(from,center)<=actor.range && g.clear(from,center),
        hits:affected(layout.blast,g,units,actor,center,r)};
    }
    // 只比较当前射界。先避开友军，再找敌人密集处，平手时选择较近的落点。
    function suggest(layout,units,slot) {
      const actor=units[slot];
      if (!layout.blast || !actor || actor.alive===false || actor.insane) return null;
      const r=radius(actor.weapon);
      if (!r) return null;
      const g=sight(layout),from=index(actor.cell);
      let best=null,risk=Infinity,count=0,nearest=Infinity;
      units.forEach((u,i)=>{
        if (u.team===actor.team || u.alive===false) return;
        const to=index(u.cell),distance=gap(from,to);
        if (distance>actor.range || !g.clear(from,to)) return;
        const hits=affected(layout.blast,g,units,actor,to,r);
        const allies=hits.filter(h=>h.friendly).length,foes=hits.length-allies;
        if (allies<risk || (allies===risk && (foes>count || (foes===count && distance<nearest)))) {
          best=i; risk=allies; count=foes; nearest=distance;
        }
      });
      return best;
    }
    function spatial(layout) {
      const g=board(layout);
      const bands=Arena.prepareDistances(layout);
      const radii=layout.blast && layout.units.map(u=>radius(u.weapon));
      function explode(e,units,hurt) {
        const radius=radii[e.actor.slot];
        if (!radius) return;
        const hits=affected(layout.blast,g,units,e.actor,e.target.pos,radius);
        for (const h of hits) {
          const u=units[h.slot];
          h.raw=Math.floor(e.raw / 2**h.distance);
          hurt(h,u,Arena.afterArmor(h.raw,u.armor+h.cover),e.actor,true);
          h.hp=u.hp;
        }
        e.blast={radius,hits};
      }
      const inRange = (actor,from,to)=>gap(from,to)<=actor.range && g.clear(from,to);
      const sees = (actor,other)=>inRange(actor,actor.pos,other.pos);
      // 只有移动和疯狂能让原本没有目标的射界内出现目标。减员不会打开新的射线。
      const blind=new WeakMap();
      function canFire(actor,units) {
        const wait=blind.get(actor);
        if (wait && wait.moves===moves && wait.insane===actor.insane) return false;
        if (units.some(u=>u.alive && (actor.insane ? u!==actor : u.team!==actor.team) && sees(actor,u))) return true;
        blind.set(actor,{moves,insane:actor.insane});
        return false;
      }
      // 每次射击在当前视野内选择，移动、集火或疯狂时均以本次状态为准。
      const live=[],ranked=[];
      function targets(actor,pool,tactic) {
        let nearest=Infinity,count=0;
        for (const u of pool) {
          if (!sees(actor,u)) continue;
          if (!actor.insane && u.slot===actor.focus) return [u];
          if (tactic==='closest') {
            const d=gap(actor.pos,u.pos);
            if (d>nearest) continue;
            if (d<nearest) { nearest=d; count=0; }
          }
          live[count++]=u;
        }
        live.length=count;
        return Arena.priorityTargets(live,tactic,ranked);
      }
      function shot(e,actor,target) {
        e.distance=gap(actor.pos,target.pos);
        e.band=band(e.distance);
        e.cover=e.distance>1 && g.cover.has(target.pos) ? 2 : 0;
        return bands[e.band].profiles[actor.slot];
      }
      // 不可达时保持待命。有人移动、倒下或当事人的指令和理智改变后才需重新寻路。
      const blocked=new WeakMap();
      let moves=0;
      const enemies=[];
      let contact;
      function move(actor,units,kills) {
        const origin=actor.pos;
        const orders=actor.goal!=null;
        if (!orders && actor.stance==='hold') return null;
        const wait=blocked.get(actor);
        if (wait && wait.moves===moves && wait.kills===kills && wait.insane===actor.insane) return null;
        let count=0,mark=null;
        for (const u of units) if (u.alive && (actor.insane ? u!==actor : u.team!==actor.team)) {
          enemies[count++]=u;
          if (!actor.insane && u.slot===actor.focus) mark=u;
        }
        enemies.length=count;
        const pursue=mark ? [mark] : enemies;
        const claim=!mark && !actor.insane && layout.mode==='control' && actor.stance==='advance';
        if (!orders && claim && points.includes(origin)) return null;
        let ready=false;
        for (const other of pursue) if (sees(actor,other)) { ready=true; break; }
        if (!orders && !claim && ready && actor.stance==='advance') return null;

        g.begin(origin,units);
        function seek() {
          if (orders && g.reachable(actor.goal)) return actor.goal;
          if (actor.stance==='hold') return origin;
          if (claim) {
            const beacon=g.best(n=>points.includes(n) ? 0 : Infinity,true);
            if (beacon>=0) return beacon;
          }
          if (actor.stance==='kite' && ready) {
            return g.best(n=>{
              if (!pursue.some(u=>inRange(actor,n,u.pos))) return Infinity;
              let safety=Infinity;
              for (const u of enemies) safety=Math.min(safety,gap(n,u.pos));
              return -safety*10 + g.depth[n] - (g.cover.has(n)?4:0);
            },false,actor.stride);
          }
          if (actor.stance!=='rush' && ready) return origin;
          const reach=actor.stance==='rush' ? 1 : actor.range;
          function firingCell(foes) {
            // 接触攻击只需标记敌人四周可通行的相邻格，无须逐格扫描全部对手。
            if (reach===1) {
              if (contact) contact.fill(0);
              else contact=new Uint8Array(size);
              for (const u of foes) for (const cell of g.neighbors[u.pos]) contact[cell]=1;
              return g.best(n=>contact[n] ? (g.cover.has(n) ? 0 : 1) : Infinity,true);
            }
            return g.best(n=>{
              for (const u of foes) if (gap(n,u.pos)<=reach && g.clear(n,u.pos)) return g.cover.has(n) ? 0 : 1;
              return Infinity;
            },true);
          }
          const firing=firingCell(pursue);
          if (firing>=0) return firing;
          if (mark) {
            const alternative=firingCell(enemies);
            if (alternative>=0) return alternative;
          }
          // 队友堵住唯一进攻格时尽量接近，保留下一轮绕行的机会。
          return g.best(n=>{
            let distance=Infinity;
            for (const u of pursue) distance=Math.min(distance,gap(n,u.pos));
            return distance*size+g.depth[n];
          });
        }
        const dest=seek();
        if (dest<0 || dest===origin) {
          blocked.set(actor,{moves,kills,insane:actor.insane});
          return null;
        }
        moves++;
        const path=g.path(origin,dest,actor.stride);
        actor.cell=path.at(-1);
        actor.pos=index(actor.cell);
        if (actor.pos===actor.goal) actor.goal=null;
        return path;
      }
      function endRound(game,e) {
        if (layout.mode==='control') {
          const gains={red:0,blue:0};
          for(const u of game.units) if(u.alive && points.includes(u.pos)) gains[u.team]++;
          for(const team of teams) game.score[team]+=gains[team];
          e.gains=gains;
          const {red,blue}=game.score;
          if ((Math.max(red,blue)>=goal || game.round>=rounds) && red!==blue) return red>blue?'red':'blue';
        }
        return game.round>=rounds?'draw':null;
      }
      function command(game,action) {
        const {type,slot,cell,target,stance}=action || {};
        const actor=game.units[slot];
        check(!game.winner && int(slot,0,game.units.length-1) && actor.alive,'请选择存活的单位');
        const order={step:game.steps,slot,type};
        if (type==='move') {
          const to=index(cell);
          g.begin(actor.pos,game.units);
          check(g.reachable(to),'目标格被占用或无法抵达');
          order.cell=cell;
        } else if (type==='focus') {
          const other=game.units[target];
          check(int(target,0,game.units.length-1) && other.alive && other.team!==actor.team,'请选择存活的对手');
          order.target=target;
        } else if (type==='stance') {
          check(known(stances,stance),'行动方式无效');
          order.stance=stance;
        } else check(type==='stop','指令无效');
        blocked.delete(actor);
        actor.goal=type==='move' ? index(cell) : null;
        actor.focus=type==='focus' ? target : null;
        if (type==='stance') actor.stance=stance;
        return order;
      }
      return {move,canFire,targets,shot,endRound,command,explode:radii?explode:null,profiles:bands.near.profiles};
    }

    function frame(e,game) {
      const {actor:a,target:t,victim:v}=e;
      const row={
        step:game.steps,round:e.round,kind:e.kind,actor:a.slot,target:t?.slot,victim:v?.slot,
        from:e.path?.[0] ?? a.cell,to:t?.cell ?? a.cell,path:e.path,
        grade:e.grade,roll:e.roll,raw:e.raw,spent:e.spent,amount:e.amount,hp:v?.hp,
        distance:e.distance,band:e.band,cover:e.cover,dodged:!!e.dodged,dodgeRoll:e.dodgeRoll,
        killed:!!e.killed,stunned:!!(e.stunned || e.woundStunned),suppressed:!!e.suppressed,
        ignited:!!e.ignited,madness:!!e.madness,sanLoss:e.sanLoss,gains:e.gains
      };
      if (e.blast) row.blast=e.blast;
      return row;
    }
    function blastStats(events) {
      let peak=null,count=0,loss=0;
      for (const e of events) if (e.blast) {
        count++;
        const hits=e.blast.hits.length;
        for (const h of e.blast.hits) if (h.friendly) loss+=h.amount;
        if (hits>(peak?.hits ?? 0)) peak={step:e.step,hits};
      }
      return {count,loss,peak};
    }
    function prepare(layout) {
      check(teams.every(t=>layout.units.some(m=>m.team===t)),'红蓝双方至少各需一个单位');
      const field=spatial(layout);
      const plan={profiles:field.profiles,tactics:layout.tactics,rules:layout.rules};
      function battle(seed) {
        const game=Arena.createBattle(plan,seed,false,null,{field});
        for (const u of game.units) {
          u.pos=index(u.cell);
          u.goal=u.focus=null;
        }
        return game;
      }
      return {battle,field};
    }

    // 多场只复用固定地形、射线与武器规格。每局使用独立单位，不构造回放事件列表。
    function analysis(input) {
      const layout=read(input);
      const {battle}=prepare(layout);
      const results={total:0,red:0,blue:0,draw:0,rounds:0,steps:0,examples:{}};
      function next() {
        const seed=(layout.seed+results.total)>>>0;
        const game=battle(seed);
        while (!game.winner) game.next();
        results.examples[game.winner]??=seed;
        results[game.winner]++;
        results.total++;
        results.rounds+=game.round;
        results.steps+=game.steps;
      }
      return {results,next};
    }

    // 档案保存布局、种子、游标和命令，读档时重算。回到早期局面下新命令只截断其后的进度。
    function start(input,progress) {
      const layout=read(input);
      const {battle,field}=prepare(layout);
      const orders=[],events=[];
      let cursor=0,game,limit=0;
      function reset() {
        game=battle(layout.seed);
        events.length=0;
        cursor=0;
        applyOrders();
      }
      function applyOrders() {
        while(cursor<orders.length && orders[cursor].step===game.steps) field.command(game,orders[cursor++]);
      }
      function issue(action) {
        check(cursor<1024,'本局最多记录 1024 条指令');
        const order=field.command(game,action);
        orders.length=cursor;
        orders.push(order);
        cursor++;
        limit=game.steps;
        return order;
      }
      function next() {
        if (game.winner) return null;
        const row=frame(game.next(),game);
        events.push(row);
        limit=Math.max(limit,game.steps);
        applyOrders();
        return row;
      }
      function finish() {
        while (!game.winner) next();
        return game.winner;
      }
      function seek(step) {
        check(int(step,0,limit),'行动位置无效');
        if (step<game.steps) reset();
        while (game.steps<step) check(next(),'档案行动数超出结局');
      }
      reset();
      if (progress!==undefined) {
        check(progress && int(progress.limit,0,rounds*layout.units.length*5) && int(progress.step,0,progress.limit)
          && Array.isArray(progress.orders) && progress.orders.length<=1024,'沙盒进度无效');
        for (const cmd of progress.orders) {
          check(int(cmd?.step,game.steps,progress.limit),'命令时序无效');
          while (game.steps<cmd.step) check(next(),'档案包含战斗结束后的指令');
          issue(cmd);
        }
        limit=progress.limit;
        seek(limit);
        seek(progress.step);
      }
      return {layout,events,orders,next,finish,seek,issue,
        get battle(){return game;},get limit(){return limit;},get orderCount(){return cursor;}};
    }
    function pack(layout,run=null) {
      const file=read(run ? run.layout : layout);
      if (run) file.progress={step:run.battle.steps,limit:run.limit,orders:run.orders.map(o=>({...o}))};
      return file;
    }
    function open(input) {
      const layout=read(input);
      return {layout,run:input.progress===undefined ? null : start(layout,input.progress)};
    }
    return {build};
  })();

  function createView({
    els, state, DRIVE_NATIVE_WEAPONS, DIST_META, TEAMS, escapeHtml, icon,
    randomSeed, diceModLabel, activeRuleTags, message, writeText, grades, actions,
    motion, setSound, ensureAudio, releaseAudio, playSfx, readFile, download,
    portraitArt, packNames, addPackOptions, cardTitle, cardFilter,
    opening, getSetup, onClose
  }) {
    /* 图形视图只绘制当前局面。销毁视图不会动到引擎和播放时钟。 */
    function sandboxMap(host,game) {
      const {width,height,coord,index}=game;
      const coords=Array.from({length:width*height},(_,i)=>coord(i));
      const xy=cell=>{
        const n=index(cell);
        return [n%width*100+50,Math.floor(n/width)*100+50];
      };
      let grid,props,fx,cells,terrain;
      let marked=new Set();
      const tokens=[];
      function mount() {
        const box=`0 0 ${width*100} ${height*100}`;
        const axis=values=>values.map(v=>`<span>${v}</span>`).join('');
        host.innerHTML=`<div class="sb-chart">
          <div class="sb-cols" aria-hidden="true">${axis(coords.slice(0,width).map(c=>c[0]))}</div>
          <div class="sb-rows" aria-hidden="true">${axis(coords.filter(c=>c[0]==='A').map(c=>c[1]))}</div>
          <div id="sbGrid" role="group" aria-label="沙盒棋盘，方向键移动，回车操作">
            <svg class="sb-props" aria-hidden="true" viewBox="${box}">
              <defs>
                <linearGradient id="sbWood" x2=".25" y2="1"><stop stop-color="#c89c66"/><stop offset="1" stop-color="#795035"/></linearGradient>
                <linearGradient id="sbCanvas" x2=".2" y2="1"><stop stop-color="#b6c7af"/><stop offset="1" stop-color="#587069"/></linearGradient>
                <g id="sbCrate" stroke-linejoin="round">
                  <rect x="6" y="14" width="90" height="84" rx="7" opacity=".6"/>
                  <rect x="9" y="8" width="82" height="81" rx="4" fill="#563521" stroke="#211910" stroke-width="5"/>
                  <rect x="10" y="6" width="80" height="75" rx="4" fill="url(#sbWood)" stroke="#ddb580" stroke-width="2"/>
                  <path fill="none" stroke="#442817" stroke-width="3" d="M18 14H82V73H18ZM34 14V73M50 14V73M66 14V73"/>
                  <path stroke="#eed4a2" opacity=".6" d="M21 16V71M37 16V71M53 16V71M69 16V71"/>
                  <path stroke="#3d291a" stroke-width="16" d="M16 12 84 76M16 76 84 12"/>
                  <path stroke="#ba8a55" stroke-width="11" d="M16 12 84 76M16 76 84 12"/>
                  <path stroke="#ebc284" stroke-width="2" d="M16 71 80 11M22 11 52 39M61 48 85 71"/>
                  <path fill="#3c3933" stroke="#312419" stroke-width="2" d="M9 5H23V20H9ZM77 5H91V20H77ZM9 68H23V82H9ZM77 68H91V82H77Z"/>
                  <path stroke="#dbba89" stroke-width="4" stroke-linecap="round" d="M16 12h.1M84 12h.1M16 75h.1M84 75h.1"/>
                </g>
                <g id="sbBag">
                  <rect width="39" height="24" rx="9" fill="url(#sbCanvas)" stroke="#172627" stroke-width="3"/>
                  <path stroke="#e4e6bd" fill="none" stroke-width="2" d="M5 10Q6 4 12 4H27"/>
                  <path stroke="#435750" fill="none" stroke-dasharray="3 2" d="M5 17H34"/>
                </g>
                <g id="sbCover">
                  <path d="M5 52Q50 15 95 52V78Q50 53 5 78Z" fill="#071417" opacity=".75"/>
                  <use href="#sbBag" transform="translate(8 52) rotate(-13)"/>
                  <use href="#sbBag" transform="translate(54 43) rotate(13)"/>
                  <use href="#sbBag" transform="translate(3 33) rotate(-17)"/>
                  <use href="#sbBag" transform="translate(32 21)"/>
                  <use href="#sbBag" transform="translate(62 22) rotate(17)"/>
                  <path d="M50 34 67 41V55Q65 68 50 75Q35 68 33 55V41Z" stroke="#c7ead6" fill="#214841" stroke-width="3"/>
                  <path d="M50 44V63M41 53H59" stroke="#cef3d9" stroke-width="4"/>
                </g>
                <g id="sbBeacon" stroke="#ffdb8b">
                  <circle cx="50" cy="50" r="47" fill="#9e682144" stroke-width="3" stroke-dasharray="10 6"/>
                  <circle cx="50" cy="50" r="34" fill="#41321ed9" stroke-width="2"/>
                  <path d="M39 74V26L70 39 39 52M28 74H56" fill="#eab758" stroke-width="5"/>
                </g>
              </defs><g></g>
            </svg>
            ${coords.map((c,i)=>`<button class="sb-space" data-cell="${c}" tabindex="${i===0?0:-1}"></button>`).join('')}
            <div class="sb-fx" aria-hidden="true"></div>
          </div>
        </div>`;
        grid=host.querySelector('#sbGrid');
        props=grid.querySelector('.sb-props > g');
        fx=grid.querySelector('.sb-fx');
        cells=Array.from(grid.querySelectorAll('[data-cell]'));
      }
      const animations=new Set();
      function stopEffects() {
        for (const animation of animations) animation.cancel();
        animations.clear();
        if (fx?.firstChild) fx.replaceChildren();
      }
      function clear() {
        stopEffects();
        host.replaceChildren();
        grid=props=fx=cells=terrain=null;
        marked.clear();
        tokens.length=0;
      }
      function paintTerrain(layout) {
        const key=[layout.mode,...layout.walls,'/',...layout.cover].join();
        if (key===terrain) return false;
        terrain=key;
        function tiles(items,art) {
          return items.map(cell=>{
            const [x,y]=xy(cell);
            return `<use x="${x-50}" y="${y-50}" href="#sb${art}"/>`;
          }).join('');
        }
        props.innerHTML=tiles(layout.walls,'Crate')+tiles(layout.cover,'Cover')+
          (layout.mode==='control' ? tiles(game.beacons,'Beacon') : '');
        return true;
      }
      // 令牌随单位换格。移动和受伤都保留头像，倒下或切到文字视图时释放。
      function place(cell,u,slot,label) {
        let t=tokens[slot];
        if (!t || t.icon!==u.icon || t.label!==label || t.team!==u.team) {
          const node=document.createElement('span');
          node.className='sb-token '+u.team;
          node.setAttribute('aria-hidden','true');
          node.innerHTML=`<span class="portrait">${mission?mission.portrait(u):portraitArt(u.icon)}</span><b>${label}</b><i></i>`;
          t=tokens[slot]={node,icon:u.icon,label,team:u.team,bar:node.lastElementChild};
        }
        const percent=100*(u.hp ?? u.startHp ?? u.maxHp)/u.maxHp;
        if (t.percent!==percent) {
          t.bar.style.setProperty('--hp',percent+'%');
          t.percent=percent;
        }
        const flag=u.burnTurns?'燃':u.stunned?'晕':u.suppressed?'压':u.insane?'疯':u.jammed?'卡':'';
        if (flag) {
          if (!t.flag) t.flag=t.node.appendChild(document.createElement('em'));
          if (t.flag.textContent!==flag) t.flag.textContent=flag;
        } else if (t.flag) {
          t.flag.remove();
          t.flag=null;
        }
        if (t.node.parentNode!==cell) cell.replaceChildren(t.node);
      }
      function paint({layout,units,labels,selected,range,last,describe,previous,aim}) {
        if (!grid) mount();
        const full=!previous && paintTerrain(layout);
        stopEffects();
        const living=new Map();
        tokens.length=units.length;
        units.forEach((u,i)=>{
          if (u.alive!==false) living.set(u.cell,i);
          else tokens[i]=null;
        });
        const current=units[selected];
        const goal=current?.goal==null ? null : coord(current.goal);
        const area=aim && new Set(aim.cells);
        const hits=aim?.hits ?? last?.blast?.hits;
        let dirty,walk,fire;
        if (previous) {
          // 顺播只复查前后两次高亮。大失败还可能误伤第三个格子。
          dirty=new Set([previous.from,previous.to,last.from,last.to]);
          if (last.victim!=null) dirty.add(units[last.victim].cell);
          if (last.path) {
            marked.delete(last.from);
            marked.add(last.to);
          }
        } else {
          walk=new Set(range.walk);
          fire=new Set(range.fire);
          const next=new Set([...living.keys(),...walk,...fire]);
          if (goal) next.add(goal);
          if (last?.target!=null) next.add(last.to);
          if (area) {
            next.add(aim.center);
            for (const cell of area) next.add(cell);
          }
          if (hits) for (const h of hits) next.add(h.cell);
          dirty=marked;
          for (const c of next) dirty.add(c);
          marked=next;
        }
        for (const c of full ? coords : dirty) {
          const cell=cells[index(c)],slot=living.get(c),u=units[slot];
          // 高亮可能移走，但未参与这一步的单位无需更新头像、生命和说明。
          const hit=hits?.find(h=>h.cell===c);
          const center=aim?.center===c;
          if (!previous || !u || slot===last.actor || slot===last.victim) {
            const title=describe(c,u,slot)+(center?' · 预定落点':hit ?
              (hit.friendly?' · 友军误伤':' · 爆炸波及')+(aim?'':' −'+hit.amount+' HP') : '');
            if (cell.title!==title) {
              cell.title=title;
              cell.setAttribute('aria-label',title);
            }
            if (u) place(cell,u,slot,labels[slot]);
            else if (cell.firstChild) cell.replaceChildren();
          }
          const classes=['sb-space'];
          if (u) classes.push('sb-occupied');
          if (fire?.has(c)) classes.push(u && current && u.team!==current.team ? 'sb-threat':'sb-fire');
          if (walk?.has(c)) classes.push('sb-walk');
          if (selected===slot) classes.push('sb-selected');
          if (goal===c) classes.push('sb-dest');
          if (last?.actor===slot && u) classes.push('sb-origin');
          if (last?.target!=null && last.to===c) classes.push('sb-mark');
          if (area?.has(c)) classes.push('sb-area');
          if (center) classes.push('sb-impact');
          if (hit) classes.push(hit.friendly?'sb-risk':'sb-splash');
          const name=classes.join(' ');
          if (name!==cell.className) cell.className=name;
        }
      }
      function animate(node,frames,timing,temporary=false) {
        const a=node.animate(frames,timing);
        animations.add(a);
        a.onfinish=()=>{
          animations.delete(a);
          if (temporary) node.remove();
        };
      }
      // 为每条弹道和飘字单独裁出一小块 SVG，整块做透明度与位移动画。
      // 只在百分比和棋盘坐标之间换算，无需逐帧询问浏览器布局。
      function overlay(body,left,top,w,h,frames,duration) {
        fx.insertAdjacentHTML('beforeend',`<svg viewBox="${left} ${top} ${w} ${h}" preserveAspectRatio="none"
          style="left:${left/width}%;top:${top/height}%;width:${w/width}%;height:${h/height}%">${body}</svg>`);
        animate(fx.lastElementChild,frames,{duration,easing:'ease-out'},true);
      }
      function effect(e,units,speed) {
        if (!grid || motion.matches || !fx.animate || speed>4) return;
        const duration=Math.min(540,680/speed);
        const at=c=>cells[index(c)].querySelector('.sb-token');
        const color=units[e.actor].team==='red' ? '#ff987f' : '#89cbff';
        const [x,y]=xy(e.to);
        let lines='',points;
        if (e.path) {
          points=e.path.map(xy);
          const token=at(e.to);
          if (token) animate(token,points.map(([a,b])=>({transform:`translate(${(a-x)/.85}%,${(b-y)/.85}%)`})),
            {duration:duration*.8,easing:'ease-in-out'});
          lines=`<polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="4" stroke-dasharray="8 9"/>`;
        } else if (e.kind==='attack') {
          const [a,b]=xy(e.from);
          const endX=e.grade==='miss' ? x+38 : x, endY=e.grade==='miss' ? y-35 : y;
          points=[[a,b],[endX,endY]];
          const ray=`M${a} ${b}L${endX} ${endY}`;
          const spark=`<path d="M-28 0H28M0 -28V28M-15 -15 15 15M15 -15 -15 15" transform="translate(${endX} ${endY})"/>`;
          lines=`<path d="${ray}" stroke="${color}" opacity=".48" stroke-width="9"/>
            <g fill="none" stroke="#fff2be" stroke-linecap="round" stroke-width="3"><path d="${ray}"/>${spark}</g>`;
        }
        if (lines) {
          const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
          const pad=e.path ? 5 : 32;
          const left=Math.min(...xs)-pad, top=Math.min(...ys)-pad;
          overlay(lines,left,top,Math.max(...xs)+pad-left,Math.max(...ys)+pad-top,
            [{opacity:1},{opacity:0}],duration*.83);
        }
        if (e.blast) {
          // 受击圈与多枚飘字共用两个局部图层，不为每个受击者启动动画。
          const reach=e.blast.radius*100+55;
          const ring=`<g transform="translate(${x} ${y})" fill="none">
            <circle r="48" fill="#ffd778" fill-opacity=".35" stroke="#fff4c2" stroke-width="6"/>
            <circle r="${reach-22}" stroke="#ffae59" stroke-width="7" stroke-dasharray="22 6"/>
            <circle r="${reach-36}" stroke="#ffc365" stroke-width="3"/></g>`;
          overlay(ring,x-reach,y-reach,2*reach,2*reach,
            [{opacity:1,transform:'scale(.14)'},{opacity:.85,offset:.58},{opacity:0,transform:'scale(1)'}],duration*.8);
          if (e.blast.hits.length) {
            const marks=e.blast.hits.map(h=>{
              const [a,b]=xy(h.cell);
              return `<text x="${a}" y="${b+6}" font-size="31" font-weight="bold" text-anchor="middle"
                fill="${h.friendly?'#ff8f83':'#ffe8b9'}" stroke="#211417" stroke-width="7" paint-order="stroke">${h.killed?'倒下':'−'+h.amount}</text>`;
            }).join('');
            overlay(marks,x-reach,y-reach,2*reach,2*reach,
              [{opacity:1},{opacity:1,offset:.7},{opacity:0,transform:'translateY(-10%)'}],duration);
          }
        }
        if (e.kind!=='attack' && e.kind!=='burn') return;
        const hit=e.victim!=null ? units[e.victim].cell : e.to;
        const [hx,hy]=xy(hit);
        const label=e.killed?'倒下':e.dodged?'闪避':e.amount ? '−'+e.amount : e.amount===0?'抵挡':grades[e.grade];
        const target=at(hit);
        if (e.amount && target) animate(target,[{filter:'brightness(2.7)'},{filter:'none'}],{duration:duration*.68});
        const baseline=hy+(hy<100 ? 55 : -34);
        overlay(`<text x="${hx}" y="${baseline}" font-size="29" font-weight="bold"
          text-anchor="middle" fill="${e.amount ? '#ffd1ab':'#e3edef'}" stroke="#12181d" stroke-width="6" paint-order="stroke">${label}</text>`,
          hx-115,baseline-40,230,55,[{opacity:1},{opacity:1,offset:.65},{opacity:0,transform:'translateY(-40%)'}],duration);
      }
      return {paint,clear,effect,stopEffects};
    }

    const dialog=els.sandboxDialog;
    const $=id=>document.getElementById(id);
    const on=(selector,fn)=>dialog.querySelectorAll(selector).forEach(fn);
    const pressed=(button,active)=>{
      if (button.getAttribute('aria-pressed')!==String(active)) button.setAttribute('aria-pressed',String(active));
    };
    const put=(id,value)=>writeText($(id),value);
    const show=(id,visible)=>{
      const el=$(id);
      if (el.hidden!==!visible) el.hidden=!visible;
    };
    const pieces=Arena.presets(DRIVE_NATIVE_WEAPONS);
    const game=Sandbox.build(pieces);
    const pieceByKey=new Map(pieces.map(p=>[p.key,p]));
    let picker, paletteScene;
    const brushes={select:'选择单位查看属性，再点空格移动。',add:'连续点空格部署。',wall:'放置木箱路障，阻挡通行和射线。',
      cover:'放置掩体，抵消 2 点非相邻攻击伤害。',erase:'点格子擦除，优先移除单位。',copy:'选择空格放入副本。'};
    const fields={sbName:'name',sbHp:'maxHp',sbStartHp:'startHp',sbArmor:'armor',sbDex:'dex',
      sbSkill:'skill',sbRange:'range',sbStride:'stride',sbStance:'stance',sbTeam:'team'};
    const options=rows=>rows.map(([value,label])=>`<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join('');
    const sceneName=layout=>mission?.title ?? game.maps.find(m=>m.id===layout.scene).name;
    const before=[],after=[];
    const hasSalvo=game.maps.some(m=>m.id==='salvo');
    const salvo=hasSalvo && new URLSearchParams(location.search).get('scene')==='salvo';
    let layout=game.make(salvo?'salvo':opening?.id), run=null, view='graph', map, selected=-1, inspector=null;
    let side='red',piece='ak_investigator',tool='select', playing=false, timer, toastTimer, drag;
    let revision=0,pending=null,seedDraft=String(layout.seed),paletteView='',lastRow=null;
    let labels=[],sampleTimer=null,sample=null;
    // 远征临时借用面板和棋盘。自由沙盒的布阵、命令和撤销栈保留在本页。
    let mission=null,parked=null;
    const liveField=()=>mission && !mission.readOnly;
    function saveField() {
      if (!liveField()) return;
      mission.temporary=mission.save();
      if (run.battle.winner) {
        mission.readOnly=true;
        mission.settled=true;
        lastRow=null;
      }
    }
    const units=()=>run?.battle.units ?? layout.units;
    const alive=u=>u.alive!==false;
    const hp=u=>u.hp ?? u.startHp ?? u.maxHp;
    const speed=()=>Number($('sbSpeed').value);
    const step=()=>run?.battle.steps ?? 0;
    const caption=i=>labels[i]+' '+layout.units[i].name;
    const rulesText=()=>{
      const tags=activeRuleTags(layout.rules);
      if (layout.blast) tags.push(layout.blast==='all'?'范围爆炸 · 含友军':'范围爆炸 · 仅敌军');
      return tags;
    };
    const normalize=raw=>raw.trim().toUpperCase();
    function toast(text,error=false) {
      clearTimeout(toastTimer);
      const el=$('sbMsg');
      el.hidden=!text;
      if (!text) { el.textContent=''; return; }
      message(el,text,error);
      toastTimer=setTimeout(()=>{el.hidden=true;},error ? 5500 : 3200);
    }
    function attempt(fn) {
      try { fn(); }
      catch (error) { pause(); toast(error.message,true); }
    }
    function seedValue() {
      const v=seedDraft.trim();
      if (!v) return randomSeed();
      if (!/^\d{1,10}$/.test(v) || Number(v)>0xffffffff) throw new Error('种子应为 0–4294967295 的整数，或留空随机。');
      return Number(v);
    }
    function applySeed() {
      if (run) return;
      const seed=seedValue();
      if (seed!==layout.seed) layout={...layout,seed};
      seedDraft=$('sbSeed').value=String(seed);
    }
    function status(u) {
      if (!alive(u)) return '倒下';
      const flags=[];
      if (u.insane) flags.push('疯狂');
      if (u.burnTurns) flags.push('燃烧'+u.burnTurns);
      if (u.stunned) flags.push('眩晕');
      if (u.suppressed) flags.push('压制');
      if (u.jammed) flags.push('卡壳');
      if (u.misfire) flags.push('哑弹');
      if (u.majorWound) flags.push('重伤');
      if (u.reloadCooldown || u.ammo===0) flags.push('待装填');
      if (u.goal!=null) flags.push('前往 '+game.coord(u.goal));
      if (u.focus!=null && alive(units()[u.focus])) flags.push('集火 '+labels[u.focus]);
      if (layout.cover.includes(u.cell)) flags.push('掩护');
      if (layout.mode==='control' && game.beacons.includes(u.cell)) flags.push('占点');
      return flags.join(' · ') || '正常';
    }
    function describe(cell,u,slot) {
      const parts=[cell];
      if (u) parts.push(caption(slot),`HP ${hp(u)}/${u.maxHp}`,`射程 ${u.range} 步幅 ${u.stride}`,status(u));
      if (layout.walls.includes(cell)) parts.push('路障');
      if (layout.cover.includes(cell)) parts.push('掩体');
      if (layout.mode==='control' && game.beacons.includes(cell)) parts.push('据点');
      return parts.join(' · ');
    }
    function orderText(o) {
      const action=o.type==='move' ? '前往 '+o.cell : o.type==='focus' ? '集火 '+caption(o.target) :
        o.type==='stance' ? '改为'+game.stances[o.stance] : '撤销目标';
      return `${caption(o.slot)} ${action}`;
    }
    function eventText(e,detail=false) {
      const actor=layout.units[e.actor];
      const who=i=>detail ? caption(i) : labels[i];
      let line=who(e.actor)+' ';
      if (e.kind==='move') line+='移动 '+(detail?e.path:[e.from,e.to]).join(' → ');
      else if (e.kind==='attack') {
        line+=`${e.from} → ${who(e.target)} ${e.to}`;
        if (detail) line+=` · ${actor.weapon.name} · ${e.distance} 格${DIST_META[e.band].label}`;
        if (e.spent>1) line+=` · ${e.spent} 发`;
        line+=` · ${e.roll}/${actor.skill} ${grades[e.grade]}`;
        if (e.dodged) line+=` · 闪避 ${e.dodgeRoll}`;
        if (e.cover && e.amount!=null) line+=' · 掩体';
      } else line+=(e.kind==='wait' ? '待命' : actions[e.kind])+' '+e.from;
      if (e.victim!=null) {
        if (e.victim!==e.target && e.kind!=='burn') line+=' · '+who(e.victim);
        line+=` · −${e.amount} HP`;
        if (e.killed) line+=' · 倒下';
        else if (detail) line+=`（余 ${e.hp}）`;
      }
      if (e.blast) {
        const hits=e.blast.hits;
        line+=' · 爆炸 '+e.blast.radius+' 格';
        if (hits.length) {
          line+=' · 波及 '+hits.length+' 人';
          if (detail) for (const h of hits) {
            line+=' · '+(h.friendly?'误伤 ':'')+labels[h.slot]+' '+h.cell+' −'+h.amount+
              (h.cover?' 掩体':'')+(h.killed?' 倒下':h.woundStunned?' 休克':'');
          } else {
            const allies=hits.filter(h=>h.friendly);
            if (allies.length) line+=' · 误伤 '+allies.length+' 人';
          }
        }
      }
      if (e.ignited) line+=' · 点燃';
      if (e.stunned) line+=' · 眩晕';
      if (e.suppressed) line+=' · 压制';
      if (e.sanLoss) line+=` · −${e.sanLoss} SAN`;
      if (e.madness) line+=' · 疯狂';
      if (e.gains) line+=` · 据点 红+${e.gains.red} 蓝+${e.gains.blue}`;
      return line;
    }
    function verdict() {
      const {winner,round,score}=run.battle;
      const result=winner==='draw'?'平局':winner ? TEAMS[winner]+'获胜' : '尚未结束';
      const wiped=winner && winner!=='draw' && units().every(u=>!u.alive || u.team===winner);
      const reason=!winner ? '' : wiped ? '全歼' : !units().some(alive) ? '双方全灭' :
        round===game.rounds ? '回合上限' : '据点达标';
      return result+(reason ? `（${reason}）` : '')+(round?` · 第 ${round} 回合`:' · 开战前')+
        (layout.mode==='control' ? ` · ${score.red} 比 ${score.blue}` : '');
    }
    const fireReport=({count,loss})=>`爆炸 ${count} 次 · 误伤 ${loss} HP`;
    function exportLog() {
      const lines=['沙盒对战 · '+sceneName(layout)+' · '+(layout.mode==='control'?'据点争夺':'歼灭战'),
        verdict(),`种子 ${layout.seed} · 已执行 ${step()} 步`,
        `红方 ${game.tactics[layout.tactics.red]} · 蓝方 ${game.tactics[layout.tactics.blue]}`,
        '规则 '+(rulesText().join('、') || '标准'),
        ...(layout.blast?[fireReport(game.blastStats(run.events))]:[]),
        '路障 '+(layout.walls.join(' ')||'无'),'掩体 '+(layout.cover.join(' ')||'无'),'','单位结算'];
      for (const [i,u] of units().entries()) {
        lines.push(`${caption(i)} · ${layout.units[i].cell} → ${u.cell} · ${u.weapon.name} · ${game.stances[u.stance]} · HP ${hp(u)}/${u.maxHp} · 命中 ${u.hits}/${u.checks} · 伤害 ${u.totalDamageDealt} · 击倒 ${u.kills}`);
      }
      lines.push('','行动记录');
      let cmd=0;
      for (let i=0;i<=step();i++) {
        if (i) {
          const e=run.events[i-1];
          lines.push(`第 ${e.round} 回合 #${i}  ${eventText(e,true)}`);
        }
        while (run.orders[cmd]?.step===i) lines.push('指令  '+orderText(run.orders[cmd++]));
      }
      download(`沙盒战报-${layout.seed}.txt`,lines.join('\n'),'text/plain');
    }

    function renderScore(patch) {
      const control=layout.mode==='control';
      if (!patch || patch.amount || patch.gains) {
        // 每队只维护一条计分栏，伤害和占点都保留已有节点。
        const red={size:0,live:0,hp:0,total:0},blue={...red};
        const scale=!run && layout.rules.pulpHp ? 2 : 1;
        const rows=units();
        if (!patch) labels.length=rows.length;
        rows.forEach((u,i)=>{
          const team=u.team==='red' ? red : blue;
          team.size++;
          if (alive(u)) team.live++;
          team.hp+=hp(u)*scale;
          team.total+=u.maxHp*scale;
          if (!patch) labels[i]=(u.team==='red'?'R':'B')+team.size;
        });
        for (const key of ['red','blue']) {
          const team=key==='red' ? red : blue;
          const node=$(key==='red'?'sbRed':'sbBlue');
          if (!node.firstElementChild) node.innerHTML=`<div class="sb-row"><b>${TEAMS[key]}</b><span></span><em></em>
            <span class="sb-flex"></span><small></small></div><i aria-hidden="true"></i>`;
          const row=node.firstElementChild;
          writeText(row.querySelector('span'),team.live+'/'+team.size);
          const score=row.querySelector('em');
          if (score.hidden===control) score.hidden=!control;
          writeText(score,control ? (run?.battle.score[key] ?? 0)+' 分' : '');
          writeText(row.lastElementChild,`HP ${team.hp}/${team.total}`);
          const percent=(team.total ? team.hp/team.total*100 : 0)+'%';
          const bar=node.lastElementChild;
          if (bar.style.getPropertyValue('--hp')!==percent) bar.style.setProperty('--hp',percent);
        }
      }
      const win=run?.battle.winner;
      put('sbRound',win ? win==='draw'?'平局':TEAMS[win]+'获胜' :
        !run ? '布阵阶段' : run.battle.round ? `第 ${run.battle.round} 回合` : '开战前');
      const rule=layout.blast==='all'?'爆炸含友军':'爆炸仅敌军';
      put('sbGoal',layout.blast ? (control?'争夺':'歼灭')+' · '+rule : control ? '争夺据点 · 6 分' : '歼灭战 · 40 回合');
    }
    function renderText(range,focus,patch) {
      if (!patch) {
        const terrain=['路障 '+(layout.walls.join(' ') || '无'),'掩体 '+(layout.cover.join(' ') || '无')];
        if (layout.mode==='control') terrain.push('据点 '+game.beacons.join(' '));
        if (!run && layout.rules.pulpHp) terrain.push('开战后生命翻倍');
        put('sbTerrain',terrain.join('　'));
      }
      const body=$('sbRows');
      // 每次只改变化的字段，保留表内键盘焦点和滚动位置。
      const rows=units();
      if (!rows.length) body.innerHTML='<tr><td colspan="8">空白场地。请选择单位，输入坐标后部署。</td></tr>';
      else {
        if (body.rows[0]?.cells.length===1) body.replaceChildren();
        while (body.rows.length>rows.length) body.deleteRow(-1);
        rows.forEach((u,i)=>{
          if (patch && patch.actor!==i && patch.victim!==i) return;
          const row=body.rows[i] || body.insertRow();
          if (!row.cells.length) {
            row.insertCell().innerHTML=`<button data-unit="${i}"></button>`;
            for (let n=1;n<8;n++) row.insertCell();
          }
          const button=row.cells[0].firstElementChild;
          const cls=u.team+(alive(u)?'':' sb-fallen');
          if (row.className!==cls) row.className=cls;
          if (row.getAttribute('aria-selected')!==String(focus===i)) row.setAttribute('aria-selected',String(focus===i));
          if (button.textContent!==caption(i)) button.textContent=caption(i);
          if (button.title!==u.weapon.name) button.title=u.weapon.name;
          const ammo=run ? u.ammo : Arena.ammoCapacity(u.weapon.ammo);
          const values=[u.cell,`${hp(u)}/${u.maxHp}`,ammo ?? '—',u.range,u.stride,game.stances[u.stance],status(u)];
          values.forEach((value,n)=>{
            const td=row.cells[n+1];
            if (td.textContent!==String(value)) td.textContent=value;
          });
        });
      }
      const actor=units()[focus];
      const foes=actor ? units().filter(u=>alive(u) && (actor.insane || u.team!==actor.team) && range.fire.includes(u.cell)) : [];
      put('sbRanges',actor && alive(actor) ?
        `${labels[focus]} · 可达 ${range.walk.join(' ') || '无'}　射界内目标 ${foes.map(u=>u.cell).join(' ') || '无'}` : '');
    }
    function renderField(event,patch) {
      const focus=playing ? -1 : selected;
      const last=run?.events.at(-1);
      const range=focus<0 ? {walk:[],fire:[]} : game.preview(layout,focus,units());
      const graph=view==='graph';
      if (graph) {
        const previous=patch && run.events.at(-2);
        // 单步刚开过炮时保留真实命中点，等玩家重新瞄准才覆盖。
        map.paint({layout,units:units(),labels,selected:focus,range,last,describe,previous,
          aim:last?.blast && !aiming ? null : aim});
        if (event) map.effect(event,units(),speed());
      } else renderText(range,focus,patch);
      if (run) {
        $('sbNow').textContent=last ? `#${last.step}  ${eventText(last,true)}` : aim ?
          (graph?'金框为落点，红纹为友军风险。':'请核对落点和波及名单。')+'点「下令」确认。' :
          mission?.readOnly?'战局回顾 · 播放或单步查看，不影响守港进度。':'已回到起点，可以下达指令或播放。';
      } else if (focus>=0 && tool!=='copy') {
        $('sbNow').textContent=graph ? '青色点为可达位置，浅金为射程。点空格移动，点单位更换选择。' :
          '输入空格坐标来移动当前单位，或选择其他单位。';
      } else if (layout.scene==='salvo' && layout.blast && tool==='select') {
        put('sbNow','炮火封锁 · 点「先下令」预览爆炸范围，试试让榴弹兵避开前线友军。');
      } else {
        const hint=tool==='add' ? TEAMS[side]+' · '+cardTitle(pieceByKey.get(piece))+'　' : '';
        $('sbNow').textContent=hint+(graph ? brushes[tool] : tool==='select' ? '选择单位查看属性，或输入坐标后按回车。' :
          tool==='copy' ? '输入空格坐标放入副本。' : '输入 A1–O9 的坐标后按回车，可连续操作。');
      }
    }
    function resetPickerScroll() {
      $('sbPanel').scrollTop=0;
      $('sbPalette').scrollTop=0;
    }
    // 所有卡名都可搜索和键盘聚焦。仅为可见按钮创建图层，留白尺寸由 CSS 保持。
    let portraits, pressedCard;
    function clearPalette() {
      portraits?.disconnect();
      portraits=pressedCard=null;
      paletteView='';
      $('sbPalette').replaceChildren();
    }
    function renderPalette() {
      clearPalette();
      paletteScene=layout.scene;
      paletteView=view;
      const list=$('sbPalette');
      picker.render(pieces,layout.scene,u=>{
        const {range,stride}=game.stats(u);
        const stats=`射 ${range} · 步 ${stride}`;
        const name=escapeHtml(cardTitle(u));
        const title=[u.name,u.weapon.name,u.weapon.damage,'生命 '+u.maxHp,'敏捷 '+u.dex,'护甲 '+u.armor,'技能 '+u.skill+'%'].join(' · ');
        return `<button data-piece="${u.key}" aria-pressed="false" title="${escapeHtml(title)}" aria-label="${name} ${stats}"><b data-stats="${stats}">${name}</b></button>`;
      });
      if (view!=='graph') return;
      function reveal(button) {
        const u=pieceByKey.get(button.dataset.piece);
        button.insertAdjacentHTML('afterbegin',`<span class="portrait">${portraitArt(u.icon)}</span>`);
      }
      if (!window.IntersectionObserver) {
        list.querySelectorAll('[data-piece]').forEach(reveal);
        return;
      }
      portraits=new IntersectionObserver(entries=>{
        for (const {target,isIntersecting} of entries) {
          if (!target.isConnected) continue;
          const picture=target.querySelector('.portrait');
          if (!isIntersecting) picture?.remove();
          else if (!picture) reveal(target);
        }
      });
      for (const button of list.children) if (button.dataset.piece) portraits.observe(button);
    }
    function equipment(weapon) {
      const r=game.radius(weapon);
      if (!r) return `${weapon.name} · 伤害 ${weapon.damage}`;
      const spec=Arena.damageSpec(weapon,'near');
      const direct=spec.isRangedTier?'直击随距离变化':'直击 '+spec.expr;
      const rule=layout.blast?'爆炸 '+r+' 格':'单体，可在「规则」启用范围爆炸';
      return `${weapon.name} · ${direct} · ${rule} · 原表 ${weapon.damage}`;
    }
    function renderEditor() {
      $('sbScene').value=layout.scene;
      $('sbMode').value=layout.mode;
      $('sbUndo').disabled=!before.length;
      $('sbRedo').disabled=!after.length;
      $('sbCount').textContent=`${layout.units.length} / ${Arena.MAX_UNITS}`;
      const tags=rulesText();
      $('sbBlast').value=layout.blast ?? 'off';
      $('sbRules').classList.toggle('accent',!!tags.length);
      $('sbRules').title=tags.join(' · ') || '标准规则';
      on('[data-rule]',el=>{
        const value=layout.rules[el.dataset.rule];
        if (el.type==='checkbox') el.checked=value;
        else el.value=value;
      });
      if (paletteView!==view || paletteScene!==layout.scene) {
        if (paletteScene!==layout.scene) resetPickerScroll();
        renderPalette();
      }
      const list=$('sbPalette');
      list.className='custom-scroll '+side;
      const currentButton=tool==='add' ? list.querySelector(`[data-piece="${piece}"]`) : null;
      if (pressedCard!==currentButton) {
        if (pressedCard) pressed(pressedCard,false);
        if (currentButton) pressed(currentButton,true);
        pressedCard=currentButton;
      }
      on('[data-tool]',b=>pressed(b,b.dataset.tool===tool));
      on('[data-side]',b=>pressed(b,b.dataset.side===side));
      const u=layout.units[selected];
      $('sbInspector').hidden=!u;
      $('sbDeploy').hidden=!!u;
      const current=pieceByKey.get(piece);
      put('sbRosterTip',tool==='add' ? TEAMS[side]+' · '+equipment(current.weapon) :
        '射为最远攻击格数，步为每回合可走格数。');
      if (u && inspector!==u) {
        $('sbUnitTitle').className=u.team;
        $('sbUnitTitle').textContent=`${TEAMS[u.team]} ${labels[selected]} · ${u.cell}`;
        put('sbEquipment',equipment(u.weapon));
        for (const [id,key] of Object.entries(fields)) $(id).value=u[key] ?? '';
      }
      inspector=u;
    }
    let aim=null,aiming=false;
    function showAim(actor) {
      if (!layout.blast || playing || actor.insane || $('sbOrder').value!=='focus') return;
      aim=game.footprint(layout,units(),actor.slot,Number($('sbTarget').value));
      if (!aim) return;
      const allies=aim.hits.filter(h=>h.friendly);
      const box=$('sbAim');
      box.hidden=false;
      box.classList.toggle('risk',allies.length>0);
      const band=game.band(game.distance(actor.cell,aim.center));
      const dice=Arena.damageSpec(actor.weapon,band).expr;
      put('sbAimCell',(run.events.at(-1)?.blast && !aiming?'预判 ':'')+`${aim.center} · ${dice} · 爆炸 ${aim.radius} 格`);
      put('sbAimCount','波及敌军 '+(aim.hits.length-allies.length)+' · 友军 '+allies.length);
      put('sbAimNote',(aim.inRange?'':'当前无法直击 · ')+(allies.length?
        '误伤风险 '+allies.map(h=>labels[h.slot]+' '+h.cell).join('、'):
        aim.hits.map(h=>labels[h.slot]+' '+h.cell).join('、') || '落点周围无人'));
    }
    function renderOrders(patch) {
      const list=units();
      const live=list.filter(u=>alive(u) && (!mission || u.team==='red'));
      const actor=live.find(u=>u.slot===selected) || live[0];
      if (!actor || run.battle.winner) return;
      // 同一局内按槽位顺序排列。坐标变化时仅更新选项文本，保留集火选择。
      function populate(el,choices) {
        const previous=el.value || (el.id==='sbTarget' && actor.focus!=null ? String(actor.focus) : '');
        choices.forEach((u,i)=>{
          const value=String(u.slot);
          const label=`${caption(u.slot)} · ${u.cell}`;
          while (el.options[i] && Number(el.options[i].value)<u.slot) el.remove(i);
          const option=el.options[i];
          if (option?.value!==value) el.add(new Option(label,value),i);
          else if (option.textContent!==label) option.textContent=label;
        });
        if (el.length>choices.length) el.length=choices.length;
        if (el.value!==previous && choices.some(u=>String(u.slot)===previous)) el.value=previous;
      }
      if (!patch || patch.path) {
        populate($('sbActor'),live);
        if ($('sbActor').value!==String(actor.slot)) $('sbActor').value=actor.slot;
        populate($('sbTarget'),list.filter(u=>alive(u) && u.team!==actor.team));
      }
      const detail=[`HP ${actor.hp}/${actor.maxHp}`,`甲 ${actor.armor}`,`技能 ${actor.skill}%`];
      if (actor.ammo!=null) detail.push(`弹 ${actor.ammo}/${actor.maxAmmo}`);
      if (actor.san!=null) detail.push(`SAN ${actor.san}`);
      detail.push(game.stances[actor.stance],`射 ${actor.range} 步 ${actor.stride}`,status(actor));
      if (layout.blast) {
        const r=game.radius(actor.weapon);
        if (r) detail.push('爆炸 '+r+' 格');
      }
      put('sbActorInfo',detail.join(' · '));
      const order=$('sbOrder').value;
      show('sbOrderCell',order==='move');
      show('sbTarget',order==='focus');
      show('sbOrderStance',order==='stance');
      put('sbOrderCount',playing?'选择单位暂停':`指令 ${run.orderCount}`+(mission?'/'+mission.orderLimit:''));
      if (mission) $('sbIssue').disabled=run.orderCount>=mission.orderLimit;
      show('sbBranch',run.limit!==step());
      showAim(actor);
    }
    function blastReport() {
      const stats=layout.blast && game.blastStats(run.events);
      show('sbBlasts',!!stats?.count);
      if (!stats?.count) return;
      const {peak}=stats;
      put('sbBlastTotals',fireReport(stats));
      const b=$('sbBlastPeak');
      b.hidden=!peak;
      if (peak) {
        b.dataset.seek=peak.step;
        b.textContent=`回看 #${peak.step} · 波及 ${peak.hits} 人`;
      }
    }
    function renderInitiative() {
      const visible=!!layout.blast && !playing && !run.battle.winner;
      show('sbUpcoming',visible);
      if (!visible) return;
      const {round,units}=run.battle.upcoming();
      const next=units.slice(0,5);
      const key=round+'-'+next.map(u=>u.slot).join('-');
      const node=$('sbUpcoming');
      if (node.dataset.order===key) return;
      node.dataset.order=key;
      node.innerHTML=`<span>第 ${round} 回合 · 先攻</span><div>${next.map((u,i)=>{
        const label=escapeHtml(caption(u.slot));
        return `<button class="${u.team}" data-unit="${u.slot}" title="${label} · 敏捷 ${u.dex}"
          aria-label="${i?'':'接下来 ' }${label}">${i?labels[u.slot]:label}</button>`;
      }).join('')}${units.length>next.length?`<small>+${units.length-next.length}</small>`:''}</div>`;
    }
    function renderHistory(patch) {
      const gameState=run.battle;
      const done=!!gameState.winner;
      if (layout.blast) renderInitiative();
      show('sbReport',done);
      show('sbCommand',!done && !mission?.readOnly);
      if (done) {
        $('sbResult').textContent=verdict();
        blastReport();
        $('sbStats').innerHTML=units().map((u,i)=>`<button class="${u.team}" data-unit="${i}" title="${escapeHtml(caption(i))} · 命中 ${u.hits}/${u.checks} · HP ${u.hp}/${u.maxHp}">
          <b>${escapeHtml(caption(i))}</b><small>伤害 ${u.totalDamageDealt} · 击倒 ${u.kills}</small></button>`).join('');
      } else if (!mission?.readOnly) renderOrders(patch);
      const log=$('sbLog');
      const last=run.events.at(-1);
      if (lastRow===last && last) return;
      // 顺播只格式化新增记录。倒带与导入时从游标往前取，连同同一步的命令最多 40 条。
      const append=lastRow && lastRow===run.events.at(-2);
      let cmd=run.orderCount;
      const rows=[];
      function add(at,slot,text,order=false) {
        rows.push(`<li><button class="${layout.units[slot].team} ${order?'sb-cmd':''}" data-seek="${at}"${liveField()?' disabled':''}>
          <b>${order?'指令':'#'+at}</b> ${escapeHtml(text)}</button></li>`);
      }
      for (let i=step();i>=0 && rows.length<40;i--) {
        while (cmd && run.orders[cmd-1].step===i && rows.length<40) {
          const o=run.orders[--cmd];
          add(i,o.slot,orderText(o),true);
        }
        if (i && rows.length<40) {
          const e=run.events[i-1];
          add(i,e.actor,eventText(e));
        }
        if (append) break;
      }
      if (append) {
        log.insertAdjacentHTML('afterbegin',rows.join(''));
        while (log.children.length>40) log.lastElementChild.remove();
      } else log.innerHTML=rows.join('');
      lastRow=last;
    }
    function renderPlayback() {
      const done=!!run?.battle.winner;
      const label=playing?'暂停':done?'再看一遍':step()?'继续对战':mission?.readOnly?'播放回顾':'开始对战';
      const button=$('sbRun');
      if (button.dataset.label!==label) {
        button.innerHTML=icon(playing?'pause':done?'reset':'play')+label;
        button.dataset.label=label;
      }
      pressed(button,playing);
      if ($('sbStep').disabled!==done) $('sbFinish').disabled=$('sbStep').disabled=done;
      put('sbStepCount',step());
      const locked=!!liveField();
      if ($('sbBack').disabled!==(!step() || locked)) $('sbBack').disabled=!step() || locked;
      if (mission) {
        $('sbSeek').disabled=locked;
        dialog.classList.toggle('sb-live',locked);
        const status=mission.settled?'已结算':mission.readOnly?'回顾':step() || run.orderCount ?
          (mission.temporary?'仅本页保留':'自动保存'):'下令或行动后锁定';
        put('sbDuty',mission.title+' · '+status);
        if(mission.objective) put('sbObjective',mission.objective(run.battle));
        put('sbReturn',mission.settled?'返回结算':mission.readOnly?'结束回顾':'回营');
      }
      if (run) {
        if ($('sbSeek').max!==String(run.limit)) $('sbSeek').max=run.limit;
        $('sbSeek').value=step();
        put('sbSeekValue',`${step()} / ${run.limit}`);
      }
    }
    function renderControls() {
      dialog.classList.toggle('sb-salvo',!!(run && layout.blast));
      const tools=run ? $('sbTimeline') : $('sbBrush');
      if ($('sbZoom').parentNode!==tools) tools.append($('sbZoom'));
      $('sbMapbar').hidden=$('sbBrush').hidden=!!run;
      show('sbSalvo',hasSalvo && !run && layout.scene==='quay' && selected<0 && tool==='select');
      $('sbTimeline').hidden=$('sbHistory').hidden=!run;
      $('sbRuleset').hidden=!!run || $('sbRules').getAttribute('aria-expanded')!=='true';
      if (run) $('sbDeploy').hidden=$('sbInspector').hidden=true;
      else $('sbCommand').hidden=$('sbReport').hidden=$('sbUpcoming').hidden=true;
      $('sbRedTactic').value=layout.tactics.red;
      $('sbBlueTactic').value=layout.tactics.blue;
      $('sbSeed').disabled=$('sbRandom').disabled=$('sbRedTactic').disabled=$('sbBlueTactic').disabled=!!run;
      $('sbSeed').value=seedDraft;
    }
    function render(event=null) {
      if (aim) { aim=null; show('sbAim',false); }
      if (!event || $('sbTimeline').hidden) renderControls();
      // 连续行动通常只改动出手者和受伤者。减员会影响集火，
      // 回放中的指令可改动其他单位，选中时还要重算射界，这些情况均完整核对。
      const patch=event && lastRow && lastRow===run.events.at(-2) && selected<0 &&
        !event.killed && !event.blast && !lastRow.blast && run.orders[run.orderCount-1]?.step!==event.step ? event : null;
      renderScore(patch);
      if (run) renderHistory(patch);
      else renderEditor();
      renderPlayback();
      renderField(event,patch);
    }

    function chooseTool(next) {
      tool=next;
      if (tool!=='copy') selected=-1;
      render();
    }
    function stopSample() {
      clearTimeout(sampleTimer);
      sample=null;
      $('sbOdds').hidden=true;
      $('sbOdds').replaceChildren();
      $('sbSample').setAttribute('aria-expanded','false');
      $('sbSample').querySelector('span').textContent='试算百局';
    }
    function toggleSample() {
      if (!$('sbOdds').hidden) { stopSample(); return; }
      applySeed();
      sample=game.analysis(layout);
      const odds=$('sbOdds');
      odds.hidden=false;
      $('sbSample').setAttribute('aria-expanded','true');
      $('sbSample').querySelector('span').textContent='取消试算';
      // 每批结束后让浏览器处理输入与绘制，切换视图不会重新取种子。
      function batch() {
        if (!dialog.open || !sample) return;
        const r=sample.results;
        const until=performance.now()+8;
        do { sample.next(); } while (r.total<100 && performance.now()<until);
        if (r.total<100) {
          odds.textContent=`自动对战 ${r.total} / 100 局…`;
          sampleTimer=setTimeout(()=>attempt(batch),8);
          return;
        }
        $('sbSample').querySelector('span').textContent='收起试算';
        const buttons=['red','blue','draw'].filter(t=>r[t]).map(t=>{
          const name=t==='draw'?'平局':t==='red'?'红胜':'蓝胜';
          return `<button class="btn ${t}" data-example="${t}" title="载入种子 ${r.examples[t]} 的回放">${name} ${r[t]}%</button>`;
        });
        odds.innerHTML=`<span>100 局 · 场均 ${(r.rounds/r.total).toFixed(1)} 回合 · 点击胜率回看样本</span>${buttons.join('')}`;
      }
      batch();
    }
    function loadExample(team) {
      const seed=sample?.results.examples[team];
      if (seed==null || run) return;
      changeLayout({...layout,seed});
      prepareRun();
      run.finish();
      rewind(0);
      toast(`已载入种子 ${seed}，可继续播放或单步查看。`);
    }
    function changeLayout(next,selection=-1,replaceSeed=false) {
      if (run) return;
      stopSample();
      revision++;
      before.push({layout,seedDraft});
      if (before.length>64) before.shift();
      after.length=0;
      if (replaceSeed || layout.seed!==next.seed) seedDraft=String(next.seed);
      layout=next;
      selected=selection;
      if (tool==='copy') tool='select';
      render();
    }
    function restore(from,to) {
      if (!from.length || run) return;
      stopSample();
      revision++;
      to.push({layout,seedDraft});
      ({layout,seedDraft}=from.pop());
      chooseTool('select');
    }
    function editUnit() {
      const changes={};
      for (const [id,key] of Object.entries(fields)) {
        const el=$(id);
        changes[key]=el.type==='number' ? el.value===''?undefined:el.valueAsNumber : el.value;
      }
      changeLayout(game.edit(layout,{type:'set',slot:selected,changes}),selected);
      toast('单位已更新。');
    }
    function chooseUnit(slot) {
      if (!run) {
        selected=slot;
        tool='select';
      } else {
        pause();
        const u=units()[slot];
        if (!u || !alive(u)) { toast(caption(slot)+' 已倒下。'); return; }
        aiming=true;
        if (liveField() && u.team==='blue') {
          selected=Number($('sbActor').value);
          $('sbOrder').value='focus';
        }
        if (!mission?.readOnly && !run.battle.winner && $('sbOrder').value==='focus' && selected>=0 && u.team!==units()[selected].team) {
          $('sbTarget').value=slot;
          render();
          toast('集火目标已选，点击「下令」确认。');
          return;
        }
        selected=slot;
        $('sbOrderStance').value=u.stance;
      }
      render();
    }
    function useCell(cell) {
      game.index(cell);
      const slot=units().findIndex(u=>alive(u) && u.cell===cell);
      if (run) {
        if (slot>=0) return chooseUnit(slot);
        if (run.battle.winner || mission?.readOnly) return;
        pause();
        selected=Number($('sbActor').value);
        $('sbOrder').value='move';
        $('sbOrderCell').value=cell;
        render();
        toast(`${labels[selected]} 前往 ${cell}，点击「下令」确认。`);
      } else if (tool==='select' || (tool==='add' && slot>=0)) {
        if (slot>=0) return chooseUnit(slot);
        if (selected<0) { toast(describe(cell)+' · 请选择单位或布阵工具。'); return; }
        changeLayout(game.edit(layout,{type:'move',slot:selected,cell}),selected);
      } else if (tool==='copy') {
        changeLayout(game.edit(layout,{type:'copy',slot:selected,cell}),layout.units.length);
      } else {
        const next=game.edit(layout,{type:tool,key:piece,team:side,cell});
        changeLayout(next);
      }
    }
    function pause() {
      clearTimeout(timer);
      if (!playing) return;
      playing=false;
      if (dialog.open && run) {
        renderPlayback();
        renderInitiative();
        if (!run.battle.winner && !mission?.readOnly) renderOrders();
      }
    }
    function schedule() {
      clearTimeout(timer);
      if (playing && dialog.open) timer=setTimeout(()=>attempt(tick),850/speed());
    }
    function tick() {
      if (!run || !dialog.open) return;
      revision++;
      aiming=false;
      const event=run.next();
      saveField();
      if (run.battle.winner) pause();
      if (selected>=0 && !alive(units()[selected])) selected=-1;
      render(event);
      if (view==='graph' && speed()<=2 && event) {
        if (run.battle.winner) playSfx('victory');
        else if (event.kind==='attack') playSfx(event.grade==='malfunction'?'jam':units()[event.actor].kind,event.spent);
        else if (event.kind==='reload') playSfx('reload');
      }
      schedule();
    }
    function prepareRun() {
      if (run) return;
      stopSample();
      applySeed();
      run=game.start(layout);
      selected=-1;
      inspector=null;
      lastRow=null;
      clearPalette();
      $('sbTarget').replaceChildren();
      $('sbOrder').value='move';
      $('sbOrderCell').value='';
      $('sbPanel').scrollTop=0;
      $('sbLocation').textContent='';
    }
    function play() {
      if (playing) { pause(); render(); return; }
      prepareRun();
      if (run.battle.winner) { run.seek(0); lastRow=null; }
      if (view==='graph' && state.soundEnabled && speed()<=2) ensureAudio();
      playing=true;
      tick();
    }
    function rewind(n) {
      if (liveField()) return;
      pause();
      aiming=false;
      run.seek(n);
      revision++;
      selected=-1;
      lastRow=null;
      render();
    }
    function issue() {
      pause();
      if (mission && (mission.readOnly || run.orderCount>=mission.orderLimit)) return;
      const action={slot:Number($('sbActor').value),type:$('sbOrder').value,
        cell:normalize($('sbOrderCell').value),target:Number($('sbTarget').value),stance:$('sbOrderStance').value};
      if (mission && units()[action.slot]?.team!=='red') return;
      const order=run.issue(action);
      saveField();
      revision++;
      lastRow=null;
      selected=order.slot;
      render();
      toast('已下令 · '+orderText(order));
    }
    function reset() {
      pause();
      $('sbUpcoming').removeAttribute('data-order');
      revision++;
      run=null;
      lastRow=null;
      $('sbLog').replaceChildren();
      $('sbStats').replaceChildren();
      $('sbPanel').scrollTop=0;
      chooseTool('select');
    }
    function setPending(file) {
      pending=file;
      $('sbConfirm').hidden=!file;
      dialog.querySelector('.sb-main').inert=!!file;
      dialog.querySelector('.sb-footer').inert=!!file;
      if (!file) return;
      const info=file.layout;
      $('sbImportInfo').textContent=`${sceneName(info)} · ${info.units.length} 个单位 · 种子 ${info.seed} · 行动 ${file.run?.battle.steps ?? 0}。载入会替换本页沙盒。`;
      dialog.scrollTop=0;
      $('sbCancelImport').focus({preventScroll:true});
    }
    async function loadFile(file) {
      if (mission || !file) return;
      stopSample();
      pause();
      setPending(null);
      const request=++revision;
      try {
        const data=await readFile(file);
        if (!dialog.open || revision!==request) return;
        setPending(game.open(data));
      } catch (error) {
        if (dialog.open && revision===request) toast(error.message,true);
      }
    }
    function accept() {
      if (!pending) return;
      revision++;
      ({layout,run}=pending);
      $('sbTarget').replaceChildren();
      $('sbUpcoming').hidden=true;
      $('sbUpcoming').removeAttribute('data-order');
      aiming=false;
      if (run) clearPalette();
      setPending(null);
      seedDraft=String(layout.seed);
      before.length=after.length=0;
      lastRow=null;
      inspector=null;
      $('sbOrderCell').value='';
      $('sbOrder').value='move';
      $('sbPanel').scrollTop=0;
      chooseTool('select');
      toast('沙盒存档已载入。');
    }
    function route(hash) {
      if (location.hash===hash) return;
      try { history.replaceState(history.state,'',location.pathname+location.search+hash); }
      catch { /* 某些本地文件浏览器不允许改写地址，仍可用按钮切换。 */ }
    }
    function setView(next) {
      view=next;
      dialog.dataset.view=view;
      const graph=view==='graph';
      $('sbGraphic').hidden=!graph;
      $('sbText').hidden=graph;
      pressed($('sbViewGraph'),graph);
      pressed($('sbViewText'),!graph);
      if (!graph) {
        releaseAudio();
        map.clear();
        drag=null;
        if (run) clearPalette();
      } else {
        if (playing && speed()<=2) ensureAudio();
        $('sbRows').replaceChildren();
        $('sbLocation').textContent='';
      }
      render();
      if (!mission) route(graph?'#sandbox':'#sandbox-text');
    }
    function help(open) {
      if (open) { pause(); dialog.scrollTop=0; }
      $('sbManual').hidden=!open;
      $('sbHelp').setAttribute('aria-expanded',String(open));
    }
    function handle(button) {
      const {id,dataset:d}=button;
      if (d.tool) return chooseTool(d.tool);
      if (d.side) {
        side=d.side;
        return chooseTool($('sbPalette').querySelector(`[data-piece="${piece}"]`) ? 'add' : 'select');
      }
      if (d.piece) { piece=d.piece; return chooseTool('add'); }
      if (d.example) return loadExample(d.example);
      if (d.unit!=null) return chooseUnit(Number(d.unit));
      if (d.cell) return useCell(d.cell);
      if (d.seek!=null) return rewind(Number(d.seek));
      switch(id) {
        case 'sbViewGraph': setView('graph'); break;
        case 'sbViewText': setView('text'); break;
        case 'sbReturn':
        case 'sbClose': dialog.close(); break;
        case 'sbHelp': help($('sbManual').hidden); break;
        case 'sbHideHelp': help(false); break;
        case 'sbSound':
          setSound(!state.soundEnabled);
          if (state.soundEnabled) ensureAudio();
          break;
        case 'sbAdopt':
          tool='select';
          changeLayout(game.adopt(getSetup()),-1,true);
          toast('已带入主战场的起始阵容、选敌策略和规则，可撤销。');
          break;
        case 'sbRules':
          button.setAttribute('aria-expanded',String($('sbRuleset').hidden));
          $('sbRuleset').hidden=!$('sbRuleset').hidden;
          break;
        case 'sbZoom': {
          const zoomed=$('sbGraphic').classList.toggle('sb-zoomed');
          pressed(button,zoomed);
          button.querySelector('span').textContent=zoomed?'还原':'放大';
          break;
        }
        case 'sbUndo': restore(before,after); break;
        case 'sbRedo': restore(after,before); break;
        case 'sbCopy': chooseTool('copy'); break;
        case 'sbRemove': changeLayout(game.edit(layout,{type:'remove',slot:selected})); break;
        case 'sbDeselect': chooseTool('select'); break;
        case 'sbRandom': stopSample(); seedDraft=$('sbSeed').value=String(randomSeed()); revision++; break;
        case 'sbSalvo':
          changeLayout(game.make('salvo'),-1,true);
          break;
        case 'sbPrepare':
          prepareRun();
          if (layout.blast && game.radius(units()[0].weapon)) {
            selected=0;
            $('sbOrder').value='focus';
          }
          render();
          break;
        case 'sbSuggest': {
          const target=game.suggest(layout,units(),Number($('sbActor').value));
          if (target==null) { toast('当前射界内没有可直接攻击的敌人。'); break; }
          $('sbTarget').value=target;
          aiming=true;
          render();
          break;
        }
        case 'sbSample': toggleSample(); break;
        case 'sbStep': pause(); prepareRun(); tick(); break;
        case 'sbRun': play(); break;
        case 'sbBack': rewind(step()-1); break;
        case 'sbFinish':
          pause(); prepareRun(); run.finish(); saveField(); revision++; selected=-1; render();
          break;
        case 'sbReset': if (!mission) reset(); break;
        case 'sbIssue': issue(); break;
        case 'sbExport':
          if (liveField()) break;
          applySeed();
          download(`沙盒-${layout.seed}.json`,JSON.stringify(game.pack(layout,run),null,2),'application/json');
          break;
        case 'sbDownloadLog': exportLog(); break;
        case 'sbImport': pause(); $('sbFile').click(); break;
        case 'sbAcceptImport': accept(); break;
        case 'sbCancelImport': setPending(null); break;
      }
    }
    function change(el) {
      if (el.dataset.rule) {
        const value=el.type==='checkbox' ? el.checked : Number(el.value);
        changeLayout(game.read({...layout,rules:{...layout.rules,[el.dataset.rule]:value}}),selected);
      } else if (el.id==='sbBlast') {
        const blast=el.value==='off'?undefined:el.value;
        inspector=null;
        changeLayout(game.read({...layout,version:blast?2:1,blast}),selected);
      } else if (el.id==='sbScene') {
        tool='select';
        changeLayout(game.make(el.value,layout.seed));
      } else if (el.id==='sbMode') {
        try { changeLayout(game.read({...layout,mode:el.value}),selected); }
        catch (error) { el.value=layout.mode; throw error; }
      } else if (el.id==='sbRedTactic' || el.id==='sbBlueTactic') {
        const key=el.id==='sbRedTactic'?'red':'blue';
        changeLayout(game.read({...layout,tactics:{...layout.tactics,[key]:el.value}}),selected);
      } else if (el.id==='sbFile') {
        const file=el.files[0];
        el.value='';
        loadFile(file);
      } else if (el.id==='sbActor' || el.id==='sbOrder' || el.id==='sbTarget') {
        aiming=true;
        selected=Number($('sbActor').value);
        pause();
        $('sbOrderStance').value=units()[selected].stance;
        render();
      } else if (el.id==='sbSpeed') {
        if (speed()>2) releaseAudio();
        schedule();
      }
      else if (el.id==='sbSeek') rewind(el.valueAsNumber);
    }

    // 桌面可拖动已有单位。触屏保留点选和滚动，也可用方向键及回车。
    let suppressClick=false;
    function point(cell) {
      if (!cell) return;
      const old=dialog.querySelector('[data-cell][tabindex="0"]');
      if (old) old.tabIndex=-1;
      cell.tabIndex=0;
    }
    function cancelDrag() {
      drag?.over?.classList.remove('sb-drop');
      drag=null;
    }
    dialog.addEventListener('pointerdown',e=>{
      suppressClick=false;
      const cell=e.target.closest('[data-cell]');
      if (playing && e.target.closest('#sbCommand,#sbSeek')) pause();
      if (!cell) return;
      point(cell);
      if (run || tool!=='select' || e.pointerType!=='mouse' || e.button!==0) return;
      const slot=layout.units.findIndex(u=>u.cell===cell.dataset.cell);
      if (slot>=0) drag={slot,x:e.clientX,y:e.clientY};
    });
    dialog.addEventListener('pointermove',e=>{
      if (!drag) return;
      if (!e.buttons) { cancelDrag(); return; }
      if (!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5) return;
      if (!drag.moved) dialog.setPointerCapture(e.pointerId);
      drag.moved=true;
      const cell=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-cell]');
      if (cell===drag.over) return;
      drag.over?.classList.remove('sb-drop');
      drag.over=cell;
      cell?.classList.add('sb-drop');
    });
    dialog.addEventListener('pointerup',()=>{
      if (!drag) return;
      const {slot,moved,over}=drag;
      cancelDrag();
      if (!moved) return;
      suppressClick=true;
      if (over && !run) attempt(()=>changeLayout(game.edit(layout,{type:'move',slot,cell:over.dataset.cell}),slot));
    });
    dialog.addEventListener('pointercancel',cancelDrag);
    dialog.addEventListener('focusin',e=>{
      if (playing && e.target.closest('#sbCommand,#sbSeek')) pause();
    });
    dialog.addEventListener('pointerover',e=>{
      const c=e.target.closest('[data-cell]')?.dataset.cell;
      if (c) $('sbLocation').textContent=c;
    });
    dialog.addEventListener('keydown',e=>{
      const c=e.target.closest('[data-cell]')?.dataset.cell;
      if (c && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const n=game.index(c);
        const col=n%game.width, row=Math.floor(n/game.width);
        const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft');
        const dy=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp');
        if (col+dx<0 || col+dx>=game.width || row+dy<0 || row+dy>=game.height) return;
        const next=game.coord(n+dx+dy*game.width);
        const cell=dialog.querySelector(`[data-cell="${next}"]`);
        point(cell);
        cell.focus();
        $('sbLocation').textContent=next;
      } else if (e.key==='Enter' && e.target.id==='sbOrderCell') {
        e.preventDefault();
        if (e.isComposing || e.keyCode===229) return;
        attempt(issue);
      } else if (e.key===' ' && !e.isComposing && e.keyCode!==229 && !e.ctrlKey && !e.metaKey && !e.altKey
          && !e.target.closest('input,select,textarea,button,a,[role="button"]')) {
        e.preventDefault();
        attempt(()=>{ if (!$('sbRun').disabled) play(); });
      } else if (!run && (e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='z' && !e.target.matches('input,select,textarea')) {
        e.preventDefault();
        if (e.shiftKey) restore(after,before);
        else restore(before,after);
      }
    });
    dialog.addEventListener('click',e=>{
      const button=e.target.closest('button');
      if (!button || button.disabled || !dialog.open || (suppressClick && e.detail)) return;
      toast('');
      attempt(()=>handle(button));
    });
    dialog.addEventListener('submit',e=>{
      e.preventDefault();
      toast('');
      attempt(()=>{
        if (e.target.id==='sbInspector') editUnit();
        else if (e.target.id==='sbCellForm') {
          useCell(normalize($('sbCell').value));
          $('sbCell').select();
        }
      });
    });
    dialog.addEventListener('change',e=>attempt(()=>change(e.target)));
    dialog.addEventListener('input',e=>{
      if (e.target.id==='sbSeed') { stopSample(); seedDraft=e.target.value; revision++; }
      if (e.target.id==='sbSeek') {
        if (playing) {
          const value=e.target.value;
          pause();
          e.target.value=value;
        }
        $('sbSeekValue').textContent=`${e.target.value} / ${run.limit}`;
      }
    });
    motion.addEventListener?.('change',()=>{ if (motion.matches) map?.stopEffects(); });
    document.addEventListener('visibilitychange',()=>{
      if (document.hidden) map?.stopEffects();
      if (document.hidden && dialog.open && playing) pause();
      if (document.hidden && dialog.open && sample && sample.results.total<100) stopSample();
    });
    window.addEventListener('pagehide',()=>{ if (dialog.open) pause(); });
    dialog.addEventListener('cancel',e=>{
      if (pending) { e.preventDefault(); setPending(null); }
      else if (!$('sbManual').hidden) { e.preventDefault(); help(false); }
    });
    function unmount() {
      revision++;
      pause();
      stopSample();
      clearTimeout(toastTimer);
      cancelDrag();
      releaseAudio();
      map.clear();
      clearPalette();
      map=pending=lastRow=inspector=picker=aim=null;
      aiming=false;
      dialog.replaceChildren();
      document.documentElement.classList.remove('sb-front');
      if (mission) {
        const {leave}=mission,mode=view;
        ({layout,run,view,selected,seedDraft}=parked);
        parked=mission=null;
        dialog.classList.remove('sb-mission','sb-live');
        leave(mode);
        return;
      }
    }
    dialog.addEventListener('close',()=>{
      if (dialog.open || !map) return;
      const field=!!mission;
      unmount();
      if (field) return;
      if (sandboxRoute()) route('');
      onClose();
    });
    function mount() {
      dialog.innerHTML = `
    <header class="dialog-head sb-header">
      <h2 id="sbTitle" tabindex="-1" autofocus><svg class="ic"><use href="#i-board"/></svg>${mission?(mission.readOnly?'战局回顾':'沙盘出击'):'沙盒对战'}<small>FIELD OPS &nbsp; / &nbsp; 15 × 9</small></h2>
      <div class="seg sb-views" role="group" aria-label="显示方式">
        <button id="sbViewGraph"><svg class="ic"><use href="#i-board"/></svg>图形</button>
        <button id="sbViewText"><svg class="ic"><use href="#i-log"/></svg>纯文字</button>
      </div>
      <div class="sb-tools">
        <button class="btn plain" id="sbHelp" aria-expanded="false" aria-controls="sbManual"><svg class="ic"><use href="#i-book"/></svg>玩法</button>
        <button class="btn plain" id="sbImport" title="打开沙盒 JSON 存档"><svg class="ic"><use href="#i-import"/></svg>导入</button>
        <input type="file" id="sbFile" accept=".json,application/json" hidden aria-label="选择沙盒存档">
        <button class="btn plain" id="sbExport" title="${mission?'下载独立沙盒副本，可在自由沙盒改写战局':'下载沙盒 JSON 存档'}"><svg class="ic"><use href="#i-box"/></svg>${mission?'存为沙盒':'导出'}</button>
        <button class="icon-btn" id="sbSound" aria-label="音效"></button>
        <button class="icon-btn" id="sbClose" title="关闭，保留本页进度" aria-label="关闭沙盒"><svg class="ic"><use href="#i-close"/></svg><span>关闭</span></button>
      </div>
    </header>
    <section class="sb-manual" id="sbManual" hidden>
      ${motion.control()}
      <div>
        ${mission?`<h3>无尽守港 · ${mission.title}</h3>
        <p>指挥红方，点己方切换队员，点敌人选择集火目标，点空格选择移动目的地。按「下令」确认。范围爆炸可能误伤友军。</p>
        <p>首条指令或行动会锁定本波，回营后可继续。战斗结束前不能倒带。战后可回看，或用「存为沙盒」下载独立副本。备份守港进度请在营地导出远征档案。</p>`:
        `<h3>自选一场战斗</h3>
        <p>直接开战，或选空白场地自行布阵。先选红蓝方和单位，再点空格，可连续部署。选中场上单位后，点空格移动。擦除时优先移走单位。最多 40 个单位。</p>`}
        <p>纯文字下输入 A1 至 O9 的坐标并按回车。图形下可用方向键移到相邻格，按回车操作。两种模式共享战局、种子与指令。</p>
      </div>
      <div>
        <h3>路障、掩体和据点</h3>
        <p>直走与斜走均为一格。路障挡路、挡射线，不能穿角。单位只挡移动。站在掩体上受到非相邻攻击时，每次命中多抵消 2 点伤害。1–3 格为近距，4–6 格为中距，7 格以上为远距。</p>
        <p>歼灭对方即可获胜。争夺模式下，每回合结束占据 H2、H5、H8 各得 1 分。达到 6 分且领先即胜。40 回合时比分高者胜，同分或歼灭战超时为平局。</p>
        <h3>范围爆炸</h3>
        <p>在「规则」选择只波及敌军或包含友军。武器伤害末尾的码数每 3 码折 1 格，向上取整，最多 3 格。直击命中且未被闪避才会爆炸。每远一格，原始伤害减半并向下取整，再扣各自护甲和掩体。路障阻挡爆炸。含友军时自己也可能受伤，双方同时全灭判平局。</p>
      </div>
      <div>
        <h3>暂停指挥与回放</h3>
        <p>稳进会寻求射击位置或占点，突进会贴近对手，固守不会主动移动，游击会边打边拉开距离。点击单位可暂停。新指令替代旧目标，移动按步幅逐轮执行。</p>
        ${mission?'':'<p>自由沙盒可以指挥双方，回看后下令将改写后续行动。关闭沙盒会在本页保留进度，刷新前请导出 JSON 存档。重新布阵会清空这局的指令和记录。</p>'}
        <p>选用爆炸武器时，暂停后选「集火」查看当前站位下的波及范围。「建议落点」在射界内先避开友军，再比较能波及的敌人数，平手时选更近的目标。点「下令」才会执行。走位或减员都可能改变实际落点。</p>
      </div>
      <button class="btn" id="sbHideHelp">收起玩法</button>
    </section>
    <section class="sb-confirm" id="sbConfirm" hidden>
      <span id="sbImportInfo"></span>
      <button id="sbAcceptImport" class="btn accent">载入存档</button><button id="sbCancelImport" class="btn">取消</button>
    </section>
    <div class="sb-main">
      <section class="sb-field" aria-label="战场">
        <div class="sb-row sb-mapbar" id="sbMapbar">
          <select id="sbScene" aria-label="选择场地" title="切换场地会更换双方阵容，可撤销"></select>
          <select id="sbMode" aria-label="胜利目标">
            <option value="eliminate">歼灭战</option><option value="control">据点争夺</option>
          </select>
          <button id="sbAdopt" class="btn" title="使用主战场的起始阵容、武器、种子、战术和规则"><svg class="ic"><use href="#i-import"/></svg>沿用阵容</button>
          <button id="sbRules" class="btn plain" aria-expanded="false"><svg class="ic"><use href="#i-sliders"/></svg>规则</button>
          <button id="sbSample" class="btn plain" aria-expanded="false" aria-controls="sbOdds" title="从当前种子连续模拟 100 局自动对战"><svg class="ic"><use href="#i-chart"/></svg><span>试算百局</span></button>
          <span class="sb-flex"></span>
          <button id="sbUndo" class="btn plain" title="撤销上一次编辑"><svg class="ic"><use href="#i-turn"/></svg>撤销</button>
          <button id="sbRedo" class="btn plain" title="恢复上一次编辑"><svg class="ic"><use href="#i-turn"/></svg>重做</button>
        </div>
        <div class="sb-row" id="sbRuleset" hidden>
          <label>红方骰<select id="sbRedDice" data-rule="redDice"></select></label>
          <label>蓝方骰<select id="sbBlueDice" data-rule="blueDice"></select></label>
          <label><input type="checkbox" data-rule="dodge">闪避</label>
          <label><input type="checkbox" data-rule="majorWoundStun">重伤休克</label>
          <label><input type="checkbox" data-rule="pulpHp">双倍生命</label>
          <label>爆炸<select id="sbBlast" aria-label="爆炸范围">
            <option value="off">单体</option><option value="enemy">仅波及敌军</option><option value="all">波及敌我</option>
          </select></label>
        </div>
        <div class="sb-row" id="sbOdds" hidden></div>
        <div class="sb-score">
          <div class="sb-team red" id="sbRed"></div>
          <div class="sb-center"><strong id="sbRound"></strong><small id="sbGoal"></small></div>
          <div class="sb-team blue" id="sbBlue"></div>
        </div>
        <div id="sbGraphic" class="custom-scroll" hidden></div>
        <div id="sbText" hidden>
          <div id="sbTerrain"></div>
          <div class="sb-table-wrap custom-scroll" tabindex="0" aria-label="战场单位列表">
            <table>
              <thead><tr><th>单位</th><th>位置</th><th>生命</th><th>弹药</th><th>射程</th><th>步幅</th><th>行动</th><th>状态</th></tr></thead>
              <tbody id="sbRows"></tbody>
            </table>
          </div>
          <p id="sbRanges"></p>
        </div>
        <div class="sb-row sb-controls" id="sbBrush">
          <div class="seg" id="sbTools" role="group" aria-label="布阵工具">
            <button data-tool="select"><svg class="ic"><use href="#i-pointer"/></svg>选择</button>
            <button data-tool="add"><svg class="ic"><use href="#i-plus"/></svg>单位</button>
            <button data-tool="wall"><svg class="ic"><use href="#i-box"/></svg>路障</button>
            <button data-tool="cover"><svg class="ic"><use href="#i-shield"/></svg>掩体</button>
            <button data-tool="erase"><svg class="ic"><use href="#i-clear"/></svg>擦除</button>
          </div>
          <button class="btn" id="sbPrepare" title="暂停在开战前，给双方下达第一条指令">先下令</button>
          <form id="sbCellForm" class="sb-row">
            <label for="sbCell">坐标</label><input id="sbCell" placeholder="B3" maxlength="12" autocomplete="off">
            <button id="sbApply" class="btn accent" type="submit">应用</button>
          </form>
          <button id="sbZoom" class="btn plain" aria-pressed="false"><svg class="ic"><use href="#i-plusglass"/></svg><span>放大</span></button>
        </div>
        <div class="sb-row sb-controls" id="sbTimeline" hidden>
          <span id="sbFieldTip">指挥红方 · 选队员，再点敌人集火或点空格移动</span>
          <button id="sbBack" class="btn" title="退回一个行动"><svg class="ic"><use href="#i-left"/></svg>上一步</button>
          <label for="sbSeek">回看</label><input type="range" id="sbSeek" min="0" max="0" value="0" step="1">
          <span id="sbSeekValue"></span><button id="sbReset" class="btn" title="保留初始布局，清除本局战斗进度"><svg class="ic"><use href="#i-reset"/></svg>重新布阵</button>
        </div>
        <div class="sb-feed"><span id="sbNow" role="status"></span>
          <button id="sbSalvo" hidden title="切换到种子 1928 的炮火封锁，支持撤销">试试炮火封锁 →</button>
          <span id="sbLocation" aria-hidden="true"></span></div>
      </section>
      <aside class="sb-side" aria-label="单位与指令">
        <div class="sb-panel custom-scroll" id="sbPanel">
          <section id="sbDeploy">
            <div class="sb-picker-head">
              <div class="sb-row sb-section-head">
                <h3>部署单位 <small id="sbCount"></small></h3>
                <div class="seg" role="group" aria-label="部署阵营">
                  <button class="red" data-side="red">红方</button><button class="blue" data-side="blue">蓝方</button>
                </div>
              </div>
              <div id="sbFilter" class="card-filter"></div>
              <p id="sbRosterTip" role="status"></p>
            </div>
            <div id="sbPalette" class="custom-scroll"></div>
          </section>
          <form id="sbInspector" hidden>
            <div class="sb-row sb-section-head"><h3 id="sbUnitTitle"></h3><button type="button" class="btn plain" id="sbDeselect">返回部署</button></div>
            <p id="sbEquipment"></p>
            <div class="sb-fields">
              <label class="sb-wide">名称<input id="sbName" maxlength="40" required></label>
              <label>生命上限<input id="sbHp" type="number" min="1" max="9999" required></label>
              <label>入场生命<input id="sbStartHp" type="number" min="1" max="9999" placeholder="满生命"></label>
              <label>护甲<input id="sbArmor" type="number" min="0" max="999" required></label>
              <label>技能 %<input id="sbSkill" type="number" min="1" max="99" required></label>
              <label>敏捷<input id="sbDex" type="number" min="1" max="999" required></label>
              <label>射程 / 格<input id="sbRange" type="number" min="1" max="14" required></label>
              <label>步幅 / 格<input id="sbStride" type="number" min="1" max="4" required></label>
              <label>行动方式<select id="sbStance"></select></label>
              <label>阵营<select id="sbTeam"><option value="red">红方</option><option value="blue">蓝方</option></select></label>
            </div>
            <div class="sb-row">
              <button type="button" class="btn" id="sbCopy">复制</button>
              <button type="button" class="btn" id="sbRemove">移除</button>
              <button type="submit" class="btn accent" id="sbSaveUnit">保存修改</button>
            </div>
          </form>
          <section id="sbCommand" hidden>
            <div class="sb-row sb-section-head"><h3>战场指挥</h3><small id="sbOrderCount"></small></div>
            <select id="sbActor" aria-label="指挥单位"></select>
            <p id="sbActorInfo"></p>
            <div class="sb-row sb-order">
              <select id="sbOrder" aria-label="指令类型">
                <option value="move">移动</option><option value="focus">集火</option>
                <option value="stance">战术</option><option value="stop">撤令</option>
              </select>
              <input id="sbOrderCell" maxlength="12" placeholder="坐标 H5" aria-label="移动至" autocomplete="off">
              <select id="sbTarget" aria-label="集火目标" hidden></select>
              <select id="sbOrderStance" aria-label="新的行动方式" hidden></select>
              <button id="sbIssue" class="btn accent">下令</button>
            </div>
            <div id="sbAim" role="status" hidden>
              <div class="sb-row"><strong id="sbAimCell"></strong>
                <button class="btn" id="sbSuggest" title="只预选当前射界内的落点，按「下令」执行">建议落点</button></div>
              <div id="sbAimCount"></div><small id="sbAimNote"></small>
            </div>
            <p id="sbBranch" hidden>回看中。下达新指令将替换之后的战斗。</p>
          </section>
          <section id="sbReport" hidden>
            <h3 id="sbResult"></h3>
            <div id="sbBlasts" hidden><span id="sbBlastTotals"></span><button class="btn" id="sbBlastPeak"></button></div>
            <div class="custom-scroll" id="sbStats"></div>
          </section>
          <section id="sbUpcoming" aria-label="下一位和本回合剩余单位" hidden></section>
          <section id="sbHistory" hidden>
            <div class="sb-row sb-section-head"><h3>行动记录</h3><button class="btn plain" id="sbDownloadLog">导出战报</button></div>
            <ol id="sbLog" class="custom-scroll" aria-label="最近的行动，点击回看"></ol>
          </section>
        </div>
      </aside>
    </div>
    <div id="sbMsg" role="status" hidden></div>
    <footer class="sb-footer">
      ${mission?`<div class="sb-row sb-duty-row"><div><span id="sbDuty"></span>${mission.objective?'<div id="sbObjective"></div>':''}</div>
        <button class="btn accent" id="sbReturn">回营</button></div>`:''}
      <div class="sb-row sb-settings">
        <label class="sb-row">种子<input id="sbSeed" inputmode="numeric" maxlength="20" placeholder="随机" autocomplete="off"></label>
        <button class="icon-btn" id="sbRandom" title="更换随机种子" aria-label="更换随机种子"><svg class="ic"><use href="#i-die"/></svg><span>换种</span></button>
        <label class="sb-row red">红<select id="sbRedTactic" aria-label="红方选敌"></select></label>
        <label class="sb-row blue">蓝<select id="sbBlueTactic" aria-label="蓝方选敌"></select></label>
      </div>
      <div class="sb-row sb-transport">
        <span class="sb-step">行动 <b id="sbStepCount">0</b></span>
        <select id="sbSpeed" aria-label="播放速度">
          <option value="0.5">0.5×</option><option value="1" selected>1×</option>
          <option value="2">2×</option><option value="4">4×</option><option value="8">8×</option>
        </select>
        <button class="btn" id="sbStep"><svg class="ic"><use href="#i-step"/></svg>单步</button>
        <button class="btn" id="sbFinish"><svg class="ic"><use href="#i-fast"/></svg>结算</button>
        <button class="btn primary" id="sbRun">开始对战</button>
      </div>
    </footer>
      `;
      map=sandboxMap($('sbGraphic'),game);
      picker=cardFilter('sb',$('sbFilter'),$('sbPalette'),()=>{
        paletteView='';
        resetPickerScroll();
        if (tool==='add') tool='select';
        renderEditor();
        renderField();
      });
      $('sbScene').innerHTML=options(game.maps.filter(m=>!packNames.has(m.id)).map(m=>[m.id,m.name]));
      addPackOptions($('sbScene'),$('sbScene').querySelector('[value="empty"]'));
      $('sbRedTactic').innerHTML=$('sbBlueTactic').innerHTML=options(Object.entries(game.tactics));
      $('sbStance').innerHTML=$('sbOrderStance').innerHTML=options(Object.entries(game.stances));
      $('sbRedDice').innerHTML=$('sbBlueDice').innerHTML=options([-2,-1,0,1,2].map(v=>[v,v ? diceModLabel(v) : '标准']));
      setSound(state.soundEnabled);
    }
    function open(next,field=null) {
      // close 事件会延迟一帧。快速重开和地址栏跳转也要先归还上一局。
      if (mission && dialog.open && !field) dialog.close();
      if (!dialog.open && map) unmount();
      if (!dialog.open) {
        if (field) {
          parked={layout,run,view,selected,seedDraft};
          mission=field;
          run=field.session;
          layout=run.layout;
          seedDraft=String(layout.seed);
          const recent=run.orders.at(-1)?.slot;
          selected=field.readOnly ? -1 : recent!=null && alive(units()[recent]) ? recent :
            units().findIndex(u=>u.team==='red' && alive(u));
          dialog.classList.add('sb-mission');
        }
        if (!dialog.childElementCount) mount();
        if (mission && selected>=0) {
          const actor=units()[selected];
          if (actor.goal!=null) $('sbOrderCell').value=game.coord(actor.goal);
          else if (actor.focus!=null || game.radius(actor.weapon)) $('sbOrder').value='focus';
          $('sbOrderStance').value=actor.stance;
        }
        document.documentElement.classList.add('sb-front');
        dialog.showModal();
        dialog.scrollTop=0;
      }
      setView(next ?? view);
    }
    return {show:open,board:game};
  }
  return {Sandbox, mount:createView};
}
