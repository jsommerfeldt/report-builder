import React, {useMemo} from 'react';
import {Catalog, Field, Measures, objectPickerFields} from '../client';
import {Destination, DropField, useFieldDrag} from './useFieldDrag';
import {Icon} from '../shared/Icon';
import {hasObjectTree,ObjectGroups,pprodwObjectDetails,pprodwObjectView} from './ObjectGroups';
import {pickerHint} from './ObjectPickerTooltip';
import {aggregateName,defaultSumSource,measureAggregations} from './fields/measureConversion';

const fieldTypes:Record<Field['kind'],string>={date:'Date',datetime:'Date and time',text:'Text',
  quantity:'Number',currency:'Currency',percent:'Percent'};

export function ObjectsPane({catalog,facts,fields,measures,selectField,drop,onInteraction,onHover,blockedFields,lockedModel}: {
  catalog:Catalog; facts?:readonly Catalog[]; fields:string[]; measures?:Measures; selectField(id:string):void; drop:DropField; onInteraction(field:string|null):void;
  onHover(panel:Destination|null):void;
  blockedFields:Set<string>; lockedModel?:string;
}) {
  const {begin,moved}=useFieldDrag(drop,'objects',onInteraction,onHover);
  const fieldTree=hasObjectTree(catalog);
  const measureObjects=useMemo(()=>fieldTree?(facts??[catalog]).map(fact=>{
    const fields=objectPickerFields(fact.fields);
    return {label:fact.label??fact.entities[fact.starter.source]??fact.starter.source,
      fieldIds:new Set(fields.map(field=>field.id)),entities:new Set(fields.map(field=>field.entity))};
  }):[],[catalog,facts,fieldTree]);
  const {searchable,activeIds,defaultSums}=useMemo(()=>{
    const byId=new Map(catalog.fields.map(field=>[field.id,field]));
    const selected=new Set(fields);
    const activeIds=new Map(catalog.fields.flatMap(field=>field.aliasOf && selected.has(field.id)?[[field.aliasOf,field.id] as const]:[]));
    const sumsBySource=new Map<string,string>();
    for(const id of [...fields,...Object.keys(measures??{})]){
      const source=defaultSumSource(measures?.[id]);
      if(source && !sumsBySource.has(source))sumsBySource.set(source,id);
    }
    const pickerFields=objectPickerFields(catalog.fields);
    const defaultSums=new Map<string,string>();
    for(const field of pickerFields){
      const source=activeIds.get(field.id)??field.id;
      const sum=sumsBySource.get(source);
      if(sum && !selected.has(source) && field.measure && measureAggregations(field).includes('sum'))defaultSums.set(field.id,sum);
    }
    const hidden=new Set(defaultSums.values());
    const searchable=pickerFields.filter(field=>!hidden.has(field.id)).map(field=>{
      const formula=measures?.[field.id];
      const term=formula && 'left' in formula && !formula.operator?formula.left:undefined;
      const source=term && byId.get(term.field);
      const entity=source?.entity??field.entity;
      const label=term && source && field.label===source.label?aggregateName(source,term.aggregation):field.label;
      const sum=defaultSums.get(field.id);
      const text=[catalog.entities[entity],label,field.outputLabel,field.id,source?.label,sum && byId.get(sum)?.label,field.technical?.table,field.technical?.column]
        .join(' ').toLowerCase();
      return {field:{...field,entity,label},text};
    });
    return {searchable,activeIds,defaultSums};
  },[catalog.entities,catalog.fields,fields,measures]);
  return <ObjectGroups catalog={catalog} searchable={searchable} blockedFields={blockedFields} lockedModel={lockedModel}
    usedBy={entity=>measureObjects.filter(model=>model.entities.has(entity)).map(model=>model.label).join(', ')} renderField={f=>{
    const sourceId=activeIds.get(f.id)??f.id;
    const selectedId=defaultSums.get(f.id)??sourceId;
    const isSelected=fields.includes(selectedId);
    const disabled=blockedFields.has(f.id);
    const rowEvents={
      onPointerDown:(e:React.PointerEvent<HTMLElement>)=>{if(!disabled)begin(e,sourceId);},
      onClickCapture:(e:React.MouseEvent<HTMLElement>)=>{
        if(moved.current && e.detail>0){e.preventDefault();moved.current=false;}
      },
    };
    const label=!fieldTree && f.label==='Date'?f.outputLabel??f.label:f.label;
    const fieldType=fieldTypes[f.kind];
    const addsSum=!isSelected && !disabled && f.measure && !measures?.[sourceId] && measureAggregations(f).includes('sum');
    const usedBy=pprodwObjectView(f.entity)==='Attributes'?
      measureObjects.filter(model=>model.fieldIds.has(f.id)).map(model=>model.label).join(', '):undefined;
    const objectDetail=fieldTree?pprodwObjectDetails[f.entity]:undefined;
    const detail=[objectDetail && (objectDetail.endsWith('.')?objectDetail:objectDetail+'.'),
      addsSum?'Adds a sum when selected.':undefined].filter(Boolean).join(' ');
    const {'aria-description':description,...hint}=pickerHint({label,detail,usedBy,
      context:[fieldType,catalog.entities[f.entity]].filter(Boolean).join(' · '),
      availability:disabled && lockedModel?'This dataset uses '+lockedModel+'.':undefined});
    return <label key={f.id} className="field-row" data-object-field={f.id} {...hint} {...rowEvents}>
      <input type="checkbox" checked={isSelected} disabled={disabled} onChange={()=>selectField(isSelected?selectedId:sourceId)}
        aria-description={description}
        aria-keyshortcuts="Shift+ArrowDown" onKeyDown={e=>{
          if(e.shiftKey && e.key==='ArrowDown'){e.preventDefault();drop(sourceId,'filters','objects');}
        }}/>
      <span className="field-type" aria-hidden="true">{f.kind==='date'?<Icon name="date" size={13}/>:
        f.kind==='datetime'?<Icon name="clock" size={13}/>:f.kind==='text'?'ABC':'#'}</span>
      <span>{label}</span>
      {!fieldTree && <span className="tick"><Icon name="check" size={12}/></span>}
    </label>;
  }}/>;
}
