import React,{useLayoutEffect,useRef,useState} from 'react';
import {Icon,IconName} from '../shared/Icon';
import {Modal} from '../shared/Modal';
import {Destination} from './useFieldDrag';

export type PopupRect={x:number;y:number;width:number;height:number};
export type PopupPanel=Destination|'sql';
export const popupGap=8;
export const popupMinHeight=156;
const popupSimpleWidth=312;
export const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,Math.round(value)));
const resizeEdges={
  'top-left':[-1,-1],top:[0,-1],'top-right':[1,-1],right:[1,0],
  'bottom-right':[1,1],bottom:[0,1],'bottom-left':[-1,1],left:[-1,0],
} as const;
type GestureMode='move'|keyof typeof resizeEdges;
const directions:Record<string,[number,number]>={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]};

interface Props {
  panel:PopupPanel; id:string; title:string; icon:IconName; visible:boolean; active:boolean;
  initial:PopupRect; bounds:{left:number;right:number;bottom:number}; minimumWidth:number; simpleHeightLimit:number;
  highlight:boolean; acceptsDrop:boolean; children:React.ReactNode; footer?:React.ReactNode;
  help?:{title:string;body:React.ReactNode};
  closeRef:React.Ref<HTMLButtonElement>; onClose():void; onActivate():void;
}

export function FloatingPane({panel,id,title,icon,visible,active,initial,bounds,minimumWidth,highlight,acceptsDrop,children,footer,
  simpleHeightLimit,help,closeRef,onClose,onActivate}:Props) {
  const [custom,setCustom]=useState<PopupRect|null>(null);
  const [helpOpen,setHelpOpen]=useState(false);
  const [simple,setSimple]=useState(panel!=='sql');
  const helpButton=useRef<HTMLButtonElement>(null);
  const gesture=useRef<{rect:PopupRect;mode:GestureMode;pointer:number;startX:number;startY:number}|null>(null);
  const maxWidth=Math.max(0,bounds.right-bounds.left);
  const maxHeight=Math.max(0,bounds.bottom-popupGap);
  const minWidth=Math.min(minimumWidth,maxWidth);
  const minHeight=Math.min(popupMinHeight,maxHeight);
  const preferred=custom??initial;
  const fullWidth=clamp(preferred.width,minWidth,maxWidth);
  const width=simple?Math.min(popupSimpleWidth,maxWidth):fullWidth;
  const height=clamp(simple?Math.min(428,simpleHeightLimit):preferred.height,minHeight,maxHeight);
  const x=clamp(preferred.x+fullWidth-width,bounds.left,bounds.right-width);
  const y=clamp(preferred.y,popupGap,bounds.bottom-height);
  const rect={x,y,width,height};
  // Closing a pane can rearrange the other pane. Finish the exit at its last visible position.
  const lastVisibleRect=useRef(rect);
  useLayoutEffect(()=>{
    if(visible)lastVisibleRect.current={x,y,width,height};
  },[visible,x,y,width,height]);
  const displayRect=visible?rect:lastVisibleRect.current;

  function adjust(mode:GestureMode,start:PopupRect,dx:number,dy:number) {
    if(mode==='move'){
      const left=clamp(start.x+dx,bounds.left,bounds.right-start.width);
      setCustom({...preferred,x:left+start.width-fullWidth,
        y:clamp(start.y+dy,popupGap,bounds.bottom-start.height)});
      return;
    }
    const [horizontal,vertical]=resizeEdges[mode];
    const right=start.x+start.width, bottom=start.y+start.height;
    const left=horizontal<0?clamp(start.x+dx,bounds.left,right-minWidth):start.x;
    const top=vertical<0?clamp(start.y+dy,popupGap,bottom-minHeight):start.y;
    const nextRight=horizontal>0?clamp(right+dx,left+minWidth,bounds.right):right;
    const nextBottom=vertical>0?clamp(bottom+dy,top+minHeight,bounds.bottom):bottom;
    setCustom({x:left,y:top,width:nextRight-left,height:nextBottom-top});
  }

  function startGesture(mode:GestureMode,e:React.PointerEvent<HTMLElement>) {
    if(!e.isPrimary || e.button!==0)return;
    gesture.current={rect,mode,pointer:e.pointerId,startX:e.clientX,startY:e.clientY};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function trackGesture(e:React.PointerEvent<HTMLElement>) {
    const start=gesture.current;
    if(start && e.pointerId===start.pointer)adjust(start.mode,start.rect,e.clientX-start.startX,e.clientY-start.startY);
  }
  function stopGesture() {gesture.current=null;}
  function keyboardGesture(mode:GestureMode,e:React.KeyboardEvent<HTMLElement>) {
    const delta=directions[e.key];
    if(!delta)return;
    e.preventDefault();
    adjust(mode,rect,...delta);
  }
  function closeHelp() {
    setHelpOpen(false);
    requestAnimationFrame(()=>helpButton.current?.focus({preventScroll:true}));
  }
  function toggleSimple() {
    const fullLeft=x+width-fullWidth;
    if(fullLeft!==preferred.x)setCustom({...preferred,x:fullLeft});
    setSimple(value=>!value);
  }

  return <section id={id} className="builder-pane query-controls" role="dialog" data-help-topic={panel}
    aria-labelledby={id+'-heading'} hidden={!visible} {...{inert:visible?undefined:''}} data-builder-popup={panel} data-active={active || undefined}
    data-simple={simple} data-field-target={highlight || undefined} data-library-zone={visible && acceptsDrop?panel:undefined}
    onPointerDownCapture={onActivate} onFocusCapture={onActivate}
    style={{width:displayRect.width,height:displayRect.height,insetInlineStart:displayRect.x,insetBlockStart:displayRect.y}}>
    <div className="builder-pane-heading">
      <div className="query-title-bar" role="group" tabIndex={0} aria-label={'Move '+title}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown" title={'Move '+title+' using drag or arrow keys'}
        onKeyDown={e=>keyboardGesture('move',e)} onPointerDown={e=>startGesture('move',e)}
        onPointerMove={trackGesture} onLostPointerCapture={stopGesture}>
        <h3 className="pane-title" id={id+'-heading'}><Icon name={icon} size={16}/>{title}</h3>
      </div>
      {panel!=='sql' && <label className="query-simple-control" data-help-topic={panel==='fields'?'sort':undefined}>
        <span>Simple</span>
        <button type="button" role="switch" className="switch" aria-label="Simple" aria-checked={simple}
          onClick={toggleSimple}><span/></button>
      </label>}
      {help && <button ref={helpButton} type="button" className="icon-button query-help" aria-label={help.title}
        aria-haspopup="dialog" title={help.title} onClick={()=>setHelpOpen(true)}><Icon name="help" size={16}/></button>}
      <button ref={closeRef} type="button" className="icon-button" aria-label={'Close '+title}
        title={'Close '+title} onClick={onClose}><Icon name="close" size={16}/></button>
    </div>
    <div className="query-scroll">{children}</div>
    {footer}
    {!simple && (Object.keys(resizeEdges) as Array<keyof typeof resizeEdges>).map(edge=><button key={edge}
      type="button" className="query-resize-handle" data-edge={edge}
      aria-label={'Resize '+title+' from '+edge.replace('-',' ')} title={'Resize '+title+' using drag or arrow keys'}
      onPointerDown={e=>startGesture(edge,e)} onPointerMove={trackGesture} onLostPointerCapture={stopGesture}
      onKeyDown={e=>keyboardGesture(edge,e)}>{edge==='bottom-right' && <Icon name="resize" size={14}/>}</button>)}
    {help && helpOpen && <Modal title={help.title} className="query-help-dialog" close={closeHelp}>{help.body}</Modal>}
  </section>;
}
