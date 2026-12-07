import React, {useEffect,useRef,useState} from 'react';
import {Icon} from '../shared/Icon';
import {SidebarHelp} from './help/BuilderHelp';
import type {GuideState} from './help/lessons';
import {fieldsHelp,filtersHelp,sqlHelp} from './QueryHelp';
import {clamp,PopupPanel,PopupRect,popupGap,popupMinHeight,FloatingPane} from './FloatingPane';
import {Destination} from './useFieldDrag';

const objectMinWidth=240;
const popups={
  fields:{id:'fields-pane',title:'Fields',icon:'columns',width:504,minWidth:456,help:fieldsHelp},
  filters:{id:'filters-pane',title:'Filters',icon:'filter',width:400,minWidth:336,help:filtersHelp},
  sql:{id:'sql-pane',title:'Preview SQL',icon:'code',width:640,minWidth:360,help:sqlHelp},
} as const;
const panelNames=['fields','filters','sql'] as const;
type Workspace={width:number;height:number;objectsHeight:number;railWidth:number;canvasHeight:number};
type PopupBounds={left:number;right:number;bottom:number};

function popupDefaults(workspace:Workspace,bounds:PopupBounds,objectsWidth:number,compact:boolean,openPanels:PopupPanel[]):Record<PopupPanel,PopupRect> {
  const {left,right,bottom}=bounds;
  const gap=12;
  const rightInset=compact?0:20;
  const rightEdge=right-rightInset;
  const maxHeight=Math.max(0,bottom-popupGap);
  const columnsHeight=Math.min(Math.round(workspace.canvasHeight*.8),maxHeight);
  const filtersHeight=Math.min(Math.round(workspace.canvasHeight*.65),maxHeight);
  const previewTop=compact?workspace.objectsHeight:0;
  const top=previewTop+52;
  const roomForPair=!compact && rightEdge-workspace.railWidth-objectsWidth>=popups.fields.width+gap+popups.filters.width;
  const defaultY=compact?top:Math.max(top,workspace.height*.23);
  const panel=(key:PopupPanel,y:number,h:number):PopupRect=>{
    const width=Math.min(popups[key].width,Math.max(0,right-left));
    return {x:Math.max(left,rightEdge-width),y,width,height:h};
  };
  const fields=panel('fields',defaultY,columnsHeight);
  const filters=panel('filters',defaultY,filtersHeight);
  const sql=panel('sql',top+24,filtersHeight);
  if(roomForPair)return {fields:{...fields,x:filters.x-gap-fields.width},filters,sql};
  if(!openPanels.includes('fields') || !openPanels.includes('filters'))return {fields,filters,sql};

  const stackedHeight=Math.min(columnsHeight,bottom-top)-gap;
  if(stackedHeight>=2*popupMinHeight){
    const fieldsHeight=clamp(stackedHeight*.47,popupMinHeight,stackedHeight-popupMinHeight);
    return {fields:panel('fields',top,fieldsHeight),filters:panel('filters',top+fieldsHeight+gap,stackedHeight-fieldsHeight),sql};
  }
  // In a short viewport, stagger the title bars so either window can be brought forward.
  const offset=46;
  const cascadeHeight=Math.min(filtersHeight,Math.max(popupMinHeight,bottom-top-offset));
  const cascadeTop=Math.max(popupGap,Math.min(top,bottom-cascadeHeight-offset));
  return {fields:panel('fields',cascadeTop,cascadeHeight),filters:panel('filters',cascadeTop+offset,cascadeHeight),sql};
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

interface PanelContent {content:React.ReactNode;footer?:React.ReactNode;visible:boolean;highlight:boolean;acceptsDrop:boolean}
interface LayoutProps {
  library:React.ReactNode; newReport:boolean; editorSession:number; guide:GuideState;
  panels:Record<Destination,PanelContent> & {sql?:PanelContent};
  openPanels:PopupPanel[]; togglePanel(panel:PopupPanel):void; closePanel(panel:PopupPanel):void; activatePanel(panel:PopupPanel):void;
  objectsCollapsed:boolean; toggleObjects():void;
  panelButtons:React.MutableRefObject<Partial<Record<PopupPanel,HTMLButtonElement|null>>>;
  canvasRef:React.RefObject<HTMLElement>;
}
export function EditorLayout({library,newReport,editorSession,guide,panels,openPanels,togglePanel,closePanel,activatePanel,objectsCollapsed,
  toggleObjects,panelButtons,canvasRef}:LayoutProps) {
  const key='report-builder.library.'+(newReport?'new-report-':'')+'objects-width';
  const [preferredWidth,setPreferredWidth]=useState(()=>readObjectWidth(key));
  const [workspace,setWorkspace]=useState<Workspace>(()=>({
    width:document.documentElement.clientWidth,height:document.documentElement.clientHeight,objectsHeight:0,railWidth:0,canvasHeight:0,
  }));
  const layout=useRef<HTMLElement>(null);
  const objects=useRef<HTMLElement>(null);
  const rail=useRef<HTMLDivElement>(null);
  const closeButtons=useRef<Partial<Record<PopupPanel,HTMLButtonElement|null>>>({});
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
    const canvas=canvasRef.current;
    if(!editor || !objectPane || !sidebar || !canvas)return;
    const observer=new ResizeObserver(()=>{
      const next={width:editor.clientWidth,height:editor.clientHeight,objectsHeight:objectPane.offsetHeight,
        railWidth:sidebar.offsetWidth,canvasHeight:canvas.offsetHeight};
      setWorkspace(current=>current.width===next.width && current.height===next.height &&
        current.objectsHeight===next.objectsHeight && current.railWidth===next.railWidth &&
        current.canvasHeight===next.canvasHeight?current:next);
    });
    observer.observe(editor);
    observer.observe(objectPane);
    observer.observe(sidebar);
    observer.observe(canvas);
    return ()=>observer.disconnect();
  },[canvasRef,editorSession]);
  function resizeObjects(width:number) {
    if(width===objectsWidth)return;
    setPreferredWidth(width);
    try {localStorage.setItem(key,String(width));} catch { /* Private browsing can disable storage. */ }
  }

  return <section ref={layout} className="build-report" aria-label="Build Dataset">
    <div ref={rail} className="builder-rail" role="group" aria-label="Builder sidebar">
      <div className="builder-rail-tools">
        <button type="button" className="secondary-btn" data-help-topic="objects" aria-expanded={!objectsCollapsed}
          aria-controls="objects-pane" aria-label={objectsCollapsed?'Expand Objects':'Collapse Objects'}
          data-library-zone="objects" title={objectsCollapsed?'Expand Objects':'Collapse Objects'} onClick={toggleObjects}>
          <Icon name="layers" size={16}/>
          <span className="objects-drop-label" aria-hidden="true">Drop to remove</span>
        </button>
        {panelNames.map(panel=>{
          const content=panels[panel];
          if(!content)return null;
          const {id,title,icon}=popups[panel];
          const {visible,acceptsDrop,highlight}=content;
          return <button key={panel} ref={button=>{panelButtons.current[panel]=button;}}
            type="button" className="secondary-btn" aria-haspopup="dialog" aria-controls={id}
            aria-expanded={visible} aria-label={title} title={title} data-help-topic={panel}
            data-library-zone={acceptsDrop && highlight?panel:undefined} data-field-target={acceptsDrop && highlight || undefined}
            onClick={e=>{
              const trigger=e.currentTarget,previousFocus=document.activeElement;
              togglePanel(panel);
              if(!openPanels.includes(panel))requestAnimationFrame(()=>{
                if(trigger.getAttribute('aria-expanded')==='true' && document.activeElement===previousFocus)
                  closeButtons.current[panel]?.focus({preventScroll:true});
              });
            }}><Icon name={icon} size={16}/></button>;
        })}
      </div>
      <button type="button" className="secondary-btn builder-rail-settings" aria-label="Settings" title="Settings" disabled>
        <Icon name="settings" size={16}/>
      </button>
      <SidebarHelp state={guide}/>
    </div>
    <aside ref={objects} id="objects-pane" className="builder-pane library-wrap" hidden={objectsCollapsed} {...{inert:objectsCollapsed?'':undefined}}
      aria-label="Objects" data-help-topic="objects" data-library-zone={objectsCollapsed?undefined:'objects'} style={{'--pane-width':objectsWidth+'px'} as React.CSSProperties}>
      <div id="library-contents" className="library-contents">{library}</div>
      {!objectsCollapsed && <PaneDivider value={objectsWidth} max={maxObjects} onResize={resizeObjects}/>}
      <span className="objects-drop-label">Drop to remove</span>
    </aside>
    {panelNames.map(panel=>{
      const body=panels[panel];
      if(!body)return null;
      const {id,title,icon,minWidth,help}=popups[panel];
      const {content,footer,visible,acceptsDrop,highlight}=body;
      return <FloatingPane key={panel+'-'+editorSession} panel={panel} id={id} title={title} icon={icon}
        visible={visible} active={active===panel} initial={initial[panel]} bounds={bounds} minimumWidth={minWidth}
        simpleHeightLimit={simpleHeightLimit}
        acceptsDrop={acceptsDrop} highlight={acceptsDrop && highlight} help={help} footer={footer}
        closeRef={button=>{closeButtons.current[panel]=button;}}
        onClose={()=>closePanel(panel)} onActivate={()=>activatePanel(panel)}>{content}</FloatingPane>;
    })}
  </section>;
}
