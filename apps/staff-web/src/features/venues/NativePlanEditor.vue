<script setup lang="ts">
import {computed,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import type {VenueLayoutDocument,LayoutObject,LayoutObjectKind,LayoutFeatureKind,LayoutGeometry,LayoutPoint} from '../../api';
const props=defineProps<{modelValue:VenueLayoutDocument;disabled:boolean;readonly:boolean;previewOnly?:boolean}>();
const emit=defineEmits<{'update:modelValue':[value:VenueLayoutDocument];selectObject:[id:string]}>();
const {t,locale}=useI18n();
const svg=ref<SVGSVGElement|null>(null),selected=ref(''),layerId=ref(props.modelValue.layers[0]?.id??'');
const kind=ref<LayoutObjectKind>('region'),tool=ref('rectangle'),snap=ref(false),zoom=ref(1),pan=ref({x:0,y:0});
const vertices=ref<LayoutPoint[]>([]),past=ref<VenueLayoutDocument[]>([]),future=ref<VenueLayoutDocument[]>([]);
const localVisibility=ref<Record<string,boolean>>({});
const drag=ref<{start:LayoutPoint;end:LayoutPoint;objectId:string|null;pointerId:number}|null>(null);
const canEdit=computed(()=>!props.disabled&&!props.readonly&&!props.previewOnly);
const kinds:LayoutObjectKind[]=['space_boundary','region','feature','row','row_segment','table','seat','floor_position','capacity_pool','label','path'];
const features:LayoutFeatureKind[]=['wall','column','entrance','exit','passage','stage','service','other'];
const current=computed(()=>props.modelValue.objects.find(o=>o.id===selected.value));
const layer=computed(()=>props.modelValue.layers.find(l=>l.id===layerId.value));
const locked=computed(()=>!!current.value&&(current.value.locked||!!props.modelValue.layers.find(l=>l.id===current.value?.layerId)?.locked));
const hasChildren=computed(()=>props.modelValue.objects.some(o=>o.parentId===selected.value));
const viewBox=computed(()=>{
 const {width,height}=props.modelValue.viewBox,w=width/zoom.value,h=height/zoom.value;
 return `${(width-w)/2+pan.value.x} ${(height-h)/2+pan.value.y} ${w} ${h}`;
});
function clone<T>(value:T):T{return JSON.parse(JSON.stringify(value)) as T;}
function copy():VenueLayoutDocument{return clone(props.modelValue);}
function change(edit:(doc:VenueLayoutDocument)=>void):void {
 if(!canEdit.value)return;const next=copy();edit(next);past.value=[...past.value.slice(-19),copy()];future.value=[];emit('update:modelValue',next);
}
function editObject(edit:(object:LayoutObject)=>void,unlock=false):void {
 const id=selected.value;if(!id||(!unlock&&locked.value))return;
 change(doc=>{const o=doc.objects.find(o=>o.id===id);if(o)edit(o);});
}
function undo():void{if(!canEdit.value||!past.value.length)return;const old=past.value.at(-1)!;future.value.push(copy());past.value=past.value.slice(0,-1);emit('update:modelValue',clone(old));}
function redo():void{if(!canEdit.value||!future.value.length)return;const next=future.value.at(-1)!;past.value.push(copy());future.value=future.value.slice(0,-1);emit('update:modelValue',clone(next));}
function choose(id:string):void{selected.value=id;const o=props.modelValue.objects.find(o=>o.id===id);if(o)layerId.value=o.layerId;if(props.previewOnly&&!props.disabled)emit('selectObject',id);}
function chooseKind(value:LayoutObjectKind):void{kind.value=value;tool.value=value==='label'?'point':value==='path'?'polyline':'rectangle';vertices.value=[];}
function chooseTool(value:string):void{tool.value=value;vertices.value=[];if(value==='point')kind.value='label';else if(value==='polyline')kind.value='path';else if(['label','path'].includes(kind.value)&&value!=='select')kind.value='region';}
function bounds(g:LayoutGeometry):{x:number;y:number;width:number;height:number}{
 if(g.type==='rectangle'||g.type==='ellipse')return g;
 if(g.type==='point')return {...g,width:0,height:0};
 const xs=g.points.map(p=>p.x),ys=g.points.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);
 return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y};
}
function moved(g:LayoutGeometry,x:number,y:number):LayoutGeometry {
 if(g.type==='polygon'||g.type==='polyline')return {...g,points:g.points.map(p=>({x:p.x+x,y:p.y+y}))};
 return {...g,x:g.x+x,y:g.y+y};
}
function add(geometry?:LayoutGeometry):void {
 if(!canEdit.value||layer.value?.locked||props.modelValue.objects.length>=1000)return;
 const {width,height}=props.modelValue.viewBox,x=width/4,y=height/4,w=width/10,h=height/10;
 const shape=geometry??(tool.value==='point'?{type:'point' as const,x,y}:tool.value==='polyline'?{type:'polyline' as const,points:[{x,y},{x:x+w,y:y+h}]}:
  tool.value==='polygon'?{type:'polygon' as const,points:[{x,y},{x:x+w,y},{x:x+w/2,y:y+h}]}:{type:tool.value==='ellipse'?'ellipse' as const:'rectangle' as const,x,y,width:w,height:h});
 const id=crypto.randomUUID();
 change(doc=>doc.objects.push({id,layerId:layerId.value,parentId:null,kind:kind.value,featureKind:kind.value==='feature'?'other':null,
  label:t('nativeVenue.kinds.'+kind.value),number:'',color:'#3b82f6',rotation:0,locked:false,geometry:shape}));choose(id);
}
function duplicate():void {
 const source=current.value;if(!source||!canEdit.value||props.modelValue.objects.length>=1000)return;
 const id=crypto.randomUUID();change(doc=>doc.objects.push({...clone(source),id,number:'',locked:false}));choose(id);
}
function remove():void{if(!current.value||hasChildren.value||locked.value)return;const id=selected.value;change(doc=>{doc.objects=doc.objects.filter(o=>o.id!==id);});selected.value='';}
function changeKind(value:LayoutObjectKind):void{editObject(o=>{
 const b=bounds(o.geometry);o.kind=value;o.featureKind=value==='feature'?'other':null;
 if(value==='label')o.geometry={type:'point',x:b.x+b.width/2,y:b.y+b.height/2};
 else if(value==='path')o.geometry={type:'polyline',points:[{x:b.x,y:b.y},{x:b.x+Math.max(1,b.width),y:b.y+Math.max(1,b.height)}]};
 else if(o.geometry.type==='point'||o.geometry.type==='polyline')o.geometry={type:'rectangle',x:b.x,y:b.y,width:Math.max(1,b.width),height:Math.max(1,b.height)};
});}
function objectLayer(value:string):void{editObject(o=>o.layerId=value);layerId.value=value;}
function dimension(key:'x'|'y'|'width'|'height',value:number):void{editObject(o=>{if(key in o.geometry)(o.geometry as unknown as Record<string,unknown>)[key]=value;});}
function pointValue(index:number,key:'x'|'y',value:number):void{editObject(o=>{if(o.geometry.type==='polygon'||o.geometry.type==='polyline')o.geometry.points[index]![key]=value;});}
function addPoint():void{editObject(o=>{if((o.geometry.type==='polygon'||o.geometry.type==='polyline')&&o.geometry.points.length<128){const p=o.geometry.points.at(-1)!;o.geometry.points.push({x:p.x+10,y:p.y+10});}});}
function removePoint(index:number):void{editObject(o=>{if((o.geometry.type==='polygon'||o.geometry.type==='polyline')&&o.geometry.points.length>(o.geometry.type==='polygon'?3:2))o.geometry.points.splice(index,1);});}
function layerVisible(id:string):boolean{return localVisibility.value[id]??props.modelValue.layers.find(l=>l.id===id)?.visible??false;}
function visibility(value:boolean):void{if(props.readonly)localVisibility.value[layerId.value]=value;else change(doc=>{const l=doc.layers.find(l=>l.id===layerId.value);if(l)l.visible=value;});}
function layerProperty(key:'label'|'locked',value:string|boolean):void{change(doc=>{const l=doc.layers.find(l=>l.id===layerId.value);if(l){if(key==='label')l.label=String(value);else l.locked=Boolean(value);}});}
function addLayer():void{if(props.modelValue.layers.length>=16)return;const id=crypto.randomUUID();change(doc=>doc.layers.push({id,label:t('nativeVenue.newLayer'),visible:true,locked:false}));layerId.value=id;}
function reorderLayer(delta:number):void{change(doc=>{const index=doc.layers.findIndex(l=>l.id===layerId.value),next=index+delta;if(index>=0&&next>=0&&next<doc.layers.length){const old=doc.layers[index]!;doc.layers[index]=doc.layers[next]!;doc.layers[next]=old;}});}
function measure(value:boolean):void{change(doc=>{doc.calibration=value?{from:{x:0,y:0},to:{x:0,y:0},distanceMillimetres:0}:null;});}
function measurement(point:'from'|'to'|'distance',axis:'x'|'y',value:number):void{change(doc=>{if(doc.calibration){if(point==='distance')doc.calibration.distanceMillimetres=value;else doc.calibration[point][axis]=value;}});}
const scale=computed(()=>{const m=props.modelValue.calibration;if(!m)return '';const distance=Math.hypot(m.to.x-m.from.x,m.to.y-m.from.y);return distance>0&&m.distanceMillimetres>0?(m.distanceMillimetres/distance).toLocaleString(locale.value,{maximumFractionDigits:4}):'';});
function position(event:PointerEvent):LayoutPoint|null {
 const matrix=svg.value?.getScreenCTM();if(!matrix)return null;const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
 const step=snap.value?100:1;return {x:Math.round(p.x/step)*step,y:Math.round(p.y/step)*step};
}
function begin(event:PointerEvent,id:string|null=null):void {
 if(event.button!==0||drag.value)return;
 if(id&&tool.value==='select'){event.stopPropagation();choose(id);}
 if(!canEdit.value||(!id&&tool.value==='select')||(id&&tool.value==='select'&&locked.value)||layer.value?.locked)return;
 if(id&&tool.value!=='select')return;
 const p=position(event);if(!p)return;
 if(tool.value==='polygon'||tool.value==='polyline'){if(vertices.value.length<128)vertices.value.push(p);return;}
 drag.value={start:p,end:p,objectId:tool.value==='select'?id:null,pointerId:event.pointerId};svg.value?.setPointerCapture(event.pointerId);
}
function pointerMove(event:PointerEvent):void{if(!drag.value)return;const p=position(event);if(p)drag.value.end=p;}
function pointerUp(event:PointerEvent):void {
 const d=drag.value;if(!d||d.pointerId!==event.pointerId)return;drag.value=null;
 if(svg.value?.hasPointerCapture(event.pointerId))svg.value.releasePointerCapture(event.pointerId);
 if(d.objectId){choose(d.objectId);editObject(o=>{o.geometry=moved(o.geometry,d.end.x-d.start.x,d.end.y-d.start.y);});}
 else if(tool.value==='point')add({type:'point',x:d.end.x,y:d.end.y});
 else if(Math.abs(d.end.x-d.start.x)>=1&&Math.abs(d.end.y-d.start.y)>=1)add({type:tool.value==='ellipse'?'ellipse':'rectangle',x:Math.min(d.start.x,d.end.x),y:Math.min(d.start.y,d.end.y),width:Math.abs(d.end.x-d.start.x),height:Math.abs(d.end.y-d.start.y)});
}
function finish():void{if(vertices.value.length<(tool.value==='polygon'?3:2))return;add({type:tool.value==='polygon'?'polygon':'polyline',points:clone(vertices.value)});vertices.value=[];}
function key(event:KeyboardEvent):void {
 if(event.key==='Escape'){drag.value=null;vertices.value=[];return;}
 const dx=event.key==='ArrowLeft'?-1:event.key==='ArrowRight'?1:0,dy=event.key==='ArrowUp'?-1:event.key==='ArrowDown'?1:0;
 if(dx||dy){event.preventDefault();const step=event.shiftKey||snap.value?100:10;if(current.value&&canEdit.value)editObject(o=>{o.geometry=moved(o.geometry,dx*step,dy*step);});else pan.value={x:pan.value.x+dx*props.modelValue.viewBox.width/20,y:pan.value.y+dy*props.modelValue.viewBox.height/20};}
 if(event.key==='Delete'&&canEdit.value){event.preventDefault();remove();}
}
const drawing=computed(()=>props.modelValue.layers.flatMap(l=>!layerVisible(l.id)?[]:props.modelValue.objects.filter(o=>o.layerId===l.id).map(o=>{
 let g=o.geometry;if(drag.value?.objectId===o.id)g=moved(g,drag.value.end.x-drag.value.start.x,drag.value.end.y-drag.value.start.y);
 const b=bounds(g);return {object:o,geometry:g,...b,cx:b.x+b.width/2,cy:b.y+b.height/2,
  points:g.type==='polygon'||g.type==='polyline'?g.points.map(p=>`${p.x},${p.y}`).join(' '):''};
})));
const pointsText=computed(()=>vertices.value.map(p=>`${p.x},${p.y}`).join(' '));
const preview=computed(()=>drag.value&&!drag.value.objectId?{x:Math.min(drag.value.start.x,drag.value.end.x),y:Math.min(drag.value.start.y,drag.value.end.y),width:Math.abs(drag.value.end.x-drag.value.start.x),height:Math.abs(drag.value.end.y-drag.value.start.y)}:null);
function fitPlan():void{zoom.value=1;pan.value={x:0,y:0};}
defineExpose({fitPlan});
</script>

<template>
 <section class="native-editor" :aria-label="t('nativeVenue.editor')">
  <div v-if="!previewOnly" class="editor-toolbar"><label>{{t('nativeVenue.planWidth')}}<input :value="modelValue.viewBox.width" :disabled="!canEdit" type="number" min="1" max="1000000" @change="change(d=>d.viewBox.width=Number(($event.target as HTMLInputElement).value))"></label><label>{{t('nativeVenue.planHeight')}}<input :value="modelValue.viewBox.height" :disabled="!canEdit" type="number" min="1" max="1000000" @change="change(d=>d.viewBox.height=Number(($event.target as HTMLInputElement).value))"></label></div>
  <div v-if="!previewOnly" class="editor-toolbar">
   <label>{{t('nativeVenue.newObjectKind')}}<select :aria-label="t('nativeVenue.newObjectKind')" :value="kind" :disabled="!canEdit" @change="chooseKind(($event.target as HTMLSelectElement).value as LayoutObjectKind)"><option v-for="item in kinds" :key="item" :value="item">{{t('nativeVenue.kinds.'+item)}}</option></select></label>
   <label>{{t('nativeVenue.tool')}}<select :aria-label="t('nativeVenue.tool')" :value="tool" :disabled="!canEdit" @change="chooseTool(($event.target as HTMLSelectElement).value)"><option v-for="item in ['select','rectangle','ellipse','polygon','polyline','point']" :key="item" :value="item">{{t('nativeVenue.tools.'+item)}}</option></select></label>
   <button type="button" class="button button-secondary" :disabled="!canEdit||tool==='select'||!!layer?.locked||modelValue.objects.length>=1000" @click="add()">{{t('nativeVenue.addObject')}}</button>
   <button type="button" class="button button-secondary" :disabled="!canEdit||!past.length" @click="undo">{{t('nativeVenue.undo')}}</button><button type="button" class="button button-secondary" :disabled="!canEdit||!future.length" @click="redo">{{t('nativeVenue.redo')}}</button>
   <label class="check"><input v-model="snap" type="checkbox" :disabled="!canEdit">{{t('nativeVenue.snap')}}</label>
  </div>
  <p v-if="!previewOnly" class="canvas-help">{{t('nativeVenue.canvasHelp')}}</p>
  <div v-if="vertices.length" class="editor-toolbar"><span>{{t('nativeVenue.pointsCount',{count:vertices.length})}}</span><button type="button" class="button button-primary" :disabled="!canEdit||vertices.length<(tool==='polygon'?3:2)" @click="finish">{{t('nativeVenue.finishShape')}}</button><button type="button" class="button button-secondary" @click="vertices=[]">{{t('nativeVenue.cancelShape')}}</button></div>
  <div class="editor-toolbar">
   <button type="button" class="button button-secondary" :disabled="disabled||zoom<=.5" @click="zoom=Math.max(.5,zoom/1.25)">{{t('nativeVenue.zoomOut')}}</button><button type="button" class="button button-secondary" :disabled="disabled||zoom>=8" @click="zoom=Math.min(8,zoom*1.25)">{{t('nativeVenue.zoomIn')}}</button><button type="button" class="button button-secondary" :disabled="disabled" @click="zoom=1;pan={x:0,y:0}">{{t('nativeVenue.fit')}}</button>
   <button v-for="direction in ['left','right','up','down']" :key="direction" type="button" class="button button-secondary" :disabled="disabled" @click="pan={x:pan.x+(direction==='left'?-1:direction==='right'?1:0)*modelValue.viewBox.width/10,y:pan.y+(direction==='up'?-1:direction==='down'?1:0)*modelValue.viewBox.height/10}">{{t('nativeVenue.pan.'+direction)}}</button>
  </div>
  <div class="editor-grid" :class="{'preview-grid':previewOnly}">
   <div class="canvas-wrap">
    <svg ref="svg" :viewBox="viewBox" :style="{aspectRatio:`${modelValue.viewBox.width}/${modelValue.viewBox.height}`}" role="img" tabindex="0" :aria-label="t('nativeVenue.canvas')" @pointerdown="begin($event)" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="drag=null" @keydown="key">
     <title>{{t('nativeVenue.canvas')}}</title><rect x="0" y="0" :width="modelValue.viewBox.width" :height="modelValue.viewBox.height" fill="#ffffff" stroke="#64748b" stroke-width="2" />
     <g v-for="item in drawing" :key="item.object.id" :data-object-id="item.object.id" :data-kind="item.object.kind" :transform="`rotate(${item.object.rotation} ${item.cx} ${item.cy})`" :class="{selected:item.object.id===selected}" @pointerdown="begin($event,item.object.id)" @click="(tool==='select'||readonly)&&choose(item.object.id)">
      <rect v-if="item.geometry.type==='rectangle'" :x="item.x" :y="item.y" :width="item.width" :height="item.height" :fill="item.object.color" fill-opacity=".3" :stroke="item.object.color" />
      <ellipse v-else-if="item.geometry.type==='ellipse'" :cx="item.cx" :cy="item.cy" :rx="item.width/2" :ry="item.height/2" :fill="item.object.color" fill-opacity=".3" :stroke="item.object.color" />
      <polygon v-else-if="item.geometry.type==='polygon'" :points="item.points" :fill="item.object.color" fill-opacity=".3" :stroke="item.object.color" />
      <polyline v-else-if="item.geometry.type==='polyline'" :points="item.points" fill="none" :stroke="item.object.color" />
      <text :x="item.cx" :y="item.cy" :font-size="modelValue.viewBox.width/100" text-anchor="middle" :style="{stroke:'none',pointerEvents:item.geometry.type==='point'?'auto':'none'}" :fill="item.object.geometry.type==='point'?item.object.color:'#0f172a'">{{item.object.number||item.object.label}}</text>
     </g>
     <rect v-if="preview" v-bind="preview" fill="#3b82f6" fill-opacity=".15" stroke="#1d4ed8" stroke-dasharray="15 10" />
     <polyline v-if="vertices.length" :points="pointsText" fill="none" stroke="#1d4ed8" stroke-dasharray="15 10" />
    </svg>
   </div>
   <aside v-if="!previewOnly" class="inspector" :aria-label="t('nativeVenue.properties')">
    <label>{{t('nativeVenue.layer')}}<select :aria-label="t('nativeVenue.layer')" v-model="layerId" :disabled="disabled"><option v-for="item in modelValue.layers" :key="item.id" :value="item.id">{{item.label}}</option></select></label>
    <template v-if="layer"><label>{{t('nativeVenue.layerLabel')}}<input :value="layer.label" :disabled="!canEdit" maxlength="120" @change="layerProperty('label',($event.target as HTMLInputElement).value)"></label><label class="check"><input :checked="layerVisible(layer.id)" type="checkbox" :disabled="disabled" @change="visibility(($event.target as HTMLInputElement).checked)">{{t('nativeVenue.showLayer')}}</label><label class="check"><input :checked="layer.locked" type="checkbox" :disabled="!canEdit" @change="layerProperty('locked',($event.target as HTMLInputElement).checked)">{{t('nativeVenue.lockLayer')}}</label></template>
    <div class="editor-toolbar"><button type="button" class="button button-secondary" :disabled="!canEdit||modelValue.layers.length>=16" @click="addLayer">{{t('nativeVenue.addLayer')}}</button><button type="button" class="button button-secondary" :disabled="!canEdit" @click="reorderLayer(-1)">{{t('nativeVenue.layerEarlier')}}</button><button type="button" class="button button-secondary" :disabled="!canEdit" @click="reorderLayer(1)">{{t('nativeVenue.layerLater')}}</button></div>
    <label>{{t('nativeVenue.selectedObject')}}<select :aria-label="t('nativeVenue.selectedObject')" :value="selected" :disabled="disabled" @change="choose(($event.target as HTMLSelectElement).value)"><option value="">{{t('nativeVenue.none')}}</option><option v-for="o in modelValue.objects" :key="o.id" :value="o.id">{{o.label}} {{o.number}}</option></select></label>
    <template v-if="current">
     <label class="check"><input :checked="current.locked" type="checkbox" :disabled="!canEdit||!!layer?.locked" @change="editObject(o=>o.locked=($event.target as HTMLInputElement).checked,true)">{{t('nativeVenue.lockObject')}}</label>
     <label>{{t('nativeVenue.objectLabel')}}<input :value="current.label" :disabled="!canEdit||locked" maxlength="160" @change="editObject(o=>o.label=($event.target as HTMLInputElement).value)"></label>
     <label>{{t('nativeVenue.objectKind')}}<select :aria-label="t('nativeVenue.objectKind')" :value="current.kind" :disabled="!canEdit||locked" @change="changeKind(($event.target as HTMLSelectElement).value as LayoutObjectKind)"><option v-for="item in kinds" :key="item" :value="item">{{t('nativeVenue.kinds.'+item)}}</option></select></label>
     <label v-if="current.kind==='feature'">{{t('nativeVenue.featureKind')}}<select :aria-label="t('nativeVenue.featureKind')" :value="current.featureKind??'other'" :disabled="!canEdit||locked" @change="editObject(o=>o.featureKind=($event.target as HTMLSelectElement).value as LayoutFeatureKind)"><option v-for="item in features" :key="item" :value="item">{{t('nativeVenue.features.'+item)}}</option></select></label>
     <label>{{t('nativeVenue.objectLayer')}}<select :aria-label="t('nativeVenue.objectLayer')" :value="current.layerId" :disabled="!canEdit||locked" @change="objectLayer(($event.target as HTMLSelectElement).value)"><option v-for="item in modelValue.layers" :key="item.id" :value="item.id">{{item.label}}</option></select></label>
     <label>{{t('nativeVenue.parent')}}<select :aria-label="t('nativeVenue.parent')" :value="current.parentId??''" :disabled="!canEdit||locked" @change="editObject(o=>o.parentId=($event.target as HTMLSelectElement).value||null)"><option value="">{{t('nativeVenue.none')}}</option><option v-for="o in modelValue.objects.filter(o=>o.id!==selected)" :key="o.id" :value="o.id">{{o.label}} {{o.number}}</option></select></label>
     <label>{{t('nativeVenue.number')}}<input :value="current.number" :disabled="!canEdit||locked" maxlength="32" @change="editObject(o=>o.number=($event.target as HTMLInputElement).value)"></label>
     <label>{{t('nativeVenue.color')}}<input :value="current.color" :disabled="!canEdit||locked" type="color" @change="editObject(o=>o.color=($event.target as HTMLInputElement).value)"></label>
     <label>{{t('nativeVenue.rotation')}}<input :value="current.rotation" :disabled="!canEdit||locked" type="number" min="0" max="359.999999" step="1" @change="editObject(o=>o.rotation=Number(($event.target as HTMLInputElement).value))"></label>
     <template v-if="current.geometry.type==='rectangle'||current.geometry.type==='ellipse'||current.geometry.type==='point'">
      <label v-for="axis in ['x','y'] as const" :key="axis">{{t('nativeVenue.coordinate.'+axis)}}<input :value="current.geometry[axis]" :disabled="!canEdit||locked" type="number" step="1" @change="dimension(axis,Number(($event.target as HTMLInputElement).value))"></label>
      <template v-if="current.geometry.type!=='point'"><label v-for="axis in ['width','height'] as const" :key="axis">{{t('nativeVenue.coordinate.'+axis)}}<input :value="current.geometry[axis]" :disabled="!canEdit||locked" type="number" min=".001" step="1" @change="dimension(axis,Number(($event.target as HTMLInputElement).value))"></label></template>
     </template>
     <template v-else><fieldset v-for="(p,index) in current.geometry.points" :key="index"><legend>{{t('nativeVenue.vertex',{number:index+1})}}</legend><label v-for="axis in ['x','y'] as const" :key="axis">{{t('nativeVenue.coordinate.'+axis)}}<input :value="p[axis]" :disabled="!canEdit||locked" type="number" step="1" @change="pointValue(index,axis,Number(($event.target as HTMLInputElement).value))"></label><button type="button" class="button button-secondary" :disabled="!canEdit||locked" @click="removePoint(index)">{{t('nativeVenue.removePoint')}}</button></fieldset><button type="button" class="button button-secondary" :disabled="!canEdit||locked" @click="addPoint">{{t('nativeVenue.addPoint')}}</button></template>
     <div class="editor-toolbar"><button type="button" class="button button-secondary" :disabled="!canEdit" @click="duplicate">{{t('nativeVenue.duplicate')}}</button><button type="button" class="button button-secondary" :disabled="!canEdit||locked||hasChildren" @click="remove">{{t('nativeVenue.removeObject')}}</button></div><p v-if="hasChildren" class="muted">{{t('nativeVenue.childrenFirst')}}</p>
    </template>
   </aside>
  </div>
  <fieldset v-if="previewOnly" class="preview-layers"><legend>{{t('nativeVenue.layer')}}</legend><label v-for="item in modelValue.layers" :key="item.id" class="check"><input type="checkbox" :checked="layerVisible(item.id)" :disabled="disabled" @change="localVisibility={...localVisibility,[item.id]:($event.target as HTMLInputElement).checked}" />{{item.label}}</label></fieldset>
  <p v-if="previewOnly">{{scale?t('nativeVenue.scale',{value:scale}):t('nativeVenue.unscaled')}}</p>
  <fieldset v-if="!previewOnly" class="measurement"><legend>{{t('nativeVenue.measurement')}}</legend><label class="check"><input :checked="modelValue.calibration!==null" type="checkbox" :disabled="!canEdit" @change="measure(($event.target as HTMLInputElement).checked)">{{t('nativeVenue.useMeasurement')}}</label>
   <template v-if="modelValue.calibration"><template v-for="point in ['from','to'] as const" :key="point"><label v-for="axis in ['x','y'] as const" :key="axis">{{t('nativeVenue.measurePoint.'+point)}} {{axis.toUpperCase()}}<input :value="modelValue.calibration[point][axis]" :disabled="!canEdit" type="number" step="1" @change="measurement(point,axis,Number(($event.target as HTMLInputElement).value))"></label></template><label>{{t('nativeVenue.knownLength')}}<input :value="modelValue.calibration.distanceMillimetres||''" :disabled="!canEdit" type="number" min=".001" step=".001" @change="measurement('distance','x',Number(($event.target as HTMLInputElement).value))"></label></template>
   <p>{{scale?t('nativeVenue.scale',{value:scale}):t('nativeVenue.unscaled')}}</p>
  </fieldset>
 </section>
</template>

<style scoped>
.editor-grid.preview-grid{grid-template-columns:minmax(0,1fr)}.native-editor,.editor-grid,.canvas-wrap,.inspector {min-width:0}.native-editor {display:grid;gap:1rem}.editor-toolbar {display:flex;gap:.5rem;flex-wrap:wrap;align-items:end}.editor-grid {display:grid;grid-template-columns:minmax(0,3fr) minmax(14rem,1fr);gap:1rem}.canvas-wrap {border:1px solid #94a3b8;background:#e2e8f0;border-radius:.4rem;overflow:hidden;align-self:start}.canvas-wrap svg {display:block;width:100%;height:60vh;min-height:20rem;touch-action:none;outline-offset:-3px}.canvas-wrap svg:focus-visible {outline:3px solid #2563eb}.canvas-wrap g {cursor:move}.canvas-wrap g>* {stroke-width:2;vector-effect:non-scaling-stroke}.canvas-wrap g.selected>* {stroke:#0f172a;stroke-width:3}.canvas-wrap text {stroke:none;paint-order:stroke;pointer-events:none}.inspector {display:grid;gap:.6rem;align-content:start;max-height:70vh;overflow:auto;padding:.5rem;border:1px solid var(--border-color,#cbd5e1)}label {display:grid;gap:.3rem;min-width:0}.check {display:flex;gap:.5rem;align-items:center}input:not([type=checkbox]),select {box-sizing:border-box;width:100%;min-width:0;max-width:100%}fieldset {min-width:0;border:1px solid var(--border-color,#cbd5e1);border-radius:.3rem}.measurement {display:flex;gap:.7rem;flex-wrap:wrap;align-items:end}.measurement label {max-width:12rem}button {white-space:normal;overflow-wrap:anywhere;max-width:100%}@media(max-width:900px){.editor-grid {grid-template-columns:minmax(0,1fr)}.inspector {max-height:none}.canvas-wrap svg {height:45vh;min-height:16rem}.editor-toolbar>* {max-width:100%}}
input[type=checkbox] {width:1rem;min-width:1rem;flex:0 0 auto;margin:.15rem 0 0}
</style>
<style scoped>
@media print{.editor-toolbar,.inspector,.measurement,.canvas-help {display:none!important}.editor-grid {display:block}.canvas-wrap {border:0;background:white}.canvas-wrap svg {height:auto;min-height:0;max-width:100%}}
</style>
