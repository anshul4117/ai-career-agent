const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  mdash: "—",
  ndash: "–",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  bull: "•",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  times: "×",
  divide: "÷",
  plusmn: "±",
  euro: "€",
  pound: "£",
  yen: "¥",
  middot: "·",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
};

const ENCODED_HTML_TAG_REGEX =
  /&lt;\s*\/?\s*(?:div|p|span|ul|ol|li|h[1-6]|br|hr|strong|b|em|i|u|a|section|article|table|tr|td|th|blockquote)\b[^&]*&gt;/i;

const HTML_TAG_REGEX =
  /<\/?(?:div|p|span|ul|ol|li|h[1-6]|br|hr|strong|b|em|i|u|s|sub|sup|a|section|article|header|footer|aside|nav|main|table|thead|tbody|tfoot|tr|td|th|blockquote|pre|code|img|figure|figcaption|dl|dt|dd|label|small|font)\b[^>]*>|<!--[\s\S]*?-->/gi;

export type DescriptionBlock =
  | { type: "heading"; text: string }
  | { type: "bullets"; items: string[] }
  | { type: "numbered"; items: string[] }
  | { type: "paragraph"; text: string };

/**
 * Decodes common named and numeric HTML entities in a single pass.
 */
export function decodeHtmlEntities(input: string): string {
  if (!input) return "";

  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (match, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const code = Number.parseInt(entity.slice(2), 16);
        if (code > 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return match;
          }
        }
        return match;
      }

      if (entity.startsWith("#")) {
        const code = Number.parseInt(entity.slice(1), 10);
        if (code > 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return match;
          }
        }
        return match;
      }

      const mapped = NAMED_HTML_ENTITIES[entity.toLowerCase()];
      return mapped !== undefined ? mapped : match;
    },
  );
}

/**
 * Normalizes raw or HTML-entity-encoded job descriptions into clean structured text.
 */
export function formatJobDescription(raw?: string | null): string {
  if (!raw) return "";
  let text = raw.replace(/\r\n?/g, "\n").trim();
  if (!text) return "";

  let decodePasses = 0;
  while (ENCODED_HTML_TAG_REGEX.test(text) && decodePasses < 2) {
    text = decodeHtmlEntities(text);
    decodePasses++;
  }

  HTML_TAG_REGEX.lastIndex = 0;
  if (HTML_TAG_REGEX.test(text)) {
    HTML_TAG_REGEX.lastIndex = 0;

    text = text
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<li([^>]*)>\s*(?:<(?:p|div)\b[^>]*>\s*)+/gi, "<li$1>")
      .replace(/(?:\s*<\/(?:p|div)>)+\s*<\/li>/gi, "</li>")
      .replace(
        /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
        (_match, _level: string, inner: string) => {
          const cleanInner = inner
            .replace(/<br\s*\/?>/gi, " ")
            .replace(HTML_TAG_REGEX, "")
            .replace(/\s+/g, " ")
            .trim();
          return cleanInner ? `\n\n### ${cleanInner}\n\n` : "\n\n";
        },
      )
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<hr\s*\/?>/gi, "\n\n")
      .replace(/<\/li>\s*(?=<li\b)/gi, "")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<\/li>/gi, "\n")
      .replace(
        /<(?:p|ul|ol|section|article|header|footer|blockquote|table)\b[^>]*>/gi,
        "\n\n",
      )
      .replace(
        /<\/(?:p|ul|ol|section|article|header|footer|blockquote|table)>/gi,
        "\n\n",
      )
      .replace(/<(?:div|tr|dt|dd)\b[^>]*>/gi, "\n")
      .replace(/<\/(?:div|tr|dt|dd)>/gi, "\n")
      .replace(/<(?:td|th)\b[^>]*>/gi, " ")
      .replace(HTML_TAG_REGEX, "");
  }

  text = decodeHtmlEntities(text);

  const cleanedLines = text
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => {
      if (line === "-" || line === "•" || line === "*") return false;
      if (/^#{1,6}$/.test(line)) return false;
      return true;
    });

  return cleanedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Produces a single-line plain-text snippet suitable for card previews.
 */
export function getJobDescriptionSnippet(raw?: string | null): string {
  const formatted = formatJobDescription(raw);
  if (!formatted) return "";

  return formatted
    .split("\n")
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, "")
        .replace(/^[-*•]\s+/, "")
        .trim(),
    )
    .filter(Boolean)
    .join(" ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Parses a normalized job description into structured blocks for safe React rendering.
 */
export function parseJobDescriptionBlocks(
  raw?: string | null,
): DescriptionBlock[] {
  const formatted = formatJobDescription(raw);
  if (!formatted) return [];

  const blocks: DescriptionBlock[] = [];
  let currentBullets: string[] = [];
  let currentNumbered: string[] = [];
  let currentParagraph: string[] = [];

  const flushBullets = () => {
    if (currentBullets.length > 0) {
      blocks.push({ type: "bullets", items: currentBullets });
      currentBullets = [];
    }
  };

  const flushNumbered = () => {
    if (currentNumbered.length > 0) {
      blocks.push({ type: "numbered", items: currentNumbered });
      currentNumbered = [];
    }
  };

  const flushParagraph = () => {
    if (currentParagraph.length > 0) {
      blocks.push({ type: "paragraph", text: currentParagraph.join("\n") });
      currentParagraph = [];
    }
  };

  const flushAll = () => {
    flushBullets();
    flushNumbered();
    flushParagraph();
  };

  for (const line of formatted.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushAll();
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      flushAll();
      blocks.push({
        type: "heading",
        text: headingMatch[1].replace(/:$/, "").trim(),
      });
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      flushNumbered();
      currentBullets.push(bulletMatch[1].trim());
      continue;
    }

    const numberedMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (numberedMatch) {
      flushParagraph();
      flushBullets();
      currentNumbered.push(numberedMatch[1].trim());
      continue;
    }

    const isShortColonHeading =
      trimmed.length <= 70 &&
      trimmed.endsWith(":") &&
      !/https?:\/\//i.test(trimmed);
    if (isShortColonHeading) {
      flushAll();
      blocks.push({
        type: "heading",
        text: trimmed.slice(0, -1).trim(),
      });
      continue;
    }

    flushBullets();
    flushNumbered();
    currentParagraph.push(trimmed);
  }

  flushAll();
  return blocks;
}
