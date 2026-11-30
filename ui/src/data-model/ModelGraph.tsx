import React,{useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Icon} from '../shared/Icon';
import {Relationship,SchemaTable,schemaTableName,TableId} from '../client';

type Point=readonly [x:number,y:number,z:number];
interface Camera {yaw:number; pitch:number; zoom:number}
const home:Camera={yaw:-0.25,pitch:0.61,zoom:1};
const minZoom=0.65,maxZoom=1.7;
const gridTicks=[-240,-200,-160,-120,-80,-40,0,40,80,120,160,200,240];
const clamp=(n:number,low:number,high:number)=>Math.min(high,Math.max(low,n));

function tablePositions(tables:SchemaTable[],root:TableId) {
  const positions=new Map<TableId,Point>([[root,[0,45,0]]]);
  const related=tables.filter(table=>table.id!==root);
  const radius=Math.min(192,Math.max(151,related.length*25));
  related.forEach((table,index)=>{
    const angle=-Math.PI*.76+(2*Math.PI*index)/related.length;
    positions.set(table.id,[Math.cos(angle)*radius*1.18,0,Math.sin(angle)*radius*.86]);
  });
  return positions;
}

function perspective({yaw,pitch,zoom}:Camera,width:number,height:number) {
  const cosYaw=Math.cos(yaw), sinYaw=Math.sin(yaw), cosPitch=Math.cos(pitch), sinPitch=Math.sin(pitch);
  const fit=Math.min(width/590,height/350)*zoom;
  return ([x,y,z]:Point)=>{
    // Rotate around the model origin, then project the point at its camera-space depth.
    const horizontal=x*cosYaw+z*sinYaw, forward=z*cosYaw-x*sinYaw;
    const depth=y*sinPitch+forward*cosPitch;
    const scale=fit*700/(700-depth);
    return {x:width/2+horizontal*scale,y:height*0.52-(y*cosPitch-forward*sinPitch)*scale,depth};
  };
}

type Project=ReturnType<typeof perspective>;
function segment(project:Project,start:Point,end:Point) {
  const a=project(start),b=project(end);
  return 'M'+a.x+' '+a.y+' L'+b.x+' '+b.y;
}

function TableBlock({table,label,root,position,selected,project,width,select}:{
  table:SchemaTable;label:string;root:boolean;position:Point;selected:boolean;project:Project;width:number;select(id:TableId):void;
}) {
  const id=table.id;
  const [x,y,z]=position;
  const w=root?43:36,d=root?33:27,top=y+14,bottom=y-10;
  const floor:Point[]=[[x-w,bottom,z-d],[x+w,bottom,z-d],[x+w,bottom,z+d],[x-w,bottom,z+d]];
  const low=floor.map(project),high=floor.map(([px,,pz])=>project([px,top,pz]));
  const sides=low.map((p,i)=>{
    const j=(i+1)%4;
    return {index:i,corners:[p,low[j],high[j],high[i]],depth:(p.depth+low[j].depth)/2};
  }).sort((a,b)=>a.depth-b.depth);
  const points=(vertices:typeof low)=>vertices.map(p=>p.x+','+p.y).join(' ');
  const labelPoint=project([x,top,z]), labelY=Math.min(...high.map(p=>p.y))-8;
  const compact=width<550;
  const characterWidth=compact?6.3:7.2;
  const maxCharacters=Math.max(8,Math.floor((Math.min(width*.75,260)-16)/characterWidth));
  const visibleLabel=label.length>maxCharacters?label.slice(0,maxCharacters-1)+'…':label;
  const labelWidth=visibleLabel.length*characterWidth+16;
  const inset=labelWidth/2+4;
  const labelX=labelPoint.x>=0 && labelPoint.x<=width?clamp(labelPoint.x,inset,width-inset):labelPoint.x;
  return <g className="schema-block" data-table={id} data-root={root} data-selected={selected} tabIndex={0} role="button"
    aria-label={'Inspect '+label} aria-pressed={selected}
    onClick={e=>{if(e.detail===0)select(id);}}
    onKeyDown={e=>{
      if(e.key==='Enter' || e.key===' '){e.preventDefault();select(id);}
    }}>
    <title>{schemaTableName(table,true)}</title>
    {sides.map(face=><polygon key={face.index} className={'block-side side-'+face.index} points={points(face.corners)}/>)}
    <polygon className="block-top" points={points(high)}/>
    <g className="block-table-lines" aria-hidden="true">
      <path d={segment(project,[x-w/3,top,z-d],[x-w/3,top,z+d])}/>
      <path d={segment(project,[x-w,top,z-d/3],[x+w,top,z-d/3])}/>
    </g>
    <g transform={'translate('+labelX+' '+labelY+')'}>
      <rect className="block-label-bg" x={-labelWidth/2} y={-17} width={labelWidth} height={22} rx={4}/>
      <text className="block-label" textAnchor="middle" fontSize={compact?10.5:12} y={-2}>{visibleLabel}</text>
    </g>
  </g>;
}

export function ModelGraph({tables,root,relationships,label,selected,select,technicalNames}:{
  tables:SchemaTable[];root:TableId;relationships:Relationship[];label:string;
  selected:TableId;select(id:TableId):void;technicalNames:boolean;
}) {
  const svg=useRef<SVGSVGElement>(null);
  const [size,setSize]=useState({width:800,height:420});
  const [camera,setCamera]=useState<Camera>(home);
  const gesture=useRef<{pointer:number;x:number;y:number;yaw:number;pitch:number;table?:TableId;moved:boolean}|null>(null);
  useLayoutEffect(()=>{
    const scene=svg.current!;
    function measure() {
      const {width,height}=scene.getBoundingClientRect();
      if(width && height)setSize({width,height});
    }
    measure();
    const observer=new ResizeObserver(measure);observer.observe(scene);
    return ()=>observer.disconnect();
  },[]);
  const zoomBy=useCallback((factor:number)=>setCamera(c=>({...c,zoom:clamp(c.zoom*factor,minZoom,maxZoom)})),[]);
  function orbit(yaw:number,pitch=0) { setCamera(c=>({...c,yaw:c.yaw+yaw,pitch:clamp(c.pitch+pitch,0.18,1.3)})); }
  useEffect(()=>{
    const scene=svg.current!;
    function wheel(event:WheelEvent) {
      event.preventDefault();
      const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?scene.clientHeight:1);
      zoomBy(Math.exp(-clamp(delta,-220,220)*0.0018));
    }
    function orbitTouch(event:TouchEvent) {
      // A native fling after orbiting can consume the next tap on a camera control.
      if(event.touches.length===1 && event.cancelable)event.preventDefault();
    }
    scene.addEventListener('wheel',wheel,{passive:false});
    scene.addEventListener('touchmove',orbitTouch,{passive:false});
    return ()=>{
      scene.removeEventListener('wheel',wheel);
      scene.removeEventListener('touchmove',orbitTouch);
    };
  },[zoomBy]);
  const project=perspective(camera,size.width,size.height);
  const locations=tablePositions(tables,root);
  const ordered=[...tables].sort((a,b)=>project(locations.get(a.id)!).depth-project(locations.get(b.id)!).depth);
  const beams=new Map<string,Relationship[]>();
  for(const role of relationships){
    if(!locations.has(role.from) || !locations.has(role.to))continue;
    const key=[role.from,role.to].sort().join('/');
    const group=beams.get(key)??[];
    group.push(role);beams.set(key,group);
  }

  return <>
    <div className="schema-space">
      <svg ref={svg} viewBox={'0 0 '+size.width+' '+size.height} role="group" tabIndex={0}
        aria-label={'Interactive 3D '+label.toLowerCase()+' model'} aria-describedby="schema-orbit-help"
        onPointerDown={e=>{
          if(!e.isPrimary || e.button!==0)return;
          const hit=(e.target as Element).closest('[data-table]')?.getAttribute('data-table');
          gesture.current={pointer:e.pointerId,x:e.clientX,y:e.clientY,yaw:camera.yaw,pitch:camera.pitch,
            table:tables.find(table=>table.id===hit)?.id,moved:false};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{
          const start=gesture.current;
          if(!start || start.pointer!==e.pointerId)return;
          const dx=e.clientX-start.x,dy=e.clientY-start.y;
          if(!start.moved && Math.hypot(dx,dy)<4)return;
          start.moved=true;
          setCamera(c=>({...c,yaw:start.yaw+dx*0.008,pitch:clamp(start.pitch+dy*0.006,0.18,1.3)}));
        }}
        onPointerUp={e=>{
          const start=gesture.current;
          if(!start || start.pointer!==e.pointerId)return;
          gesture.current=null;
          if(!start.moved && start.table)select(start.table);
        }}
        onLostPointerCapture={()=>{gesture.current=null;}} onPointerCancel={()=>{gesture.current=null;}}
        onKeyDown={e=>{
          switch(e.key){
            case 'ArrowLeft':orbit(-0.22);break;
            case 'ArrowRight':orbit(0.22);break;
            case 'ArrowUp':orbit(0,0.12);break;
            case 'ArrowDown':orbit(0,-0.12);break;
            case '+':case '=':zoomBy(1.18);break;
            case '-':zoomBy(1/1.18);break;
            case 'Home':setCamera(home);break;
            default:return;
          }
          e.preventDefault();
          e.currentTarget.focus({preventScroll:true});
        }}>
        <g className="schema-floor" aria-hidden="true">
          {gridTicks.map(t=><path key={t} d={segment(project,[t,-24,-240],[t,-24,240])+' '+segment(project,[-240,-24,t],[240,-24,t])}/>)}
        </g>
        {Array.from(beams,([key,roles])=>{
          const {from,to,kind,optional}=roles[0];
          const origin=locations.get(from)!,target=locations.get(to)!;
          const line=segment(project,origin,target);
          const mid=project([(origin[0]+target[0])/2,(origin[1]+target[1])/2,(origin[2]+target[2])/2]);
          const active=selected===from || selected===to;
          const badge=roles.length>1?roles.length+' roles':kind==='membership'?'1 : N':optional?'N : 0…1':'N : 1';
          if(from===to)return null;
          return <g key={key} data-table={selected===to?from:to} className="spatial-join" data-active={active}>
            <title>{roles.map(role=>role.label).join(', ')}</title>
            <path className="join-beam" d={line}/><path className="schema-wire-hit" d={line}/>
            {selected===to && <g transform={'translate('+mid.x+' '+mid.y+')'}>
              <rect x={-26} y={-9} width={52} height={18} rx={4}/>
              <text textAnchor="middle" y={3}>{badge}</text>
            </g>}
          </g>;
        })}
        {ordered.map(table=><TableBlock key={table.id} table={table} label={schemaTableName(table,technicalNames)}
          root={table.id===root} position={locations.get(table.id)!} selected={selected===table.id}
          project={project} width={size.width} select={select}/>)}
      </svg>
    </div>
    <div className="schema-camera-bar" role="group" aria-label="3D view controls">
      <span id="schema-orbit-help">Drag or use the arrow keys to rotate. Use the scroll wheel to zoom.</span>
      <div className="schema-camera-buttons">
        <button type="button" aria-label="Rotate left" title="Rotate left" onClick={()=>orbit(-0.28)}><Icon name="orbit" size={16}/></button>
        <button type="button" className="orbit-right" aria-label="Rotate right" title="Rotate right" onClick={()=>orbit(0.28)}><Icon name="orbit" size={16}/></button>
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={camera.zoom<=minZoom} onClick={()=>zoomBy(1/1.18)}>−</button>
        <output aria-label="Zoom level">{Math.round(camera.zoom*100)}%</output>
        <button type="button" aria-label="Zoom in" title="Zoom in" disabled={camera.zoom>=maxZoom} onClick={()=>zoomBy(1.18)}><Icon name="plus" size={15}/></button>
        <button type="button" className="schema-reset" aria-label="Reset 3D view" onClick={()=>setCamera(home)}>Reset</button>
      </div>
    </div>
  </>;
}
