import assert from 'node:assert/strict';

// Legacy submissions use three distinct table shapes. Capture the actual Supabase
// client's HTTP writes so a shifted vote argument or missing details field fails.
export async function exerciseLegacyVotes(page,origin) {
    const day='2026-01-01T00:00:00Z';
    const inputs=[
        {table:'lexicon_submissions', id:'11111111-0000-4000-8000-000000000001',concept:'Water',local_word:'Omi',submitted_at:day},
        {table:'rlhf_submissions',id:'11111111-0000-4000-8000-000000000002',original_response:'The old answer',corrected_response:'The revised answer',created_at:day},
        {table:'submissions',id:'11111111-0000-4000-8000-000000000003',submission_data:{task_type:'text',translation_text:'Example translation'},created_at:day}
    ];
    const writes=[];
    const urlPattern=/\/rest\/v1\/(lexicon_submissions|rlhf_submissions|submissions|validation_votes|submission_validations)(\?|$)/;
    const handle=async route=>{
        const req=route.request(), u=new URL(req.url()), table=u.pathname.split('/').pop();
        const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,HEAD,POST,OPTIONS','content-type':'application/json'};
        if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
        if(req.method()==='HEAD')return route.fulfill({status:200,headers:{...headers,'content-range':'*/0'}});
        if(req.method()==='POST'){
            writes.push({table,...req.postDataJSON()});
            return route.fulfill({status:201,headers});
        }
        const rows=inputs.filter(item=>item.table===table && !writes.some(v=>v.submission_id===item.id));
        await route.fulfill({status:200,headers,body:JSON.stringify(rows)});
    };
    await page.route(urlPattern,handle);
    try{
        await page.goto(origin+'/?legacyVotes=1');
        await page.getByText('Omi',{exact:true}).waitFor();
        await page.getByText('Approve',{exact:true}).click();
        await page.getByText('Submit vote',{exact:true}).click();
        await page.getByText('The revised answer',{exact:true}).waitFor();
        await page.getByText('Reject',{exact:true}).click();
        await page.getByPlaceholder(/Background noise/).fill('The correction needs evidence.');
        await page.getByText('Submit vote',{exact:true}).click();
        await page.getByText('Example translation',{exact:true}).waitFor();
        await page.getByText('Approve',{exact:true}).click();
        await page.getByText('Submit vote',{exact:true}).click();
        await page.getByText('All caught up!',{exact:true}).waitFor();
        assert.deepEqual(writes,[
            {table:'validation_votes',submission_id:inputs[0].id,user_id:'reviewer',submission_type:'lexicon',vote:'approve',reason:null},
            {table:'validation_votes',submission_id:inputs[1].id,user_id:'reviewer',submission_type:'rlhf',vote:'reject',reason:'The correction needs evidence.'},
            {table:'submission_validations',submission_id:inputs[2].id,validator_id:'reviewer',vote:'approve',confidence:3,reason:null}
        ]);
    }finally{await page.unroute(urlPattern,handle);}
}
