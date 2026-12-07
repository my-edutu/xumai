import {importStudioBatch,publishStudioBatch} from './studioBatch';
import {codingCategories,codingTemplate} from './codeTaskTemplates';
import {agentExample} from './agentTaskTemplates';
import {workflowTitles} from '../xum_ai_app/src/services/agentWorkflows';
type Row = Record<string, any>;
type Call = (action: string, fields?: Row) => Promise<any>;
const modules = ['reason','agent','robotics','code','verify','shield','synthetic','studio'];
const scopes = ['modules:read','projects:read','projects:write','tasks:read','tasks:write','results:read','datasets:read','datasets:write','exports:read','exports:write','webhooks:write'];
const templates: Record<string,Row> = {
  reason:{question:''}, verify:{claim:''}, synthetic:{prompt:'',model:'',model_version:'',assets:[{id:'A'},{id:'B'}]},
  studio:{asset_id:'',classes:[],image_width:0,image_height:0}, code:{language:'javascript',entry_point:'solve'},
  shield:{policy:'',policy_version:'',categories:[]}, agent:{rows:[{product:'',revenue:0}]}, robotics:{demonstration:''},
};
function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const el = document.createElement(tag); el.textContent = text; return el;
}
/** Each host supplies a verified session token. The RPC derives authorization and tenant. */
export function mountAdvancedConsole(host: HTMLElement, admin: boolean, call: Call) {
  let alive = true, busy = false;
  const root = host.shadowRoot ?? host.attachShadow({mode:'open'});
  root.replaceChildren();
  const style = element('style',`
    :host{display:block;color:#e2e8f0;font:15px/1.5 Inter,system-ui,sans-serif}*{box-sizing:border-box}
    h1{font-size:clamp(26px,4vw,40px);letter-spacing:-.04em;margin:0}h2{font-size:18px;margin:0 0 .8rem}h3{font-size:15px}
    main{display:grid;gap:16px}section,details{padding:20px;background:#111c30;border:1px solid #334155;border-radius:14px}
    form,.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr));gap:12px;align-items:end}
    [hidden]{display:none!important}label{display:grid;gap:4px;color:#cbd5e1;font-size:13px}input,select,textarea,button{font:inherit;color:inherit;background:#0a1220;border:1px solid #52627b;padding:9px;border-radius:7px;max-width:100%}
    button,summary{cursor:pointer}button{background:#263a56;font-weight:600}button:hover{border-color:#fb923c}textarea{min-height:76px}summary{font-size:17px;font-weight:650}
    details[open] summary{margin-bottom:14px}pre,output{white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto;display:block}output{color:#fde68a}p{margin:8px 0}
  `);
  const main = element('main'), notice = element('output');
  notice.setAttribute('role','status');
  root.append(style,main);
  let selectedModule = 'reason';
  const pageSize=75;
  let taskOffset=0,showManagement=false;
  function panel(title:string,open=false) {
    const box = element('details'); box.open=open; box.append(element('summary',title)); main.append(box); return box;
  }
  function field(form:HTMLElement,key:string,label:string,value='',type='text',options?:string[]) {
    const wrap=element('label',label);
    const input = options ? element('select') : type==='json' || type==='multiline' ? element('textarea') : element('input');
    if (input instanceof HTMLSelectElement) for (const choice of options!) { const op=element('option',choice);op.value=choice;input.append(op); }
    if (input instanceof HTMLInputElement) {input.type=type; if(type==='number') {input.min='0';input.step='1';}}
    input.setAttribute('aria-label',label); input.name=key; input.value=value; wrap.append(input); form.append(wrap);return input;
  }
  function form(box:HTMLElement,label:string,action:string,convert:(data:Row)=>Row = data=>data,after?: (result:any)=>void, send?:(data:Row)=>Promise<Row>) {
    const f=element('form'), fields=element('div'),submit=element('button',label);
    fields.className='fields';fields.style.gridColumn='1/-1';f.append(fields,submit);box.append(f);
    f.onsubmit=async e=>{
      e.preventDefault();if(busy)return;busy=true; submit.disabled=true;notice.textContent='Working…';
      try {
        const data:Row = Object.fromEntries(new FormData(f));
        for(const input of f.querySelectorAll('input[type=number]')) data[(input as HTMLInputElement).name]=Number((input as HTMLInputElement).value);
        const payload=convert(data);
        const result=send?await send(payload):await call(action,payload);
        if(!alive)return;
        notice.textContent=action==='mint_key'?'Key issued. Copy it now.': (result?.message || 'Saved'+(result?.id?' · '+result.id:''));
        if(after)after(result);else await refresh();
      }catch(err){if(alive)notice.textContent=err instanceof Error?err.message:'Request failed';}
      finally{busy=false;submit.disabled=false;}
    };
    return fields;
  }
  async function refresh(){
    let state:Row;
    try{
      if(admin) state=await call('overview',{task_limit:pageSize,task_offset:taskOffset});
      else {
        const [projects,mods]=await Promise.all([call('projects',{}),call('modules',{})]);
        state={projects:projects.projects??projects,modules:mods.modules??mods};
      }
    }catch(err){if(alive){main.replaceChildren(element('h1','Advanced Intelligence'),notice);notice.textContent=err instanceof Error?err.message:'Access unavailable';const retry=element('button','Retry');retry.onclick=refresh;main.append(retry);}return;}
    if(!alive)return;
    main.replaceChildren(element('h1',admin?'Advanced Intelligence · Admin console':'Advanced Intelligence'),notice);
    const projects:Row[]=state.projects??[], tasks:Row[]=state.tasks??[];
    const modRows:Row[]=state.modules??[];
    const pids=projects.map(p=>p.id);
    function projectField(f:HTMLElement){
      const input=field(f,'project_id','Campaign',pids[0]??'','text',pids) as HTMLSelectElement;
      Array.from(input.options).forEach((o,i)=>{o.textContent=projects[i].title+' · '+pids[i].slice(0,8);});return input;
    }
    const campaigns=panel('Enterprise campaigns',true);
    for(const p of projects)campaigns.append(element('p',p.title+' · '+p.currency+' · funded '+p.funded_minor+' / reserved '+p.reserved_minor+' / spent '+p.spent_minor+' minor units'));
    if(!projects.length)campaigns.append(element('p','No campaigns yet.'));
    for(const campaign of projects){
      if(campaign.brief && Object.keys(campaign.brief).length){
        const details=element('details');
        details.append(element('summary',campaign.title+' · campaign requirements'),element('pre',JSON.stringify(campaign.brief,null,2)));
        campaigns.append(details);
      }
    }
    const pf=form(campaigns,'Create campaign','project',d=>{
      const brief=JSON.parse(d.request_brief);
      if(!brief || Array.isArray(brief) || typeof brief!=='object')throw new Error('Enter a campaign brief as a JSON object.');
      delete d.request_brief;
      for(const key of ['module','task_type','quantity','requirements','output_format','include_media'])if(key in brief)d[key]=brief[key];
      return d;
    });
    field(pf,'request_brief','Campaign requirements (JSON)','{}','json');
    field(pf,'title','Campaign name').required=true;field(pf,'currency','Currency','NGN').required=true;
    if(admin)field(pf,'company_id','Company UUID').required=true;
    if(projects.length){
      const assistance=panel('Model assistance');
      const uses=['question_draft','preliminary_review','vision','transcription','similarity','pose','segmentation','ocr','moderation'];
      if(!admin){
        const grant=form(assistance,'Authorize provider','model_permission');
        projectField(grant);field(grant,'provider','Configured provider name').required=true;
        field(grant,'capability','Permitted use','question_draft','text',uses);
        field(grant,'agreement','Data-processing agreement reference').required=true;
        const revoke=form(assistance,'Revoke authorization','model_permission');
        projectField(revoke);field(revoke,'provider','Provider to revoke').required=true;
        field(revoke,'capability','Permitted use','question_draft','text',uses);
      }
      const output=element('pre');
      const run=form(assistance,'Request model draft','model_assistance',d=>d,result=>{output.textContent=JSON.stringify(result,null,2);});
      field(run,'task_id','Task ID').required=true;field(run,'provider','Authorized provider').required=true;
      field(run,'capability','Requested use','question_draft','text',uses);
      assistance.append(output);
    }
    if(admin && projects.length){
      const f=form(panel('Allocate existing company wallet balance'),'Allocate funds','fund');projectField(f);
      field(f,'amount_minor','Amount in minor units','','number').required=true;field(f,'reference','Unique allocation reference').required=true;
    }
    if(projects.length){
      const draft=panel('Create task draft');
      const images=element('input'),manifest=element('input');
      images.type='file';images.multiple=true;images.accept='image/*';
      manifest.type='file';manifest.accept='.json,.jsonl,application/json';
      const f=form(draft,'Save draft','task',d=>{
        for(const k of ['config','rules','output_schema']) d[k]=JSON.parse(d[k]);
        const paths:string[]=d.input_paths.split('\n').map((s:string)=>s.trim()).filter(Boolean);
        d.config={...d.config,origin:d.origin,output_schema:d.output_schema,inputs:paths.map(path=>({path}))};
        if(paths.length && !d.config.asset_path)d.config.asset_path=paths[0];
        for(const name of ['consent_text','license_text']){
          if(d[name]?.trim()) d.config[name]=d[name].trim();
          delete d[name];
        }
        d.target_country=d.target_location;
        if(admin)d.rules.verified_by_expert=d.verified==='yes';
        for(const k of ['origin','output_schema','target_location','input_paths','verified','coding_category'])delete d[k];
        d.deadline=new Date(d.deadline).toISOString();return d;
      },undefined,async data=>{
        const reference=data.studio_reference;delete data.studio_reference;
        if(data.module==='studio' && (reference || images.files?.length || manifest.files?.length)){
          return importStudioBatch(call,data,reference,Array.from(images.files || []),manifest.files?.[0] || null,
            message=>{if(alive)notice.textContent=message;});
        }
        return call('task',data);
      });
      const selectedProject=projectField(f);const module=field(f,'module','Module',selectedModule,'text',modules);
      for(const [key,label] of [['title','Task title'],['task_type','Assignment category'],['instructions','Contributor instructions'],['language','Language'],['qualification_required','Required competency'],['target_location','Authorized location (optional)'],['consent_version','Consent version'],['license_version','License version']]){
        field(f,key,label,'',key==='instructions'?'multiline':'text').required=!['qualification_required','target_location'].includes(key);
      }
      field(f,'consent_text','Contributor consent terms','','multiline');
      field(f,'license_text','Data license terms','','multiline');
      field(f,'difficulty','Difficulty','intermediate','text',['beginner','intermediate','advanced','expert']);
      for(const [k,l,v] of [['quota','Submissions','1'],['reward_minor','Contributor reward (minor units)',''],['review_reward_minor','Reviewer reward (minor units)',''],['min_reviewers','Independent reviewers','2'],['min_score','Minimum score','80']])field(f,k,l,v,'number').required=true;
      field(f,'deadline','Deadline (local time)','','datetime-local').required=true;
      field(f,'origin','Source','human','text',['human','enterprise','ai_generated']);
      if(admin)field(f,'verified','Expert-verified generated material','no','text',['no','yes']);
      const paths=field(f,'input_paths','Private input object paths (one per line)','','multiline');
      const uploads=element('label','Upload private input');const file=element('input');file.type='file';uploads.append(file);f.append(uploads);
      file.onchange=async()=>{
        if(!file.files?.length)return;
        const campaign=selectedProject.value;file.disabled=true;
        try{
          const {path}=await call('upload_input',{project_id:campaign,file:file.files[0],onProgress:(sent:number,total:number)=>{
            if(alive)notice.textContent='Uploading '+Math.round(100*sent/total)+'%';
          }});
          if(alive && selectedProject.value===campaign){paths.value=[paths.value,path].filter(Boolean).join('\n');notice.textContent='Input uploaded';}
        }catch(err){if(alive)notice.textContent=err instanceof Error?err.message:'Upload failed';}
        finally{file.disabled=false;file.value='';}
      };
      field(f,'output_schema','Required output schema','{}','json');
      const config=field(f,'config','Contributor-visible module configuration',JSON.stringify(templates[selectedModule],null,2),'json');
      const rules=field(f,'rules','Protected validation rules',selectedModule==='code'?'{"tests":[]}':'{}','json');
      const demo=document.createElement('select');demo.setAttribute('aria-label','Demonstration application');
      const demoLabel=element('label','Demonstration application');demoLabel.append(demo);f.insertBefore(demoLabel,config.parentElement);
      for(const [value,label] of [['demo_spreadsheet','Sales worksheet'],...Object.entries(workflowTitles)]){
        const option=element('option',label);option.value=value;demo.append(option);
      }
      demoLabel.hidden=selectedModule!=='agent';
      demo.onchange=()=>{
        const example=demo.value==='demo_spreadsheet'?{config:templates.agent,rules:{}}:agentExample(demo.value);
        config.value=JSON.stringify(example.config,null,2);rules.value=JSON.stringify(example.rules,null,2);
      };
      const batchControls=element('div');batchControls.className='fields';batchControls.style.gridColumn='1/-1';f.append(batchControls);
      batchControls.hidden=selectedModule!=='studio';
      field(batchControls,'studio_reference','Studio batch reference');
      const filesLabel=element('label','Import local images');images.setAttribute('aria-label','Import local images');filesLabel.append(images);
      const manifestLabel=element('label','Import private asset manifest');manifest.setAttribute('aria-label','Import private asset manifest');manifestLabel.append(manifest);
      batchControls.append(filesLabel,manifestLabel);
      batchControls.append(element('p','For a batch, select images or a JSON or JSON Lines manifest. Use the same reference and task settings to resume an import.'));
      images.onchange=()=>{if(images.files?.length)manifest.value='';};
      manifest.onchange=()=>{if(manifest.files?.length)images.value='';};
      const codeType=field(f,'coding_category','Coding assignment type','debugging','text',Object.keys(codingCategories)) as HTMLSelectElement;
      const codeLabel=codeType.parentElement!;
      f.insertBefore(codeLabel,config.parentElement);
      for(const option of codeType.options)option.textContent=codingCategories[option.value];
      const repoLabel=element('label','Import pinned repository source');
      const repoFile=element('input');repoFile.type='file';repoFile.accept='.json';repoFile.setAttribute('aria-label','Import pinned repository source');
      repoLabel.append(repoFile);f.insertBefore(repoLabel,config.parentElement);repoLabel.hidden=true;
      repoFile.onchange=async()=>{
        const file=repoFile.files?.[0];if(!file)return;
        try{
          if(file.size>500000)throw new Error('Choose a repository source JSON file within 500 KB.');
          const snapshot=JSON.parse(await file.text());
          if(typeof snapshot.starter_code!=='string' || !snapshot.repository?.source_sha256)throw new Error('Import a snapshot from repository_source.py.');
          const prior=JSON.parse(config.value);
          if(prior.coding_mode!=='repository')return;
          config.value=JSON.stringify({...prior,starter_code:snapshot.starter_code,repository:snapshot.repository},null,2);
          notice.textContent='Loaded '+snapshot.repository.file+' at '+snapshot.repository.commit;
        }catch(err){notice.textContent=err instanceof Error?err.message:'The source could not be imported';}
        finally{repoFile.value='';}
      };
      const taskCategory=f.querySelector('[name="task_type"]') as HTMLInputElement;
      const chooseCodeType=()=>{
        repoLabel.hidden=codeType.value!=='repository';
        const example=codingTemplate(codeType.value);
        config.value=JSON.stringify(example.config,null,2);
        rules.value=JSON.stringify(example.rules,null,2);
        taskCategory.value=codeType.value;
      };
      codeLabel.hidden=selectedModule!=='code';codeType.onchange=chooseCodeType;
      if(selectedModule==='code')chooseCodeType();
      module.onchange=()=>{
        if(selectedModule==='code' && taskCategory.value===codeType.value)taskCategory.value='';
        selectedModule=module.value;batchControls.hidden=selectedModule!=='studio';config.value=JSON.stringify(templates[selectedModule],null,2);rules.value=selectedModule==='code'?'{"tests":[]}':'{}';
        demoLabel.hidden=selectedModule!=='agent';demo.value='demo_spreadsheet';
        codeLabel.hidden=selectedModule!=='code';repoLabel.hidden=true;codeType.value='debugging';if(selectedModule==='code')chooseCodeType();};
    }
    if(admin){
      const flags=panel('Modules and feature flags');
      for(const m of modRows){const f=form(flags,(m.enabled?'Disable ':'Enable ')+m.module,'flag',()=>({module:m.module,enabled:!m.enabled}));f.append(element('span',m.enabled?'Enabled':'Disabled'));}
      if(projects.length){
        const ledger=panel('Contributor wallet posting');
        const output=element('output');
        const f=form(ledger,'Post eligible held earnings','post_held',data=>data,result=>{
          output.textContent=result.enabled ? result.posted+' posted · '+result.held+' held' : 'Earnings are held under the current program controls.';
        });
        projectField(f);ledger.append(output);
      }
      if(projects.length){
        const bulk=form(panel('Publish Studio batch'),'Publish funded drafts','studio_publish',
          d=>({...d,expert_verified:d.expert_verified==='on'}),undefined,
          d=>publishStudioBatch(call,d,msg=>{if(alive)notice.textContent=msg;}));
        projectField(bulk);field(bulk,'batch_reference','Studio batch reference').required=true;
        field(bulk,'expert_verified','I reviewed any AI-generated task material','on','checkbox');
      }
      const manage=panel('Task management',showManagement);
      showManagement=false;
      if(state.task_count>pageSize){
        const navigation=element('div');
        navigation.append(element('p','Tasks '+(taskOffset+1)+'–'+Math.min(taskOffset+tasks.length,state.task_count)+' of '+state.task_count));
        for(const [label,offset] of [['Previous tasks',taskOffset-pageSize],['Next tasks',taskOffset+pageSize]] as const){
          const button=element('button',label);
          button.disabled=offset<0 || offset>=state.task_count;
          button.onclick=async()=>{
            if(busy)return;
            busy=true;taskOffset=offset;showManagement=true;
            try{await refresh();}finally{busy=false;}
          };
          navigation.append(button);
        }
        manage.append(navigation);
      }
      for(const t of tasks){
        manage.append(element('p',t.title+' · '+t.module+' · '+t.status+' · quota '+t.quota));
        if(['draft','paused','active'].includes(t.status)){
          const publish=form(manage,t.status==='active'?'Pause':'Publish',t.status==='active'?'pause':'publish',d=>({task_id:t.id,expert_verified:d.expert_verified==='on'}));
          if(t.status!=='active'&&t.config?.origin==='ai_generated'){
            manage.append(element('pre',JSON.stringify({instructions:t.instructions,config:t.config,rules:t.rules},null,2)));
            field(publish,'expert_verified','I verified the generated task and private answers','on','checkbox').required=true;
          }
        }
      }
      const qa=panel('Quality assurance and appeals');
      for(const a of state.assignments??[]){
        const review=element('details');review.append(element('summary',[a.id,a.status,a.reason,a.quality_score].filter(x=>x!=null).join(' · ')),element('pre',JSON.stringify(a,null,2)));qa.append(review);
      }
      for(const a of state.appeals??[])qa.append(element('p','Appeal · '+JSON.stringify(a)));
      const jf=form(qa,'Record decision','adjudicate');field(jf,'assignment_id','Assignment ID').required=true;
      field(jf,'decision','Decision','revision','text',['approve','reject','revision']);field(jf,'score','Score','80','number');field(jf,'reason','Decision reason').required=true;
      const cf=form(panel('Contributor qualifications'),'Save qualification','credential',d=>({...d,reviewer:d.reviewer==='yes'}));
      field(cf,'user_id','Contributor UUID').required=true;field(cf,'module','Module','reason','text',modules);field(cf,'competency','Competency');field(cf,'score','Assessment score','80','number');field(cf,'reviewer','Reviewer','no','text',['no','yes']);
    }
    const delivery=panel('Dataset builder and delivery');
    const out=element('pre');
    const show=(result:any)=>{
      if(!result.files){out.textContent=JSON.stringify(result,null,2);return;}
      out.replaceChildren();
      for(const file of result.files){
        const button=element('button','Download '+file.name);
        button.onclick=()=>{const link=element('a');link.href=URL.createObjectURL(new Blob([file.content]));link.download=file.name.split('/').pop();link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);};
        out.append(button,document.createTextNode(' '));
      }
    };
    if(pids.length){
      const create=form(delivery,'Create approved dataset','dataset',d=>d.module==='All modules'?{project_id:d.project_id}:d,show);
      projectField(create);field(create,'module','Include module','All modules','text',['All modules',...modules]);
    }
    if(!admin){
      if(pids.length)projectField(form(delivery,'View campaign progress','progress',d=>d,show));
      for(const [action,id,label] of [['results','task_id','Get approved task results'],['get_dataset','dataset_id','Get dataset'],['get_export','export_id','Get export']]){
        const f=form(delivery,label,action,d=>d,show);field(f,id,id.replace('_',' ')).required=true;
      }
      const ef=form(delivery,'Create export','export',d=>d,show);field(ef,'dataset_id','Dataset ID').required=true;field(ef,'format','Format','jsonl','text',['jsonl','csv','coco','yolo','voc','webvtt','parquet','custom']);
      const keys=panel('API credentials');const keyOut=element('output');
      const kf=form(keys,'Issue key','mint_key',d=>({...d,scopes:d.scopes.split(',').map((s:string)=>s.trim())}),result=>{keyOut.textContent='Credential ID '+result.id+'\n'+result.key;});
      field(kf,'name','Key name').required=true;field(kf,'scopes','Comma-separated scopes','modules:read').required=true;
      keys.append(element('p',scopes.join(', ')),keyOut);
      const revoke=form(keys,'Revoke key','revoke_key');field(revoke,'key_id','Credential ID').required=true;
    }
    delivery.append(out);
  }
  main.append(element('p','Checking workspace access…'));void refresh();
  return ()=>{alive=false;root.replaceChildren();};
}
