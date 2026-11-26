import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {parseSkillMd} from "./format.js";
import type {Skill} from "../types.js";

/** Snapshot data for review, never execute downloaded code or follow filesystem links. */
export function inspectQuarantinedSkill(userDir:string,id:string) {
 if(!/^[a-z0-9-]+--[a-z0-9_.-]+--[a-f0-9]{12}$/.test(id) || id.length>180) throw new Error("Ungültige Quarantäne-ID.");
 const root=path.join(userDir,"skill-quarantine"), container=path.join(root,id), repo=path.join(container,"repository");
 for(const p of [root,container,repo]) {const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink())throw new Error("Unsicherer Quarantänepfad.");}
 const metaPath=path.join(container,"automaton-review.json");const ms=fs.lstatSync(metaPath);if(!ms.isFile()||ms.isSymbolicLink()||ms.size>16384)throw new Error("Ungültige Metadaten.");
 const meta=JSON.parse(fs.readFileSync(metaPath,"utf8")) as {name:string;repository:string;commit:string;status:string;enabled:boolean};
 if(!/^[A-Za-z0-9-]{1,64}$/.test(meta.name)||!/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(meta.repository)||!/^[a-f0-9]{40}$/.test(meta.commit)||!id.endsWith(`--${meta.commit.slice(0,12)}`)||meta.status!=="review_required"||meta.enabled!==false)throw new Error("Ungültige Quarantäne-Metadaten.");
 const entries:{name:string;bytes:Buffer}[]=[];let total=0;
 function walk(dir:string,prefix:string){for(const item of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){if(item.name==="."||item.name===".."||/[<>:"\\|?*\x00-\x1f]/.test(item.name)||/[ .]$/.test(item.name))throw new Error("Unsicherer Dateiname.");const rel=prefix?`${prefix}/${item.name}`:item.name;if(rel.length>200)throw new Error("Pfad zu lang.");const full=path.join(dir,item.name),stat=fs.lstatSync(full);if(stat.isSymbolicLink())throw new Error("Links in Quarantäne sind nicht erlaubt.");if(stat.isDirectory())walk(full,rel);else if(stat.isFile()&&stat.nlink===1){if(stat.size>2*1024*1024||entries.length>=200||(total+=stat.size)>12*1024*1024)throw new Error("Skill überschreitet das Größenlimit.");entries.push({name:rel,bytes:fs.readFileSync(full)});}else throw new Error("Ungültige Skill-Datei.");}}
 walk(repo,"");const manifest=entries.find(e=>e.name==="SKILL.md");if(!manifest||manifest.bytes.length>65536)throw new Error("SKILL.md fehlt.");const content=manifest.bytes.toString("utf8");const parsed=parseSkillMd(content,`/repo/${meta.name}/SKILL.md`,"git");if(!parsed||parsed.name!==meta.name||!parsed.instructions.trim()||parsed.instructions.length>10000||content.includes("\0"))throw new Error("Skill-Struktur ungültig.");
 const hash=createHash("sha256");for(const e of entries.sort((a,b)=>a.name.localeCompare(b.name))){hash.update(`${Buffer.byteLength(e.name)}:${e.name}:${e.bytes.length}:`);hash.update(e.bytes);}return {id,repo,meta,digest:hash.digest("hex"),preview:content,files:entries.length,parsed};
}
export function activeSkill(parsed:Skill,activeDir:string):Skill {return {...parsed,path:path.join(activeDir,"SKILL.md"),source:"git",enabled:false,autoActivate:false};}
