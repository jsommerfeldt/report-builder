import React from 'react';
import {Order} from '../../client';

interface Props {
  id:string;
  label:string;
  included:boolean;
  setting?:Order;
  priorities:number[];
  sort(setting:Order):void;
}

export function FieldSortControls({id,label,included,setting,priorities,sort}:Props) {
  const enabled=!!setting && setting.enabled!==false;
  const direction=setting?.direction??'asc';
  const desc=direction==='desc';
  return <>
    <div className="field-setting field-sort-control">
      <button type="button" className="switch field-sort" role="switch" aria-checked={enabled} disabled={!included}
        aria-label={'Sort by '+label} title={enabled?'Exclude from row sorting':'Include in row sorting'}
        onClick={()=>sort({field:id,direction,enabled:!enabled})}><span/></button>
    </div>
    <div className="field-setting field-sort-control">
      <button type="button" className="field-direction" role="switch" aria-checked={desc} disabled={!included || !enabled}
        aria-label={'Descending order for '+label} title={desc?'Descending. Switch to ascending.':'Ascending. Switch to descending.'}
        onClick={()=>sort({field:id,direction:desc?'asc':'desc',enabled:true})}>{desc?'↓ Desc':'↑ Asc'}</button>
    </div>
    <div className="field-setting field-sort-control">
      <select className="field-priority" aria-label={'Sort priority for '+label} title="Priority 1 sorts first"
        disabled={!included || !enabled} value={enabled?setting?.priority:''}
        onChange={e=>sort({field:id,direction,enabled:true,priority:Number(e.target.value)})}>
        {enabled?priorities.map(n=><option key={n} value={n}>{n}</option>):<option value="">—</option>}
      </select>
    </div>
  </>;
}
