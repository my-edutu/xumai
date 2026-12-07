import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import https from 'node:https';
import { target } from '../webhooks/delivery.mjs';
const run=promisify(execFile);

export async function inspectSource(url) {
  // Accessibility is supporting evidence only. The independent reviewer reads the source.
  try {
    const host=await target(url);
    return await new Promise(resolve=>{
      const req=https.request(host.url,{method:'HEAD',agent:false,autoSelectFamily:false,
        lookup:(_hostname,_opts,cb)=>cb(null,host.address,4),signal:AbortSignal.timeout(8000)},res=>{
        res.destroy();
        resolve({accessible:res.statusCode>=200 && res.statusCode<300,http_status:res.statusCode,
          last_modified:res.headers['last-modified']??null,checked_at:new Date().toISOString()});
      });
      req.on('error',()=>resolve({accessible:false,checked_at:new Date().toISOString()}));req.end();
    });
  } catch { return {accessible:false,checked_at:new Date().toISOString()}; }
}

export async function inspectVideo(file) {
  const formatArgs=['-v','error','-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,avi,mpegts'];
  const options={timeout:15000,maxBuffer:2*1024*1024,env:{PATH:process.env.PATH},killSignal:'SIGKILL'};
  try {
    const {stdout}=await run(process.env.XUM_FFPROBE || 'ffprobe',[...formatArgs,'-select_streams','v:0','-show_entries',
      'format=duration:stream=width,height,avg_frame_rate','-of','json',file],options);
    const probe=JSON.parse(stdout), stream=probe.streams?.[0],duration=Number(probe.format?.duration);
    if (!stream || !Number.isFinite(duration) || duration<=0 || stream.width*stream.height>34000000) return {decodable:false};
    const frames=await run(process.env.XUM_FFMPEG || 'ffmpeg',[...formatArgs,'-nostdin','-threads','1','-i',file,'-map','0:v:0',
      '-vf','fps=2,scale=32:24,format=gray','-frames:v','64','-threads','1','-f','rawvideo','pipe:1'],{...options,encoding:'buffer'});
    const bytes=frames.stdout, pixels=32*24;
    if (!bytes.length) return {decodable:false};
    let light=0,squaredLight=0,change=0,borderChange=0;
    for (let i=0;i<bytes.length;i++) {
      const value=bytes[i];
      light+=value;
      squaredLight+=value*value;
      if(i<pixels) continue;
      const delta=Math.abs(value-bytes[i-pixels]);
      change+=delta;
      const x=i%32, y=Math.floor((i%pixels)/32);
      if(x<2 || x>=30 || y<2 || y>=22) borderChange+=delta;
    }
    const luminance=light/bytes.length, motion=change/Math.max(1,bytes.length-pixels);
    const contrast=Math.sqrt(Math.max(0,squaredLight/bytes.length-luminance*luminance));
    const borderMotionShare=change ? borderChange/change : 0;
    return {decodable:true,duration_seconds:duration,width:stream.width,height:stream.height,frame_rate:stream.avg_frame_rate,
      sampled_frames:bytes.length/pixels,mean_luminance:luminance,motion_delta:motion,luminance_stddev:contrast,
      border_motion_share:borderMotionShare,review_lighting:luminance<25 || luminance>235,review_motion:motion<1,
      review_framing:contrast<8 || (motion>=1 && borderMotionShare>0.55)};
  } catch(error) {
    if(error.code==='ENOENT') throw new Error('FFmpeg and ffprobe are required for video inspection');
    return {decodable:false};
  }
}
