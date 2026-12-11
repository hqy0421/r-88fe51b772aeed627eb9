import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { startServer } from '../tools/static.mjs';
import { click, choose, loadInputFile, openChromium, stageReady, until } from './chromium.mjs';

test('Chromium draws real paper, changes backend, and downloads verifiable artifacts', { timeout: 40000 }, async t => {
  const requests = [];
  const server = await startServer(0, pathname => requests.push(pathname));
  t.after(() => server.close());
  const browser = await openChromium();
  t.after(() => browser.close());
  await browser.navigate(server.url + '/');
  assert.ok(await stageReady(browser));
  const info = await browser.evaluate(`({
    pixels: document.querySelector('#sheet-stage').width,
    backend: document.querySelector('#frame-marker').textContent,
    marks: performance.getEntriesByName('raster-tile-press:frame').length
  })`);
  assert.ok(info.pixels > 600 && info.marks > 0);
  assert.match(info.backend, /OffscreenCanvas/);

  await choose(browser, 'backend', 'dom');
  await until(() => browser.evaluate("document.querySelector('#frame-marker').textContent.includes('HTML Canvas')"));
  await click(browser, 'select-active');
  await until(() => browser.evaluate("document.querySelector('#frame-marker').textContent.includes('定位活动线')"));
  await stageReady(browser);
  assert.match(await browser.evaluate("document.querySelector('#selection').textContent"), /J-04/);
  await click(browser, 'nudge');
  await until(() => browser.evaluate("document.querySelector('#frame-marker').textContent.includes('移动')"));
  await stageReady(browser);
  assert.match(await browser.evaluate("document.querySelector('#view-state').textContent"), /R2/);

  await click(browser, 'sample-frame');
  await click(browser, 'trace');
  const samplePath = await browser.getDownload(name => name === 'raster-frames.json');
  const sample = JSON.parse(await readFile(samplePath, 'utf8'));
  assert.equal(sample.savedFrame.edition, 2);
  assert.ok(sample.savedFrame.trail.frames.some(value => value.tiles.length > 0));

  await choose(browser, 'scope', 'drawing');
  await click(browser, 'print');
  const pngPath = await browser.getDownload(name => name === 'press-exchange-r2-field.png');
  const png = await readFile(pngPath);
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 800);
  await click(browser, 'receipt');
  const receiptPath = await browser.getDownload(name => name.endsWith('-proof.json'));
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  assert.equal(receipt.sheet.edition, 2);
  assert.equal(receipt.image.bytes, png.length);

  await browser.navigate(server.url + '/?station=inspection');
  await until(() => browser.evaluate("Boolean(document.querySelector('#proof-file'))"));
  await loadInputFile(browser, '#proof-file', pngPath);
  const inspected = await until(() => browser.evaluate("document.querySelector('#inspection-result').textContent"));
  assert.match(inspected, /press-exchange-r2-field\.png/);
  assert.match(inspected, /1200 × 800 px/);
  assert.equal(await browser.evaluate("document.querySelector('#inspection-status').textContent"), '尺寸相符');
  assert.ok(requests.includes('/raster/engine.js'));
  assert.deepEqual(browser.exceptions, []);
  t.diagnostic(browser.revision.product + ', ' + info.pixels + ' px stage, proof PNG ' + png.length + ' bytes');
});

test('proof printed while switching rolls keeps the sheet, crop and settings from click time', { timeout: 40000 }, async t => {
  const server = await startServer(0, () => {});
  t.after(() => server.close());
  const browser = await openChromium();
  t.after(() => browser.close());
  await browser.navigate(server.url + '/');
  assert.ok(await stageReady(browser));
  await choose(browser, 'scope', 'drawing');
  await choose(browser, 'density', '16');
  await browser.evaluate(`(() => {
    document.querySelector('[data-action="print"]').click();
    const specimen = document.getElementById('specimen');
    specimen.value = 'gallery';
    specimen.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const pngPath = await browser.getDownload(name => name === 'press-exchange-r1-field.png');
  const png = await readFile(pngPath);
  assert.equal(png.readUInt32BE(16), 4000);
  assert.equal(png.readUInt32BE(20), 2667);
  assert.equal(await browser.evaluate("document.querySelector('#sheet-name').textContent"), '供水廊阀组图');
  assert.ok(await stageReady(browser));
  const frames = await browser.evaluate(`({
    sequence: Number(document.querySelector('#frame-marker').dataset.sequence),
    status: document.querySelector('#print-status').textContent
  })`);
  assert.ok(frames.sequence > 0);
  assert.equal(frames.status, '已生成 press-exchange-r1-field.png（4000 × 2667 px）');
  await until(() => browser.evaluate(`!document.querySelector('[data-action="receipt"]').disabled`));
  await click(browser, 'receipt');
  const receiptPath = await browser.getDownload(name => name === 'press-exchange-r1-field-proof.json');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  assert.equal(receipt.sheet.id, 'exchange');
  assert.equal(receipt.sheet.title, '换热站总图');
  assert.equal(receipt.sheet.edition, 1);
  assert.equal(receipt.image.name, 'press-exchange-r1-field.png');
  assert.equal(receipt.image.width, 4000);
  assert.equal(receipt.image.height, 2667);
  assert.equal(receipt.image.bytes, png.length);
  assert.equal(receipt.paper.stock, 'field');
  assert.equal(receipt.paper.scope, 'drawing');
  assert.deepEqual(receipt.paper.crop, { x: 0, y: 0, width: 6656, height: 4096 });
  assert.deepEqual(browser.exceptions, []);
});
