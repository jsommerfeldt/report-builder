import React from 'react';
import {RequestError} from '../client';

export function RunError({error,stale,retry,edit}:{error:Error;stale?:boolean;retry():void;edit?:()=>void}) {
  const fix=error instanceof RequestError && error.code==='model_changed' && edit;
  return <div className="alert preview-alert" role="alert"><span>{error.message}{stale && ' Showing the last successful run.'}</span>
    <span className="preview-error-actions">
      {fix && <button type="button" className="text-action" onClick={edit}>Review dataset</button>}
      {!fix && <button type="button" className="text-action" onClick={retry}>Retry</button>}
    </span>
  </div>;
}

export function RunTime({ranAt,stale=false}:{ranAt:string;stale?:boolean}) {
  const local=new Date(ranAt);
  return <span className="muted preview-run-time">{stale?'Last successful run':'Last run'} <time dateTime={ranAt} title={local.toLocaleString()}>
    {local.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'})}</time></span>;
}
