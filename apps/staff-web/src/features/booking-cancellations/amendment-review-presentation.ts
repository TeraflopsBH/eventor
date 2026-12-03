import type {SupportedLocale} from "../../i18n";

/** Format recorded decimal text without converting its integer part to Number. */
export function formatRecordedMoney(value:string|number,currency:string,locale:SupportedLocale):string{
 const raw=String(value),match=/^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
 if(!match)return `${raw} ${currency}`;
 try{
  const minimum=new Intl.NumberFormat(locale,{style:"currency",currency}).resolvedOptions().minimumFractionDigits??0;
  const fraction=(match[3]??"").padEnd(minimum,"0"),scale=fraction.length;
  if(scale>20)return `${raw} ${currency}`;
  const integer=BigInt(match[1]!+match[2]!);
  const signed=integer===0n&&match[1]==="-"?-0:integer;
  return new Intl.NumberFormat(locale,{style:"currency",currency,minimumFractionDigits:scale,maximumFractionDigits:scale})
   .formatToParts(signed).map(part=>part.type==="fraction"?fraction:part.value).join("");
 }catch{return `${raw} ${currency}`;}
}
