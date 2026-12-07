// Exercise the contributor component and file picker in Chromium with a generated moving clip.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {build} from 'vite';

const app = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.XUM_PLAYWRIGHT_MODULE || 'playwright');
const video = execFileSync(process.env.XUM_FFMPEG || 'ffmpeg', [
    '-loglevel','error','-f','lavfi','-i','testsrc2=size=160x90:rate=10','-t','4','-threads','1',
    '-c:v','libvpx','-deadline','realtime','-f','webm','pipe:1',
]);
let browser, server;
try {
    const built = await build({
        configFile: join(app,'vite.config.ts'), root:app, logLevel:'error',
        plugins:[{name:'robotics-browser-fixture',resolveId(id){if(id==='robotics-fixture')return '\0robotics-fixture';},
            load(id) {
                if (id !== '\0robotics-fixture') return;
                return `
                    import ${JSON.stringify(join(app,'src/config/expoRuntime.web.ts'))};
                    import React from ${JSON.stringify(join(app,'node_modules/react/index.js'))};
                    import {createRoot} from ${JSON.stringify(join(app,'node_modules/react-dom/client.js'))};
                    import {RoboticsCapture} from ${JSON.stringify(join(app,'src/components/RoboticsCapture.tsx'))};
                    const inspect=async()=>({status:'ready',result:{decodable:true,width:160,height:90,duration_seconds:4,review_motion:true}});
                    const path='assignment/private-video.webm', resolveUrl=async p=>p===path?'/clip.webm':null;
                    async function upload(uri,name,kind){
                        const bytes=await (await fetch(uri)).arrayBuffer();
                        const expected=await (await fetch('/clip.webm')).arrayBuffer();
                        const actualView=new Uint8Array(bytes), expectedView=new Uint8Array(expected);
                        if(name!=='table.webm'||kind!=='video'||!bytes.byteLength||bytes.byteLength!==expected.byteLength||
                            !actualView.every((v,i)=>v===expectedView[i]))throw new Error('Video bytes differ.');
                        return window.failUpload ? null : path;
                    }
                    function Fixture() {
                        const [draft,setDraft]=React.useState(()=>JSON.parse(sessionStorage.getItem('draft') || '{}'));
                        function save(value){sessionStorage.setItem('draft',JSON.stringify(value));setDraft(value);}
                        return React.createElement(RoboticsCapture,{config:{},draft,onChange:save,upload,resolveUrl,inspect});
                    }
                    createRoot(document.getElementById('root')).render(React.createElement(Fixture));`;
            }}],
        build:{write:false, sourcemap:false, rollupOptions:{input:'robotics-fixture',output:{entryFileNames:'fixture.js'}}},
    });
    const files = new Map(built.output.map(f=>['/'+f.fileName,f.type==='chunk'?f.code:f.source]));
    server = createServer((req,res) => {
        if (req.url === '/') return res.writeHead(200,{'content-type':'text/html'}).end('<meta name="viewport" content="width=device-width"><div id="root"></div><script type="module" src="/fixture.js"></script>');
        if (req.url === '/clip.webm') return res.writeHead(200,{'content-type':'video/webm','content-length':video.length}).end(video);
        if (!files.has(req.url)) return res.writeHead(404).end();
        res.writeHead(200,{'content-type':req.url.endsWith('.js')?'text/javascript':'application/octet-stream'}).end(files.get(req.url));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({executablePath:process.env.XUM_CHROME_PATH||undefined,headless:true});
    const page=await browser.newPage({viewport:{width:480,height:850}});
    const faults=[];
    page.on('pageerror', e=>faults.push(e.message));
    const draft=()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('draft') || '{}'));
    try {
        await page.goto('http://127.0.0.1:'+server.address().port);
        async function attach(fail) {
            await page.evaluate(v=>{window.failUpload=v;},fail);
            const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByText('Attach video',{exact:true}).click()]);
            await chooser.setFiles({name:'table.webm',mimeType:'video/webm',buffer:video});
        }
        await attach(true);
        await page.getByText(/Video upload failed/).waitFor();
        assert.equal((await draft()).video_path,undefined);
        await attach(false);
        await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('draft')||'{}').camera?.width===160);
        await page.getByText(/Very little motion was detected/).waitFor();
        await page.getByLabel('Object in frame',{exact:true}).fill('cup');
        await page.getByText('Add object',{exact:true}).click();
        await page.getByLabel('Action label',{exact:true}).fill('place');
        await page.getByLabel('Start in seconds').fill('1');
        await page.getByLabel('End in seconds').fill('6');
        await page.getByText('Add action segment',{exact:true}).click();
        assert.equal((await draft()).actions,undefined);
        await page.getByLabel('End in seconds').fill('3');
        await page.getByText('Add action segment',{exact:true}).click();
        await page.getByText('Annotate this frame',{exact:true}).click();
        await page.getByLabel('Object label',{exact:true}).fill('cup');
        const canvas=page.getByLabel('Mark position on paused video');
        const bounds=await canvas.boundingBox();
        assert.ok(bounds && bounds.width && bounds.height);
        await canvas.click({position:{x:bounds.width*.25,y:bounds.height*.25}});
        await canvas.click({position:{x:bounds.width*.75,y:bounds.height*.75}});
        await page.getByText('Hand keypoint',{exact:true}).click();
        await page.getByLabel('Hand landmark',{exact:true}).fill('left thumb');
        await canvas.click({position:{x:bounds.width*.5,y:bounds.height*.5}});
        const result=await draft();
        assert.equal(result.video_path,'assignment/private-video.webm');
        assert.deepEqual(result.objects,['cup']);
        assert.deepEqual(result.actions,[{action:'place',start_seconds:1,end_seconds:3}]);
        assert.ok(result.duration_seconds>=3.9 && result.duration_seconds<=4.1);
        assert.ok(result.frames?.length===1, JSON.stringify(result));
        const [box]=result.frames;
        assert.ok(Math.abs(box.x-40)<=1 && Math.abs(box.y-23)<=1 && Math.abs(box.width-80)<=1,JSON.stringify(box));
        assert.equal(result.keypoints[0].label,'left thumb');
        assert.ok(Math.abs(result.keypoints[0].x-80)<=1);
        await page.reload();
        await page.waitForFunction(()=>document.querySelector('video')?.videoWidth===160);
        assert.deepEqual(await draft(),result);
        assert.deepEqual(faults,[]);
        console.log('Passed browser capture, upload failure and retry, timed actions, object boxes, hand landmarks and restored private preview.');
    } catch (err) {
        throw new Error(err.message+'\n'+faults.join('\n')+'\n'+(await page.locator('body').innerText()).slice(-800));
    }
} finally {
    if (browser) await browser.close();
    if (server) await new Promise(resolve=>server.close(resolve));
}
