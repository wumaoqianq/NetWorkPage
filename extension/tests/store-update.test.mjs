import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, detectChannel, createStoreUpdater } from '../store-update.js';

test('compareVersions 正确比较语义化版本号', () => {
  assert.equal(compareVersions('1.16.0', '1.15.0'), 1);
  assert.equal(compareVersions('1.15.0', '1.15.0'), 0);
  assert.equal(compareVersions('1.14.9', '1.15.0'), -1);
  assert.equal(compareVersions('1.15.1', '1.15.0'), 1);
});

test('detectChannel 准确区分 Edge 商店 / Chrome 商店 / 本地解压版', () => {
  assert.equal(detectChannel('https://edge.microsoft.com/extensionwebstorebase/v1/crx'), 'edge');
  assert.equal(detectChannel('https://clients2.google.com/service/update2/crx'), 'chrome');
  assert.equal(detectChannel('https://store.example.com/update.xml'), 'store');
  assert.equal(detectChannel(''), 'unpacked');
});

test('onUpdateAvailable：无活跃弹窗时自动静默重启应用新版；有活跃弹窗时先挂起等待空闲', async () => {
  let active = true, reloads = 0;
  const updater = createStoreUpdater({
    getManifest: () => ({ version: '1.15.0', update_url: 'https://edge.microsoft.com/extensionwebstorebase/v1/crx' }),
    reload: () => { reloads++; },
    hasActiveViews: async () => active,
  });
  const first = await updater.onUpdateAvailable({ version: '1.16.0' });
  assert.equal(first.applied, false);
  assert.equal(first.reason, 'active_views');
  assert.equal(reloads, 0);
  assert.equal(updater.state().pendingVersion, '1.16.0');

  active = false;
  const second = await updater.tryAutoApply();
  assert.equal(second.applied, true);
  assert.equal(second.version, '1.16.0');
  assert.equal(reloads, 1);
});

test('check：商店版支持一键触发 requestUpdateCheck 并处理 update_available / no_update / throttled', async () => {
  let nextStatus = 'update_available';
  let nowVal = 1000;
  const updater = createStoreUpdater({
    getManifest: () => ({ version: '1.15.0', update_url: 'https://edge.microsoft.com/extensionwebstorebase/v1/crx' }),
    requestUpdateCheck: cb => cb(nextStatus, nextStatus === 'update_available' ? { version: '1.16.0' } : undefined),
    now: () => nowVal,
  });
  const found = await updater.check({ force: true });
  assert.equal(found.status, 'update_available');
  assert.equal(found.version, '1.16.0');
  assert.match(found.message, /1\.16\.0/);

  // 冷却期内非强制检查跳过限流请求
  const cool = await updater.check({ force: false });
  assert.equal(cool.status, 'cooldown');

  nextStatus = 'no_update';
  const latest = await updater.check({ force: true });
  assert.equal(latest.status, 'no_update');
  assert.match(latest.message, /已是商店最新版/);

  nextStatus = 'throttled';
  const throttled = await updater.check({ force: true });
  assert.equal(throttled.status, 'throttled');
  assert.match(throttled.message, /限流/);
});

test('check：本地开发者加载版诚实提示不会走商店自动更新', async () => {
  const updater = createStoreUpdater({ getManifest: () => ({ version: '1.16.0' }) });
  const res = await updater.check({ force: true });
  assert.equal(res.managed, false);
  assert.equal(res.status, 'unpacked');
  assert.match(res.message, /本地开发者加载版/);
});
