import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';

interface PickerHint {label:string; context?:string; detail?:string; usedBy?:string; availability?:string}

export function pickerHint({label,context,detail,usedBy,availability}:PickerHint) {
  return {
    'data-picker-hint':label,
    'data-picker-context':context,
    'data-picker-detail':detail,
    'data-picker-used-by':usedBy,
    'data-picker-availability':availability,
    'aria-description':[context && context+'.',detail,usedBy && 'Used by '+usedBy+'.',availability].filter(Boolean).join(' ') || undefined,
  };
}

function hintAnchor(target:EventTarget|null) {
  return target instanceof Element?target.closest<HTMLElement>('[data-picker-hint]'):null;
}

export function ObjectPickerTooltip({root}:{root:React.RefObject<HTMLDivElement>}) {
  const [anchor,setAnchor]=useState<HTMLElement|null>(null);
  const current=useRef<HTMLElement|null>(null);
  const card=useRef<HTMLDivElement>(null);
  const timer=useRef(0);
  const clearTimer=useCallback(()=>window.clearTimeout(timer.current),[]);
  const hide=useCallback(()=>{
    clearTimer();
    current.current=null;
    setAnchor(null);
  },[clearTimer]);
  const leave=useCallback(()=>{
    clearTimer();
    timer.current=window.setTimeout(hide,160);
  },[clearTimer,hide]);

  useEffect(()=>{
    const pane=root.current;
    if(!pane)return;
    function show(target:HTMLElement,delay:number) {
      clearTimer();
      if(current.current===target)return;
      hide();
      timer.current=window.setTimeout(()=>{
        if(!target.isConnected)return;
        current.current=target;
        setAnchor(target);
      },delay);
    }
    function hover(event:PointerEvent) {
      const target=hintAnchor(event.target);
      if(target && !event.buttons && event.pointerType!=='touch' && target!==hintAnchor(event.relatedTarget))show(target,350);
    }
    function exit(event:PointerEvent) {
      const target=hintAnchor(event.target);
      if(target && target!==hintAnchor(event.relatedTarget))leave();
    }
    function focus(event:FocusEvent) {
      const target=hintAnchor(event.target);
      if(target && event.target instanceof Element && event.target.matches(':focus-visible'))show(target,0);
    }
    function escape(event:KeyboardEvent) {
      if(event.key!=='Escape' || !current.current)return;
      hide();
      event.preventDefault();
      event.stopPropagation();
    }
    pane.addEventListener('pointerover',hover);
    pane.addEventListener('pointerout',exit);
    pane.addEventListener('focusin',focus);
    pane.addEventListener('focusout',hide);
    window.addEventListener('pointerdown',hide,true);
    window.addEventListener('keydown',escape,true);
    window.addEventListener('scroll',hide,true);
    window.addEventListener('resize',hide);
    return ()=>{
      clearTimer();
      pane.removeEventListener('pointerover',hover);
      pane.removeEventListener('pointerout',exit);
      pane.removeEventListener('focusin',focus);
      pane.removeEventListener('focusout',hide);
      window.removeEventListener('pointerdown',hide,true);
      window.removeEventListener('keydown',escape,true);
      window.removeEventListener('scroll',hide,true);
      window.removeEventListener('resize',hide);
    };
  },[root,clearTimer,hide,leave]);

  useLayoutEffect(()=>{
    if(!anchor || !card.current)return;
    const bounds=anchor.getBoundingClientRect();
    const {offsetWidth:width,offsetHeight:height}=card.current;
    const screenWidth=document.documentElement.clientWidth;
    const gap=8;
    let left=bounds.right+gap,top=bounds.top;
    if(left+width+gap>screenWidth){
      if(bounds.left-gap>=width+gap)left=bounds.left-gap-width;
      else {
        left=bounds.left;
        top=bounds.bottom+gap+height<innerHeight?bounds.bottom+gap:bounds.top-gap-height;
      }
    }
    card.current.style.left=Math.max(gap,Math.min(left,screenWidth-width-gap))+'px';
    card.current.style.top=Math.max(gap,Math.min(top,innerHeight-height-gap))+'px';
  },[anchor]);

  if(!anchor)return null;
  const {pickerHint:label,pickerContext:context,pickerDetail:detail,pickerUsedBy:usedBy,pickerAvailability:availability}=anchor.dataset;
  return createPortal(<div ref={card} className="object-picker-hint" aria-hidden="true"
    onPointerEnter={clearTimer} onPointerLeave={leave}>
    <strong>{label}</strong>
    {context && <div className="object-hint-context">{context}</div>}
    {detail && <div>{detail}</div>}
    {usedBy && <div className="object-hint-context">Used by <b>{usedBy}</b></div>}
    {availability && <div className="object-hint-context">{availability}</div>}
  </div>,document.body);
}
