const request = /^(?:(?:but|then|well)\s+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:\/search(?=\s|$)|search(?=\s*(?:$|[?.!]|(?:the\s+)?(?:web|internet)\b|online\b|for\b|about\b))|look\s+up(?=\s|$|[?.!])|(?:wyszukaj|poszukaj)(?=\s|$|[?.!])|sprawdź(?=\s+(?:w\s+internecie|w\s+sieci)))/iu;
const unspecified = /^(?:it|this|that|them|the same|the above|more about (?:it|this|that)|more|to|tego|tym|o tym|and gather information)(?:\s+(?:and|i)\s+.*)?$/iu;

function topic(text) {
  const value = text.trim()
    .replace(/^(?:i\s+don['’]?t\s+know|idk|nie wiem|maybe|może)[\s,.:]+/iu, '')
    .replace(/^[\s:,.!?]+|[\s?.!]+$/gu, '');
  if (!value || unspecified.test(value)
      || /^(?:hello|hi|hey|ok(?:ay)?|sure|yes|no|thanks|thank you|never mind|cześć|hej|tak|nie|dzięki|nieważne)$/iu.test(value)) return '';
  return value.slice(0, 300);
}

// Models that can call tools decide for themselves when to search; only the explicit /search command is
// handled here. The natural-language phrases below are a fallback for models without tool calling.
const explicit = /^\/search(?=\s|$)/iu;

function intent(text, explicitOnly = false) {
  const start = text.trim().match(explicitOnly ? explicit : request);
  if (!start) return null;
  const rest = text.trim().slice(start[0].length).trim()
    .replace(/^(?:(?:the\s+)?(?:web|internet)\b|online\b|w\s+(?:internecie|sieci))\s*/iu, '')
    .replace(/^(?:for|about|on|informacj[ei]\s+o|o)\s+/iu, '');
  return topic(rest);
}

function previousTopic(messages, explicitOnly = false) {
  for (const message of messages.toReversed()) {
    const candidate = intent(message, explicitOnly) ?? topic(message);
    if (candidate) return candidate;
  }
  return '';
}

function webSearchQuery(messages, { explicitOnly = false } = {}) {
  const [current, previous] = messages.slice(-2).reverse();
  if (!current) return null;
  const sought = intent(current, explicitOnly);
  if (sought !== null) return sought || previousTopic(messages.slice(0, -1), explicitOnly);
  if (previous && intent(previous, explicitOnly) === '' && !previousTopic(messages.slice(0, -2), explicitOnly)) {
    return topic(current) || null;
  }
  return null;
}

module.exports = { webSearchQuery };
