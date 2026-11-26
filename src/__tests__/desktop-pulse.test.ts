import {describe,it,expect,vi} from "vitest";
import {generatePulse,searchPulseNews} from "../desktop-pulse.js";
import type {LocalProvider} from "../local-provider.js";
const now=Date.UTC(2026,10,26);const valid={objectID:"123",title:"New AI model",created_at_i:Math.floor(now/1000)-3600,url:"https://example.org/story"};
describe("real Pulse news handling",()=>{
 it("queries only a fixed news endpoint, rejects stale and unsafe data and deduplicates",async()=>{
  const fetcher=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({hits:[valid,valid,{...valid,objectID:"124",created_at_i:1},{...valid,objectID:"125",url:"javascript:alert(1)"},{...valid,objectID:"../../x"}]}),{status:200}));
  const rows=await searchPulseNews(["models","agents"],now,fetcher as typeof fetch);
  expect(rows).toHaveLength(2);expect(rows[0]).toMatchObject({title:"New AI model",discussionUrl:"https://news.ycombinator.com/item?id=123",articleUrl:"https://example.org/story"});expect(rows[1].articleUrl).toBeNull();
  for(const [url,options] of fetcher.mock.calls){expect(new URL(String(url)).origin).toBe("https://hn.algolia.com");expect(options.redirect).toBe("error");expect(JSON.stringify(options)).not.toContain("Authorization")}
 });
 it("does not generate when retrieval fails or returns no recent news",async()=>{
  await expect(searchPulseNews(["models"],now,vi.fn().mockRejectedValue(new Error("offline")) as typeof fetch)).rejects.toThrow("nicht vollständig");
  const complete=vi.fn();const p={model:"fake",complete,getMonthlyEstimate:()=>0} as LocalProvider;
  await expect(generatePulse({topics:["models"],depth:"simple"},p,async()=>[])).rejects.toThrow("keine aktuellen Meldungen");expect(complete).not.toHaveBeenCalled();
 });
 it("rejects fabricated source IDs and invalid output",async()=>{
  const p={model:"fake",getMonthlyEstimate:()=>0,complete:vi.fn().mockResolvedValue({completion:{choices:[{message:{content:'{"items":[{"title":"x","summary":"y","sourceIds":[99]}]}'}}]}})} as unknown as LocalProvider;
  const search=async()=>[{id:1,title:"x",publishedAt:new Date(now).toISOString(),discussionUrl:"https://news.ycombinator.com/item?id=123",articleUrl:null}];
  await expect(generatePulse({topics:["models"],depth:"detailed"},p,search)).rejects.toThrow("ungültige Quellenangaben");
  await expect(generatePulse({topics:["models"],depth:"simple",source:"injected"},p,search)).rejects.toThrow("Interesse");
 });
});
