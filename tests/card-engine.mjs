// Use the same card data and default armory as the unminified site.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
const script = id => html.split(`<script id="${id}">`)[1].split('</script>')[0];
const pack = readFileSync(new URL('../assets/cards.js',import.meta.url),'utf8');
export const weapons = JSON.parse(html.match(/const DRIVE_NATIVE_WEAPONS = (\[.*?\]);/s)[1]);
const {Arena, Replay, Sandbox} = runInNewContext([
  pack, script('arena-engine'), script('replay-engine'), script('sandbox-engine'),
  '({Arena,Replay,Sandbox})'
].join('\n'));
export {Arena, Replay};
export const cards = Arena.presets(weapons);
export const game = Sandbox.build(cards);
