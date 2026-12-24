import { SPECIES } from './creatures.js';
const KEY = 'ecostack-v1';
const DEF = { best: 0, bestScore: 0, sprint: 0, plays: 0, perfects: 0, seen: {}, frame: 'oak', sound: 'marimba', bg: 'natural', music: true, sfx: true, haptic: true, quality: 'auto', mode: 'endless', tips: 0 };
export const save = { ...DEF, seen: {} };
try { const s = JSON.parse(localStorage.getItem(KEY) || '{}'); Object.assign(save, s, { seen: s.seen || {} }); } catch (e) { /* 首次遊玩或無法存取 */ }
export function persist() { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* 無痕模式 */ } }
export const seenCount = () => SPECIES.filter((s) => save.seen[s.id]).length;

// 解鎖條件
const sp = (n) => ({ t: `發現 ${n} 種生物`, ok: () => seenCount() >= n, p: () => [seenCount(), n] });
const ly = (n) => ({ t: `單局疊到 ${n} 層`, ok: () => save.best >= n, p: () => [save.best, n] });
const pf = (n) => ({ t: `累積 ${n} 次完美`, ok: () => save.perfects >= n, p: () => [save.perfects, n] });
export const UNLOCKS = {
  frame: { oak: null, coral: sp(8), celadon: ly(30), ebony: sp(20), aurora: ly(80) },
  sound: { marimba: null, musicbox: pf(30), glass: sp(14), whale: ly(50) },
  bg: { natural: null, dusk: sp(6), night: ly(25) },
};
export const isOpen = (g, id) => !UNLOCKS[g][id] || UNLOCKS[g][id].ok();
export function openSet() { const s = new Set(); for (const g in UNLOCKS) for (const id in UNLOCKS[g]) if (isOpen(g, id)) s.add(`${g}:${id}`); return s; }
