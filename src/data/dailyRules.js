import { config } from '../config.js';

// Zasady dnia: Wyzwanie dnia draws one (systems/daily.js), the same for everyone that day. Each rule:
// { id, name, description, apply(run) }; apply runs at the start of the day's run, after newRun (no gym), and changes
// run.player and the run-wide switches like a plan does. Numbers in config.daily.rules.
const c = config.daily.rules;

export const dailyRules = [
  {
    id: 'weaklings', name: 'Armia słabeuszy', description: `Same najsłabsze Bartki, ale ${c.weaklings.spawnMult} razy więcej`,
    apply(run) {
      run.enemyTypes = c.weaklings.types;
      run.spawnRateMult *= c.weaklings.spawnMult;
    },
  },
  {
    id: 'giants', name: 'Giganci', description: `Wrogowie wielcy i ${c.giants.hpMult} razy grubsi, ale jest ich połowa. Kryształy dają ${c.giants.xpMult}x XP`,
    apply(run) {
      run.enemyScale *= c.giants.scale;
      run.enemyHpMult *= c.giants.hpMult;
      run.spawnRateMult *= c.giants.spawnMult;
      run.player.growth *= c.giants.xpMult;
    },
  },
  {
    id: 'glassCannon', name: 'Szklane działo', description: `Bartek zadaje ${c.glassCannon.damageMult}x obrażeń, ale ma połowę HP`,
    apply(run) {
      const pl = run.player;
      pl.damageMult *= c.glassCannon.damageMult;
      pl.maxHp = pl.hp = Math.round(pl.maxHp * c.glassCannon.hpMult);
    },
  },
  {
    id: 'turbo', name: 'Turbo',
    description: `Wszyscy szybciej: Bartek +${Math.round((c.turbo.playerSpeedMult - 1) * 100)}%, wrogowie +${Math.round((c.turbo.enemySpeedMult - 1) * 100)}%`,
    apply(run) {
      run.player.speed *= c.turbo.playerSpeedMult;
      run.enemySpeedMult *= c.turbo.enemySpeedMult;
    },
  },
  {
    id: 'elites', name: 'Dzień elit', description: `Elita co ${Math.round(config.elites.everySec / c.elites.rateMult)} s zamiast co ${config.elites.everySec} s`,
    apply(run) {
      run.player.eliteRate *= c.elites.rateMult;
      run.eliteMs /= c.elites.rateMult; // the first one too
    },
  },
  {
    id: 'tiny', name: 'Mały Bartek', description: 'Bartek jest mniejszy i szybszy, ale pierogi nie wypadają',
    apply(run) {
      run.player.scale *= c.tiny.scale;
      run.player.speed *= c.tiny.speedMult;
      run.noPickupHeal = true;
    },
  },
  {
    id: 'bossRush', name: 'Dzień bossów', description: `Bossowie chodzą parami i przychodzą ${c.bossRush.earlierSec} s wcześniej`,
    apply(run) {
      run.bossPairs = true;
      run.bossEarlySec += c.bossRush.earlierSec;
    },
  },
];
