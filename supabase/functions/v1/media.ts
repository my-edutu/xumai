type Row = Record<string, any>;
type Bucket = 'advanced-inputs' | 'advanced-assets';
type SignBatch = (bucket: Bucket, paths: string[], ttl: number) => Promise<Map<string, string>>;

function validPath(path: unknown): path is string {
  return typeof path === 'string' && /^[0-9a-f-]{36}\/[\w./-]+$/i.test(path) &&
    !path.includes('..') && path.split('/').every(part => part && part !== '.');
}

function inputPaths(row: Row): string[] {
  const c = row.config;
  if (!c || typeof row.project_id !== 'string') return [];
  const paths = [c.path, c.asset_path, c.input_path, c.source_path, c.input_asset_path, c.input_media_path];
  for (const items of [c.inputs, c.assets]) {
    if (Array.isArray(items)) for (const item of items) paths.push(item?.path, item?.input_path);
  }
  return [...new Set(paths.filter((path): path is string => validPath(path) && path.split('/')[0] === row.project_id))];
}

/** Attach short-lived links to authorized task inputs and registered submission files. */
export async function attachMediaLinks(rows: Row[], sign: SignBatch, includeSubmissions: boolean): Promise<void> {
  const inputs = new Map<string, Row[]>(), submissions = new Map<string, Row[]>();
  function collect(index: Map<string, Row[]>, item: Row) {
    const refs = index.get(item.path);
    if (refs) refs.push(item);
    else index.set(item.path, [item]);
  }
  for (const row of rows) {
    const links = inputPaths(row).map(path => ({ path }));
    if (links.length) row.input_assets = links;
    for (const link of links) collect(inputs, link);
    if (includeSubmissions && Array.isArray(row.assets)) {
      for (const asset of row.assets) {
        if (!validPath(asset?.path)) throw new Error('Invalid registered media path');
        collect(submissions, asset);
      }
    }
  }
  const ttl = 300;
  for (const [bucket, index] of [['advanced-inputs', inputs], ['advanced-assets', submissions]] as const) {
    const paths = [...index.keys()];
    for (let start = 0; start < paths.length; start += 100) {
      const chunk = paths.slice(start, start + 100);
      const urls = await sign(bucket, chunk, ttl);
      for (const path of chunk) {
        const signed = urls.get(path);
        if (!signed) throw new Error('A registered media object could not be signed');
        for (const item of index.get(path)!) {
          item.signed_url = signed;
          item.expires_in = ttl;
        }
      }
    }
  }
}

export async function signStoragePaths(base: string, headers: Record<string, string>, bucket: Bucket, paths: string[], expiresIn: number): Promise<Map<string, string>> {
  const storage = base.replace(/\/$/, '') + '/storage/v1';
  const res = await fetch(storage + '/object/sign/' + bucket, {
    method: 'POST', headers: {...headers, 'Content-Type': 'application/json'},
    body: JSON.stringify({ paths, expiresIn }),
  });
  if (!res.ok) throw new Error('Private media access was denied');
  const result: unknown = await res.json();
  if (!Array.isArray(result)) throw new Error('Invalid Storage signing response');
  const urls = new Map<string, string>();
  for (const entry of result) {
    if (!entry?.error && typeof entry?.path === 'string' &&
        typeof entry.signedURL === 'string' && entry.signedURL.startsWith('/object/sign/')) {
      urls.set(entry.path, storage + entry.signedURL);
    }
  }
  return urls;
}
