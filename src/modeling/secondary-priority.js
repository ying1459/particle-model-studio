// The renderer only lends spare time when the requested secondary pose is
// already available. This is wall time between fixed numerical steps,
// never the Bullet time step. A seek, export, another waiter or expired
// lease restores full speed. No worker can be parked indefinitely.
export function secondaryInterval(ahead,speed,rate){
  if(!(ahead>0&&speed>0&&rate>0)||!Number.isFinite(ahead))return 0;
  const reserve=ahead/speed;
  if(reserve<4)return 0;
  return Math.min(28,(reserve>9?1550:820)/(rate*speed));
}

export async function advanceDynamics(solver,interval){
  let start=performance.now(),last=start;
  for(const _ of solver){
    const now=performance.now(),period=interval(now);
    if(period>0&&now-start<period-1){
      await new Promise(next=>setTimeout(next,period-(now-start)));
      last=performance.now();
    }else if(now-last>=100){
      // A synchronous solver would otherwise never receive priority
      // updates until the entire clip was finished.
      // Yield to the message queue, not a high-priority continuation
      // that can keep winning over posted commands in Chromium.
      await new Promise(next=>setTimeout(next,0));
      last=performance.now();
    }
    start=performance.now();
  }
}
