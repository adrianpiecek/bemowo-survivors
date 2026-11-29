// Timed effects on run.player, kept in run.effects. Time counts only while GameScene runs, so pauses do not eat it.
// An effect def is { id, durationMs, apply(player) }: apply changes stats the same way upgrades do.

// Starts the effect, or only refreshes its time when it is already active (strength never stacks).
// The duration stat (Karnet na siłownię) makes every timed effect last longer.
export function addEffect(run, def) {
  const active = run.effects[def.id], durationMs = def.durationMs * run.player.duration;
  if (active) {
    active.remainingMs = active.durationMs = durationMs;
    return;
  }
  const pl = run.player, before = { ...pl };
  def.apply(pl);
  run.effects[def.id] = { remainingMs: durationMs, durationMs, changed: changedFields(pl, before) };
}

// The fields of obj that differ from `before` (a copy made earlier): { key: { before, after } }.
export function changedFields(obj, before) {
  const changed = {};
  for (const k of Object.keys(obj)) if (obj[k] !== before[k]) changed[k] = { before: before[k], after: obj[k] };
  return changed;
}

// Takes those changes back. Untouched since: the exact old value. Changed meanwhile (an upgrade): only the change's part.
export function revertFields(obj, changed) {
  for (const [k, { before, after }] of Object.entries(changed)) obj[k] = obj[k] === after ? before : obj[k] - (after - before);
}

// Counts effects down; returns the ids that ended this frame.
export function updateEffects(run, delta) {
  const ended = [];
  for (const [id, e] of Object.entries(run.effects)) {
    e.remainingMs -= delta;
    if (e.remainingMs > 0) continue;
    revertFields(run.player, e.changed);
    delete run.effects[id];
    ended.push(id);
  }
  return ended;
}

export function isEffectActive(run, id) {
  return id in run.effects;
}
