import {Definition,Field,Measure,MeasureFormat,numericAggregations,NumericAggregation,resultLabel} from './client';

export type MeasureSide = 'left' | 'right';

export function measureAggregations(field:Field):readonly NumericAggregation[] {
  return field.measure?numericAggregations:['unique'];
}

export function defaultAggregation(field:Field):NumericAggregation {
  return measureAggregations(field)[0];
}

export function defaultMeasureFormat(field:Field,aggregation:NumericAggregation):MeasureFormat {
  return field.kind==='currency' && aggregation!=='count' && aggregation!=='unique'?'currency':'quantity';
}

// Replace the output in place. Input filters continue reading the original source.
export function convertColumn(d:Definition,source:string,id:string,measure:Measure):Definition {
  const fields=d.fields.map(key=>key===source?id:key);
  const filters=d.filters?.map(rule=>rule.field===source && rule.scope==='output'?{...rule,field:id}:rule);
  const columnNames={...d.columnNames};
  if(!filters?.some(rule=>rule.field===source))delete columnNames[source];
  const aggregations={...d.aggregations};
  delete aggregations[source];
  return {...d,mode:'summary',fields,filters,columnNames,aggregations,measures:{...d.measures,[id]:measure},
    groupBy:d.groupBy?.filter(key=>key!==source),
    order:d.order?.map(item=>item.field===source?{...item,field:id}:item)};
}

export function editorDefinition(saved:Definition,sources:Field[]):Definition {
  const byId=new Map(sources.map(field=>[field.id,field]));
  let d=saved;
  const aggregations={...saved.aggregations};
  for(const key of saved.fields){
    const field=byId.get(key);
    if(!field)continue;
    const method=aggregations[key];
    if(saved.mode==='detail'){
      // Detail reports display source values even when they store former summary settings.
      if(field.measure && method!=='none')delete aggregations[key];
      continue;
    }
    if(method==='none' || method==='first' || method==='last' || (field.measure && saved.groupBy?.includes(key)))continue;
    if(!field.measure && method!=='unique')continue;
    const aggregation=method??'sum';
    const stem='measure.legacy_'+key.replace('.','_');
    let id=stem;
    for(let suffix=2;d.measures?.[id];suffix++)id=stem+'_'+suffix;
    const measure:Measure={name:resultLabel(field,aggregation,saved.columnNames?.[key]),
      format:defaultMeasureFormat(field,aggregation),left:{field:key,aggregation}};
    d=convertColumn(d,key,id,measure);
    delete aggregations[key];
  }
  const groupBy=d.fields.filter(key=>{
    const field=byId.get(key);
    return field && !aggregations[key] && (field.measure || !saved.groupBy || saved.groupBy.includes(key));
  });
  return {...d,groupBy,aggregations};
}
