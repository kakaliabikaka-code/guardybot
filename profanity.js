const BANNED = ['fuck', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'cunt', 'slur'];

export function hasProfanity(content) {
  const normalized = content.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  return BANNED.some((word) => new RegExp(`\\b${word}\\b`, 'i').test(normalized));
}