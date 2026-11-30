import {PointerEvent as ReactPointerEvent,useEffect,useRef} from 'react';
import {ReorderMotion} from '../shared/ReorderMotion';
import {showPreviewInsertionLine} from '../preview/previewInsertionLine';

export type Destination='fields'|'filters';
export type DragSource='objects'|'preview'|Destination;
type DropOptions={anchor?:string;after?:boolean;copy?:boolean;filterIndex?:number};
export type DropField=(id:string,zone:DragSource,source:DragSource,options?:DropOptions)=>void;

export function fieldDropTarget(x:number,y:number) {
  return document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-library-zone]')??null;
}

export function useFieldDrag(drop:DropField,dragSource:DragSource,onInteraction:(field:string|null)=>void) {
  const stop=useRef<(notify?:boolean)=>void>(()=>{});
  const moved=useRef(false);
  useEffect(()=>()=>stop.current(false),[]);
  function begin(e:ReactPointerEvent<HTMLElement>,id:string,filterIndex?:number) {
    if(e.button!==0 || !e.isPrimary)return;
    stop.current();moved.current=false;
    const x=e.clientX,y=e.clientY,pointer=e.pointerId;
    const source=e.currentTarget;
    const origin=e.currentTarget.closest<HTMLElement>('[data-column]');
    const grip=origin?y-origin.getBoundingClientRect().top:null;
    let zone:HTMLElement|null=null,motion:ReorderMotion|null=null;
    let scrollFrame=0;
    let insertion:HTMLDivElement|null=null;
    let previewSlot:{anchor:string;after:boolean}|undefined;
    function leave(settle:boolean) {
      cancelAnimationFrame(scrollFrame);
      motion?.finish(settle);motion=null;
      insertion?.remove();insertion=null;previewSlot=undefined;
      zone?.classList.remove('library-drop-hover');zone=null;
    }
    function scrollNearEdge(scroller:HTMLElement|null|undefined,x:number,y:number) {
      if(!scroller)return false;
      const {top,bottom,left,right}=scroller.getBoundingClientRect();
      if(y<top || y>bottom || x<left || x>right)return false;
      const step=y<top+24?-8:y>bottom-24?8:0;
      if(!step)return false;
      const before=scroller.scrollTop;
      scroller.scrollTop+=step;
      return scroller.scrollTop!==before;
    }
    function paint(x:number,y:number) {
      const target=fieldDropTarget(x,y);
      const hit=dragSource!=='fields' && target?.dataset.libraryZone===dragSource?null:target;
      if(hit!==zone){
        leave(false);zone=hit;
        const list=zone?.dataset.libraryZone==='fields'?zone.querySelector<HTMLElement>('.field-stack'):null;
        if(list)motion=new ReorderMotion(list,'y',Array.from(list.querySelectorAll('[data-column]')),id,grip);
        else zone?.classList.add('library-drop-hover');
      }
      motion?.update(x,y);
      if(zone?.dataset.libraryZone==='preview'){
        const headers=Array.from(zone.querySelectorAll<HTMLElement>('th[data-preview-field]'))
          .filter(header=>header.dataset.previewField!==id);
        if(!headers.length)return;
        const next=headers.find(header=>{const rect=header.getBoundingClientRect();return x<rect.left+rect.width/2;});
        const anchor=next??headers[headers.length-1];
        previewSlot={anchor:anchor.dataset.previewField!,after:!next};
        insertion=showPreviewInsertionLine(insertion,zone,anchor,!next);
      }
    }
    function scrollTargets(x:number,y:number) {
      const columns=motion && zone?.querySelector<HTMLElement>('.configuration-scroll');
      const query=document.elementFromPoint(x,y)?.closest<HTMLElement>('.query-scroll');
      const preview=zone?.dataset.libraryZone==='preview'?zone:null;
      let scrolled=false;
      if(preview && preview.scrollWidth>preview.clientWidth){
        const bounds=preview.getBoundingClientRect();
        if(x>=bounds.left && x<=bounds.right){
          const before=preview.scrollLeft;
          preview.scrollLeft+=x<bounds.left+24?-12:x>bounds.right-24?12:0;
          scrolled=preview.scrollLeft!==before;
        }
      }
      if(!scrolled && !scrollNearEdge(columns,x,y) && !scrollNearEdge(query,x,y))return;
      paint(x,y);
      scrollFrame=requestAnimationFrame(()=>scrollTargets(x,y));
    }
    function track(p:PointerEvent) {
      if(p.pointerId!==pointer || (!moved.current && Math.hypot(p.clientX-x,p.clientY-y)<5))return;
      moved.current=true;
      paint(p.clientX,p.clientY);
      cancelAnimationFrame(scrollFrame);
      scrollFrame=requestAnimationFrame(()=>scrollTargets(p.clientX,p.clientY));
    }
    function cleanup(notify=true) {
      leave(true);
      window.removeEventListener('pointermove',track);window.removeEventListener('pointerup',finish);
      window.removeEventListener('pointercancel',cancelPointer);window.removeEventListener('blur',cancel);
      source.removeEventListener('lostpointercapture',cancelPointer);
      window.removeEventListener('keydown',escape);stop.current=()=>{};
      if(notify)onInteraction(null);
    }
    function cancel() {moved.current=true;cleanup();}
    function cancelPointer(e:PointerEvent) {if(e.pointerId===pointer)cancel();}
    function escape(e:KeyboardEvent) {if(e.key==='Escape')cancel();}
    function finish(p:PointerEvent) {
      if(p.pointerId!==pointer)return;
      track(p);
      const name=zone?.dataset.libraryZone,slot=motion?.destination(),position=previewSlot;
      const dropIntoColumns=name==='fields' && (!motion || slot || dragSource==='filters');
      cleanup(false);
      try {
        if(name==='objects')drop(id,'objects',dragSource,{filterIndex});
        if(name==='filters')drop(id,'filters',dragSource,{copy:p.ctrlKey && dragSource==='fields'});
        if(dropIntoColumns)drop(id,'fields',dragSource,{...slot,copy:p.ctrlKey && dragSource==='filters',filterIndex});
        if(name==='preview')drop(id,name,dragSource,{...position,copy:p.ctrlKey && dragSource==='filters',filterIndex});
      } finally {
        onInteraction(null);
      }
    }
    stop.current=cleanup;window.addEventListener('pointermove',track);window.addEventListener('pointerup',finish);
    window.addEventListener('pointercancel',cancelPointer);window.addEventListener('blur',cancel);window.addEventListener('keydown',escape);
    // Keep tracking the field when a drop target changes the layout.
    source.setPointerCapture(pointer);
    source.addEventListener('lostpointercapture',cancelPointer);
    onInteraction(id);
  }
  function beginRow(e:ReactPointerEvent<HTMLElement>,id:string,filterIndex?:number) {
    if(!(e.target as Element).closest('button, input, select'))begin(e,id,filterIndex);
  }
  return {begin,beginRow,moved};
}
