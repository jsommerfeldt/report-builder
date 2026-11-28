import React,{useLayoutEffect,useRef,useState} from 'react';
import {aggregationLabels,Field,Measure,NumericAggregation} from './client';
import {Icon} from './Icon';
import {measureAggregations,MeasureSide} from './measureConversion';

interface Props {
  field:Field;
  label:string;
  byId:Record<string,Field>;
  measure?:Measure;
  disabled:boolean;
  onAggregate(side:MeasureSide,aggregation:NumericAggregation):void;
  onFormula():void;
}

export function FieldCalculationMenu({field,label,byId,measure,disabled,onAggregate,onFormula}:Props) {
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const menu=useRef<HTMLDivElement>(null);
  const openAtEnd=useRef(false);
  const type=measure?'Measure':'Column';
  const menuId='calculation-'+field.id;

  useLayoutEffect(()=>{
    if(!open)return;
    const button=trigger.current!, list=menu.current!;
    const anchor=button.getBoundingClientRect(), gap=5;
    const below=window.innerHeight-anchor.bottom-gap*2, above=anchor.top-gap*2;
    const flip=list.offsetHeight>below && above>below;
    list.style.maxHeight=Math.min(list.offsetHeight,Math.max(0,flip?above:below))+'px';
    list.style.top=(flip?anchor.top-gap-list.offsetHeight:anchor.bottom+gap)+'px';
    list.style.left=Math.max(gap,Math.min(anchor.right-list.offsetWidth,window.innerWidth-list.offsetWidth-gap))+'px';
    function outside(event:Event) {
      const target=event.target as Node;
      if(!list.contains(target) && !button.contains(target))setOpen(false);
    }
    function dismissOnScrollOrResize(event:Event) {
      if(event.target instanceof Node && list.contains(event.target))return;
      button.focus({preventScroll:true});
      setOpen(false);
    }
    const items=list.querySelectorAll<HTMLButtonElement>('button');
    const checked=list.querySelector<HTMLButtonElement>('[aria-checked=true]');
    const initial=openAtEnd.current?items[items.length-1]:checked??items[0];
    initial.focus({preventScroll:true});
    const options=initial.closest<HTMLElement>('.calculation-options');
    if(options)options.scrollTop+=Math.max(0,initial.getBoundingClientRect().bottom-options.getBoundingClientRect().bottom);
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside);
    document.addEventListener('scroll',dismissOnScrollOrResize,true);
    window.addEventListener('resize',dismissOnScrollOrResize);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside);
      document.removeEventListener('scroll',dismissOnScrollOrResize,true);
      window.removeEventListener('resize',dismissOnScrollOrResize);
    };
  },[open]);

  function navigate(event:React.KeyboardEvent<HTMLDivElement>) {
    if(event.key==='Escape' || event.key==='Tab'){
      if(event.key==='Escape')event.preventDefault();
      trigger.current?.focus({preventScroll:true});
      setOpen(false);
      return;
    }
    const items=Array.from(event.currentTarget.querySelectorAll('button'));
    const index=items.indexOf(document.activeElement as HTMLButtonElement);
    let next:number;
    switch(event.key){
      case 'ArrowDown': next=(index+1)%items.length; break;
      case 'ArrowUp': next=(index-1+items.length)%items.length; break;
      case 'Home': next=0; break;
      case 'End': next=items.length-1; break;
      default: return;
    }
    event.preventDefault();
    items[next].focus();
  }

  function options(source:Field,side:MeasureSide,selected?:NumericAggregation) {
    const name=measure?source.label:label;
    const heading=measure?.operator?(side==='left'?'First field · ':'Second field · ')+name:'Summarize '+name;
    return <div role="group" aria-label={heading}>
      <div className="calculation-heading" aria-hidden="true" title={heading}>{heading}</div>
      {measureAggregations(source).map(method=><button key={method} type="button" role="menuitemradio"
        aria-checked={method===selected} tabIndex={-1} onClick={()=>{
          setOpen(false);
          onAggregate(side,method);
        }}>
        <span>{aggregationLabels[method]}</span>{method===selected && <Icon name="check" size={15}/>}
      </button>)}
    </div>;
  }
  return <>
    <button ref={trigger} type="button" className="field-kind" title={measure?'Change aggregation or edit formula':'Choose a calculation'}
      aria-label={type+' calculation for '+label} aria-haspopup="menu" aria-expanded={open}
      aria-controls={open?menuId:undefined} disabled={disabled}
      onKeyDown={e=>{
        if(e.key!=='ArrowDown' && e.key!=='ArrowUp')return;
        e.preventDefault();openAtEnd.current=e.key==='ArrowUp';setOpen(true);
      }}
      onClick={()=>{openAtEnd.current=false;setOpen(!open);}}>
      <Icon name={measure?'measure':'columns'} size={13}/>{type}<Icon name="chevron" size={13}/>
    </button>
    {open && <div ref={menu} id={menuId} role="menu" aria-label={'Calculation for '+label}
      className="field-calculation-menu" onKeyDown={navigate} onPointerDown={e=>e.stopPropagation()}>
      <div className="calculation-options" role="presentation">
        {options(measure?byId[measure.left.field]:field,'left',measure?.left.aggregation)}
        {measure?.right && 'field' in measure.right && options(byId[measure.right.field],'right',measure.right.aggregation)}
      </div>
      <button className="calculation-formula" type="button" role="menuitem" aria-haspopup="dialog"
        tabIndex={-1} onClick={()=>{setOpen(false);onFormula();}}>
        <Icon name={measure?'edit':'measure'} size={14}/>{measure?'Edit formula…':'Custom formula…'}
      </button>
    </div>}
  </>;
}
