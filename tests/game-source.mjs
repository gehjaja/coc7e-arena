// Exercise the same factories the page uses, without mounting either interface.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = file => readFileSync(new URL('../'+file, import.meta.url), 'utf8');
const html = source('index.html');
const engine = html.split('<script id="arena-engine">')[1].split('</script>')[0];
export const weapons = JSON.parse(html.match(/const DRIVE_NATIVE_WEAPONS = (\[.*?\]);/s)[1]);

export function loadRules({packs = false} = {}) {
  return runInNewContext([
    packs ? source('assets/cards.js') : '', engine,
    source('assets/arena.js'), source('assets/sandbox.js'), source('assets/endless.js'),
    'const {Replay, Challenges, Expedition} = arenaModule(Arena);',
    'const {Sandbox} = sandboxModule(Arena);',
    'const Endless = endlessModule(Arena, Replay, Expedition);',
    '({Arena, Replay, Challenges, Expedition, Sandbox, Endless})'
  ].join('\n'));
}
