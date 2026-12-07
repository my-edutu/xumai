import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function exerciseConsoles(page, origin, projectId, repository) {
    async function open(role) {
        await page.evaluate(value => sessionStorage.setItem('account', value), role);
        await page.goto(origin + '/?console=' + role);
    }
    async function invoke(button, action) {
        const [res] = await Promise.all([page.waitForResponse(response => {
            const req = response.request();
            return req.method() === 'POST' && /advanced_(admin|portal)_v1$/.test(response.url()) &&
                req.postDataJSON()?.p_action === action;
        }), button.click()]);
        const body = await res.json();
        assert.ok(res.ok(), JSON.stringify(body));
        return body;
    }

    await open('admin');
    await page.getByText('Task management',{exact:true}).click();
    const management=page.locator('details').filter({has:page.getByRole('button',{name:'Next tasks'})});
    await invoke(management.getByRole('button',{name:'Next tasks'}),'overview');
    await management.getByText(/^Tasks 76–/).waitFor();
    await invoke(management.getByRole('button',{name:'Previous tasks'}),'overview');
    await management.getByText(/^Tasks 1–/).waitFor();
    await page.getByText('Task management',{exact:true}).click();
    await page.getByText('Create task draft', {exact:true}).click();
    const form = page.locator('form').filter({has:page.getByRole('button',{name:'Save draft'})});
    await form.getByLabel('Campaign', {exact:true}).selectOption(projectId);
    const chooser = form.getByLabel('Demonstration application');
    assert.equal(await chooser.isVisible(), false);
    await form.getByLabel('Module', {exact:true}).selectOption('agent');
    await chooser.selectOption('demo_support');
    assert.equal(JSON.parse(await form.getByLabel('Contributor-visible module configuration').inputValue()).environment,'demo_support');
    assert.equal(JSON.parse(await form.getByLabel('Protected validation rules').inputValue()).required_outcome.records['ticket-12'].status,'Resolved');
    async function taskSettings(title,category,instructions) {
        for(const [label,value] of Object.entries({
            'Task title':title,'Assignment category':category,'Contributor instructions':instructions,'Language':'English',
            'Consent version':'v2','License version':'v1','Contributor reward (minor units)':'1000',
            'Reviewer reward (minor units)':'50','Independent reviewers':'1','Deadline (local time)':'2099-01-01T09:00'
        })) await form.getByLabel(label,{exact:true}).fill(value);
    }
    async function publish(title,category,instructions) {
        await taskSettings(title,category,instructions);
        await invoke(form.getByRole('button',{name:'Save draft'}),'task');
        const line=page.getByText(title+' · '+(category==='repository'?'code':'agent')+' · draft · quota 1',{exact:true});
        await line.waitFor({state:'attached'});
        await page.getByText('Task management',{exact:true}).click();
        await line.waitFor();
        await invoke(line.locator('xpath=following-sibling::form[1]').getByRole('button',{name:'Publish'}),'publish');
    }
    await publish('Browser ticket desk','customer_support','Resolve the sample ticket.');
    await open('admin');
    await page.getByText('Create task draft',{exact:true}).click();
    await form.getByLabel('Campaign',{exact:true}).selectOption(projectId);
    await form.getByLabel('Module',{exact:true}).selectOption('code');
    await form.getByLabel('Coding assignment type').selectOption('repository');
    await form.getByLabel('Import pinned repository source').setInputFiles({
        name:'source.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(repository))
    });
    await page.getByText('Loaded '+repository.repository.file+' at '+repository.repository.commit,{exact:true}).waitFor();
    const config=JSON.parse(await form.getByLabel('Contributor-visible module configuration').inputValue());
    assert.equal(config.starter_code,repository.starter_code);
    assert.equal(config.repository.commit,repository.repository.commit);
    await form.getByLabel('Protected validation rules').fill(JSON.stringify({tests:[{args:[3,7],expected:10},{args:[-1,2],expected:1}]}));
    await publish('Browser repository issue','repository','Correct the subtraction in the pinned file.');

    await open('company');
    const reference='ui-road-scenes';
    async function batchForm() {
        await page.getByText('Create task draft',{exact:true}).click();
        await form.getByLabel('Campaign',{exact:true}).selectOption(projectId);
        await form.getByLabel('Module',{exact:true}).selectOption('studio');
        await taskSettings('Road scene','bounding_boxes','Label each car.');
        await form.getByLabel('Contributor-visible module configuration').fill(JSON.stringify({classes:['car']}));
        await form.getByLabel('Studio batch reference').fill(reference);
    }
    await batchForm();
    const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xv1kAAAAASUVORK5CYII=','base64');
    await form.getByLabel('Import local images').setInputFiles(['road-a.png','road-b.png'].map(name=>({name,mimeType:'image/png',buffer:pixel})));
    const [submitted,created]=await Promise.all([
        page.waitForRequest(req=>req.url().endsWith('/advanced_portal_v1') && req.postDataJSON()?.p_data?.batch_reference===reference),
        invoke(form.getByRole('button',{name:'Save draft'}),'task')
    ]);
    const assets=submitted.postDataJSON().p_data.assets;
    assert.equal(created.created,2);
    assert.ok(assets.every(a=>a.image_width===1 && a.image_height===1 && a.asset_path.startsWith(projectId+'/')));
    await page.getByText('2 task drafts created · 0 existing assets matched.',{exact:true}).waitFor();
    await open('company');
    await batchForm();
    await form.getByLabel('Import private asset manifest').setInputFiles({name:'roads.jsonl',mimeType:'text/plain',buffer:Buffer.from(assets.map(row=>JSON.stringify(row)).join('\n'))});
    const retried=await invoke(form.getByRole('button',{name:'Save draft'}),'task');
    assert.deepEqual(retried.tasks,created.tasks);
    assert.equal(retried.existing,2);
    await open('admin');
    await page.getByText('Publish Studio batch',{exact:true}).click();
    const batch=page.locator('form').filter({has:page.getByRole('button',{name:'Publish funded drafts'})});
    await batch.getByLabel('Campaign').selectOption(projectId);
    await batch.getByLabel('Studio batch reference').fill(reference);
    assert.equal((await invoke(batch.getByRole('button',{name:'Publish funded drafts'}),'studio_publish')).published,2);
    await page.getByText('2 task drafts published.',{exact:true}).waitFor();
    await open('company');
    await page.getByText('Dataset builder and delivery',{exact:true}).click();
    const delivery=page.locator('details').filter({has:page.getByRole('button',{name:'Create approved dataset'})});
    const builder=delivery.locator('form').filter({has:page.getByRole('button',{name:'Create approved dataset'})});
    await builder.getByLabel('Campaign',{exact:true}).selectOption(projectId);
    await builder.getByLabel('Include module').selectOption('agent');
    const dataset=await invoke(delivery.getByRole('button',{name:'Create approved dataset'}),'dataset');
    const createExport=delivery.locator('form').filter({has:page.getByRole('button',{name:'Create export'})});
    await createExport.getByLabel('Dataset ID',{exact:true}).fill(dataset.id);
    const exported=await invoke(createExport.getByRole('button',{name:'Create export'}),'export');
    const getExport=delivery.locator('form').filter({has:page.getByRole('button',{name:'Get export'})});
    await getExport.getByLabel('export id',{exact:true}).fill(exported.id);
    await invoke(getExport.getByRole('button',{name:'Get export'}),'get_export');
    const [download]=await Promise.all([page.waitForEvent('download'),delivery.getByRole('button',{name:/^Download .*\.jsonl$/}).first().click()]);
    const rows=(await readFile(await download.path(),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
    assert.ok(rows.length>=7 && rows.every(row=>row.module==='agent'));
    await builder.getByLabel('Include module').selectOption('studio');
    const studio=await invoke(delivery.getByRole('button',{name:'Create approved dataset'}),'dataset');
    await createExport.getByLabel('Dataset ID',{exact:true}).fill(studio.id);
    const studioExport=await invoke(createExport.getByRole('button',{name:'Create export'}),'export');
    await getExport.getByLabel('export id',{exact:true}).fill(studioExport.id);
    await invoke(getExport.getByRole('button',{name:'Get export'}),'get_export');
    await page.waitForFunction(expected=>{
      const root=document.getElementById('root').shadowRoot;
      const links=[...root.querySelectorAll('button')].filter(b=>b.textContent==='Download records.jsonl');
      return root.querySelector('output[role=status]')?.textContent?.includes(expected) && links.length>0;
    },studioExport.id);
    const [studioDownload]=await Promise.all([page.waitForEvent('download'),delivery.getByRole('button',{name:'Download records.jsonl'}).click()]);
    const source=JSON.parse((await readFile(await studioDownload.path(),'utf8')).trim()).input_assets[0];
    assert.equal(source.path,projectId+'/studio-base.svg');
    assert.equal(source.expires_in,300);
    const sourceBytes=await page.evaluate(async url=>(await fetch(url)).text(),source.signed_url);
    assert.match(sourceBytes,/<svg /);
    await page.evaluate(()=>sessionStorage.removeItem('account'));
}
