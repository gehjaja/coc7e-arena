// 每组按图集从左到右、从上到下排。key 和存档头像一一对应，改名不影响旧阵容。
// 人类用武器库里的完整名称，异类自带攻击。cell 和 stance 只用于该组的沙盒开局。
const CARD_PACKS = (() => {
  'use strict';
  const human = card => ({group:'human', special:'none', db:'0', ...card});
  // 联合防线的扩展装备只写游戏参数，原武器表保持独立。伤害尾部的码数供棋盘判定爆炸。
  const support=(name,skill,damage,attacks,ammo,range)=>Object.freeze({
    name,skill,damage,dmg_expr:damage.split('/')[0],attacks,ammo,range:range+'格',
    type:'联合防线',impale:'×',malfunction:'99',era:'现代 · 游戏扩展'
  });
  function mythos({weapon, ...card}) {
    const spell = weapon.type === '法术';
    return {
      group:'mythos', special:'none', maxSan:null, db:'0', ...card,
      weapon:Object.freeze({
        type:'天然武器', skill:spell ? '克苏鲁神话' : card.range > 1 ? '投射' : '斗殴',
        range:card.range > 1 ? card.range + '格' : '接触', attacks:'1', impale:'×',
        ammo:'——', malfunction:'——', era:'神话', ...weapon
      })
    };
  }
  return [
    {
      id:'shoal', name:'暗潮灯塔', mode:'eliminate',
      walls:'E1 E2 F2 H3 H4 H6 H7 J8 K8 K9', cover:'C3 D7 F5 J5 L3 M7',
      cards:[
        human({key:'harpooner', name:'捕鲸叉手', maxHp:16, maxSan:55, armor:3, dex:60, skill:78, db:'+1D4',
          weapon:'矛、骑士长枪', range:2, cell:'B3'}),
        human({key:'keeper', name:'守灯人', maxHp:12, maxSan:75, armor:1, dex:72, skill:66,
          weapon:'信号枪(信号弹枪)', range:5, cell:'B6', stance:'kite'}),
        human({key:'harbor_master', name:'港务巡官', maxHp:12, maxSan:65, armor:1, dex:60, skill:52,
          weapon:'.38(9mm)左轮手枪', range:7, cell:'A5'}),
        human({key:'skipper', name:'破冰船长', maxHp:14, maxSan:60, armor:2, dex:48, skill:65,
          weapon:'16 号霰弹枪(双管)', range:6, cell:'B8'}),
        human({key:'boxer', name:'码头拳手', maxHp:18, maxSan:45, armor:1, dex:78, skill:80, db:'+1D6',
          weapon:'黄铜指虎', range:1, cell:'B4', stance:'rush'}),
        mythos({key:'drowned', name:'沉钟潜鬼', maxHp:26, armor:4, dex:38, skill:65, db:'+1D6',
          weapon:{name:'锈锚重击', damage:'1D8+DB+眩晕'}, range:1, cell:'G5', stance:'rush', stride:2}),
        mythos({key:'lantern_eel', name:'灯脊鳗', maxHp:15, armor:1, dex:85, skill:58,
          weapon:{name:'弧光放电', damage:'1D6+1+眩晕'}, range:4, stride:4, cell:'H2', stance:'kite'}),
        mythos({key:'reef_crab', name:'赤礁巨蟹', maxHp:22, armor:5, dex:46, skill:55, db:'+1D4',
          weapon:{name:'碎壳双钳', damage:'1D6+DB', attacks:'2'}, range:1, cell:'G3', stride:2}),
        mythos({key:'tide_oracle', name:'潮汐水母', maxHp:17, armor:0, dex:67, skill:65,
          weapon:{name:'逆潮之眼', type:'法术', damage:'2D6+3/1D6+1/1D4'}, range:9, cell:'I5', stance:'kite'})
      ]
    },
    {
      id:'colliery', name:'深井末班', mode:'control',
      walls:'D3 E3 E4 E6 E7 D7 G1 G5 G9 I1 I5 I9 K3 L3 K4 K6 K7 L7', cover:'D5 F2 F8 H3 H7 J2 J8 L5',
      cards:[
        human({key:'axeman', name:'开山斧手', maxHp:17, maxSan:50, armor:2, dex:65, skill:70, db:'+1D6',
          weapon:'伐木斧', range:1, stride:3, cell:'D2', stance:'rush'}),
        human({key:'mechanic', name:'锯链技师', maxHp:14, maxSan:55, armor:2, dex:71, skill:62,
          weapon:'电锯', range:1, stride:3, cell:'D8', stance:'rush'}),
        human({key:'foreman', name:'矿区领班', maxHp:13, maxSan:65, armor:1, dex:57, skill:60,
          weapon:'.303 (7.7mm) 李·恩菲尔德', range:11, cell:'C6'}),
        human({key:'surveyor', name:'勘探员', maxHp:12, maxSan:70, armor:1, dex:73, skill:73,
          weapon:'弩', range:9, cell:'D5', stance:'advance'}),
        mythos({key:'furnace', name:'铁炉魔像', maxHp:22, armor:4, dex:40, skill:55,
          weapon:{name:'喷涌铁水', damage:'2D6/1D8/1D6+燃烧', attacks:'1/2'}, range:5, cell:'L5', stride:2}),
        mythos({key:'borer', name:'钻岩蠕虫', maxHp:19, armor:1, dex:43, skill:63, db:'+1D4',
          weapon:{name:'环齿绞咬', damage:'1D8+DB', impale:'√'}, range:1, stride:3, cell:'K2'}),
        mythos({key:'dust_moth', name:'白尘蛾', maxHp:9, armor:0, dex:82, skill:58,
          weapon:{name:'催眠鳞粉', damage:'1D4+1+眩晕'}, range:3, stride:4, cell:'M5'}),
        mythos({key:'coal_hound', name:'黑晶猎犬', maxHp:13, armor:1, dex:80, skill:62,
          weapon:{name:'碎晶连咬', damage:'1D6+1', attacks:'2'}, range:1, stride:4, cell:'L8', stance:'rush'}),
        mythos({key:'geode', name:'晶簇幽灵', maxHp:13, armor:2, dex:62, skill:60,
          weapon:{name:'棱晶穿刺', damage:'1D8+1', impale:'√'}, range:8, cell:'M6', stance:'kite'})
      ]
    },
    {
      id:'canopy', name:'雨林遗迹', mode:'eliminate',
      walls:'C1 C2 D2 F3 F4 F6 F7 G7 I3 J3 J4 J6 J7 L8 M8 M9', cover:'D4 D6 G2 G8 H5 I2 I8 L4 L6',
      cards:[
        human({key:'archer', name:'林地弓手', maxHp:13, maxSan:60, armor:2, dex:84, skill:82, db:'+1D6',
          weapon:'弓箭', range:9, cell:'C5', stance:'kite'}),
        human({key:'guide', name:'密林向导', maxHp:17, maxSan:65, armor:2, dex:65, skill:75, db:'+1D4',
          weapon:'大型刀具(甘蔗刀等)', range:1, cell:'D7', stance:'rush'}),
        human({key:'big_game', name:'猎象人', maxHp:13, maxSan:55, armor:0, dex:42, skill:54,
          weapon:'猎象枪(双管)', range:12, cell:'B8'}),
        human({key:'scout', name:'投矛斥候', maxHp:14, maxSan:60, armor:1, dex:76, skill:64, db:'+1D6',
          weapon:'投矛', range:5, stride:4, cell:'D3'}),
        human({key:'botanist', name:'植物学家', maxHp:11, maxSan:75, armor:1, dex:67, skill:64,
          weapon:'燃烧的火把', range:1, cell:'D5'}),
        mythos({key:'orchid', name:'噬人兰', maxHp:19, armor:1, dex:53, skill:56, db:'+1D4',
          weapon:{name:'绞藤缠缚', damage:'1D6+DB+眩晕'}, range:3, stride:2, cell:'H2'}),
        mythos({key:'mantis', name:'金刃螳螂', maxHp:15, armor:2, dex:80, skill:60,
          weapon:{name:'镰刃交剪', damage:'1D6+1', attacks:'2', impale:'√'}, range:1, stride:4, cell:'K8', stance:'rush'}),
        mythos({key:'sun_idol', name:'日轮石像', maxHp:28, armor:3, dex:30, skill:59, db:'+2D6',
          weapon:{name:'巨岩崩落', damage:'1D8+DB'}, range:2, cell:'I5', stride:1}),
        mythos({key:'cobra', name:'白冠眼镜蛇', maxHp:16, armor:1, dex:73, skill:64,
          weapon:{name:'灼毒喷吐', damage:'1D6+1+燃烧'}, range:5, cell:'M4', stance:'kite'})
      ]
    },
    {
      id:'masque', name:'午夜剧院', mode:'control',
      walls:'C2 C8 E4 E5 E6 G3 G7 I3 I7 K4 K5 K6 M2 M8', cover:'E2 E8 F5 H4 H6 J5 K2 K8',
      cards:[
        human({key:'detective', name:'私家侦探', maxHp:12, maxSan:60, armor:1, dex:71, skill:50,
          weapon:'.45(11.43mm) 自动手枪', range:7, cell:'C4'}),
        human({key:'fencer', name:'决斗剑客', maxHp:13, maxSan:70, armor:1, dex:88, skill:76, db:'+1D4',
          weapon:'中型剑（佩剑、重剑）', range:1, cell:'D2', stance:'rush'}),
        human({key:'slugger', name:'棒球打手', maxHp:18, maxSan:50, armor:1, dex:74, skill:70, db:'+1D6',
          weapon:'大型棍状物(棒球棍、板球棒、拨火棍等)', range:1, cell:'D8'}),
        human({key:'impresario', name:'剧团团长', maxHp:13, maxSan:65, armor:1, dex:58, skill:67,
          weapon:'莫洛托夫燃烧瓶', range:5, cell:'D6'}),
        mythos({key:'puppet', name:'提线人偶', maxHp:16, armor:2, dex:69, skill:70,
          weapon:{name:'绞喉丝线', damage:'1D6+3'}, range:2, cell:'M5'}),
        mythos({key:'raven', name:'三眼夜鸦', maxHp:9, armor:0, dex:91, skill:52,
          weapon:{name:'掠影连啄', damage:'1D4', attacks:'3'}, range:1, stride:4, cell:'N2', stance:'rush'}),
        mythos({key:'soprano', name:'幽灵歌姬', maxHp:11, armor:0, dex:77, skill:60,
          weapon:{name:'碎镜高音', type:'法术', damage:'1D4+2+眩晕'}, range:6, cell:'N7', stance:'kite'}),
        mythos({key:'brass_lion', name:'发条铜狮', maxHp:22, armor:4, dex:51, skill:60, db:'+1D6',
          weapon:{name:'齿轮撕咬', damage:'1D6+DB', impale:'√'}, range:1, cell:'L8'}),
        mythos({key:'conductor', name:'无面司仪', maxHp:15, maxSan:16, armor:1, dex:59, skill:62, special:'cultist',
          weapon:{name:'终幕诅咒', type:'法术', damage:'2D6+2'}, range:8, cell:'M3'})
      ]
    },
    {
      id:'floe', name:'极夜冰站', mode:'control',
      walls:'E1 E3 F3 F4 F6 F7 E7 E9 J3 J4 K3 K1 J6 J7 K7 K9', cover:'D4 D6 G2 G8 H5 I2 I8 L4 L6',
      cards:[
        human({key:'ranger', name:'雪原猎人', maxHp:13, maxSan:70, armor:2, dex:54, skill:54,
          weapon:'.444 (11.28mm) 马林步枪', range:11, cell:'B5', stance:'kite'}),
        human({key:'climber', name:'冰壁斧手', maxHp:17, maxSan:60, armor:2, dex:67, skill:72, db:'+1D4',
          weapon:'手斧/镰刀', range:1, stride:3, cell:'D2'}),
        human({key:'electrician', name:'冰站电工', maxHp:12, maxSan:65, armor:2, dex:64, skill:62,
          weapon:'220v通电导线', range:1, cell:'D5'}),
        human({key:'courier', name:'雪地邮差', maxHp:11, maxSan:65, armor:1, dex:83, skill:78,
          weapon:'.25(6.35mm)短口手枪(单管)', range:3, stride:4, cell:'B8'}),
        human({key:'musher', name:'驭犬人', maxHp:16, maxSan:60, armor:1, dex:76, skill:83, db:'+1D6',
          weapon:'长鞭', range:3, cell:'D6'}),
        mythos({key:'tundra_ox', name:'苔角雪兽', maxHp:26, armor:4, dex:36, skill:68, db:'+1D6',
          weapon:{name:'冰原冲撞', damage:'1D8+DB+眩晕'}, range:1, stride:2, cell:'K5'}),
        mythos({key:'snow_owl', name:'裂冰枭', maxHp:13, armor:1, dex:88, skill:66,
          weapon:{name:'霜翎双刃', damage:'1D4+1', attacks:'2', impale:'√'}, range:3, stride:4, cell:'M2'}),
        mythos({key:'seal', name:'霜牙海豹', maxHp:19, armor:2, dex:60, skill:65, db:'+1D4',
          weapon:{name:'冰锥刺咬', damage:'1D8+1+DB', impale:'√'}, range:1, stride:3, cell:'K8'}),
        mythos({key:'aurora', name:'极光之眼', maxHp:15, armor:1, dex:71, skill:65,
          weapon:{name:'极夜辉光', type:'法术', damage:'1D8+2/1D8+2/1D8+1+眩晕'}, range:10, cell:'M5', stance:'kite'})
      ]
    },
    {
      id:'dunes', name:'流沙古城', mode:'eliminate',
      walls:'D1 D2 D8 D9 F4 F5 F6 G4 G6 I4 I6 J4 J5 J6 L1 L2 L8 L9', cover:'E3 E7 H3 H5 H7 K3 K7',
      cards:[
        human({key:'caravan', name:'驼队刀卫', maxHp:17, maxSan:60, armor:2, dex:69, skill:76, db:'+1D6',
          weapon:'大型剑（马刀）', range:1, stride:3, cell:'E2', stance:'rush'}),
        human({key:'archaeologist', name:'遗址学者', maxHp:12, maxSan:75, armor:1, dex:73, skill:53,
          weapon:'.32(7.65mm)自动手枪', range:6, cell:'C3'}),
        human({key:'sentry', name:'古城哨兵', maxHp:15, maxSan:60, armor:2, dex:50, skill:73,
          weapon:'.45 马提尼·亨利步枪', range:12, cell:'B7'}),
        human({key:'pathfinder', name:'沙丘探路人', maxHp:14, maxSan:55, armor:1, dex:82, skill:72, db:'+1D6',
          weapon:'战斗回力镖', range:4, stride:4, cell:'C6', stance:'kite'}),
        mythos({key:'scarab', name:'镜甲圣虫', maxHp:16, armor:4, dex:47, skill:64,
          weapon:{name:'镜甲撞击', damage:'1D6+1'}, range:1, cell:'F2'}),
        mythos({key:'scorpion', name:'琉璃毒蝎', maxHp:12, armor:1, dex:79, skill:62,
          weapon:{name:'琉璃尾刺', damage:'1D6+1+眩晕', impale:'√'}, range:2, stride:4, cell:'H7', stance:'rush'}),
        mythos({key:'falcon', name:'砂岩鹰像', maxHp:20, armor:2, dex:38, skill:63,
          weapon:{name:'灼日之喙', damage:'1D8+燃烧'}, range:2, stride:2, cell:'J3'}),
        mythos({key:'sand_priest', name:'裹沙祭司', maxHp:12, maxSan:18, armor:0, dex:57, skill:67, special:'cultist',
          weapon:{name:'葬沙咒', type:'法术', damage:'2D4+1'}, range:9, cell:'I3', stance:'kite'}),
        mythos({key:'sandworm', name:'噬日沙虫', maxHp:18, armor:1, dex:54, skill:59,
          weapon:{name:'环口撕扯', damage:'1D4+1', attacks:'2'}, range:1, stride:3, cell:'E7', stance:'rush'})
      ]
    },
    {
      id:'rail', name:'红岩快车', mode:'control',
      walls:'C3 D3 E3 F3 H3 J3 K3 L3 M3 C7 D7 E7 F7 H7 J7 K7 L7 M7 F5 J5',
      cover:'C1 D5 C9 G2 G8 H4 H6 I2 I8 L5 M1 M9',
      cards:[
        human({key:'sheriff', name:'铁路警长', maxHp:15, maxSan:70, armor:2, dex:74, skill:47,
          weapon:'.357 马格南左轮', range:7, cell:'B4'}),
        human({key:'stoker', name:'司炉工', maxHp:18, maxSan:55, armor:1, dex:62, skill:76, db:'+1D6',
          weapon:'包皮金属棍(甩棍、大头棍、护身棒)', range:1, stride:3, cell:'E6'}),
        human({key:'switcher', name:'扳道员', maxHp:14, maxSan:60, armor:1, dex:77, skill:62,
          weapon:'20 号霰弹枪(双管)', range:6, cell:'D2'}),
        human({key:'outrider', name:'巡轨骑警', maxHp:15, maxSan:60, armor:2, dex:65, skill:63,
          weapon:'.30 (7.62mm)杠杆式枪机步枪', range:10, stride:4, cell:'D8'}),
        mythos({key:'cinder', name:'煤烟鬼', maxHp:11, armor:0, dex:73, skill:61,
          weapon:{name:'火星飞溅', damage:'1D8+3/1D6+1/1D4+燃烧'}, range:6, cell:'L4', stance:'kite'}),
        mythos({key:'rail_pede', name:'铁轨蜈蚣', maxHp:21, armor:3, dex:48, skill:66,
          weapon:{name:'铆钉撕咬', damage:'1D8+2', impale:'√'}, range:1, cell:'K6'}),
        mythos({key:'night_mare', name:'锈蹄梦魇', maxHp:15, armor:2, dex:86, skill:63, db:'+1D4',
          weapon:{name:'踏魂重蹄', damage:'1D6+DB'}, range:1, stride:4, cell:'L8'}),
        mythos({key:'inspector', name:'幽灵检票员', maxHp:13, armor:1, dex:60, skill:55,
          weapon:{name:'单程车票', type:'法术', damage:'1D8+3/1D6+1/1D4+1+眩晕'}, range:7, cell:'M6'}),
        mythos({key:'tumbleweed', name:'独眼荆球', maxHp:10, armor:2, dex:72, skill:64,
          weapon:{name:'荆棘翻滚', damage:'1D4+1', attacks:'2'}, range:1, stride:4, cell:'M2'})
      ]
    },
    {
      id:'market', name:'纸灯夜市', mode:'control',
      walls:'C2 C3 C7 C8 E1 E5 E9 F3 F7 G3 G7 I3 I7 J3 J7 K1 K5 K9 M2 M3 M7 M8',
      cover:'D5 F2 F4 F6 F8 H1 H9 J2 J4 J6 J8 L5',
      cards:[
        human({key:'butcher', name:'肉铺掌柜', maxHp:18, maxSan:55, armor:2, dex:58, skill:71, db:'+1D6',
          weapon:'中型刀具(切肉菜刀等)', range:1, stride:2, cell:'D4'}),
        human({key:'acrobat', name:'双棍武师', maxHp:16, maxSan:65, armor:1, dex:81, skill:73, db:'+1D4',
          weapon:'双节棍', range:1, stride:4, cell:'D8'}),
        human({key:'star_thrower', name:'飞镖客', maxHp:13, maxSan:55, armor:1, dex:90, skill:75, db:'+1D6',
          weapon:'手里剑', range:5, stride:4, cell:'D2'}),
        human({key:'parasol', name:'伞下剑师', maxHp:16, maxSan:75, armor:1, dex:76, skill:73, db:'+1D6',
          weapon:'轻型剑（花剑、剑杖）', range:1, cell:'D6'}),
        mythos({key:'lantern', name:'百目灯笼', maxHp:12, armor:0, dex:61, skill:61,
          weapon:{name:'百目灯火', damage:'1D4+燃烧'}, range:5, cell:'L4', stance:'kite'}),
        mythos({key:'china_guard', name:'裂瓷将军', maxHp:22, armor:4, dex:49, skill:65, db:'+1D4',
          weapon:{name:'碎瓷重拳', damage:'1D6+DB'}, range:1, cell:'K6'}),
        mythos({key:'ink_fox', name:'墨尾妖狐', maxHp:12, armor:1, dex:83, skill:66,
          weapon:{name:'狐尾鞭影', damage:'1D4+1', attacks:'2'}, range:2, stride:4, cell:'L8', stance:'rush'}),
        mythos({key:'spider', name:'伞骨巨蛛', maxHp:14, armor:1, dex:74, skill:64,
          weapon:{name:'伞骨穿刺', damage:'1D6+2', impale:'√'}, range:2, cell:'J1', stride:4}),
        mythos({key:'ink_koi', name:'游墨锦鲤', maxHp:11, armor:0, dex:69, skill:58,
          weapon:{name:'泼墨幻象', type:'法术', damage:'1D4+2+眩晕'}, range:5, stride:4, cell:'K4'})
      ]
    },
    {
      id:'tower', name:'雷暴电塔', mode:'eliminate',
      walls:'B3 B7 D2 D8 F1 F4 F6 F9 H3 H7 J2 J4 J6 J8 M4 M6', cover:'C5 E3 E7 G5 I2 I8 K3 K7 L5',
      cards:[
        human({key:'captain', name:'风暴队长', maxHp:17, maxSan:65, armor:3, dex:77, skill:70,
          weapon:'斯泰尔 AUG', range:10, cell:'B4'}),
        human({key:'radio', name:'电台机枪手', maxHp:19, maxSan:60, armor:3, dex:53, skill:70,
          weapon:'布伦轻机枪', range:11, stride:1, cell:'C5'}),
        human({key:'breaker', name:'断路先锋', maxHp:17, maxSan:65, armor:3, dex:72, skill:69,
          weapon:'12 号霰弹枪(泵动)', range:7, cell:'C7', stance:'rush'}),
        mythos({key:'plasma', name:'球状雷灵', maxHp:10, armor:0, dex:80, skill:55,
          weapon:{name:'等离子闪击', damage:'1D8+2/1D6+2/1D6+眩晕'}, range:5, stride:4, cell:'F3'}),
        mythos({key:'wire_wasp', name:'铜线蜂', maxHp:9, armor:1, dex:89, skill:58,
          weapon:{name:'绕线尾针', damage:'1D4+2', attacks:'2', impale:'√'}, range:1, stride:4, cell:'E7', stance:'rush'}),
        mythos({key:'cable', name:'真空管人', maxHp:13, armor:1, dex:51, skill:54,
          weapon:{name:'熔丝短路', damage:'1D8+燃烧'}, range:4, cell:'D6'}),
        mythos({key:'pulse_bat', name:'回声蝠', maxHp:10, armor:0, dex:85, skill:60,
          weapon:{name:'尖啸脉冲', damage:'2D6+3/1D6+1/1D4+1'}, range:7, stride:4, cell:'F8', stance:'advance'}),
        mythos({key:'coil_snake', name:'感应环蛇', maxHp:12, armor:2, dex:66, skill:60,
          weapon:{name:'高压双牙', damage:'1D8+2', impale:'√'}, range:2, cell:'E3', stance:'advance'}),
        mythos({key:'lodestone', name:'磁石傀儡', maxHp:21, armor:4, dex:35, skill:63, db:'+1D6',
          weapon:{name:'磁暴铁拳', damage:'1D8+DB'}, range:1, stride:3, cell:'E5', stance:'rush'})
      ]
    },
    {
      id:'eclipse', name:'日蚀修院', mode:'eliminate',
      walls:'C1 C9 E3 E4 E6 E7 G2 G8 I2 I8 K3 K4 K6 K7 M1 M9', cover:'D2 D8 F5 H3 H5 H7 J5 L2 L8',
      cards:[
        human({key:'watchman', name:'山道哨探', maxHp:12, maxSan:55, armor:1, dex:82, skill:77,
          weapon:'.22 (5.6mm)栓式枪机步枪', range:8, cell:'E2'}),
        human({key:'archivist', name:'藏书官', maxHp:11, maxSan:80, armor:1, dex:46, skill:80,
          weapon:'.58 (14.7mm)1855 年式春田步枪', range:12, cell:'B5'}),
        human({key:'deacon', name:'持杖执事', maxHp:16, maxSan:70, armor:2, dex:57, skill:72, db:'+1D6',
          weapon:'小型棍状物(警棍等)', range:1, cell:'H5'}),
        human({key:'bellringer', name:'敲钟人', maxHp:17, maxSan:55, armor:2, dex:60, skill:69, db:'+1D6',
          weapon:'绞具', range:1, stride:3, cell:'H7', stance:'rush'}),
        human({key:'seeker', name:'圣器猎手', maxHp:13, maxSan:60, armor:1, dex:87, skill:79, db:'+1D4',
          weapon:'小型刀具(弹簧折叠刀等)', range:1, stride:4, cell:'J8', stance:'rush'}),
        human({key:'sister', name:'银弹修女', maxHp:14, maxSan:75, armor:1, dex:71, skill:62,
          weapon:'.41(10.4mm) 左轮手枪', range:7, cell:'D5'}),
        mythos({key:'seraph', name:'玫窗天使', maxHp:23, armor:1, dex:78, skill:67,
          weapon:{name:'七曜棱光', type:'法术', damage:'1D6+2', attacks:'2'}, range:5, stride:2, cell:'L3', stance:'kite'}),
        mythos({key:'empty_crown', name:'空铠之王', maxHp:34, armor:4, dex:42, skill:69, db:'+1D6',
          weapon:{name:'锁链横扫', damage:'1D8+DB', attacks:'2'}, range:2, stride:2, cell:'L5', stance:'rush'}),
        mythos({key:'bell_drake', name:'丧钟石龙', maxHp:26, armor:3, dex:64, skill:65,
          weapon:{name:'暮钟震鸣', damage:'2D6+3/2D6+3/2D6+2+眩晕'}, range:4, stride:3, cell:'K8'})
      ]
    },
    {
      id:'barrage', name:'断潮炮垒', mode:'eliminate',
      walls:'E2 E3 E7 E8 H1 H4 H6 H9 J3 J7 L5', cover:'C4 C6 D2 D8 F5 I2 I8 K4 K6 M5',
      cards:[
        human({key:'naval', name:'舰炮支援组', maxHp:27, maxSan:55, armor:5, dex:49, skill:69,
          weapon:'5英寸舰载炮(稳定)', range:14, stride:1, cell:'A5'}),
        human({key:'mortar', name:'迫击炮组', maxHp:16, maxSan:60, armor:2, dex:56, skill:66,
          weapon:'81mm迫击炮', range:12, stride:1, cell:'C2'}),
        human({key:'saw', name:'轻机枪手', maxHp:15, maxSan:55, armor:3, dex:72, skill:72,
          weapon:'FN 米尼米(5.56mm)，弹夹/弹带', range:10, stride:2, cell:'D8'}),
        human({key:'grenadier', name:'榴弹兵', maxHp:14, maxSan:55, armor:2, dex:73, skill:71,
          weapon:'M79 40mm 榴弹发射器', range:7, stride:3, cell:'C4'}),
        mythos({key:'elder_thing', name:'古老者', english:'Elder Thing', maxHp:31, armor:5, dex:51, skill:56, db:'+1D6',
          weapon:{name:'五芒缠击', damage:'1D8+DB', attacks:'2'}, range:2, stride:3, cell:'F5', stance:'rush'}),
        mythos({key:'flying_polyp', name:'飞天水螅', english:'Flying Polyp', maxHp:44, armor:6, dex:62, skill:50,
          weapon:{name:'真空风暴', type:'法术', damage:'3D6+眩晕'}, range:7, stride:3, cell:'H2'}),
        mythos({key:'yithian', name:'伊斯人', english:'Great Race of Yith', maxHp:28, armor:3, dex:48, skill:54,
          weapon:{name:'弧光投射', type:'法术', damage:'3D8/2D8/2D8+眩晕'}, range:10, stride:2, cell:'L4', stance:'kite'}),
        mythos({key:'colour', name:'星之彩', english:'Colour Out of Space', maxHp:27, armor:4, dex:59, skill:56,
          weapon:{name:'虹彩侵蚀', type:'法术', damage:'2D10+燃烧'}, range:5, stride:3, cell:'D7'}),
        mythos({key:'nightgaunt', name:'夜魇', english:'Nightgaunt', maxHp:20, armor:2, dex:88, skill:62,
          weapon:{name:'无面擒抱', damage:'2D6+眩晕'}, range:1, stride:4, cell:'E5', stance:'rush'})
      ]
    },
    {
      id:'rift', name:'梦境裂谷', mode:'control',
      walls:'D3 E3 E6 E7 G4 G6 I4 I6 K3 K4 K7 L7', cover:'C4 C8 F2 F8 G5 I5 J2 J8 M2 M6',
      cards:[
        human({key:'field_gun', name:'野战炮组', maxHp:20, maxSan:55, armor:4, dex:59, skill:64,
          weapon:'75mm野战火炮', range:14, stride:1, cell:'A5'}),
        human({key:'rocketeer', name:'反坦克手', maxHp:14, maxSan:60, armor:2, dex:66, skill:68,
          weapon:'M72 式单发轻型反坦克炮', range:11, stride:2, cell:'B8'}),
        human({key:'sapper', name:'爆破工兵', maxHp:15, maxSan:65, armor:3, dex:64, skill:67,
          weapon:'塑胶炸弹(C4) 100克', range:1, stride:2, cell:'D5', stance:'rush'}),
        human({key:'breacher', name:'霰弹突击手', maxHp:16, maxSan:55, armor:3, dex:78, skill:66,
          weapon:'12 号 SPAS (折叠式枪托)', range:6, stride:3, cell:'D2'}),
        human({key:'marksman', name:'火力侦察兵', maxHp:13, maxSan:60, armor:1, dex:82, skill:75,
          weapon:'FN FAL', range:10, stride:3, cell:'C7'}),
        mythos({key:'gug', name:'古革巨人', english:'Gug', maxHp:43, armor:5, dex:60, skill:55, db:'+2D6',
          weapon:{name:'裂颚猛击', damage:'2D6+DB', attacks:'2'}, range:2, stride:3, cell:'K5', stance:'rush'}),
        mythos({key:'leng_spider', name:'冷原蛛', english:'Spider of Leng', maxHp:28, armor:4, dex:76, skill:56,
          weapon:{name:'缚魂蛛丝', damage:'2D6+2+眩晕', attacks:'2'}, range:4, stride:3, cell:'L2'}),
        mythos({key:'moon_beast', name:'月兽', english:'Moon-Beast', maxHp:24, armor:2, dex:63, skill:53,
          weapon:{name:'月岩倒钩', damage:'2D8+3', attacks:'2'}, range:6, stride:2, cell:'N5'}),
        mythos({key:'shantak', name:'夏塔克鸟', english:'Shantak', maxHp:33, armor:4, dex:81, skill:55, db:'+1D6',
          weapon:{name:'裂空俯冲', damage:'2D6+DB+眩晕'}, range:2, stride:4, cell:'J8', stance:'rush'})
      ]
    },
    {
      id:'convoy', name:'装甲纵队', mode:'control', fresh:true, front:true,
      walls:'C2 E3 E4 E7 F7 H1 H4 H6 H9 J3 K3 K6 K7 M8', cover:'D4 D6 F2 F8 G5 I5 J8 L4 L6',
      cards:[
        human({key:'ifv', name:'轮式步战车', maxHp:52, maxSan:65, armor:10, dex:63, skill:65,
          weapon:support('30mm 车载机关炮','炮术','3D10+2/2码','2','6',12), range:12, stride:3, cell:'B5'}),
        human({key:'guntruck', name:'重机枪车', maxHp:30, maxSan:60, armor:6, dex:69, skill:63,
          weapon:support('M2 重机枪','机枪','2D10+2','全自动','36',11), range:11, stride:3, cell:'C7'}),
        human({key:'autogrenade', name:'榴弹机枪组', maxHp:18, maxSan:55, armor:3, dex:61, skill:60,
          weapon:support('Mk 19 自动榴弹发射器','重武器','3D10/3码','2','4',9), range:9, stride:2, cell:'B2'}),
        human({key:'point_lead', name:'尖兵班长', maxHp:15, maxSan:65, armor:3, dex:82, skill:73,
          weapon:'M4', range:9, stride:4, cell:'D4'}),
        human({key:'pioneer', name:'布雷工兵', maxHp:17, maxSan:60, armor:3, dex:67, skill:70,
          weapon:'阔剑地雷', range:2, stride:3, cell:'D6', stance:'rush'}),
        mythos({key:'hunter_angle', name:'廷达罗斯猎犬', english:'Hound of Tindalos', maxHp:32, armor:4, dex:87, skill:65,
          weapon:{name:'角隙噬咬', damage:'2D10+3', attacks:'2'}, range:2, stride:4, cell:'K2', stance:'rush'}),
        mythos({key:'serpent_mage', name:'蛇人咒师', english:'Serpent Sorcerer', maxHp:24, armor:3, dex:79, skill:66,
          weapon:{name:'蜕皮诅咒', type:'法术', damage:'2D8+3+眩晕'}, range:10, stride:3, cell:'M5'}),
        mythos({key:'dunwich', name:'敦威治之子', english:'Dunwich Horror', maxHp:60, armor:6, dex:55, skill:61,
          weapon:{name:'无形践踏', damage:'4D8+5', attacks:'2'}, range:3, stride:2, cell:'L5'}),
        mythos({key:'lurking_fear', name:'穴居潜伏者', english:'Burrow Lurker', maxHp:30, armor:3, dex:78, skill:59,
          weapon:{name:'地道突袭', damage:'2D8+2', attacks:'2', impale:'√'}, range:1, stride:4, cell:'L8', stance:'rush'})
      ]
    },
    {
      id:'battery', name:'火箭阵地', mode:'eliminate', fresh:true, front:true,
      walls:'D1 D2 D8 D9 F4 F6 H3 H7 K1 K5 K9 M3 M7', cover:'B3 B7 D5 F2 F8 H5 J4 J6 L2 L8',
      cards:[
        human({key:'howitzer', name:'自行榴弹炮', maxHp:44, maxSan:60, armor:8, dex:52, skill:68,
          weapon:support('155mm 榴弹炮','炮术','12D10/9码','1/3','1',14), range:14, stride:1, cell:'A5', stance:'hold'}),
        human({key:'mlrs', name:'火箭炮车', maxHp:36, maxSan:55, armor:6, dex:61, skill:61,
          weapon:support('多管火箭炮','炮术','5D10/6码','3','3',14), range:14, stride:2, cell:'B3', stance:'hold'}),
        human({key:'atgm', name:'反装甲导弹组', maxHp:16, maxSan:55, armor:3, dex:69, skill:75,
          weapon:support('反装甲导弹','重武器','10D10+4/3码','1/2','1',13), range:13, stride:2, cell:'B7'}),
        human({key:'spotter', name:'炮兵观察员', maxHp:14, maxSan:75, armor:2, dex:81, skill:75,
          weapon:'M16A2', range:10, stride:3, cell:'D5'}),
        mythos({key:'star_spawn', name:'星之眷族', english:'Star-Spawn', maxHp:62, armor:7, dex:55, skill:58,
          weapon:{name:'坠星凝视', type:'法术', damage:'4D8+2/3D8+2/3D8+1+眩晕'}, range:11, stride:2, cell:'I5'}),
        mythos({key:'yig_brood', name:'伊格之裔', english:'Brood of Yig', maxHp:34, armor:4, dex:79, skill:60,
          weapon:{name:'冠蛇毒牙', damage:'2D10+3', attacks:'2'}, range:2, stride:4, cell:'G2', stance:'rush'}),
        mythos({key:'magma_borer', name:'熔脊掘地虫', english:'Basalt Burrower', maxHp:46, armor:6, dex:49, skill:60,
          weapon:{name:'熔岩环齿', damage:'4D8+燃烧'}, range:2, stride:3, cell:'E6', stance:'rush'}),
        mythos({key:'mi_go_warden', name:'米戈看守', english:'Mi-Go Warden', maxHp:25, armor:4, dex:68, skill:52,
          weapon:{name:'脑罐脉冲', damage:'2D8+2+眩晕'}, range:8, stride:3, cell:'H4'}),
        mythos({key:'spore_queen', name:'孢囊母体', english:'Spore Matron', maxHp:22, armor:2, dex:65, skill:58,
          weapon:{name:'孢子雨', type:'法术', damage:'2D6+1+燃烧'}, range:6, stride:2, cell:'G7', stance:'kite'})
      ]
    },
    {
      id:'airlift', name:'空港急援', mode:'control', fresh:true, front:true,
      walls:'C1 C9 E2 E4 E6 E8 G3 G7 I3 I7 K2 K4 K6 K8 M1 M9', cover:'C3 C7 F4 F6 G2 G8 I2 I8 J4 J6 M3 M7',
      cards:[
        human({key:'gunship', name:'武装直升机', maxHp:35, maxSan:60, armor:5, dex:88, skill:63,
          weapon:support('机载火箭巢','重武器','4D10/3码','2','4',11), range:11, stride:4, cell:'B2', stance:'kite'}),
        human({key:'flak', name:'高炮战车', maxHp:43, maxSan:60, armor:9, dex:64, skill:62,
          weapon:support('双联高射炮','炮术','4D10/2码','2','4',12), range:12, stride:2, cell:'C5'}),
        human({key:'door_gunner', name:'舱门机枪手', maxHp:17, maxSan:60, armor:3, dex:69, skill:62,
          weapon:support('M240 通用机枪','机枪','2D6+4','全自动','40',10), range:10, stride:2, cell:'C7'}),
        human({key:'paratrooper', name:'空降突击手', maxHp:15, maxSan:65, armor:3, dex:78, skill:63,
          weapon:'AK-74', range:9, stride:4, cell:'D3'}),
        human({key:'rescue_lead', name:'搜救队长', maxHp:18, maxSan:70, armor:3, dex:74, skill:68,
          weapon:'12 号贝里尼 M3(折叠式枪托)', range:6, stride:3, cell:'D8'}),
        mythos({key:'hunting_horror', name:'恐怖猎手', english:'Hunting Horror', maxHp:50, armor:6, dex:92, skill:62,
          weapon:{name:'黑翼缠杀', damage:'3D8+4', attacks:'2'}, range:2, stride:4, cell:'I5', stance:'rush'}),
        mythos({key:'ghoul_elder', name:'食尸鬼长老', english:'Ghoul Elder', maxHp:35, armor:5, dex:62, skill:64,
          weapon:{name:'骨杖敲击', damage:'2D10+3+眩晕', attacks:'2'}, range:2, stride:3, cell:'J5'}),
        mythos({key:'storm_bell', name:'天幕水母', english:'Storm Medusa', maxHp:24, armor:3, dex:77, skill:64,
          weapon:{name:'云中落雷', type:'法术', damage:'2D10+3+眩晕'}, range:9, stride:3, cell:'H2'}),
        mythos({key:'shrike', name:'金翼嘶鸣者', english:'Gilded Shrike', maxHp:30, armor:4, dex:87, skill:61,
          weapon:{name:'回声穿刺', damage:'2D10+2', attacks:'2', impale:'√'}, range:3, stride:4, cell:'H8', stance:'rush'})
      ]
    },
    {
      id:'blockade', name:'深海封锁', mode:'eliminate', fresh:true, front:true,
      walls:'C3 C7 E1 E9 G3 G4 G6 G7 I1 I9 K4 K6 M2 M8', cover:'B2 B8 D4 D6 F5 H3 H7 J5 L3 L7',
      cards:[
        human({key:'missile_boat', name:'导弹快艇', maxHp:49, maxSan:55, armor:9, dex:78, skill:77,
          weapon:support('舰对舰导弹','炮术','12D10/6码','1/2','2',14), range:14, stride:4, cell:'B2'}),
        human({key:'ciws', name:'近防炮组', maxHp:37, maxSan:60, armor:8, dex:82, skill:70,
          weapon:support('20mm 近防炮','机枪','2D10+1','全自动','30',10), range:10, stride:1, cell:'C5'}),
        human({key:'recoilless', name:'无后坐力炮组', maxHp:20, maxSan:60, armor:4, dex:68, skill:74,
          weapon:support('无后坐力炮','重武器','9D10/2码','1/2','1',12), range:12, stride:2, cell:'B8'}),
        human({key:'frogman', name:'潜水突击手', maxHp:15, maxSan:65, armor:2, dex:80, skill:72,
          weapon:'MP5', range:7, stride:4, cell:'D6'}),
        mythos({key:'dagon', name:'父神达贡', english:'Father Dagon', maxHp:62, armor:7, dex:53, skill:53,
          weapon:{name:'掀港巨浪', damage:'4D8+4', attacks:'2'}, range:4, stride:3, cell:'H5'}),
        mythos({key:'hydra', name:'母神海德拉', english:'Mother Hydra', maxHp:47, armor:5, dex:65, skill:56,
          weapon:{name:'沉海挽歌', type:'法术', damage:'3D8+4+眩晕'}, range:11, stride:2, cell:'L3'}),
        mythos({key:'deep_priest', name:'深潜祭司', english:'Deep One Priest', maxHp:20, armor:2, dex:69, skill:55,
          weapon:{name:'三叉潮矛', damage:'2D8+2', impale:'√'}, range:5, stride:3, cell:'J7'}),
        mythos({key:'shoggoth_bud', name:'修格斯分体', english:'Shoggoth Bud', maxHp:28, armor:4, dex:43, skill:64,
          weapon:{name:'黑沫腐蚀', damage:'2D8+3+燃烧'}, range:3, stride:3, cell:'F5'}),
        mythos({key:'kraken', name:'深海巨妖', english:'Kraken', maxHp:42, armor:5, dex:56, skill:58,
          weapon:{name:'断桅腕击', damage:'2D8+5', attacks:'2'}, range:3, stride:3, cell:'I2', stance:'rush'})
      ]
    }
  ];
})();
