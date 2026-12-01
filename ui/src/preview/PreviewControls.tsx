import React,{useEffect,useMemo,useState} from 'react';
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
  const elapsedAtMount=useMemo(()=>Math.max(0,performance.now()-startedAt),[startedAt]);
  const [wholeSeconds,setWholeSeconds]=useState(()=>Math.max(0,Math.ceil((duration-elapsedAtMount)/1000)));
  useEffect(()=>{
    let timer:number;
    function tick() {
      const left=Math.max(0,deadline-performance.now());
      const secondsLeft=Math.ceil(left/1000);
      setWholeSeconds(secondsLeft);
      if(secondsLeft>0)timer=window.setTimeout(tick,left-(secondsLeft-1)*1000);
    }
    tick();
    return ()=>window.clearTimeout(timer);
  },[deadline]);
  const description=wholeSeconds+' '+(wholeSeconds===1?'second':'seconds')+' remaining';
  return <div className="preview-timeout" role="progressbar" aria-label="Preview timeout"
    aria-valuemin={0} aria-valuemax={seconds} aria-valuenow={wholeSeconds} aria-valuetext={description}
    title={description}>
    <span className="preview-timeout-countdown" aria-hidden="true">{wholeSeconds}s</span>
    <div className="preview-timeout-track"><div key={startedAt} style={{
      '--countdown-steps':seconds,animationDuration:duration+'ms',animationDelay:-elapsedAtMount+'ms',
    } as React.CSSProperties}/></div>
  </div>;
}
