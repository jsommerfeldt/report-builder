import React, {useEffect,useRef,useState} from 'react';
import {Icon} from './Icon';
import {fieldsHelp,filtersHelp,measuresHelp} from './QueryHelp';
import {clamp,PopupRect,popupGap,popupMinHeight,popupSimpleWidth,QueryPopup} from './QueryPopup';
import {Destination} from './useFieldDrag';

const objectMinWidth=240;
const popups={
  fields:{id:'fields-pane',title:'Fields',icon:'columns',width:504,minWidth:456,help:fieldsHelp},
  filters:{id:'filters-pane',title:'Filters',icon:'filter',width:400,minWidth:336,help:filtersHelp},
  measures:{id:'measures-pane',title:'Measures',icon:'measure',width:428,minWidth:336,help:measuresHelp},
} as const;
const destinations=['fields','filters','measures'] as const;
type Workspace={width:number;height:number;objectsHeight:number;railWidth:number;previewHeight:number};
type PopupBounds={left:number;right:number;bottom:number};

function popupDefaults(workspace:Workspace,bounds:PopupBounds,objectsWidth:number,compact:boolean,openPanels:Destination[]):Record<Destination,PopupRect> {
  const {left,right,bottom}=bounds;
  const gap=12;
  const rightInset=compact?0:20;
  const rightEdge=right-rightInset;
  const maxHeight=Math.max(0,bottom-popupGap);
  const columnsHeight=Math.min(Math.round(workspace.previewHeight*.8),maxHeight);
  const filtersHeight=Math.min(Math.round(workspace.previewHeight*.65),maxHeight);
  const previewTop=compact?workspace.objectsHeight:0;
  const top=previewTop+52;
  const roomForPair=!compact && rightEdge-workspace.railWidth-objectsWidth>=popups.fields.width+gap+popups.filters.width;
  const defaultY=compact?top:Math.max(top,workspace.height*.23);
  const panel=(key:Destination,y:number,h:number):PopupRect=>{
    const width=Math.min(popups[key].width,Math.max(0,right-left));
    return {x:Math.max(left,rightEdge-width),y,width,height:h};
  };
  const fields=panel('fields',defaultY,columnsHeight);
  const filters=panel('filters',defaultY,filtersHeight);
  const measures=panel('measures',defaultY,filtersHeight);

  if(openPanels.includes('measures') && openPanels.length>1){
    const initial={fields,filters,measures};
    const visible=destinations.filter(key=>openPanels.includes(key));
    const previewLeft=Math.max(left,workspace.railWidth+objectsWidth);
    const slotWidth=Math.floor((rightEdge-previewLeft-gap*(visible.length-1))/visible.length);
    if(!compact && slotWidth>=popupSimpleWidth){
      // Align the right edges so Simple windows fit side by side at their default widths.
      let edge=rightEdge;
      for(const key of visible.slice().reverse()){
        const rect=initial[key];
        initial[key]={...rect,x:edge-rect.width};
        edge-=Math.min(rect.width,slotWidth)+gap;
      }
    }else{
      const offset=48;
      const firstTop=Math.max(popupGap,Math.min(top,bottom-popupMinHeight-offset*(visible.length-1)));
      visible.forEach((key,index)=>{
        const y=firstTop+offset*index;
        initial[key]=panel(key,y,Math.min(initial[key].height,bottom-y));
      });
    }
    return initial;
  }
  if(roomForPair)return {fields:{...fields,x:filters.x-gap-fields.width},filters,measures};
  if(!openPanels.includes('fields') || !openPanels.includes('filters'))return {fields,filters,measures};

  const stackedHeight=Math.min(columnsHeight,bottom-top)-gap;
  if(stackedHeight>=2*popupMinHeight){
    const fieldsHeight=clamp(stackedHeight*.47,popupMinHeight,stackedHeight-popupMinHeight);
    return {fields:panel('fields',top,fieldsHeight),filters:panel('filters',top+fieldsHeight+gap,stackedHeight-fieldsHeight),measures};
  }
  // In a short viewport, stagger the title bars so either window can be brought forward.
  const offset=46;
  const cascadeHeight=Math.min(filtersHeight,Math.max(popupMinHeight,bottom-top-offset));
  const cascadeTop=Math.max(popupGap,Math.min(top,bottom-cascadeHeight-offset));
  return {fields:panel('fields',cascadeTop,cascadeHeight),filters:panel('filters',cascadeTop+offset,cascadeHeight),measures};
}

function readObjectWidth(key:string) {
  try {return Math.max(objectMinWidth,Number(localStorage.getItem(key))||248);}
  catch {return 248;}
}

function PaneDivider({max,value,onResize}:{max:number;value:number;onResize(value:number):void}) {
  const drag=useRef<{x:number;value:number}|null>(null);
  function resize(next:number) {onResize(clamp(next,objectMinWidth,max));}
  return <div className="pane-resize" role="separator" tabIndex={0} aria-label="Objects pane width" aria-controls="objects-pane"
    aria-orientation="vertical" aria-valuemin={objectMinWidth} aria-valuemax={max} aria-valuenow={value} aria-valuetext={value+' pixels'}
    title="Drag to resize or use the arrow keys"
    onPointerDown={e=>{
      if(e.button!==0 || !e.isPrimary)return;
      drag.current={x:e.clientX,value};
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e=>{if(drag.current)resize(drag.current.value+e.clientX-drag.current.x);}}
    onLostPointerCapture={()=>{drag.current=null;}}
    onKeyDown={e=>{
      const stops:Record<string,number>={ArrowLeft:value-16,ArrowRight:value+16,Home:objectMinWidth,End:max};
      if(e.key in stops){e.preventDefault();resize(stops[e.key]);}
    }}/>;
}

interface LayoutProps {
  library:React.ReactNode; newReport:boolean; editorSession:number;
  sidebarActions:React.ReactNode;
  panels:Record<Destination,{content:React.ReactNode;footer?:React.ReactNode;visible:boolean;highlight:boolean;acceptsDrop:boolean}>;
  openPanels:Destination[]; togglePanel(panel:Destination):void; closePanel(panel:Destination):void; activatePanel(panel:Destination):void;
  objectsCollapsed:boolean; toggleObjects():void;
  panelButtons:React.MutableRefObject<Partial<Record<Destination,HTMLButtonElement|null>>>;
  previewPane:React.RefObject<HTMLElement>;
}
export function LibraryLayout({library,newReport,editorSession,panels,openPanels,togglePanel,closePanel,activatePanel,objectsCollapsed,
  toggleObjects,panelButtons,previewPane,sidebarActions}:LayoutProps) {
  const key='report-builder.library.'+(newReport?'new-report-':'')+'objects-width';
  const [preferredWidth,setPreferredWidth]=useState(()=>readObjectWidth(key));
  const [workspace,setWorkspace]=useState<Workspace>(()=>({
    width:document.documentElement.clientWidth,height:document.documentElement.clientHeight,objectsHeight:0,railWidth:0,previewHeight:0,
  }));
  const layout=useRef<HTMLElement>(null);
  const objects=useRef<HTMLElement>(null);
  const rail=useRef<HTMLDivElement>(null);
  const closeButtons=useRef<Partial<Record<Destination,HTMLButtonElement|null>>>({});
  const compact=workspace.width<=700;
  const maxObjects=Math.max(objectMinWidth,Math.floor(workspace.width*.4));
  const objectsWidth=Math.min(preferredWidth,maxObjects);
  const bounds={left:workspace.railWidth+popupGap,right:workspace.width-popupGap,bottom:workspace.height-popupGap};
  const initial=popupDefaults(workspace,bounds,objectsCollapsed?0:objectsWidth,compact,openPanels);
  const simpleHeightLimit=Math.min(initial.fields.height,initial.filters.height);
  const active=openPanels[openPanels.length-1];
  useEffect(()=>{
    const editor=layout.current?.parentElement;
    const objectPane=objects.current;
    const sidebar=rail.current;
    const preview=previewPane.current;
    if(!editor || !objectPane || !sidebar || !preview)return;
    const observer=new ResizeObserver(()=>setWorkspace({
      width:editor.clientWidth,height:editor.clientHeight,objectsHeight:objectPane.offsetHeight,railWidth:sidebar.offsetWidth,
      previewHeight:preview.offsetHeight,
    }));
    observer.observe(editor);
    observer.observe(objectPane);
    observer.observe(sidebar);
    observer.observe(preview);
    return ()=>observer.disconnect();
  },[previewPane]);
  function resizeObjects(width:number) {
    if(width===objectsWidth)return;
    setPreferredWidth(width);
    try {localStorage.setItem(key,String(width));} catch { /* Private browsing can disable storage. */ }
  }

  return <section ref={layout} className="build-report" aria-label="Build Dataset">
    <div ref={rail} className="builder-rail" role="group" aria-label="Builder sidebar">
      <button type="button" className="secondary-btn" aria-expanded={!objectsCollapsed}
        aria-controls="objects-pane" aria-label={objectsCollapsed?'Expand Objects':'Collapse Objects'}
        title={objectsCollapsed?'Expand Objects':'Collapse Objects'} onClick={toggleObjects}>
        <Icon name="layers" size={16}/>
      </button>
      {destinations.map(panel=>{
        const {id,title,icon}=popups[panel];
        const {visible,acceptsDrop,highlight}=panels[panel];
        return <button key={panel} ref={button=>{panelButtons.current[panel]=button;}}
          type="button" className="secondary-btn" aria-haspopup="dialog" aria-controls={id}
          aria-expanded={visible} aria-label={title} title={title}
          data-library-zone={acceptsDrop && highlight?panel:undefined} data-field-target={acceptsDrop && highlight || undefined}
          onClick={()=>{
            togglePanel(panel);
            if(!openPanels.includes(panel))requestAnimationFrame(()=>closeButtons.current[panel]?.focus({preventScroll:true}));
          }}><Icon name={icon} size={16}/></button>;
      })}
      <div className="builder-rail-actions">{sidebarActions}</div>
    </div>
    <aside ref={objects} id="objects-pane" className="builder-pane library-wrap" hidden={objectsCollapsed}
      aria-label="Objects" style={{'--pane-width':objectsWidth+'px'} as React.CSSProperties}>
      <div id="library-contents" className="library-contents">{library}</div>
      {!objectsCollapsed && <PaneDivider value={objectsWidth} max={maxObjects} onResize={resizeObjects}/>}
    </aside>
    {destinations.map(panel=>{
      const {id,title,icon,minWidth,help}=popups[panel];
      const {content,footer,visible,acceptsDrop,highlight}=panels[panel];
      return <QueryPopup key={panel+'-'+editorSession} panel={panel} id={id} title={title} icon={icon}
        visible={visible} active={active===panel} initial={initial[panel]} bounds={bounds} minimumWidth={minWidth}
        simpleHeightLimit={panel==='measures'?initial.measures.height:simpleHeightLimit}
        acceptsDrop={acceptsDrop} highlight={acceptsDrop && highlight} help={help} footer={footer}
        closeRef={button=>{closeButtons.current[panel]=button;}}
        onClose={()=>closePanel(panel)} onActivate={()=>activatePanel(panel)}>{content}</QueryPopup>;
    })}
  </section>;
}
