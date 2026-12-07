import React from 'react';
import {Icon} from '../../shared/Icon';

export function DisplayFormatChoices<Format extends string>({formats,value,onChange,disabledReason}:{
  formats:Record<Format,string>; value:Format; onChange(format:Format):void; disabledReason?:string;
}) {
  return <fieldset className="measure-format" disabled={!!disabledReason}
    aria-describedby={disabledReason?'measure-format-hint':undefined}>
    <legend>Display as</legend>
    <div>{(Object.keys(formats) as Format[]).map(format=><label key={format}>
      <input className="sr-only" type="radio" name="measure-format" value={format} checked={value===format}
        onChange={()=>onChange(format)}/>
      {formats[format]}
      {value===format && <Icon name="check" size={12}/>}
    </label>)}</div>
    {disabledReason && <p className="hint" id="measure-format-hint">{disabledReason}</p>}
  </fieldset>;
}
