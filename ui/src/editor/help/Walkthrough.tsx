import React,{useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Icon} from '../../shared/Icon';
import {Hint,lessons,makeWalk,Session,Topic} from './lessons';

export function visibleViewport(){
  const v=window.visualViewport;
  return new DOMRectReadOnly(v?.offsetLeft??0,v?.offsetTop??0,v?.width??document.documentElement.clientWidth,v?.height??innerHeight);
}
function focusableControl(node:HTMLElement){
  const selector='button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]';
  return node.matches(selector)?node:node.querySelector<HTMLElement>(selector);
}

// The coach must leave the real control, and both ends of a drag, exposed.
function positionCard(card:HTMLElement,targets:HTMLElement[]){
  const v=visibleViewport(),gap=10;
  card.style.maxWidth=Math.max(0,v.width-2*gap)+'px';
  card.style.maxHeight=Math.max(0,v.height-2*gap)+'px';
  const w=card.offsetWidth,h=card.offsetHeight;
  const rects=targets.map(el=>el.getBoundingClientRect());
  const first=rects[0];
  const options:number[][]=[];
  if(first)options.push([first.right+gap,first.top],[first.left-w-gap,first.top],[first.left,first.bottom+gap],[first.left,first.top-h-gap]);
  options.push([v.right-w-gap,v.bottom-h-gap],[v.left+gap,v.bottom-h-gap],[v.right-w-gap,v.top+gap],[v.left+gap,v.top+gap]);
  let best=Infinity;
  for(const [left,top] of options){
    const x=Math.max(v.left+gap,Math.min(v.right-w-gap,left)),y=Math.max(v.top+gap,Math.min(v.bottom-h-gap,top));
    const overlap=rects.reduce((area,r)=>area+Math.max(0,Math.min(x+w,r.right+4)-Math.max(x,r.left-4))*
      Math.max(0,Math.min(y+h,r.bottom+4)-Math.max(y,r.top-4)),0);
    if(overlap<best){best=overlap;card.style.left=x+'px';card.style.top=y+'px';}
    if(best===0)break;
  }
}

function obscuringPane(node:HTMLElement){
  const r=node.getBoundingClientRect(),v=visibleViewport();
  const left=Math.max(r.left,v.left),right=Math.min(r.right,v.right),top=Math.max(r.top,v.top),bottom=Math.min(r.bottom,v.bottom);
  if(right<=left || bottom<=top)return null;
  let pane:HTMLElement|null=null;
  for(const fraction of [.5,.15,.85]){
    const hit=document.elementsFromPoint(left+(right-left)*fraction,(top+bottom)/2).find(el=>!el.closest('[data-builder-help]'));
    const covering=hit?.closest<HTMLElement>('[data-builder-popup]');
    if(!covering || covering.contains(node))return null;
    pane=covering;
  }
  return pane;
}

export function Walkthrough({session,topic,back,close}:{session:Session;topic:Topic;back():void;close():void}){
  const [walk]=useState(()=>makeWalk(topic,session));
  const [progress,setProgress]=useState({index:0,text:'',finished:false,focusable:false});
  const panel=useRef<HTMLElement>(null);
  const current=useRef<Hint|null>(null);
  const returnToPicker=useRef(back);
  returnToPicker.current=back;
  useLayoutEffect(()=>{
    const card=panel.current!,root=session.workspace;
    card.focus({preventScroll:true});
    let index=0,before=session.state.current,frame=0;
    const marks=new Set<string>();
    let highlighted:HTMLElement[]=[];
    let described:HTMLElement[]=[];
    let lastRequested:HTMLElement|undefined;
    const resize=new ResizeObserver(schedule);
    function clear(){
      for(const node of highlighted){
        node.removeAttribute('data-walk-current');resize.unobserve(node);
      }
      for(const node of described){
        const ids=(node.getAttribute('aria-describedby')??'').split(/\s+/).filter(id=>id && id!=='builder-guide-instruction');
        if(ids.length)node.setAttribute('aria-describedby',ids.join(' '));else node.removeAttribute('aria-describedby');
      }
      highlighted=[];described=[];
    }
    function refresh(){
      frame=0;
      let next:Hint|null=null;
      let ended=false;
      if(!session.editor.isConnected && topic!=='sort' && topic!=='datasets'){
        ended=true;next={text:'You have left the dataset editor.',targets:[]};
      }else{
        while(index<walk.steps.length){
          next=walk.steps[index]({session,state:session.state.current,before,marks});
          if(next)break;
          index++;before=session.state.current;marks.clear();
        }
      }
      const finished=ended || index===walk.steps.length;
      const actualTargets=next?.targets.filter(el=>el.isConnected && !el.closest('[hidden],[inert]'))??[];
      if(actualTargets[0] && lastRequested!==actualTargets[0]){
        actualTargets[0].scrollIntoView({block:'nearest',inline:'nearest'});
      }
      lastRequested=actualTargets[0];
      const cover=actualTargets.map(obscuringPane).find(Boolean);
      if(cover){
        const title=cover.querySelector('.pane-title')?.textContent;
        next={text:title+' covers the next control. Drag its title bar aside or close the window.',
          targets:Array.from(cover.querySelectorAll<HTMLElement>('.query-title-bar, .builder-pane-heading button[aria-label^="Close "]'))};
      }else if(next)next={...next,targets:actualTargets};
      current.current=next;
      const targets=next?.targets??[];
      if(highlighted.length!==targets.length || targets.some((el,i)=>el!==highlighted[i])){
        clear();highlighted=targets;
        for(const node of targets){
          node.setAttribute('data-walk-current','');resize.observe(node);
        }
        described=Array.from(new Set(targets.map(node=>focusableControl(node)??node)));
        for(const node of described){
          node.setAttribute('aria-describedby',[node.getAttribute('aria-describedby'),'builder-guide-instruction'].filter(Boolean).join(' '));
        }
      }
      const text=next?.text??walk.result;
      const focusable=targets.some(focusableControl);
      setProgress(p=>p.index===index && p.text===text && p.finished===finished && p.focusable===focusable?p:{index,text,finished,focusable});
      positionCard(card,highlighted);
    }
    function schedule(){if(!frame)frame=requestAnimationFrame(refresh);}
    function interact(event:Event){
      const cue=current.current,action=cue?.action,node=event.target;
      if(action && cue && action.event===event.type && node instanceof Element &&
        (!action.key || event instanceof KeyboardEvent && !event.isComposing && event.key===action.key) &&
        cue.targets.some(t=>t.contains(node) || event.type==='submit' && t.closest('form')===node))marks.add(action.mark);
      schedule();
    }
    function escape(event:KeyboardEvent){
      if(event.key!=='Escape' || event.isComposing || document.querySelector('dialog[open]'))return;
      event.preventDefault();event.stopPropagation();if(!event.repeat)returnToPicker.current();
    }
    const changes=new MutationObserver(records=>{
      if(records.some(record=>!(record.target instanceof Element && record.target.closest('[data-builder-help]'))))schedule();
    });
    changes.observe(root,{subtree:true,childList:true,attributes:true,characterData:true,
      attributeFilter:['disabled','hidden','aria-expanded','aria-checked','aria-selected','aria-busy','class','style','data-active','data-current']});
    const events=['click','input','change','submit','keydown','pointerup','focusin','transitionend'];
    for(const type of events)root.addEventListener(type,interact,true);
    window.addEventListener('keydown',escape,true);
    window.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);
    window.visualViewport?.addEventListener('scroll',schedule);window.visualViewport?.addEventListener('resize',schedule);
    resize.observe(card);refresh();
    return ()=>{
      clear();resize.disconnect();changes.disconnect();cancelAnimationFrame(frame);
      for(const type of events)root.removeEventListener(type,interact,true);
      window.removeEventListener('keydown',escape,true);
      window.removeEventListener('scroll',schedule,true);window.removeEventListener('resize',schedule);
      window.visualViewport?.removeEventListener('scroll',schedule);window.visualViewport?.removeEventListener('resize',schedule);
    };
  },[session,topic,walk]);
  return createPortal(<section ref={panel} className="help-coach" data-builder-help="" role="region" tabIndex={-1} aria-label="Guided help">
    <div className="help-coach-heading"><Icon name={lessons[topic].icon} size={16}/><h2>{lessons[topic].task}</h2></div>
    <div className="help-coach-step" id="builder-guide-instruction" aria-live="polite" aria-atomic="true">
      {(progress.finished || walk.steps.length>1) && <small>{progress.finished?(walk.steps.length?'Walkthrough finished':'About this task'):'Part '+(progress.index+1)+' of '+walk.steps.length}</small>}
      <p>{progress.text}</p>
    </div>
    <div className="help-coach-actions">
      {session.currentEditor() && <button type="button" className="text-action" onClick={back}>Back to areas</button>}
      {progress.focusable && <button type="button" className="text-action" onClick={()=>{
        const node=current.current?.targets.map(focusableControl).find(Boolean);
        node?.focus({preventScroll:true});node?.scrollIntoView({block:'nearest',inline:'nearest'});
      }}>Focus control</button>}
      <button type="button" className="secondary-btn" onClick={close}>Done</button>
    </div>
  </section>,document.body);
}
