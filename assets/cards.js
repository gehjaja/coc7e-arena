// 每组按图集从左到右、从上到下排。key 和存档头像一一对应，改名不影响旧阵容。
// 人类用武器库里的完整名称，异类自带攻击。cell 和 stance 只用于该组的沙盒开局。
const CARD_PACKS = (() => {
  'use strict';
  const human = card => ({group:'human', special:'none', db:'0', ...card});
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
    }
  ];
})();
