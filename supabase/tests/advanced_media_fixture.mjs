import {mkdtemp,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspectVideo} from '../workers/quality/inspect.mjs';
const folder=await mkdtemp(join(tmpdir(),'xum-camera-fixture-'));
try{
  const file=join(folder,'demo.mp4');
  execFileSync(process.env.XUM_FFMPEG||'ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=120x80:rate=5','-t','4','-threads','1','-c:v','mpeg4',file]);
  const result=await inspectVideo(file);
  if(!result.decodable||result.width!==120||result.height!==80||result.sampled_frames<2)throw new Error('Video inspection failed');
  const dark=join(folder,'dark.mp4');
  execFileSync(process.env.XUM_FFMPEG||'ffmpeg',['-v','error','-f','lavfi','-i','color=c=black:size=120x80:rate=5','-t','2','-threads','1','-c:v','mpeg4',dark]);
  const still=await inspectVideo(dark);
  if(!still.decodable || !still.review_lighting || !still.review_motion || !still.review_framing || still.motion_delta!==0)
    throw new Error('A dark static frame should prompt checks for lighting, movement and framing.');
  if(result.review_motion || result.review_lighting) throw new Error('Moving test pattern misclassified.');
  process.stdout.write(JSON.stringify(result));
}finally{await rm(folder,{recursive:true,force:true});}
