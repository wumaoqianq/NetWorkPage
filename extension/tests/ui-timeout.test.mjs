import test from 'node:test';
import assert from 'node:assert/strict';
import { send } from '../ui.js';

test('后台没有回执时，收藏交互在有界时间内转入核对状态', async context => {
  const original = globalThis.chrome;
  context.after(() => { globalThis.chrome = original; });
  context.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.chrome = { runtime: { sendMessage: () => new Promise(() => {}) } };
  const result = send({ type: 'capture-submit', draftId: 'persisted-id' });
  const check = assert.rejects(result, error => error.code === 'response_timeout');
  context.mock.timers.tick(10000);
  await check;
});

test('本机保存的成功回执原样返回，不等待网络上传', async context => {
  const original = globalThis.chrome;
  context.after(() => { globalThis.chrome = original; });
  globalThis.chrome = { runtime: { sendMessage: async () => ({ ok: true, data: { phase: 'local_saved' } }) } };
  assert.deepEqual(await send({ type: 'capture-submit' }), { phase: 'local_saved' });
});
