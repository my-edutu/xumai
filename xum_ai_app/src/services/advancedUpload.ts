/** Resume a private Supabase TUS resource using the server's acknowledged byte offset. */
export const TUS_CHUNK_BYTES = 6 * 1024 * 1024;

interface UploadOptions {
    endpoint: string;
    size: number;
    metadata: string;
    checkpoint: string | null;
    saveLocation(location: string): Promise<void>;
    read(offset: number, length: number): Promise<ArrayBuffer>;
    headers(): Promise<Record<string, string>>;
    request?: typeof fetch;
    onProgress?(sent:number,total:number):void;
}

function locationFor(endpoint: string, value: string): string {
    const url = new URL(value, endpoint);
    const base = new URL(endpoint);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname + '/') || url.username || url.password) {
        throw new Error('Storage returned an unexpected upload location.');
    }
    return url.href;
}

function acknowledged(response: Response, size: number): number {
    const header = response.headers.get('Upload-Offset');
    const offset = Number(header);
    if (header === null || !Number.isSafeInteger(offset) || offset < 0 || offset > size) {
        throw new Error('Storage returned an invalid upload offset.');
    }
    return offset;
}

export async function transferAdvancedUpload(options: UploadOptions): Promise<void> {
    const send = options.request || fetch;
    const headers = async () => ({ ...await options.headers(), 'Tus-Resumable': '1.0.0' });
    let location = options.checkpoint ? locationFor(options.endpoint, options.checkpoint) : null;
    let offset = 0;
    if (location) {
        const head = await send(location, { method: 'HEAD', headers: await headers(), redirect: 'error' });
        if (head.ok) offset = acknowledged(head, options.size);
        else if (head.status === 404 || head.status === 410) location = null;
        else throw new Error('Cannot resume upload (' + head.status + ').');
    }
    if (!location) {
        const created = await send(options.endpoint, {method: 'POST', redirect: 'error', headers: {
            ...await headers(), 'Upload-Length': String(options.size), 'Upload-Metadata': options.metadata,
        }});
        const target = created.headers.get('Location');
        if (!created.ok || !target) throw new Error('Cannot start upload (' + created.status + ').');
        location = locationFor(options.endpoint, target);
        await options.saveLocation(location);
    }
    while (offset < options.size) {
        const length = Math.min(TUS_CHUNK_BYTES, options.size - offset);
        const data = await options.read(offset, length);
        if (data.byteLength !== length) throw new Error('The selected file changed while uploading.');
        const response = await send(location, {method: 'PATCH', redirect: 'error', body: data, headers: {
            ...await headers(), 'Upload-Offset': String(offset), 'Content-Type': 'application/offset+octet-stream',
        }});
        if (!response.ok) throw new Error('Upload interrupted (' + response.status + '). Select the same file to resume.');
        const next = acknowledged(response, options.size);
        if (next !== offset + length) throw new Error('Upload acknowledgement mismatch. Select the file to resume.');
        offset = next;
        options.onProgress?.(offset,options.size);
    }
}
interface FileReader {
    size: number;
    type?: string;
    read(start: number, end: number): Promise<ArrayBuffer>;
}
interface FileUploadOptions {
    file: Blob | FileReader;
    name: string;
    baseUrl: string;
    bucket: string;
    folder: string;
    store: {getItem(key:string):Promise<string|null>|string|null;setItem(key:string,value:string):Promise<void>|void;removeItem(key:string):Promise<void>|void};
    headers: Record<string,string> | (() => Promise<Record<string, string>>);
    digest?(bytes: ArrayBuffer): Promise<ArrayBuffer>;
    base64?(text: string): string;
    register?(path: string): Promise<void>;
    onProgress?(sent:number,total:number):void;
    exists?(path: string): Promise<boolean>;
}
export async function uploadAdvancedFile(options: FileUploadOptions): Promise<string> {
    const file = options.file;
    const digest = options.digest ?? ((bytes:ArrayBuffer) => crypto.subtle.digest('SHA-256',bytes));
    const base64 = options.base64 ?? ((value:string) => btoa(String.fromCharCode(...new TextEncoder().encode(value))));
    const headers = async () => typeof options.headers === 'function' ? options.headers() : options.headers;
    if (file.size < 1 || file.size > 256 * 1024 * 1024) throw new Error('Select a file between 1 byte and 256 MiB.');
    const read = async (start: number, length: number) => 'read' in file
        ? file.read(start, start + length) : file.slice(start, start + length).arrayBuffer();
    const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), value => value.toString(16).padStart(2,'0')).join('');
    const chunks: string[] = [];
    for (let offset=0; offset<file.size; offset+=TUS_CHUNK_BYTES) {
        chunks.push(hex(await digest(await read(offset, Math.min(TUS_CHUNK_BYTES,file.size-offset)))));
    }
    const fingerprint = hex(await digest(new TextEncoder().encode(chunks.join('')).buffer));
    const name = options.name.replace(/[^a-zA-Z0-9._-]/g,'-').replace(/\.{2,}/g,'-').slice(-120) || 'file';
    const path = options.folder + '/' + fingerprint + '-' + name;
    const key = ['xum-tus-v2',options.baseUrl,options.bucket,path].join(':');
    const exists = options.exists ?? (async (objectPath:string) => {
        const url = options.baseUrl.replace(/\/$/,'') + '/storage/v1/object/info/authenticated/' +
            [options.bucket,...objectPath.split('/')].map(encodeURIComponent).join('/');
        const response = await fetch(url,{headers:await headers(),redirect:'error'});
        if (!response.ok) return false;
        const info = await response.json();
        return Number(info.metadata?.size ?? info.size) === file.size;
    });
    if (!await exists(path)) {
        const mimeTypes:Record<string,string> = {mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm',png:'image/png',jpg:'image/jpeg',pdf:'application/pdf',wav:'audio/wav'};
        const metadata = Object.entries({bucketName:options.bucket,objectName:path,contentType:file.type || mimeTypes[name.split('.').pop()?.toLowerCase() || ''] || 'application/octet-stream'})
            .map(([key,value]) => key + ' ' + base64(value)).join(',');
        await transferAdvancedUpload({endpoint:options.baseUrl.replace(/\/$/,'')+'/storage/v1/upload/resumable',
            size:file.size, metadata, read, headers, onProgress:options.onProgress,
            checkpoint:await options.store.getItem(key), saveLocation:async location=>{await options.store.setItem(key,location);}});
    }
    await options.register?.(path);
    await options.store.removeItem(key);
    return path;
}
