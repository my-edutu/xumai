"""Import and fund discrete annotation jobs through tenant-scoped entry points."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
import time


def exercise_studio_batch(admin,worker,call,rpc,sql,uid):
    count=10000 if os.environ.get('XUM_STUDIO_BATCH_BENCHMARK')=='1' else 205
    pid=admin('project',{'company_id':uid('company'),'title':'Studio image batch','currency':'NGN'})['id']
    key=call('company','portal','mint_key',{'name':'Studio import fixture','scopes':['tasks:write']})['key']
    digest=hashlib.sha256(key.encode()).hexdigest()
    template={'module':'studio','task_type':'bounding_boxes','title':'Label the road scene','instructions':'Draw a box around each car.',
        'reward_minor':10,'review_reward_minor':2,'quota':1,'min_reviewers':1,'min_score':80,'deadline':'2099-01-01',
        'consent_version':'v2','license_version':'v1','config':{'classes':['car']}}
    batch={'project_id':pid,'batch_reference':'road-scenes','template':template}
    def asset(i):
        return {'asset_id':f'scene-{i}','asset_path':f'{pid}/road-{i}.jpg','file_name':f'road-{i}.jpg','media_type':'image','image_width':1280,'image_height':720}
    def submit(assets,fail=False):
        return rpc('service','advanced_enterprise_v1',{'p_key_hash':digest,'p_action':'task','p_data':{**batch,'assets':assets}},fail)
    sql(f"insert into storage.objects(bucket_id,name) select 'advanced-inputs','{pid}/road-'||n||'.jpg' from generate_series(1,{count}) n")
    call('elsewhere','portal','task',{**batch,'assets':[asset(1)]},fail=True)
    submit([asset(1),asset(count+1)],True)
    submit([{**asset(1),'file_name':'folder/scene.jpg'}],True)
    submit([{**asset(1),'file_name':123}],True)
    call('company','portal','task',{**batch,'template':{**template,'config':{'classes':['car','car']}},'assets':[asset(1)]},fail=True)
    assert sql(f"select count(*) from xum_advanced.tasks where project_id='{pid}'")=='0'
    start=time.monotonic()
    with ThreadPoolExecutor(max_workers=2) as pool:
        repeated=list(pool.map(lambda _:submit([asset(1)]),range(2)))
    assert sorted(r['created'] for r in repeated)==[0,1] and repeated[0]['tasks']==repeated[1]['tasks']
    for begin in range(2,count+1,100):
        # A signed company session covers the same operation without the API key's per-minute limit.
        items=[asset(i) for i in range(begin,min(begin+100,count+1))]
        result=call('company','portal','task',{**batch,'assets':items})
        assert result['created']==len(items)
    submit([{**asset(1),'image_width':640}],True)
    call('company','portal','task',{**batch,'template':{**template,'reward_minor':20},'assets':[asset(1)]},fail=True)
    tid=repeated[0]['tasks'][0]['task_id']
    publish={'project_id':pid,'batch_reference':'road-scenes'}
    admin('studio_publish',publish,fail=True)
    call('company','admin','studio_publish',publish,fail=True)
    assert sql(f"select count(*) from xum_advanced.tasks where project_id='{pid}' and status='active'")=='0'
    admin('fund',{'project_id':pid,'amount_minor':count*12,'reference':'studio-road-funding'})
    pending=count
    while pending:
        result=admin('studio_publish',publish)
        assert result['published']==min(100,pending)
        pending-=result['published']
        assert result['remaining']==pending
    elapsed=time.monotonic()-start
    assert admin('studio_publish',publish)['published']==0
    assert sql(f"select xum_advanced.reserved('{pid}')")==str(count*12)
    assert sql(f"select count(*) from xum_advanced.task_versions v join xum_advanced.tasks t on t.id=v.task_id where t.project_id='{pid}'")==str(count)
    pages=lambda after: rpc('worker','advanced_task_page_v1',{'p_module':'studio','p_limit':40,'p_after':after})
    first=pages(None)
    cursor={'id':first[-1]['id'],'deadline':first[-1]['deadline']}
    second=pages(cursor)
    assert len(first)==len(second)==40
    assert not ({t['id'] for t in first} & {t['id'] for t in second})
    assert all(t['module']=='studio' and 'rules' not in t for t in first+second)
    assert rpc('elsewhere','advanced_task_page_v1',{'p_module':'studio','p_limit':40,'p_after':None})==[]
    rpc('worker','advanced_task_page_v1',{'p_module':'studio','p_limit':102,'p_after':None},True)
    first_admin=admin('overview',{'task_limit':10,'task_offset':0})
    second_admin=admin('overview',{'task_limit':10,'task_offset':10})
    assert first_admin['task_count']>=count and len(first_admin['tasks'])==len(second_admin['tasks'])==10
    assert not ({t['id'] for t in first_admin['tasks']} & {t['id'] for t in second_admin['tasks']})
    a=worker('accept',{'task_id':tid,'consent':True})
    assert a['task']['config']['asset_path']==asset(1)['asset_path']
    payload={'asset_id':'scene-1','image_width':1280,'image_height':720,'annotations':[
        {'object_id':'car-1','type':'bounding_box','class':'car','x':20,'y':40,'width':80,'height':100}]}
    assert worker('submit',{'assignment_id':a['id'],'revision':a['revision'],'payload':payload})['status']=='submitted'
    assert worker('review',{'assignment_id':a['id'],'decision':'approve','score':92,'reason':'Box matches the car.'},name='reviewer')['status']=='approved'
    dataset=call('company','portal','dataset',{'project_id':pid,'module':'studio'})
    record=call('company','portal','get_dataset',{'dataset_id':dataset['id']})['records'][0]
    assert record['payload']==payload and record['config']['asset_path']==asset(1)['asset_path']
    print(f'Studio Imported and funded {count:,} distinct asset tasks in {elapsed:.2f}s locally. Concurrent retries, rollback, tenant isolation and approved-record export passed.')
