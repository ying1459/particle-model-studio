// Generated entirely in memory. No project files, external artwork, music
// or motion libraries are needed by this suite.
export function motionFixture(texture='maps/paper.png',{pendant=false,atlases=[texture],dual=false}={}){
  const pack=[];
  const write=(n,op,value)=>{
    const bytes=Buffer.alloc(n);
    bytes[op](value);pack.push(bytes);
  };
  const byte=n=>write(1,'writeUInt8',n);
  const int=n=>write(4,'writeInt32LE',n);
  const float=(...a)=>a.forEach(n=>write(4,'writeFloatLE',n));
  const xyz=(x,y,z)=>float(x,y,z);
  const str=s=>{const b=Buffer.from(s);int(b.length);pack.push(b);};
  const zero=n=>pack.push(Buffer.alloc(n));
  const fixed=(n,s)=>{const b=Buffer.alloc(n);b.write(s);pack.push(b);};
  const end=()=>Buffer.concat(pack.splice(0));
  fixed(4,'PMX ');float(2.1);
  for(const i of [8,1,0,1,1,1,1,1,1])byte(i);
  str('Pinwheel');str('');str('');str('');
  int(3);
  for(const [x,y] of [[-.3,.1],[0,1.7],[.3,.1]]){
    xyz(x,y,.3);xyz(0,0,-1);float(x+.5,1-y/2);
    if(dual){
      byte(4);byte(0);byte(1);byte(255);byte(255);float(.5,.5,0,0);
    }else{
      byte(3);byte(0);byte(1);float(.7);
      xyz(0,.1,.3);xyz(.2,.5,.3);xyz(-.2,.5,.3);
    }
    float(1);
  }
  int(3*atlases.length);for(const _ of atlases){byte(0);byte(1);byte(2);}
  int(atlases.length);atlases.forEach(str);
  int(atlases.length);
  for(let i=0;i<atlases.length;i++){
    str('Paper');str('');float(1,.7,.5,1);
    zero(28);byte(31);zero(20);byte(i);byte(255);byte(0);byte(1);byte(0);str('');int(3);
  }
  int(2);
  for(let i=0;i<2;i++){
    str(i?'tip':'root');str('');xyz(0,i*.8,0);byte(i&&!pendant?0:255);int(0);byte(30);byte(0);zero(12);
  }
  int(1);str('fold');str('');byte(3);byte(1);int(1);byte(1);xyz(.22,.1,.05);
  int(0); // display groups
  int(pendant?2:0);
  if(pendant)for(let i=0;i<2;i++){
    str(i?'weight':'support');str('');byte(i);
    byte(0);byte(255);byte(255);byte(0);
    xyz(.08,0,0);xyz(0,i*.8,0);xyz(0,0,0);
    float(1,.5,.5,0,.5);byte(i);
  }
  int(pendant?1:0);
  if(pendant){
    str('pin');str('');byte(0);byte(0);byte(1);
    xyz(0,.8,0);xyz(0,0,0);zero(24);
    xyz(-.25,-.25,-.25);xyz(.25,.25,.25);zero(24);
  }
  const pmx=end();
  fixed(30,'Vocaloid Motion Data 0002');fixed(20,'Pinwheel');int(2);
  for(const frame of [59,0]){
    fixed(15,'root');int(frame);xyz(frame/118,0,0);float(0,0,frame?.707:0,frame?.707:1);
    for(const value of [20,20,107,107])for(let i=0;i<4;i++)byte(value);
    zero(48);
  }
  int(2);
  for(const frame of [0,59]){fixed(15,'fold');int(frame);float(frame/59);}
  int(0);int(0);int(0);int(0);
  const vmd=end();
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP48uHxfwAJagPH2BpX7AAAAABJRU5ErkJggg==','base64');
  const bytes=8000*2*2;
  fixed(4,'RIFF');int(36+bytes);fixed(8,'WAVEfmt ');int(16);int(65537);int(8000);int(16000);
  int(16*65536+2);fixed(4,'data');int(bytes);zero(bytes);
  return {pmx,vmd,image,wav:end()};
}
