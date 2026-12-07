import React,{useEffect,useRef,useState} from 'react';
import {Catalog,CatalogLoader,datasetFields,fieldValueSource,LibraryClient,Preview,ReportClient,RequestError,resultLabel,SavedInfo,SavedReport,sourceColumn} from '../client';
import {ReportBuilder} from '../editor/ReportBuilder';
import {BuilderHelpHost} from '../editor/help/BuilderHelp';
import {MembershipTotal,numericResult,resultCell} from '../preview/PreviewPane';
import {Icon} from '../shared/Icon';
import {ReportLibrary} from '../library/ReportLibrary';
import {WorkspaceBar} from './WorkspaceBar';
import {ScheduleDraftStore} from '../library/scheduleDrafts';
import {Modal} from '../shared/Modal';
import {RunError,RunTime} from '../preview/PreviewControls';
import {FieldRepair} from './FieldRepair';
import {liveFactModels} from '../editor/factModels';

type View={page:'reports'}|{page:'edit';modelId:string;report?:SavedReport}|{page:'run';report:SavedInfo};
interface Props {catalog?:Catalog;loadCatalog?:CatalogLoader;client:ReportClient;library:LibraryClient;schedules:ScheduleDraftStore}
export function ReportWorkspace(props:Props) {
  return <BuilderHelpHost><WorkspaceViews {...props}/></BuilderHelpHost>;
}
function WorkspaceViews({catalog:initialCatalog,loadCatalog,client,library,schedules}:Props) {
  const [view,setView]=useState<View>({page:'reports'});
  const [location,setLocation]=useState('all');
  const [chooseModel,setChooseModel]=useState(false);
  const [catalog,setCatalog]=useState(initialCatalog);
  const [catalogError,setCatalogError]=useState('');
  const [retry,setRetry]=useState(0);
  const onReports=()=>setView({page:'reports'});
  const onEdit=(report:SavedReport)=>setView({page:'edit',modelId:report.definition.source,report});
  useEffect(()=>{window.scrollTo(0,0);},[view]);
  useEffect(()=>{
    if(initialCatalog || !loadCatalog)return;
    let current=true;
    setCatalogError('');
    loadCatalog().then(model=>{if(current)setCatalog(model);}).catch(e=>{
      if(current)setCatalogError(e instanceof Error?e.message:'The published data models could not be opened.');
    });
    return ()=>{current=false;};
  },[initialCatalog,loadCatalog,retry]);
  if(view.page==='edit')return <EditDataset catalog={catalog} loadCatalog={loadCatalog} client={client}
    modelId={view.modelId} report={view.report} folderId={['all','trash','folders'].includes(location)?null:location} onReports={onReports}/>;
  if(view.page==='run')return <ReportResults report={view.report} catalog={catalog} loadCatalog={loadCatalog} client={client}
    library={library} onReports={onReports} onEdit={onEdit}/>;
  const models=catalog?.models??[];
  function start(modelId:string) {
    setChooseModel(false);
    setView({page:'edit',modelId});
  }
  return <>
    <ReportLibrary location={location} navigate={setLocation} library={library} schedules={schedules} client={client}
      catalogError={catalogError} retryCatalog={()=>setRetry(n=>n+1)}
      onNew={catalog?()=>models.length>1 && !liveFactModels(catalog).length?setChooseModel(true):start(catalog.starter.source):undefined}
      onEdit={onEdit} onRun={report=>setView({page:'run',report})}/>
    {chooseModel && <Modal title="Choose a data model" close={()=>setChooseModel(false)}>
      <div className="model-options">{models.map(model=><button type="button" className="secondary-btn"
        key={model.id} onClick={()=>start(model.id)}><Icon name="schema" size={16}/>{model.label}</button>)}</div>
    </Modal>}
  </>;
}

export function EditDataset({catalog,loadCatalog,client,modelId,report,folderId,onReports}:{
  catalog?:Catalog;loadCatalog?:CatalogLoader;client:ReportClient;modelId:string;report?:SavedReport;
  folderId:string|null;onReports():void;
}) {
  const [editor,setEditor]=useState<{catalog:Catalog;report?:SavedReport;facts?:Catalog[]}|null>(()=>loadCatalog || !catalog?null:{catalog,report});
  const active=editor?.catalog;
  const editing=editor?.report;
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!loadCatalog)return;
    let current=true;
    setError('');
    loadCatalog(modelId).then(async model=>{
      const models=liveFactModels(model);
      const facts=models.length?await Promise.all(models.map(id=>id===modelId?model:loadCatalog(id))):undefined;
      let next=report;
      if(report && !report.repair && report.definition.catalogRevision && report.definition.catalogRevision!==model.revision){
        next=await client.open(report.id);
        if(!next.repair && next.definition.catalogRevision!==model.revision)throw new Error('The data model changed while this dataset was opening. Retry to load the current model.');
      }
      if(current)setEditor({catalog:model,report:next,facts});
    }).catch(e=>{
      if(current)setError(e instanceof Error?e.message:'The published data model could not be opened.');
    });
    return ()=>{current=false;};
  },[client,loadCatalog,modelId,report,retry]);
  async function applyRepair(next:SavedReport) {
    const current=loadCatalog && next.definition.catalogRevision!==active?.revision?await loadCatalog(modelId):active;
    if(!current || next.definition.catalogRevision!==current.revision)throw new Error('The data model changed during this review. Reopen the dataset to try again.');
    setEditor({catalog:current,report:{...next,repairPending:true},
      facts:editor?.facts?.map(fact=>fact.id===current.id?current:fact)});
  }
  if(active && !editing?.repair)return <ReportBuilder catalog={active} facts={editor.facts} client={client} initialReport={editing} folderId={folderId} onReports={onReports}/>;
  return <><WorkspaceBar sourceLabel={active?.sourceLabel} onReports={onReports}/><main className="run-main">
    {report && <h1>{report.name}</h1>}
    {active && editing?.repair?<FieldRepair catalog={active} report={editing} client={client}
      onRepair={applyRepair} cancel={onReports}/>:
      error?<div role="alert" className="alert">{report?.repair?.message??error} <button className="text-action" onClick={()=>setRetry(n=>n+1)}>Retry</button></div>:
        <p role="status" className="muted">Loading data model…</p>}
  </main></>;
}

function ReportResults({report,catalog,loadCatalog,client,library,onReports,onEdit}:{
  report:SavedInfo;catalog?:Catalog;loadCatalog?:CatalogLoader;client:ReportClient;library:LibraryClient;
  onReports():void;onEdit(report:SavedReport):void;
}) {
  const [activeCatalog,setActiveCatalog]=useState(catalog);
  const [saved,setSaved]=useState<SavedReport|null>(null);
  const [run,setRun]=useState<{offset:number;exactTotal?:boolean}|null>(null);
  const [page,setPage]=useState<{offset:number;result:Preview}|null>(null);
  const [busy,setBusy]=useState(true);
  const [cancelled,setCancelled]=useState(false);
  const [error,setError]=useState<Error|null>(null);
  const [retry,setRetry]=useState(0);
  const title=useRef<HTMLHeadingElement>(null);
  const runRequest=useRef<AbortController|null>(null);
  useEffect(()=>{title.current?.focus();},[]);
  useEffect(()=>{
    let active=true;
    setBusy(true);setError(null);
    client.open(report.id).then(async record=>{
      if(!active)return;
      setSaved(record);
      if(record.repair)throw new RequestError(409,record.repair.message,undefined,undefined,'model_changed');
      const model=record.definition.source;
      const current=loadCatalog?await loadCatalog(model):catalog;
      if(!active)return;
      setActiveCatalog(current);
      setRun({offset:0});
    }).catch(e=>{if(active){setBusy(false);setError(e instanceof Error?e:new Error('The dataset could not be opened.'));}});
    return ()=>{active=false;};
  },[report,client,catalog,loadCatalog,retry]);
  useEffect(()=>{
    if(!run)return;
    const request=new AbortController();
    runRequest.current=request;
    setBusy(true);setError(null);setCancelled(false);
    library.results(report,run.offset,{exactTotal:run.exactTotal},request.signal).then(result=>{
      if(request.signal.aborted)return;
      if(result.catalogRevision && result.catalogRevision!==activeCatalog?.revision)
        throw new RequestError(409,'The data model was refreshed. Reopen the saved dataset.',undefined,undefined,'model_changed');
      setPage({offset:run.offset,result});
    }).catch(e=>{if(!request.signal.aborted)setError(e instanceof Error?e:new Error('The dataset could not be run.'));})
    .finally(()=>{if(runRequest.current===request){runRequest.current=null;setBusy(false);}});
    return ()=>{if(runRequest.current===request)runRequest.current=null;request.abort();};
  },[report,library,run,activeCatalog]);
  function cancelRun() {
    runRequest.current?.abort();
    runRequest.current=null;
    setBusy(false);setCancelled(true);
  }
  const data=page?.result;
  const offset=page?.offset??0;
  const nextPage=(offset:number)=>setRun({offset});
  const entities=activeCatalog?.entities??{};
  const available=datasetFields(activeCatalog?.fields??[],data?.measures);
  const fields=data?.fields.map(id=>available.find(field=>field.id===id)!)??[];
  return <div><WorkspaceBar sourceLabel={activeCatalog?.sourceLabel} onReports={onReports}/><main className="run-main">
    <div className="doc-status"><Icon name="grid" size={15}/>Dataset results</div>
    <h1 ref={title} tabIndex={-1}>{report.name}</h1>
    <div className="saved-result-actions">
      {data?.ranAt && <RunTime ranAt={data.ranAt} stale={!!error || busy || cancelled}/>}
      {busy && run && <button type="button" className="secondary-btn preview-cancel" onClick={cancelRun}>Cancel run</button>}
    </div>
    {error && <RunError error={error} stale={!!data}
      retry={()=>run?setRun({...run}):setRetry(n=>n+1)}
      edit={saved?()=>onEdit(saved):undefined}/>}
    {busy && <p role="status" className="muted">Running saved dataset…</p>}
    {cancelled && run && <div className="saved-result-actions"><span role="status" className="muted">
      Dataset run canceled.{data && ' Showing the last successful run.'}</span>
      <button type="button" className="text-action" onClick={()=>setRun({...run})}>Run again</button>
    </div>}
    {data && <section className="panel results-panel" aria-label="Dataset results">
        <div className="results-bar"><div className="pages"><strong>{data.total===undefined?`${data.rows.length.toLocaleString()} rows shown`:
          `${data.total.toLocaleString()} ${data.total===1?'result':'results'}`}</strong>
          {data.total===undefined && <button type="button" className="text-action" disabled={busy || !!error}
            onClick={()=>setRun({offset,exactTotal:true})}>Count results</button>}</div>
          {(offset>0 || data.rows.length>0) && <div className="pages">{data.rows.length>0 && <span role="status">
            {(offset+1).toLocaleString()}–{(offset+data.rows.length).toLocaleString()}{data.total!==undefined && ` of ${data.total.toLocaleString()}`}</span>}
            <button className="icon-button" aria-label="Previous page" disabled={busy || !!error || offset===0} onClick={()=>nextPage(Math.max(0,offset-data.limit))}><Icon name="back" size={16}/></button>
            <button className="icon-button" aria-label="Next page" disabled={busy || !!error || !(data.hasMore??offset+data.rows.length<(data.total??0))}
              onClick={()=>nextPage(offset+data.limit)}><Icon name="arrow" size={16}/></button></div>}</div>
        <div className="table-scroll" tabIndex={0} aria-label="Results table"><table><thead><tr>{fields.map(f=><th scope="col" key={f.id}
          title={sourceColumn(f,entities)} className={numericResult(f,data.aggregations?.[f.id])?'numeric':''}>
          {resultLabel(f,data.aggregations?.[f.id],data.columnNames?.[f.id])}</th>)}</tr></thead>
          <tbody>{data.rows.map((values,i)=><tr key={offset+i}>{values.map((v,j)=><td key={fields[j].id} title={fieldValueSource(fields[j],v)}
            className={numericResult(fields[j],data.aggregations?.[fields[j].id])?'numeric':''}>{resultCell(v,fields[j],data.aggregations?.[fields[j].id])}</td>)}</tr>)}
            {!data.rows.length && <tr><td colSpan={fields.length}>{offset?'No rows on this page.':'No rows match the saved filters.'}</td></tr>}</tbody>
          {data.grandTotal && <MembershipTotal values={data.grandTotal} fields={fields} aggregations={data.aggregations}/>}
        </table></div>
      </section>}
  </main></div>;
}
