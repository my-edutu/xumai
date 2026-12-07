/** Dataset serializers. Coordinates are pixels on the source asset, times are seconds. */
export interface StudioObject {
  id: string;
  label: string;
  geometry:
    | { type: 'box'; x: number; y: number; width: number; height: number }
    | { type: 'polygon'; points: [number, number][] }
    | { type: 'mask'; counts: number[]; crowd?: boolean } // COCO column-major, alternating background and foreground runs.
    | { type: 'keypoint'; x: number; y: number }
    | { type: 'keypoints'; points: [number, number][] }
    | { type: 'segment'; start: number; end: number; text: string }
    | { type: 'classification' };
  trackId?: string;
  frame?: number;
  text?: string;
}

export interface StudioAsset {
  id: string;
  fileName: string;
  width?: number;
  height?: number;
  duration?: number;
  annotations: StudioObject[];
}

export type StudioFormat = 'coco' | 'yolo' | 'voc' | 'webvtt' | 'jsonl' | 'csv' | 'parquet' | 'custom';
export interface StudioFile { name: string; content: string | Uint8Array }
export interface StudioExportOptions {
  /** Stable, campaign-defined class order, including classes without instances. */
  classes: readonly string[];
  /** Export field name to source field, for enterprise JSONL projections. */
  columns?: Readonly<Record<string, keyof StudioAsset>>;
}

function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function validate(assets: readonly StudioAsset[], classes: readonly string[]): void {
  requireValue(classes.every(c => typeof c === 'string' && c.trim() && !/[\r\n\0]/.test(c)) &&
    new Set(classes).size === classes.length, 'Class names must be unique and nonempty.');
  const ids = new Set<string>();
  for (const asset of assets) {
    requireValue(asset.id && !ids.has(asset.id), 'Duplicate or missing asset ID.');
    ids.add(asset.id);
    requireValue(asset.fileName && !/[\/\\:\x00-\x1f]/.test(asset.fileName) && !['.', '..'].includes(asset.fileName),
      'Expected an asset filename without folders.');
    const objectIds = new Set<string>();
    const isPoint = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y) &&
      x >= 0 && y >= 0 && x <= (asset.width ?? -1) && y <= (asset.height ?? -1);
    if (asset.width !== undefined || asset.height !== undefined) {
      requireValue(Number.isSafeInteger(asset.width) && Number.isSafeInteger(asset.height) &&
        asset.width! > 0 && asset.height! > 0, 'Invalid original asset dimensions.');
    }
    if (asset.duration !== undefined) requireValue(Number.isFinite(asset.duration) && asset.duration > 0, 'Invalid media duration.');
    for (const object of asset.annotations) {
      const frameObjectId = JSON.stringify([object.id, object.frame ?? null]);
      requireValue(typeof object.id === 'string' && object.id && !objectIds.has(frameObjectId), 'Duplicate or missing annotation ID.');
      objectIds.add(frameObjectId);
      requireValue(classes.includes(object.label), 'Unknown class: ' + object.label);
      requireValue(object.frame === undefined || (Number.isSafeInteger(object.frame) && object.frame >= 0), 'Invalid frame.');
      const g = object.geometry;
      switch (g.type) {
        case 'box':
          requireValue(isPoint(g.x, g.y) && g.width > 0 && g.height > 0 && isPoint(g.x + g.width, g.y + g.height),
            'Box outside original asset.');
          break;
        case 'polygon':
          requireValue(g.points.length >= 3 && g.points.every(([x, y]) => isPoint(x, y)) &&
            polygonArea(g.points) > 0, 'Invalid polygon.');
          break;
        case 'mask': {
          requireValue(asset.width && asset.height && Array.isArray(g.counts), 'Mask needs source dimensions and runs.');
          const pixels = asset.width * asset.height;
          requireValue(Number.isSafeInteger(pixels) && g.counts.every((count, i) =>
            Number.isSafeInteger(count) && (i === 0 ? count >= 0 : count > 0)) &&
            g.counts.reduce((sum, count) => sum + count, 0) === pixels && g.counts.length > 1,
          'Mask runs must cover the original image and contain a foreground region.');
          break;
        }
        case 'keypoints':
          requireValue(g.points.length && g.points.every(([x, y]) => isPoint(x, y)), 'Invalid keypoints.');
          break;
        case 'keypoint':
          requireValue(isPoint(g.x, g.y), 'Keypoint outside original asset.');
          break;
        case 'segment':
          requireValue(Number.isFinite(g.start) && Number.isFinite(g.end) && g.start >= 0 && g.end > g.start &&
            (asset.duration === undefined || g.end <= asset.duration) && typeof g.text === 'string', 'Invalid temporal segment.');
          break;
        case 'classification': break;
        default: throw new Error('Unsupported annotation geometry.');
      }
    }
  }
}

function polygonArea(points: [number, number][]): number {
  let twiceArea = 0;
  points.forEach(([x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length];
    twiceArea += x * nextY - nextX * y;
  });
  return Math.abs(twiceArea) / 2;
}

function coco(assets: readonly StudioAsset[], classes: readonly string[]): string {
  let id = 0;
  const images = assets.map((a, i) => ({ id: i + 1, file_name: a.fileName, width: a.width, height: a.height }));
  const categories = classes.map((name, i) => ({ id: i + 1, name }));
  const annotations = assets.flatMap((asset, i) => asset.annotations.map(obj => {
    const g = obj.geometry;
    let bbox: number[];
    let area: number;
    let segmentation: number[][] | { size: number[]; counts: number[] } = [];
    if (g.type === 'box') {
      bbox = [g.x, g.y, g.width, g.height];
      area = g.width * g.height;
    } else if (g.type === 'polygon') {
      const xs = g.points.map(([x]) => x);
      const ys = g.points.map(([, y]) => y);
      const left = xs.reduce((a, b) => Math.min(a, b)), top = ys.reduce((a, b) => Math.min(a, b));
      bbox = [left, top, xs.reduce((a, b) => Math.max(a, b)) - left, ys.reduce((a, b) => Math.max(a, b)) - top];
      area = polygonArea(g.points);
      segmentation = [g.points.flat()];
    } else if (g.type === 'mask') {
      const height = asset.height!;
      let offset = 0, minX = asset.width!, minY = height, maxX = -1, maxY = -1;
      area = 0;
      g.counts.forEach((length, index) => {
        if (index % 2 === 1) {
          const last = offset + length - 1;
          const startX = Math.floor(offset / height), endX = Math.floor(last / height);
          minX = Math.min(minX, startX);
          maxX = Math.max(maxX, endX);
          minY = Math.min(minY, startX === endX ? offset % height : 0);
          maxY = Math.max(maxY, startX === endX ? last % height : height - 1);
          area += length;
        }
        offset += length;
      });
      bbox = [minX, minY, maxX - minX + 1, maxY - minY + 1];
      segmentation = { size: [height, asset.width!], counts: g.counts };
    } else {
      throw new Error('COCO instance export requires boxes, polygons or masks.');
    }
    return { id: ++id, image_id: i + 1, category_id: classes.indexOf(obj.label) + 1,
      bbox, area, segmentation, iscrowd: g.type === 'mask' && g.crowd === true ? 1 : 0 };
  }));
  return JSON.stringify({ images, categories, annotations });
}

function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function detection(asset: StudioAsset, classes: readonly string[], mode: 'voc' | 'yolo'): string {
  const w = asset.width!, h = asset.height!;
  const lines = asset.annotations.map(({ geometry: g, label }) => {
    requireValue(g.type === 'box', 'Detection export requires bounding boxes.');
    if (mode === 'yolo') return [classes.indexOf(label), (g.x + g.width / 2) / w, (g.y + g.height / 2) / h,
      g.width / w, g.height / h].join(' ');
    // Pascal VOC uses 1-based inclusive endpoints.
    return '<object><name>' + xml(label) + '</name><bndbox><xmin>' + (Math.floor(g.x) + 1) +
      '</xmin><ymin>' + (Math.floor(g.y) + 1) + '</ymin><xmax>' + Math.ceil(g.x + g.width) +
      '</xmax><ymax>' + Math.ceil(g.y + g.height) + '</ymax></bndbox></object>';
  });
  if (mode === 'yolo') return lines.join('\n') + (lines.length ? '\n' : '');
  return '<annotation><filename>' + xml(asset.fileName) + '</filename><size><width>' + w +
    '</width><height>' + h + '</height></size>' + lines.join('') + '</annotation>';
}

function timecode(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const pad = (n: number, length = 2) => String(n).padStart(length, '0');
  return pad(Math.floor(ms / 3600000)) + ':' + pad(Math.floor(ms / 60000) % 60) + ':' +
    pad(Math.floor(ms / 1000) % 60) + '.' + pad(ms % 1000, 3);
}

function subtitles(asset: StudioAsset): string {
  const cues = asset.annotations.map(({ geometry: g, label }) => {
    requireValue(g.type === 'segment', 'WebVTT export requires temporal segments.');
    requireValue(Math.round(g.end * 1000) > Math.round(g.start * 1000), 'Cue has sub-millisecond duration.');
    return { start: g.start, cue: timecode(g.start) + ' --> ' + timecode(g.end) + '\n<v ' +
      xml(label) + '>' + xml(g.text.replace(/\r\n?/g, '\n')).replace(/\n+/g, '\n').trim() + '</v>' };
  });
  return 'WEBVTT\n\n' + cues.sort((a, b) => a.start - b.start).map(c => c.cue + '\n\n').join('');
}

const assetFields = ['id', 'fileName', 'width', 'height', 'duration', 'annotations'] as const;

function cleanRecord(asset: StudioAsset): StudioAsset {
  const annotations = asset.annotations.map(({ id, label, geometry: g, trackId, frame, text }) => {
    let geometry: StudioObject['geometry'];
    switch (g.type) {
      case 'box': geometry = { type: g.type, x: g.x, y: g.y, width: g.width, height: g.height }; break;
      case 'keypoints':
      case 'polygon': geometry = { type: g.type, points: g.points.map(([x, y]) => [x, y]) }; break;
      case 'mask': geometry = { type: g.type, counts: g.counts.slice(), crowd: g.crowd }; break;
      case 'keypoint': geometry = { type: g.type, x: g.x, y: g.y }; break;
      case 'segment': geometry = { type: g.type, start: g.start, end: g.end, text: g.text }; break;
      case 'classification': geometry = { type: g.type }; break;
    }
    return { id, label, geometry, trackId, frame, text };
  });
  const { id, fileName, width, height, duration } = asset;
  return { id, fileName, width, height, duration, annotations };
}

export interface StudioSubmission {
  asset_id: string;
  file_name?: string;
  image_width?: number;
  image_height?: number;
  duration_seconds?: number;
  annotations: {
    object_id: string;
    class: string;
    type: string;
    x?: number; y?: number; width?: number; height?: number;
    counts?: number[];
    crowd?: boolean;
    points?: ([number, number] | { x: number; y: number })[];
    track_id?: string;
    frame?: number;
    start_seconds?: number; end_seconds?: number;
    text?: string;
    speaker?: string;
  }[];
}

function submissionAsset(p: StudioSubmission): StudioAsset {
  const annotations = p.annotations.map((a): StudioObject => {
    let geometry: StudioObject['geometry'];
    switch (a.type) {
      case 'bounding_box':
      case 'tracking_box':
        geometry = { type: 'box', x: a.x!, y: a.y!, width: a.width!, height: a.height! };
        break;
      case 'mask':
        requireValue(Array.isArray(a.counts), 'Missing segmentation runs.');
        geometry = { type: 'mask', counts: a.counts, crowd: a.crowd };
        break;
      case 'polygon':
      case 'segmentation':
      case 'keypoint':
      case 'keypoints': {
        requireValue(Array.isArray(a.points), 'Missing annotation points.');
        const points = a.points.map((p): [number, number] => Array.isArray(p) ? [p[0], p[1]] : [p.x, p.y]);
        geometry = { type: a.type.startsWith('keypoint') ? 'keypoints' : 'polygon', points };
        break;
      }
      case 'diarization':
      case 'transcription':
      case 'temporal':
      case 'audio_segment':
      case 'video_segment':
        geometry = { type: 'segment', start: a.start_seconds!, end: a.end_seconds!, text: a.text ?? a.speaker ?? a.class };
        break;
      case 'ocr':
        geometry = a.width === undefined ? { type: 'classification' } :
          { type: 'box', x: a.x!, y: a.y!, width: a.width, height: a.height! };
        break;
      default: throw new Error('Unsupported Studio submission type: ' + a.type);
    }
    return { id: a.object_id, label: a.class, frame: a.frame, geometry, text: a.text,
      trackId: a.track_id ?? (a.type === 'tracking_box' ? a.object_id : undefined) };
  });
  return { id: p.asset_id, fileName: p.file_name ?? p.asset_id, width: p.image_width, height: p.image_height,
    duration: p.duration_seconds, annotations };
}

/** Call with approved records from the dataset builder, after checking tenant access. */
export async function exportStudioDataset(
  inputs: readonly (StudioAsset | StudioSubmission)[], format: StudioFormat, options: StudioExportOptions,
): Promise<StudioFile[]> {
  const assets = inputs.map(a => 'asset_id' in a ? submissionAsset(a) : a);
  validate(assets, options.classes);
  const classes = options.classes;
  if (['coco', 'yolo', 'voc'].includes(format)) {
    requireValue(assets.every(a => a.width && a.height && a.annotations.every(o => o.frame === undefined && o.trackId === undefined)),
      'Image export requires original dimensions and still-image annotations.');
  }
  if (format === 'coco') return [{ name: 'instances.json', content: coco(assets, classes) }];
  if (format === 'yolo' || format === 'voc' || format === 'webvtt') {
    const files: StudioFile[] = assets.map(a => {
      const stem = a.fileName.replace(/\.[^.]+$/, '') || a.fileName;
      if (format === 'webvtt') return { name: stem + '.vtt', content: subtitles(a) };
      const name = format === 'voc' ? 'Annotations/' + stem + '.xml' : 'labels/' + stem + '.txt';
      return { name, content: detection(a, classes, format) };
    });
    requireValue(new Set(files.map(f => f.name.normalize('NFC').toLowerCase())).size === files.length,
      'Asset filenames collide in this export format.');
    if (format === 'yolo') files.push({ name: 'classes.txt', content: classes.join('\n') + '\n' });
    return files;
  }
  const records = assets.map(cleanRecord);
  if (format === 'parquet') {
    const { parquetWriteBuffer } = await import('hyparquet-writer');
    const buffer = parquetWriteBuffer({ columnData: assetFields.map(name => {
      if (name === 'annotations') return { name, type: 'JSON', data: records.map(a => a.annotations) };
      if (name === 'id' || name === 'fileName') return { name, type: 'STRING', data: records.map(a => a[name]) };
      return { name, type: 'DOUBLE', data: records.map(a => a[name] ?? null) };
    }) });
    return [{ name: 'annotations.parquet', content: new Uint8Array(buffer) }];
  }
  if (format === 'csv') {
    const csvCell = (value: unknown) => '"' + String(value ?? '').replace(/"/g, '""') + '"';
    const rows = records.map(a => assetFields.map(k => csvCell(k === 'annotations' ? JSON.stringify(a[k]) : a[k])).join(','));
    return [{ name: 'annotations.csv', content: [assetFields.join(','), ...rows].join('\r\n') + '\r\n' }];
  }
  requireValue(format === 'jsonl' || format === 'custom', 'Unknown Studio export format.');
  let lines: string[];
  if (format === 'custom') {
    const mapping = Object.entries(options.columns ?? {});
    requireValue(mapping.length && mapping.every(([key, field]) => key.trim() && assetFields.includes(field)),
      'Custom exports need a mapping to supported asset fields.');
    lines = records.map(a => JSON.stringify(Object.fromEntries(mapping.map(([key, field]) => [key, a[field] ?? null]))));
  } else {
    lines = records.map(a => JSON.stringify(a));
  }
  return [{ name: 'annotations.jsonl', content: lines.join('\n') + (lines.length ? '\n' : '') }];
}
