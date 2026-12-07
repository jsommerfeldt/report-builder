import {aggregationLabels,Definition,Field,Formula,Measure,MeasureFormat,numericAggregations,NumericAggregation,resultLabel} from '../../client';

export function measureAggregations(field:Field):readonly NumericAggregation[] {
  return field.aggregations??(field.measure?numericAggregations:['unique']);
}

export function defaultAggregation(field:Field):NumericAggregation {
  return measureAggregations(field)[0];
}

export function defaultMeasureFormat(field:Field,aggregation:NumericAggregation):MeasureFormat {
  return field.kind==='currency' && aggregation!=='count' && aggregation!=='unique'?'currency':'quantity';
}

export function aggregateName(field:Field,method:NumericAggregation,alias?:string) {
  return (aggregationLabels[method]+' of '+resultLabel(field,undefined,alias)).slice(0,80);
}

export function originalColumnId(d:Definition,id:string|undefined) {
  if(!id)return;
  const formula=d.measures?.[id];
  if(formula)return 'left' in formula && !formula.operator?formula.left.field:undefined;
  const method=d.aggregations?.[id];
  if(d.mode==='summary' && method && method!=='none')return id;
}

export function defaultSumSource(formula:Formula|undefined) {
  if(formula && 'left' in formula && !formula.operator && formula.left.aggregation==='sum')return formula.left.field;
}

export function defaultSumForField(d:Definition,field:Field|undefined):{id:string;measure?:Measure}|undefined {
  if(!field?.measure || !measureAggregations(field).includes('sum') || d.fields.includes(field.id))return;
  const existing=[...d.fields,...Object.keys(d.measures??{})].find(id=>defaultSumSource(d.measures?.[id])===field.id);
  if(existing)return {id:existing};
  return {id:'measure.'+crypto.randomUUID(),measure:{name:aggregateName(field,'sum',d.columnNames?.[field.id]),
    format:field.kind==='percent'?'percent':defaultMeasureFormat(field,'sum'),left:{field:field.id,aggregation:'sum'}}};
}

export function restoreColumn(d:Definition,id:string,field:Field):Definition {
  const source=field.id;
  if(!d.fields.includes(id) || originalColumnId(d,id)!==source ||
      (!field.measure && d.filters?.some(rule=>rule.field===id && rule.scope==='output')))return d;
  const sourceAlreadySelected=id!==source && d.fields.includes(source);
  const fields=sourceAlreadySelected?d.fields.filter(key=>key!==id):d.fields.map(key=>key===id?source:key);
  const filters=d.filters?.map(rule=>rule.field===id?{...rule,field:source}:rule);
  const hasSourceSort=id!==source && d.order?.some(item=>item.field===source);
  const order=d.order?.filter(item=>item.field!==id || !hasSourceSort).map(item=>item.field===id?{...item,field:source}:item);
  const measures={...d.measures},aggregations={...d.aggregations};
  delete measures[id];
  delete aggregations[source];
  const groupBy=fields.filter(key=>!measures[key] && !aggregations[key] &&
    (key===source || !d.groupBy || d.groupBy.includes(key)));
  return {...d,fields,filters,order,groupBy,measures,aggregations};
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
