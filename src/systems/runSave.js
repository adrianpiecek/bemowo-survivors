import { newRun, writeRunSave, formatTime } from '../state.js';
import { weapons } from '../data/weapons.js';
import { passives } from '../data/passives.js';
import { plans } from '../data/plans.js';
import { events } from '../data/events.js';
import { enemies } from '../data/enemies.js';
import { revertFields } from './effects.js';
import { playMusic } from './audio.js';

// An interrupted run (the tab closed, the phone locked, the browser gone) goes on from the menu's Kontynuuj. GameScene
// keeps a copy in localStorage (state.js writeRunSave) every config.runSave.everySec, when it pauses (cards, chests, the
// pause screen) and when the page hides; the end of the run deletes it. It keeps Bartek where he stood with everything
// he has, the clocks, the score, the bosses still to come and the ones alive (with their HP, back from the spawn ring),
// a chest waiting to open and the level-ups not picked. Walkers, gems and pickups on the street do not come back, nor
// does an event going on: what it changed in the run is taken back. A continued run gets no leaderboard (run.resumed).

// A weapon's own state is its numbers and flags; sprites, pools and lists are made again by its create().
const plain = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v === null || typeof v !== 'object'));
// A boss def is its enemy type plus the slot's numbers (GameScene.drawBosses, summonSkullBoss), and a partner.
const BOSS_KEYS = ['appearsAtSec', 'chest', 'protein', 'hp'];
const bossOut = (d) => d && { id: d.id, ...Object.fromEntries(BOSS_KEYS.filter((k) => k in d).map((k) => [k, d[k]])), partner: bossOut(d.partner) };
function bossIn(d) {
  const base = d && enemies.find((e) => e.id === d.id);
  return base ? { ...base, ...d, partner: bossIn(d.partner) ?? undefined } : null;
}

export function saveRun(scene) {
  const run = scene.run, data = { ...run };
  for (const ev of run.activeEvents) revertFields(data, ev.changed);
  Object.assign(data, {
    weapons: run.weapons.map((w) => ({ ...plain(w), id: w.def.id })),
    passives: run.passives.map((p) => ({ id: p.def.id, level: p.level })),
    plan: run.plan?.id ?? null,
    events: run.events.map((e) => ({ id: e.def.id, atMs: e.atMs, started: e.started })),
    activeEvents: [],
    openedChests: [...run.openedChests], usedSkulls: [...run.usedSkulls], usedCloneTrees: [...run.usedCloneTrees],
    // The chest open now goes first. The shop and the Klon Bartek tree are left out: their shop and tree are on the street.
    screenQueue: [scene.screenOpen, ...run.screenQueue].filter((s) => s?.scene === 'ChestScene'),
    touchMove: { x: 0, y: 0 },
    invulnUntilMs: 0, // the scene clock starts again
    bossAnnounced: false, // a boss announced and not here yet: its banner shows again
  });
  const bosses = scene.enemies.getChildren().filter((z) => z.active && z.stats.isBoss).sort((a, b) => a.spawnId - b.spawnId);
  writeRunSave({
    run: data, x: scene.player.x, y: scene.player.y, bossQueue: scene.bossQueue.map(bossOut),
    bosses: bosses.map((z) => ({ def: bossOut(z.stats), hp: z.hp, maxHp: z.maxHp, powerStep: z.powerStep })),
  });
}

// The run object of a copy, for GameScene.create (its weapons come with restoreWeapons, once the scene has its groups).
export function runFromSave(snap) {
  const s = snap.run;
  return Object.assign(newRun(!s.daily), s, {
    plan: plans.find((p) => p.id === s.plan) ?? null,
    events: s.events.map((e) => ({ ...e, def: events.find((d) => d.id === e.id) })).filter((e) => e.def),
    openedChests: new Set(s.openedChests), usedSkulls: new Set(s.usedSkulls), usedCloneTrees: new Set(s.usedCloneTrees),
    passives: s.passives.map((p) => ({ def: passives.find((d) => d.id === p.id), level: p.level })).filter((p) => p.def),
    weapons: [],
    resumed: true,
  });
}

// The stats on run.player already have every card in them, so the weapons only get their own state back.
export function restoreWeapons(scene, snap) {
  for (const { id, ...state } of snap.run.weapons) {
    const def = weapons.find((d) => d.id === id);
    if (!def) continue;
    scene.addWeapon(def);
    Object.assign(scene.run.weapons.at(-1), state);
  }
}

export const bossQueueFromSave = (snap) => snap.bossQueue.map(bossIn).filter(Boolean);

// A frame after create (the HUD is up): the bosses alive, the portal, the tank, the music, a banner, the cards not picked.
export function resumeRun(scene, snap) {
  const run = scene.run;
  for (const b of snap.bosses) {
    const def = bossIn(b.def), z = def && scene.spawnEnemy(def);
    if (!z) continue;
    Object.assign(z, { hp: b.hp, maxHp: b.maxHp, powerStep: b.powerStep ?? 0 });
    scene.boss = z;
  }
  if (run.tankMs > 0) scene.wearTank();
  playMusic(scene, scene.boss || run.overtime ? 'boss' : 'gameplay');
  scene.scene.get('UIScene').showBanner('KONTYNUACJA', `Etap ${run.stage}, ${formatTime(run.stageMs)}. Ta runda nie trafi do tabeli wyników`);
  if (run.portalMs > 0) { // the portal again where Bartek is now, with the time it had left
    const left = run.portalMs;
    scene.openPortal();
    run.portalMs = left;
  }
  if (run.pendingLevelUps > 0) {
    scene.scene.pause();
    scene.scene.launch('LevelUpScene', { run });
  }
}
