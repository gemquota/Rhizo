import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEngineCommand, queryEngine, type EngineCommand } from '../src/simulation/commands';
import { TerrariumEngine } from '../src/simulation/engine';

/**
 * The serialisable command boundary (worker-migration preparation) must
 * be behaviour-identical to calling the engine directly: same command
 * stream, byte-identical snapshot (modulo savedAt) and metrics.
 */
test('engine commands are identical to direct calls', () => {
  const commands: EngineCommand[] = [
    { type: 'advanceFixedSteps', count: 900 },
    { type: 'setParams', params: { rainfall: 0 } },
    { type: 'applyBrush', tool: 'excavate', gx: 100, gy: 190, species: 'oak', isClick: true },
    { type: 'setActiveFaunaBrush', brush: 'frog' },
    { type: 'applyBrush', tool: 'fauna', gx: 160, gy: 180, species: 'oak', isClick: true },
    { type: 'step', rawDt: 1 / 60 },
    { type: 'stepOnce' },
    { type: 'advanceFixedSteps', count: 600 },
  ];
  // Commands must survive a JSON round-trip unchanged (postMessage-safe).
  const wire = JSON.parse(JSON.stringify(commands)) as EngineCommand[];
  assert.deepEqual(wire, commands);

  const viaCommands = new TerrariumEngine('basin', 'command-boundary');
  for (const command of wire) {
    assert.equal(applyEngineCommand(viaCommands, command).type, 'ok');
  }

  const direct = new TerrariumEngine('basin', 'command-boundary');
  direct.advanceFixedSteps(900);
  direct.params.rainfall = 0;
  direct.applyBrush('excavate', 100, 190, 'oak', true);
  direct.activeFaunaBrush = 'frog';
  direct.applyBrush('fauna', 160, 180, 'oak', true);
  direct.step(1 / 60);
  direct.stepOnce();
  direct.advanceFixedSteps(600);

  const strip = (e: TerrariumEngine) => {
    const snap = { ...e.serializeSnapshot() } as Record<string, unknown>;
    delete snap.savedAt;
    return JSON.stringify(snap);
  };
  assert.equal(strip(viaCommands), strip(direct));
  assert.deepEqual(
    queryEngine(viaCommands, { type: 'metrics' }),
    { type: 'metrics', metrics: direct.computeMetrics() },
  );
  assert.deepEqual(
    queryEngine(viaCommands, { type: 'probe', gx: 160, gy: 200 }),
    { type: 'probe', probe: direct.probeAt(160, 200) },
  );

  // Snapshot restore through the boundary matches a direct restore of
  // the same snapshot, then both keep stepping identically. (Restore
  // quantises fields, so neither equals the pre-snapshot world exactly.)
  const snapshot = strip(direct);
  const restored = new TerrariumEngine('empty', 'unrelated');
  applyEngineCommand(restored, { type: 'restoreSnapshot', snapshot });
  applyEngineCommand(restored, { type: 'advanceFixedSteps', count: 300 });
  const directRestored = new TerrariumEngine('empty', 'unrelated');
  directRestored.restoreSnapshot(snapshot);
  directRestored.advanceFixedSteps(300);
  assert.equal(strip(restored), strip(directRestored));
});
