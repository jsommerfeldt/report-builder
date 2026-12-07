import React, {useLayoutEffect,useRef} from 'react';
import {Catalog,ColumnNames,Definition,Field,fieldValueLabel,FilterOp,Mode,RelativePeriod,ReportFilter,resultLabel,sourceColumn,ValueLookup} from '../../client';
import {Icon} from '../../shared/Icon';
import {EditableColumnName} from '../../shared/EditableColumnName';
import {isNumericFilterValue,MatchCaseButton,ValuePicker} from './ValuePicker';
import {Destination,DropField,useFieldDrag} from '../useFieldDrag';

const labels:Record<FilterOp,string> = {
  in:'is',neq:'is not',contains:'contains',not_contains:'does not contain',starts_with:'starts with',ends_with:'ends with',
  gt:'greater than',gte:'greater than or equal to',lt:'less than',lte:'less than or equal to',blank:'is blank',relative:'relative to now',
};
const scopes=['input','output'] as const;
const scopeLabels={input:'Input rows',output:'Output rows'};
const scopeHints={
  input:'Filter individual source rows before calculating results.',
  output:'Filter result rows using the values shown in Preview Dataset.',
};
const defaultPeriod:RelativePeriod={direction:'last',amount:7,unit:'days'};
export function newFilterRule(field:Field):ReportFilter {
  return {field:field.id,enabled:true,op:'in',value:[],...(field.entity==='measure'?{scope:'output' as const}:{})};
}
function temporal(field:Field) {return field.kind==='date' || field.kind==='datetime';}
function label(op:FilterOp, field:Field) {
  if(temporal(field)){
    if(op==='gt')return 'after';
    if(op==='gte')return 'on or after';
    if(op==='lt')return 'before';
    if(op==='lte')return 'on or before';
  }
  return labels[op];
}
function conditionGroups(field:Field):[string,FilterOp[]][] {
  const groups:[string,FilterOp[]][]=[['Match values',['in','neq','blank']]];
  if(field.kind==='text')groups.push(['Text patterns',textPatterns]);
  else if(temporal(field))groups.push(['Date range',['lt','lte','gt','gte','relative']]);
  else groups.push(['Compare numbers',['gt','gte','lt','lte']]);
  return groups;
}
const textPatterns:FilterOp[]=['contains','not_contains','starts_with','ends_with'];
function isPeriod(value:ReportFilter['value']):value is RelativePeriod {
  return typeof value==='object' && !Array.isArray(value);
}
function allowsMultiple(op:FilterOp) {return op==='in' || op==='neq';}
function selectedValues(value:ReportFilter['value']|undefined) {
  return Array.isArray(value)?value:typeof value==='string' && value?[value]:[];
}
function summarize(rule:ReportFilter,field:Field) {
  const value=rule.value;
  if(isPeriod(value))return (value.direction==='last'?'Last':'Next')+' '+value.amount+' '+(value.amount===1?value.unit.slice(0,-1):value.unit);
  const values=selectedValues(value);
  const selection=values.length===1?fieldValueLabel(field,values[0]):values.length>1?values.length+' selected':'';
  return [label(rule.op,field),selection,field.measure?scopeLabels[rule.scope??'input']:'',
    rule.caseSensitive?'Match case':''].filter(Boolean).join(' · ');
}
function changeCondition(rule:ReportFilter,op:FilterOp):ReportFilter {
  const sameEntryMode=textPatterns.includes(rule.op)===textPatterns.includes(op);
  const selected=sameEntryMode?selectedValues(rule.value):[];
  const next=op==='relative'?defaultPeriod:op==='blank'?'':allowsMultiple(op)?selected:selected[0]??'';
  return {...rule,op,value:next,caseSensitive:op!=='blank'?rule.caseSensitive:undefined};
}
export type FilterEditor = {index:number;rule:ReportFilter;moveField?:string}|null;
interface Props { fields:Field[]; entities:Catalog['entities']; rules:ReportFilter[]; lookup:ValueLookup; onChange(rules:ReportFilter[]):void;
  columnNames?:ColumnNames; rename(field:Field,name:string):void;
  drop:DropField; onInteraction(field:string|null):void;
  onHover(panel:Destination|null):void;
  selectedFields:string[]; mode:Mode; groupingNotice?:string; aggregations?:Definition['aggregations'];
  editor:FilterEditor;setEditor(value:FilterEditor):void;open:boolean;blocked?:boolean }
export function FiltersPanel({fields,entities,rules,onChange,lookup,editor,setEditor,open,columnNames,rename,
  drop,onInteraction,onHover,selectedFields,mode,groupingNotice,aggregations,blocked}:Props) {
  const editing = editor && fields.find(f=>f.id===editor.rule.field);
  const {begin,beginRow,moved}=useFieldDrag(drop,'filters',onInteraction,onHover);
  const overview=useRef<HTMLDivElement>(null);
  const conditionRef=useRef<HTMLSelectElement>(null);
  const editorIndex=editor?.index;
  const editorCondition=editor?.rule.op;
  const outputScope=editor?.rule.scope==='output';
  const showValues=editorCondition!==undefined && editorCondition!=='blank' && editorCondition!=='relative';
  const multiple=editorCondition!==undefined && allowsMultiple(editorCondition);
  const directEntry=editorCondition!==undefined && (textPatterns.includes(editorCondition) || (editing?.measure && !multiple));
  useLayoutEffect(()=>{
    if(open && editorIndex!==undefined){
      conditionRef.current?.focus({preventScroll:true});
      conditionRef.current?.scrollIntoView({block:'nearest'});
    }
  },[open,editorIndex]);
  const value=editor?.rule.value;
  const relative=value!==undefined && isPeriod(value)?value:null;
  const selected=selectedValues(value);
  const valid=relative?Number.isInteger(relative.amount) && relative.amount>=1 && relative.amount<=365:
    selected.length>0 && (editing?.measure?selected.every(isNumericFilterValue):selected.some(v=>v.trim().length>0));
  const canApply=!blocked && !!editor && !!editing && (editor.rule.op==='blank' || valid);
  function updateRule(rule:ReportFilter) {if(editor)setEditor({...editor,rule});}
  function changeCase(enabled:boolean) {
    if(editor)updateRule({...editor.rule,caseSensitive:enabled || undefined});
  }
  function toggleFilter(index:number,enabled:boolean) {
    if(editor?.index===index)updateRule({...editor.rule,enabled});
    if(index<rules.length)onChange(rules.map((rule,i)=>i===index?{...rule,enabled}:rule));
  }
  function outputHint(field:Field) {
    const name=resultLabel(field,undefined,columnNames?.[field.id]);
    const changes=!selectedFields.includes(field.id)?' Shows '+name+' in Preview Dataset.'
      :mode==='summary' && aggregations?.[field.id]==='none'?' Groups by '+name+'.'
      :editor?.moveField?' Keeps it in Fields.':'';
    return ['Filters each result row by '+name+'.'+changes, field.entity==='measure'?groupingNotice:'',
      field.kind==='percent'?'Enter 0.25 for 25%.':''].filter(Boolean).join(' ');
  }
  function closeEditor() {
    const index=editor?.index;
    setEditor(null);
    requestAnimationFrame(()=>{
      if(document.activeElement!==document.body)return;
      const editButtons=overview.current?.querySelectorAll<HTMLButtonElement>('.filter-edit');
      (index===undefined?overview.current:editButtons?.[index]??overview.current)?.focus();
    });
  }
  function commit(e:React.FormEvent) {
    e.preventDefault();
    if(!editor || !canApply)return;
    const next = rules.slice();
    const value=editor.rule.value;
    next[editor.index] = {...editor.rule,value:editor.rule.op==='blank'?'':typeof value==='string'?value.trim():value};
    onChange(next);closeEditor();
  }
  const editorForm=editor && editing && (
    <form id="filter-editor" aria-label="Filter details" aria-describedby={'filter-name-'+editor.index}
      className="filter-editor" onSubmit={commit}>
      {editor.moveField && !outputScope && <p className="hint">Apply the filter to finish the move. Cancel to restore the column.</p>}
      {editing.membership && <p className="hint">Matches source rows by customer category membership.</p>}
      <div className="filter-value-control" data-has-values={showValues}>
        {(showValues || editing.measure) && <div className="filter-value-heading">
          {showValues && <label className="filter-value-label filter-condition-label" htmlFor="filter-condition">Condition</label>}
          {showValues && editing.kind==='text' && <MatchCaseButton enabled={editor.rule.caseSensitive} change={changeCase}/>}
          {editing.entity==='measure'?<span className="measure-filter-scope">Output rows</span>:editing.measure && <div className="filter-scope-control">
            <span id="filter-scope-label">Apply to</span>
            <div className="filter-scope-options" role="radiogroup" aria-labelledby="filter-scope-label"
              aria-describedby={outputScope?'filter-output-hint':undefined}>
              {scopes.map(scope=><label key={scope} title={scopeHints[scope]}>
                <input type="radio" className="sr-only" name="filter-scope" value={scope}
                  checked={(editor.rule.scope??'input')===scope}
                  onChange={()=>updateRule({...editor.rule,scope:scope==='output'?'output':undefined})}/>
                {scopeLabels[scope]}
              </label>)}
            </div>
          </div>}
          {showValues && <label className="sr-only" htmlFor="filter-value-search">{multiple?'Values':'Value'}</label>}
        </div>}
        <div className="filter-control filter-condition-control">
          {!showValues && <label htmlFor="filter-condition">Condition</label>}
          <select id="filter-condition" ref={conditionRef} value={editor.rule.op} title={label(editor.rule.op,editing)}
            onChange={e=>{
              const rule=changeCondition(editor.rule,e.target.value as FilterOp);
              if(editing.measure && Array.isArray(rule.value))rule.value=rule.value.filter(isNumericFilterValue);
              updateRule(rule);
            }}>
            {conditionGroups(editing).map(([group,ops])=><optgroup key={group} label={group}>
              {ops.map(op=><option key={op} value={op}>{label(op,editing)}</option>)}
            </optgroup>)}
          </select>
        </div>
        {outputScope && <p className="hint" id="filter-output-hint">{outputHint(editing)}</p>}
        {showValues && (directEntry?<div className="filter-value-search">
          <input id="filter-value-search" type="text" inputMode={editing.measure?'decimal':undefined}
            maxLength={160} placeholder={editing.measure?'Enter a number':'Enter text'} value={selected[0]??''}
            onChange={e=>updateRule({...editor.rule,value:e.target.value})}/>
        </div>:<ValuePicker key={editing.id+'-'+editor.rule.op+'-'+outputScope} field={editing}
          lookup={editing.measure || editing.valueSuggestions===false?undefined:lookup}
          selected={selected} multiple={multiple} caseSensitive={editor.rule.caseSensitive}
          change={values=>updateRule({...editor.rule,value:multiple?values:values[0]??''})}/>)}
      </div>
      {editor.rule.op==='relative' && relative && <div className="relative-period">
        <div className="filter-control period-direction"><label htmlFor="relative-direction">Direction</label>
          <select id="relative-direction" value={relative.direction}
            onChange={e=>updateRule({...editor.rule,value:{...relative,direction:e.target.value as RelativePeriod['direction']}})}>
            <option value="last">Last</option><option value="next">Next</option>
          </select>
        </div>
        <label className="filter-control">Amount<input type="number" min={1} max={365} required value={relative.amount || ''}
          onChange={e=>updateRule({...editor.rule,value:{...relative,amount:Number(e.target.value)}})}/></label>
        <div className="filter-control"><label htmlFor="relative-unit">Unit</label>
          <select id="relative-unit" value={relative.unit}
            onChange={e=>updateRule({...editor.rule,value:{...relative,unit:e.target.value as RelativePeriod['unit']}})}>
            {editing.kind==='datetime' && <option value="hours">Hours</option>}
            <option value="days">Days</option><option value="weeks">Weeks</option>
          </select>
        </div>
        <p className="hint">{relative.unit==='hours'?'Counts from the current local time.':'Includes today. Weeks count as seven days.'}</p>
      </div>}
      {blocked && <p className="hint" role="status">This filter uses a field unavailable for the current fact table.</p>}
      <div className="filter-buttons">
        <button type="button" className="secondary-btn" onClick={closeEditor}>Cancel</button>
        <button type="submit" className="primary-btn" disabled={!canApply}>Apply filter</button>
      </div>
    </form>
  );
  const rows=editor?.index===rules.length?[...rules,editor.rule]:rules;
  return <div ref={overview} tabIndex={-1}>
      {rows.length ? <ul className="filter-list" aria-label="Filter rules">{rows.map((r,i)=>{
        const f=fields.find(field=>field.id===r.field)!;
        const name=resultLabel(f,undefined,columnNames?.[f.id]);
        const draft=i===rules.length;
        const expanded=editorIndex===i;
        const summary=draft?'New filter':summarize(r,f);
        return <li key={i} className={'filter-rule'+(!r.enabled?' rule-off':'')} data-expanded={expanded}>
          <div className="filter-rule-grid" onPointerDown={e=>{if(!editor)beginRow(e,f.id,i);}}>
            <button type="button" className="move-field" aria-label={'Move '+name+' to Fields'} aria-keyshortcuts="Shift+ArrowUp" disabled={!!editor}
              title="Drag to Fields or press Shift+Up" onPointerDown={e=>begin(e,f.id,i)}
              onKeyDown={e=>{
                if(e.shiftKey && e.key==='ArrowUp'){e.preventDefault();drop(f.id,'fields','filters',{filterIndex:i,copy:e.ctrlKey});}
              }}
              onClick={e=>{if(e.detail===0)drop(f.id,'fields','filters',{filterIndex:i,copy:e.ctrlKey});}}><span className="column-ordinal" aria-hidden="true">{i+1}</span></button>
            <div className="filter-content">
              <div className="filter-name" id={'filter-name-'+i}>
                {editor?<span className="filter-static-name" title={sourceColumn(f,entities)}>{name}</span>:
                  <EditableColumnName name={name} source={sourceColumn(f,entities)} onRename={next=>rename(f,next)}
                    dragged={moved} onPointerDown={e=>begin(e,f.id,i)}/>}
              </div>
              <span className="filter-summary" title={summary}>{summary}</span>
            </div>
            <button type="button" className="icon-button filter-edit" aria-label={'Edit filter '+(i+1)} aria-describedby={'filter-name-'+i}
              aria-expanded={expanded} aria-controls={expanded?'filter-editor':undefined} disabled={!!editor && !expanded}
              title={expanded?'Collapse filter editor':'Edit filter'} onPointerDown={e=>{if(!editor)begin(e,f.id,i);}} onClick={e=>{
                if(expanded){closeEditor();return;}
                if(moved.current && e.detail>0){moved.current=false;return;}
                setEditor({index:i,rule:{...r}});
              }}><Icon name="edit" size={14}/></button>
            <button type="button" role="switch" className="switch" aria-checked={r.enabled} disabled={!!editor && !expanded}
              aria-label={'Enable filter '+(i+1)+' on '+name}
              onClick={()=>toggleFilter(i,!r.enabled)}><span/></button>
            <button type="button" className="remove-field" aria-label={'Remove filter '+(i+1)} disabled={!!editor} onClick={()=>onChange(rules.filter((_,j)=>j!==i))}><Icon name="close" size={12}/></button>
          </div>
          {expanded && editorForm}
        </li>;
      })}</ul> : <p className="hint">Drag a field here from Objects.</p>}
    </div>;
}
