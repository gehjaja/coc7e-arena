// Estimate V8 allocation traffic for short games, not peak memory or retained heap.
// Use trusted, unminified local builds. Run outside the timing benchmarks.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {sandboxBuild,smallQuay} from './sandbox-build.mjs';

const here=fileURLToPath(import.meta.url);
const current=fileURLToPath(new URL('../index.html',import.meta.url));
const warmup=20;
const scenes={duel:{side:1,gamesPerMap:1400},pairs:{side:2,gamesPerMap:1400},presets:{side:0,gamesPerMap:140}};

function sample(path,{side,gamesPerMap}) {
  const {game}=sandboxBuild(path,{packs:true});
  const layouts=side ? [smallQuay(game,side)] :
    game.maps.filter(m=>m.id!=='empty').map(m=>game.make(m.id));
  function batch(n) {
    let steps=0;
    for (const layout of layouts) for (let i=0;i<n;i++) {
      const run=game.start({...layout,seed:1928+i});
      run.finish();
      steps+=run.limit;
    }
    return steps;
  }
  batch(warmup);
  global.gc();
  console.log('BEGIN SAMPLE');
  const steps=batch(gamesPerMap);
  global.gc();
  console.log('END SAMPLE',layouts.length*gamesPerMap,steps);
}

function measure(path,scene) {
  // A fresh isolate keeps the builds' and scenarios' collectors and compiled profiles separate.
  const log=execFileSync(process.execPath,['--expose-gc','--trace-gc-nvp',here,'--sample',path,scene],
    {encoding:'utf8',maxBuffer:8*1024*1024});
  const record=log.match(/BEGIN SAMPLE\r?\n([\s\S]*?)END SAMPLE (\d+) (\d+)/);
  assert.ok(record,'Missing measurement boundaries');
  const collections=record[1].split('\n').filter(line=>/\bgc=/.test(line));
  assert.ok(collections.length,'V8 GC trace not available');
  // V8 prints the change since the previous GC as an unsigned size_t.
  // Concurrent sweeping can make that change negative. Never count a wrap as 16 EiB.
  let bytes=0,negativeDeltas=0;
  for (const line of collections) {
    const field=line.match(/\ballocated=(\d+)\b/);
    assert.ok(field,'Unsupported GC trace format, use Node.js 24');
    const delta=Number(BigInt.asIntN(64,BigInt(field[1])));
    assert.ok(Number.isSafeInteger(delta),'Invalid GC allocation delta');
    if (delta<0) negativeDeltas++;
    else bytes+=delta;
  }
  assert.ok(bytes>0 && Number.isSafeInteger(bytes),'Invalid GC allocation total');
  const games=Number(record[2]);
  return {games,steps:Number(record[3]),bytes,negativeDeltas,bytesPerGame:Math.round(bytes/games)};
}

const [, ,arg,file,scene]=process.argv;
if (arg==='--sample' && file) {
  sample(file,scenes[scene]);
} else {
  if (!arg) throw Error('Usage: node tests/sandbox.alloc.mjs PATH_TO_OLD_INDEX_HTML');
  const report={node:process.version,warmup,scenes:{}};
  const builds={before:arg,current};
  for (const [key,config] of Object.entries(scenes)) {
    const series=report.scenes[key]={...config,before:[],current:[]};
    for (let i=0;i<4;i++) {
      for (const name of i%2 ? ['current','before'] : ['before','current']) {
        const row=measure(builds[name],key);
        series[name].push(row);
        assert.equal(row.games,series.before[0].games);
        assert.equal(row.steps,series.before[0].steps);
      }
    }
  }
  console.log(JSON.stringify(report,null,2));
}
