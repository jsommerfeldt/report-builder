import React, {useEffect, useState} from 'react';
import {Field,fieldValueLabel,fieldValueSource,ReportClient} from './client';
import {Icon} from './Icon';

interface Props {
  field:Field; selected:string[]; change(values:string[]):void; lookup?:ReportClient['values'];
  multiple:boolean; caseSensitive?:boolean;
}
export function MatchCaseButton({enabled=false,change}:{enabled?:boolean;change(enabled:boolean):void}) {
  return <button type="button" className="secondary-btn match-case" aria-label="Match case"
    aria-pressed={enabled} title="Match case" onClick={()=>change(!enabled)}><span aria-hidden="true">Aa</span></button>;
}
export function ValuePicker({field,selected,change,lookup,multiple,caseSensitive}:Props) {
  const [query,setQuery]=useState('');
  const [offset,setOffset]=useState(0);
  const [options,setOptions]=useState<string[]>([]);
  const [total,setTotal]=useState(0);
  const [progress,setProgress]=useState('Searching…');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!lookup)return;
    let current=true;
    setProgress('Searching…');
    const timer=window.setTimeout(()=>{
      lookup(field.id,query,offset).then(page=>{
        if(!current)return;
        setOptions(prev=>offset===0?page.values:[...prev,...page.values]);
        setTotal(page.total);setProgress('');
      }).catch(()=>{if(current)setProgress('Could not load values.');});
    },100);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[field.id,query,offset,lookup,retry]);
  const text=query.trim();
  const same=(a:string,b:string)=>caseSensitive?a===b:a.toLowerCase()===b.toLowerCase();
  const contains=(list:string[],v:string)=>list.some(x=>same(x,v));
  const valid=validValue(field,text);
  function choose(v:string) {
    if(!multiple){change([v]);return;}
    if(contains(selected,v))change(selected.filter(x=>!same(x,v)));
    else if(selected.length<256)change([...selected,v]);
  }
  function search(value:string) {setQuery(value);setOffset(0);setOptions([]);setTotal(0);}
  const custom=valid && !contains(selected,text) && !contains(options,text) && (!multiple || selected.length<256);
  const placeholder=field.measure?'Enter a number':field.kind==='date'?'Search or enter YYYY-MM-DD':
    field.kind==='datetime'?'Search or enter YYYY-MM-DD HH:MM':'Search or enter a value';
  return <>
    <div className="filter-value-search">
      <input id="filter-value-search" type={field.measure?'text':'search'} inputMode={field.measure?'decimal':undefined}
        maxLength={160} value={query} placeholder={placeholder}
        onChange={e=>search(e.target.value)} onKeyDown={e=>{
          if(e.key!=='Enter' || e.nativeEvent.isComposing)return;
          e.preventDefault();
          const matched=options.find(v=>v===text)??options.find(v=>same(v,text)||same(fieldValueLabel(field,v),text));
          if(custom || (matched && !contains(selected,matched) && (!multiple || selected.length<256))){
            choose(matched??text);
            search('');
          }
        }}/>
    </div>
    {selected.length>0 && <div className="picked-values" aria-label="Chosen values">{selected.map(v=><button type="button" key={v}
      aria-label={'Remove value '+fieldValueLabel(field,v)} title={fieldValueSource(field,v)}
      onClick={()=>change(selected.filter(x=>x!==v))}>{fieldValueLabel(field,v)}<Icon name="close" size={11}/></button>)}</div>}
    {custom && <button className="text-action custom-value" type="button" onClick={()=>{choose(text);search('');}}>Use “{text}”</button>}
    {lookup && <div className="value-options" role="group" aria-label="Available values">{options.map(v=><label key={v}>
      <input type={multiple?'checkbox':'radio'} name={multiple?undefined:'filter-value-choice'} title={fieldValueSource(field,v)}
        checked={multiple?contains(selected,v):selected[0]===v}
        disabled={multiple && !contains(selected,v) && selected.length>=256} onChange={()=>choose(v)}/>{fieldValueLabel(field,v)}</label>)}
      {progress && <span role="status">{progress}</span>}
      {progress==='Could not load values.' && <button type="button" className="text-action" onClick={()=>setRetry(retry+1)}>Retry</button>}
      {!progress && !options.length && <span>No matching values.</span>}
      {!progress && options.length<total && <button type="button" className="text-action" onClick={()=>setOffset(options.length)}>Show more values</button>}
    </div>}
  </>;
}

export function isNumericFilterValue(value:string) {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim());
}

function validValue(field:Field,value:string) {
  if(field.measure)return isNumericFilterValue(value);
  if(field.kind==='text')return Boolean(value);
  const day=value.slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000') || !Number.isFinite(Date.parse(day))
      || new Date(day).toISOString().slice(0,10)!==day)return false;
  return field.kind==='date'?value===day:
    /^\d{4}-\d{2}-\d{2}[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/.test(value);
}
