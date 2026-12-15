// ADAPTADOR do radar-br (NÃO é cópia do upstream). O original lê config/profile.yml do disco local; no radar as
// palavras-chave vêm sempre das regras do usuário (search_preferences.rules), então não há fallback.
export function resolveProfileKeywords() { return []; }
export function profileTargetKeywords() { return []; }
