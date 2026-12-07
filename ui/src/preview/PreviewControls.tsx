import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {RequestError} from '../client';
import {Icon} from '../shared/Icon';

export function HistoryButton({action,onClick}:{action:'undo'|'redo';onClick?:()=>void}) {
  const [press,setPress]=useState(0);
  const label=action==='undo'?'Undo':'Redo';
  return <button type="button" className="secondary-btn" aria-label={label} title={label} disabled={!onClick}
    data-history-action={action} data-activated={press>0 || undefined}
    onClick={()=>{onClick?.();setPress(count=>count+1);}}>
    <Icon key={press} name={action} size={16}/>
  </button>;
}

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

export function PreviewTimeout({startedAt,seconds,running,headingSlot,onDismiss}:{
  startedAt:number;seconds:number;running:boolean;headingSlot:HTMLSpanElement|null;onDismiss(startedAt:number):void;
}) {
  const tileRef=useRef<HTMLSpanElement>(null);
  const trackRef=useRef<HTMLSpanElement>(null);
  const headingTrackRef=useRef<HTMLSpanElement>(null);
  const duration=seconds*1000;
  const deadline=startedAt+duration;
  const elapsedAtMount=useMemo(()=>Math.max(0,performance.now()-startedAt),[startedAt]);
  const [wholeSeconds,setWholeSeconds]=useState(()=>Math.max(0,Math.ceil((duration-elapsedAtMount)/1000)));
  useLayoutEffect(()=>{
    const toolbar=trackRef.current?.closest('.preview-submenu');
    const track=headingTrackRef.current;
    if(!toolbar || !headingSlot || !track)return;
    // Clip the toolbar-width animation to the tab so both surfaces share one moving edge.
    const align=()=>{
      const bar=toolbar.getBoundingClientRect(),slot=headingSlot.getBoundingClientRect();
      track.style.left=(bar.left-slot.left)+'px';
      track.style.right=(slot.right-bar.right)+'px';
    };
    align();
    const observer=new ResizeObserver(align);
    observer.observe(toolbar);
    observer.observe(headingSlot);
    return ()=>observer.disconnect();
  },[headingSlot]);
  useEffect(()=>{
    if(!running)return;
    let timer:number;
    function tick() {
      const left=Math.max(0,deadline-performance.now());
      const secondsLeft=Math.ceil(left/1000);
      setWholeSeconds(secondsLeft);
      if(secondsLeft>0)timer=window.setTimeout(tick,left-(secondsLeft-1)*1000);
    }
    tick();
    return ()=>window.clearTimeout(timer);
  },[deadline,running]);
  useLayoutEffect(()=>{
    if(running)return;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    const dismiss=()=>onDismiss(startedAt);
    if(reduced.matches || document.hidden){dismiss();return;}
    // Start from the painted pose, including a partially filled bar on a quick Stop.
    const options:KeyframeAnimationOptions={duration:200,easing:'ease-in',fill:'forwards'};
    function exit(element:HTMLElement,transform:string) {
      const style=getComputedStyle(element);
      return element.animate([{opacity:style.opacity,transform:style.transform},{opacity:0,transform}],options);
    }
    const tile=exit(tileRef.current!,'translateY(5px) scale(.76)');
    const track=exit(trackRef.current!,'scaleX(0)');
    const headingTrack=headingTrackRef.current && exit(headingTrackRef.current,'scaleX(0)');
    track.onfinish=dismiss;
    reduced.addEventListener('change',dismiss);
    return ()=>{
      reduced.removeEventListener('change',dismiss);
      track.onfinish=null;
      tile.cancel();track.cancel();headingTrack?.cancel();
    };
  },[running,startedAt,onDismiss,headingSlot]);
  const description=wholeSeconds+' '+(wholeSeconds===1?'second':'seconds')+' remaining';
  function renderTrack(ref:React.Ref<HTMLSpanElement>) {
    return <span ref={ref} className="preview-timeout-track" aria-hidden="true"><span style={{
      '--countdown-steps':seconds,animationDuration:duration+'ms',animationDelay:-elapsedAtMount+'ms',
    } as React.CSSProperties}/></span>;
  }
  return <div className="preview-timeout" role="progressbar" aria-hidden={running?undefined:true} aria-label="Preview timeout"
    aria-valuemin={0} aria-valuemax={seconds} aria-valuenow={wholeSeconds} aria-valuetext={description}
    title={description}>
    <span ref={tileRef} className="preview-timeout-countdown" aria-hidden="true">{wholeSeconds}s</span>
    {renderTrack(trackRef)}
    {headingSlot && createPortal(renderTrack(headingTrackRef),headingSlot)}
  </div>;
}
