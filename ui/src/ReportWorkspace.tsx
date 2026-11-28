import React,{useEffect,useRef,useState} from 'react';
import {Catalog,CatalogLoader,datasetFields,fieldValueSource,LibraryClient,Preview,ReportClient,resultLabel,SavedInfo,SavedReport,sourceColumn} from './client';
import {ReportBuilder} from './ReportBuilder';
import {MembershipTotal,numericResult,resultCell} from './PreviewPane';
import {Icon} from './Icon';
import {ReportLibrary} from './ReportLibrary';
import {WorkspaceBar} from './WorkspaceBar';
import {ScheduleDraftStore} from './scheduleDrafts';
import {Modal} from './Modal';

type View={page:'reports'}|{page:'edit';modelId:string;report?:SavedReport}|{page:'run';report:SavedInfo};
interface Props {catalog:Catalog;loadCatalog?:CatalogLoader;client:ReportClient;library:LibraryClient;schedules:ScheduleDraftStore}
export function ReportWorkspace({catalog,loadCatalog,client,library,schedules}:Props) {
  const [view,setView]=useState<View>({page:'reports'});
  const [location,setLocation]=useState('all');
  const [chooseModel,setChooseModel]=useState(false);
  const onReports=()=>setView({page:'reports'});
  useEffect(()=>{window.scrollTo(0,0);},[view]);
  if(view.page==='edit')return <EditDataset catalog={catalog} loadCatalog={loadCatalog} client={client}
    modelId={view.modelId} report={view.report} folderId={['all','trash','folders'].includes(location)?null:location} onReports={onReports}/>;
  if(view.page==='run')return <ReportResults report={view.report} catalog={catalog} loadCatalog={loadCatalog} library={library} onReports={onReports}/>;
  const models=catalog.models??[];
  function start(modelId:string) {
    setChooseModel(false);
    setView({page:'edit',modelId});
  }
  return <>
    <ReportLibrary location={location} navigate={setLocation} library={library} schedules={schedules} client={client}
      onNew={()=>models.length>1?setChooseModel(true):start(catalog.starter.source)}
      onEdit={report=>setView({page:'edit',modelId:report.definition.source,report})} onRun={report=>setView({page:'run',report})}/>
    {chooseModel && <Modal title="Choose a data model" close={()=>setChooseModel(false)}>
      <div className="model-options">{models.map(model=><button type="button" className="secondary-btn"
        key={model.id} onClick={()=>start(model.id)}><Icon name="schema" size={16}/>{model.label}</button>)}</div>
    </Modal>}
  </>;
}

function EditDataset({catalog,loadCatalog,client,modelId,report,folderId,onReports}:{
  catalog:Catalog;loadCatalog?:CatalogLoader;client:ReportClient;modelId:string;report?:SavedReport;
  folderId:string|null;onReports():void;
}) {
  const [active,setActive]=useState(loadCatalog && catalog.models?null:catalog);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!loadCatalog || !catalog.models)return;
    let current=true;
    loadCatalog(modelId).then(model=>{
      if(report?.definition.catalogRevision && report.definition.catalogRevision!==model.revision)
        throw new Error('The model was refreshed. Open the dataset again to use the current fields.');
      if(current)setActive(model);
    }).catch(e=>{if(current)setError(e instanceof Error?e.message:'The data model could not be opened.');});
    return ()=>{current=false;};
  },[loadCatalog,catalog,modelId,report]);
  if(active)return <ReportBuilder catalog={active} client={client} initialReport={report} folderId={folderId} onReports={onReports}/>;
  return <><WorkspaceBar onReports={onReports}/><main className="run-main">{error?
    <p role="alert" className="alert">{error}</p>:<p role="status" className="muted">Loading data model…</p>}</main></>;
}

function ReportResults({report,catalog,loadCatalog,library,onReports}:{
  report:SavedInfo;catalog:Catalog;loadCatalog?:CatalogLoader;library:LibraryClient;onReports():void;
}) {
  const [offset,setOffset]=useState(0);
  const [retry,setRetry]=useState(0);
  const [page,setPage]=useState<{offset:number;result:Preview;catalog:Catalog}|null>(null);
  const data=page?.offset===offset?page.result:null;
  const activeCatalog=page?.catalog??catalog;
  const [error,setError]=useState('');
  const title=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{title.current?.focus();},[]);
  useEffect(()=>{
    let active=true;
    setPage(null);setError('');
    library.results(report,offset).then(async result=>{
      const current=loadCatalog && result.modelId &&
        (result.modelId!==catalog.id || result.catalogRevision!==catalog.revision)?await loadCatalog(result.modelId):catalog;
      if(result.catalogRevision && result.catalogRevision!==current.revision)
        throw new Error('The data model was refreshed. Run the dataset again.');
      if(active)setPage({offset,result,catalog:current});
    }).catch(e=>{if(active)setError(e instanceof Error?e.message:'The dataset could not be run.');});
    return ()=>{active=false;};
  },[report,library,offset,retry,catalog,loadCatalog]);
  const available=datasetFields(activeCatalog.fields,data?.measures);
  const fields=data?.fields.map(id=>available.find(field=>field.id===id)!)??[];
  return <div><WorkspaceBar onReports={onReports}/><main className="run-main">
    <div className="doc-status"><Icon name="grid" size={15}/>Dataset results</div>
    <h1 ref={title} tabIndex={-1}>{report.name}</h1>
    {error?<div role="alert" className="alert">{error} <button className="text-action" onClick={()=>setRetry(n=>n+1)}>Try again</button></div>:
      !data?<p role="status" className="muted">Running saved dataset…</p>:<section className="panel results-panel" aria-label="Dataset results">
        <div className="results-bar"><strong>{data.total.toLocaleString()} {data.total===1?'result':'results'}</strong>
          {data.total>0 && <div className="pages"><span role="status">{(offset+1).toLocaleString()}–{(offset+data.rows.length).toLocaleString()} of {data.total.toLocaleString()}</span>
            <button className="icon-button" aria-label="Previous page" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-data.limit))}><Icon name="back" size={16}/></button>
            <button className="icon-button" aria-label="Next page" disabled={offset+data.rows.length>=data.total} onClick={()=>setOffset(offset+data.limit)}><Icon name="arrow" size={16}/></button></div>}</div>
        <div className="table-scroll" tabIndex={0} aria-label="Results table"><table><thead><tr>{fields.map(f=><th scope="col" key={f.id}
          title={sourceColumn(f,activeCatalog.entities)} className={numericResult(f,data.aggregations?.[f.id])?'numeric':''}>
          {resultLabel(f,data.aggregations?.[f.id],data.columnNames?.[f.id])}</th>)}</tr></thead>
          <tbody>{data.rows.map((values,i)=><tr key={offset+i}>{values.map((v,j)=><td key={fields[j].id} title={fieldValueSource(fields[j],v)}
            className={numericResult(fields[j],data.aggregations?.[fields[j].id])?'numeric':''}>{resultCell(v,fields[j],data.aggregations?.[fields[j].id])}</td>)}</tr>)}
            {!data.rows.length && <tr><td colSpan={fields.length}>No rows match the saved filters.</td></tr>}</tbody>
          {data.grandTotal && <MembershipTotal values={data.grandTotal} fields={fields} aggregations={data.aggregations}/>}
        </table></div>
      </section>}
  </main></div>;
}
