// HTML 4 names for 160 to 255, in order, then the punctuation the two providers use.
const LATIN = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
const NAMED = new Map<string, string>([
  ...LATIN.map((name, index): [string, string] => [name, String.fromCodePoint(160 + index)]),
  ['nbsp', ' '], ['shy', ''], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"],
  ['ndash', '\u2013'], ['mdash', '\u2014'], ['lsquo', '\u2018'], ['rsquo', '\u2019'], ['sbquo', '\u201a'], ['ldquo', '\u201c'], ['rdquo', '\u201d'], ['bdquo', '\u201e'],
  ['dagger', '\u2020'], ['Dagger', '\u2021'], ['bull', '\u2022'], ['hellip', '\u2026'], ['permil', '\u2030'], ['prime', '\u2032'], ['Prime', '\u2033'], ['lsaquo', '\u2039'], ['rsaquo', '\u203a'],
  ['euro', '\u20ac'], ['trade', '\u2122'], ['larr', '\u2190'], ['uarr', '\u2191'], ['rarr', '\u2192'], ['darr', '\u2193'], ['harr', '\u2194'], ['minus', '\u2212'], ['infin', '\u221e'],
  ['lceil', '\u2308'], ['rceil', '\u2309'], ['lfloor', '\u230a'], ['rfloor', '\u230b'], ['lang', '\u2329'], ['rang', '\u232a'], ['hearts', '\u2665'], ['ensp', ' '], ['emsp', ' '], ['thinsp', ' '],
]);

/** Decodes character codes only. Angle brackets stay, because works are titled like <햄릿>. */
export function decodeCodes(input: string): string {
  if (!input.includes('&')) return input;
  return input.replace(/&amp;/gi, '&').replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+\d*));/gi, (match, decimal, hex, name) => {
    if (name) return NAMED.get(name) ?? NAMED.get(name.toLowerCase()) ?? match;
    const value = decimal ? Number(decimal) : parseInt(hex, 16);
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : match;
  });
}

// Real HTML tags only. "<햄릿>", "<PAWN>" and "<I LOVE YOU>" are titles, not markup.
const HTML_TAG = /<!--[\s\S]*?-->|<\/?(?:a|abbr|article|b|big|blockquote|center|code|dd|div|dl|dt|em|figure|font|h[1-6]|hr|i|iframe|img|input|label|li|link|meta|o:p|ol|p|pre|s|section|small|span|strike|strong|sub|sup|table|tbody|td|tfoot|th|thead|tr|tt|u|ul|video)(?:\s+[\w:-]+\s*=[^>]*)?\s*\/?>/gi;

export function stripHtml(input: string): string {
  if (!input) return '';
  // Plain text cannot match any of the HTML/entity rules below.
  if (!input.includes('<') && !input.includes('&')) return input.replace(/\s+/g, ' ').trim();
  const text = input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br(?:\s[^>]*)?\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(HTML_TAG, ' ');
  // Codes are decoded after the tags are gone, so an encoded <title> is not taken for a tag.
  return decodeCodes(text).replace(/\s+/g, ' ').trim();
}

export function safeText(input: unknown): string {
  if (input == null) return '';
  return stripHtml(String(input)).replace(/\r\n/g, '\n').trim();
}

export function safeUrl(input: unknown): string {
  const url = safeText(input);
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return '';
}
