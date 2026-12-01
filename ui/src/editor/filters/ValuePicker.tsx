import React, {useEffect, useRef, useState} from 'react';
import {Field,fieldValueLabel,fieldValueSource,ValueLookup} from '../../client';
import {Icon} from '../../shared/Icon';

interface Props {
  field:Field; selected:string[]; change(values:string[]):void; lookup?:ValueLookup;
  multiple:boolean; caseSensitive?:boolean;
}
const collapsedValueLimit=5;
export function MatchCaseButton({enabled=false,change}:{enabled?:boolean;change(enabled:boolean):void}) {
  return <button type="button" className="secondary-btn match-case" aria-label="Match case"
    aria-pressed={enabled} title="Match case" onClick={()=>change(!enabled)}><span aria-hidden="true">Aa</span></button>;
}
export function ValuePicker({field,selected,change,lookup,multiple,caseSensitive}:Props) {
  const [query,setQuery]=useState('');
  const [offset,setOffset]=useState(0);
  const [options,setOptions]=useState<string[]>([]);
  const [hasMore,setHasMore]=useState(false);
  const [progress,setProgress]=useState('Searching…');
  const [failed,setFailed]=useState(false);
  const [retry,setRetry]=useState(0);
  const [pasteError,setPasteError]=useState('');
  const [showAllChosen,setShowAllChosen]=useState(false);
  const searchInput=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(!lookup)return;
    const controller=new AbortController();
    const signal=controller.signal;
    setProgress('Searching…');
    setFailed(false);
    const timer=window.setTimeout(()=>{
      lookup(field.id,query,offset,signal).then(page=>{
        if(signal.aborted)return;
        setOptions(prev=>offset===0?page.values:[...prev,...page.values]);
        setHasMore(page.hasMore??offset+page.values.length<(page.total??0));setProgress('');
      }).catch(e=>{if(!signal.aborted){setFailed(true);setProgress(e instanceof Error?e.message:'Could not load values.');}});
    },250);
    return ()=>{window.clearTimeout(timer);controller.abort();};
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
  function search(value:string) {setQuery(value);setOffset(0);setOptions([]);setHasMore(false);setPasteError('');}
  function pasteNumbers(e:React.ClipboardEvent<HTMLInputElement>) {
    const pasted=e.clipboardData.getData('text/plain').trim();
    if(!/[\t\r\n]/.test(pasted))return;
    e.preventDefault();
    const input=e.currentTarget;
    if(query && (input.selectionStart!==0 || input.selectionEnd!==query.length)){
      setPasteError('Add or clear the number you are typing before pasting a list.');
      return;
    }
    const values=new Set(selected);
    for(const cell of pasted.split(/[\t\r\n]+/)){
      const number=cell.trim();
      if(!number)continue;
      if(number.length>160 || !isNumericFilterValue(number)){
        setPasteError('Paste one plain number per cell, up to 160 characters each.');
        return;
      }
      values.add(number);
      if(values.size>256){setPasteError('Choose up to 256 values for this filter.');return;}
    }
    change([...values]);
    search('');
  }
  const custom=valid && !contains(selected,text) && !contains(options,text) && (!multiple || selected.length<256);
  const valuePrompt=lookup?'Search or enter':'Enter';
  const placeholder=field.measure?'Enter a number':valuePrompt+' '+(field.kind==='date'?'YYYY-MM-DD':
    field.kind==='datetime'?'YYYY-MM-DD HH:MM':'a value');
  const hasOverflow=selected.length>collapsedValueLimit;
  const shownChoices=hasOverflow && !showAllChosen?selected.slice(-collapsedValueLimit):selected;
  function removeChoice(button:HTMLButtonElement,value:string) {
    const neighbor=button.nextElementSibling??button.previousElementSibling;
    if(neighbor instanceof HTMLButtonElement)neighbor.focus();
    else searchInput.current?.focus();
    change(selected.filter(item=>item!==value));
  }
  return <>
    <div className="filter-value-search">
      <input ref={searchInput} id="filter-value-search" type={lookup?'search':'text'} inputMode={field.measure?'decimal':undefined}
        maxLength={160} value={query} placeholder={placeholder}
        title={field.measure && multiple?'Enter a number or paste spreadsheet cells.':undefined}
        aria-describedby={pasteError?'filter-paste-error':undefined} onPaste={field.measure && multiple?pasteNumbers:undefined}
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
    {pasteError && <p id="filter-paste-error" className="hint" role="alert">{pasteError}</p>}
    {hasOverflow && <button type="button" className="text-action picked-values-toggle" aria-expanded={showAllChosen}
      aria-controls="filter-chosen-values" onClick={event=>{
        event.currentTarget.focus({preventScroll:true});
        setShowAllChosen(open=>!open);
      }}>{showAllChosen?'Show fewer chosen values':'Show all chosen values'}</button>}
    {selected.length>0 && <div id="filter-chosen-values" className="picked-values" role="group" aria-label="Chosen values">
      {shownChoices.map(v=><button type="button" key={v}
      aria-label={'Remove value '+fieldValueLabel(field,v)} title={fieldValueSource(field,v)}
      onClick={event=>removeChoice(event.currentTarget,v)}>{fieldValueLabel(field,v)}<Icon name="close" size={11}/></button>)}</div>}
    {custom && <button className="text-action custom-value" type="button" onClick={()=>{choose(text);search('');}}>Use “{text}”</button>}
    {lookup && <div className="value-options" role="group" aria-label="Available values">{options.map(v=><label key={v}>
      <input type={multiple?'checkbox':'radio'} name={multiple?undefined:'filter-value-choice'} title={fieldValueSource(field,v)}
        checked={multiple?contains(selected,v):selected[0]===v}
        disabled={multiple && !contains(selected,v) && selected.length>=256} onChange={()=>choose(v)}/>{fieldValueLabel(field,v)}</label>)}
      {progress && <span role="status">{progress}</span>}
      {failed && <button type="button" className="text-action" onClick={()=>setRetry(retry+1)}>Retry</button>}
      {!progress && !options.length && <span>No matching values.</span>}
      {!progress && hasMore && <button type="button" className="text-action" onClick={()=>setOffset(options.length)}>Show more values</button>}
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
