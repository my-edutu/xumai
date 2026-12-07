import test from 'node:test';
import assert from 'node:assert/strict';
import { exportStudioDataset, type StudioAsset } from '../src/services/studioExports.ts';
import { parquetReadObjects } from 'hyparquet';

const image: StudioAsset = {
  id: 'img-42', fileName: 'road&scene.jpg', width: 200, height: 100,
  annotations: [{ id: 'a', label: 'vehicle', geometry: { type: 'box', x: 20, y: 10, width: 40, height: 20 } }],
};
const classes = ['road', 'vehicle'];

test('image formats retain campaign class numbering and source coordinates', async () => {
  const result = await exportStudioDataset([image], 'coco', { classes });
  const coco = JSON.parse(String(result[0].content));
  assert.deepEqual(coco.annotations[0].bbox, [20, 10, 40, 20]);
  assert.equal(coco.annotations[0].category_id, 2);
  const yolo = await exportStudioDataset([image], 'yolo', { classes });
  assert.deepEqual(yolo, [
    { name: 'labels/road&scene.txt', content: '1 0.2 0.2 0.2 0.2\n' },
    { name: 'classes.txt', content: 'road\nvehicle\n' },
  ]);
  const voc = await exportStudioDataset([image], 'voc', { classes });
  assert.match(String(voc[0].content), /road&amp;scene.jpg/);
  assert.match(String(voc[0].content), /<xmin>21<\/xmin><ymin>11<\/ymin><xmax>60<\/xmax><ymax>30<\/ymax>/);
});

test('COCO segmentation area is measured on the polygon', async () => {
  const polygon: StudioAsset = { ...image, annotations: [{ id: 'b', label: 'road',
    geometry: { type: 'polygon', points: [[0, 0], [20, 0], [10, 10]] } }] };
  const [file] = await exportStudioDataset([polygon], 'coco', { classes });
  const [obj] = JSON.parse(String(file.content)).annotations;
  assert.equal(obj.area, 100);
  assert.deepEqual(obj.segmentation, [[0, 0, 20, 0, 10, 10]]);
});

test('WebVTT sorts cues, escapes markup, and preserves speaker and milliseconds', async () => {
  const audio: StudioAsset = { id: 'a', fileName: 'interview.mp3', duration: 6, annotations:
    [4.23, 0].map((start, i) => ({ id: String(i), label: 'speaker', geometry: { type: 'segment', start, end: start + 1, text: '<Hello>' } })) };
  const [file] = await exportStudioDataset([audio], 'webvtt', { classes: ['speaker'] });
  assert.equal(file.name, 'interview.vtt');
  assert.equal(file.content, 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n<v speaker>&lt;Hello&gt;</v>\n\n00:00:04.230 --> 00:00:05.230\n<v speaker>&lt;Hello&gt;</v>\n\n');
});

test('structured exports use an allowlist and maintain annotations through a Parquet round trip', async () => {
  const record = { ...image, phone: 'private', annotations: image.annotations.map(o => ({ ...o, privateNotes: 'private' })) };
  for (const format of ['jsonl', 'csv'] as const) {
    const [file] = await exportStudioDataset([record], format, { classes });
    assert.doesNotMatch(String(file.content), /private/);
    assert.match(String(file.content), /img-42/);
  }
  const [custom] = await exportStudioDataset([record], 'custom', { classes, columns: { source_asset: 'id' } });
  assert.equal(custom.content, '{"source_asset":"img-42"}\n');
  const [parquet] = await exportStudioDataset([record], 'parquet', { classes });
  assert.ok(parquet.content instanceof Uint8Array);
  const [row] = await parquetReadObjects({ file: parquet.content.slice().buffer });
  assert.equal(row.id, record.id);
  assert.deepEqual(row.annotations, image.annotations);
});

test('incompatible geometry, invalid bounds, and conflicting output paths fail explicitly', async () => {
  await assert.rejects(exportStudioDataset([image, { ...image, id: 'img-43' }], 'yolo', { classes }), /collide/);
  await assert.rejects(exportStudioDataset([{ ...image, width: 25 }], 'coco', { classes }), /outside/);
  await assert.rejects(exportStudioDataset([image], 'webvtt', { classes }), /temporal segments/);
  await assert.rejects(exportStudioDataset([{ ...image, fileName: '../road.jpg' }], 'voc', { classes }), /filename/);
});

test('pixel masks retain column-major runs, pixel area, and inclusive bounding pixels', async () => {
  const mask: StudioAsset = { ...image, width: 4, height: 3, annotations: [
    { id: 'm1', label: 'road', geometry: { type: 'mask', counts: [4, 4, 4] } },
  ] };
  const [file] = await exportStudioDataset([mask], 'coco', { classes });
  const [obj] = JSON.parse(String(file.content)).annotations;
  assert.deepEqual(obj.bbox, [1, 0, 2, 3]);
  assert.equal(obj.area, 4);
  assert.deepEqual(obj.segmentation, { size: [3, 4], counts: [4, 4, 4] });
  await assert.rejects(exportStudioDataset([{ ...mask, width: 8 }], 'jsonl', { classes }), /Mask runs/);
});

test('approved Studio payload maps source-pixel coordinates and preserves an object across frames', async () => {
  const payload = { asset_id: 'recording', file_name: 'recording.mp4', image_width: 640, image_height: 480,
    annotations: [0, 1].map(frame => ({ object_id: 'cup1', type: 'tracking_box', class: 'cup',
      frame, x: 20 + frame, y: 30, width: 40, height: 50 })) };
  const [file] = await exportStudioDataset([payload], 'jsonl', { classes: ['cup'] });
  const row = JSON.parse(String(file.content));
  assert.deepEqual(row.annotations.map((a: StudioAsset['annotations'][0]) => [a.id, a.trackId, a.frame]),
    [['cup1', 'cup1', 0], ['cup1', 'cup1', 1]]);
  assert.equal(row.annotations[1].geometry.x, 21);
  await assert.rejects(exportStudioDataset([payload], 'voc', { classes: ['cup'] }), /still-image/);
});

test('task payload polygons accept both named and positional points', async () => {
  const payload = { asset_id: 'road', image_width: 100, image_height: 20, annotations: [
    { object_id: 'b1', class: 'road', type: 'segmentation', points: [{x: 0, y: 0}, [10, 0] as [number, number], {x: 5, y: 10}] },
  ] };
  const [file] = await exportStudioDataset([payload], 'coco', { classes: ['road'] });
  assert.equal(JSON.parse(String(file.content)).annotations[0].area, 50);
});

test('enterprise delivery includes licensing and preserves separate approved versions of one asset', async () => {
  const { deliveryFiles } = await import('../src/services/advancedDelivery.ts');
  const records = ['submission-one','submission-two'].map(record_id => ({
    record_id, module: 'studio', license_version: 'distribution-2', consent_version: 'capture-1',
    validation_status: 'approved', config: {classes: ['cup'], file_name: 'cup.jpg'},
    payload: {asset_id: 'same-image', image_width: 20, image_height: 10, annotations: [
      {object_id: 'cup1', class: 'cup', type: 'bounding_box', x: 0, y: 0, width: 10, height: 10},
    ]},
  }));
  const files = await deliveryFiles({id: 'export', dataset_id: 'dataset', version: 1, records, format: 'yolo'});
  assert.deepEqual(files.map(f => f.name), ['manifest.json', 'labels/submission-one-cup.txt', 'labels/submission-two-cup.txt', 'classes.txt']);
  assert.equal(JSON.parse(String(files[0].content)).records[1].license_version, 'distribution-2');
});
