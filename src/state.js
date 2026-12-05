import { config } from './config.js';
import { gymUpgrades } from './data/gym.js';

// Not Phaser.Math.Clamp: raport.html loads this file without Phaser.
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

// Run stats, always in this order: config, then gym, then in-run upgrades (applied later by LevelUpScene).
// gym false: Wyzwanie dnia, everyone starts from config alone.
function startingStats(gym) {
  const stats = {
    maxHp: config.player.maxHp,
    speed: config.player.speed,
    magnetRadius: config.xp.magnetRadius,
    scale: 1, // Bartek's size and hitbox, 1 = normal
    damageMult: 1, // every weapon's damage: Kreatyna, gym, pickups
    cooldownMult: 1, // every weapon's cooldown: Kawa z Żabki, pre-workout
    // Passive stats (data/passives.js), read by the weapons through GameScene's weapon* helpers.
    area: 1, // size of bullets, clouds, beams, shields, the bee orbit
    duration: 1, // how long weapon effects and timed pickups last
    amount: 0, // extra bullets, clouds, beams, shields, bees
    armor: 0, // taken off every enemy touch (a touch still hurts at least 1)
    regen: 0, // HP per second
    luck: 1, // rarer cards come up more often, coins drop more often
    critChance: config.player.critChance, // share of hits that crit
    critMult: config.player.critMult, // a crit's damage multiplier
    closeDamage: 0, // extra share of damage to enemies near Bartek (Rękawice bokserskie)
    bigDamage: 0, // extra share of damage to elites and bosses (Pas mistrzowski, Proca, Wypchany szczupak)
    knockback: 0, // px/s a weapon hit pushes a walker away (config.knockback): Kapeć mamy, Gumka recepturka
    dodge: 0, // share of hits on Bartek that miss (Śliski dres)
    eliteRate: 1, // how often elites come, 1 = every config.elites.everySec (Gwizdek WF-isty)
    projectileSpeed: 1, // speed of every weapon's projectiles (Sprężyna z długopisu), on top of the pistol's bulletSpeed
    growth: 1, // XP from gems
    range: config.weapons.pistol.range, // pistol range (the "Okulary" gym upgrade)
    bulletSpeed: config.weapons.pistol.bulletSpeed,
    // Warm-up from the gym; these defaults mean no effect.
    warmupMs: 0,
    warmupSpeedMult: 1,
    afterWarmupDamageMult: 1,
    weaponSlots: config.weapons.startSlots, // the gym's Kabura adds more
    passiveSlots: config.passives.startSlots, // the gym's Plecak adds more
    // Level-up draw control charges left this run (Odśwież, Pomiń, Wywal).
    rerolls: config.draw.rerolls,
    skips: config.draw.skips,
    banishes: config.draw.banishes,
  };
  for (const up of gym ? gymUpgrades : []) {
    const level = gymLevel(up);
    if (level > 0) up.apply(stats, level);
  }
  const dc = config.debug.drawCharges;
  if (dc != null) stats.rerolls = stats.skips = stats.banishes = dc;
  stats.hp = stats.maxHp;
  // In-run upgrades add a share of these post-gym values, so gym and run percentages multiply.
  stats.base = { ...stats };
  return stats;
}

// Reset every run; gym false for Wyzwanie dnia.
export function newRun(gym = true) {
  return {
    elapsedMs: 0, // the whole run; enemies' growth and unlocks go by it
    stageMs: 0, // the current stage (config.stages): bosses, events, waves, the spawn curve and the clock go by it
    stage: 1,
    stagesCleared: 0, // by the portal or by overtime survived; the last one by its bosses dead
    mapCleared: false, // the last stage's bosses dead: the run is a win however it ends
    overtime: false, // dogrywka: hordes after a missed portal or the stage's time up
    overtimeMs: 0,
    overtimeBosses: false, // overtime with the stage's bosses alive after its time: the clock does not end it
    hordeMs: 0, // to the next overtime horde
    hordes: 0, // overtime hordes so far this stage
    portalMs: 0, // the portal's time left while it stands
    portalShown: false, // this stage's portal came already
    score: 0, // wynik: kills x the stage's multiplier (config.stages)
    kills: 0,
    level: 1,
    xp: 0,
    invulnUntilMs: 0,
    spawnCooldownMs: 0,
    wave: 0, // waves spawned so far
    mapPickupMs: config.pickups.mapSpawn.everySec * 1000, // time to the next pickup lying down by itself
    spawned: 0, // enemies spawned, for the debug overlay
    damageDealt: 0, // by bullets and bees, for the debug overlay
    weaponDamage: {}, // weapon id -> damage dealt this run, for the end screen
    coinProtein: 0, // protein from coins picked up this run, paid out at the end
    damageTaken: 0, // from enemy touches, for the Captain's shield unlock and save.stats
    pierogiEaten: 0, // for save.stats
    goldCoins: 0, // for save.stats
    bCoins: config.debug.startBCoins ?? 0, // B coins: this run's money for the chests on the map
    bCoinsTotal: 0, // B coins picked up this run, spent or not (the Skarbonka item)
    chestsTotal: 0, // chests of any kind opened this run (the Paragon z Żabki item)
    itemSteps: {}, // item id -> steps of its growing gain already added (data/items.js updateItems)
    chestsOpened: 0, // chests on the map bought this run: each raises the price of the next
    openedChests: new Set(), // keys of the blocks whose chest is opened (systems/map.js)
    usedSkulls: new Set(), // keys of the blocks whose boss skull was used (systems/map.js)
    usedCloneTrees: new Set(), // keys of the blocks whose Klon Bartek tree cloned an item (systems/map.js)
    chestSeed: Math.floor(Math.random() * 1e9), // where this run's chests on the map stand
    items: {}, // item id -> how many (data/items.js)
    regenHp: 0, // regeneration not yet added: HP goes up in whole points
    killsByType: {}, // enemy type id -> kills this run (weapon unlocks)
    bossesKilled: [], // boss ids killed this run (weapon unlocks)
    pendingLevelUps: 0, // level-ups still waiting for a card pick
    pickupDropMs: {}, // pickup id -> run time of its last drop, for the cooldown
    effects: {}, // timed effects, see systems/effects.js
    flashMs: 0, // time left on Bartek's blink after an effect ends
    tankCharge: 0, // kills toward the tank, 0..tankCost
    tankCost: config.tank.killsToCharge, // kills the next tank needs; grows with every use (config.tank.chargeGrowth)
    tankMs: 0, // time left as a tank, 0 = Bartek on foot
    scarred: false, // hit by a klapa this run
    nextBoss: 0, // index of the next boss in order of appearance
    bossAnnounced: false, // the next boss's banner has been shown
    bossProtein: 0, // protein from bosses killed this run, paid out at the end
    screenQueue: [], // screens over the paused run waiting for update(): { scene: 'ChestScene' | 'ShopScene', data }
    eliteMs: config.elites.everySec * 1000, // time to the next elite
    events: [], // this run's events (data/events.js): { def, atMs, started }, drawn in GameScene.create
    activeEvents: [], // events going on now: { def, remainingMs, durationMs } plus the event's own counters
    xpMult: 1, // Złota godzina
    hordeAngle: null, // Chorda nadchodzi: radians, the side every ring spawn comes from while it lasts
    // Zakłady z Unc (data/bets.js), set in GameScene.create:
    betPct: 0, // protein bonus of the run's bets (0.45 = +45%)
    difficulty: 1, // the map's difficulty level (config.difficulty), picked in MapScene
    difficultyPct: 0, // its protein bonus
    enemySpeedMult: 1, // every enemy's speed
    spawnRateMult: 1, // the regular spawn rate
    bossEarlySec: 0, // bosses walk in this much earlier
    noPickupHeal: false, // pickups that heal do not drop
    cardCount: config.ui.card.count, // cards on a level up
    // Hidden pressure (config.dda), GameScene.updatePressure:
    pressure: 0, // config.dda.min..config.dda.max
    pressureMsSum: 0, // pressure x ms, for the run's average (the protein bonus)
    ddaSampleMs: 0, // time since the last sample
    ddaCrowdSum: 0, // enemies near Bartek summed over this sample's frames
    ddaFrames: 0,
    ddaDamage: [], // run.damageTaken at each sample of the window
    ddaGraceMs: 0, // no rise while above 0: set when a card is taken
    ddaLast: null, // the last sample, for the balance overlay: { hurt, crowd }
    touchMove: { x: 0, y: 0 }, // joystick direction, length 0..1
    bubbleMs: 0, // time left on the "Muchacho!" bubble
    player: startingStats(gym), // HP, movement and weapon stats; upgrades change them for this run only
    upgrades: {}, // upgrade id -> how many times taken
    banished: [], // card ids thrown out with Wywal: never drawn again this run
    evolutions: [], // evolution ids this run (save.evolutions gets the new ones at the end)
    plan: null, // the training plan picked for this run (data/plans.js), null on the very first run
    commonOnly: false, // plan Trening z Unc: every card is common
    bartkowanieChance: config.bartkowanie.levelUpChance, // after each level up; plan Bartkowanie raises it
    bartkowanieCount: 0, // Bartkowania this run, for the plan's unlock
    enemyHpMult: 1, // plan Lenistwo: walking enemies' HP
    enemyTypes: null, // a list of enemy ids: only these spawn (Wyzwanie dnia's Armia słabeuszy); null: every type
    enemyScale: 1, // walking enemies' size and body, bosses aside (Wyzwanie dnia's Giganci)
    map: 'jelonki', // data/maps.js id; GameScene takes the one picked in MapScene
    bossPairs: false, // plan Trening w parze: every boss comes with a partner
    eliteTwoTraits: false, // plan Obóz elit: every elite has two traits
    elitesKilled: 0, // for the plan Obóz elit unlock
    weapons: [], // the weapons Bartek carries: { def, level, ... }, see data/weapons.js
    passives: [], // the passives Bartek carries: { def, level }, see data/passives.js
    resumed: false, // continued from the menu after an interruption (systems/runSave.js): no leaderboard
  };
}

// XP needed to go from `level` to the next one.
export function xpToNextLevel(level) {
  const x = config.xp, n = level - 1;
  return Math.round(x.baseToLevel + x.perLevel * n + x.perLevelSq * n * n);
}

// 'm:ss' for a time in ms, rounded down to whole seconds.
export function formatTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Protein earned by a finished run.
export function proteinForRun(run, won) {
  const p = config.protein;
  const base = Math.floor(run.kills / p.perKills) + Math.floor(run.elapsedMs / 60000) * p.perMinute + run.stagesCleared * p.winBonus
    + run.bossProtein;
  return Math.floor(base * (1 + run.betPct + run.difficultyPct + pressureBonus(run))); // Zakłady z Unc, trudność, presja Bemowa
}

// The protein bonus for the run's hidden pressure: its average over the run x config.dda.proteinPct, in whole percent.
export function pressureBonus(run) {
  return Math.max(0, Math.floor((run.pressureMsSum / Math.max(1, run.elapsedMs)) * config.dda.proteinPct * 100) / 100);
}

// Persistent progress in localStorage. Bump SAVE_VERSION and migrate in loadSave() when the schema changes.
const SAVE_KEY = 'bemowo-survivors-save-v1';
const SAVE_VERSION = 1;

function freshSave() {
  return { version: SAVE_VERSION, protein: 0, gym: {}, unlocks: [], muted: false, musicVolume: 1, sfxVolume: 1, uiScale: 1, menuScale: 1, cameraZoom: 1, orientation: 'portrait', orientationSet: false, shareStats: true, evolutions: [], runsPlayed: 0, stats: freshStats(),
    bets: {}, // bets: Zakłady z Unc, bet id -> level picked (data/bets.js)
    difficulty: {}, // map id -> { max, picked }: difficulty levels open and picked (data/maps.js)
    bestiary: {}, // enemy type id ('zombie@fortBema' for a map's own look, data/maps.js bestiaryKey) -> kills over all runs (BestiaryScene)
    daily: { day: '', score: null } }; // Wyzwanie dnia on this save: the day started (one run a day) and its score (null: unfinished)
}

// Totals over all runs, for the passives' and plans' unlocks and the Statystyki window. Added in GameOverScene.
// bartkowanie: Bartkowania seen; earlyDeaths: runs lost before config.plans.lazy.earlyDeathSec; wins: runs won;
// playMs: time in runs; protein: protein earned; bestMs, bestKills: the longest run and the most kills in one.
function freshStats() {
  return { pierogi: 0, damageTaken: 0, goldCoins: 0, maxLevel: 0, bartkowanie: 0, earlyDeaths: 0, wins: 0,
    kills: 0, bosses: 0, playMs: 0, protein: 0, bestMs: 0, bestKills: 0 };
}

// Unreadable save (corrupt JSON, private mode, blocked storage) gives a fresh one, never an error.
// A readable one keeps every valid field; missing or broken fields get their defaults.
export function loadSave() {
  let d;
  try {
    d = JSON.parse(localStorage.getItem(SAVE_KEY));
  } catch { return freshSave(); }
  return parseSave(d);
}

// A save object from localStorage or the cloud (systems/online.js), checked field by field.
export function parseSave(d) {
  const s = freshSave();
  const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  // Another schema version is not guessed at: start fresh (bump SAVE_VERSION and migrate here when it changes).
  if (!isObject(d) || (d.version !== undefined && d.version !== SAVE_VERSION)) return s;
  if (Number.isFinite(d.protein) && d.protein >= 0) s.protein = d.protein;
  if (isObject(d.gym)) s.gym = d.gym;
  // Levels over an upgrade's max (Kabura had 3 before step 96) go back as protein, at what they cost.
  for (const up of gymUpgrades) {
    const level = Math.floor(Number(s.gym[up.id]));
    if (!(level > up.maxLevel)) continue;
    for (let i = up.maxLevel; i < level; i++) s.protein += up.costs[i] ?? 0;
    s.gym[up.id] = up.maxLevel;
  }
  if (isObject(d.bets)) s.bets = d.bets; // levels are clamped where they are read (betLevel)
  if (isObject(d.difficulty)) s.difficulty = d.difficulty; // clamped where read (data/maps.js)
  if (isObject(d.bestiary)) for (const [k, v] of Object.entries(d.bestiary)) if (Number.isFinite(v) && v >= 0) s.bestiary[k] = v;
  if (Array.isArray(d.unlocks)) s.unlocks = d.unlocks;
  if (isObject(d.daily) && typeof d.daily.day === 'string') s.daily = { day: d.daily.day, score: Number.isFinite(d.daily.score) ? d.daily.score : null };
  if (typeof d.muted === 'boolean') s.muted = d.muted;
  for (const k of ['musicVolume', 'sfxVolume']) if (Number.isFinite(d[k])) s[k] = clamp(d[k], 0, 1);
  for (const k of ['uiScale', 'menuScale', 'cameraZoom']) if (Number.isFinite(d[k])) s[k] = clamp(d[k], config.ui.settings[k].min, config.ui.settings[k].max);
  if (d.orientation === 'landscape') s.orientation = 'landscape';
  if (d.shareStats === false) s.shareStats = false; // anonymous run stats (systems/online.js), off in Konto
  if (Array.isArray(d.evolutions)) s.evolutions = d.evolutions.filter((id) => typeof id === 'string');
  if (isObject(d.stats)) for (const k of Object.keys(s.stats)) if (Number.isFinite(d.stats[k]) && d.stats[k] >= 0) s.stats[k] = d.stats[k];
  if (Number.isInteger(d.runsPlayed) && d.runsPlayed >= 0) s.runsPlayed = d.runsPlayed;
  // A save from before the counter that already has progress has clearly played a run.
  else if (s.protein > 0 || Object.keys(s.gym).length) s.runsPlayed = 1;
  // Asked on the first launch (TitleScene); a save from before the question counts as asked once a run was played.
  s.orientationSet = d.orientationSet === true || s.runsPlayed > 0;
  return s;
}

// Fails silently: the game keeps running, progress just is not kept.
// "Nowa gra" in the settings: progress (protein, gym, unlocks, stats, bets) back to a fresh save, the player's own
// settings (sound, screen) kept. In place, since every module holds this same `save` object.
export function resetProgress() {
  replaceProgress(freshSave());
  clearRunSave();
}

// This device's own settings (sound, screen): not progress, so "Nowa gra" and a save from the cloud keep them.
const DEVICE_KEYS = ['muted', 'musicVolume', 'sfxVolume', 'uiScale', 'menuScale', 'cameraZoom', 'orientation', 'orientationSet', 'shareStats'];

// The progress part of a save, as the cloud keeps it.
export function progressOf(s) {
  const p = { ...s };
  for (const k of [...DEVICE_KEYS, 'version']) delete p[k];
  return p;
}

// The progress swapped for `data` (checked like a loaded save), this device's settings kept, in place.
export function replaceProgress(data) {
  const keep = Object.fromEntries(DEVICE_KEYS.map((k) => [k, save[k]]));
  const next = parseSave({ ...data, version: SAVE_VERSION });
  for (const key of Object.keys(save)) delete save[key];
  Object.assign(save, next, keep);
  writeSave(save);
}

// Called after every writeSave (systems/online.js sends the progress to the cloud).
const saveListeners = [];
export const onSaveWrite = (fn) => saveListeners.push(fn);

export function writeSave(s) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ ...s, version: SAVE_VERSION }));
  } catch { /* storage full or blocked */ }
  for (const fn of saveListeners) fn(s);
}

// The interrupted run (systems/runSave.js makes and reads it): this device only, never in the cloud. Bump
// RUN_SAVE_VERSION when an old copy could no longer be read; a copy of another version is thrown away.
const RUN_KEY = 'bemowo-survivors-run';
const RUN_SAVE_VERSION = 1;

export function writeRunSave(data) {
  try {
    localStorage.setItem(RUN_KEY, JSON.stringify({ ...data, v: RUN_SAVE_VERSION }));
  } catch { /* storage full or blocked: the run just cannot be continued */ }
}

// null when there is none or it cannot be read.
export function loadRunSave() {
  let d;
  try {
    d = JSON.parse(localStorage.getItem(RUN_KEY));
  } catch { return null; }
  const r = d?.run, list = (x) => Array.isArray(x);
  const ok = d?.v === RUN_SAVE_VERSION && r && typeof r.player === 'object' && list(r.weapons) && list(r.passives) && list(r.events)
    && list(d.bossQueue) && list(d.bosses) && Number.isFinite(d.x) && Number.isFinite(d.y);
  return ok ? d : null;
}

export function clearRunSave() {
  try { localStorage.removeItem(RUN_KEY); } catch { /* blocked storage: nothing was kept */ }
}

// Bought level of a gym upgrade, clamped so a hand-edited save cannot break the stats.
export function gymLevel(up) {
  const level = Math.floor(Number(save.gym[up.id]));
  return Number.isFinite(level) ? clamp(level, 0, up.maxLevel) : 0;
}

export const save = config.debug.resetSave ? freshSave() : loadSave();
if (config.debug.resetSave) writeSave(save);
