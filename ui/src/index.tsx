import React from 'react';
import ReactDOM from 'react-dom';
import {loadCatalog,pilotClient,pilotLibrary,request,RequestError} from './client';
import {ReportWorkspace} from './workspace/ReportWorkspace';
import {SchemaViewer} from './data-model/SchemaViewer';
import {WorkspaceBar,WorkspaceSource} from './workspace/WorkspaceBar';
import {browserScheduleDrafts} from './library/scheduleDrafts';
import './theme.css';
import './editor/builder.css';
import './workspace/workspace.css';

const root=document.getElementById('root');
async function start() {
  const token = new URLSearchParams(location.hash.slice(1)).get('unlock');
  if (location.hash) history.replaceState(null,'',location.pathname+location.search);
  try {
    if (token) await request('session','POST',{token});
    const params=new URLSearchParams(location.search);
    if(params.get('view')==='schema'){
      const catalog=await loadCatalog(params.get('model')??undefined);
      document.title='Schema viewer · '+(catalog.label??'Sales')+' workspace';
      ReactDOM.render(<div className="schema-page">
        <WorkspaceBar sourceLabel={catalog.sourceLabel}/>
        <main><SchemaViewer title="Schema viewer" catalog={catalog}/></main>
      </div>,root);
    }else{
      const {sourceLabel}=await request<{sourceLabel:string}>('workspace');
      ReactDOM.render(<WorkspaceSource.Provider value={sourceLabel}>
        <ReportWorkspace loadCatalog={loadCatalog} client={pilotClient} library={pilotLibrary} schedules={browserScheduleDrafts}/>
      </WorkspaceSource.Provider>,root);
    }
  } catch(e) {
    const locked=e instanceof RequestError && (e.status===401 || e.status===403);
    ReactDOM.render(<main className="gate"><img src="/assets/mark.svg" alt="" width="48" height="48"/>
      <h1>{locked ? 'Open your private workspace' : 'Workspace unavailable'}</h1>
      <p>{locked?'Use the Windows pilot launcher to open an authorized browser tab.':
        e instanceof RequestError && [409,503].includes(e.status)?e.message:
        'Check that the local pilot is running, then reload this page.'}</p></main>,root);
  }
}
void start();
