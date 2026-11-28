import {useEffect,useState} from "react";
import {apiGet,apiPost} from "@/lib/api";
import i18n from "@/lib/i18n";
type Sidebars={navigation:boolean;chat:boolean};
type SidebarError=""|"load"|"save";
export function useSidebarPreference(name:keyof Sidebars){
  const [collapsed,setCollapsed]=useState(false),[loading,setLoading]=useState(true),[errorCode,setErrorCode]=useState<SidebarError>("");
  useEffect(()=>{let live=true;apiGet<Sidebars>("/sidebar").then(x=>{if(live)setCollapsed(x[name]===true);}).catch(()=>{if(live)setErrorCode("load");}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[name]);
  async function toggle(){if(loading)return;const value=!collapsed;setCollapsed(value);setLoading(true);try{await apiPost("/sidebar",{name,collapsed:value});setErrorCode("");}catch{setCollapsed(!value);setErrorCode("save");}finally{setLoading(false);}}
  return {collapsed,loading,error:errorCode?i18n.t(`sidebar.${errorCode}`):"",toggle};
}
