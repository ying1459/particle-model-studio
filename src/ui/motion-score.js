// A single scene soundtrack, not one player per duplicated character.
// Audio is a clock follower (frames can be sought or played backwards).
export function createMotionScore(report){
  let track=null,audio=null,last=-1,next=0,mute=false,failed=false,corrections=0,phase=0;
  function release(){
    if(audio){
      audio.pause();audio.removeAttribute('src');audio.load();
    }
    track=audio=null;
    failed=false;last=-1;next=corrections=0;
  }
  function attach(source,muted){
    mute=!!muted;
    if(source!==track){
      release();
      if(source){
        track=source;
        audio=new Audio(source.url);
        audio.preload='auto';
        audio.onerror=()=>{
          if(audio?.error&&!failed){
            failed=true;report('配乐读取失败，动作继续播放。');
          }
        };
      }
    }
    if(mute)stop();
  }
  function stop(){audio?.pause();last=-1;next=0;}
  function play(time,forward=true){
    if(!audio||mute||failed||!forward||document.hidden||time>=audio.duration){stop();return;}
    const current=audio;
    // Re-seeking the already cued first sample flushes the audio pipeline.
    if(current.ended||current.currentTime!==time)current.currentTime=time;
    last=time;next=performance.now()+500;phase=0;
    current.play().catch(e=>{
      if(audio!==current||e.name==='AbortError')return;
      failed=true;report('配乐未启动，动作继续播放。');
    });
  }
  function tick(now,time,direction){
    if(!audio||mute||failed||direction<0)return;
    if(last<0||time+.05<last){
      if(!(time>=audio.duration))play(time);
      last=time;
      return;
    }
    last=time;
    if(time>=audio.duration||audio.seeking)return;
    if(audio.paused){
      if(now>next)play(time);
      return;
    }
    // Estimate the output clock's phase without following the coarse audio
    // callbacks. A seek on every frame clicks. Instead slowly phase-lock the
    // visual clock to the sound card, limiting adjustment to 1 ms per tick.
    const difference=time-audio.currentTime;
    if(Math.abs(difference)>.16){
      if(now>next){
        audio.currentTime=time;corrections++;phase=0;next=now+500;
      }
      return;
    }
    if(audio.currentTime<=0)return;
    phase=.86*phase+.14*difference;
    if(Math.abs(phase)<.005)return;
    return Math.min(1,Math.max(-1,phase*60));
  }
  async function exportAudio(){
    if(!track||mute)return;
    const {name,blob}=track;
    const dataUrl=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return {name,dataUrl};
  }
  const stats=()=>audio?{name:track.name,muted:mute,time:audio.currentTime,duration:audio.duration,
    paused:audio.paused,failed,corrections}:null;
  return {attach,stop,play,tick,release,exportAudio,stats};
}
