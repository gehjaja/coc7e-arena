// Reproduce the red win rates in docs/cards.md with the in-game analysis engines.
import {Arena, game} from './card-engine.mjs';

const seed = 1928, samples = 1000;
const pct = result => (result.red * 100 / result.total).toFixed(1)+'%';
console.log('| 主题 | 主战场近距 | 中距 | 远距 | 沙盒 |');
console.log('| --- | ---: | ---: | ---: | ---: |');
for (const {id, name} of Arena.packs) {
  const layout = game.make(id,seed);
  const standard = Arena.analysis({units:layout.units,tactics:{red:'random',blue:'random'}},seed);
  const board = game.analysis(layout);
  for (let i=0; i<samples; i++) {
    for (let j=0; j<Arena.DISTANCES.length; j++) standard.next();
    board.next();
  }
  const results = [...Arena.DISTANCES.map(d=>standard.results[d]),board.results];
  console.log(`| ${name} | ${results.map(pct).join(' | ')} |`);
}
