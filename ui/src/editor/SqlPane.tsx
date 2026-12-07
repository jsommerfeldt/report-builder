import React,{useEffect,useState} from 'react';
import {Definition,ReportClient,SqlToken} from '../client';
import {Icon} from '../shared/Icon';

export function useSqlPane({active,definition,hasOutput,previewSql}:{
  active:boolean; definition:Definition; hasOutput:boolean; previewSql:ReportClient['previewSql'];
}) {
  const supported=definition.version===3;
  const [result,setResult]=useState<{definition:Definition;tokens?:SqlToken[];error?:string}|null>(null);
  const [attempt,setAttempt]=useState(0);
  const [copyStatus,setCopyStatus]=useState<{tokens:SqlToken[];message:string}|null>(null);

  useEffect(()=>{
    setResult(null);
    if(!active || !supported || !hasOutput || !previewSql)return;
    const controller=new AbortController();
    const start=window.setTimeout(()=>{
      void previewSql(definition,controller.signal).then(result=>{
        if(!controller.signal.aborted)setResult({definition,tokens:result.tokens??[[result.sql,null]]});
      }).catch(reason=>{
        if(!controller.signal.aborted)setResult({definition,error:reason instanceof Error?reason.message:'Could not generate the SQL.'});
      });
    },180);
    return ()=>{window.clearTimeout(start);controller.abort();};
  },[active,definition,hasOutput,supported,previewSql,attempt]);

  const {tokens,error}=result?.definition===definition && active?result:{};
  const copyMessage=copyStatus && copyStatus.tokens===tokens?copyStatus.message:'';
  const footer=<div className="field-pane-actions single-action">
    <span className={copyMessage?'hint':'sr-only'} role="status">{copyMessage}</span>
    <button type="button" className="primary-btn" disabled={!tokens?.length} onClick={async()=>{
      if(!tokens?.length)return;
      try {
        await navigator.clipboard.writeText(tokens.map(([text])=>text).join(''));
        setCopyStatus({tokens,message:'Copied'});
      } catch {setCopyStatus({tokens,message:'Select the SQL to copy it manually.'});}
    }}><Icon name="clipboard" size={14}/>Copy</button>
  </div>;
  if(!supported)return {footer,content:<p className="hint">The CSV snapshot preview does not use SQL.</p>};
  if(!hasOutput)return {footer,content:<p className="hint">Add an output field to see its preview SQL.</p>};
  if(error)return {footer,content:<>
    <p className="alert" role="alert">{error}</p>
    <button type="button" className="secondary-btn" onClick={()=>{setResult(null);setAttempt(value=>value+1);}}>Try again</button>
  </>};
  if(!tokens?.length)return {footer,content:<p className="hint" role="status">Generating preview SQL…</p>};
  return {footer,content:
    <pre className="sql-code" tabIndex={0} aria-label="Generated preview SQL"><code>
      {tokens.map(([text,kind],index)=>kind?<span key={index} className={'sql-token-'+kind}>{text}</span>:text)}
    </code></pre>
  };
}
