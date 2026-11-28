// Unit tests for the Wave Start (Bowfa Safespot) solver in sim-core.
const fs = require('fs');
const vm = require('vm');

const src = fs.readFileSync('index.html', 'utf8');
const code = /<script id="sim-core">([\s\S]*?)<\/script>/.exec(src)[1];

const ctx = vm.createContext({
  console, Math, Set, Map, Uint8Array, Infinity, NaN, isNaN, parseInt, parseFloat, JSON
});
vm.runInContext(code, ctx);

const probe = `
const tests = [];
function assert(cond, msg){
  if(!cond) throw new Error('FAIL: ' + msg);
  tests.push('OK: ' + msg);
}

// 1. Sensible tile filtering vs full arena
const fullRegion = createRegion({S:true,W:true,N:true});
const sensible = wsGetCandidateTiles(fullRegion, [], false);
const fullArena = wsGetCandidateTiles(fullRegion, [], true);
assert(sensible.length > 100 && sensible.length < fullArena.length * 0.5,
  'sensible tiles subset (' + sensible.length + ' vs full ' + fullArena.length + ')');
// North pillar classic start tiles must be included
assert(sensible.some(t => t.x === 18 && t.y === 5), 'tile north of North pillar (18,5) is sensible');
assert(sensible.some(t => t.x === 21 && t.y === 8), 'tile east of North pillar (21,8) is sensible');
// Open center far from all pillars should be excluded
assert(!sensible.some(t => t.x === 15 && t.y === 15), 'open center (15,15) excluded in pillar-only mode');

// 2. Active pillars respected + all-dead fallback works
const noPillarRegion = createRegion({S:false,W:false,N:false});
const noPillarTiles = wsGetCandidateTiles(noPillarRegion, [], false);
assert(noPillarTiles.length === ARENA_W * ARENA_H, 'all-dead pillars falls back to all walkable tiles');

const northOnly = solveWaveStart('MOOOOOROO', {S:false,W:false,N:true});
const allPillars = solveWaveStart('MOOOOOROO', {S:true,W:true,N:true});
assert(northOnly.evaluatedCount < allPillars.evaluatedCount,
  'single active pillar evaluates fewer tiles (' + northOnly.evaluatedCount + ' < ' + allPillars.evaluatedCount + ')');

// 3. Nibblers ignored even on HP-aware codes or all-dead pillars
const hpSolved = solveWaveStart('OX1OY2MOOOO007221', {S:true,W:true,N:true});
assert(!hpSolved.error && hpSolved.best, 'HP-aware code solves cleanly');
assert(hpSolved.best.snapshotMobs.every(m => m.type !== 'nibbler'), 'nibblers are ignored');
assert(hpSolved.resolvedPillars.N === false && hpSolved.resolvedPillars.S === true && hpSolved.resolvedPillars.W === true,
  'pillar availability parsed from HP suffix');

// 4. Bowfa scoring hierarchy checks
const rEmpty = scoreWaveStartResult([], [{type:'mager'}], {x:18,y:5}, fullRegion);
assert(rEmpty.score === 0 && rEmpty.verdict === 'FULL SAFESPOT', '0 seeing mobs scores 0');

// 1 Mager (no meleer) vs 1 Ranger (mager trapped) vs 1 Bat (mager trapped)
// Use clear unobstructed positions relative to player at (18,5) (north of N pillar)
const mob = (type, style, atkSpeed, x, y, tick=1) => ({
  type, style, atkSpeed, size: MOB_DEFS[type].size, x, y, firstSightTick: tick
});
const sMagerOnly = scoreWaveStartResult([mob('mager','magic',4,22,5,1)], [mob('ranger','range',4,2,6,1)], {x:18,y:5}, fullRegion);
const sRangerTrappedMager = scoreWaveStartResult([mob('ranger','range',4,22,5,1)], [mob('mager','magic',4,2,6,1)], {x:18,y:5}, fullRegion);
const sBatTrappedMager = scoreWaveStartResult([mob('bat','range',3,22,5,1)], [mob('mager','magic',4,2,6,1)], {x:18,y:5}, fullRegion);
assert(sMagerOnly.score < sBatTrappedMager.score,
  '1 Mager (' + sMagerOnly.score + ') beats 1 Bat when mager trapped (' + sBatTrappedMager.score + ')');
assert(sMagerOnly.score < sRangerTrappedMager.score,
  '1 Mager (' + sMagerOnly.score + ') beats 1 Ranger when mager trapped (' + sRangerTrappedMager.score + ')');

// 1 Mager WITH trapped Meleer vs 1 Bat / 1 Meleer / 1 Ranger
const sMagerWithTrappedMeleer = scoreWaveStartResult(
  [mob('mager','magic',4,22,5,1)],
  [mob('meleer','melee',4,18,14,1)],
  {x:18,y:5}, fullRegion
);
const sMeleerOnly = scoreWaveStartResult(
  [mob('meleer','melee',4,14,5,1)],
  [mob('mager','magic',4,18,14,1)],
  {x:18,y:5}, fullRegion
);
assert(sMagerWithTrappedMeleer.score > sMagerOnly.score + 10,
  '1 Mager + trapped Meleer penalized for dig risk (' + sMagerWithTrappedMeleer.score + ' vs ' + sMagerOnly.score + ')');
assert(sMeleerOnly.score < sMagerWithTrappedMeleer.score,
  '1 Meleer (' + sMeleerOnly.score + ') beats 1 Mager + trapped Meleer (' + sMagerWithTrappedMeleer.score + ')');
assert(sBatTrappedMager.score < sMagerWithTrappedMeleer.score,
  '1 Bat (' + sBatTrappedMager.score + ') beats 1 Mager + trapped Meleer (' + sMagerWithTrappedMeleer.score + ')');

// Out-of-Bowfa-range seeing mob (cannot hit back -> must move to progress wave)
const sMagerOutOfRange = scoreWaveStartResult(
  [mob('mager','magic',4,3,5,1)], // dist 12 from (18,5), unobstructed
  [mob('ranger','range',4,18,14,1)],
  {x:18,y:5}, fullRegion
);
assert(sMagerOutOfRange.hittableSeeingCount === 0 && sMagerOutOfRange.verdict === 'OUT OF RANGE',
  '1 Mager at dist 12 is flagged OUT OF RANGE (score=' + sMagerOutOfRange.score + ')');
assert(sRangerTrappedMager.score < sMagerOutOfRange.score && sBatTrappedMager.score < sMagerOutOfRange.score,
  'killable Ranger (' + sRangerTrappedMager.score + ') and Bat (' + sBatTrappedMager.score + ') beat unreachable Mager (' + sMagerOutOfRange.score + ')');

// Blob + anything penalized heavily compared to single style
const sBlobPlusRanger = scoreWaveStartResult(
  [mob('blob','blob',3,22,5,1), mob('ranger','range',4,22,2,2)],
  [],
  {x:18,y:5}, fullRegion
);
const sRangerPlusBat = scoreWaveStartResult(
  [mob('ranger','range',4,22,5,1), mob('bat','range',3,22,2,2)],
  [],
  {x:18,y:5}, fullRegion
);
assert(sRangerPlusBat.score < sBlobPlusRanger.score,
  'same-style Ranger+Bat (' + sRangerPlusBat.score + ') beats Blob+Ranger (' + sBlobPlusRanger.score + ')');
assert(sBlobPlusRanger.verdict === 'BLOB MIX', 'Blob+Ranger labeled BLOB MIX');
assert(sMagerOutOfRange.score < sBlobPlusRanger.score,
  'unreachable 1 Mager (' + sMagerOutOfRange.score + ') still beats Blob+Ranger (' + sBlobPlusRanger.score + ')');

// Same-tick vs off-tick Mager + Ranger
const sMR_offTick = scoreWaveStartResult(
  [mob('mager','magic',4,22,5,1), mob('ranger','range',4,22,2,2)],
  [],
  {x:18,y:5}, fullRegion
);
const sMR_sameTick = scoreWaveStartResult(
  [mob('mager','magic',4,22,5,1), mob('ranger','range',4,22,2,5)],
  [],
  {x:18,y:5}, fullRegion
);
assert(sMR_offTick.score < sMR_sameTick.score && sMR_sameTick.sameTickConflict,
  'off-tick M+R (' + sMR_offTick.score + ') beats same-tick M+R (' + sMR_sameTick.score + ')');

// 5. Meleer dig is NOT triggered during wave-start settling (meleer south of N pillar at slot 5: {17,18})
const trappedMeleerWave = solveWaveStart('OOOOXOOOO', {S:true,W:true,N:true});
const northSafespot = trappedMeleerWave.results['19,5'];
assert(northSafespot && northSafespot.seeingCount === 0 && northSafespot.settledTick < 25,
  'trapped meleer settles behind pillar without digging (seeing=' + northSafespot.seeingCount + ', T+' + northSafespot.settledTick + ')');

// 6. Real Inferno wave 63 smoke test
const w63 = solveWaveStart('MRXBYOOOO', {S:true,W:true,N:true});
assert(w63.best && w63.best.snapshotMobs.length === 5, 'Wave 63 snapshot captures all 5 mobs');
tests.push('INFO: Wave 63 best=(' + w63.best.x + ',' + w63.best.y + ') seeing=' + w63.best.seeingCount + ' score=' + w63.best.score + ' verdict=' + w63.best.verdict);

// 7. Specific wave random spawn generator (waves 1–66)
const waveKeys = Object.keys(INFERNO_WAVES).map(Number);
assert(waveKeys.length === 62, 'all 62 non-nibbler Inferno waves (1-66 minus 3,8,17,34) defined');
assert(!INFERNO_WAVES[3] && !INFERNO_WAVES[8] && !INFERNO_WAVES[17] && !INFERNO_WAVES[34], 'nibbler-only transition waves omitted');
const rng = mulberry32(6363);
for (const [w, expectedTypes] of [
  [63, ['blob','blob','mager','meleer','ranger']],
  [62, ['bat','bat','blob','mager','meleer','ranger']],
  [60, ['blob','mager','meleer','ranger']],
  [56, ['blob','blob','mager','ranger']],
  [66, ['mager','mager']],
]) {
  const code = generateWaveSpawnCode(w, rng);
  const parsed = parseSpawnCode(code);
  assert(!parsed.error && parsed.hasIndexInfo && !parsed.hasPillarHp, 'wave ' + w + ' code parses cleanly (' + code + ')');
  const got = parsed.spawns.filter(s => s.type !== 'nothing').map(s => s.type).sort();
  assert(JSON.stringify(got) === JSON.stringify(expectedTypes), 'wave ' + w + ' has exact monsters: ' + got.join(','));
}

// 8. Multi-step Bowfa solve lookahead
const laRng = mulberry32(42);
for (const w of [63, 62, 60, 56]) {
  const code = generateWaveSpawnCode(w, laRng);
  const solved = solveWaveStart(code, {S:true,W:true,N:true}, {withLookahead:true});
  assert(solved.best && solved.best.plan, 'Wave ' + w + ' (' + code + ') produces a solve plan');
  assert(solved.best.plan.solved, 'Wave ' + w + ' best plan solves all mobs (' + solved.best.plan.steps.length + ' steps)');
  assert(solved.best.plan.peakStepScore >= solved.best.score, 'peakStepScore >= startScore');
  const killedCount = solved.best.plan.steps.filter(s => !!s.killTarget).length;
  assert(killedCount === INFERNO_WAVES[w].length, 'Wave ' + w + ' kills all ' + INFERNO_WAVES[w].length + ' mobs (killed ' + killedCount + ')');
  tests.push('INFO: Lookahead W' + w + ' best=(' + solved.best.x + ',' + solved.best.y + ') start=' + solved.best.score + ' peak=' + solved.best.plan.peakStepScore + ' solve=' + solved.best.plan.combinedScore + ' steps=' + solved.best.plan.steps.length);
}

// 9. Meleer dig tracking during a long Mager kill
const digWave = solveWaveStart('OOOOXOOOM', {S:true,W:true,N:true}, {withLookahead:true});
const magerStartUnreachableMeleer = Object.values(digWave.results).find(
  r => r.seeingCount === 1 && r.seeing[0].type === 'mager' && r.hittableSeeingCount === 1 && r.hittableTrappedCount === 0
);
if (magerStartUnreachableMeleer) {
  const plan = wsPlanSolve(magerStartUnreachableMeleer, createRegion({S:true,W:true,N:true}));
  assert(plan.steps[0].dugDuringKill === true, 'unreachable trapped Meleer digs during 44t Mager kill');
}
const magerStartHittableMeleer = Object.values(digWave.results).find(
  r => r.seeingCount === 1 && r.seeing[0].type === 'mager' && r.hittableSeeingCount === 1 && r.hittableTrappedCount > 0
);
if (magerStartHittableMeleer) {
  const plan = wsPlanSolve(magerStartHittableMeleer, createRegion({S:true,W:true,N:true}));
  assert(plan.steps[0].killTarget.type === 'meleer' && plan.steps[0].killTarget.trappedTarget === true && !plan.steps[0].dugDuringKill,
    'hittable trapped Meleer is sniped before 44t Mager to prevent dig');
}

// 10. No suicidal cross-pillar sprints through multi-style fire (regression: Y6OM3OX2Y1R5B4O) + dug Meleer cardinal step-off
const spicyWave = solveWaveStart('Y6OM3OX2Y1R5B4O', {S:true,W:true,N:true}, {withLookahead:true});
assert(spicyWave.best && spicyWave.best.plan && spicyWave.best.plan.solved, 'Y6OM3OX2Y1R5B4O produces full solve');
const maxRunTicks = Math.max(...spicyWave.best.plan.steps.map(s => s.moveTicks || 0));
assert(maxRunTicks <= 4, 'Y6OM3OX2Y1R5B4O avoids suicidal cross-arena sprint (max moveTicks=' + maxRunTicks + ')');
// Verify dug Meleer overlapping player steps off cardinally so player can kill it 1v1 without moving
const dugMob = hlCreateMob('meleer', 18, 5, 99);
wsPlaceDugMeleer(dugMob, {x:18, y:5, size:1}, fullRegion, [dugMob]);
const dugSettled = wsSimulateMoveAndSettle([dugMob], {x:18, y:5}, {x:18, y:5}, fullRegion);
assert(dugSettled.seeingCount === 1 && !collisionMath(dugSettled.seeing[0].x, dugSettled.seeing[0].y, dugSettled.seeing[0].size, 18, 5, 1),
  'dug Meleer steps off player so you can stay put and kill it 1v1');

// 11. Waiting behind pillar for Meleer dig when safespotted (regression: Y5OOM3OY6B2R1X4)
const waitDigWave = solveWaveStart('Y5OOM3OY6B2R1X4', {S:true,W:true,N:true}, {withLookahead:true});
assert(waitDigWave.best && waitDigWave.best.plan && waitDigWave.best.plan.solved, 'Y5OOM3OY6B2R1X4 solves completely');
const waitStep = waitDigWave.best.plan.steps.find(s => s.action === 'wait-dig-kill');
assert(!!waitStep && waitStep.killTarget.type === 'meleer' && waitStep.seeingCount === 1,
  'Y5OOM3OY6B2R1X4 waits for Meleer dig behind pillar instead of risking dig during Mager kill');
assert(waitDigWave.best.plan.peakStepScore < 23,
  'waiting for dig lowers peak danger to ' + waitDigWave.best.plan.peakStepScore + ' (vs 23)');

// 12. Mager secondary melee (max 52 through prayer) heavily penalized & off-tick flick beats 1t alt
const sMagerMeleeAdj = scoreWaveStartResult(
  [mob('mager','magic',4,19,5,1)], // SW=(19,5) -> x=19..22, y=2..5 -> dist 1 from (18,5)
  [],
  {x:18,y:5}, fullRegion
);
assert(sMagerMeleeAdj.score >= 55 && sMagerMeleeAdj.tier === 'bad' && sMagerMeleeAdj.verdict === 'MAGE MELEE!',
  'Mager melee range heavily penalized (score=' + sMagerMeleeAdj.score + ', verdict=' + sMagerMeleeAdj.verdict + ')');
assert(sMR_offTick.score < sBlobPlusRanger.score,
  'off-tick M+R (' + sMR_offTick.score + ') beats 1t-alt Blob+Ranger (' + sBlobPlusRanger.score + ')');
assert(sBlobPlusRanger.score < sMR_sameTick.score,
  '1t-alt Blob+Ranger (' + sBlobPlusRanger.score + ') beats same-tick M+R (' + sMR_sameTick.score + ')');

// 12b. Bat + Blob warns cannot 1t-alt, is milder than Blob+Ranger (fast Bat burst), and Blob on multi-style is heavily penalized
const sBatBlob = scoreWaveStartResult([mob('bat','range',3,22,5,1), mob('blob','blob',3,22,2,2)], [], {x:18,y:5}, fullRegion);
const fgBatBlob = wsBuildFlickGuide([mob('bat','range',3,22,5,1), mob('blob','blob',3,22,2,2)], {x:18,y:5}, {x:18,y:5}, false, null);
assert(sBatBlob.score >= 42 && sBatBlob.score < sBlobPlusRanger.score && fgBatBlob && fgBatBlob.type === 'bat-blob',
  'Bat+Blob (' + sBatBlob.score + ') beats Blob+Ranger (' + sBlobPlusRanger.score + ') and warns cannot 1t-alt (' + (fgBatBlob && fgBatBlob.label) + ')');
const sMultiPlusBlob = scoreWaveStartResult(
  [mob('mager','magic',4,22,5,1), mob('meleer','melee',4,17,5,3), mob('blob','blob',3,22,2,1)],
  [], {x:18,y:5}, fullRegion
);
assert(sMultiPlusBlob.score >= 74 && sMultiPlusBlob.score > sBlobPlusRanger.score,
  'Mager+Meleer+Blob (' + sMultiPlusBlob.score + ') heavily penalized above Blob+Ranger (' + sBlobPlusRanger.score + ')');

// 12c. Custom weight overrides & reset
wsApplyWeightOverrides({ conflictPairOffTick: { 'mager+ranger': 25 }, blobPlusFixedBase: { ranger: 80 } });
assert(WAVE_START_WEIGHTS.conflictPairOffTick['mager+ranger'] === 25 && WAVE_START_WEIGHTS.blobPlusFixedBase.ranger === 80,
  'wsApplyWeightOverrides updates live weights');
wsResetWeightsToDefaults();
assert(WAVE_START_WEIGHTS.conflictPairOffTick['mager+ranger'] === DEFAULT_WAVE_START_WEIGHTS.conflictPairOffTick['mager+ranger'],
  'wsResetWeightsToDefaults restores defaults');

// 13. North & South pillar stack off-tick solver + flick guide
const nStackStart = wsEvaluateSnapshot(
  [hlCreateMob('ranger', 18, 11, 1), hlCreateMob('mager', 18, 15, 2)],
  {x:18, y:5, size:1}, fullRegion, 0, null
);
const nPlan = wsPlanSolve(nStackStart, fullRegion);
const nStep2 = nPlan.steps[1];
assert(nStep2 && nStep2.flickGuide && (nStep2.flickGuide.type === 'offtick-1t' || nStep2.flickGuide.type === 'offtick-2t'),
  'North pillar R+M stack finds clean off-tick (' + (nStep2 && nStep2.flickGuide && nStep2.flickGuide.label) + ', setup=' + JSON.stringify(nStep2 && nStep2.setupPos) + ' -> ' + (nStep2 && nStep2.x + ',' + nStep2.y) + ')');

const sStackStart = wsEvaluateSnapshot(
  [hlCreateMob('ranger', 11, 21, 1), hlCreateMob('mager', 11, 18, 2)],
  {x:11, y:25, size:1}, fullRegion, 0, null
);
const sPlan = wsPlanSolve(sStackStart, fullRegion);
const sStep2 = sPlan.steps[1];
assert(sStep2 && sStep2.flickGuide && (sStep2.flickGuide.type === 'offtick-1t' || sStep2.flickGuide.type === 'offtick-2t'),
  'South pillar R+M stack finds clean off-tick (' + (sStep2 && sStep2.flickGuide && sStep2.flickGuide.label) + ', setup=' + JSON.stringify(sStep2 && sStep2.setupPos) + ' -> ' + (sStep2 && sStep2.x + ',' + sStep2.y) + ')');

// 14. Sniping trapped Meleer while safely camping 1 prayer instead of freeing body-blocked Mager (regression: X1B2OM3Y5OR6OY4 @ 10,23)
const trapSnipeWave = solveWaveStart('X1B2OM3Y5OR6OY4', {S:true,W:true,N:true}, {withLookahead:true});
const tile1023 = trapSnipeWave.ranked.find(r => r.x === 10 && r.y === 23);
assert(tile1023 && tile1023.plan && tile1023.plan.solved, 'X1B2OM3Y5OR6OY4 @(10,23) produces full solve');
const meleerStep = tile1023.plan.steps.find(s => s.killTarget && s.killTarget.type === 'meleer');
const magerStep = tile1023.plan.steps.find(s => s.killTarget && s.killTarget.type === 'mager');
assert(meleerStep && meleerStep.killTarget.trappedTarget === true && magerStep && meleerStep.stepNum < magerStep.stepNum,
  'X1B2OM3Y5OR6OY4 @(10,23) snipes trapped Meleer (step ' + (meleerStep && meleerStep.stepNum) + ') before freeing Mager (step ' + (magerStep && magerStep.stepNum) + ')');
assert(!tile1023.plan.hasDigEvent && tile1023.plan.peakStepScore <= 22,
  'X1B2OM3Y5OR6OY4 @(10,23) avoids Meleer dig with peak danger ' + tile1023.plan.peakStepScore);

// 15. Inferno Trainer URL builder (exact coordinate offset +10,+13 via importSpawn +11,+14 => x-1,y-1)
const itRes = buildInfernoTrainerUrl('X1B2OM3Y5OR6OY4');
assert(!itRes.error && itRes.total === 6, 'buildInfernoTrainerUrl parses all 6 mobs from X1B2OM3Y5OR6OY4');
assert(itRes.url === 'https://infernotrainer.com/?wave=74&mager=[[23,12]]&ranger=[[23,25]]&melee=[[1,5]]&blob=[[22,5]]&bat=[[16,17],[15,28]]&copyable',
  'buildInfernoTrainerUrl matches InfernoTrainer importSpawn coordinates exactly');
const itEmpty = buildInfernoTrainerUrl('OOOOOOOOO');
assert(!!itEmpty.error, 'buildInfernoTrainerUrl rejects all-empty spawn code');

// 16. Nibbler freeze-and-run start finder
const nibWave = solveWaveStart('X1B2OM3Y5OR6OY4', {S:true,W:true,N:true}, {withLookahead:true, checkNibFreeze:true});
assert(nibWave.checkedNibFreeze && nibWave.freezeStarts && nibWave.freezeStarts.length > 0,
  'X1B2OM3Y5OR6OY4 finds safe nibbler freeze start(s) (' + (nibWave.freezeStarts && nibWave.freezeStarts.length) + ')');
const bestNib = nibWave.freezeStarts[0];
assert(bestNib.isFreezeStart && bestNib.castSafe && bestNib.runSafe && bestNib.plan && bestNib.plan.solved,
  'X1B2OM3Y5OR6OY4 best freeze start (' + bestNib.castPos.x + ',' + bestNib.castPos.y + ')->(' + bestNib.x + ',' + bestNib.y + ') is cast-safe, run-safe, and solves cleanly (solve=' + bestNib.plan.combinedScore + ')');
assert(bestNib.plan.combinedScore <= 24,
  'X1B2OM3Y5OR6OY4 freeze start keeps clean solve score (' + bestNib.plan.combinedScore + ')');

const magicTileWave = solveWaveStart('Y5OOM3OY6B2R1X4', {S:true,W:true,N:true}, {withLookahead:true, checkNibFreeze:true});
assert(magicTileWave.freezeStarts.length > 0 && magicTileWave.freezeStarts[0].castPos.x === 17 && magicTileWave.freezeStarts[0].castPos.y === 5,
  'Y5OOM3OY6B2R1X4 finds classic Magic Tile (17,5) freeze start -> (' + (magicTileWave.freezeStarts[0] && magicTileWave.freezeStarts[0].x + ',' + magicTileWave.freezeStarts[0].y) + ')');

// 17. Bat killed before Blob on Blob+Bat, and Blob+Bat (12,25) beats Mager+Meleer+Blob (19,2) on M3OX4B2R5OOY1O
const batBlobWave = solveWaveStart('M3OX4B2R5OOY1O', {S:true,W:true,N:true}, {withLookahead:true});
const r1225 = batBlobWave.results['12,25'];
const r1902 = batBlobWave.results['19,2'];
assert(r1225 && r1902 && r1225.score < r1902.score - 20,
  'M3OX4B2R5OOY1O: Blob+Bat (12,25 score=' + r1225.score + ') clearly beats Mager+Meleer+Blob (19,2 score=' + r1902.score + ')');
const p1225 = r1225.plan || wsPlanSolve(r1225, fullRegion);
assert(p1225.steps[0].killTarget.type === 'bat' && p1225.steps[1].killTarget.type === 'blob',
  'M3OX4B2R5OOY1O @(12,25) bursts Bat first (step 1) before splitting Blob (step 2)');

// 18. Snipe trapped Meleer at Step 1 before its dig timer expires (regression: Y5M6R3OOOB1Y4X2 @(17,6))
const meleerSnipeWave = solveWaveStart('Y5M6R3OOOB1Y4X2', {S:true,W:true,N:true}, {withLookahead:true});
const r176 = meleerSnipeWave.results['17,6'];
assert(r176 && r176.plan && r176.plan.solved, 'Y5M6R3OOOB1Y4X2 @(17,6) produces full solve');
assert(r176.plan.steps[0].killTarget.type === 'meleer' && r176.plan.steps[0].killTarget.trappedTarget === true && !r176.plan.hasDigEvent,
  'Y5M6R3OOOB1Y4X2 @(17,6) snipes trapped Meleer at Step 1 while praying Range to prevent dig (solve=' + r176.plan.combinedScore + ')');

// 19. Blob T+1 scan still fires on T+4 behind pillar: penalizes Melee+Blob cast (50/50) & T+4 conflict
const blobMeleeFreeze = wsSimulateFreezeStart(parseSpawnCode('OOXOBOOOO'), {x:17, y:6}, {x:18, y:5}, fullRegion);
if (blobMeleeFreeze.castBlob && blobMeleeFreeze.castPrayer === 'melee') {
  assert(!blobMeleeFreeze.castSafe, 'Melee + Blob cast flagged unsafe due to 50/50 queued T+4 Blob hit');
}

// 20. Watch Plan timeline builder covers all steps, freeze cast tick, and wave clear
const watchFrames = wsBuildWatchFrames(tile1023, parseSpawnCode('X1B2OM3Y5OR6OY4'), fullRegion);
assert(watchFrames.length > 10 && watchFrames[0].phase === 'spawn' && watchFrames[watchFrames.length - 1].phase === 'clear',
  'wsBuildWatchFrames builds full multi-step timeline (' + watchFrames.length + ' frames, spawn -> clear)');
const stepNumsCovered = new Set(watchFrames.map(f => f.stepNum));
assert(stepNumsCovered.size === tile1023.plan.steps.length,
  'wsBuildWatchFrames covers all ' + tile1023.plan.steps.length + ' steps of solve plan');
const freezeWatchFrames = wsBuildWatchFrames(magicTileWave.freezeStarts[0], parseSpawnCode('Y5OOM3OY6B2R1X4'), fullRegion);
assert(freezeWatchFrames.some(f => f.isCastTick && f.player.x === 17 && f.player.y === 5),
  'wsBuildWatchFrames includes T+1 Ice Barrage cast frame on Magic Tile (17,5)');

// 21. Same-ticked Blobs penalized much less than off-ticked Blobs (regression: OB4OX5B3R1OM2O @(19,22))
const sTwoBlobsSynced = scoreWaveStartResult(
  [mob('blob','blob',3,22,5,1), mob('blob','blob',3,22,2,1)], [], {x:18,y:5}, fullRegion
);
const sTwoBlobsOffTick = scoreWaveStartResult(
  [mob('blob','blob',3,22,5,1), mob('blob','blob',3,22,2,2)], [], {x:18,y:5}, fullRegion
);
assert(sTwoBlobsSynced.verdict === 'SYNCED BLOBS' && sTwoBlobsSynced.score <= sTwoBlobsOffTick.score - 10,
  'same-ticked 2 Blobs (' + sTwoBlobsSynced.score + ', ' + sTwoBlobsSynced.verdict + ') beat off-ticked 2 Blobs (' + sTwoBlobsOffTick.score + ')');
const ob4Tile = wsSimulateTile(parseSpawnCode('OB4OX5B3R1OM2O'), {x:19,y:22}, fullRegion);
assert(ob4Tile.verdict === 'SYNCED BLOBS' && ob4Tile.score === 25,
  'OB4OX5B3R1OM2O @(19,22) recognizes both T+1 Blobs as SYNCED BLOBS with no penalty for 2nd Blob out of range (score=' + ob4Tile.score + ')');

// 22. Exact OSRS BFS shortest path around pillars (regression: (19,22) -> (12,25) in 7 tiles / 4t run, not 9 tiles / 5t)
const spPath = wsComputePlayerPath(19, 22, 12, 25, fullRegion);
assert(spPath.length === 7 && Math.ceil(spPath.length / 2) === 4,
  'wsComputePlayerPath routes (19,22)->(12,25) around South pillar in 7 tiles / 4t run (got ' + spPath.length + ' tiles)');

// 23. Active Mager revive risk: OB4OX5B3R1OM2O @(18,5) kills Mager 1v1 on Step 3 instead of giving Mager 6 revive rolls while killing Ranger
const ob4_185 = wsSimulateTile(parseSpawnCode('OB4OX5B3R1OM2O'), {x:18, y:5}, fullRegion);
const ob4Plan = wsPlanSolve(ob4_185, fullRegion);
assert(ob4Plan.solved && ob4Plan.steps[2] && ob4Plan.steps[2].killTarget.type === 'mager' && ob4Plan.steps[2].seeingCount === 1,
  'OB4OX5B3R1OM2O @(18,5) kills Mager 1v1 on Step 3 (avoiding mid-flick revives)');

// 24. Multi-step RuneLite tilemarker export (deduplicates tiles, includes Cast/Start/Align/Steps)
const tmFreeze = buildWaveStartTilemarkers(nibWave.freezeStarts[0]);
assert(tmFreeze.length >= 3 && tmFreeze[0].regionId === 9043 && tmFreeze[0].label.startsWith('Cast'),
  'buildWaveStartTilemarkers exports Cast + Start + Step markers (' + tmFreeze.map(m => m.label).join(' | ') + ')');
assert(tmFreeze[0].regionX === nibWave.freezeStarts[0].castPos.x + 16 && tmFreeze[0].regionY === 47 - nibWave.freezeStarts[0].castPos.y,
  'buildWaveStartTilemarkers maps Inferno regionX/regionY accurately');
const tmStack = buildWaveStartTilemarkers({x:18, y:5, plan: nPlan});
assert(tmStack.some(m => m.label.includes('Align')),
  'buildWaveStartTilemarkers includes behind-pillar Align tilemarker when setupPos is used');

// 25. Freeze start targeting top stationary tile is not crowded out by 1t moves (regression: OY4OM2B6X5OR1Y3)
const oy4Wave = solveWaveStart('OY4OM2B6X5OR1Y3', {S:true,W:true,N:true}, {withLookahead:true, checkNibFreeze:true});
assert(oy4Wave.freezeStarts.length > 0 && oy4Wave.freezeStarts[0].x === 20 && oy4Wave.freezeStarts[0].y === 5 && oy4Wave.freezeStarts[0].plan.combinedScore <= 20,
  'OY4OM2B6X5OR1Y3 finds Magic Tile freeze -> (20,5) matching best stationary solve (solve=' + (oy4Wave.freezeStarts[0] && oy4Wave.freezeStarts[0].plan.combinedScore) + ')');

// 26. Safe 1-prayer mob lure & return as its own step (regression: OX2M4Y3Y1OR5OB6 @(19,5) drags far Mager via Step 2 Lure (20,5) -> Step 3 (18,5))
const lureTile = wsSimulateTile(parseSpawnCode('OX2M4Y3Y1OR5OB6'), {x:19, y:5}, fullRegion);
const lurePlan = wsPlanSolve(lureTile, fullRegion);
assert(lurePlan.solved && lurePlan.steps[1] && lurePlan.steps[1].action === 'lure' && lurePlan.steps[2] && lurePlan.steps[2].killTarget.type === 'mager' && lurePlan.steps[2].seeingCount === 1,
  'OX2M4Y3Y1OR5OB6 @(19,5) shows dedicated Step 2 Lure (' + (lurePlan.steps[1] && lurePlan.steps[1].x + ',' + lurePlan.steps[1].y) + ') -> Step 3 1v1 Mager (' + (lurePlan.steps[2] && lurePlan.steps[2].x + ',' + lurePlan.steps[2].y) + ') (peak=' + lurePlan.peakStepScore + ')');
assert(lurePlan.steps[3] && lurePlan.steps[3].y <= 4 && !lurePlan.steps[3].seeing.some(m => m.type === 'bat'),
  'OX2M4Y3Y1OR5OB6 @(19,5) Step 4 uses Bat safespot (' + (lurePlan.steps[3] && lurePlan.steps[3].x + ',' + lurePlan.steps[3].y) + ') instead of walking into 3t Bat range');
const batKillSteps = lurePlan.steps.filter(s => s.killTarget && s.killTarget.type === 'bat');
assert(batKillSteps.length === 2 && batKillSteps.every(s => s.killTarget.trappedTarget === true),
  'OX2M4Y3Y1OR5OB6 @(19,5) snipes both Bats from Bat safespot without taking Bat hits');
assert(lurePlan.steps[3].score === 60 && batKillSteps.every(s => s.score === 18),
  'OX2M4Y3Y1OR5OB6 @(19,5) does not penalize out-of-range Blob while hitting Ranger (60) or sniping trapped Bats (18)');

// 27. Move-kill steps branch across all kill candidates (regression: X5B1R4OOOOM3B2 Step 3 kills Mager directly without pulling 2nd Blob)
const x5Wave = solveWaveStart('X5B1R4OOOOM3B2', {S:true,W:true,N:true}, {withLookahead:true});
const x5Step3 = x5Wave.best && x5Wave.best.plan && x5Wave.best.plan.steps[2];
assert(x5Step3 && x5Step3.killTarget && x5Step3.killTarget.type === 'mager' && x5Step3.seeing.filter(m => m.type === 'blob').length === 1,
  'X5B1R4OOOOM3B2 Step 3 (' + (x5Step3 && x5Step3.x + ',' + x5Step3.y) + ') kills Mager against only 1 Blob without pulling 2nd Blob (peak=' + (x5Wave.best && x5Wave.best.plan.peakStepScore) + ')');

// 28. Clean 1-tick off-tick Mager + Ranger + Blob stacks recognized as 1t-alt (both R+B+M and B-front+R+M), while 2t off-tick / Melee+Blob stay HEAVY MULTI
const sMRB_1t = scoreWaveStartResult(
  [mob('mager','magic',4,22,5,1), mob('ranger','range',4,22,2,2), mob('blob','blob',3,20,2,1)], [], {x:18,y:5}, fullRegion
);
const sMRB_2t = scoreWaveStartResult(
  [mob('mager','magic',4,22,5,1), mob('ranger','range',4,22,2,3), mob('blob','blob',3,20,2,1)], [], {x:18,y:5}, fullRegion
);
assert(sMRB_1t.verdict === '1T ALT STACK' && sMRB_1t.recommendedPrayer === 'alt' && sMRB_1t.score === 66 && sMRB_1t.score < sMRB_2t.score,
  '1t off-tick M+R+Blob (' + sMRB_1t.score + ', ' + sMRB_1t.verdict + ') beats un-alternatable 2t off-tick M+R+Blob (' + sMRB_2t.score + ', ' + sMRB_2t.verdict + ')');
const rbmStack = wsEvaluateSnapshot(
  [hlCreateMob('ranger',18,11,1), hlCreateMob('blob',18,14,2), hlCreateMob('mager',18,18,3)], {x:18,y:5,size:1}, fullRegion, 0, null
);
const rbmPlan = wsPlanSolve(rbmStack, fullRegion);
assert(rbmPlan.steps[1] && rbmPlan.steps[1].verdict === '1T ALT STACK' && rbmPlan.steps[1].flickGuide && rbmPlan.steps[1].flickGuide.type === 'blob-alt' && rbmPlan.steps[1].flickGuide.label === '1t Alternate (M+R + Blob)',
  'N-pillar R+B+M stack solves with clean 1t Alternate (M+R + Blob) guide (peak=' + rbmPlan.peakStepScore + ')');
const brmStack = wsEvaluateSnapshot(
  [hlCreateMob('blob',18,11,1), hlCreateMob('ranger',18,14,2), hlCreateMob('mager',18,18,3)], {x:18,y:5,size:1}, fullRegion, 0, null
);
const brmPlan = wsPlanSolve(brmStack, fullRegion);
assert(brmPlan.steps[1] && brmPlan.steps[1].verdict === '1T ALT STACK' && brmPlan.steps[1].flickGuide && brmPlan.steps[1].flickGuide.type === 'blob-alt',
  'N-pillar B(front)+R+M stack solves with 1-north-2-west 1t Alternate (M+R + Blob) guide (peak=' + brmPlan.peakStepScore + ')');

globalThis.__tests = tests;
`;

vm.runInContext(probe, ctx);
for (const line of ctx.__tests) console.log(line);
