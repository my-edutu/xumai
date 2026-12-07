"""Category coverage against signed user RPCs, real Git objects and isolated code execution."""
import json
from pathlib import Path
import subprocess
import tempfile

ROOT=Path(__file__).resolve().parents[2]


def reference_snapshot():
    with tempfile.TemporaryDirectory() as temp:
        path=Path(temp)
        def git(*args):
            return subprocess.check_output(['git','-C',temp,'-c','core.hooksPath=/dev/null','-c','commit.gpgSign=false',
                '-c','user.email=fixture@example.invalid','-c','user.name=Fixture',*args],stderr=subprocess.DEVNULL,text=True)
        git('init')
        original='function sum(a,b){return a-b;}\n'
        (path/'sum.js').write_text(original)
        git('add','sum.js')
        git('commit','-m','Reference file')
        (path/'sum.js').write_text('working tree replacement')
        bundle=json.loads(subprocess.check_output(['python3',str(ROOT/'supabase/tools/repository_source.py'),'--repo',temp,
            '--file','sum.js','--url','https://example.invalid/sample/arithmetic','--issue','Correct signed addition.',
            '--license-reference','Fixture owner grant'],text=True))
        assert bundle['starter_code']==original and bundle['repository']['commit']==git('rev-parse','HEAD').strip()
        assert bundle['repository']['git_blob']==git('rev-parse','HEAD:sum.js').strip()
        return bundle


def exercise_code_categories(project,admin,worker,call,sql):
    templates=json.loads(subprocess.check_output(['node','--input-type=module','-e',
        "import {codingCategories,codingTemplate} from './shared/codeTaskTemplates.ts';console.log(JSON.stringify(Object.fromEntries(Object.keys(codingCategories).map(k=>[k,codingTemplate(k)]))))"],cwd=ROOT,text=True))
    repo=reference_snapshot()
    good='function sum(a,b){return a+b;}'
    cases=[{'args':[2,-3],'expected':-1}]
    common={'project_id':project,'module':'code','instructions':'Complete the specified coding assignment.','reward_minor':100,
        'quota':1,'min_reviewers':1,'deadline':'2099-01-01','consent_version':'v2','license_version':'v1'}

    def define(category,title):
        ex=templates[category]
        return admin('task',{**common,'task_type':category,'title':title,**ex})['id']

    def run(aid,source,who='worker'):
        worker('run_code',{'assignment_id':aid,'source':source,'language':'javascript'},name=who)
        job=call('service','code_worker','claim')
        assert job['source']==source
        score=json.loads(subprocess.check_output(['node','--input-type=module','-e',
            "import {grade} from './sandbox.mjs';import {readFileSync} from 'node:fs';console.log(JSON.stringify(await grade(JSON.parse(readFileSync(0,'utf8')))))"],
            input=json.dumps(job),cwd=ROOT/'supabase/workers/code',text=True))
        call('service','code_worker','finish',dict(id=job['id'],token=job['token'],**score))
        return score

    templates['repository']['config'].update(repo)
    templates['repository']['rules']=templates['generation']['rules']
    bad_repo=admin('task',{**common,'task_type':'repository','title':'Mismatched source hash','rules':templates['repository']['rules'],
        'config':{**templates['repository']['config'],'starter_code':'different bytes'}})['id']
    admin('publish',{'task_id':bad_repo},fail=True)

    for category in templates:
        tid=define(category,'QA code '+category)
        admin('publish',{'task_id':tid})
        a=worker('accept',{'task_id':tid,'consent':True})
        aid=a['id']
        assert 'rules' not in a['task'] and 'reference_source' not in a['task']['config']
        args={'assignment_id':aid,'revision':a['revision']}
        p={'language':'javascript','explanation':'Independently prepared '+category+' evidence for signed addition.'}
        if category in ('generation','debugging','optimization','repository'):
            p['source']=good
            assert run(aid,good)['passed']==2
        elif category=='documentation':
            p.update(summary='Add two signed numbers.',parameters='Two numeric arguments.',return_value='Their signed sum.',example='sum(1,2) returns 3.')
            worker('submit',{**args,'payload':{**p,'example':''}},fail=True)
        elif category=='review':
            finding={'line':2,'severity':'high','finding':'The function subtracts.', 'recommendation':'Use addition.'}
            p.update(verdict='request_changes',findings=[finding])
            worker('submit',{**args,'payload':{**p,'findings':[{**finding,'line':50}]}},fail=True)
        elif category=='comparison':
            p.update(preferred='B',assessments={'A':'Subtracts the second input.','B':'Correctly adds both inputs.'})
            worker('submit',{**args,'payload':{**p,'preferred':'C'}},fail=True)
            worker('submit',{**args,'payload':{**p,'assessments':{'A':'Omitted other solution'}}},fail=True)
        else:
            worker('run_code',{'assignment_id':aid,'language':'javascript','source':'[]'},fail=True)
            partial=json.dumps([{'args':[2,3],'expected':5}])
            assert run(aid,partial)['failed']==1
            worker('submit',{**args,'payload':{**p,'source':partial,'test_cases':json.loads(partial)}},fail=True)
            p.update(source=json.dumps(cases),test_cases=cases)
            assert run(aid,p['source'])['passed']==3
            worker('submit',{**args,'payload':{**p,'test_cases':[]}},fail=True)
        if category in ('documentation','review','comparison'):
            worker('run_code',{'assignment_id':aid,'source':good,'language':'javascript'},fail=True)
        assert worker('submit',{**args,'payload':p})['status']=='submitted'
        assert worker('review',{'assignment_id':aid,'decision':'approve','score':95,'reason':'Reviewed the source and exercise.'},name='reviewer')['status']=='approved'
        record=json.loads(sql(f"select xum_advanced.records('{project}','{tid}')"))[0]
        assert record['payload']==p and record['quality_report']['coding']['mode']==templates[category]['config']['coding_mode']
        assert 'reference_source' not in json.dumps(record) and 'alternatives' not in record['config']
    print('Code   Eight assignment categories passed independent review and approved-record export. Authored tests distinguished protected alternatives. Repository import preserved the committed bytes.')
    # Two independently signed contributors see no source or identity of the other.
    # The same program with renamed locals and comments still requests expert review.
    other_project=admin('project',{'company_id':sql("select md5('elsewhere')::uuid"),'title':'Independent code campaign','currency':'NGN'})['id']
    admin('fund',{'project_id':other_project,'amount_minor':1000,'reference':'code-similarity-isolation'})
    original="""function sum(first,second) {
      let measurements = [first, second];
      let total = 0;
      for (let entry of measurements) {
        if (Number.isFinite(entry)) { total += entry; }
      }
      return total;
      total = -999;
    }"""
    renamed=original.replace('measurements','values').replace('entry','n').replace('total','result') + '\n// Local formatting'
    for index,(pid,who,source,flag) in enumerate([(project,'worker',original,False),(other_project,'other',renamed,False),(project,'other',renamed,True)]):
        tid=admin('task',{**common,'project_id':pid,'title':'Similarity exercise '+str(index),'task_type':'generation',**templates['generation']})['id']
        admin('publish',{'task_id':tid})
        a=worker('accept',{'task_id':tid,'consent':True},name=who)
        score=run(a['id'],source,who)
        assert score['analysis']['notes'][0]['rule']=='unreachable_statement' and len(score['fingerprints'])>=12
        submitted=worker('submit',{'assignment_id':a['id'],'revision':a['revision'],'payload':{
            'language':'javascript','source':source,'explanation':'Review sample '+str(index)}},name=who)
        checks=submitted['checks']
        assert checks['coding']['similarity']['review_suggested'] is flag and checks['requires_expert'] is flag
        assert 'fingerprints' not in json.dumps(checks) and checks['duplicate'] is False
        verdict=worker('review',{'assignment_id':a['id'],'decision':'approve','score':95,'reason':'Inspected source.'},name='reviewer')
        assert verdict['status']==('escalated' if flag else 'approved')
        if flag:
            admin('adjudicate',{'assignment_id':a['id'],'decision':'approve','score':90,'reason':'Expert confirmed authorized reuse.'})
    print('Code   Static findings and normalized similarity reached review. Cross-campaign matches stayed private. Flagged work required an independent expert decision.')
    return define
