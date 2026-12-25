import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from '../../lib/security/sharp.js';

const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');
const base = () => sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } });

for (const fmt of ['jpeg', 'png', 'webp']) {
  test(`${fmt} still decodes`, async () => {
    const buf = await base()[fmt]().toBuffer();
    assert.equal((await sharp(buf).rotate().webp().toBuffer()).length > 0, true);
  });
}
for (const fmt of ['gif', 'tiff', 'avif']) {
  test(`${fmt} input is refused`, async () => {
    const buf = await base()[fmt]().toBuffer();
    await assert.rejects(sharp(buf).webp().toBuffer());
  });
}
test('svg input is refused', async () => {
  await assert.rejects(sharp(svg).png().toBuffer());
});
