// A bounded, consented game tracker. No input injection or ranked autoplay.
// External play requires a documented publisher-permitted adapter (none installed).
export const GAME_KIND="mobile_game_tracking";
export const GAME_MODES=["ranked","pride_ranked","practice","local","casual"];
export function gamePlan(v){
  return !!v&&typeof v==="object"&&!Array.isArray(v)&&(Object.keys(v).length===2||Object.keys(v).length===3&&v.engine==="builtin_practice"&&v.mode==="practice")&&
    Number.isInteger(v.matches)&&v.matches>=1&&v.matches<=20&&GAME_MODES.includes(v.mode);
}
const matchWords=["zero","one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve","thirteen","fourteen","fifteen","sixteen","seventeen","eighteen","nineteen","twenty"];
export function mobileGameCommand(input){
  if(typeof input!=="string"||input.length>220)return null;
  const m=/^(?:(?:hey +)?athena[, ]+)?(?:(?:open|start|launch) and )?(play|track|prepare) (\d{1,3}|[a-z]+) (?:(pride ranked|ranked|practice|local|casual) )?match(?:es)? (?:of|in) (.{1,100}?) on (.{1,48})[.!]?$/i.exec(input.trim());
  if(!m)return null;
  const count=/^\d+$/.test(m[2])?Number(m[2]):m[2].toLowerCase()==="a"?1:matchWords.indexOf(m[2].toLowerCase());
  const mode=m[3]?.toLowerCase().replace(" ","_")||"unspecified";
  const game={matches:count,mode};
  const app=m[4].trim(),label=m[5].replace(/[.!]$/,"").trim();
  if(!Number.isInteger(count)||count<1||count>20||(!gamePlan(game)&&mode!=="unspecified")||!/^\p{L}[\p{L}\p{N} ._:+()!&'-]*$/u.test(app)||!/^[a-z0-9 _.-]{1,48}$/i.test(label))return {action:"invalid"};
  if(mode==="unspecified"&&m[1].toLowerCase()!=="play")return {action:"invalid"};
  if(m[1].toLowerCase()==="play"&&app.toLowerCase()==="athena practice"&&game.mode==="practice")
    return {action:"track_mobile_game",app:"Athena Practice",label,game:{...game,engine:"builtin_practice"}};
  return {action:m[1].toLowerCase()==="play"?"play_mobile_game":"track_mobile_game",app,label,game};
}
export function builtinPractice(app,game){return app==="Athena Practice"&&gamePlan(game)&&game.mode==="practice"&&game.engine==="builtin_practice";}
// Original, deterministic local take-token exercise. Never a simulation of a named third-party title.
export function practiceMatch(id,sequence){
  if(!/^[a-f0-9]{24}$/.test(id)||!Number.isInteger(sequence)||sequence<1||sequence>20)throw Error("Invalid practice match");
  const seed=parseInt(id.slice(0,4),16)+sequence*7;
  const initial=12+seed%11;let remaining=initial,athena=sequence%2===1,turn=0;const moves=[];
  while(remaining>0){
    const count=Math.min(remaining,athena?(remaining%4||1):(1+(seed+turn*3+remaining)%3));
    remaining-=count;moves.push({player:athena?"Athena":"Practice opponent",count,remaining});
    if(remaining===0)return {initial,moves,result:athena?"win":"loss"};
    athena=!athena;turn++;
  }
}
export const gameResult=x=>["win","loss","draw"].includes(x);
export function appendMatch(progress,plan,sequence,result){
  if(!gamePlan(plan)||!Array.isArray(progress)||progress.length>plan.matches||
    progress.some(x=>!gameResult(x))||!Number.isInteger(sequence)||sequence<1||!gameResult(result))throw Error("Invalid match report");
  if(sequence===progress.length&&progress[sequence-1]===result)return {progress,duplicate:true};
  if(sequence!==progress.length+1||sequence>plan.matches)throw Error("Game progress out of sequence");
  return {progress:[...progress,result],duplicate:false};
}
export function gameSummary(progress,plan){
  if(!gamePlan(plan)||!Array.isArray(progress)||progress.length>plan.matches||progress.some(x=>!gameResult(x)))throw Error("Invalid game progress");
  return {reported:progress.length,requested:plan.matches,wins:progress.filter(x=>x==="win").length,
    losses:progress.filter(x=>x==="loss").length,draws:progress.filter(x=>x==="draw").length,
    evidence:plan.engine==="builtin_practice"?"deterministic_practice_receipt":"owner_reported"};
}
