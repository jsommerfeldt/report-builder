import {Catalog,Definition} from '../client';

export function liveFactModels(catalog:Catalog|undefined) {
  return catalog?.sourceLabel==='Live PPRODW' && catalog.models?.some(model=>model.id==='sales') &&
    catalog.models.some(model=>model.id==='purchasing') ? ['sales','purchasing'] : [];
}

function sources(definition:Definition,id:string) {
  const formula=definition.measures?.[id];
  if(!formula)return [id];
  if('expression' in formula)return formula.sourceFields;
  return [formula.left.field,...(formula.right && 'field' in formula.right?[formula.right.field]:[])];
}

function supportsFields(definition:Definition,target:Catalog) {
  const available=new Set(target.fields.map(field=>field.id));
  return (id:string)=>{
    const formula=definition.measures?.[id];
    if(formula && 'expression' in formula && formula.compatibleSources &&
      !formula.compatibleSources.includes(target.starter.source))return false;
    const refs=sources(definition,id);
    return !!refs && refs.every(field=>available.has(field));
  };
}

export function compatibleFactModels(definition:Definition,facts:Catalog[]) {
  const used=new Set([...definition.fields,...(definition.filters??[]).map(rule=>rule.field)]);
  return facts.filter(fact=>fact.starter.source===definition.source ||
    Array.from(used).every(supportsFields(definition,fact)));
}

export function switchFactModel(definition:Definition,target:Catalog):Definition {
  const supports=supportsFields(definition,target);
  return {
    ...definition,source:target.starter.source,catalogRevision:target.revision,fieldBindings:undefined,
    measures:definition.measures && Object.fromEntries(Object.entries(definition.measures).filter(([id])=>supports(id))),
  };
}
