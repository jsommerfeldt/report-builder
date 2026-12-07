import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Definition,Preview,ReportClient} from '../client';
import {definitionKey} from './draftReducer';

// Presentation changes and inactive filters can reuse a result. Its columns are reordered below.
function previewKey(d:Definition,outputIds:string[]) {
  return definitionKey({...d,fields:[...outputIds].sort(),
    groupBy:d.mode==='summary'?d.groupBy?.filter(id=>outputIds.includes(id)):undefined,columnNames:undefined,
    filters:d.filters?.filter(rule=>rule.enabled),aggregations:d.mode==='summary'?d.aggregations:undefined},true);
}

export function useDatasetPreview(client:Pick<ReportClient,'preview'>,definition:Definition,outputIds:string[],
  timeoutSeconds?:number) {
  const [result,setResult]=useState<{data:Preview;key:string}|null>(null);
  const [timer,setTimer]=useState<{startedAt:number;running:boolean}|null>(null);
  const [cancelled,setCancelled]=useState(false);
  const [failure,setFailure]=useState<{key:string;error:Error}|null>(null);
  const requestRef=useRef<AbortController|null>(null);
  const key=useMemo(()=>previewKey(definition,outputIds),[definition,outputIds]);
  const shown=outputIds.length>0 && result?.key===key?result:null;
  const compatible=outputIds.length>0 && result && result.data.fields.length===outputIds.length &&
    outputIds.every(id=>result.data.fields.includes(id))?result:null;
  const visible=shown??compatible;
  const data=useMemo(()=>{
    if(!visible)return null;
    const original=visible.data;
    const positions=outputIds.map(id=>original.fields.indexOf(id));
    return {...original,fields:outputIds,rows:original.rows.map(row=>positions.map(i=>i<0?null:row[i]))};
  },[visible,outputIds]);
  const error=failure?.key===key?failure.error:null;

  const abort=useCallback(()=>{
    requestRef.current?.abort();
    requestRef.current=null;
  },[]);
  useEffect(()=>abort,[abort]);

  function finish(){
    setTimer(current=>current && timeoutSeconds && timeoutSeconds>0?{...current,running:false}:null);
  }
  const dismissTimer=useCallback((startedAt:number)=>{
    setTimer(current=>current?.startedAt===startedAt && !current.running?null:current);
  },[]);

  async function run(){
    abort();
    const request=new AbortController();
    requestRef.current=request;
    setTimer({startedAt:performance.now(),running:true});
    setCancelled(false);
    setFailure(null);
    try {
      const response=await client.preview(definition,undefined,request.signal);
      if(!request.signal.aborted)setResult({data:response,key:previewKey(definition,response.fields)});
    } catch(e) {
      if(!request.signal.aborted)setFailure({key,error:e instanceof Error?e:new Error('The operation failed.')});
    } finally {
      if(requestRef.current===request){
        requestRef.current=null;
        finish();
      }
    }
  }
  function cancel(){
    abort();
    finish();
    setCancelled(true);
  }
  function reset(){
    abort();
    setTimer(null);
    setFailure(null);
    setCancelled(false);
    setResult(null);
  }
  return {data,shown,current:Boolean(shown && !error && !cancelled),busy:timer?.running===true,
    error,cancelled,timer,run,cancel,reset,dismissTimer};
}
