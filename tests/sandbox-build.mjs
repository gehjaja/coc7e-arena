// Only use trusted, unminified local builds. Compile in one realm so deep equality
// checks compare prototypes correctly across old and new versions of the sandbox.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {compileFunction} from 'node:vm';

export function sandboxBuild(path, {packs=false}={}) {
  const url=path instanceof URL ? path : pathToFileURL(path);
  const asset=name=>readFileSync(new URL('assets/'+name,url),'utf8');
  const html=readFileSync(url,'utf8');
  const inline=id=>html.split(`<script id="${id}">`)[1].split('</script>')[0];
  const board=html.includes('<script id="sandbox-engine">') ? inline('sandbox-engine') :
    asset('sandbox.js')+'\nconst {Sandbox}=sandboxModule(Arena);';
  const {Arena,Sandbox}=compileFunction([
    packs ? asset('cards.js') : '', inline('arena-engine'), board, 'return {Arena,Sandbox}'
  ].join('\n'))();
  const weapons=JSON.parse(html.match(/const DRIVE_NATIVE_WEAPONS = (\[.*?\]);/s)[1]);
  const presets=Arena.presets(weapons);
  return {game:Sandbox.build(presets),presets};
}

// Keep the terrain and starting cells of the first 1 or 2 units on each side.
export function smallQuay(game,side) {
  const map=game.make('quay');
  const units=['red','blue'].flatMap(team=>map.units.filter(u=>u.team===team).slice(0,side));
  return game.read({...map,units});
}
