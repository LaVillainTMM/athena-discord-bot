
/* ======================================================
   ATHENA PRIVATE RESPONSE DELIVERY
====================================================== */

const MAX_MESSAGE_LENGTH = 1800;

export function splitPrivateResponse(text) {
  if (typeof text !== "string") {
    throw new Error("Invalid response");
  }

  const chunks = [];
  let offset = 0;

  while (offset < text.length) {
    let end = Math.min(
      offset + MAX_MESSAGE_LENGTH,
      text.length
    );

    if (end < text.length) {
      const boundary = text.lastIndexOf(
        " ",
        end - 1
      );

      if (boundary > offset) {
        end = boundary + 1;
      }

      const last = text.charCodeAt(end - 1);

      if (last >= 0xD800 && last <= 0xDBFF) {
        end--;
      }
    }

    chunks.push(text.slice(offset, end));
    offset = end;
  }

  return chunks;
}

/* ---------------- PRIVATE DELIVERY ---------------- */

export async function deliverPrivateResponse({
  record,
  remaining,
  isActive,
  authorizeRecipient,
  sendMessage
}) {
  if (
    !record?.discordUserId ||
    typeof remaining !== "string" ||
    typeof isActive !== "function" ||
    typeof authorizeRecipient !== "function" ||
    typeof sendMessage !== "function"
  ) {
    throw new Error(
      "Invalid private delivery configuration"
    );
  }

  let deliveredCharacters = 0;

  const chunks = splitPrivateResponse(
    remaining
  );

  for (const chunk of chunks) {
    if (!isActive()) break;

    const authorized = await authorizeRecipient(
      record
    );

    if (authorized !== true || !isActive()) {
      break;
    }

    try {
      const sent = await sendMessage({
        recipientId: record.discordUserId,
        content: chunk,
        allowedMentions: {
          parse: []
        }
      });

      if (sent !== true) break;

      deliveredCharacters += chunk.length;

    } catch {
      console.warn(
        "[PrivateDelivery] Message delivery failed"
      );

      break;
    }
  }

  
  const completed =
    deliveredCharacters === remaining.length;

  return {
    completed,

    outcome: completed
      ? "completed"
      : "failed",

    deliveredCharacters
  };
}
