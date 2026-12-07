import React,{createContext,useContext} from 'react';
import {Icon} from '../shared/Icon';

export const WorkspaceSource=createContext('CSV snapshot');
export const WorkspaceLogo=createContext('/assets/superset-logo-horiz.png');

export function WorkspaceBar({onReports,sourceLabel}:{onReports?():void;sourceLabel?:string}) {
  const fallback=useContext(WorkspaceSource);
  const source=sourceLabel??fallback;
  const logo=<img src={useContext(WorkspaceLogo)} width="300" height="52" alt="Apache Superset"/>;
  return <header className="appbar workspace-bar">
    {onReports?<button type="button" className="brand" aria-label="Apache Superset logo, go to Datasets" onClick={onReports}>{logo}</button>:
      <div className="brand">{logo}</div>}
    {onReports && <nav aria-label="Workspace">
      <button type="button" aria-current="page" data-help-topic="datasets" onClick={onReports}>Datasets</button>
    </nav>}
    <span className="local-mark" data-live={source.startsWith('Live ')}>
      <Icon name={source.startsWith('Live ')?'schema':'document'} size={14}/><span>{source}</span></span>
  </header>;
}
