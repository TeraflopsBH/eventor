export const staffEnrollmentPath="/staff-enrollments";
const tokenPattern=/^evse1_[A-Za-z0-9_-]{43}$/;
export function consumeStaffEnrollment(location:Pick<Location,"href"|"origin"|"pathname"|"hash"|"search">,history:Pick<History,"replaceState">){
 if(location.pathname.replace(/\/$/,"")!==staffEnrollmentPath)return {token:null as string|null,invalid:false};
 let token:string|null=null;
 try{const url=new URL(location.href),fragment=new URLSearchParams(url.hash.slice(1)),value=fragment.get("token");
  if(url.origin===location.origin&&!url.username&&!url.password&&!url.search&&Array.from(fragment.keys()).length===1&&value&&tokenPattern.test(value))token=value;
 }catch{/* Invalid capability is never retained. */}
 const invalid=Boolean(location.hash||location.search)&&!token;
 history.replaceState(null,"",staffEnrollmentPath);return {token,invalid};
}
export function staffEnrollmentResumePath(token:string|null):string{return token&&tokenPattern.test(token)?`${staffEnrollmentPath}#${new URLSearchParams({token})}`:staffEnrollmentPath;}
