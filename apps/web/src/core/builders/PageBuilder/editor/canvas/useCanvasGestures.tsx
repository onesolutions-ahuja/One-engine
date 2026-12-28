import * as React from 'react';
import { isCanvasLocked, snapCanvasPosition } from '../../canvasInteractions';
import { canvasGroupKey, canvasGroupMembers, canvasGroupBounds } from '../../canvasLayerGroups';
import { constrainCanvasRect } from '../../canvasPointerInteractions';
import { marqueeCanvasIds, movableSelection, moveIntoContainer, reachableMoveArea, translateCanvasSelection } from '../../canvasSelectionInteractions';
import { MULTIPAGE_TYPE, openMultiPageTab } from '../../multiPageBuilder';
import { startTransition } from 'react';
import { useCanvasGroupGestures } from '../../useCanvasGroupGestures';
import { canNestComponent, isDescendantOf, isLayoutContainer, rawLayoutParentId } from '../../../../pages/TemplatePageRuntime/pageComponentLayout';
import { canvasAreaOf } from './canvasArea';
import { findRegisteredComponent } from '../../../../components/Registry/componentRegistryLookup';
import { canvasBoundPosition, canvasUnitsFromScreenDelta } from '../../../../pages/PageRuntime/pageCanvas';
import { type PageComponentMetadata } from '../../../../metadata/Definitions/metadata';

import type { usePageEditorState } from '../usePageEditorState';
import type { PageBuilderProps } from '../PageBuilderTypes';
import type { usePageComponentProperties } from '../inspector/usePageComponentProperties';
import type { ResizeEdge } from '../PageBuilderTypes';

export function useCanvasGestures(
  editorState: ReturnType<typeof usePageEditorState>,
  props: PageBuilderProps,
  componentProperties: ReturnType<typeof usePageComponentProperties>,
) {
  const {
    previewMode, canvasMoveStart, canvasResizeStart, pagePreviewAreaRef, selectionIds, groupEditId,
    setSelectedRegion, setSelectedId, setSelectionIds, setPageSettingsOpen, fitCanvas, fitScale,
    canvasZoom, canvasSnap, canvasGuideXRef, canvasGuideYRef, suppressCanvasClickRef, applyPage,
    marqueeStartRef, marqueeOverlayRef, setGroupEditId, openBuilderTabs,
  } = editorState;
  const { page, libraryComponents } = props;
  const { selectedGroupMembers, selectedGroupBounds } = componentProperties;

  const canvasNode=(id:string)=>Array.from(pagePreviewAreaRef.current?.querySelectorAll<HTMLElement>(
    '.free-canvas-component[data-component-id]')??[]).find(node=>node.dataset.componentId===id)??null;
  /** The container under the pointer a dragged shape would go into: the deepest container (a
   * MultiPage means its open tab), never the shape itself or anything inside it. null = the page,
   * undefined = not over the canvas. */
  const dropContainerAt=(x:number,y:number,start:NonNullable<typeof canvasMoveStart.current>):string|null|undefined=>{
    const stage=pagePreviewAreaRef.current?.querySelector<HTMLElement>('.free-canvas-stage');
    if(!stage||typeof document.elementsFromPoint!=='function')return undefined;
    const box=stage.getBoundingClientRect();
    if(x<box.left||x>box.right||y<box.top||y>box.bottom)return undefined;
    const moving=page.components.find(item=>item.id===start.id);
    if(!moving)return undefined;
    for(const node of document.elementsFromPoint(x,y)){
      const host=node instanceof Element?node.closest<HTMLElement>('.free-canvas-component[data-component-id]'):null;
      const id=host?.dataset.componentId;
      if(!id||id===start.id||isDescendantOf(page.components,id,start.id))continue;
      const item=page.components.find(entry=>entry.id===id);
      if(!item)continue;
      if(item.type===MULTIPAGE_TYPE){
        const tab=openMultiPageTab(page.components,item.id,null,openBuilderTabs[item.id]);
        if(tab&&isLayoutContainer(tab))return tab.id;
        continue;
      }
      if(isLayoutContainer(item)&&canNestComponent(page.components,start.id,item.id))return item.id;
    }
    return null;
  };
  // Move selected shapes as one block; style updates stay off React's hot path.

  const startCanvasMove = (event: React.PointerEvent<HTMLElement>, component: PageComponentMetadata) => {
    if(previewMode||!component.position||isCanvasLocked(component)||event.button!==0
      ||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||canvasMoveStart.current||canvasResizeStart.current)return;
    const hit=event.target as Element;
    const floating=event.currentTarget.closest<HTMLElement>('.canvas-floating-actions-host');
    const portalGrip=floating?.dataset.canvasActionsFor===component.id
      &&Boolean(hit.closest('.canvas-move-grip'));
    const element=event.currentTarget.closest<HTMLElement>('.free-canvas-component')
      ??(portalGrip?Array.from(pagePreviewAreaRef.current?.querySelectorAll<HTMLElement>(
        '.free-canvas-component[data-component-id]')??[])
        .find(node=>node.dataset.componentId===component.id)??null:null);
    // A MultiPage is also dragged by the empty space of its open tab (the tab itself fills it and
    // cannot move on its own); pressing a component on the tab still moves that component.
    const hitHost=hit.closest<HTMLElement>('[data-component-id]');
    const viaOwnTab=component.type===MULTIPAGE_TYPE&&hitHost!==null&&hitHost!==element&&element?.contains(hitHost)
      &&page.components.some(item=>item.id===hitHost.dataset.componentId&&rawLayoutParentId(item)===component.id);
    if(!element||(!portalGrip&&hitHost!==element&&!viaOwnTab))return;
    if(!hit.closest('.free-canvas-move-edge,.canvas-move-grip')&&
      hit.closest('input,select,textarea,[contenteditable="true"],.free-canvas-resize-handle,.canvas-element-actions'))return;
    const memberIds=selectionIds.includes(component.id)?selectionIds:
      groupEditId===component.id?[component.id]:
      canvasGroupMembers(page.components,component).map(item=>item.id);
    // Components inside a container move inside it (only with siblings of the same container).
    const parentId=rawLayoutParentId(component);
    const moving=movableSelection(page.components,memberIds,parentId);
    const area=canvasAreaOf(page.components,parentId,page,pagePreviewAreaRef.current);
    if(!moving.length||moving.some(item=>canvasGroupKey(item)&&groupEditId!==item.id
      &&canvasGroupMembers(page.components,item).some(member=>
        !memberIds.includes(member.id)||isCanvasLocked(member))))return;
    const nodes=Array.from(pagePreviewAreaRef.current?.querySelectorAll<HTMLElement>(
      '.free-canvas-stage .free-canvas-component[data-component-id]')??[]);
    const members=moving.map(item=>({
      id:item.id,original:{...item.position!},
      element:nodes.find(node=>node.dataset.componentId===item.id)??(item.id===component.id?element:null)
    }));
    // A selected part that is not drawn (hidden) never stops the move: the drawn parts set the
    // limits, and it is shifted by the same distance when the move is saved.
    const drawn=members.filter(item=>item.element);
    if(!drawn.some(item=>item.id===component.id))return;
    const followers=members.filter(item=>!item.element).map(item=>item.id);
    const bounds=canvasGroupBounds(moving.filter(item=>!followers.includes(item.id)))??{...component.position};
    // Never jump on the first move: a shape already (partly) outside its area may stay there.
    const limits=reachableMoveArea(area,bounds);
    event.preventDefault();event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const grabbed=element.getBoundingClientRect();
    canvasMoveStart.current={
      id:component.id,pointerId:event.pointerId,pointerX:event.clientX,pointerY:event.clientY,
      original:{...bounds},element,x:bounds.x,y:bounds.y,
      members:drawn.map(member=>({...member,element:member.element!})),followers,
      limits,nested:Boolean(parentId),grabX:event.clientX-grabbed.left,grabY:event.clientY-grabbed.top,
      dropTarget:undefined,dropElement:null,
      grabbedWidth:grabbed.width,grabbedHeight:grabbed.height,nodes:new Map()
    };
    canvasMoveStart.current.startTarget=dropContainerAt(event.clientX,event.clientY,canvasMoveStart.current);
    // Selecting re-draws the whole designer; as a transition it never holds up the move.
    startTransition(()=>{
      setSelectedRegion(null);setSelectedId(component.id);setSelectionIds(memberIds);
      setPageSettingsOpen(false);
    });
    drawn.forEach(member=>{if(member.element)member.element.style.willChange='translate';});
    // The floating toolbar fades out while moving (it would jump above/below the shape).
    document.body.dataset.canvasMoving='true';
  };
  // Pointer events can arrive several times per frame: keep the latest and draw once per frame.
  const moveCanvasPointer=(event:React.PointerEvent<HTMLElement>)=>{
    const start=canvasMoveStart.current;
    if(!start||start.pointerId!==event.pointerId)return;
    if(!start.dragging){
      if(Math.hypot(event.clientX-start.pointerX,event.clientY-start.pointerY)<4)return;
      start.dragging=true;
    }
    start.lastX=event.clientX;start.lastY=event.clientY;
    if(!start.frame)start.frame=window.requestAnimationFrame(()=>{
      const live=canvasMoveStart.current;
      if(live!==start)return;
      start.frame=0;
      drawCanvasMove(start,start.lastX!,start.lastY!);
    });
  };
  /** A canvas node by id, found once per drag. */
  const dragNode=(start:NonNullable<typeof canvasMoveStart.current>,id:string)=>{
    if(!start.nodes)return canvasNode(id);
    if(!start.nodes.has(id))start.nodes.set(id,canvasNode(id));
    return start.nodes.get(id)??null;
  };
  const drawCanvasMove=(start:NonNullable<typeof canvasMoveStart.current>,clientX:number,clientY:number)=>{
    const scale=fitCanvas?fitScale:canvasZoom/100;
    const x=start.original.x+canvasUnitsFromScreenDelta(clientX-start.pointerX,scale);
    const y=start.original.y+canvasUnitsFromScreenDelta(clientY-start.pointerY,scale);
    const movingIds=new Set(start.members.map(member=>member.id));
    const bounds=start.limits??{width:page.canvasWidth,height:page.canvasHeight};
    const parentId=page.components.find(item=>item.id===start.id);
    const sameParent=parentId?rawLayoutParentId(parentId):null;
    const next=canvasSnap?snapCanvasPosition({...start.original,x,y},bounds,
      page.components.filter(item=>!movingIds.has(item.id)&&rawLayoutParentId(item)===sameParent&&item.position)
        .map(item=>item.position!),true):
      {position:canvasBoundPosition({...start.original,x,y},bounds,false),guides:{x:false,y:false}};
    start.x=next.position.x;start.y=next.position.y;
    const dx=start.x-start.original.x,dy=start.y-start.original.y;
    // Read the layout (what is under the pointer) BEFORE moving anything: reading after a style
    // write forces the browser to lay out the page again on every frame.
    let dropTargetNow:string|null|undefined;
    let dropNodeNow:HTMLElement|null=null;
    let leaving=false;
    if(start.members.length===1){
      const target=dropContainerAt(clientX,clientY,start);
      const current=rawLayoutParentId(page.components.find(item=>item.id===start.id)!);
      // Only when the pointer reached a different container than where the drag began, and the
      // shape fits inside it: small nudges over a background container never move it in.
      const fits=(id:string|null)=>{
        if(!id)return true;
        const host=dragNode(start,id)?.getBoundingClientRect();
        const width=start.grabbedWidth??0,height=start.grabbedHeight??0;
        return Boolean(host)&&width<=host!.width+1&&height<=host!.height+1;
      };
      const changed=target!==undefined&&target!==current&&target!==start.startTarget&&fits(target);
      dropTargetNow=changed?target:undefined;
      dropNodeNow=changed&&target?dragNode(start,target):null;
      leaving=changed&&!target;
    }
    start.members.forEach(member=>{member.element.style.translate=`${dx}px ${dy}px`;});
    // One shape dragged over another container (or out of its own): show where it will go.
    if(start.members.length===1){
      const node=dropNodeNow;
      if(start.dropElement!==node){
        start.dropElement?.classList.remove('canvas-move-drop-target');
        node?.classList.add('canvas-move-drop-target');
        start.dropElement=node;
      }
      start.dropTarget=dropTargetNow;
      start.element.classList.toggle('canvas-move-leaving',leaving);
    }
    // Guides are drawn in page units: not shown while moving inside a container.
    if(start.nested)next.guides={x:false,y:false};
    if(canvasGuideXRef.current){
      canvasGuideXRef.current.style.display=next.guides.x?'block':'none';
      canvasGuideXRef.current.style.left=`${start.x}px`;
    }
    if(canvasGuideYRef.current){
      canvasGuideYRef.current.style.display=next.guides.y?'block':'none';
      canvasGuideYRef.current.style.top=`${start.y}px`;
    }
  };
  const endCanvasMove=(event:React.PointerEvent<HTMLElement>,cancelled=false)=>{
    const start=canvasMoveStart.current;
    if(!start||start.pointerId!==event.pointerId)return;
    // Draw the last pointer position before saving, so the drop is exactly where the pointer is.
    if(start.frame){window.cancelAnimationFrame(start.frame);start.frame=0;}
    if(!cancelled&&start.dragging)drawCanvasMove(start,event.clientX,event.clientY);
    canvasMoveStart.current=null;
    delete document.body.dataset.canvasMoving;
    const dx=cancelled?0:start.x-start.original.x;
    const dy=cancelled?0:start.y-start.original.y;
    const changed=dx!==0||dy!==0;
    start.members.forEach(member=>{
      if(changed){
        member.element.style.left=`${member.original.x+dx}px`;
        member.element.style.top=`${member.original.y+dy}px`;
      }
      member.element.style.translate='';member.element.style.willChange='';
    });
    if(canvasGuideXRef.current)canvasGuideXRef.current.style.display='none';
    if(canvasGuideYRef.current)canvasGuideYRef.current.style.display='none';
    start.dropElement?.classList.remove('canvas-move-drop-target');
    start.element.classList.remove('canvas-move-leaving');
    if(!cancelled&&start.dragging&&start.dropTarget!==undefined&&start.members.length===1){
      // Dropped into another container (or out onto the page): it moves there, under the pointer.
      const target=start.dropTarget;
      const host=target?canvasNode(target):pagePreviewAreaRef.current?.querySelector<HTMLElement>('.free-canvas-stage');
      if(host){
        const rect=host.getBoundingClientRect();
        const scale=fitCanvas?fitScale:canvasZoom/100;
        const at={x:canvasUnitsFromScreenDelta(event.clientX-(start.grabX??0)-rect.left,scale),
          y:canvasUnitsFromScreenDelta(event.clientY-(start.grabY??0)-rect.top,scale)};
        const area=canvasAreaOf(page.components,target,page,pagePreviewAreaRef.current);
        suppressCanvasClickRef.current=true;
        window.requestAnimationFrame(()=>{suppressCanvasClickRef.current=false;});
        applyPage({...page,components:moveIntoContainer(page.components,start.id,target,at,area)});
        return;
      }
    }
    if(changed){
      suppressCanvasClickRef.current=true;
      window.requestAnimationFrame(()=>{suppressCanvasClickRef.current=false;});
      const next=translateCanvasSelection(page.components,start.members.map(item=>item.id),dx,dy,
        start.limits??{width:page.canvasWidth,height:page.canvasHeight});
      const followers=new Set(start.followers);
      applyPage({...page,components:followers.size?next.map(item=>followers.has(item.id)&&item.position
        ?{...item,position:{...item.position,x:Math.max(0,item.position.x+dx),y:Math.max(0,item.position.y+dy)}}
        :item):next});
    }
  };
  // Empty-stage marquee: the transient box is DOM-only and never enters page metadata.
  const marqueePoint=(event:React.PointerEvent<HTMLDivElement>)=>{
    const bounds=event.currentTarget.getBoundingClientRect();
    return {
      x:Math.max(0,Math.min(page.canvasWidth,
        (event.clientX-bounds.left)*page.canvasWidth/Math.max(1,bounds.width))),
      y:Math.max(0,Math.min(page.canvasHeight,
        (event.clientY-bounds.top)*page.canvasHeight/Math.max(1,bounds.height)))
    };
  };
  const startCanvasMarquee=(event:React.PointerEvent<HTMLDivElement>)=>{
    if(previewMode||event.button!==0||event.target!==event.currentTarget
      ||canvasMoveStart.current||canvasResizeStart.current)return;
    const point=marqueePoint(event);
    marqueeStartRef.current={pointerId:event.pointerId,x:point.x,y:point.y,
      clientX:event.clientX,clientY:event.clientY,
      additive:event.ctrlKey||event.metaKey||event.shiftKey,moved:false};
    event.currentTarget.setPointerCapture(event.pointerId);
    if(marqueeOverlayRef.current){
      Object.assign(marqueeOverlayRef.current.style,{
        display:'none',left:point.x+'px',top:point.y+'px',width:'0px',height:'0px'
      });
    }
  };
  const moveCanvasMarquee=(event:React.PointerEvent<HTMLDivElement>)=>{
    const start=marqueeStartRef.current;
    if(!start||start.pointerId!==event.pointerId)return;
    if(Math.hypot(event.clientX-start.clientX,event.clientY-start.clientY)>4)start.moved=true;
    if(!start.moved||!marqueeOverlayRef.current)return;
    const point=marqueePoint(event);
    Object.assign(marqueeOverlayRef.current.style,{
      display:'block',left:Math.min(point.x,start.x)+'px',top:Math.min(point.y,start.y)+'px',
      width:Math.abs(point.x-start.x)+'px',height:Math.abs(point.y-start.y)+'px'
    });
  };
  const endCanvasMarquee=(event:React.PointerEvent<HTMLDivElement>,cancelled=false)=>{
    const start=marqueeStartRef.current;
    if(!start||start.pointerId!==event.pointerId)return;
    marqueeStartRef.current=null;
    if(marqueeOverlayRef.current)marqueeOverlayRef.current.style.display='none';
    if(cancelled||!start.moved)return;
    const point=marqueePoint(event);
    const box={x:Math.min(point.x,start.x),y:Math.min(point.y,start.y),
      width:Math.abs(point.x-start.x),height:Math.abs(point.y-start.y)};
    const next=marqueeCanvasIds(page.components,box,start.additive?selectionIds:[]);
    setSelectionIds(next);setSelectedId(next[next.length-1]??'');
    setGroupEditId('');setSelectedRegion(null);setPageSettingsOpen(false);
    suppressCanvasClickRef.current=true;
    window.requestAnimationFrame(()=>{suppressCanvasClickRef.current=false;});
  };
  const reorderLayer = (id: string, direction: -1 | 1) => {
    const items = [...page.components];
    const index = items.findIndex(item => item.id === id);
    if (index < 0) return;
    const parent = rawLayoutParentId(items[index]);
    const siblings = items.map((item, position) => rawLayoutParentId(item) === parent ? position : -1).filter(position => position >= 0);
    const indexAmongSiblings = siblings.indexOf(index);
    const target = siblings[indexAmongSiblings + direction];
    if (target === undefined) return;
    [items[index], items[target]] = [items[target], items[index]];
    applyPage({ ...page, components: items });
  };
  const {start:startCanvasGroupGesture,move:moveCanvasGroupGesture,end:endCanvasGroupGesture}
    = useCanvasGroupGestures({
      members:selectedGroupMembers,bounds:selectedGroupBounds,width:page.canvasWidth,height:page.canvasHeight,
      scale:fitCanvas?fitScale:canvasZoom/100,enabled:!previewMode,
      onCommit:positions=>applyPage({...page,components:page.components.map(item=>{
        const position=positions.get(item.id);
        return position?{...item,position}:item;
      })})
    });
  const startCanvasResize = (event: React.PointerEvent<HTMLButtonElement>, component: PageComponentMetadata, edge: ResizeEdge) => {
    if (!component.position || isCanvasLocked(component) || event.button !== 0
      || canvasMoveStart.current || canvasResizeStart.current) return;
    const overlay=event.currentTarget.closest<HTMLElement>('.canvas-floating-resize-overlay');
    const element=event.currentTarget.closest<HTMLElement>('.free-canvas-component')
      ?? (overlay?.dataset.canvasResizeFor===component.id
        ?Array.from(pagePreviewAreaRef.current?.querySelectorAll<HTMLElement>(
          '.free-canvas-component[data-component-id]')??[])
          .find(candidate=>candidate.dataset.componentId===component.id)??null:null);
    if (!element) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    const viewport=pagePreviewAreaRef.current;
    canvasResizeStart.current = { id: component.id, pointerId: event.pointerId, pointerX: event.clientX, pointerY: event.clientY,
      x: component.position.x, y: component.position.y, width: component.position.width, height: component.position.height, edge,
      element, current: { ...component.position }, viewport,
      scrollStart:viewport?.scrollTop??0,lastX:event.clientX,lastY:event.clientY,
      dragged:false,autoScrollFrame:0 };
    setSelectedId(component.id);
    setSelectionIds([component.id]);
    setSelectedRegion(null);
    // The grip can unmount mid-drag (re-render, scroll, small item). Window
    // listeners make sure the resize always finishes; otherwise the box keeps
    // a preview size the model never saved and every later move/resize is blocked.
    const pointerId=event.pointerId;
    const onWindowMove=(e:PointerEvent)=>{
      const start=canvasResizeStart.current;
      if(!start||e.pointerId!==pointerId||(e.target as Element|null)?.closest?.('.free-canvas-resize-handle'))return;
      start.lastX=e.clientX;start.lastY=e.clientY;start.dragged=true;
      updateCanvasResizePreview(start,e.clientX,e.clientY);
    };
    const onWindowEnd=(e:PointerEvent)=>{
      if(e.pointerId!==pointerId)return;
      detach();
      finishCanvasResize(pointerId,e.type==='pointercancel');
    };
    const detach=()=>{
      window.removeEventListener('pointermove',onWindowMove,true);
      window.removeEventListener('pointerup',onWindowEnd,true);
      window.removeEventListener('pointercancel',onWindowEnd,true);
    };
    window.addEventListener('pointermove',onWindowMove,true);
    window.addEventListener('pointerup',onWindowEnd,true);
    window.addEventListener('pointercancel',onWindowEnd,true);
    canvasResizeStart.current.detach=detach;
    // Data icons wait for the release instead of re-measuring the component every frame.
    document.body.dataset.canvasResizing='true';
  };
  // Drive resize from the pointer AND the editor scroll displacement.
  // An offscreen bottom can be gripped from inside the viewport; auto-scroll
  // extends the usable canvas instead of leaving the bottom handle inaccessible.
  const updateCanvasResizePreview = (start: NonNullable<typeof canvasResizeStart.current>, pointerX:number, pointerY:number) => {
    const component = page.components.find(item => item.id === start.id);
    if (!component?.position) return;
    const definition = component.type.startsWith('Custom:') ? findRegisteredComponent(libraryComponents, component.type.slice('Custom:'.length), 'page') : undefined;
    const minWidth = Math.min(start.width, component.type === 'Custom:smart_button' ? 32 : (definition?.resize?.minWidth ?? 20));
    const minHeight = Math.min(start.height, definition?.resize?.minHeight ?? 20);
    const scale=fitCanvas ? fitScale : canvasZoom/100;
    const dx = canvasUnitsFromScreenDelta(pointerX - start.pointerX, scale);
    const scrollDelta=start.viewport ? start.viewport.scrollTop-start.scrollStart : 0;
    const dy = canvasUnitsFromScreenDelta(pointerY - start.pointerY + scrollDelta, scale);
    const west = start.edge.includes('w'), east = start.edge.includes('e'), north = start.edge.includes('n'), south = start.edge.includes('s');
    let x = start.x, y = start.y, width = start.width, height = start.height;
    // Inside a container the container is the limit, not the page.
    const parentId = rawLayoutParentId(component);
    const area = reachableMoveArea(canvasAreaOf(page.components, parentId, page, pagePreviewAreaRef.current), start);
    if (east) width = Math.max(Math.min(minWidth,area.width-start.x), Math.min(area.width - start.x, start.width + dx));
    if (south) height = Math.max(Math.min(minHeight,area.height-start.y), Math.min(area.height - start.y, start.height + dy));
    if (west) { x = Math.max(0, Math.min(start.x + start.width - minWidth, start.x + dx)); width = start.width + start.x - x; }
    if (north) { y = Math.max(0, Math.min(start.y + start.height - minHeight, start.y + dy)); height = start.height + start.y - y; }
    start.current = { x, y, width, height };
    Object.assign(start.element.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  };
  const autoScrollCanvasResize = () => {
    const start=canvasResizeStart.current;
    if(!start || !start.viewport || !start.dragged || !start.edge.includes('s'))return;
    const view=start.viewport.getBoundingClientRect();
    const distance=view.bottom-start.lastY;
    if(start.lastY<view.top || distance>52 || start.lastX<view.left || start.lastX>view.right){
      start.autoScrollFrame=0;return;
    }
    const step=Math.min(22,Math.max(2,Math.round((52-distance)/3)));
    const before=start.viewport.scrollTop;
    start.viewport.scrollTop+=step;
    if(start.viewport.scrollTop!==before)
      updateCanvasResizePreview(start,start.lastX,start.lastY);
    if(start.viewport.scrollTop===before){start.autoScrollFrame=0;return;}
    start.autoScrollFrame=window.requestAnimationFrame(autoScrollCanvasResize);
  };
  const moveCanvasResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = canvasResizeStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    start.lastX=event.clientX;start.lastY=event.clientY;
    if(Math.abs(start.lastX-start.pointerX)+Math.abs(start.lastY-start.pointerY)>2)start.dragged=true;
    updateCanvasResizePreview(start,event.clientX,event.clientY);
    if(start.dragged && !start.autoScrollFrame && start.edge.includes('s'))
      start.autoScrollFrame=window.requestAnimationFrame(autoScrollCanvasResize);
  };
  const endCanvasResize = (event: React.PointerEvent<HTMLButtonElement>, cancelled = false) => {
    // Losing capture because the grip re-rendered is not a cancel: the window
    // pointerup listener finishes that gesture.
    if (cancelled && event.type === 'lostpointercapture') return;
    finishCanvasResize(event.pointerId, cancelled);
  };
  const finishCanvasResize = (pointerId: number, cancelled = false) => {
    const start = canvasResizeStart.current;
    if (!start || start.pointerId !== pointerId) return;
    canvasResizeStart.current = null;
    start.detach?.();
    delete document.body.dataset.canvasResizing;
    if(start.autoScrollFrame)window.cancelAnimationFrame(start.autoScrollFrame);
    const size = start.current;
    const changed = !cancelled && (size.x !== start.x || size.y !== start.y || size.width !== start.width || size.height !== start.height);
    if (changed) {
      // Commit integer dimensions without flashing the original box on release.
      // Inside a container the container is the limit (as while dragging), not the page.
      const owner=page.components.find(item=>item.id===start.id);
      const limit=reachableMoveArea(canvasAreaOf(page.components,owner?rawLayoutParentId(owner):null,page,pagePreviewAreaRef.current),start);
      const position = constrainCanvasRect(size,limit);
      Object.assign(start.element.style, { left: `${position.x}px`, top: `${position.y}px`,
        width: `${position.width}px`, height: `${position.height}px` });
      applyPage({...page,
        components:page.components.map(item=>item.id===start.id?{...item,position}:item)});
    } else {
      Object.assign(start.element.style, { left: `${start.x}px`, top: `${start.y}px`,
        width: `${start.width}px`, height: `${start.height}px` });
    }
  };

  return {
    startCanvasMove, moveCanvasPointer, endCanvasMove, startCanvasMarquee, moveCanvasMarquee,
    endCanvasMarquee, startCanvasGroupGesture, moveCanvasGroupGesture, endCanvasGroupGesture,
    startCanvasResize, moveCanvasResize, endCanvasResize,
  };
}
