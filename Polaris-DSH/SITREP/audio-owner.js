// Notification audio without the optional speech module: every open DSH window may play sounds.
function sitrepVoice(){
  let audioContext=null;
  async function prepare(){
    audioContext??=new AudioContext();
    try{await Promise.race([audioContext.resume(),new Promise(resolve=>setTimeout(resolve,400))]);}catch{}
    return audioContext.state==='running';
  }
  function gesture(event){if(event.isTrusted&&!event.repeat)void prepare().catch(()=>{});}
  function apply(ctx){
    ctx.effect(()=>{
      document.addEventListener('pointerdown',gesture);document.addEventListener('keydown',gesture);
      return()=>{document.removeEventListener('pointerdown',gesture);document.removeEventListener('keydown',gesture);void audioContext?.close();audioContext=null;};
    });
  }
  return {apply,outputHere:()=>true,enabled:()=>false,context:()=>audioContext,ready:async()=>{await prepare();},duck:()=>{}};
}
