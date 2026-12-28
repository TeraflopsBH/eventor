import {formatDateTime} from '../../i18n/format.ts';

// Date/Intl provide the timezone presentation. Retain PostgreSQL's remaining
// three fractional digits when comparing or resaving exact stored instants.
export function normalizePlanInstant(value:string):string{
 if(!value)return '';
 const date=new Date(value),fraction=/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1]??'';
 if(!Number.isFinite(date.getTime())||fraction.length>6)return value;
 return date.toISOString().replace(/(\.\d{3})Z$/,'$1'+fraction.padEnd(6,'0').slice(3)+'Z');
}
export function planInstantMicroseconds(value:string):bigint|null{
 const date=new Date(value),fraction=/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1]??'';
 if(!Number.isFinite(date.getTime())||fraction.length>6)return null;
 return BigInt(date.getTime())*1000n+BigInt(fraction.padEnd(6,'0').slice(3));
}
export function formatPlanInstant(value:string|null,locale:string,timeZone:string):string{
 if(!value)return '—';
 const date=new Date(value),precise=planInstantMicroseconds(value);
 if(precise===null)return '—';
 const parts=Object.fromEntries(new Intl.DateTimeFormat(locale,{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p=>[p.type,p.value]));
 const fraction=(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1]??'').padEnd(6,'0').replace(/0+$/,'');
 if(parts.second==='00'&&!fraction)return formatDateTime(value,locale,{timeZone});
 const base=locale==='bs-BA'?parts.day+'.'+parts.month+'.'+parts.year+' '+parts.hour+':'+parts.minute+':'+parts.second:
  new Intl.DateTimeFormat(locale,{timeZone,dateStyle:'medium',timeStyle:'medium',hourCycle:'h23'}).format(date);
 return base+(fraction?'.'+fraction:'');
}
