import {failureCode} from "./serviceContinuity.js";

export function chatModels(env=process.env) {
  const primary=env.GEMINI_MODEL||"gemini-3.1-pro-preview";

  const names=[
    primary,
    ...String(env.ATHENA_CHAT_FALLBACK_MODELS||"")
      .split(",").map(s=>s.trim())
  ];

  return [...new Set(
    names.filter(s=>/^gemini-[a-z0-9][a-z0-9.-]{0,80}$/.test(s))
  )].slice(0,2);
}

export async function recoverConversation({
  models,
  cloud,
  current=()=>true,
  log=console.warn,
  ready=()=>true
}) {
  let reason="cloud_unavailable";

  for(const name of models.slice(0,2)) {
    if (!current()) {
      return {reply:"",source:"canceled"};
    }

    if (!ready()) break;

    try {
      const reply=await cloud(name);

      if (!current()) {
        return {reply:"",source:"canceled"};
      }

      if (typeof reply==="string" && reply.trim()) {
        return {reply:reply.trim(),source:"cloud"};
      }

      reason="empty";

    } catch(error) {
      reason=failureCode(error);

      log(
        "[ConversationRecovery]",
        reason,
        Number(error?.status)||0
      );

      if (
        ["billing","rate_limit","authorization","timeout"].includes(reason) ||
        ["PROVIDER_COOLDOWN","PROVIDER_BUSY"].includes(error?.code)
      ) break;

      if (![400,404,500,502,503,504].includes(Number(error?.status))) {
        break;
      }
    }
  }

  return {reply:"",source:reason};
}
