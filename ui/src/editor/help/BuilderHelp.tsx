import React,{createContext,useContext,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Icon} from '../../shared/Icon';
import {visibleViewport,Walkthrough} from './Walkthrough';
import {GuideState,lessons,Session,Topic,topicIds} from './lessons';
import './help.css';

interface Target {topic:Topic;key:string;rect:DOMRectReadOnly;layer:number;surface:boolean}

function useTargets(editor:HTMLElement) {
  const [map,setMap]=useState(()=>({targets:[] as Target[],viewport:visibleViewport()}));
  useLayoutEffect(()=>{
    let frame=0;
    const observed=new Set<HTMLElement>();
    const resize=new ResizeObserver(schedule);
    function measure(){
      frame=0;
      const nodes=Array.from(editor.querySelectorAll<HTMLElement>('[data-help-topic]'));
      const viewport=visibleViewport();
      const visible:Target[]=[];
      for(const [index,node] of nodes.entries()){
        if(!observed.has(node)){resize.observe(node);observed.add(node);}
        const topic=node.dataset.helpTopic as Topic;
        if(!(topic in lessons) || node.closest('[hidden],[inert]'))continue;
        const box=node.getBoundingClientRect();
        const x=Math.max(viewport.left,box.left),y=Math.max(viewport.top,box.top);
        const width=Math.min(box.right,viewport.right)-x;
        const height=Math.min(box.bottom,viewport.bottom)-y;
        if(width<2 || height<2)continue;
        const popup=node.closest<HTMLElement>('[data-builder-popup]');
        const surface=node.matches('aside,#report-preview,#report-save,[data-builder-popup]');
        const layer=(popup?(popup.dataset.active?5:3):1)+(surface?0:1);
        visible.push({topic,key:topic+'-'+index,rect:new DOMRectReadOnly(x,y,width,height),layer,surface});
      }
      for(const node of observed)if(!editor.contains(node)){resize.unobserve(node);observed.delete(node);}
      setMap({targets:visible,viewport});
    }
    function schedule(){if(!frame)frame=requestAnimationFrame(measure);}
    measure();
    resize.observe(editor);
    const changes=new MutationObserver(schedule);
    changes.observe(editor,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','inert','style','class','data-active']});
    window.addEventListener('resize',schedule);
    window.addEventListener('scroll',schedule,true);
    window.visualViewport?.addEventListener('resize',schedule);
    window.visualViewport?.addEventListener('scroll',schedule);
    editor.addEventListener('transitionend',schedule,true);
    return ()=>{
      resize.disconnect();changes.disconnect();cancelAnimationFrame(frame);
      window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true);
      window.visualViewport?.removeEventListener('resize',schedule);window.visualViewport?.removeEventListener('scroll',schedule);
      editor.removeEventListener('transitionend',schedule,true);
    };
  },[editor]);
  return map;
}

const OpenHelp=createContext<{editor:{current:Session|null};open(session:Session):void}|null>(null);

export function BuilderHelpHost({children}:{children:React.ReactNode}){
  const [entry,setEntry]=useState<{session:Session;id:number}|null>(null);
  const editor=useRef<Session|null>(null);
  const host=useMemo(()=>({editor,open(session:Session){setEntry(previous=>({session,id:(previous?.id??0)+1}));}}),[]);
  function close(){
    setEntry(null);
    requestAnimationFrame(()=>{
      if(entry?.session.opener.isConnected)entry.session.opener.focus({preventScroll:true});
      else entry?.session.workspace.querySelector<HTMLElement>('.run-main h1, .workspace-bar button')?.focus({preventScroll:true});
    });
  }
  return <OpenHelp.Provider value={host}>
    {children}{entry && <BuilderHelp key={entry.id} session={entry.session} close={close}/>}
  </OpenHelp.Provider>;
}

export function SidebarHelp({state}:{state:GuideState}){
  const host=useContext(OpenHelp);
  const button=useRef<HTMLButtonElement>(null);
  const latest=useRef(state);latest.current=state;
  useLayoutEffect(()=>{
    if(!host || !button.current)return;
    const opener=button.current,editor=opener.closest<HTMLElement>('.shell')!;
    const session={opener,editor,workspace:editor.parentElement!,state:latest,currentEditor:()=>host.editor.current};
    host.editor.current=session;
    return ()=>{if(host.editor.current===session)host.editor.current=null;};
  },[host]);
  if(!host)return <BuilderHelpHost><SidebarHelp state={state}/></BuilderHelpHost>;
  return <button ref={button} type="button" className="secondary-btn builder-rail-help" aria-label="Help" data-builder-help=""
    aria-haspopup="dialog" title="Explore the dataset builder" onClick={()=>{if(host.editor.current)host.open(host.editor.current);}}>
    <Icon name="help" size={16}/></button>;
}

function BuilderHelp({session,close}:{session:Session;close():void}){
  const host=useContext(OpenHelp);
  const [topic,setTopic]=useState<Topic|null>(null);
  const [listOpen,setListOpen]=useState(false);
  const last=useRef<Topic|null>(null);
  function choose(id:Topic){last.current=id;setTopic(id);}
  if(topic)return <Walkthrough key={topic} session={session} topic={topic} close={close}
    back={()=>{
      if(session.editor.isConnected)setTopic(null);
      else if(host?.editor.current)host.open(host.editor.current);
      else close();
    }}/>;
  return <TopicPicker editor={session.editor} close={close} choose={choose} last={last.current} listOpen={listOpen} setListOpen={setListOpen}/>;
}

function TopicPicker({editor,close,choose,last,listOpen,setListOpen}:{editor:HTMLElement;close():void;choose(id:Topic):void;
  last:Topic|null;listOpen:boolean;setListOpen(open:boolean):void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const directory=useRef<HTMLDivElement>(null);
  const listButton=useRef<HTMLButtonElement>(null);
  const {targets,viewport}=useTargets(editor);
  const topics=topicIds.filter(id=>id!=='datasets' || editor.querySelector('[data-help-topic="datasets"]'));
  const restored=useRef(false);
  useLayoutEffect(()=>{
    const element=dialog.current!;
    element.showModal();heading.current?.focus({preventScroll:true});
    return ()=>element.close();
  },[]);
  useLayoutEffect(()=>{
    if(listOpen)(directory.current?.querySelector<HTMLButtonElement>('[data-topic="'+last+'"]')??directory.current?.querySelector('button'))?.focus({preventScroll:true});
  },[listOpen,last]);
  useLayoutEffect(()=>{
    if(last && !listOpen && targets.length && !restored.current){
      restored.current=true;
      (dialog.current?.querySelector<HTMLButtonElement>('.help-hit[data-topic="'+last+'"]')??listButton.current)?.focus({preventScroll:true});
    }
  },[last,listOpen,targets]);
  function cancel(){
    if(listOpen){setListOpen(false);listButton.current?.focus();}
    else close();
  }
  return createPortal(<dialog ref={dialog} className="builder-help" data-builder-help=""
    aria-label="Dataset builder help" aria-describedby="help-instructions"
    onKeyDown={e=>{
      if(e.key!=='Escape' || e.nativeEvent.isComposing)return;
      e.preventDefault();e.stopPropagation();
      if(!e.repeat)cancel();
    }}
    onCancel={e=>{e.preventDefault();if(e.cancelable)cancel();else close();}}>
    <div className="help-map" {...{inert:listOpen?'':undefined}}>
      {targets.map(({key,topic,rect,layer,surface},index)=><button key={key} type="button" className="help-hit"
        aria-label={lessons[topic].label+' walkthrough'} title={lessons[topic].task}
        tabIndex={targets.findIndex(t=>t.topic===topic)===index?0:-1}
        data-topic={topic} data-surface={surface || undefined}
        style={{left:rect.left,top:rect.top,width:rect.width,height:rect.height,zIndex:layer}}
        onClick={()=>choose(topic)}/>)}
    </div>
    <div className="help-viewport" data-compact={viewport.width<=700 || undefined}
      style={{left:viewport.left,top:viewport.top,width:viewport.width,height:viewport.height}}>
    <div className="help-dock">
      {listOpen && <div ref={directory} className="help-directory" role="group" aria-label="Help topics" id="help-topics">
        {topics.map(id=><button type="button" key={id} data-topic={id} onClick={()=>choose(id)}>
          <Icon name={lessons[id].icon} size={16}/><span><strong>{lessons[id].task}</strong><small>{lessons[id].label}</small></span><Icon name="arrow" size={13}/></button>)}</div>}
      <div className="help-dock-bar">
        <div><h2 tabIndex={-1} ref={heading}>Builder help</h2><p id="help-instructions">Choose an area, then follow the highlights in your dataset.</p></div>
        <div className="help-dock-actions"><button ref={listButton} className="secondary-btn" type="button"
          aria-expanded={listOpen} aria-controls={listOpen?'help-topics':undefined} onClick={()=>setListOpen(!listOpen)}>All topics</button>
          <button type="button" className="primary-btn" onClick={close}>Done</button></div>
      </div>
    </div>
    </div>
  </dialog>,document.body);
}
