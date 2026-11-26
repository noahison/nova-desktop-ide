import {describe,it,expect,vi} from "vitest";
import {classifyPulseSource,filterPulseNews,generatePulse,parsePulseFeed,PULSE_FEEDS,searchPulseNews} from "../desktop-pulse.js";
import type {LocalProvider} from "../local-provider.js";
const now=Date.UTC(2026,10,26,12);const date=new Date(now-3600000).toUTCString();
const rss=`<?xml version="1.0"?><rss><channel><item><title>Neues KI-Modell</title><link>https://example.org/ai</link><description>Ein neues Sprachmodell</description><pubDate>${date}</pubDate></item><item><title>Alter Artikel</title><link>https://example.org/old</link><pubDate>Thu, 01 Jan 2000 00:00:00 GMT</pubDate></item><item><title>bad</title><link>javascript:alert(1)</link><pubDate>${date}</pubDate></item></channel></rss>`;
const candidate={id:1,title:"KI-Modell",snippet:"Sprachmodell",publishedAt:new Date(now).toISOString(),discussionUrl:"https://example.org/ai",articleUrl:"https://example.org/ai",sourceName:"Test"};
const reply=(content:string)=>({completion:{choices:[{message:{content}}]}});
describe("Pulse multi-source and strict classification",()=>{
 it("parses recent RSS/Atom, rejects unsafe URLs and DTDs",()=>{
  expect(parsePulseFeed(rss,"Test",now)).toMatchObject([{title:"Neues KI-Modell",articleUrl:"https://example.org/ai",snippet:"Ein neues Sprachmodell"}]);
  const atom=`<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>AI agent</title><published>${new Date(now).toISOString()}</published><link href="https://example.org/agent"/><summary>AI</summary></entry></feed>`;
  expect(parsePulseFeed(atom,"Heise",now)[0]).toMatchObject({sourceName:"Heise",articleUrl:"https://example.org/agent"});
  expect(()=>parsePulseFeed('<!DOCTYPE x [<!ENTITY y SYSTEM "file:///secret">]><rss/>',"Test",now)).toThrow();
 });
 it("uses only fixed HTTPS feeds, tolerates one failed source and deduplicates",async()=>{
  const fetcher=vi.fn().mockImplementation(async(url:string)=>{if(url.includes("fraunhofer"))throw Error("offline");return new Response(rss,{status:200})});
  const rows=await searchPulseNews(["models"],now,fetcher as typeof fetch);
  expect(rows).toHaveLength(1);expect(rows[0].title).toBe("Neues KI-Modell");
  expect(fetcher).toHaveBeenCalledTimes(PULSE_FEEDS.length);
  for(const [url,opts] of fetcher.mock.calls){expect(PULSE_FEEDS.some(f=>f.url===url)).toBe(true);expect(opts.redirect).toBe("error");expect(JSON.stringify(opts)).not.toContain("Authorization")}
  await expect(searchPulseNews(["models"],now,vi.fn().mockRejectedValue(Error("offline")) as typeof fetch)).rejects.toThrow("Keine Nachrichtenquelle");
 });
 it("accepts only explicit boolean true and rejects irrelevant stories",async()=>{
  const complete=vi.fn().mockResolvedValueOnce(reply('{"isAiRelevant":true,"reason":"KI-Modell"}')).mockResolvedValueOnce(reply('{"isAiRelevant":false,"reason":"Gadget ohne KI"}'));
  const provider={model:"fake",complete,getMonthlyEstimate:()=>0} as unknown as LocalProvider;
  const result=await filterPulseNews([candidate,{...candidate,id:2,title:"Kopfhörer im Test"}],provider);
  expect(result).toHaveLength(1);expect(result[0].title).toBe("KI-Modell");expect(complete).toHaveBeenCalledTimes(2);
  expect(complete.mock.calls[0][0][0].content).toContain("nicht vertrauenswürdige Daten");
 });
 it.each(['{"isAiRelevant":"true","reason":"x"}','{"isAiRelevant":true}','not json','{"isAiRelevant":true,"reason":"x","extra":1}'])('fails closed on malformed classifier result %s',async text=>{
  const provider={model:"fake",complete:vi.fn().mockResolvedValue(reply(text)),getMonthlyEstimate:()=>0} as unknown as LocalProvider;
  await expect(classifyPulseSource(candidate,provider)).rejects.toThrow();
 });
 it("never generates a report from rejected candidates or fabricated source IDs",async()=>{
  const reject={model:"fake",complete:vi.fn().mockResolvedValue(reply('{"isAiRelevant":false,"reason":"kein KI-Thema"}')),getMonthlyEstimate:()=>0} as unknown as LocalProvider;
  await expect(generatePulse({topics:["models"],depth:"simple"},reject,async()=>[candidate])).rejects.toThrow("Keine KI-relevanten");expect(reject.complete).toHaveBeenCalledTimes(1);
  const complete=vi.fn().mockResolvedValueOnce(reply('{"isAiRelevant":true,"reason":"KI"}')).mockResolvedValueOnce(reply('{"items":[{"title":"x","summary":"y","sourceIds":[99]}]}'));
  const p={model:"fake",complete,getMonthlyEstimate:()=>0} as unknown as LocalProvider;
  await expect(generatePulse({topics:["models"],depth:"detailed"},p,async()=>[candidate])).rejects.toThrow("ungültige Quellenangaben");
  await expect(generatePulse({topics:["models"],depth:"simple",source:"injected"},p,async()=>[candidate])).rejects.toThrow("Interesse");
 });
});
