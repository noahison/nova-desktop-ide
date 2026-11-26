import {afterEach,describe,it,expect,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {HashRouter} from "react-router-dom";
import Chat from "./Chat";
import {ModeProvider} from "@/lib/mode";
function reply(x:unknown){return new Response(JSON.stringify(x),{status:200,headers:{"content-type":"application/json"}})}
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks()});
describe("Chat-Sidebar",()=>{
 it("klappt per Schalter und Shortcut ein und speichert den Zustand",async()=>{
  let collapsed=false;
  const fetcher=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input),method=init?.method??"GET";
   if(url.endsWith("/sidebar")){if(method==="POST") collapsed=JSON.parse(String(init?.body)).collapsed; return reply({navigation:false,chat:collapsed})}
   if(url.endsWith("/mode"))return reply({mode:"simple"});
   return reply([]);
  }); vi.stubGlobal("fetch",fetcher);
  render(<HashRouter><ModeProvider><Chat/></ModeProvider></HashRouter>);
  const close=await screen.findByRole("button",{name:"Chatleiste einklappen"});
  await waitFor(()=>expect((close as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(close);
  await screen.findByRole("button",{name:"Chatleiste ausklappen"});
  await waitFor(()=>expect(collapsed).toBe(true));
  await waitFor(()=>expect((screen.getByRole("button",{name:"Chatleiste ausklappen"}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.keyDown(window,{key:"B",ctrlKey:true,shiftKey:true});
  await screen.findByRole("button",{name:"Chatleiste einklappen"});
  await waitFor(()=>expect(collapsed).toBe(false));
 });
 it("erstellt und benennt Chats um und sendet mit automatischer Auswahl",async()=>{
  let chats:{id:string;name:string}[]=[];let messages:{role:string;text:string}[]=[];
  const fetcher=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{const url=String(input),method=init?.method??"GET",body=init?.body?JSON.parse(String(init.body)):{};
    if(url.endsWith("/mode"))return reply({mode:"simple"});
    if(url.endsWith("/agents"))return reply([]);
    if(url.endsWith("/chats")&&method==="GET")return reply(chats);
    if(url.endsWith("/chats")&&method==="POST"){const c={id:"abc",name:"Neuer Chat"};chats=[c];return reply(c)}
    if(url.endsWith("/chats/rename")){chats=[{id:body.id,name:body.name}];return reply({saved:true})}
    if(url.includes("/chats/files?"))return reply([]);
    if(url.includes("/chats/messages?"))return reply(messages);
    if(url.endsWith("/chat")){messages=[{role:"user",text:body.text},{role:"assistant",text:"Antwort"}];return reply({answer:"Antwort",agent:null})}
    return reply([]);
  });vi.stubGlobal("fetch",fetcher);
  render(<HashRouter><ModeProvider><Chat/></ModeProvider></HashRouter>);await screen.findByText("Beginne einen neuen Chat.");
  expect((screen.getByLabelText("Assistent") as HTMLSelectElement).value).toBe("automatic");
  fireEvent.click(screen.getByText("+ Neuer Chat"));await screen.findByText("Umbenennen");fireEvent.click(screen.getByText("Umbenennen"));fireEvent.change(screen.getByLabelText("Neuer Chatname"),{target:{value:"Projekt A"}});fireEvent.click(screen.getByText("Speichern"));await screen.findAllByText("Projekt A");
  fireEvent.change(screen.getByLabelText("Nachricht"),{target:{value:"Hallo"}});fireEvent.click(screen.getByText("Senden"));await screen.findByText("Antwort");
  const call=fetcher.mock.calls.find(([u])=>String(u).endsWith("/api/chat"));expect(JSON.parse(String(call?.[1]?.body))).toEqual({text:"Hallo",chatId:"abc",automatic:true});
  expect(screen.getByText(/an den KI-Anbieter übertragen/)).toBeTruthy();
 });
});
