// Labels for DSH and Polaris tools. Add labels for other installed tools with extraToolLabels / extraToolFunctions in private settings. Unknown tools use a bounded name.
import {localSetting} from '../settings.mjs';
function extras(key,valid){
 try{
  const entries=Object.entries(localSetting(key,{}));
  if(entries.some(([name,value])=>!/^[a-z][a-z0-9_]{0,80}$/.test(name)||Object.hasOwn(Object.prototype,name)||!valid(value)))throw Error();
  return Object.fromEntries(entries);
 }catch{console.warn('Optional SITREP tool settings unavailable: '+key);return {};}
}
export const TOOL_LABELS={
  ...extras('extraToolLabels',value=>typeof value==='string'&&value.length>0&&value.length<=80),
  "ask_user_question": "user question",
  "cmps_role": "CMPS roles",
  "create_goal": "create goal",
  "edit": "edit",
  "exit_plan_mode": "plan review",
  "get_goal": "get goal",
  "glob": "file search",
  "grep": "text search",
  "interrupt_agent": "interrupt agent",
  "job_kill": "job kill",
  "job_list": "job list",
  "job_output": "job output",
  "list_agents": "list agents",
  "list_mcp_resource_templates": "MCP resource templates",
  "list_mcp_resources": "MCP resource list",
  "ppis_memory": "PPIS memory",
  "ppis_review": "PPIS review",
  "present": "present",
  "pwsh": "PowerShell",
  "qq_group_meme": "qq group meme",
  "read": "read",
  "read_image": "read image",
  "read_mcp_resource": "MCP resource reader",
  "schedule_create": "schedule create",
  "schedule_delete": "schedule delete",
  "schedule_list": "schedule list",
  "schedule_update": "schedule update",
  "screen_capture": "screen capture",
  "screen_list": "screen list",
  "send_message": "send message",
  "session_event_read": "session event read",
  "session_event_search": "session event search",
  "session_event_trace": "session event trace",
  "session_search": "session search",
  "session_trace": "session trace",
  "skill": "skill",
  "subagent": "subagent",
  "subagent_fork": "subagent fork",
  "todo_write": "task checklist",
  "tts_generate_file": "audio file generator",
  "update_goal": "update goal",
  "web_fetch": "web page reader",
  "web_search": "web search",
  "workflow": "workflow",
  "working_directory": "working directory",
  "write": "write"
};
export const TOOL_FUNCTIONS={
  ...extras('extraToolFunctions',value=>typeof value?.field==='string'&&Array.isArray(value.values)&&value.values.every(text=>typeof text==='string')),
  "cmps_role": {
    "field": "action",
    "values": [
      "status",
      "switch",
      "reset"
    ]
  },
  "list_agents": {
    "field": "scope",
    "values": [
      "children",
      "descendants"
    ]
  },
  "ppis_memory": {
    "field": "action",
    "values": [
      "search",
      "get",
      "create",
      "correct",
      "set_tier",
      "set_emotion"
    ]
  },
  "ppis_review": {
    "field": "action",
    "values": [
      "run",
      "finish",
      "enable",
      "disable",
      "status"
    ]
  },
  "qq_group_meme": {
    "field": "action",
    "values": [
      "search",
      "send"
    ]
  },
  "update_goal": {
    "field": "action",
    "values": [
      "edit",
      "pause",
      "resume",
      "complete",
      "blocked"
    ]
  }
};
