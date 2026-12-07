import React,{useState} from 'react';
import {Catalog,objectPickerFields,ReportClient,SavedReport,sourceColumn} from '../client';

export function FieldRepair({catalog,report,client,onRepair,cancel}:{catalog:Catalog;report:SavedReport;client:ReportClient;
  onRepair(report:SavedReport):Promise<void>;cancel():void}) {
  const [replacements,setReplacements]=useState<Record<string,string>>({});
  const [formulaEdits,setFormulaEdits]=useState<Record<string,string|null>>({});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const affected=report.repair?.fields??[];
  const formulas=Object.entries(report.repair?.formulas??{});
  const fields=objectPickerFields(catalog.fields);
  const groups=Object.entries(catalog.entities).map(([id,label])=>({label,fields:fields.filter(field=>field.entity===id)}))
    .filter(group=>group.fields.length);
  async function submit(event:React.FormEvent) {
    event.preventDefault();setBusy(true);setError('');
    try{await onRepair(await client.repair(report,replacements,formulaEdits));}
    catch(e){setError(e instanceof Error?e.message:'The replacement could not be applied.');}
    finally{setBusy(false);}
  }
  if(!affected.length && !formulas.length)return <p className="alert" role="alert">{report.repair?.message}</p>;
  return <form className="panel field-repair" onSubmit={submit}>
    <h2>Review dataset fields</h2>
    <p className="muted">Choose a replacement for each changed or unavailable field. Review the dataset in the editor before saving.</p>
    {affected.map(id=>{
      const field=catalog.fields.find(field=>field.id===id);
      const label=report.definition.columnNames?.[id]??(field?sourceColumn(field,catalog.entities):id);
      return <label key={id} className="field-repair-row"><span>{label}</span>
        <select required value={replacements[id]??''} onChange={event=>setReplacements({...replacements,[id]:event.target.value})}>
          <option value="">Choose a replacement</option>
          {groups.map(group=><optgroup key={group.label} label={group.label}>{group.fields.map(candidate=><option key={candidate.id} value={candidate.id}>
            {candidate.label}{candidate.id===id?' (current mapping)':''}</option>)}</optgroup>)}
        </select>
      </label>;
    })}
    {formulas.map(([id,reason])=>{
      const formula=report.definition.measures?.[id];
      if(!formula || !('expression' in formula))return null;
      const removed=formulaEdits[id]===null;
      const expression=formulaEdits[id]??formula.expression;
      return <fieldset key={id}><legend>{formula.name}</legend>
        <p>{reason}</p>
        <label>Expression<textarea disabled={removed} value={expression} maxLength={2000}
          onChange={e=>setFormulaEdits({...formulaEdits,[id]:e.target.value})}/></label>
        <label><input type="checkbox" checked={removed}
          onChange={e=>setFormulaEdits({...formulaEdits,[id]:e.target.checked?null:formula.expression})}/> Remove this formula</label>
        {!removed && !(id in formulaEdits) && <button type="button" className="text-action"
          onClick={()=>setFormulaEdits({...formulaEdits,[id]:expression})}>Use this expression</button>}
      </fieldset>;
    })}
    {error && <p role="alert" className="alert">{error}</p>}
    <footer><button type="button" className="secondary-btn" onClick={cancel}>Back to Datasets</button>
      <button className="primary-btn" type="submit" disabled={busy || !affected.every(id=>replacements[id]) ||
        !formulas.every(([id])=>id in formulaEdits && (formulaEdits[id]===null || formulaEdits[id]?.trim()))}>Continue to editor</button></footer>
  </form>;
}
