// Bounded offline tournament preparation only: never claims game input or wins.
export const TOURNAMENT_KIND="offline_tournament_plan";
export function tournamentPlan(v){
  return !!v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===4&&
    v.platform==="steam"&&v.mode==="offline_local_tournament"&&v.player===1&&
    v.settings==="max_participants_very_hard";
}
export function tournamentCommand(input){
  if(typeof input!=="string"||input.length>350)return null;
  const s=input.trim().replace(/^(?:hey\s+)?athena[,\s]+/i,"");
  const m=/^(?:start|open|launch) (.{1,100}?) (?:on|from) steam(?:,? on (?:my |the )?(desktop|pc|computer|laptop))?(?:\s+and\s+|[.,;]\s*)(?:a )?play (?:a )?local tournament,? offline(?: by yourself)? as player (?:one|1)[.!]?\s*(?:max(?:imum)? participants and very hard (?:cpu )?difficulty)[.!]?$/i.exec(s);
  if(!m)return null;
  if(!/^[\p{L}\p{N}][\p{L}\p{N} ._:+()!&'-]*$/u.test(m[1]))return {action:"invalid"};
  const app=/^(?:naruto )?storm connections$/i.test(m[1])?"NARUTO X BORUTO Ultimate Ninja STORM CONNECTIONS":m[1];
  return {action:"offline_tournament",app,label:"my "+(m[2]?.toLowerCase()||"desktop"),tournament:{platform:"steam",mode:"offline_local_tournament",player:1,settings:"max_participants_very_hard"}};
}
