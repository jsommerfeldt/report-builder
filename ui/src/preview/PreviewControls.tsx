import React,{useEffect,useState} from 'react';
import {RequestError} from '../client';

export function RunError({error,stale,retry,edit}:{error:Error;stale?:boolean;retry():void;edit?:()=>void}) {
  const fix=error instanceof RequestError && error.code==='model_changed' && edit;
  return <div className="alert preview-alert" role="alert"><span>{error.message}{stale && ' Showing the last successful run.'}</span>
    <span className="preview-error-actions">
      {fix && <button type="button" className="text-action" onClick={edit}>Review dataset</button>}
      {!fix && <button type="button" className="text-action" onClick={retry}>Retry</button>}
    </span>
  </div>;
}

export function RunTime({ranAt,stale=false}:{ranAt:string;stale?:boolean}) {
  const local=new Date(ranAt);
  return <span className="muted preview-run-time">{stale?'Last successful run':'Last run'} <time dateTime={ranAt} title={local.toLocaleString()}>
    {local.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'})}</time></span>;
}

export function PreviewTimeout({startedAt,seconds}:{startedAt:number;seconds:number}) {
  const duration=seconds*1000;
  const deadline=startedAt+duration;
  const [remaining,setRemaining]=useState(duration);
  useEffect(()=>{
    function tick() {
      const left=Math.max(0,deadline-performance.now());
      setRemaining(left);
      if(left===0)window.clearInterval(timer);
    }
    const timer=window.setInterval(tick,100);
    tick();
    return ()=>window.clearInterval(timer);
  },[deadline]);
  const wholeSeconds=Math.ceil(remaining/1000);
  const description=wholeSeconds+' '+(wholeSeconds===1?'second':'seconds')+' remaining';
  return <div className="preview-timeout" role="progressbar" aria-label="Preview timeout"
    aria-valuemin={0} aria-valuemax={seconds} aria-valuenow={wholeSeconds} aria-valuetext={description}
    title={description}>
    <span className="preview-timeout-countdown" aria-hidden="true">{wholeSeconds}s</span>
    <div className="preview-timeout-track"><div style={{transform:'scaleY('+remaining/duration+')'}}/></div>
  </div>;
}
