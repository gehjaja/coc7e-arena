import {loadRules, weapons} from './game-source.mjs';

const {Arena, Replay, Sandbox} = loadRules({packs:true});
export {Arena, Replay, weapons};
export const cards = Arena.presets(weapons);
export const game = Sandbox.build(cards);
