import { config } from '../config.js';
import { newRun, xpToNextLevel, save, writeSave, clearRunSave } from '../state.js';
import { pickups, stagePortal } from '../data/pickups.js';
import { enemies } from '../data/enemies.js';
import { updateItems, cloneChoices } from '../data/items.js';
import { weapons } from '../data/weapons.js';
import { passives } from '../data/passives.js';
import { plans } from '../data/plans.js';
import { elites } from '../data/elites.js';
import { applyDifficulty, mapById, enemyName } from '../data/maps.js';
import { events } from '../data/events.js';
import { font, setColor, setFontSize, strokeDisc } from '../systems/ui.js';
import { evolutionReady } from '../systems/cards.js';
import { applyBets } from '../data/bets.js';
import { updateEffects, isEffectActive, changedFields } from '../systems/effects.js';
import { saveRun, runFromSave, restoreWeapons, bossQueueFromSave, resumeRun } from '../systems/runSave.js';
import { updateLeaper } from '../systems/charge.js';
import { bossHint, updateBossPower } from '../data/bossPowers.js';
import { playVfx } from '../systems/vfx.js';
import { createMap } from '../systems/map.js';
import { createPathing } from '../systems/pathing.js';
import { playSfx, playMusic } from '../systems/audio.js';
import { bartkowanie, doBartkowanie } from '../data/bartkowanie.js';
import { dailySetup, dailyRule } from '../systems/daily.js';
import { openSettings } from './SettingsScene.js';

export default class GameScene extends Phaser.Scene {
  constructor() { super('GameScene'); }

  // data.plan: the training plan id picked in PlanScene (none on the very first run).
  // data.daily: Wyzwanie dnia's day (DailyScene), data.ranked: its run goes to the day's table.
  // data.resume: the interrupted run from the menu's Kontynuuj (systems/runSave.js), in place of all that.
  create(data = {}) {
    const snap = data.resume;
    const daily = !snap && data.daily ? { ...dailySetup(data.daily), ranked: !!data.ranked } : null;
    const plan = !snap && plans.find((p) => p.id === data.plan); // none in Wyzwanie dnia
    if (snap) this.run = runFromSave(snap);
    else {
      clearRunSave(); // a new run replaces the interrupted one
      this.run = newRun(!daily); // no gym in Wyzwanie dnia
      this.run.daily = daily;
      this.run.map = daily?.map ?? this.registry.get('map') ?? this.run.map; // the day's map or MapScene's pick
      // The plan goes after the gym (in newRun) and before any card of the run.
      if (plan) {
        this.run.plan = plan;
        plan.apply(this.run.player, this.run);
        this.run.player.hp = this.run.player.maxHp;
      }
      if (daily) dailyRule(daily).apply(this.run); // the rule of the day instead of a plan and the player's bets
      else applyBets(this.run); // Zakłady z Unc: enemies, spawn, bosses, pickups, cards
      applyDifficulty(this.run, daily?.difficulty ?? this.registry.get('difficulty') ?? 1); // the map's level from MapScene
    }
    playMusic(this, 'gameplay');
    const { width, height } = this.scale;
    const cam = this.cameras.main;

    // The estate (systems/map.js): street blocks and decorations around Bartek, made as he walks.
    const lk = config.look;
    this.player = this.physics.add.sprite(snap?.x ?? 0, snap?.y ?? 0, 'bartek'); // the map is the same around the same spot
    this.playerShadow = this.add.image(0, 0, 'shadow').setDepth(lk.shadowDepth).setAlpha(lk.shadowAlpha);
    this.map = createMap(this);
    this.map.update(0);
    this.pathing = createPathing(this);
    this.baseScale = config.textures.bartek.height / this.player.height;
    this.tankScale = config.textures.tank.height / this.textures.getFrame('tank').height;
    this.player.setScale(this.baseScale).setDepth(1);
    cam.startFollow(this.player).setZoom(save.cameraZoom); // Przybliżenie kamery from the settings

    this.keys = this.input.keyboard.addKeys('W,A,S,D,UP,LEFT,DOWN,RIGHT');
    this.moveDir = new Phaser.Math.Vector2();

    this.enemies = this.physics.add.group({
      defaultKey: 'zombie',
      maxSize: config.pools.enemies,
      // Every pooled enemy keeps its own shadow; the enemy loop moves it and hides it while the enemy is gone.
      createCallback: (z) => { z.shadow = this.add.image(0, 0, 'shadow').setDepth(lk.shadowDepth).setAlpha(lk.shadowAlpha).setVisible(false); },
    });
    // Only walkers push each other; a flying klapa keeps its line. Walkers on their way round water (chase) pass through
    // each other, or two meeting at a bridge from both sides would hold each other there for good.
    this.physics.add.collider(this.enemies, this.enemies, null, (a, b) => this.isWalker(a) && this.isWalker(b) && !a.routing && !b.routing);
    this.physics.add.overlap(this.player, this.enemies, this.onEnemyTouch, null, this);
    // Water on the map (Fort Bema's moat) stops Bartek and the walkers. A boss wades through: it is wider than a bridge.
    this.physics.add.collider(this.player, this.map.walls);
    this.physics.add.collider(this.enemies, this.map.walls, null, (z) => this.isWalker(z) && !z.stats.isBoss);

    this.bullets = this.physics.add.group({
      defaultKey: 'bullet',
      maxSize: config.pools.bullets,
      createCallback: (b) => b.setDepth(1).body.setCircle(config.textures.bullet.radius),
    });
    this.physics.add.overlap(this.bullets, this.enemies, this.onBulletHit, null, this);

    this.gems = this.physics.add.group({ defaultKey: 'gem_blue', maxSize: config.pools.gems });
    if (snap) restoreWeapons(this, snap);
    else this.startGear(daily, plan);
    this.physics.add.overlap(this.player, this.gems, this.collectGem, null, this);

    this.pickups = this.physics.add.group({ defaultKey: 'pickup', maxSize: config.pools.pickups });
    // Looped effects around Bartek while a pickup's effect lasts (bubble, pre-workout).
    this.auras = pickups.filter((d) => d.aura).map((d) => {
      const cfg = config.textures.auras[d.aura];
      return { effect: d.effect, cfg, image: this.add.image(0, 0, `aura_${d.aura}`).setDepth(cfg.front ? 2 : 0.5).setVisible(false) };
    });
    this.physics.add.overlap(this.player, this.pickups, this.collectPickup, null, this);
    if (config.debug.pickupKey) {
      // Each press drops the next pickup in data order, so every one is easy to reach.
      let next = 0;
      this.input.keyboard.on('keydown-P', () => {
        this.dropPickup(pickups[next++ % pickups.length], this.player.x + config.pickups.debugOffset, this.player.y);
      });
    }

    this.input.keyboard.on('keydown-ESC', () => openSettings(this)); // pause; the HUD has a button for it too
    if (!config.debug.pickupKey) this.input.keyboard.on('keydown-P', () => openSettings(this)); // P drops pickups in debug
    this.input.keyboard.addCapture('SPACE');
    this.input.keyboard.on('keydown-SPACE', () => this.activateTank());
    if (config.debug.klapaKey) this.input.keyboard.on('keydown-K', () => this.spawnEnemy(enemies.find((d) => d.id === 'klapa')));
    this.boss = null; // the newest boss on the map; UIScene reads it for the HP bar
    this.dying = false; // die(): Bartek falling, the run stopped
    this.bossQueue = snap ? bossQueueFromSave(snap) : this.drawBosses();
    if (!snap) this.scheduleEvents(); // a continued run keeps its own
    // Awaria prądu: a dark overlay fixed to the screen, its soft hole on Bartek (the camera keeps him in the middle).
    const cover = Math.hypot(width, height) / 2 / config.ui.settings.cameraZoom.min; // covers the screen at the farthest camera too
    this.darkness = this.add.image(width / 2, height / 2, 'darkness').setScrollFactor(0).setDisplaySize(cover * 2, cover * 2)
      .setDepth(config.events.blackout.depth).setVisible(false);
    this.shop = null; // the Żabka shop sprite while its promotion lasts
    this.portal = null; // the stage portal's sprite (openPortal)
    this.shieldFx = this.add.graphics().setDepth(config.boss.totem.depth); // Król Bemowa's shield (drawShield), drawn anew each frame
    if (config.debug.bossKey) {
      // B arms it, then 1-5 calls that boss (in order of appearance): banner first, the boss bannerSec later.
      this.input.keyboard.on('keydown-B', () => { this.bossArmed = true; });
      ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'].forEach((key, i) => this.input.keyboard.on(`keydown-${key}`, () => {
        const def = this.bossQueue[i];
        if (!this.bossArmed || !def) return;
        this.bossArmed = false;
        this.announceBoss(def);
        this.time.delayedCall(config.boss.bannerSec * 1000, () => this.spawnBosses(def));
      }));
    }
    if (config.debug.giantPhaseKey) {
      // H: Król Bemowa's totems break and he drops to his next phase's line (that phase starts on the next frame).
      this.input.keyboard.on('keydown-H', () => {
        const king = this.enemies.getChildren().find((z) => z.active && z.stats.id === 'giant');
        if (!king) return;
        for (const t of this.enemies.getChildren()) if (t.active && t.owner === king) this.killEnemy(t);
        if (king.phaseLine > 0) king.hp = king.phaseLine;
      });
    }
    if (config.debug.bartkowanieKey) {
      // N arms it, then 1-8 picks the effect.
      const digits = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT'];
      this.input.keyboard.on('keydown-N', () => { this.bartkowanieArmed = true; });
      digits.forEach((key, i) => this.input.keyboard.on(`keydown-${key}`, () => {
        if (!this.bartkowanieArmed) return;
        this.bartkowanieArmed = false;
        doBartkowanie(this, bartkowanie[i]);
      }));
    }
    if (config.debug.gemKey) {
      this.input.keyboard.on('keydown-G', () => {
        const { x, y } = this.player;
        for (let i = 0; i < 250; i++) {
          const a = Phaser.Math.FloatBetween(0, Math.PI * 2), r = Phaser.Math.FloatBetween(150, 600);
          this.dropGem(x + Math.cos(a) * r, y + Math.sin(a) * r, 'blue');
        }
        Object.keys(config.coins.kinds).forEach((kind, i) => this.dropCoin(x + 60 + i * 30, y, kind));
        for (let i = 0; i < 10; i++) this.dropCollectible(x + 60 + i * 20, y + 40, 'coin_b', 1, 'b');
      });
    }
    if (config.debug.enemyKey) {
      this.input.keyboard.on('keydown-Y', () => {
        const { x, y } = this.player, goblin = enemies.find((d) => d.id === 'goblin');
        this.spawnPack(goblin, x + 350, y);
        this.spawnEnemy(enemies.find((d) => d.id === 'sportakus'), x - 350, y);
      });
    }
    if (config.debug.evolveKey) {
      // E: every carried weapon to its max level, plus its evolution passive; the next chest then evolves one of them.
      this.input.keyboard.on('keydown-E', () => {
        for (const w of this.run.weapons) {
          while (w.level < w.def.maxLevel) this.levelUpWeapon(w);
          const pid = w.def.evolution?.passive;
          if (pid && !this.run.passives.some((p) => p.def.id === pid)) this.gainPassive(passives.find((d) => d.id === pid));
        }
      });
    }
    if (config.debug.eliteKey) {
      let next = 0; // each press: the next trait in data order
      // From doubleAfterSec on (J skips time) a second random trait comes with it.
      this.input.keyboard.on('keydown-L', () => {
        const trait = elites[next++ % elites.length], late = this.run.elapsedMs >= config.elites.doubleAfterSec * 1000;
        const traits = late ? [trait, Phaser.Utils.Array.GetRandom(elites.filter((t) => t !== trait))] : [trait];
        this.spawnElite(traits, this.player.x + config.elites.debugOffset, this.player.y);
      });
    }
    if (config.debug.eventKey) {
      // V arms it, then 1-9 starts that event (0 the tenth).
      this.input.keyboard.on('keydown-V', () => { this.eventArmed = true; });
      ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'ZERO'].forEach((key, i) => this.input.keyboard.on(`keydown-${key}`, () => {
        if (!this.eventArmed || !events[i]) return;
        this.eventArmed = false;
        this.startEvent(events[i]);
      }));
    }
    if (config.debug.portalKey) this.input.keyboard.on('keydown-O', () => { if (!this.run.overtime) this.openPortal(); });
    if (config.debug.tankKey) this.input.keyboard.on('keydown-T', () => { this.run.tankCharge = this.run.tankCost; });
    if (config.debug.timeSkipKey) {
      this.input.keyboard.on('keydown-J', () => {
        this.run.elapsedMs += 60000;
        this.run.stageMs += 60000;
        if (this.run.overtime) this.run.overtimeMs += 60000;
        this.run.wave = Math.floor(this.run.stageMs / (config.wave.everySec * 1000)); // no burst of the skipped waves
      });
    }

    // Damage numbers (config.ui.damageNumbers): pooled texts, moved in updateDamageNumbers.
    const dn = config.ui.damageNumbers;
    this.damageNumbers = dn.enabled ? Array.from({ length: dn.pool }, () => this.add.text(0, 0, '', {
      fontFamily: config.ui.font, fontStyle: 'bold', stroke: '#000000', strokeThickness: dn.stroke,
    }).setOrigin(0.5, 1).setDepth(dn.depth).setVisible(false)) : [];
    this.scene.launch('UIScene', { run: this.run, quiet: !!snap });
    // scene.start('GameOverScene') only stops this scene, so take the HUD down with it.
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scene.stop('UIScene'));
    // config.debug.startStage: on to that stage as through its portals, a frame later (the HUD shows the banner).
    const toStage = Math.min(config.debug.startStage ?? 1, config.stages.count);
    if (!snap && toStage > 1) this.time.delayedCall(0, () => { while (this.run.stage < toStage) this.nextStage(); });
    if (snap) this.time.delayedCall(0, () => resumeRun(this, snap));

    // The run is kept for Kontynuuj (systems/runSave.js): every runSave.everySec, on every pause (cards, chests, the pause
    // screen) and when the page hides or closes. screenOpen: the chest screen open now, kept until it closes.
    this.saveMs = 0;
    this.screenOpen = null;
    const keep = () => { if (!this.dying) saveRun(this); };
    const resumed = () => { this.screenOpen = null; keep(); };
    const hidden = () => { if (document.visibilityState === 'hidden') keep(); };
    this.events.on(Phaser.Scenes.Events.PAUSE, keep);
    this.events.on(Phaser.Scenes.Events.RESUME, resumed);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', keep);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.events.off(Phaser.Scenes.Events.PAUSE, keep);
      this.events.off(Phaser.Scenes.Events.RESUME, resumed);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', keep);
    });

    const b = config.ui.bubble;
    this.bubble = this.add.text(0, 0, 'Muchacho!', {
      fontFamily: config.ui.font, fontSize: `${b.fontSize}px`, color: '#000000', backgroundColor: '#ffffff', padding: { x: b.padding, y: b.padding },
    }).setOrigin(0.5, 1).setDepth(2).setVisible(false);

    const sc = config.scar;
    this.scar = this.add.rectangle(0, 0, sc.width, sc.height, sc.color).setAngle(sc.angle).setDepth(1).setVisible(false);

    // Keys released while paused never reach this scene, so clear them or Bartek keeps walking.
    this.events.on(Phaser.Scenes.Events.RESUME, () => this.input.keyboard.resetKeys());
  }

  // A new run's gear: one random starting weapon (debug.startWeapon picks it), the debug ones, the plan's passive.
  startGear(daily, plan) {
    const startId = config.debug.startWeapon ?? daily?.weapon ?? Phaser.Utils.Array.GetRandom(config.weapons.start);
    this.addWeapon(weapons.find((d) => d.id === startId));
    const debugIds = [].concat(config.debug.giveWeapon ?? []);
    for (const debugWeapon of weapons.filter((d) => debugIds.includes(d.id) && d.id !== startId)) {
      if (debugWeapon.unlock && !save.unlocks.includes(debugWeapon.id)) {
        save.unlocks.push(debugWeapon.id);
        writeSave(save);
      }
      this.addWeapon(debugWeapon);
    }
    for (const def of passives.filter((d) => (config.debug.givePassives ?? []).includes(d.id))) {
      if (def.unlock && !save.unlocks.includes(def.id)) {
        save.unlocks.push(def.id);
        writeSave(save);
      }
      this.gainPassive(def);
    }
    // A plan's starting passive: a set one, or a random unlocked one ('random').
    if (plan?.passive) {
      const open = passives.filter((d) => (!d.unlock || save.unlocks.includes(d.id)) && !this.run.passives.some((p) => p.def === d));
      const def = plan.passive === 'random' ? Phaser.Utils.Array.GetRandom(open) : passives.find((d) => d.id === plan.passive);
      if (def) this.gainPassive(def);
    }
  }

  onEnemyTouch(player, enemy) {
    if (this.run.tankMs > 0) {
      if (!enemy.active) return;
      // A boss only takes damage over time; overlaps fire once per fixed physics step.
      if (enemy.stats.isBoss) enemy.hp -= this.landed(enemy, enemy.maxHp * config.tank.bossDamagePct / this.physics.world.fps);
      if (!enemy.stats.isBoss || enemy.hp <= 0) this.killEnemy(enemy);
      return;
    }
    if (!enemy.stats.contactDamage) return; // a totem does not bite
    if (this.isWalker(enemy) && isEffectActive(this.run, 'freeze')) return; // frozen walkers do not bite
    // Rolki Bartka: he rams whatever is not a boss: it gets hurt (and a walker pushed off) instead of biting him.
    if (isEffectActive(this.run, 'rollers') && !enemy.stats.isBoss) {
      const rl = config.pickups.rollers;
      if (!enemy.active || this.time.now < enemy.ramUntil) return;
      enemy.ramUntil = this.time.now + rl.ramCooldownMs;
      if (this.isWalker(enemy)) {
        const a = Phaser.Math.Angle.Between(player.x, player.y, enemy.x, enemy.y);
        enemy.setVelocity(Math.cos(a) * rl.knockSpeed, Math.sin(a) * rl.knockSpeed);
        enemy.knockMs = rl.knockMs;
      }
      this.damageSource = null; // not a weapon's damage
      this.hurtEnemy(enemy, this.weaponDamage(rl.ramDamage), enemy.x, enemy.y);
      return;
    }
    if (this.hurtPlayer(enemy.stats.contactDamage * enemy.touchMult, enemy.stats.touchVfx) && enemy.stats.leavesScar) this.run.scarred = true;
  }

  // An enemy's touch or a boss power (systems/telegraph.js) hits Bartek for `base`, which grows as the run goes on; armor
  // (Kurtka puchowa, Ochraniacze) takes off a flat amount. Nothing in the tank, while invulnerable or in a bubble.
  // A dodge (Śliski dres) hurts nothing but still starts the invulnerability, so a crowd does not roll again every frame.
  // Returns whether it hurt.
  hurtPlayer(base, vfx) {
    if (this.run.tankMs > 0 || this.time.now < this.run.invulnUntilMs || isEffectActive(this.run, 'bubble')) return false;
    if (Math.random() < this.run.player.dodge) {
      this.run.invulnUntilMs = this.time.now + config.player.invulnMs;
      const dn = config.ui.damageNumbers;
      this.showDamage(this.player.x, this.player.y - this.player.displayHeight / 2, 0, false, dn.dodgeText, dn.dodgeColor);
      return false;
    }
    const grow = 1 + config.spawn.damagePerMinutePct * this.run.elapsedMs / 60000;
    const pl = this.run.player, damage = Math.max(1, Math.round(base * grow) - pl.armor);
    pl.hp = Math.max(0, pl.hp - damage);
    this.run.damageTaken += damage;
    if (vfx) playVfx(this, vfx, this.player.x, this.player.y);
    playSfx(this, 'playerDamage');
    this.run.invulnUntilMs = this.time.now + config.player.invulnMs;
    if (pl.hp === 0) this.die();
    return true;
  }

  // Bartek's last moment (config.death): the run stops, the world and the HUD go black around him, the camera zooms in,
  // he falls over, then the end screen.
  die() {
    if (this.dying) return;
    this.dying = true;
    clearRunSave(); // no Kontynuuj once he falls
    const d = config.death, cam = this.cameras.main, { width, height } = this.scale;
    this.physics.pause();
    this.time.removeAllEvents(); // boss strikes still warning, timed pickups: none land now
    this.scene.get('UIScene').scene.setVisible(false);
    const cover = this.add.rectangle(width / 2, height / 2, width / cam.zoom, height / cam.zoom, 0x000000) // zoom shrinks it around the middle
      .setScrollFactor(0).setDepth(d.coverDepth).setAlpha(0);
    this.player.setDepth(d.coverDepth + 1);
    this.tweens.add({ targets: cover, alpha: 1, duration: d.fadeMs });
    cam.stopFollow();
    cam.pan(this.player.x, this.player.y, d.zoomMs, 'Sine.easeInOut');
    cam.zoomTo(cam.zoom * d.zoom, d.zoomMs, 'Sine.easeInOut');
    this.tweens.add({ targets: this.player, angle: d.fallDeg, y: this.player.y + d.fallDrop, duration: d.fallMs, delay: d.fallDelayMs, ease: 'Bounce.easeOut' });
    this.time.delayedCall(d.totalMs, () => this.scene.start('GameOverScene', { run: this.run, won: this.run.mapCleared }));
  }

  onBulletHit(bullet, enemy) {
    // Several overlaps can fire in one step; a piercing bullet (Uzi z bazaru) overlaps the enemy it went through for a while.
    if (!bullet.active || !enemy.active || bullet.lastHit === enemy) return;
    if (bullet.pierce > 0) {
      bullet.pierce--;
      bullet.lastHit = enemy;
    } else {
      bullet.disableBody(true, true);
    }
    playSfx(this, 'shotHit');
    this.damageSource = bullet.source;
    this.hurtEnemy(enemy, bullet.damage, bullet.x, bullet.y);
    this.damageSource = null;
  }

  // Shared by bullets and orbits: damage, a hit effect where it hit (vfx id, default a spark), death at 0 HP.
  // Returns true when this hit killed it.
  // Every hit can crit (run.player.critChance): critMult times the damage, a golden burst and flash.
  hurtEnemy(enemy, damage, x, y, vfx = 'hitSpark') {
    playVfx(this, vfx, x, y);
    if (!this.landed(enemy, 1)) { // Król Bemowa behind his totems: the hit bounces off
      const c = config.boss.totem;
      if (this.time.now >= enemy.shieldTextAt) {
        enemy.shieldTextAt = this.time.now + c.textEveryMs;
        this.showDamage(x, enemy.y - enemy.displayHeight / 2, 0, false, 'Osłona', c.textColor);
      }
      return false;
    }
    const pl = this.run.player, crit = Math.random() < pl.critChance, cr = config.passives.boxing.rangeBartek * config.textures.bartek.height;
    if (pl.closeDamage > 0 && Phaser.Math.Distance.Squared(this.player.x, this.player.y, enemy.x, enemy.y) <= cr * cr) damage *= 1 + pl.closeDamage;
    if (pl.bigDamage > 0 && (enemy.elite || enemy.stats.isBoss)) damage *= 1 + pl.bigDamage;
    if (crit) {
      damage *= pl.critMult;
      playVfx(this, 'critHit', x, y);
    } else if (damage >= enemy.maxHp * config.look.heavyHitPct) playVfx(this, 'heavyHit', x, y);
    damage = this.landed(enemy, damage);
    const dealt = Math.min(damage, enemy.hp), src = this.damageSource;
    this.run.damageDealt += dealt;
    if (src) this.run.weaponDamage[src.def.id] = (this.run.weaponDamage[src.def.id] ?? 0) + dealt;
    this.showDamage(x, enemy.y - enemy.displayHeight / 2, damage, crit);
    enemy.hp -= damage;
    if (enemy.hp > 0 && pl.knockback > 0 && !enemy.stats.isBoss && this.isWalker(enemy) && this.time.now >= enemy.knockReadyAt) {
      const a = Phaser.Math.Angle.Between(this.player.x, this.player.y, enemy.x, enemy.y), kb = config.knockback;
      enemy.setVelocity(Math.cos(a) * pl.knockback, Math.sin(a) * pl.knockback);
      enemy.knockMs = kb.ms; // the enemy loop lets it fly (as a ram on rollers)
      enemy.knockReadyAt = this.time.now + kb.everyMs;
    }
    if (enemy.hp > 0) {
      enemy.flashMs = config.look.hitFlashMs; // a white (gold on a crit) flash, run in the enemy loop
      enemy.flashColor = crit ? config.look.critFlashColor : config.look.hitFlashColor;
      return false;
    }
    this.killEnemy(enemy);
    return true;
  }

  // What of `damage` reaches the enemy: everything, but Król Bemowa (data/bossPowers.js) takes nothing while his totems
  // stand, and no hit takes him past his next phase's line (that phase starts there on the next frame).
  landed(enemy, damage) {
    return enemy.totems > 0 ? 0 : Phaser.Math.Clamp(enemy.hp - enemy.phaseLine, 0, damage);
  }

  // Król Bemowa's totems (config.boss.totem): n of them round Bartek, evenly spaced from a random angle, each tied to the
  // king (owner). Returns how many stood up (a full pool may leave one out).
  raiseTotems(king, n) {
    const def = enemies.find((d) => d.id === 'totem'), turn = Phaser.Math.FloatBetween(0, Math.PI * 2);
    let up = 0;
    for (let i = 0; i < n; i++) {
      const { x, y } = this.drySpot(config.boss.totem.dist, turn + (i / n) * Math.PI * 2), t = this.spawnEnemy(def, x, y);
      if (!t) continue;
      t.owner = king;
      playVfx(this, 'smokePuff', x, y);
      up++;
    }
    return up;
  }

  // While his totems stand: a pulsing ring round the king and a beam from each totem's eyes to him.
  drawShield(king) {
    if (!king.totems) return;
    const c = config.boss.totem, g = this.shieldFx;
    const a = 1 - c.pulseAlpha * (0.5 + 0.5 * Math.sin((this.time.now / c.pulseMs) * Math.PI * 2));
    g.lineStyle(c.beamWidth, c.color, c.beamAlpha * a);
    for (const t of this.enemies.getChildren()) if (t.active && t.owner === king) g.lineBetween(t.x, t.y - t.displayHeight * 0.18, king.x, king.y);
    strokeDisc(g.lineStyle(c.ringWidth, c.color, c.ringAlpha * a), king.x, king.y, king.displayWidth * c.ringPad);
  }

  // Zombie robią przysiady: stars circle over some heads; Moonwalk: some walkers leave streaks toward Bartek.
  // Every fxEveryMs, fxPerTick random walkers on screen.
  updateBartkowanieFx(delta, squats) {
    const bk = config.bartkowanie;
    this.bartkFxMs = (this.bartkFxMs ?? 0) + delta;
    if (this.bartkFxMs < bk.fxEveryMs) return;
    this.bartkFxMs = 0;
    const view = this.cameras.main.worldView;
    const shown = this.enemies.getChildren().filter((z) => z.active && this.isWalker(z) && view.contains(z.x, z.y));
    for (const z of Phaser.Utils.Array.Shuffle(shown).slice(0, bk.fxPerTick)) {
      if (squats) playVfx(this, 'squatStars', z.x, z.y - z.displayHeight / 2);
      else playVfx(this, 'moonwalkTrail', z.x, z.y, Phaser.Math.RadToDeg(Phaser.Math.Angle.Between(z.x, z.y, this.player.x, this.player.y)));
    }
  }

  // A number rising over a hit, from the pool; none when the whole pool is in the air.
  // text, color: shown instead of the number (the dodge).
  showDamage(x, y, amount, crit, text, color) {
    const dn = config.ui.damageNumbers, size = crit ? dn.critFontSize : dn.fontSize;
    // One already at this size if there is one: a new size measures the font again (systems/ui.js setFontSize).
    const t = this.damageNumbers.find((d) => !d.visible && d.style.fontSize === `${size}px`) ?? this.damageNumbers.find((d) => !d.visible);
    if (!t) return;
    setColor(setFontSize(t, size), color ?? (crit ? dn.critColor : dn.color)).setText(text ?? Math.max(1, Math.round(amount)))
      .setPosition(x + Phaser.Math.Between(-dn.jitterX, dn.jitterX), y).setAlpha(1).setVisible(true);
    t.startY = t.y;
    t.ageMs = 0;
  }

  updateDamageNumbers(delta) {
    const dn = config.ui.damageNumbers;
    for (const t of this.damageNumbers) {
      if (!t.visible) continue;
      t.ageMs += delta;
      const k = t.ageMs / dn.ms;
      if (k >= 1) t.setVisible(false);
      else t.setY(t.startY - dn.riseY * k).setAlpha(1 - k * k);
    }
  }

  heal(hp) {
    const pl = this.run.player;
    pl.hp = Math.min(pl.maxHp, pl.hp + hp);
  }

  killEnemy(enemy) {
    enemy.disableBody(true, true);
    if (enemy.elite) {
      for (const t of enemy.elite) t.onDeath?.(this, enemy);
      this.dropChest(enemy.x, enemy.y, 1, true); // an item
      this.clearElite(enemy);
      this.run.elitesKilled++;
    }
    this.run.kills++;
    const sc = config.stages;
    this.run.score += sc.scoreMult[this.run.stage - 1] * (1 + sc.difficultyPct * (this.run.difficulty - 1));
    this.run.killsByType[enemy.stats.id] = (this.run.killsByType[enemy.stats.id] ?? 0) + 1;
    if (this.run.tankMs <= 0) this.run.tankCharge = Math.min(this.run.tankCharge + 1, this.run.tankCost);
    this.dropGem(enemy.x, enemy.y, enemy.stats.gem);
    if (Math.random() < config.coins.dropChance * this.run.player.luck) this.dropCoin(enemy.x, enemy.y, this.pickCoinKind());
    if (Math.random() < config.coins.b.dropChance * this.run.player.luck) this.dropCollectible(enemy.x + config.coins.size, enemy.y, 'coin_b', 1, 'b');
    playVfx(this, 'deathPoof', enemy.x, enemy.y);
    if (enemy.stats.deathVfx) playVfx(this, enemy.stats.deathVfx, enemy.x, enemy.y);
    this.maybeDropPickup(enemy.x, enemy.y);
    if (enemy.stats.isBoss) this.bossKilled(enemy);
  }

  announceBoss(def) {
    const m = this.run.map, name = def.partner ? `${enemyName(def, m)} i ${enemyName(def.partner, m)}` : enemyName(def, m);
    this.scene.get('UIScene').showBanner(`UWAGA: ${name.toUpperCase()}`, bossHint(def.id, m), config.boss.bannerSec * 1000);
    playSfx(this, 'boss');
    playMusic(this, 'boss');
  }

  // x, y: where it stands up (a boss skull); without them it walks in from the spawn ring.
  spawnBoss(def, x, y) {
    this.boss = this.spawnEnemy(def, x, y) ?? this.boss;
  }

  // A boss of the run's line-up and its partner (plan Trening w parze); the HP bar shows the first one.
  spawnBosses(def) {
    if (def.partner) this.spawnBoss(def.partner);
    this.spawnBoss(def);
  }

  bossKilled(boss) {
    const b = config.boss, r = b.gemSpread, def = boss.stats;
    boss.clearTint();
    this.run.bossProtein += def.protein;
    this.run.bossesKilled.push(def.id);
    for (let i = 0; i < b.gemCount; i++) {
      this.dropGem(boss.x + Phaser.Math.FloatBetween(-r, r), boss.y + Phaser.Math.FloatBetween(-r, r), b.gemKind);
    }
    this.dropChest(boss.x, boss.y, def.chest);
    playVfx(this, 'bossBoom', boss.x, boss.y);
    this.scene.get('UIScene').showBanner(`${enemyName(def, this.run.map)} pokonany`);
    // A boss not killed before the next one's minute may still be on the map.
    this.boss = this.enemies.getChildren().find((z) => z.active && z.stats.isBoss) ?? null;
    if (!this.boss) playMusic(this, 'gameplay');
    const run = this.run;
    if (this.boss || run.nextBoss < this.bossQueue.length) return;
    if (run.overtime && !this.lastStage()) { // they outlived the stage's time: only now is there a way on
      run.overtimeBosses = false;
      if (run.overtimeMs >= config.stages.overtime.durationSec * 1000) this.nextStage();
      else this.openPortal();
    } else if (!run.overtime && !run.portalShown) this.openPortal();
    else if (run.overtime && !run.mapCleared) { // the last stage's bosses outlived its time
      this.clearMap();
      this.scene.get('UIScene').showBanner('MAPA ZALICZONA', 'Dogrywka trwa dalej: każdy zabity to punkty');
    }
  }

  lastStage() { return this.run.stage >= config.stages.count; }

  clearMap() {
    this.run.mapCleared = true;
    this.run.stagesCleared++;
  }

  stageBossHp(hp) { return Math.round(hp * config.stages.bossHpMult ** (this.run.stage - 1)); }

  // The stage portal (data/pickups.js stagePortal) portal.dist px from Bartek, on a spot clear of Fort Bema's water.
  openPortal() {
    const run = this.run, p = config.stages.portal;
    run.portalShown = true;
    run.portalMs = p.sec * 1000;
    const { x, y } = this.drySpot(p.dist);
    this.portal = this.dropPickup(stagePortal, x, y, p.sec);
    if (this.lastStage()) {
      if (!run.mapCleared) this.clearMap();
      this.scene.get('UIScene').showBanner('MAPA ZALICZONA', `Wskakuj w portal (${p.sec} s) i wracaj z wygraną albo zmierz się z Duchem Bemowa`);
    } else this.scene.get('UIScene').showBanner('WSKAKUJ W PORTAL!', `${p.sec} s na etap ${run.stage + 1}. Albo zostań i zmierz się z Duchem Bemowa`);
    playSfx(this, 'pickup');
  }

  // A point dist px from Bartek, clear of Fort Bema's water by portal.clearance: toward angle if dry there, else the first
  // dry one of portal.tries random angles, else Bartek's own spot.
  drySpot(dist, angle = Phaser.Math.FloatBetween(0, Math.PI * 2)) {
    const p = config.stages.portal, c = p.clearance;
    for (let i = 0; i < p.tries; i++, angle = Phaser.Math.FloatBetween(0, Math.PI * 2)) {
      const x = this.player.x + Math.cos(angle) * dist, y = this.player.y + Math.sin(angle) * dist;
      if (!this.physics.overlapRect(x - c, y - c, c * 2, c * 2, false, true).some((b) => this.map.walls.contains(b.gameObject))) return { x, y };
    }
    return { x: this.player.x, y: this.player.y };
  }

  // Dogrywka: a missed portal or the stage's time up. Hordes come (spawnHorde) until overtime.durationSec is survived;
  // if the stage's bosses outlived its time, the clock does not end it: their death opens the portal (bossKilled).
  startOvertime() {
    const run = this.run, ot = config.stages.overtime;
    run.overtime = true;
    run.overtimeBosses = !this.lastStage()
      && (run.nextBoss < this.bossQueue.length || this.enemies.getChildren().some((z) => z.active && z.stats.isBoss));
    run.overtimeMs = 0;
    run.hordeMs = 0;
    run.hordes = 0;
    run.portalMs = 0;
    if (this.portal?.active && this.portal.def === stagePortal) this.portal.disableBody(true, true);
    // Duch Bemowa: what the portal's banner calls the overtime.
    if (this.lastStage()) this.scene.get('UIScene').showBanner('DUCH BEMOWA', 'Dogrywka bez końca: hordy Uncanny rosną bez limitu. Każdy zabity to punkty');
    else if (run.overtimeBosses) this.scene.get('UIScene').showBanner('DUCH BEMOWA', 'Dogrywka: hordy Uncanny rosną. Pokonaj bossa, a otworzy się portal');
    else this.scene.get('UIScene').showBanner('DUCH BEMOWA', `Dogrywka: hordy Uncanny rosną. Przetrwaj ${ot.durationSec / 60} min, by przejść dalej`);
    playMusic(this, 'boss');
  }

  spawnHorde() {
    const run = this.run, ot = config.stages.overtime, def = enemies.find((d) => d.id === ot.enemy);
    const count = Math.round(ot.baseCount * (1 + ot.countPct * run.hordes)), endless = this.lastStage();
    const hp = endless ? ot.endless.hpGrowth ** run.hordes : 1 + ot.hpPct * run.hordes;
    const touch = endless ? ot.endless.damageGrowth ** run.hordes : 1;
    // shortcut: a speed pickup active when a horde comes makes that horde faster too; take the speed without effects if it shows.
    const chase = run.player.speed * Math.min(ot.chase.max, ot.chase.perHorde * run.hordes);
    run.hordes++;
    // At the enemy cap the horde still comes: the walkers farthest from Bartek (off screen) make room for it.
    const room = config.spawn.maxEnemies - this.enemies.countActive(true), p = this.player;
    if (room < count) {
      this.enemies.getChildren().filter((z) => z.active && this.isWalker(z) && !z.stats.isBoss && !z.elite)
        .sort((a, b) => Phaser.Math.Distance.Squared(b.x, b.y, p.x, p.y) - Phaser.Math.Distance.Squared(a.x, a.y, p.x, p.y))
        .slice(0, count - room).forEach((z) => z.disableBody(true, true));
    }
    for (let i = 0; i < count; i++) {
      const z = this.spawnEnemy(def);
      if (!z) break; // the pool
      z.hp *= hp;
      z.maxHp = z.hp;
      z.touchMult = touch;
      z.speed = Math.max(z.speed, chase);
    }
  }

  // The stage clock: the portal's time, overtime and its hordes, the stage's end. True once the run is won.
  updateStage(delta) {
    const run = this.run, ot = config.stages.overtime;
    run.stageMs += delta;
    if (run.overtime) {
      run.overtimeMs += delta;
      run.hordeMs -= delta;
      if (run.hordeMs <= 0) {
        run.hordeMs += ot.everySec * 1000;
        this.spawnHorde();
      }
      if (!this.lastStage() && !run.overtimeBosses && run.overtimeMs >= ot.durationSec * 1000) return this.nextStage(); // the last one never ends
    } else if (run.portalMs > 0) {
      run.portalMs -= delta;
      if (run.portalMs <= 0) this.startOvertime();
    } else if (run.stageMs >= config.run.durationSec * 1000) this.startOvertime();
    return false;
  }

  // Through the portal or out of overtime: the next stage on the same map, harder; after the last one the run is won (true).
  nextStage() {
    const run = this.run, sc = config.stages;
    if (this.lastStage()) { // the exit portal: clearMap already counted the stage
      this.scene.start('GameOverScene', { run, won: true });
      return true;
    }
    run.stagesCleared++;
    run.stage++;
    Object.assign(run, { stageMs: 0, overtime: false, overtimeMs: 0, portalMs: 0, portalShown: false, wave: 0, nextBoss: 0, bossAnnounced: false });
    run.enemyHpMult *= 1 + sc.hpPct;
    run.spawnRateMult *= 1 + sc.spawnPct;
    run.eliteMs = Math.min(run.eliteMs, this.eliteEveryMs()); // a stage with elites more often does not wait for the old count
    if (this.portal?.active && this.portal.def === stagePortal) this.portal.disableBody(true, true);
    for (const z of this.enemies.getChildren()) {
      if (!z.active || z.stats.isBoss) continue;
      this.clearElite(z);
      z.disableBody(true, true);
    }
    this.bossQueue = this.drawBosses();
    run.events = [];
    this.scheduleEvents();
    playVfx(this, 'eventStart', this.player.x, this.player.y);
    const xp = sc.xpMult[run.stage - 1], more = sc.spawnFrom[run.stage - 1] > 0 ? 'Gęściej i mocniej' : 'Mocniejsi wrogowie';
    this.scene.get('UIScene').showBanner(`ETAP ${run.stage}`, `${more}${xp > 1 ? `, ${xp}x XP` : ''}. Bronie i pasywki: +${sc.extraLevels * (run.stage - 1)} poziomy ponad maks.`);
    if (!this.boss) playMusic(this, 'gameplay');
    return false;
  }

  // A free chest (bosses, elites, events) stays until taken; count: upgrades inside; items: true for items in place of
  // cards (elites). Any chest evolves a weapon that is ready (ChestScene).
  dropChest(x, y, count, items = false) {
    const chest = this.dropPickup(pickups.find((d) => d.id === 'chest'), x, y, Infinity);
    if (!chest) return;
    chest.count = count;
    chest.items = items;
  }

  // Chests and the Żabka shop open in update(), so never in the middle of a physics step that also opened the level-up cards.
  openChest(count, items = false) { this.openScreen('ChestScene', { count, items }); }

  // What every chest on the map costs now, in B coins.
  chestPrice() {
    const wc = config.worldChests;
    return Math.round(wc.basePrice * wc.growth ** this.run.chestsOpened);
  }

  // Chests on the map: the price over each, white or red; Bartek walking into one he can pay for opens it for an item.
  updateWorldChests() {
    const wc = config.worldChests, run = this.run, price = this.chestPrice(), afford = run.bCoins >= price;
    const color = afford ? wc.affordColor : wc.poorColor, r2 = wc.touchRadius ** 2, { x, y } = this.player;
    for (const ch of this.map.chests()) {
      ch.setPrice(price, color);
      if (!afford || (ch.x - x) ** 2 + (ch.y - y) ** 2 > r2) continue;
      run.bCoins -= price;
      run.chestsOpened++;
      this.map.openChest(ch);
      playSfx(this, 'pickup');
      playVfx(this, 'chestOpen', ch.x, ch.y);
      this.openChest(1, true);
      return; // the price just went up
    }
  }

  // Boss skulls (config.skulls): standing by one fills a ring around it; full, it is used up and calls a boss there.
  updateSkulls(delta) {
    const sk = config.skulls, r2 = sk.touchRadius ** 2, { x, y } = this.player;
    // The scene object outlives a run: the last run's ring is destroyed, so make a new one.
    if (!this.skullRing?.scene) this.skullRing = this.add.graphics().setDepth(sk.ringDepth);
    this.skullRing.clear();
    let near = null;
    for (const s of this.map.skulls()) if ((s.x - x) ** 2 + (s.y - y) ** 2 <= r2) near = s;
    if (near !== this.skullAt) this.skullMs = 0; // walked off (or to another one): start over
    this.skullAt = near;
    if (!near) return;
    this.skullMs += delta;
    const p = Math.min(1, this.skullMs / sk.holdMs), top = -Math.PI / 2;
    this.skullRing.lineStyle(sk.ringWidth, sk.eyeGlow, sk.ringBackAlpha).strokeCircle(near.x, near.y, sk.ringRadius);
    this.skullRing.lineStyle(sk.ringWidth, sk.eyeGlow).beginPath().arc(near.x, near.y, sk.ringRadius, top, top + p * Math.PI * 2).strokePath();
    if (p < 1) return;
    this.map.useSkull(near);
    this.skullAt = null;
    this.summonSkullBoss(near.x, near.y);
  }

  // Klon Bartek trees (config.cloneTrees): walking up to one opens CloneScene, once per approach.
  updateCloneTrees() {
    const r2 = config.cloneTrees.touchRadius ** 2, { x, y } = this.player;
    let near = null;
    for (const t of this.map.cloneTrees()) if ((t.x - x) ** 2 + (t.y - y) ** 2 <= r2) near = t;
    if (near === this.cloneTreeAt) return;
    this.cloneTreeAt = near;
    if (!near) return;
    if (cloneChoices(this.run).length) this.openScreen('CloneScene', { tree: near });
    else this.scene.get('UIScene').showBanner('KLON BARTEK', 'Potrzebujesz dwóch różnych przedmiotów tej samej rzadkości');
  }

  // A boss from the last slot reached (its hp, chest and protein), outside the run's boss plan: the banner now, the boss
  // riseMs later where the skull lay.
  summonSkullBoss(x, y) {
    const slots = config.boss.slots, sec = this.run.stageMs / 1000;
    const slot = slots.filter((s) => s.atSec <= sec).at(-1) ?? slots[0];
    const id = Phaser.Utils.Array.GetRandom(slot.pool);
    const def = { ...enemies.find((d) => d.id === id), hp: this.stageBossHp(slot.hp), chest: slot.chest, protein: slot.protein };
    this.announceBoss(def);
    playVfx(this, 'smokePuff', x, y);
    this.time.delayedCall(config.skulls.riseMs, () => {
      playVfx(this, 'bossBoom', x, y);
      this.spawnBoss(def, x, y);
    });
  }

  openScreen(scene, data = {}) { this.run.screenQueue.push({ scene, data }); }

  // Elites (data/elites.js): an enemy just spawned gets more HP, a bigger size, a glow and its traits' names over its head.
  // z.elite is the list of its traits (one, or two late in the run).
  makeElite(z, traits) {
    const c = config.elites;
    z.elite = traits;
    z.eliteMs = 0;
    z.stolen = 0;
    z.hp *= c.hpMult;
    z.setScale(z.scaleX * c.scale);
    for (const t of traits) t.apply?.(z);
    z.maxHp = z.hp;
    playVfx(this, 'eliteSpawn', z.x, z.y);
    z.preFX?.setPadding(c.glowPadding);
    for (const t of traits) z.preFX?.addGlow(t.color, c.glowStrength, 0); // WebGL only; the name still marks it on canvas
    z.eliteLabel = this.add.text(z.x, z.y, traits.map((t) => t.name).join(' + '), font(c.labelFontSize, {
      fontStyle: 'bold', color: `#${traits[0].color.toString(16).padStart(6, '0')}`, stroke: '#000000', strokeThickness: 3,
    })).setOrigin(0.5, 1).setDepth(2);
  }

  // One random trait, or two different ones from config.elites.doubleAfterSec on (doubleChance of the time).
  rollEliteTraits() {
    const c = config.elites, two = this.run.eliteTwoTraits || (this.run.elapsedMs >= c.doubleAfterSec * 1000 && Math.random() < c.doubleChance);
    return Phaser.Utils.Array.Shuffle(elites.slice()).slice(0, two ? 2 : 1);
  }

  clearElite(z) {
    if (!z.elite) return;
    z.elite = null;
    z.eliteLabel.destroy();
    z.eliteLabel = null;
    z.preFX?.clear();
    z.preFX?.setPadding(0);
  }

  canBeElite(def) { return !def.isBoss && !def.pack && (def.behavior === 'chase' || def.behavior === 'leap'); } // no klapa, no totem

  // An elite of a random walking type already in the run, right at x, y (Kontrola biletów, debug).
  spawnElite(traits, x, y) {
    const open = enemies.filter((d) => this.canBeElite(d) && this.run.elapsedMs >= d.appearsAtSec * 1000);
    const z = this.spawnEnemy(Phaser.Utils.Array.GetRandom(open), x, y);
    if (z) this.makeElite(z, traits);
  }

  // Hidden pressure (config.dda): sampled every sampleSec from the damage Bartek took over the last windowSec and how
  // crowded it was around him (crowd: enemies within crowdRadius this frame). See config.dda for the rules.
  updatePressure(delta, crowd) {
    const d = config.dda, run = this.run, pl = run.player;
    run.ddaGraceMs = Math.max(0, run.ddaGraceMs - delta);
    run.pressureMsSum += run.pressure * delta;
    run.ddaCrowdSum += crowd;
    run.ddaFrames++;
    run.ddaSampleMs += delta;
    if (run.ddaSampleMs < d.sampleSec * 1000) return;
    run.ddaSampleMs -= d.sampleSec * 1000;
    const hist = run.ddaDamage;
    hist.push(run.damageTaken);
    if (hist.length > d.windowSec / d.sampleSec + 1) hist.shift();
    const hurt = (run.damageTaken - hist[0]) / pl.maxHp, avgCrowd = run.ddaCrowdSum / run.ddaFrames;
    run.ddaCrowdSum = run.ddaFrames = 0;
    run.ddaLast = { hurt, crowd: avgCrowd };
    if (config.debug.forcePressure != null) {
      run.pressure = config.debug.forcePressure;
      return;
    }
    if (run.elapsedMs < d.startSec * 1000) return;
    const step = d.sampleSec / 60;
    if (hurt > d.hurtPct || pl.hp < pl.maxHp * d.lowHpPct || avgCrowd > d.busyCrowd) {
      run.pressure = Math.max(d.min, run.pressure - d.downPerMin * step);
    } else if (hurt < d.calmPct && avgCrowd < d.calmCrowd && run.ddaGraceMs <= 0) {
      run.pressure = Math.min(d.max, run.pressure + d.upPerMin * step);
    }
  }

  // A weapon that just became ready to evolve gets a banner once, after any card screen has closed and no other banner shows.
  announceEvolutions() {
    if (this.scene.get('UIScene').banner.visible) return; // waits for a boss or event banner, never covers it or gets covered
    for (const w of this.run.weapons) {
      if (w.evoAnnounced || !evolutionReady(this.run, w)) continue;
      w.evoAnnounced = true;
      this.scene.get('UIScene').showBanner(`${w.def.name.toUpperCase()}: GOTOWE DO EWOLUCJI`,
        `Otwórz dowolną skrzynię: zamieni to w ${w.def.evolution.name}`);
    }
  }

  // This run's bosses: one from each slot's pool (config.boss.slots), none twice, not last run's line-up when the pools
  // allow another. The slot gives HP, minute, chest and protein. The scene object outlives runs, so it keeps lastBosses.
  // The last stage is different: only Król Bemowa (config.boss.giant), right at its start, never paired.
  drawBosses() {
    if (this.lastStage()) {
      const g = config.boss.giant;
      return [{ ...enemies.find((d) => d.id === 'giant'), appearsAtSec: g.atSec, chest: g.chest, protein: g.protein, hp: g.hp }];
    }
    const slots = config.boss.slots;
    let ids;
    for (let tries = 0; tries < 20; tries++) {
      const used = [];
      ids = slots.map((s) => {
        const open = s.pool.filter((id) => !used.includes(id));
        const id = Phaser.Utils.Array.GetRandom(open.length ? open : s.pool);
        used.push(id);
        return id;
      });
      if (ids.join() !== this.lastBosses?.join()) break;
    }
    this.lastBosses = ids;
    return slots.map((s, i) => {
      const slot = { appearsAtSec: s.atSec - this.run.bossEarlySec, chest: s.chest, protein: s.protein };
      const def = { ...enemies.find((d) => d.id === ids[i]), ...slot, hp: this.stageBossHp(s.hp) };
      if (this.run.bossPairs) { // plan Trening w parze: another boss of the slot's pool when it has one
        const others = s.pool.filter((id) => id !== ids[i]), id = others.length ? Phaser.Utils.Array.GetRandom(others) : ids[i];
        def.partner = { ...enemies.find((d) => d.id === id), ...slot, hp: Math.round(this.stageBossHp(s.hp) * config.plans.pair.partnerHpMult) };
      }
      return def;
    });
  }

  // This run's events (data/events.js): ones the last run did not have first, each at a random second that keeps
  // config.events' gaps to the other events and to the boss slots. An event with no such second left is dropped.
  scheduleEvents() {
    const c = config.events, last = this.lastEvents ?? [], bossSecs = this.bossQueue.map((d) => d.appearsAtSec);
    const fresh = Phaser.Utils.Array.Shuffle(events.filter((e) => !last.includes(e.id)));
    const picked = [...fresh, ...Phaser.Utils.Array.Shuffle(events.filter((e) => last.includes(e.id)))].slice(0, c.perRun);
    this.lastEvents = picked.map((e) => e.id);
    const taken = []; // [start, end] in seconds
    for (const def of picked) {
      for (let tries = 0; tries < 100; tries++) {
        const t = Phaser.Math.Between(c.firstSec, c.lastSec), end = t + def.durationSec;
        if (!bossSecs.every((b) => end <= b - c.bossGapSec || t >= b + c.bossGapSec)) continue;
        if (!taken.every(([a, b]) => t >= b + c.gapSec || end + c.gapSec <= a)) continue;
        taken.push([t, end]);
        this.run.events.push({ def, atMs: t * 1000, started: false });
        break;
      }
    }
    this.run.events.sort((a, b) => a.atMs - b.atMs);
  }

  // Banner, start, and a time bar while it lasts. The same event again (debug) ends the running one first.
  startEvent(def) {
    const run = this.run, old = run.activeEvents.find((ev) => ev.def === def);
    if (old) {
      def.end?.(this);
      run.activeEvents.splice(run.activeEvents.indexOf(old), 1);
    }
    this.scene.get('UIScene').showBanner(def.name.toUpperCase(), def.description);
    playSfx(this, 'pickup');
    playVfx(this, 'eventStart', this.player.x, this.player.y);
    const before = { ...run };
    def.start?.(this);
    // changed: what start() did to the run, taken back in a saved copy (systems/runSave.js: an event does not come back).
    if (def.durationSec > 0) run.activeEvents.push({ def, remainingMs: def.durationSec * 1000, durationMs: def.durationSec * 1000, changed: changedFields(run, before) });
  }

  // Ends a running event on the next frame (the Żabka shop after a visit).
  endEvent(id) {
    const ev = this.run.activeEvents.find((e) => e.def.id === id);
    if (ev) ev.remainingMs = 0;
  }

  updateEvents(delta) {
    const run = this.run;
    for (const ev of run.events) {
      if (ev.started || run.stageMs < ev.atMs) continue;
      ev.started = true;
      this.startEvent(ev.def);
    }
    for (const ev of run.activeEvents.slice()) {
      if (ev.remainingMs > 0) ev.def.update?.(this, delta, ev);
      ev.remainingMs -= delta;
      if (ev.remainingMs > 0) continue;
      ev.def.end?.(this);
      run.activeEvents.splice(run.activeEvents.indexOf(ev), 1);
    }
  }

  // Space or a tap on the HUD bar. Ignored while paused, already a tank, or not fully charged.
  activateTank() {
    const run = this.run, t = config.tank;
    if (!this.scene.isActive() || this.dying || run.tankMs > 0 || run.tankCharge < run.tankCost) return;
    run.tankCharge = 0;
    run.tankCost = Math.round(run.tankCost * t.chargeGrowth);
    run.tankMs = t.durationSec * 1000;
    this.wearTank();
    run.bubbleMs = config.ui.bubble.durationMs;
    // Crushes the walkers around on the way in (tankMs is already set, so these kills do not charge the next tank).
    for (const z of this.enemies.getChildren()) {
      if (z.active && !z.stats.isBoss && Phaser.Math.Distance.Between(z.x, z.y, this.player.x, this.player.y) <= t.crushRadius) this.killEnemy(z);
    }
    playVfx(this, 'bossBoom', this.player.x, this.player.y);
    playSfx(this, 'tank');
    playSfx(this, 'muchacho');
    this.cameras.main.shake(t.shakeMs, t.shakeIntensity);
  }

  wearTank() {
    const r = config.textures.tank.bodyRadius / this.tankScale; // body sizes are in texture px, before scale
    this.player.setTexture('tank').body.setCircle(r, this.player.width / 2 - r, this.player.height / 2 - r);
  }

  endTank() {
    this.player.setTexture('bartek').setFlipX(false).body.setSize(); // no args: body back to the frame size
    // A short grace period, so the horde around the tank does not bite on the very first frame; a bubble shows it.
    this.run.invulnUntilMs = this.time.now + config.player.invulnMs;
    playVfx(this, 'tankBubble', this.player.x, this.player.y);
  }

  // Bartkowanie effect 5: three spins and nothing else.
  spinPlayer() {
    const b = config.bartkowanie;
    this.tweens.add({ targets: this.player, angle: 360 * b.spins, duration: b.spinMs, onComplete: () => this.player.setAngle(0) });
  }

  // Every enemy inside the camera view dies; the ones off screen live. A boss only loses a share of its max HP.
  // One pigeon on one enemy (systems/olx.js): a boss loses a share of its HP once per flock (z.pigeonFlock), others die.
  pigeonHit(z, flock) {
    if (z.pigeonFlock === flock) return;
    z.pigeonFlock = flock;
    playVfx(this, 'pigeonHit', z.x, z.y);
    if (z.stats.isBoss) z.hp -= this.landed(z, z.stats.hp * config.boss.olxDamagePct);
    if (!z.stats.isBoss || z.hp <= 0) this.killEnemy(z);
  }

  // At most one pickup per kill; a pickup on cooldown is skipped.
  maybeDropPickup(x, y) {
    const run = this.run;
    for (const def of pickups) {
      const last = run.pickupDropMs[def.id];
      if (last !== undefined && run.elapsedMs - last < def.cooldownSec * 1000) continue;
      if (Math.random() < def.dropChance) {
        this.dropPickup(def, x, y);
        return;
      }
    }
  }

  dropPickupById(id, x, y) { return this.dropPickup(pickups.find((d) => d.id === id), x, y); }

  dropPickup(def, x, y, lifetimeSec = config.pickups.lifetimeSec) {
    if (def.heals && this.run.noPickupHeal) return; // bet Bez pierogów
    const p = this.pickups.get(x, y);
    if (!p) return; // pool full: rare drops at a 10-slot cap, losing one is harmless
    p.setTexture(def.icon ?? 'pickup').setAlpha(1); // a pooled sprite may still be mid-blink
    p.body.setSize(); // pooled sprites change icon, so fit the body to this one
    p.enableBody(true, x, y, true, true);
    p.def = def;
    p.ageMs = 0;
    p.lifetimeMs = lifetimeSec * 1000;
    p.count = 1; // upgrades inside, only a chest uses it
    p.items = false; // items in place of cards (an elite's chest)
    p.waitLeave = false; // the Żabka shop after a visit without buying
    p.glowMs = -Infinity;
    p.setScale(1); // a pooled sprite may have been a pulsing shop
    this.run.pickupDropMs[def.id] = this.run.elapsedMs;
    return p;
  }

  collectPickup(player, p) {
    if (!p.active || p.waitLeave) return;
    p.disableBody(true, true);
    playSfx(this, 'pickup');
    playVfx(this, 'starBurst', this.player.x, this.player.y);
    if (p.def.vfx) playVfx(this, p.def.vfx, this.player.x, this.player.y);
    if (p.def.bannerText) this.scene.get('UIScene').showBanner(p.def.bannerText, p.def.bannerSubtext);
    p.def.apply(this, p);
  }

  // Magnet pickup and Bartkowanie "Sprzątanie Bemowa": every gem on the map flies to Bartek.
  magnetAllGems() {
    for (const gem of this.gems.getChildren()) if (gem.active) gem.magnet = true;
  }

  dropGem(x, y, kind) { this.dropCollectible(x, y, `gem_${kind}`, config.xp.gems[kind].value, false); }

  dropCoin(x, y, kind) { this.dropCollectible(x, y, `coin_${kind}`, config.coins.kinds[kind].protein, kind); }

  pickCoinKind() {
    const kinds = Object.entries(config.coins.kinds);
    let roll = Math.random() * kinds.reduce((sum, [, k]) => sum + k.weight, 0);
    return (kinds.find(([, k]) => (roll -= k.weight) < 0) ?? kinds[0])[0];
  }

  // Gems and coins share one pool, the magnet and the pickup; value is XP for a gem, protein for a coin.
  // coin: false for a gem, else the coin's kind.
  dropCollectible(x, y, texture, value, coin) {
    if (this.gems.countActive(true) >= config.xp.merge.above) this.mergeGems();
    const gem = this.gems.get(x, y);
    if (!gem) return; // full even after merging (only coins and flying gems left): this one drop is lost
    gem.enableBody(true, x, y, true, true);
    gem.value = value;
    gem.coin = coin;
    gem.dropMs = this.run.elapsedMs;
    gem.setTexture(texture);
    gem.magnet = false;
  }

  // The oldest gems lying still merge into one worth their sum, where the oldest lay. Coins never merge.
  mergeGems() {
    const m = config.xp.merge;
    const old = this.gems.getChildren().filter((g) => g.active && !g.coin && !g.magnet)
      .sort((a, b) => a.dropMs - b.dropMs).slice(0, m.count);
    if (old.length < 2) return;
    const sum = old.reduce((s, g) => s + g.value, 0), { x, y } = old[0];
    for (const g of old) g.disableBody(true, true);
    this.dropGemWorth(x, y, sum);
  }

  // One gem worth `value` XP, coloured as the most valuable kind not above it (merged gems, a thief elite's loot).
  dropGemWorth(x, y, value) {
    const kinds = Object.entries(config.xp.gems).sort((a, b) => b[1].value - a[1].value);
    const [kind] = kinds.find(([, k]) => k.value <= value) ?? kinds[kinds.length - 1];
    this.dropCollectible(x, y, `gem_${kind}`, value, false);
  }

  collectGem(player, gem) {
    if (!gem.active) return;
    gem.disableBody(true, true);
    playSfx(this, 'pick');
    if (gem.coin === 'b') {
      this.run.bCoins += gem.value;
      this.run.bCoinsTotal += gem.value;
      playVfx(this, 'coinPickup', gem.x, gem.y);
      return;
    }
    if (gem.coin) {
      this.run.coinProtein += gem.value;
      if (gem.coin === 'gold') this.run.goldCoins++;
      playVfx(this, 'coinPickup', gem.x, gem.y);
      return;
    }
    playVfx(this, 'gemPickup', gem.x, gem.y);
    // Zeszyt w kratkę, Złota godzina, the stage's xpMult; XP may be fractional.
    this.run.xp += gem.value * this.run.player.growth * this.run.xpMult * config.stages.xpMult[this.run.stage - 1];
    const wasPending = this.run.pendingLevelUps > 0;
    for (let need = xpToNextLevel(this.run.level); this.run.xp >= need; need = xpToNextLevel(this.run.level)) {
      this.run.xp -= need;
      this.run.level++;
      this.run.pendingLevelUps++;
    }
    if (!wasPending && this.run.pendingLevelUps > 0) {
      this.run.bubbleMs = config.ui.bubble.durationMs;
      playSfx(this, 'levelUp');
      playSfx(this, 'muchacho');
      const cam = this.cameras.main; // the run pauses now, so the flash plays over the cards, at Bartek on screen
      const flashAt = { x: (this.player.x - cam.worldView.x) * cam.zoom, y: (this.player.y - cam.worldView.y) * cam.zoom };
      this.updateBubble();
      this.scene.pause();
      this.scene.launch('LevelUpScene', { run: this.run, flashAt });
    }
  }

  // Weapons (data/weapons.js): Bartek gets a new one, or one he carries goes up a level.
  addWeapon(def) {
    const w = { def, level: 1, sinceMs: this.run.elapsedMs }; // sinceMs: for the DPS on the end screen
    this.run.weapons.push(w);
    def.create(this, w);
  }

  levelUpWeapon(w, mult = 1) {
    w.level++;
    w.def.levelUp(this, w, mult);
  }

  // A chest's evolution card (systems/cards.js): the weapon turns into its evolved form in the same slot.
  evolveWeapon(w) {
    const evo = w.def.evolution;
    w.evolved = true;
    evo.evolve?.(this, w);
    if (!this.run.evolutions.includes(evo.id)) this.run.evolutions.push(evo.id);
    playVfx(this, 'evolution', this.player.x, this.player.y);
    this.cameras.main.flash(config.look.evolutionFlashMs, 255, 220, 120);
    this.scene.get('UIScene').showBanner(`EWOLUCJA: ${evo.name}`, evo.description);
  }

  // Every weapon's damage and cooldown go through these, so damage and fire rate cards, the gym and pickups reach all of them.
  weaponDamage(base) {
    const pl = this.run.player;
    return base * pl.damageMult * (this.run.elapsedMs >= pl.warmupMs ? pl.afterWarmupDamageMult : 1);
  }

  weaponCooldown(ms) { return ms * this.run.player.cooldownMult; }

  // Passive stats every weapon reads: Hantle w plecaku, Karnet na siłownię, Bilet miesięczny ZTM.
  weaponArea(size) { return size * this.run.player.area; }

  weaponDuration(ms) { return ms * this.run.player.duration; }

  weaponAmount(n) { return n + this.run.player.amount; }

  // Projectile speed: Sprężyna z długopisu.
  weaponSpeed(v) { return v * this.run.player.projectileSpeed; }

  // Passives (data/passives.js): a new one at level 1, or the next level of one Bartek carries.
  gainPassive(def, mult = 1) {
    let p = this.run.passives.find((o) => o.def === def);
    if (!p) this.run.passives.push(p = { def, level: 0 });
    p.level++;
    def.apply(this.run.player, p.level, mult);
    if (def.vfx) playVfx(this, def.vfx, this.player.x, this.player.y); // plays once the cards close
  }

  updateBubble() {
    this.bubble.setVisible(this.run.bubbleMs > 0).setPosition(this.player.x, this.player.y - config.ui.bubble.offsetY);
  }

  // Random type by spawnWeight among the ones whose appearsAtSec has passed.
  pickEnemyType() {
    const only = this.run.enemyTypes; // Wyzwanie dnia's Armia słabeuszy
    const open = enemies.filter((d) => d.spawnWeight > 0 && this.run.elapsedMs >= d.appearsAtSec * 1000 && (!only || only.includes(d.id))); // bosses and skaters come otherwise
    let roll = Math.random() * open.reduce((sum, d) => sum + d.spawnWeight, 0);
    return open.find((d) => (roll -= d.spawnWeight) < 0) ?? open[open.length - 1];
  }

  // Without x, y: on the spawn ring, only under spawn.maxEnemies (the boss too, so it always fits).
  // With x, y (packs, debug): right there, using the pool's spare room. Returns the sprite or undefined.
  spawnEnemy(def = this.pickEnemyType(), x, y) {
    if (x === undefined) {
      if (!def.isBoss && this.enemies.countActive(true) >= config.spawn.maxEnemies) return;
      ({ x, y } = this.ringPoint());
    }
    const z = this.enemies.get(x, y);
    if (!z) return;
    this.clearElite(z); // only ever left on a sprite that went away without dying
    // Pooled sprites can come back as any type, so set the look and body every spawn.
    const key = mapById(this.run.map).looks?.[def.texture] ?? def.texture; // Fort Bema has its own Barteks
    const t = config.textures[key];
    z.setTexture(key).setAngle(0).setFlipX(false).clearTint();
    z.flashMs = 0;
    z.bobPhase = Math.random() * Math.PI * 2; // walkers sway out of step
    const fit = t.height ? t.height / z.height : 1; // drawn textures already have their config height, so 1
    z.setScale(fit * (def.scale ?? 1) * (def.isBoss ? 1 : this.run.enemyScale)); // a boss is its base type, bigger; Giganci
    const br = (t.bodyRadius ?? t.radius) / fit; // body sizes are in texture px, before scale, so the body grows with it
    z.body.setCircle(br, z.width / 2 - br, z.height / 2 - br);
    z.enableBody(true, x, y, true, true);
    z.stats = def;
    z.speed = def.speed * this.run.enemySpeedMult; // its walk; a fast elite raises its own
    z.charge = null; // a pooled sprite may have died mid-leap
    z.leapMs = 0;
    z.knockMs = 0; // pushed off by Bartek on rollers or by a hit (config.knockback)
    z.routing = false; // on its way round water (chase)
    z.knockReadyAt = 0;
    z.ramUntil = 0;
    z.powerMs = 0; // a boss's count to its power (data/bossPowers.js)
    z.powerStep = 0; // Król Bemowa: which move of his order comes next
    z.phase = -1; // Król Bemowa's phase (data/bossPowers.js), started on his first frame
    z.phaseLine = -Infinity; // the HP no hit takes him past (landed)
    z.totems = 0; // his totems standing: no damage while any does
    z.owner = null; // a totem's king
    z.shieldTextAt = 0;
    z.body.pushable = def.behavior !== 'stand'; // a totem is not shoved off by the crowd
    z.touchMult = 1; // an endless overtime horde hits harder
    // Walkers get tougher as the run goes on, so late upgrades still meet resistance; the boss and a totem have their own HP.
    z.hp = def.isBoss || def.behavior === 'stand' ? def.hp : def.hp * (1 + config.spawn.hpPerMinutePct * this.run.elapsedMs / 60000) * this.run.enemyHpMult
      * (1 + this.run.pressure * config.dda.hpBonus);
    z.maxHp = z.hp; // what a vampire elite heals up to
    this.run.spawned++;
    z.spawnId = this.run.spawned; // the boss bars keep the order the bosses came in
    if (def.behavior === 'line') {
      z.startX = x;
      z.startY = y;
      this.physics.moveToObject(z, this.player, z.speed); // aimed once, at where Bartek is now
    }
    return z;
  }

  // A random point on the spawn ring around Bartek (during Chorda nadchodzi only on its side).
  // How much farther than usual things must start to stay off screen: more than 1 with the camera zoomed out or on a
  // screen taller than config's (the spawn ring is sized for config's diagonal).
  offscreenMult() {
    const { width, height } = this.scale, g = config.game;
    return Math.max(1, Math.hypot(width, height) / Math.hypot(g.width, g.height) / this.cameras.main.zoom);
  }

  ringPoint() {
    const { ringMinRadius, ringMaxRadius } = config.spawn, side = this.run.hordeAngle, half = Phaser.Math.DegToRad(config.events.horde.arcDeg) / 2;
    const angle = side === null ? Phaser.Math.FloatBetween(0, Math.PI * 2) : side + Phaser.Math.FloatBetween(-half, half), r = Phaser.Math.FloatBetween(ringMinRadius, ringMaxRadius) * this.offscreenMult();
    return { x: this.player.x + Math.cos(angle) * r, y: this.player.y + Math.sin(angle) * r };
  }

  // Regular spawn: one enemy, or a whole pack for a pack type; the enemy cap holds for every member.
  // Returns the sprite of a lone enemy.
  spawnPick() {
    const def = this.pickEnemyType();
    if (!def.pack) return this.spawnEnemy(def);
    const { x, y } = this.ringPoint();
    this.spawnPack(def, x, y);
  }

  spawnPack(def, x, y) {
    const n = Phaser.Math.Between(def.packMin, def.packMax), s = def.packSpread;
    for (let i = 0; i < n && this.enemies.countActive(true) < config.spawn.maxEnemies; i++) {
      this.spawnEnemy(def, x + Phaser.Math.FloatBetween(-s, s), y + Phaser.Math.FloatBetween(-s, s));
    }
  }

  // A walker heads for Bartek at `speed` (below 0: away), around water when it is in the way (systems/pathing.js).
  // Bosses wade through the water, so they always walk straight.
  chase(z, speed) {
    const to = speed > 0 && !z.stats.isBoss && this.pathing.steer(z);
    z.routing = !!to;
    if (to) this.physics.moveTo(z, to.x, to.y, speed);
    else this.physics.moveToObject(z, this.player, speed);
  }

  // Time between elites: config, Gwizdek WF-isty and plans (run.player.eliteRate), the stage.
  eliteEveryMs() { return config.elites.everySec * 1000 / (this.run.player.eliteRate * config.stages.eliteRateMult[this.run.stage - 1]); }

  // Walking enemies: they push each other and freeze, squat and moonwalk. A leaper counts only between leaps.
  isWalker(z) {
    const b = z.stats.behavior;
    return b === 'chase' || (b === 'leap' && !z.charge);
  }

  update(time, delta) {
    if (this.dying) return; // die(): only the fall plays
    const run = this.run, total = config.run.durationSec * 1000;
    run.elapsedMs += delta;
    if (this.updateStage(delta)) return; // the last stage done: GameOverScene is starting
    // update() runs after the physics step: a chest picked up in it waits until any level-up cards are picked.
    if (run.screenQueue.length && run.pendingLevelUps === 0) {
      this.screenOpen = run.screenQueue.shift();
      const { scene, data } = this.screenOpen;
      this.scene.pause();
      this.scene.launch(scene, { run, ...data });
      return;
    }
    this.saveMs += delta;
    if (this.saveMs >= config.runSave.everySec * 1000) {
      this.saveMs = 0;
      saveRun(this);
    }

    const { startPerSec, endPerSec, curvePow } = config.spawn;
    run.spawnCooldownMs -= delta;
    run.eliteMs -= delta;
    if (run.spawnCooldownMs <= 0) {
      // Once eliteMs is up, the next lone walker to spawn is an elite.
      const z = this.spawnPick();
      if (z && run.eliteMs <= 0 && this.canBeElite(z.stats)) {
        run.eliteMs = this.eliteEveryMs();
        this.makeElite(z, this.rollEliteTraits());
      }
      const pressure = 1 + run.pressure * config.dda.spawnBonus;
      const from = config.stages.spawnFrom[run.stage - 1], along = from + (1 - from) * Math.min(1, run.stageMs / total);
      run.spawnCooldownMs += 1000 / (Phaser.Math.Linear(startPerSec, endPerSec, along ** curvePow) * run.spawnRateMult * pressure);
    }

    // Bosses walk in at their minute; the banner and the boss music come bannerSec earlier.
    const nextBoss = this.bossQueue[run.nextBoss];
    if (nextBoss && !run.bossAnnounced && run.stageMs >= (nextBoss.appearsAtSec - config.boss.bannerSec) * 1000) {
      run.bossAnnounced = true;
      this.announceBoss(nextBoss);
    }
    if (nextBoss && run.stageMs >= nextBoss.appearsAtSec * 1000) {
      run.nextBoss++;
      run.bossAnnounced = false;
      this.spawnBosses(nextBoss);
    }

    this.updateEvents(delta);
    this.announceEvolutions();

    // Now and then a timed pickup lies down by itself somewhere off screen, a few seconds' walk away.
    const ms = config.pickups.mapSpawn;
    run.mapPickupMs -= delta;
    if (run.mapPickupMs <= 0) {
      run.mapPickupMs += ms.everySec * 1000;
      const angle = Phaser.Math.FloatBetween(0, Math.PI * 2), r = Phaser.Math.FloatBetween(ms.minDist, ms.maxDist);
      this.dropPickup(Phaser.Utils.Array.GetRandom(pickups.filter((d) => d.onMap)),
        this.player.x + Math.cos(angle) * r, this.player.y + Math.sin(angle) * r, ms.lifetimeSec);
    }

    // Every wave.everySec a ring of enemies spawns at once; each wave is bigger. The enemy cap still applies.
    const w = config.wave;
    if (Math.floor(run.stageMs / (w.everySec * 1000)) > run.wave) {
      const count = Math.round((w.baseCount + w.perWave * run.wave) * (1 + run.pressure * config.dda.spawnBonus));
      run.wave++;
      for (let i = 0; i < count; i++) this.spawnEnemy();
    }

    const k = this.keys;
    const x = (k.D.isDown || k.RIGHT.isDown) - (k.A.isDown || k.LEFT.isDown);
    const y = (k.S.isDown || k.DOWN.isDown) - (k.W.isDown || k.UP.isDown);
    this.moveDir.set(x, y).normalize();
    if (!x && !y) this.moveDir.set(this.run.touchMove.x, this.run.touchMove.y); // analog: a small push walks slower
    const pl = this.run.player;
    this.moveDir.scale(pl.speed * (run.elapsedMs < pl.warmupMs ? pl.warmupSpeedMult : 1));
    this.player.setVelocity(this.moveDir.x, this.moveDir.y);
    // A sway while walking (not in the tank, not while a tween turns him, e.g. the Bartkowanie spins).
    const lk = config.look, bobW = Math.PI * 2 * lk.bobHz;
    // On rollers he glides leaning into the way he goes instead, leaving streaks behind.
    const rolling = isEffectActive(run, 'rollers') && run.tankMs <= 0, moving = this.moveDir.lengthSq() > 0, rl = config.pickups.rollers;
    if (!this.tweens.isTweening(this.player)) {
      const sway = rolling ? Math.sign(this.moveDir.x) * rl.leanDeg : Math.sin(run.elapsedMs / 1000 * bobW) * lk.bobDeg;
      this.player.setAngle(moving && run.tankMs <= 0 ? sway : 0);
    }
    this.rollTrailMs = (this.rollTrailMs ?? 0) + delta;
    if (rolling && moving && this.rollTrailMs >= rl.trailEveryMs) {
      this.rollTrailMs = 0;
      const back = this.moveDir.angle() + Math.PI;
      playVfx(this, 'moonwalkTrail', this.player.x + Math.cos(back) * rl.trailBack, this.player.y + Math.sin(back) * rl.trailBack, Phaser.Math.RadToDeg(back));
    }

    if (run.tankMs > 0) {
      run.tankMs = Math.max(0, run.tankMs - delta);
      if (this.moveDir.x) this.player.setFlipX(this.moveDir.x > 0); // the image's barrel points left
      this.tankDustMs = (this.tankDustMs ?? 0) + delta;
      if (this.moveDir.lengthSq() > 0 && this.tankDustMs >= config.tank.dustEveryMs) {
        this.tankDustMs = 0;
        const back = this.moveDir.angle() + Math.PI, d = config.tank.dustBack;
        playVfx(this, 'tankDust', this.player.x + Math.cos(back) * d, this.player.y + Math.sin(back) * d, Phaser.Math.RadToDeg(back));
      }
      if (run.tankMs === 0) this.endTank();
    }

    const { blinkMs, blinkAlpha } = config.player;
    const ended = updateEffects(run, delta);
    if (ended.length) run.flashMs = config.effects.endFlashMs;
    for (const id of ended) {
      const vfx = pickups.find((d) => d.effect === id)?.endVfx; // Mały B grows back in a puff
      if (vfx) playVfx(this, vfx, this.player.x, this.player.y);
    }
    run.flashMs = Math.max(0, run.flashMs - delta);
    // The Arcade body follows the sprite's scale.
    const scale = (run.tankMs > 0 ? this.tankScale : this.baseScale) * pl.scale;
    if (this.player.scaleX !== scale) this.player.setScale(scale);

    const blinking = this.time.now < run.invulnUntilMs || run.flashMs > 0;
    this.player.setAlpha(blinking && Math.floor(this.time.now / blinkMs) % 2 ? blinkAlpha : 1);

    this.run.bubbleMs = Math.max(0, this.run.bubbleMs - delta);
    this.updateBubble();

    // A klapa leaves once it is as far past its start as the spawn ring is wide; it gives no kill.
    const lineRange = config.spawn.ringMaxRadius * 2;
    // Bartkowanie: during squats walkers stand and hop (vertical speed is the derivative of a sine, so no drift);
    // during the moonwalk they walk away from Bartek.
    const bk = config.bartkowanie, squats = isEffectActive(run, 'squats'), moonwalk = isEffectActive(run, 'moonwalk');
    const frozen = isEffectActive(run, 'freeze'), freezeTint = config.pickups.freeze.tint;
    const hopW = Math.PI * 2 * bk.squatHz, hopT = run.elapsedMs / 1000;
    const crowdR2 = config.dda.crowdRadius ** 2, px = this.player.x, py = this.player.y;
    let crowd = 0; // enemies near Bartek, for the hidden pressure
    this.pathing.update(delta);
    this.shieldFx.clear();
    for (const z of this.enemies.getChildren()) {
      if (!z.active) {
        if (z.shadow.visible) z.shadow.setVisible(false);
        continue;
      }
      z.shadow.setVisible(true).setPosition(z.x, z.y + z.displayHeight * lk.shadowY)
        .setDisplaySize(z.displayWidth * lk.shadowW, z.displayWidth * lk.shadowW * lk.shadowFlat);
      if ((z.x - px) ** 2 + (z.y - py) ** 2 < crowdR2) crowd++;
      const walker = this.isWalker(z);
      // A hit flashes it white for a moment; otherwise freeze: walkers stand still in blue (flying klapas and a
      // Sportakus mid-leap are not affected).
      if (z.flashMs > 0) {
        z.flashMs -= delta;
        if (z.flashMs > 0) z.setTintFill(z.flashColor);
        else z.clearTint();
      } else if (walker && (frozen || z.isTinted)) frozen ? z.setTint(freezeTint) : z.clearTint();
      if (walker && frozen) z.setVelocity(0, 0);
      else if (walker && squats) z.setVelocity(0, bk.squatAmp * hopW * Math.cos(hopW * hopT + z.x));
      else if (z.stats.behavior === 'leap' && !moonwalk) updateLeaper(this, z, delta);
      else if (walker && z.knockMs > 0) z.knockMs -= delta; // rammed: flies off with the push it got
      else if (walker) {
        this.chase(z, z.speed * (moonwalk ? -1 : 1));
        z.setAngle(Math.sin(hopT * bobW + z.bobPhase) * lk.bobDeg);
      }
      else if (z.stats.behavior === 'stand') z.setVelocity(0, 0); // a totem
      else if (Phaser.Math.Distance.Between(z.x, z.y, z.startX, z.startY) > lineRange) z.disableBody(true, true);
      else z.angle += z.stats.spinDegPerSec * delta / 1000;
      if (z.stats.isBoss) updateBossPower(this, z, delta);
      if (!z.elite) continue;
      if (walker && !frozen && !squats && !moonwalk) for (const t of z.elite) t.update?.(this, z, delta);
      z.eliteLabel.setPosition(z.x, z.y - z.displayHeight / 2 - config.elites.labelGap);
    }
    this.updatePressure(delta, crowd);
    this.updateDamageNumbers(delta);
    if (squats || moonwalk) this.updateBartkowanieFx(delta, squats);
    this.playerShadow.setPosition(this.player.x, this.player.y + this.player.displayHeight * lk.shadowY)
      .setDisplaySize(this.player.displayWidth * lk.shadowW, this.player.displayWidth * lk.shadowW * lk.shadowFlat);
    this.map.update(delta);
    this.updateWorldChests();
    this.updateSkulls(delta);
    this.updateCloneTrees();
    updateItems(this.run);

    // The scar follows Bartek's head and his size; the tank hides it.
    const sc = config.scar;
    this.scar.setVisible(run.scarred && run.tankMs <= 0).setScale(pl.scale).setAlpha(this.player.alpha)
      .setPosition(this.player.x + sc.offsetX * pl.scale, this.player.y + sc.offsetY * pl.scale);

    // Once a gem is in magnet range it keeps flying to Bartek until picked up.
    const { magnetRadius } = this.run.player, { gemSpeed } = config.xp;
    for (const gem of this.gems.getChildren()) {
      if (!gem.active) continue;
      gem.magnet ||= Phaser.Math.Distance.Between(gem.x, gem.y, this.player.x, this.player.y) <= magnetRadius;
      if (gem.magnet) this.physics.moveToObject(gem, this.player, gemSpeed);
    }

    // Pickups lie still (no magnet), blink, and vanish after their lifetime.
    const pk = config.pickups;
    for (const p of this.pickups.getChildren()) {
      if (!p.active) continue;
      p.ageMs += delta;
      if (p.ageMs >= p.lifetimeMs) { p.disableBody(true, true); continue; }
      if (!p.def.steady) p.setAlpha(Math.floor(p.ageMs / pk.blinkMs) % 2 ? pk.blinkAlpha : 1);
      if (p.waitLeave && Phaser.Math.Distance.Between(p.x, p.y, this.player.x, this.player.y) > config.events.zabka.leaveDist) p.waitLeave = false;
      const ps = p.def.pulse;
      if (ps) {
        p.setScale(1 + (ps.scale - 1) * (0.5 + 0.5 * Math.sin((p.ageMs / ps.ms) * Math.PI * 2)));
        if (p.ageMs - p.glowMs >= ps.everyMs) { p.glowMs = p.ageMs; playVfx(this, ps.vfx, p.x, p.y); }
      }
    }

    for (const { effect, cfg, image } of this.auras) {
      image.setVisible(isEffectActive(run, effect));
      if (!image.visible) continue;
      const pulse = 1 + (cfg.pulseScale - 1) * (0.5 + 0.5 * Math.sin((run.elapsedMs / cfg.pulseMs) * Math.PI * 2));
      image.setPosition(this.player.x, this.player.y).setScale(pulse * pl.scale)
        .setAngle(image.angle + (cfg.spinDegPerSec * delta) / 1000);
      if (cfg.vfx && run.elapsedMs - (image.lastVfxMs ?? -Infinity) >= cfg.vfx.everyMs) {
        image.lastVfxMs = run.elapsedMs;
        const s = cfg.vfx.spread * pl.scale;
        playVfx(this, cfg.vfx.id, this.player.x + Phaser.Math.FloatBetween(-s, s), this.player.y + Phaser.Math.FloatBetween(-s, s * 0.5));
      }
    }

    // Regeneration (Rosół babci) builds up and heals in whole HP, so the HUD numbers stay whole.
    if (pl.regen > 0 && pl.hp < pl.maxHp) {
      run.regenHp += pl.regen * delta / 1000;
      const whole = Math.floor(run.regenHp);
      run.regenHp -= whole;
      pl.hp = Math.min(pl.maxHp, pl.hp + whole);
    }

    // damageSource: the weapon whose hits these are (hurtEnemy counts them per weapon for the end screen).
    for (const w of run.weapons) {
      this.damageSource = w;
      w.def.update(this, w, delta);
    }
    this.damageSource = null;

    // Past the spawn ring there is nothing left to hit; a shotgun pellet stops after its range (b.maxDist).
    const maxDist = config.spawn.ringMaxRadius;
    for (const b of this.bullets.getChildren()) {
      if (!b.active) continue;
      if (Phaser.Math.Distance.Between(b.x, b.y, this.player.x, this.player.y) > maxDist
        || Phaser.Math.Distance.Between(b.x, b.y, b.startX, b.startY) > b.maxDist) b.disableBody(true, true);
    }
  }
}
