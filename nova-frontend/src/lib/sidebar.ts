import {useEffect,useState} from "react";
import {apiGet,apiPost} from "@/lib/api";
type Sidebars={navigation:boolean;chat:boolean};
export function useSidebarPreference(name:keyof Sidebars){
  const [collapsed,setCollapsed]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState("");
  useEffect(()=>{let live=true;apiGet<Sidebars>("/sidebar").then(x=>{if(live)setCollapsed(x[name]===true);}).catch(()=>{if(live)setError("Seitenleistenstatus konnte nicht geladen werden.");}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[name]);
  async function toggle(){if(loading)return;const value=!collapsed;setCollapsed(value);setLoading(true);try{await apiPost("/sidebar",{name,collapsed:value});setError("");}catch{setCollapsed(!value);setError("Seitenleistenstatus konnte nicht gespeichert werden.");}finally{setLoading(false);}}
  return {collapsed,loading,error,toggle};
}
