import React,{useEffect,useState} from 'react';
import ReactDOM from 'react-dom';
import {apiTransport,Catalog,createReportClient,SavedInfo,SavedReport} from './client';
import {BuilderHelpHost} from './editor/help/BuilderHelp';
import {EditDataset} from './workspace/ReportWorkspace';
import {WorkspaceBar,WorkspaceLogo,WorkspaceSource} from './workspace/WorkspaceBar';
import './theme.css';
import './editor/builder.css';
import './workspace/workspace.css';

const root=document.getElementById('root')!;
const send=apiTransport(root.dataset.api+'/',root.dataset.csrf);
const loadSales=()=>send<Catalog>('catalog?model=sales');
const client=createReportClient(send);
client.canSave=root.dataset.write==='1';
if(root.dataset.publish==='1'){
  client.publish=report=>send('reports/'+report.id+'/publish','POST',{revision:report.revision});
}

function SharedSalesWorkspace(){
  const [catalog,setCatalog]=useState<Catalog|null>(null);
  const [reports,setReports]=useState<SavedInfo[]>([]);
  const [editor,setEditor]=useState<{report?:SavedReport}|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let active=true;
    setLoading(true);setError('');
    Promise.all([loadSales(),client.list()]).then(([model,items])=>{
      if(active){setCatalog(model);setReports(items);}
    }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[refresh]);
  function library(){setEditor(null);setRefresh(n=>n+1);}
  async function open(id:string){
    setLoading(true);setError('');
    try{
      setEditor({report:await client.open(id)});
    }catch(e){setError(e instanceof Error?e.message:'The draft could not be opened.');}
    finally{setLoading(false);}
  }
  if(catalog && editor)return <EditDataset catalog={catalog} loadCatalog={loadSales} client={client}
    modelId="sales" report={editor.report} folderId={null} onReports={library}/>;
  return <><WorkspaceBar/><main className="run-main">
    <h1>My Sales datasets</h1>
    <div className="saved-result-actions">
      <button className="primary-btn" disabled={loading || !catalog} onClick={()=>setEditor({})}>New dataset</button>
      <a href="../">Back to Superset</a>
    </div>
    {error && <p role="alert" className="alert">{error} <button className="text-action" onClick={library}>Retry</button></p>}
    {loading?<p role="status">Loading datasets…</p>:reports.length?
      <ul>{reports.map(report=><li key={report.id}><button className="text-action" disabled={loading}
        onClick={()=>void open(report.id)}>{report.name}</button></li>)}</ul>:
      !error && <p>No saved datasets yet.</p>}
  </main></>;
}

ReactDOM.render(<WorkspaceLogo.Provider value={root.dataset.logo!}><WorkspaceSource.Provider value="Superset · Sales">
  <BuilderHelpHost><SharedSalesWorkspace/></BuilderHelpHost>
</WorkspaceSource.Provider></WorkspaceLogo.Provider>,root);
