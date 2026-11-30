import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Folder,Library,LibraryClient,ReportClient,SavedInfo,SavedReport} from '../client';
import {folderPaths,LibraryDialog,ManagedItem} from './LibraryDialog';
import {ScheduleDraftStore} from './scheduleDrafts';
import {ScheduleEditor} from './ScheduleEditor';
import {Icon} from '../shared/Icon';
import {WorkspaceBar} from '../workspace/WorkspaceBar';
import {Modal} from '../shared/Modal';

interface Props {
  library:LibraryClient;client:ReportClient;schedules:ScheduleDraftStore;location:string;navigate(id:string):void;
  onNew?():void;onEdit(report:SavedReport):void;onRun(report:SavedInfo):void;
  catalogError?:string;retryCatalog?():void;
}
const updated=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'});
const reason=(e:unknown)=>e instanceof Error?e.message:'The library could not be opened.';
type SortKey='name'|'modified';
export function ReportLibrary({library,client,schedules,location,navigate,onNew,onEdit,onRun,catalogError,retryCatalog}:Props) {
  const [data,setData]=useState<Library|null>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [search,setSearch]=useState('');
  const [foldersOpen,setFoldersOpen]=useState(false);
  const [sort,setSort]=useState<{key:SortKey;ascending:boolean}>({key:'modified',ascending:false});
  const [manage,setManage]=useState<ManagedItem|null>(null);
  const [schedule,setSchedule]=useState<SavedInfo|null>(null);
  const [deleteTarget,setDeleteTarget]=useState<SavedInfo|null>(null);
  const [deleteError,setDeleteError]=useState('');
  const [working,setWorking]=useState(false);
  const requestId=useRef(0);
  const pendingEdit=useRef<Promise<SavedReport>|null>(null);
  const refresh=useCallback(async()=>{
    const id=++requestId.current;
    try {const result=await library.load();if(id===requestId.current){setData(result);setError('');}}
    catch(e){if(id===requestId.current)setError(reason(e));}
  },[library]);
  useEffect(()=>{
    void refresh();window.addEventListener('focus',refresh);
    return ()=>{requestId.current++;pendingEdit.current=null;window.removeEventListener('focus',refresh);};
  },[refresh]);
  const paths=useMemo(()=>folderPaths(data?.folders??[]),[data]);
  const current=paths.find(p=>p.folder.id===location);
  const directory=location==='folders';
  type Moving={kind:'folder';item:Folder}|{kind:'report';item:SavedInfo};
  const dragging=useRef<Moving|null>(null);
  const [over,setOver]=useState<string|null>(null);
  function endDrag(){dragging.current=null;setOver(null);}
  function source(moving:Moving){
    return {draggable:!working,onDragStart:(event:React.DragEvent)=>{
      dragging.current=moving;
      event.dataTransfer.effectAllowed='move';
      event.dataTransfer.setData('application/x-report-library',moving.item.id);
    },onDragEnd:endDrag};
  }
  function allowed(m:Moving,id:string|null){
    if(working)return false;
    if(m.kind==='report')return (m.item.folderId??null)!==id;
    return m.item.parentId!==id && m.item.id!==id &&
      !paths.find(p=>p.folder.id===id)?.parents.some(p=>p.id===m.item.id);
  }
  function target(id:string|null){
    const key=id??'root';
    return {'data-drop-active':over===key || undefined,onDragOver:(e:React.DragEvent)=>{
      const m=dragging.current;
      if(!m || !allowed(m,id))return;
      e.preventDefault();e.dataTransfer.dropEffect='move';setOver(key);
    },onDragLeave:(e:React.DragEvent)=>{
      if(!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))setOver(v=>v===key?null:v);
    },onDrop:async(e:React.DragEvent)=>{
      const m=dragging.current;endDrag();
      if(!m || !allowed(m,id))return;
      e.preventDefault();setWorking(true);setError('');
      try{
        if(m.kind==='folder')await library.updateFolder(m.item,m.item.name,id);
        else await library.move(m.item,id);
        await refresh();
        setNotice(m.item.name+' moved to '+(paths.find(p=>p.folder.id===id)?.label??'the library root')+'.');
      }catch(err){await refresh();setError(reason(err));}
      finally{setWorking(false);}
    }};
  }
  const trash=location==='trash';
  useEffect(()=>{
    if(data && location!=='all' && !directory && !trash && !current)navigate('all');
  },[data,location,trash,directory,current,navigate]);
  function cancelPendingEdit() {
    if(pendingEdit.current){pendingEdit.current=null;setWorking(false);}
  }
  const choose=(id:string)=>{cancelPendingEdit();navigate(id);setSearch('');setNotice('');};
  const reports=data?.reports??[];
  const scoped=reports.filter(r=>trash?!!r.deletedAt:!r.deletedAt && (!current || r.folderId===current.folder.id));
  const searchTerm=search.trim().toLocaleLowerCase();
  const modified=(report:SavedInfo)=>report.deletedAt??report.updated;
  const shown=scoped.filter(r=>r.name.toLocaleLowerCase().includes(searchTerm)).sort((a,b)=>{
    const byName=a.name.localeCompare(b.name);
    const comparison=sort.key==='name'?byName:modified(a).localeCompare(modified(b));
    return comparison*(sort.ascending?1:-1) || byName;
  });
  const folderLabels=new Map(paths.map(path=>[path.folder.id,path.label]));
  function sortHeader(key:SortKey,label:string) {
    const active=sort.key===key;
    return <th scope="col" aria-sort={active?(sort.ascending?'ascending':'descending'):undefined}>
      <button type="button" className="report-sort" onClick={()=>setSort({key,ascending:active?!sort.ascending:key==='name'})}>
        {label}<Icon name={active?'chevron':'sort'} size={14}/>
      </button>
    </th>;
  }
  const newFolder=()=>setManage({kind:'new',parentId:current?.folder.id??null});
  function changed(message:string){
    setNotice(message);setManage(null);setSchedule(null);void refresh();
  }
  async function edit(report:SavedInfo){
    setWorking(true);setError('');
    const request=client.open(report.id);
    pendingEdit.current=request;
    let record:SavedReport|undefined;
    try {record=await request;}
    catch(e){if(pendingEdit.current===request)setError(reason(e));}
    if(pendingEdit.current!==request)return;
    pendingEdit.current=null;setWorking(false);
    if(record)onEdit(record);
  }
  async function restore(report:SavedInfo){
    setWorking(true);
    try{const restored=await library.restore(report);changed('Restored '+restored.name+'.');}
    catch(e){setError(reason(e));}
    finally{setWorking(false);}
  }
  async function deletePermanently(){
    if(!deleteTarget || working)return;
    const report=deleteTarget;
    setWorking(true);
    setDeleteError('');
    try{
      await library.deleteTrashedReport(report);
      let message=report.name+' was permanently deleted.';
      try{await schedules.remove(report.id);}
      catch{message+=' This browser could not remove its schedule draft.';}
      setData(current=>current && {...current,reports:current.reports.filter(r=>r.id!==report.id)});
      setDeleteTarget(null);
      changed(message);
    }catch(e){
      setDeleteError(reason(e));
      void refresh();
    }finally{setWorking(false);}
  }
  return <div className="reports-shell">
    <WorkspaceBar onReports={()=>choose('all')}/>
    <main>
      <div className="reports-heading">
        <h1>{directory?'Folders':trash?'Trash':'Datasets'}</h1>
        <div className="reports-tools">
          <button className="secondary-btn" type="button" aria-controls="report-folders" aria-expanded={foldersOpen}
            onClick={()=>setFoldersOpen(open=>!open)}><Icon name="folder" size={16}/>Folders</button>
          {current && <button className="secondary-btn" onClick={()=>setManage({kind:'folder',folder:current.folder})}>Manage folder</button>}
          {directory && <button className="secondary-btn" onClick={newFolder} disabled={!data}>New folder</button>}
          {!trash && <button className="primary-btn" disabled={!data || !onNew} onClick={()=>{cancelPendingEdit();onNew?.();}}><Icon name="plus" size={16}/>New dataset</button>}
        </div>
      </div>
      {catalogError && <div className="alert catalog-error" role="alert">{catalogError} <button className="text-action" onClick={retryCatalog}>Retry</button></div>}
      <div className={'reports-layout'+(foldersOpen?' folders-open':'')}>
      <aside id="report-folders" className="reports-sidebar" hidden={!foldersOpen}><nav aria-label="Dataset library">
      <h2>Library</h2>
      <button {...target(null)} title="Drop here to move to the library root" className="location-link" aria-current={location==='all'?'page':undefined} onClick={()=>choose('all')}><Icon name="layers"/>All datasets</button>
      <button className="location-link" aria-current={trash?'page':undefined} onClick={()=>choose('trash')}><Icon name="trash"/>Trash</button>
      <div className="folder-nav-head"><h2><button className="folders-index-link" aria-label="Folder directory" aria-current={directory?'page':undefined} onClick={()=>choose('folders')}>Folders</button></h2><button className="icon-button" title="New folder" aria-label="New folder" onClick={newFolder} disabled={!data}><Icon name="plus" size={16}/></button></div>
      {paths.map(p=><div className="folder-nav-row" key={p.folder.id}><button {...source({kind:'folder',item:p.folder})} {...target(p.folder.id)} className="location-link folder-link" title={p.label} aria-current={p.folder.id===location?'page':undefined}
        style={{paddingLeft:12+Math.min(p.parents.length,5)*14}} onClick={()=>choose(p.folder.id)}><Icon name="folder" size={17}/><span>{p.folder.name}</span></button>
        <button className="icon-button folder-delete" title={'Delete '+p.label} aria-label={'Delete folder '+p.label}
          onClick={()=>setManage({kind:'folder',folder:p.folder,deleteNow:true})}><Icon name="trash" size={15}/></button></div>)}
      {data && !paths.length && <button className="add-first-folder" onClick={newFolder}>Create a folder</button>}
    </nav></aside>
    <div className="reports-content">
      <div className="reports-filters">
        <div className="reports-location"><label htmlFor="reports-location">Location</label>
          <select id="reports-location" value={location} onChange={e=>choose(e.target.value)}>
          <option value="all">All datasets</option><option value="folders">Folder directory</option><option value="trash">Trash</option>
          {paths.length>0 && <optgroup label="Folders">{paths.map(p=><option key={p.folder.id} value={p.folder.id}>{p.label}</option>)}</optgroup>}
        </select></div>
        {!directory && <div className="reports-search">
          <label htmlFor="reports-search">Search</label>
          <div className="search"><Icon name="search" size={16}/>
            <input type="search" id="reports-search" placeholder="Search datasets" value={search} onChange={e=>setSearch(e.target.value)}/>
          </div>
        </div>}
      </div>
      {current && <nav className="crumbs" aria-label="Folder path"><button onClick={()=>choose('all')}>Datasets</button>
        {current.parents.map(f=><React.Fragment key={f.id}><Icon name="arrow" size={12}/><button onClick={()=>choose(f.id)}>{f.name}</button></React.Fragment>)}
        <Icon name="arrow" size={12}/><span>{current.folder.name}</span></nav>}
      {error && <div className="alert" role="alert">{error} <button className="text-action" onClick={refresh}>Refresh library</button></div>}
      <p role="status" className={'library-notice'+(notice?' visible':'')}>{notice}</p>
      {!data && !error && <p className="muted" role="status">Loading datasets…</p>}
      {data && directory && <section className="report-list-panel" aria-label="Folder directory">
        <div className="list-tools"><h2>All folders</h2><span className="folder-count-label">Direct contents</span></div>
        {paths.length===0?<div className="reports-empty"><Icon name="folder"/><h3>No folders yet</h3><button className="text-action" onClick={newFolder}>Create a folder</button></div>:
          <ul className="folder-directory">{paths.map(p=>{
            const count=reports.filter(r=>!r.deletedAt && r.folderId===p.folder.id).length;
            const children=paths.filter(other=>other.folder.parentId===p.folder.id).length;
            return <li key={p.folder.id}><button {...source({kind:'folder',item:p.folder})} {...target(p.folder.id)}
              onClick={()=>choose(p.folder.id)}><Icon name="folder"/><span><strong>{p.folder.name}</strong>
              <small>{p.parents.map(f=>f.name).join(' / ')||'Library root'}</small></span>
              <small>{count} {count===1?'dataset':'datasets'} · {children} {children===1?'subfolder':'subfolders'}</small></button></li>;
          })}</ul>}</section>}
      {data && !directory && <section className="report-list-panel" aria-label={trash?'Deleted datasets':'Saved datasets'}>
        <div className="table-scroll" tabIndex={0} aria-label="Dataset list">
          <table className="reports-table" aria-label={trash?'Deleted datasets':'Saved datasets'}>
            <thead><tr>{sortHeader('name','Name')}<th scope="col">Folder</th>{sortHeader('modified',trash?'Deleted':'Last modified')}
              <th scope="col" className="report-actions-heading">Actions</th></tr></thead>
            <tbody>{shown.map(report=><tr key={report.id} {...(trash?{}:source({kind:'report',item:report}))}>
              <td className="report-name">{trash?<strong>{report.name}</strong>:
                <button type="button" disabled={working} onClick={()=>onRun(report)}>{report.name}</button>}</td>
              <td className="report-folder">{folderLabels.get(report.folderId??'')??'Library root'}</td>
              <td><time dateTime={modified(report)}>{updated.format(new Date(modified(report)))}</time></td>
              <td><div className="report-actions">{trash?<>
              <button className="secondary-btn" disabled={working} onClick={()=>void restore(report)}>Restore</button>
              <button className="secondary-btn trash-delete" disabled={working} onClick={()=>{setDeleteError('');setDeleteTarget(report);}}>Delete permanently</button>
            </>:<>
              <button className="icon-button" title="Run dataset" aria-label={'Run '+report.name} disabled={working} onClick={()=>onRun(report)}><Icon name="play" size={15}/></button>
              <button className="icon-button" title="Edit dataset" aria-label={'Edit '+report.name} disabled={working} onClick={()=>void edit(report)}><Icon name="edit" size={16}/></button>
              <button className="icon-button" title="Schedule dataset" aria-label={'Schedule '+report.name} disabled={working} onClick={()=>setSchedule(report)}><Icon name="clock" size={16}/></button>
              <button className="icon-button" title="Manage dataset" aria-label={'Manage '+report.name} disabled={working} onClick={()=>setManage({kind:'report',report})}><Icon name="more" size={17}/></button>
            </>}</div></td></tr>)}</tbody>
          </table>
        </div>
        {!shown.length && <div className="reports-empty"><span className="empty-icon"><Icon name={searchTerm?'search':trash?'trash':'document'} size={24}/></span>
          <h3>{searchTerm?'No matching datasets':trash?'Trash is empty':current?'This folder is empty':'No saved datasets yet'}</h3>
          <p>{searchTerm?'Try another dataset name.':trash?'Datasets you delete appear here.':current?'Create a dataset here or move one into this folder.':'Create a dataset and save it to your library.'}</p>
          {searchTerm && <button className="text-action" onClick={()=>setSearch('')}>Clear search</button>}</div>}
        <div className="reports-count" role="status">{shown.length!==scoped.length
          ?`${shown.length.toLocaleString()} of ${scoped.length.toLocaleString()} datasets`
          :`${shown.length.toLocaleString()} ${shown.length===1?'dataset':'datasets'}`}</div>
      </section>}
    </div></div>
    </main>
    {manage && <LibraryDialog item={manage} paths={paths} library={library} close={()=>setManage(null)} done={changed}/>}
    {schedule && <ScheduleEditor report={schedule} store={schedules} close={()=>setSchedule(null)} onChange={changed}/>}
    {deleteTarget && <Modal title="Permanently delete dataset?" close={()=>{if(!working)setDeleteTarget(null);}} className="library-dialog">
      <p className="modal-note"><strong>{deleteTarget.name}</strong> will be removed from Trash. This cannot be undone.</p>
      {deleteError && <p className="alert" role="alert">{deleteError}</p>}
      <footer>
        <button type="button" className="secondary-btn" disabled={working} onClick={()=>setDeleteTarget(null)}>Cancel</button>
        <button type="button" className="danger-btn" disabled={working} onClick={()=>void deletePermanently()}>{working?'Deleting…':'Delete permanently'}</button>
      </footer>
    </Modal>}</div>;
}
