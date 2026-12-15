import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

// One private child process, one in-flight inference.
// No network listener.

export function createSttWorker(command,args,{

  env=process.env,
  startupMs=60000,
  inferenceMs=20000,
  retryMs=15000,
  now=Date.now

}={}){

  let child=null,ready=false,starting=null,pending=null;
  let sequence=0,blockedUntil=0,closed=false;

  const error=code=>Object.assign(
    Error(code),{code}
  );

  function reset(c,code,backoff=true){

    if(child!==c)return;

    child=null;
    ready=false;

    if(backoff)
      blockedUntil=now()+retryMs;

    if(starting){

      const s=starting;
      starting=null;

      clearTimeout(s.timer);
      s.reject(error(code));
    }

    if(pending){

      const p=pending;
      pending=null;

      clearTimeout(p.timer);
      p.reject(error(code));
    }

    c.kill('SIGKILL');
  }

  function start(){

    if(closed)
      return Promise.reject(error('STT_CLOSED'));

    if(ready)
      return Promise.resolve();

    if(starting)
      return starting.promise;

    if(now()<blockedUntil)
      return Promise.reject(error('STT_RESTART_WAIT'));

    const c=spawn(command,args,{

      env,

      windowsHide:true,

      stdio:['pipe','pipe','ignore']
    });

    child=c;

    let resolve,reject;

    const promise=new Promise((yes,no)=>{
      resolve=yes;
      reject=no;
    });

    starting={

      promise,resolve,reject,

      timer:setTimeout(
        ()=>reset(c,'STT_START_TIMEOUT'),
        startupMs
      )
    };

    c.on('error',()=>reset(c,'STT_START_FAILED'));

    c.on('exit',()=>reset(c,'STT_EXITED'));

    c.stdin.on('error',()=>reset(c,'STT_PIPE_FAILED'));

    const lines=createInterface({

      input:c.stdout,

      crlfDelay:Infinity
    });

    lines.on('line',line=>{

      if(child!==c)return;

      let msg;

      try{

        if(line.length>32768)
          throw Error();

        msg=JSON.parse(line);

      }catch{

        reset(c,'STT_PROTOCOL');

        return;
      }

      if(starting&&msg?.ready===true){

        const s=starting;

        starting=null;

        clearTimeout(s.timer);

        ready=true;

        s.resolve();

        return;
      }

      if(
        !pending||
        msg?.id!==pending.id||
        typeof msg.text!=='string'||
        msg.text.length>6000
      ){

        reset(c,'STT_PROTOCOL');

        return;
      }

      const p=pending;

      pending=null;

      clearTimeout(p.timer);

      p.resolve(msg.text);
    });

    return promise;
  }

  return {

    start,

    status:()=>closed
      ?'closed'
      :ready
        ?'loaded'
        :starting
          ?'loading'
          :now()<blockedUntil
            ?'restart_wait'
            :'not_started',

    async transcribe(path,current=()=>true){

      if(!current())
        throw error('STT_STALE');

      await start();

      if(!current())
        throw error('STT_STALE');

      if(pending)
        throw error('STT_BUSY');

      const c=child,id=++sequence;

      return new Promise((resolve,reject)=>{

        pending={

          id,resolve,reject,

          timer:setTimeout(
            ()=>reset(c,'STT_INFERENCE_TIMEOUT'),
            inferenceMs
          )
        };

        c.stdin.write(

          JSON.stringify({id,path})+'\n',

          err=>{

            if(err)
              reset(c,'STT_PIPE_FAILED');
          }
        );
      });
    },

    close(){

      closed=true;

      if(child)
        reset(child,'STT_CLOSED',false);
    }
  };
}
