import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCheongjuPreview, preparePreview } from '../scripts/preview.mjs';

const config = { cityCode: '33010', cityName: '청주시', demo: false, capabilities: { bus: true } };

test('preview ownership requires the Cheongju application signature', () => {
  assert.equal(isCheongjuPreview(config), true);
  for (const other of [null, {}, { cityName: '청주시' }, { ...config, cityCode: '25' }, { ...config, capabilities: {} }]) assert.equal(isCheongjuPreview(other), false);
});

test('a free preview port does not terminate any process', async () => {
  let stopped = false;
  const result = await preparePreview(3000, async () => { throw new Error('refused', { cause: { code: 'ECONNREFUSED' } }); }, () => { stopped = true; });
  assert.deepEqual(result, { stopped: false }); assert.equal(stopped, false);
});

test('a verified existing Cheongju preview reaches the guarded process restart', async () => {
  const ports = [];
  const result = await preparePreview(3000, async () => Response.json(config), async port => { ports.push(port); return { stopped: true, processId: 123 }; });
  assert.deepEqual(ports, [3000]); assert.equal(result.stopped, true);
});

test('other servers, bad responses and inaccessible ports never trigger process termination', async () => {
  for (const fetcher of [async () => new Response('Other app'), async () => Response.json({ cityName: 'another' }), async () => Response.json(config, { status: 500 }), async () => { throw new Error('timeout'); }]) {
    let stopped = false;
    await assert.rejects(preparePreview(3000, fetcher, () => { stopped = true; }));
    assert.equal(stopped, false);
  }
});
