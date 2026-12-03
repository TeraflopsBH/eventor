import {ref,watch,type ComputedRef} from "vue";
import type {api,BookingPriceList,BookingCancellationPolicy,BookingApprovalPolicy} from "../../api";
export interface CommercialRevisionChoice {revisionId:string;revisionNumber:number;name:string;code:string}
export interface PriceRevisionChoice extends CommercialRevisionChoice {currency:string;taxBasis:BookingPriceList["revisions"][number]["taxBasis"]}
export function publishedRevisionChoices<T extends {revisionId:string;revisionNumber:number;state:string}>(catalogues:readonly {name:string;code:string;status:string;revisions:readonly T[]}[]):Array<T&{name:string;code:string}>{
 return catalogues.filter(catalogue=>catalogue.status==="active").flatMap(catalogue=>catalogue.revisions.filter(revision=>revision.state==="published").map(revision=>({...revision,name:catalogue.name,code:catalogue.code})));
}
export function useBookingOfferChoices(client:Pick<typeof api,"getBookingPriceLists"|"getBookingCancellationPolicies"|"getBookingApprovalPolicies">,identity:ComputedRef<string>){
 const prices=ref<PriceRevisionChoice[]>([]),cancellations=ref<CommercialRevisionChoice[]>([]),approvals=ref<CommercialRevisionChoice[]>([]),busy=ref(false),loaded=ref(false);
 let generation=0;
 function reset(){generation++;prices.value=[];cancellations.value=[];approvals.value=[];busy.value=false;loaded.value=false;}
 watch(identity,reset,{flush:"sync"});
 async function load(){
  if(busy.value)return false;const token=++generation;busy.value=true;loaded.value=false;prices.value=[];cancellations.value=[];approvals.value=[];
  try{
   const results=await Promise.allSettled([client.getBookingPriceLists(),client.getBookingCancellationPolicies(),client.getBookingApprovalPolicies()]);
   if(token!==generation)return false;
   for(const result of results)if(result.status==="rejected")throw result.reason;
   const [price,cancellation,approval]=results as [PromiseFulfilledResult<{data:BookingPriceList[]}>,PromiseFulfilledResult<{data:BookingCancellationPolicy[]}>,PromiseFulfilledResult<{data:BookingApprovalPolicy[]}>];
   const nextPrices=publishedRevisionChoices(price.value.data).map(({revisionId,revisionNumber,name,code,currency,taxBasis})=>({revisionId,revisionNumber,name,code,currency,taxBasis}));
   const nextCancellations=publishedRevisionChoices(cancellation.value.data).map(({revisionId,revisionNumber,name,code})=>({revisionId,revisionNumber,name,code}));
   const nextApprovals=publishedRevisionChoices(approval.value.data).map(({revisionId,revisionNumber,name,code})=>({revisionId,revisionNumber,name,code}));
   prices.value=nextPrices;cancellations.value=nextCancellations;approvals.value=nextApprovals;loaded.value=true;return true;
  }finally{if(token===generation)busy.value=false;}
 }
 return {prices,cancellations,approvals,busy,loaded,load,reset};
}
