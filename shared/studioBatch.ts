type Row=Record<string,any>;
type Call=(action:string,data:Row)=>Promise<any>;

function imageSize(file:File):Promise<{image_width:number;image_height:number}> {
    return new Promise((resolve,reject)=>{
        const url=URL.createObjectURL(file),image=new Image();
        image.onload=()=>{URL.revokeObjectURL(url);resolve({image_width:image.naturalWidth,image_height:image.naturalHeight});};
        image.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('Could not decode '+file.name));};
        image.src=url;
    });
}

export async function importStudioBatch(call:Call,settings:Row,reference:string,images:File[],manifest:File|null,progress:(s:string)=>void) {
    if(!reference.trim())throw new Error('Enter a batch reference to identify this import on retry.');
    const {project_id,...template}=settings;
    const config={...template.config};
    for(const key of ['asset_id','asset_path','inputs','file_name','image_width','image_height','duration_seconds','media_type'])delete config[key];
    template.config=config;
    if(!Array.isArray(config.classes) || !config.classes.length)throw new Error('Enter the annotation classes in the module configuration.');
    let rows:Row[]=[];
    if(manifest){
        const text=(await manifest.text()).trim();
        rows=text.startsWith('[')?JSON.parse(text):text.split(/\r?\n/).filter(line=>line.trim()).map(line=>JSON.parse(line));
        if(!Array.isArray(rows))throw new Error('Choose a JSON array or JSON Lines asset manifest.');
    }
    const ids=manifest?rows.map(row=>row?.asset_id):images.map(file=>file.webkitRelativePath || file.name);
    if(!ids.length || ids.some(id=>typeof id!=='string'||!id.trim()||id.length>250) || new Set(ids).size!==ids.length)
        throw new Error('Each asset needs a distinct identifier of 1–250 characters.');
    let created=0,existing=0;
    try {
        for(let offset=0;offset<ids.length;offset+=100) {
            const chunk:Row[]=manifest?rows.slice(offset,offset+100):[];
            if(!manifest)for(let i=offset;i<Math.min(offset+100,images.length);i++){
                const file=images[i],size=await imageSize(file);
                progress('Uploading '+(i+1)+' of '+ids.length+' · '+file.name);
                const {path}=await call('upload_input',{project_id,file});
                chunk.push({asset_id:ids[i],asset_path:path,file_name:file.name,media_type:'image',...size});
            }
            const result=await call('task',{project_id,batch_reference:reference.trim(),template,assets:chunk});
            created+=result.created;existing+=result.existing;
            progress((created+existing)+' of '+ids.length+' assets imported.');
        }
    }catch(e){throw new Error((created+existing)+' assets confirmed. '+(e instanceof Error?e.message:'Import failed.')+' Retry with the same batch reference and files.');}
    return {message:created+' task drafts created · '+existing+' existing assets matched.'};
}

export async function publishStudioBatch(call:Call,settings:Row,progress:(s:string)=>void) {
    let total=0;
    for(;;) {
        const result=await call('studio_publish',settings);
        total+=result.published;
        if(!result.remaining)return {message:total+' task drafts published.'};
        if(!result.published)throw new Error('No drafts could be published in this batch.');
        progress(total+' published · '+result.remaining+' drafts remaining.');
    }
}
