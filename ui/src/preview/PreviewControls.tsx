import React,{useState} from 'react';
import {DateRange,PreviewDate,RequestError} from '../client';
import {Icon} from '../shared/Icon';
import {Modal} from '../shared/Modal';

export function rangeLabel(range:DateRange) {
  const format=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  const day=(value:string)=>format.format(new Date(value+'T00:00:00Z'));
  return range.from===range.through?day(range.from):`${day(range.from)} – ${day(range.through)}`;
}

export function PreviewRangeDialog({date,range,change,close}:{date:PreviewDate;range:DateRange;
  change(range:DateRange):void;close():void}) {
  const [draft,setDraft]=useState(range);
  const valid=Boolean(draft.from && draft.through && Date.parse(draft.through)>=Date.parse(draft.from));
  return <Modal title="Preview date range" close={close}><form onSubmit={event=>{
    event.preventDefault();if(valid)change(draft);
  }}>
    <p className="modal-note">Choose which dates to read by {date.label}. A shorter range can help a slow preview finish.</p>
    <div className="preview-range-inputs">
      <label>From<input type="date" required autoFocus value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label>
      <label>Through<input type="date" required min={draft.from} value={draft.through} onChange={e=>setDraft({...draft,through:e.target.value})}/></label>
    </div>
    <footer><button type="button" className="secondary-btn" onClick={close}>Cancel</button>
      <button className="primary-btn" type="submit" disabled={!valid}>Apply range</button></footer>
  </form></Modal>;
}

export function PreviewRangeButton({date,range,open}:{date:PreviewDate;range:DateRange;open():void}) {
  return <button className="secondary-btn preview-range-button" type="button" onClick={open} title={date.label}>
    <Icon name="date" size={14}/><span>Preview range</span><strong>{rangeLabel(range)}</strong>
  </button>;
}

export function RunError({error,stale,retry,narrow,edit}:{error:Error;stale?:boolean;retry():void;narrow?:()=>void;edit?:()=>void}) {
  const fix=error instanceof RequestError && error.code==='model_changed' && edit;
  const shrink=error instanceof RequestError && error.action==='range' && narrow;
  return <div className="alert preview-alert" role="alert"><span>{error.message}{stale && ' Showing the last successful run.'}</span>
    <span className="preview-error-actions">
      {fix && <button type="button" className="text-action" onClick={edit}>Review dataset</button>}
      {shrink && <button type="button" className="text-action" onClick={narrow}>Narrow date range</button>}
      {!fix && <button type="button" className="text-action" onClick={retry}>Retry</button>}
    </span>
  </div>;
}

export function RunTime({ranAt,stale=false}:{ranAt:string;stale?:boolean}) {
  const local=new Date(ranAt);
  return <span className="muted preview-run-time">{stale?'Last successful run':'Last run'} <time dateTime={ranAt} title={local.toLocaleString()}>
    {local.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',second:'2-digit'})}</time></span>;
}
