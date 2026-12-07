import type {ObjectDrop} from './useFieldDrag';

export function showObjectReturn({target,x,y}:ObjectDrop,label:string) {
  const railButton=target.closest('.build-report')?.querySelector<HTMLElement>('.builder-rail [data-library-zone="objects"]');
  const destination=(railButton??target).getBoundingClientRect();
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const chip=document.createElement('div');
  chip.className='objects-return-chip';
  chip.setAttribute('aria-hidden','true');
  chip.textContent=reduced?'Removed '+label:label;
  document.body.appendChild(chip);

  const {width,height}=chip.getBoundingClientRect();
  const endX=destination.left+destination.width/2;
  const endY=destination.top+destination.height/2;
  const left=Math.max(8,Math.min(innerWidth-width-8,reduced?destination.right+8:x-width/2));
  const top=Math.max(8,Math.min(innerHeight-height-8,(reduced?endY:y)-height/2));
  chip.style.left=left+'px';
  chip.style.top=top+'px';
  const dx=endX-left-width/2,dy=endY-top-height/2;
  const frames:Keyframe[]=reduced?[{opacity:1},{opacity:1}]:[
    {transform:'scale(1)',opacity:1},
    {offset:.55,transform:`translate(${dx*.7}px, ${dy*.7}px) scale(.8)`,opacity:.96},
    {transform:`translate(${dx}px, ${dy}px) scale(.2)`,opacity:0},
  ];
  const animation=chip.animate(frames,{duration:reduced?650:320,easing:'cubic-bezier(.3,0,.3,1)',fill:'both'});
  animation.onfinish=animation.oncancel=()=>chip.remove();
}
