"""Run the advanced workflows through signed local HTTP requests. Requires PostgreSQL 16, PostgREST and Node 24."""
import base64
import concurrent.futures
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[2]
TESTS = ROOT / 'supabase/tests'
KEY = secrets.token_hex(32)


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def jwt(name):
    def enc(obj):
        return base64.urlsafe_b64encode(json.dumps(obj).encode()).rstrip(b'=').decode()
    claims = {'role': 'service_role' if name == 'service' else 'authenticated',
              'sub': 'user_' + name, 'exp': int(time.time()) + 3600}
    content = enc({'alg': 'HS256', 'typ': 'JWT'}) + '.' + enc(claims)
    sig = hmac.new(KEY.encode(), content.encode(), hashlib.sha256).digest()
    return content + '.' + base64.urlsafe_b64encode(sig).rstrip(b'=').decode()


def uid(name):
    return str(uuid.UUID(hashlib.md5(name.encode()).hexdigest()))


def run_suite(base, pg):
    from advanced_code_categories import exercise_code_categories, reference_snapshot
    from advanced_studio_batch import exercise_studio_batch
    def sql(command):
        return subprocess.check_output(['psql','-XAtq','-v','ON_ERROR_STOP=1','-c',command],env=pg,text=True).strip()

    def rpc(name, fn, data, fail=False):
        req = urllib.request.Request(base + '/rpc/' + fn, json.dumps(data).encode(),
                                     {'Content-Type':'application/json', 'Authorization':'Bearer ' + jwt(name)})
        try:
            with urllib.request.urlopen(req,timeout=45) as response:
                value = json.load(response)
        except urllib.error.HTTPError as error:
            message = error.read().decode()
            if fail and error.code < 500:
                return
            raise AssertionError(f'{name} {fn} {data.get("p_action")} HTTP {error.code}: {message}') from None
        assert not fail, f'{fn} {data.get("p_action")} should have failed'
        return value

    def call(name, api, action, data=None, fail=False):
        return rpc(name,'advanced_' + api + '_v1',{'p_action':action,'p_data':data or {}},fail)
    def admin(action,data=None,fail=False): return call('admin','admin',action,data,fail)
    def worker(action,data=None,fail=False,name='worker'): return call(name,'contributor',action,data,fail)
    def portal(name,action,data=None): return call(name,'portal',action,data)

    call('worker','admin','overview',fail=True)
    call('guest','portal','projects',fail=True)
    project = admin('project',{'company_id':uid('company'),'title':'Local eight-module campaign','currency':'NGN'})['id']
    assert portal('elsewhere','projects') == []
    sql(f"insert into storage.objects(bucket_id,name) values('advanced-inputs','{project}/studio-base.svg')")
    configs = {
        'reason': ({}, {'expected_answer':25000}),
        'verify': ({}, {}),
        'synthetic': ({'assets':[{'id':'A','text':'Version one'},{'id':'B','text':'Version two'}],
                       'prompt':'Describe a market','model':'fixture','model_version':'1','modality':'text'}, {}),
        'shield': ({'policy_version':'privacy-v1','policy':'Use permissioned data','categories':['privacy']}, {}),
        'code': ({'language':'javascript','entry_point':'average'}, {'tests':[{'args':[[2,4]],'expected':3},{'args':[[9]],'expected':9}]}),
        'agent': ({'rows':[{'product':'Books','revenue':90},{'product':'Cups','revenue':10}]}, {}),
        'robotics': ({'minimum_duration_seconds':2,'minimum_width':120,'video_resolution':'80p'}, {}),
        'studio': ({'asset_id':'demo','asset_path':project+'/studio-base.svg','image_width':120,'image_height':80,'classes':['cup']}, {}),
    }
    payloads = {
        'reason':{'final_answer':25000,'solution':'140000 minus 100000 minus 15000'},
        'verify':{'verdict':'false','correction':'36 states and one FCT','sources':[{'url':'https://example.org/record','excerpt':'36 states'}],'confidence':0.95,'explanation':'The cited enumerated list contradicts the claim.'},
        'synthetic':{'preferred_asset':'A','ratings':{'realism':4},'defects':['B is incomplete']},
        'shield':{'category':'privacy','severity':'major','explanation':'Permission is missing','suggested_response':'Ask for consent'},
        'code':{'language':'javascript','source':'function average(a){return a.reduce((x,y)=>x+y,0)/a.length}','explanation':'Divide by the number of values.'},
        'agent':{'events':[{'action_type':'calculate','target':'total','application':'demo_spreadsheet','timestamp_ms':45}], 'outcome':{'total':100}},
        'robotics':{'duration_seconds':4,'objects':['cup'],'actions':[{'action':'place','start_seconds':1,'end_seconds':3}]},
        'studio':{'asset_id':'demo','image_width':120,'image_height':80,'annotations':[{'object_id':'cup1','class':'cup','type':'bounding_box','x':10,'y':20,'width':15,'height':17}]},
    }
    tasks = {}
    for module,(config,rules) in configs.items():
        admin('flag',{'module':module,'enabled':True})
        tid=admin('task',{'project_id':project,'module':module,'title':'Assignment '+module,'task_type':'exercise',
            'instructions':'Use the supplied material','reward_minor':150000,'review_reward_minor':1500,
            'quota':2 if module=='reason' else 1,'min_reviewers':1,'deadline':'2099-01-01','consent_version':'v2',
            'license_version':'v1','config':config,'rules':rules})['id']
        tasks[module]=tid
        admin('publish',{'task_id':tid},fail=True)
    print('01–02  Configured eight task types. Publication rejected before funding.')
    fund={'project_id':project,'amount_minor':2000000,'reference':'local-funded-001'}
    assert admin('fund',fund)['id']==admin('fund',fund)['id']
    assert sql(f"select funded_minor from xum_advanced.campaigns where project_id='{project}'")=='2000000'
    for module,tid in tasks.items():
        admin('publish',{'task_id':tid})
        assert worker('tasks',{'module':module})==[]
        worker('accept',{'task_id':tid,'consent':True},fail=True)
        for user in ['reviewer','other','reviewertwo']:
            admin('credential',{'user_id':uid(user),'module':module,'score':95,'reviewer':user.startswith('reviewer')})
        answers=sql("select jsonb_agg(q->2) from xum_advanced.modules,jsonb_array_elements(questions) q where module='"+module+"'")
        training=worker('training',{'module':module})
        assert len(training['questions'])==len(json.loads(answers)) and 'choices' in training['questions'][0]
        assert worker('assess',{'module':module,'answers':json.loads(answers)})['passed']
        assert worker('tasks',{'module':module},name='guest')==[]
    print('03     Verified module training, scoring, monetization eligibility and restricted feeds.')
    assigned={}
    for module,tid in tasks.items():
        card=worker('tasks',{'module':module})[0]
        assert card['id']==tid and 'rules' not in card and card['reward_minor']==150000
        if module=='shield':
            assert 'policy' not in card['config']
            worker('accept',{'task_id':tid,'consent':True},fail=True)
        request={'task_id':tid,'consent':True,'sensitive_consent':module=='shield'}
        a=worker('accept',request)
        aid=a['id']; assigned[module]=aid
        assert worker('accept',request)['id']==aid
        a=worker('save',{'assignment_id':aid,'revision':a['revision'],'draft':{'note':'checkpoint'}})
        worker('save',{'assignment_id':aid,'revision':0,'draft':{}},fail=True)
        mine=worker('mine',{'module':module})[0]
        assert mine['draft']=={'note':'checkpoint'} and a['revision']==mine['revision']
        assert mine['sensitive_consent'] == (module == 'shield')
        assert all(own['id'] != aid for own in worker('mine',{'module':module},name='other'))
        if module=='robotics':
            path=aid+'/guided.mp4'
            def storage_write(user):
                return sql(f"""set role authenticated; set request.jwt.claims='{{"sub":"user_{user}","role":"authenticated"}}';
                    select public.advanced_media_allowed_v1('advanced-assets','{path}',true)""")
            assert storage_write('worker')=='t' and storage_write('other')=='f'
            worker('asset',{'assignment_id':aid,'path':path,'kind':'video'},fail=True)
            sql(f"""set role authenticated; set request.jwt.claims='{{"sub":"user_worker","role":"authenticated"}}';
                insert into storage.objects(bucket_id,name) values('advanced-assets','{path}')""")
            for _ in range(2): worker('asset',{'assignment_id':aid,'path':path,'kind':'video'})
            assert worker('recording_quality',{'assignment_id':aid,'path':path})['status']=='pending'
            worker('recording_quality',{'assignment_id':aid,'path':path},name='other',fail=True)
            payloads[module]['video_path']=path
            discarded=aid+'/discarded.mp4'
            sql(f"insert into storage.objects(bucket_id,name) values('advanced-assets','{discarded}')")
            worker('asset',{'assignment_id':aid,'path':discarded,'kind':'video'})
            payloads[module].update({'camera':{'width':120,'height':80},
                'frames':[{'label':'cup','timestamp_seconds':1,'x':5,'y':10,'width':20,'height':25}],
                'keypoints':[{'label':'left wrist','timestamp_seconds':1,'x':45,'y':50}]})
            invalid={**payloads[module],'frames':[{**payloads[module]['frames'][0],'width':300}]}
            worker('submit',{'assignment_id':aid,'revision':a['revision'],'payload':invalid},fail=True)
        if module=='code':
            source=payloads[module]['source']
            assert worker('run_code',{'assignment_id':aid,'source':source,'language':'javascript'})['status']=='queued'
            job=call('service','code_worker','claim')
            assert 'expected' in job['tests'][0]
            grade=subprocess.check_output(['node','--input-type=module','-e',
                "import {grade} from './sandbox.mjs'; import {readFileSync} from 'node:fs'; console.log(JSON.stringify(await grade(JSON.parse(readFileSync(0,'utf8')))))"],
                input=json.dumps(job),text=True,cwd=ROOT/'supabase/workers/code')
            call('service','code_worker','finish',{'id':job['id'],'token':job['token'],**json.loads(grade)})
            assert worker('code_status',{'assignment_id':aid})['status']=='passed'
            assert worker('code_status',{'assignment_id':aid,'job_id':job['id']})['status']=='passed'
            assert worker('code_status',{'assignment_id':aid,'job_id':str(uuid.uuid4())})['status']=='idle'
        sub={'assignment_id':aid,'revision':a['revision'],'payload':payloads[module]}
        worker('submit',{**sub,'payload':{}},fail=True)
        submitted=worker('submit',sub)
        assert submitted['status']=='submitted' and worker('submit',sub)['round']==1
        review={'assignment_id':aid,'decision':'approve','reason':'Checked against the rubric','score':96,'sensitive_consent':module=='shield'}
        worker('review',review,fail=True)
        assert any(r['id']==aid for r in worker('reviews',{'module':module},name='reviewer'))
        if module=='shield':
            worker('open_review',{'assignment_id':aid},fail=True,name='reviewer')
            assert worker('open_review',{'assignment_id':aid,'sensitive_consent':True},name='reviewer')['payload']
        if module in ('verify','robotics'):
            worker('review',review,fail=True,name='reviewer')
            check=call('service','quality_worker','claim')
            if module=='verify':
                assert check['resource']==payloads[module]['sources'][0]['url']
                # External research site connectivity is supplied by a deterministic HTTP fixture.
                inspection={'accessible':True,'http_status':200,'checked_at':'2026-12-06T00:00:00Z'}
            else:
                inspection=json.loads(subprocess.check_output(['node',str(TESTS/'advanced_media_fixture.mjs')],text=True))
            call('service','quality_worker','finish',{'id':check['id'],'token':check['token'],'result':inspection})
        if module=='robotics':
            assert worker('recording_quality',{'assignment_id':aid,'path':path})=={'status':'ready','result':inspection}
        with concurrent.futures.ThreadPoolExecutor(2) as executor:
            states=list(executor.map(lambda _:worker('review',review,name='reviewer')['status'],range(2)))
        assert states==['approved','approved']
    print('04–08  All eight modules passed assignment, draft restore, validation, submission and independent review.')
    earnings=worker('earnings')
    assert len(earnings)==8 and all(r['state']=='held' for r in earnings)
    assert len(worker('earnings',name='reviewer'))==8
    assert sql("select count(*) from public.transactions")=='0'
    assert admin('post_held',{'project_id':project})=={'enabled':False,'posted':0,'held':16}
    print('09     Concurrent review retries produced exactly one contributor and reviewer entitlement each. Launch hold enforced.')
    a=worker('accept',{'task_id':tasks['reason'],'consent':True},name='other')
    sub=worker('submit',{'assignment_id':a['id'],'revision':0,'payload':{'final_answer':25000,'solution':'Revenue less costs and overhead.'}},name='other')
    reject={'assignment_id':a['id'],'decision':'reject','score':25,'reason':'Explain the numerical steps.'}
    assert worker('review',reject,name='reviewer')['status']=='rejected'
    assert worker('mine',{'module':'reason'},name='other')[0]['reason']==reject['reason']
    worker('appeal',{'assignment_id':a['id'],'reason':'Please reconsider the explanation.'},name='other')
    admin('adjudicate',{'assignment_id':a['id'],'decision':'revision','reason':'Additional work allowed','score':50})
    assert worker('mine',{'module':'reason'},name='other')[0]['status']=='revision'
    print('10     Rejection reason, appeal and adjudicated revision returned to the contributor.')
    dataset=admin('dataset',{'project_id':project})
    assert dataset['count']==8
    api_key=portal('company','mint_key',{'name':'QA','scopes':['results:read','datasets:read','exports:write','exports:read']})['key']
    def api(secret,action,d,fail=False):
        return rpc('service','advanced_enterprise_v1',{'p_key_hash':hashlib.sha256(secret.encode()).hexdigest(),'p_action':action,'p_data':d},fail)
    foreign=portal('elsewhere','mint_key',{'name':'QA','scopes':['results:read']})['key']
    api(foreign,'results',{'task_id':tasks['reason']},True)
    api(api_key,'project',{'title':'unauthorized'},True)
    records=api(api_key,'get_dataset',{'dataset_id':dataset['id']})['records']
    assert len(records)==8 and all(r['consent_version']=='v2' and r['license_version']=='v1' and r['contributor_id'].startswith('XUM_') for r in records)
    index = {record['module']: record['item_counts'] for record in records}
    assert index['studio']['annotation_object'] == 1
    assert index['verify']['verification_source'] == 1
    assert index['agent']['agent_event'] == 1
    assert index['robotics']['robotics_segment'] == 1
    assert sql("select detail->>'target' from xum_advanced.agent_action_events") == 'total'
    assert sql("select count(*) from xum_advanced.synthetic_assets") == '2'
    assert sql(f"select not (xum_advanced.records('{project}','{tasks['robotics']}')::text like '%discarded.mp4%')")=='t'
    assert sql(f"""set role authenticated; set request.jwt.claims='{{"sub":"user_company","role":"authenticated"}}';
        select not public.advanced_media_allowed_v1('advanced-assets','{discarded}',false)""")=='t'
    assert sql("select count(*) from xum_advanced.reasoning_rubrics") == '1'
    for module in configs:
        assert len(api(api_key,'results',{'task_id':tasks[module]})['records'])==1
    api(api_key,'export',{'dataset_id':dataset['id'],'format':'yolo'},True)
    exp=api(api_key,'export',{'dataset_id':dataset['id'],'format':'jsonl'})
    assert api(api_key,'get_export',{'export_id':exp['id']})['records']==records
    assert uid('worker') not in json.dumps(records) and '@example.invalid' not in json.dumps(records)
    print('11–14  Versioned dataset, scoped API results, tenant denial and retained consent/license passed.')
    overview=admin('overview')
    assert len(overview['tasks'])==8 and len(overview['appeals'])==1 and overview['projects'][0]['spent_minor']==8*151500+1500
    assert sql("select count(*) from public.projects")=='1'
    assert sql("select count(*) from xum_advanced.audit")!='0'
    print('15     Admin overview reconciled costs, quality, appeals, quotas and project totals.')
    gateway_key=portal('company','mint_key',{'name':'Gateway test','scopes':[
        'modules:read','projects:write','projects:read','tasks:write','tasks:read','results:read','datasets:write',
        'datasets:read','exports:write','exports:read','webhooks:write']})['key']
    sql(f"insert into storage.objects(bucket_id,name) values('advanced-inputs','{project}/gateway-road.png')")
    subprocess.run(['node',str(TESTS/'advanced_gateway_e2e.mjs')],check=True,input=json.dumps(
        {'base':base,'role':jwt('service'),'key':gateway_key,'other':foreign,'tid':tasks['reason'],'project':project}),text=True)
    event=call('service','webhook_worker','claim')
    assert event['body']['event']=='dataset.ready' and event['encrypted_secret'].startswith('v1.')
    call('service','webhook_worker','finish',{'id':event['id'],'token':event['token'],'delivered':True})
    later=call('service','webhook_worker','claim')
    assert later['id']!=event['id'] and later['body']['event']=='dataset.ready'
    call('service','webhook_worker','finish',{'id':later['id'],'token':later['token'],'delivered':True})
    assert call('service','webhook_worker','claim') is None
    sql("update xum_advanced.api_keys set calls=rate_limit,window_start=now() where name='Gateway test'")
    api(gateway_key,'modules',{},True)
    print('API    All eleven routes, export files, scope and tenant checks, rate limiting and the webhook outbox passed.')
    # Existing financial gate is deliberately unchanged. Simulate enabling it in a rolled-back local transaction.
    assert sql(f"""begin; alter table xum_monetization.program_controls drop constraint xum_financial_features_locked;
      update xum_monetization.program_controls set earnings_enabled=true;
      set local request.jwt.claims='{{"role":"authenticated","sub":"user_admin"}}';
      do $post$ begin
        if (public.advanced_admin_v1('post_held','{{"project_id":"{project}"}}')->>'posted')::int<>17 then raise exception 'Posting count mismatch'; end if;
        if (public.advanced_admin_v1('post_held','{{"project_id":"{project}"}}')->>'posted')::int<>0 then raise exception 'Duplicate posting'; end if;
      end $post$;
      select count(*)=17 and count(distinct transaction_id)=17 from xum_advanced.earnings where state='credited'; rollback;""").strip()=='t'
    assert sql("select count(*) from public.transactions")=='0'
    assert sql("""begin; insert into public.tasks(title,description,task_type,reward)
      values('Legacy voice','Record the prompt','audio',1);
      select title from public.get_user_task_feed(md5('worker')::uuid,'audio',null,10); rollback;""")=='Legacy voice'
    assert rpc('worker','get_my_monetization_status_v1',{})['status']=='eligible'
    print('16     Existing task feed and signed Monetization Center RPC remain operational.')
    examples=json.loads(subprocess.check_output(['node','--disable-warning=MODULE_TYPELESS_PACKAGE_JSON','--input-type=module','-e',
        "import {workflowExamples,agentExample} from './shared/agentTaskTemplates.ts'; console.log(JSON.stringify(Object.keys(workflowExamples).map(agentExample)))"],cwd=ROOT,text=True))
    for example in examples:
        cfg,rules=example['config'],example['rules']
        env=cfg['environment']
        tid=admin('task',{'project_id':project,'module':'agent','title':env,'task_type':env,'instructions':'Complete the demonstration.',
            'reward_minor':1000,'quota':1,'min_reviewers':1,'deadline':'2099-01-01','consent_version':'v2','license_version':'v1','config':cfg,'rules':rules})['id']
        admin('publish',{'task_id':tid})
        a=worker('accept',{'task_id':tid,'consent':True})
        events=[]
        def event(kind,target,**data):
            events.append({'action_type':kind,'target':target,'application':env,'result':'success','timestamp_ms':len(events)*500,**data})
        records={item['id']:dict(item.get('values',{})) for item in cfg['items']}
        for target,expected in rules['required_outcome']['records'].items():
            event('select_item',target)
            for key,value in expected.items():
                event('edit_field',target,field=key,value=value)
                records[target][key]=value
        event('save','workspace')
        payload={'environment':env,'events':events,'outcome':{'records':records,'saved':True}}
        request={'assignment_id':a['id'],'revision':a['revision']}
        worker('submit',{**request,'payload':{**payload,'events':[events[0],events[-1]]}},fail=True)
        worker('submit',{**request,'payload':{**payload,'events':events[:-1]}},fail=True)
        assert worker('submit',{**request,'payload':payload})['status']=='submitted'
        assert worker('review',{'assignment_id':a['id'],'decision':'approve','score':95,'reason':'Reviewed the saved demonstration.'},name='reviewer')['status']=='approved'
        record=json.loads(sql(f"select xum_advanced.records('{project}','{tid}')"))[0]
        assert record['payload']==payload and record['item_counts']['agent_event']==len(events)
    print('Agent  Seven additional demonstration applications passed independent review and artifact reconstruction. Forged and unsaved outcomes were rejected.')
    exercise_studio_batch(admin,worker,call,rpc,sql,uid)
    define_code=exercise_code_categories(project,admin,worker,call,sql)
    if os.environ.get('XUM_BROWSER_E2E'):
        for kind in ('documentation','review','comparison','test_generation'):
            admin('publish',{'task_id':define_code(kind,'Browser code '+kind)})
        title='Browser reasoning task'
        tid=admin('task',{'project_id':project,'module':'reason','title':title,'task_type':'exercise','instructions':'Calculate net profit.',
            'reward_minor':1000,'quota':1,'min_reviewers':1,'deadline':'2099-01-01','consent_version':'v2','license_version':'v1',
            'config':{'question':'What is net profit?'},'rules':{'expected_answer':25000}})['id']
        admin('publish',{'task_id':tid})
        agent_title='Browser sales worksheet'
        agent_task=admin('task',{'project_id':project,'module':'agent','title':agent_title,'task_type':'spreadsheet',
            'instructions':'Calculate the total, sort the products and save your summary.','reward_minor':1000,'quota':1,
            'min_reviewers':1,'deadline':'2099-01-01','consent_version':'v2','license_version':'v1',
            'config':configs['agent'][0],'rules':{'required_outcome':{'sorted':True,'saved':True}}})['id']
        admin('publish',{'task_id':agent_task})
        extra={}
        studio_file=project+'/studio-cup.svg'
        sql(f"insert into storage.objects(bucket_id,name) values('advanced-inputs','{studio_file}')")
        for mod, cfg in {
            'studio':{'asset_id':'studio-cup','asset_path':studio_file,'media_type':'image','file_name':'cup.svg',
                      'classes':['cup'],'image_width':120,'image_height':80},
            'robotics':{'minimum_duration_seconds':2},
            'code':{'language':'javascript','entry_point':'average','starter_code':'function average(values) { return 0; }'},
            'verify':{'claim':'The sample office opens on Monday.','claim_date':'2026-01-01'},
            'shield':{'policy':'Ask before sharing private records.','policy_version':'consent-v2','response':'Sample confidential response.','categories':['privacy']},
            'synthetic':{**configs['synthetic'][0],'assets':[*configs['synthetic'][0]['assets'],{'id':'C','text':'Version three'}]},
        }.items():
            extra[mod]=admin('task',{'project_id':project,'module':mod,'title':'Browser '+mod,'task_type':'exercise',
                'instructions':'Review the supplied example.','reward_minor':1000,'quota':1,'min_reviewers':1,'deadline':'2098-01-01' if mod=='studio' else '2099-01-01',
                'consent_version':'v2','license_version':'v1','config':cfg,'rules':configs['code'][1] if mod=='code' else {}})['id']
            admin('publish',{'task_id':extra[mod]})
        subprocess.run(['node',str(TESTS/'advanced_browser_e2e.mjs')],check=True,input=json.dumps(
            {'title':title,'agentTitle':agent_title,'token':jwt('worker'),'otherToken':jwt('other'),'reviewerToken':jwt('reviewer'),'workerCredential':jwt('service'),'adminToken':jwt('admin'),'repository':reference_snapshot(),'companyToken':jwt('company'),'projectId':project,'studioFile':studio_file,'base':base}),text=True)
        assert sql("select status from xum_advanced.assignments where task_id='"+tid+"'")=='submitted'
        agent=next(a for a in worker('mine',{'module':'agent'}) if a['task_id']==agent_task)
        assert agent['status']=='submitted' and agent['payload']['outcome']['total']==100
        ticket=sql("select id from xum_advanced.tasks where title='Browser ticket desk' and project_id='"+project+"'")
        assert ticket
        ticket_result=next(a for a in worker('mine',{'module':'agent'}) if a['task_id']==ticket)
        assert ticket_result['status']=='submitted' and ticket_result['payload']['outcome']['records']['ticket-12']['status']=='Resolved'
        assert [e['action_type'] for e in agent['payload']['events']]==['formula','sort','summarize','save']
        outcomes={m:next(a for a in worker('mine',{'module':m}) if a['task_id']==t) for m,t in extra.items()}
        assert all(a['status']==('revision' if m=='robotics' else 'submitted') for m,a in outcomes.items())
        capture=outcomes['robotics']['payload']
        assert capture['objects']==['cup'] and capture['actions']==[{'action':'place','start_seconds':1,'end_seconds':3}]
        assert capture['video_path'].startswith(outcomes['robotics']['id']+'/') and 3.9<=capture['duration_seconds']<=4.1
        annotation=outcomes['studio']['payload']['annotations'][0]
        assert annotation['class']=='cup' and abs(annotation['width']-60)<=2 and abs(annotation['height']-40)<=2
        assert len(outcomes['verify']['payload']['sources'])==2 and outcomes['verify']['payload']['correction']=='It opens on Tuesday.'
        assert outcomes['shield']['payload']['policy_version']=='consent-v2'
        code=outcomes['code']
        assert sql(f"select count(*) from xum_advanced.code_jobs j join xum_advanced.assignments a on a.id=j.assignment_id where a.id='{code['id']}' and j.source=a.payload->>'source' and j.status='passed' and j.passed=2")=='1'
        assert outcomes['synthetic']['payload']['preferred_asset']=='C' and outcomes['synthetic']['payload']['ranking']==['A','C','B']
        assert sql(f"select count(*) from xum_advanced.studio_batch_assets b join xum_advanced.tasks t on t.id=b.task_id where b.project_id='{project}' and b.reference='ui-road-scenes' and t.status='active' and t.config->>'image_width'='1'")=='2'
        print('Browser  Company uploaded two private images, replayed the same tasks from a JSON Lines manifest, and staff published both funded drafts.')
        print('Browser  Admin configured and published an Agent exercise. Company exported approved Agent records. Home opened the qualified Reason marketplace.')
        print('Browser  Operator imported a Git snapshot and published a repository issue. Contributor submitted the tested fix, authored tests, a code review, documentation and a candidate comparison.')
        print('Browser  Independent reviewer opened the authorized recording and returned it for revision.')
        print('Browser  All eight contributor workspaces submitted through PostgreSQL, including a graded coding job, Studio box and registered Robotics upload.')
    return tasks


def main():
    for tool in ['initdb','pg_ctl','psql','createdb','postgrest','node']:
        if not shutil.which(tool): raise RuntimeError('Required local tool: '+tool)
    with tempfile.TemporaryDirectory(prefix='xai-test-',dir=os.environ.get('XUM_TEST_TMPDIR','/tmp')) as folder:
        path=Path(folder); dbport=free_port(); port=free_port()
        pg={**os.environ,'PGHOST':folder,'PGPORT':str(dbport),'PGDATABASE':'postgres'}
        # Never inherit a database URL or target from the developer environment.
        pg.pop('PGSERVICE',None); pg.pop('PGUSER',None)
        with open(path/'suite.log','w+') as log:
            def run(args):
                p=subprocess.run(args,env=pg,stdout=log,stderr=log)
                if p.returncode:
                    log.flush(); log.seek(0)
                    raise RuntimeError(log.read()[-4000:])
            run(['initdb','-D',folder+'/data','--wal-segsize=1','--no-locale','-E','UTF8','-A','trust'])
            run(['pg_ctl','-D',folder+'/data','-l',folder+'/postgres.log','-o',
                f"-k {folder} -p {dbport} -c listen_addresses='' -c max_wal_size=32MB -c min_wal_size=2MB",'-w','start'])
            api=None
            try:
                run(['createdb','advanced_legacy_regression'])
                run(['psql','-Xq','-d','advanced_legacy_regression','-v','ON_ERROR_STOP=1','-f',str(TESTS/'legacy_export_access.sql')])
                for file in [TESTS/'advanced_bootstrap.sql',*sorted((ROOT/'supabase/migrations').glob('*_advanced_*.sql')),TESTS/'advanced_seed.sql']:
                    run(['psql','-Xq','-v','ON_ERROR_STOP=1','-f',str(file)])
                for regression in ['advanced_studio_agreement.sql','advanced_model_authorization.sql']:
                    run(['psql','-Xq','-v','ON_ERROR_STOP=1','-f',str(TESTS/regression)])
                env={**pg,'PGRST_DB_URI':f'postgresql:///postgres?host={folder}&port={dbport}',
                     'PGRST_JWT_SECRET':KEY,'PGRST_DB_ANON_ROLE':'anon','PGRST_DB_SCHEMAS':'public',
                     'PGRST_SERVER_HOST':'127.0.0.1','PGRST_SERVER_PORT':str(port)}
                api=subprocess.Popen(['postgrest'],env=env,stdout=log,stderr=log)
                base=f'http://127.0.0.1:{port}'
                deadline = time.monotonic() + 30
                while time.monotonic() < deadline:
                    if api.poll() is not None:
                        raise RuntimeError(f'PostgREST exited during startup (status {api.returncode})')
                    try:
                        with urllib.request.urlopen(base,timeout=1):
                            break
                    except OSError:
                        time.sleep(.1)
                else:
                    raise RuntimeError('PostgREST did not become ready within 30 seconds')
                run_suite(base,pg)
            finally:
                if api:
                    api.terminate()
                    try:
                        api.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        api.kill()
                        api.wait()
                run(['pg_ctl','-D',folder+'/data','-m','fast','-w','stop'])


if __name__=='__main__':
    main()
