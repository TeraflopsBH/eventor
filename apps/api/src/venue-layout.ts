import type {LayoutGeometry,LayoutPoint,VenueLayoutDocument} from '../../../packages/contracts/venue-layout.js';
import {isUuid} from './uuid.js';

export class InvalidVenueLayout extends Error {}
function fail(message:string):never {throw new InvalidVenueLayout(message);}
const record=(value:unknown,keys:string[]):Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value))return fail('Expected a native layout object.');
  const row=value as Record<string,unknown>;
  if(Object.keys(row).length!==keys.length||keys.some(key=>!Object.hasOwn(row,key)))return fail('Only documented native layout fields are accepted.');
  return row;
};
const number=(value:unknown,min:number,max:number):number=>{
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)return fail('Layout coordinates and measurements must be finite and within bounds.');
  return value;
};
const text=(value:unknown,max:number,empty=false):string=>{
  if(typeof value!=='string'||value.length>max||(!empty&&!value.trim())||/[\p{Cc}\p{Cs}]/u.test(value))return fail('Invalid native layout label.');
  return value;
};
const flag=(value:unknown):boolean=>typeof value==='boolean'?value:fail('Expected a layout boolean.');
const id=(value:unknown):string=>typeof value==='string'&&isUuid(value)?value.toLowerCase():fail('Expected a stable layout identifier.');
const kinds=['space_boundary','region','feature','row','row_segment','table','seat','floor_position','capacity_pool','label','path'];
const features=['wall','column','entrance','exit','passage','stage','service','other'];

function validatePolygon(points:LayoutPoint[]):void {
  const cross=(a:LayoutPoint,b:LayoutPoint,c:LayoutPoint)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const on=(a:LayoutPoint,b:LayoutPoint,p:LayoutPoint)=>Math.abs(cross(a,b,p))<1e-8
    &&p.x>=Math.min(a.x,b.x)&&p.x<=Math.max(a.x,b.x)&&p.y>=Math.min(a.y,b.y)&&p.y<=Math.max(a.y,b.y);
  let area=0;
  for(let i=0;i<points.length;i++){
    const a=points[i]!,b=points[(i+1)%points.length]!;area+=a.x*b.y-b.x*a.y;
    for(let j=i+1;j<points.length;j++){
      if(j===i+1||(i===0&&j===points.length-1))continue;
      const c=points[j]!,d=points[(j+1)%points.length]!;
      if((cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b))
        fail('Native polygons cannot intersect themselves.');
    }
  }
  if(Math.abs(area)<1e-8)fail('Native polygons need a non-zero enclosed area.');
}

/** Bounds after rotation, rather than screen pixels or inferred physical dimensions. */
export function layoutGeometryBounds(geometry:LayoutGeometry,rotation:number):{left:number;top:number;right:number;bottom:number}{
  const points:LayoutPoint[]=geometry.type==='polygon'||geometry.type==='polyline'?geometry.points
    :geometry.type==='point'?[geometry]:[{x:geometry.x,y:geometry.y},{x:geometry.x+geometry.width,y:geometry.y},
      {x:geometry.x+geometry.width,y:geometry.y+geometry.height},{x:geometry.x,y:geometry.y+geometry.height}];
  const left=Math.min(...points.map(p=>p.x)),right=Math.max(...points.map(p=>p.x));
  const top=Math.min(...points.map(p=>p.y)),bottom=Math.max(...points.map(p=>p.y));
  const cx=(left+right)/2,cy=(top+bottom)/2,angle=rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
  if(geometry.type==='ellipse'){
    const dx=Math.hypot(geometry.width/2*c,geometry.height/2*s),dy=Math.hypot(geometry.width/2*s,geometry.height/2*c);
    return {left:cx-dx,right:cx+dx,top:cy-dy,bottom:cy+dy};
  }
  const rotated=points.map(p=>({x:cx+(p.x-cx)*c-(p.y-cy)*s,y:cy+(p.x-cx)*s+(p.y-cy)*c}));
  return {left:Math.min(...rotated.map(p=>p.x)),right:Math.max(...rotated.map(p=>p.x)),top:Math.min(...rotated.map(p=>p.y)),bottom:Math.max(...rotated.map(p=>p.y))};
}

/** Untrusted JSON boundary; return a fresh typed value, never arbitrary SVG/attributes. */
export function validateVenueLayout(value:unknown):VenueLayoutDocument {
  const doc=record(value,['schemaVersion','viewBox','calibration','layers','objects']);
  if(doc.schemaVersion!==1)fail('Unsupported native layout version.');
  const box=record(doc.viewBox,['width','height']);
  const width=number(box.width,1,1000000),height=number(box.height,1,1000000);
  const point=(value:unknown):LayoutPoint=>{const p=record(value,['x','y']);return{x:number(p.x,0,width),y:number(p.y,0,height)};};
  let calibration:VenueLayoutDocument['calibration']=null;
  if(doc.calibration!==null){const m=record(doc.calibration,['from','to','distanceMillimetres']);
    const from=point(m.from),to=point(m.to);
    if(Math.hypot(to.x-from.x,to.y-from.y)<0.000001)fail('Calibration needs two distinct measured points.');
    calibration={from,to,distanceMillimetres:number(m.distanceMillimetres,0.001,1000000000)};
  }
  if(!Array.isArray(doc.layers)||doc.layers.length<1||doc.layers.length>16)fail('A layout needs between one and sixteen native layers.');
  const layers=(doc.layers as unknown[]).map(value=>{const l=record(value,['id','label','visible','locked']);return{id:id(l.id),label:text(l.label,120),visible:flag(l.visible),locked:flag(l.locked)};});
  const layerIds=new Set(layers.map(l=>l.id));if(layerIds.size!==layers.length)fail('Layer identifiers must be unique.');
  if(!Array.isArray(doc.objects)||doc.objects.length>1000)fail('A native draft supports at most one thousand objects.');
  const objects=(doc.objects as unknown[]).map(value=>{
    const o=record(value,['id','layerId','parentId','kind','featureKind','label','number','color','rotation','locked','geometry']);
    const objectId=id(o.id),layerId=id(o.layerId),parentId=o.parentId===null?null:id(o.parentId);
    if(!layerIds.has(layerId))fail('Each object must use an existing layer.');
    if(typeof o.kind!=='string'||!kinds.includes(o.kind))fail('Unknown native object kind.');
    if(o.kind==='feature'?(typeof o.featureKind!=='string'||!features.includes(o.featureKind)):o.featureKind!==null)fail('Feature meaning must be explicit and separate from assignable objects.');
    const rotation=number(o.rotation,0,359.999999);
    if(typeof o.color!=='string'||!/^#[a-fA-F0-9]{6}$/.test(o.color))fail('Use a native solid color.');
    if(!o.geometry||typeof o.geometry!=='object')fail('Native geometry is required.');
    const raw=o.geometry as Record<string,unknown>;let geometry:LayoutGeometry;
    if(raw.type==='rectangle'||raw.type==='ellipse'){
      record(raw,['type','x','y','width','height']);geometry={type:raw.type,x:number(raw.x,0,width),y:number(raw.y,0,height),width:number(raw.width,0.001,width),height:number(raw.height,0.001,height)};
    }else if(raw.type==='point'){
      record(raw,['type','x','y']);geometry={type:'point',x:number(raw.x,0,width),y:number(raw.y,0,height)};
    }else if(raw.type==='polygon'||raw.type==='polyline'){
      record(raw,['type','points']);if(!Array.isArray(raw.points)||raw.points.length<(raw.type==='polygon'?3:2)||raw.points.length>128)fail('Invalid native point sequence.');
      const points=(raw.points as unknown[]).map(point),distinct=new Set(points.map(p=>`${p.x}:${p.y}`)).size;
      if(distinct<(raw.type==='polygon'?3:2)||(raw.type==='polygon'&&distinct!==points.length))fail('Native geometry needs distinct points.');
      if(raw.type==='polygon')validatePolygon(points);
      geometry={type:raw.type,points};
    }else return fail('Raw SVG, paths and unknown geometry are not accepted.');
    if((o.kind==='label')!==(geometry.type==='point')||(o.kind==='path')!==(geometry.type==='polyline'))fail('Labels and paths require their own native geometry.');
    const bounds=layoutGeometryBounds(geometry,rotation),epsilon=0.0000001;
    if(bounds.left<-epsilon||bounds.top<-epsilon||bounds.right>width+epsilon||bounds.bottom>height+epsilon)fail('Rotated native geometry must fit inside the plan.');
    return {id:objectId,layerId,parentId,kind:o.kind as VenueLayoutDocument['objects'][number]['kind'],
      featureKind:o.featureKind as VenueLayoutDocument['objects'][number]['featureKind'],label:text(o.label,160),number:text(o.number,32,true),
      color:o.color.toLowerCase(),rotation,locked:flag(o.locked),geometry};
  });
  const byId=new Map(objects.map(o=>[o.id,o]));if(byId.size!==objects.length)fail('Object identifiers must be unique.');
  const locators=new Set<string>();
  for(const object of objects){
    let parent=object.parentId;const visited=new Set([object.id]);
    while(parent!==null){if(visited.has(parent))fail('Object hierarchy cannot contain cycles.');visited.add(parent);const next=byId.get(parent);if(!next)fail('Object parent must exist in this revision.');parent=next.parentId;}
    if(object.number){const locator=JSON.stringify([object.parentId,object.number]);if(locators.has(locator))fail('Display numbers must be unique within their parent scope.');locators.add(locator);}
  }
  return {schemaVersion:1,viewBox:{width,height},calibration,layers,objects};
}
