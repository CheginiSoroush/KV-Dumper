import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restoreDeadLetters } from '../src/queue.js';

/** Minimal in-memory D1 stand-in covering restoreDeadLetters' statements. */
function mockEnv(deadCount) {
  const dead = Array.from({ length: deadCount }, (_, i) => ({
    id: i + 1, type: 'text', content: `item-${i + 1}`, caption: '', media_group_id: null,
  }));
  const queueRows = [];
  const db1 = {
    prepare(sql) {
      return {
        _args: [],
        bind(...args) { this._args = args; return this; },
        async all() {
          if (sql.startsWith('SELECT id, type, content, caption, media_group_id FROM dead_letter')) {
            return { results: dead.slice(0, this._args[0]) };
          }
          throw new Error(`unexpected all(): ${sql}`);
        },
        _sql: sql,
      };
    },
    async batch(statements) {
      for (const st of statements) {
        if (st._sql.startsWith('INSERT INTO queue')) queueRows.push(st._args[1]);
        else if (st._sql.startsWith('DELETE FROM dead_letter WHERE id IN')) {
          const ids = new Set(st._args);
          for (let i = dead.length - 1; i >= 0; i--) if (ids.has(dead[i].id)) dead.splice(i, 1);
        } else throw new Error(`unexpected batch(): ${st._sql}`);
      }
    },
  };
  return { env: { db1 }, dead, queueRows };
}

test('restore beyond one batch loses nothing', async () => {
  const { env, dead, queueRows } = mockEnv(250);
  const restored = await restoreDeadLetters(env, 100);
  assert.equal(restored, 250);
  assert.equal(queueRows.length, 250);
  assert.equal(dead.length, 0);
});

test('restore of empty dead-letter table is a no-op', async () => {
  const { env, queueRows } = mockEnv(0);
  assert.equal(await restoreDeadLetters(env), 0);
  assert.equal(queueRows.length, 0);
});
