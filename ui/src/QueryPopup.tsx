import React,{useRef,useState} from 'react';
import {Icon,IconName} from './Icon';
import {Modal} from './Modal';
import {Destination} from './useFieldDrag';

export type PopupRect={x:number;y:number;width:number;height:number};
export const popupGap=8;
export const popupMinHeight=156;
export const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,Math.round(value)));
const resizeEdges={
  'top-left':[-1,-1],top:[0,-1],'top-right':[1,-1],right:[1,0],
  'bottom-right':[1,1],bottom:[0,1],'bottom-left':[-1,1],left:[-1,0],
} as const;
type GestureMode='move'|keyof typeof resizeEdges;
const directions:Record<string,[number,number]>={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]};

interface Props {
  panel:Destination; id:string; title:string; icon:IconName; visible:boolean; active:boolean;
  initial:PopupRect; bounds:{left:number;right:number;bottom:number}; minimumWidth:number;
  highlight:boolean; acceptsDrop:boolean; children:React.ReactNode;
  help:{title:string;body:React.ReactNode};
  closeRef:React.Ref<HTMLButtonElement>; onClose():void; onActivate():void;
}

export function QueryPopup({panel,id,title,icon,visible,active,initial,bounds,minimumWidth,highlight,acceptsDrop,children,
  help,closeRef,onClose,onActivate}:Props) {
  const [custom,setCustom]=useState<PopupRect|null>(null);
  const [helpOpen,setHelpOpen]=useState(false);
  const [compact,setCompact]=useState(panel==='fields');
  const helpButton=useRef<HTMLButtonElement>(null);
  const gesture=useRef<{rect:PopupRect;mode:GestureMode;pointer:number;startX:number;startY:number}|null>(null);
  const maxWidth=Math.max(0,bounds.right-bounds.left);
  const maxHeight=Math.max(0,bounds.bottom-popupGap);
  const minWidth=Math.min(minimumWidth,maxWidth);
  const minHeight=Math.min(popupMinHeight,maxHeight);
  const preferred=custom??initial;
  const compactFilters=compact && panel==='filters';
  const paneSize=compact?initial:preferred;
  const width=compactFilters?Math.min(312,maxWidth):clamp(paneSize.width,minWidth,maxWidth);
  const height=clamp(compactFilters?Math.min(460,initial.height):paneSize.height,minHeight,maxHeight);
  const x=clamp(preferred.x,bounds.left,bounds.right-width);
  const y=clamp(preferred.y,popupGap,bounds.bottom-height);
  const rect={x,y,width,height};

  function adjust(mode:GestureMode,start:PopupRect,dx:number,dy:number) {
    if(mode==='move'){
      setCustom({...preferred,x:clamp(start.x+dx,bounds.left,bounds.right-start.width),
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

  return <section id={id} className="builder-pane query-controls" role="dialog"
    aria-labelledby={id+'-heading'} hidden={!visible} data-builder-popup={panel} data-active={active || undefined}
    data-compact={compact} data-field-target={highlight || undefined} data-library-zone={acceptsDrop?panel:undefined}
    onPointerDownCapture={onActivate} onFocusCapture={onActivate}
    style={{width,height,insetInlineStart:x,insetBlockStart:y}}>
    <div className="builder-pane-heading">
      <div className="query-title-bar" role="group" tabIndex={0} aria-label={'Move '+title}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown" title={'Move '+title+' using drag or arrow keys'}
        onKeyDown={e=>keyboardGesture('move',e)} onPointerDown={e=>startGesture('move',e)}
        onPointerMove={trackGesture} onLostPointerCapture={stopGesture}>
        <h3 id={id+'-heading'}><Icon name={icon} size={16}/>{title}</h3>
      </div>
      {panel==='filters' && <label className="query-compact-control" title="Compact view">
        <span>Compact view</span>
        <button type="button" role="switch" className="switch" aria-label="Compact view" aria-checked={compact}
          onClick={()=>setCompact(value=>!value)}><span/></button>
      </label>}
      <button ref={helpButton} type="button" className="icon-button query-help" aria-label={help.title}
        aria-haspopup="dialog" title={help.title} onClick={()=>setHelpOpen(true)}><Icon name="help" size={16}/></button>
      <button ref={closeRef} type="button" className="icon-button" aria-label={'Close '+title}
        title={'Close '+title} onClick={onClose}><Icon name="close" size={16}/></button>
    </div>
    <div className="query-scroll">{children}</div>
    {!compact && (Object.keys(resizeEdges) as Array<keyof typeof resizeEdges>).map(edge=><button key={edge}
      type="button" className="query-resize-handle" data-edge={edge}
      aria-label={'Resize '+title+' from '+edge.replace('-',' ')} title={'Resize '+title+' using drag or arrow keys'}
      onPointerDown={e=>startGesture(edge,e)} onPointerMove={trackGesture} onLostPointerCapture={stopGesture}
      onKeyDown={e=>keyboardGesture(edge,e)}>{edge==='bottom-right' && <Icon name="resize" size={14}/>}</button>)}
    {helpOpen && <Modal title={help.title} className="query-help-dialog" close={closeHelp}>{help.body}</Modal>}
  </section>;
}
