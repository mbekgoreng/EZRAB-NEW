/**
 * EZRAB AI — robust tool-call extraction from raw model text (F3).
 *
 * The old service used ONE rigid regex:
 *   /\{"tool"\s*:\s*"([^"]+)"\s*,\s*"args"\s*:\s*(\{[\s\S]*?\})\s*\}/
 * which broke in four verified ways:
 *  - key order had to be exactly "tool" then "args" (args-first = no match,
 *    so the raw JSON leaked to the user as the "reply");
 *  - the non-greedy args capture stopped at the first '}', truncating
 *    nested args objects;
 *  - args that failed JSON.parse were silently replaced with {} and the
 *    tool RAN ANYWAY on empty arguments;
 *  - only the first call in a reply was ever seen.
 *
 * This scanner instead walks every '{' in the text, takes its string-aware
 * BALANCED span (via providerClient.balancedJsonEnd), and JSON.parses it:
 *  - key order is irrelevant, nested args survive intact;
 *  - up to MAX_TOOL_CALLS valid calls are collected, in order;
 *  - a balanced span that mentions "tool" but does not parse (or whose
 *    args is not a plain object) is MALFORMED: it is stripped from the
 *    visible text and flagged, never executed;
 *  - plain JSON that is not a tool call (no string "tool" key) is left
 *    untouched and never treated as a call.
 * Raw tool-call JSON therefore never reaches the user in any path.
 */
import { balancedJsonEnd } from '../providerClient';

export const MAX_TOOL_CALLS = 3;

export interface ParsedToolCall {
  toolName: string;
  args: Record<string, unknown>;
}

export interface ToolCallScan {
  /** Valid, executable calls (max MAX_TOOL_CALLS), in order of appearance. */
  calls: ParsedToolCall[];
  /** True when at least one tool-call-shaped block was present but unusable. */
  malformed: boolean;
  /** Model text with every tool-call block (valid or malformed) removed. */
  cleanText: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/* ------------------------------------------------------------------ */
/* DSML tool-call format (kebocoran live 2026-12-14)                   */
/*                                                                     */
/* Sebagian model di rantai Chat Cepat mengeluarkan tool call dalam   */
/* format DSML sebagai TEKS, bukan protokol JSON EZRAB:               */
/*   < | DSML | calls>                                                 */
/*   < | DSML | invoke name="cari_template_rab">                       */
/*   < | DSML | parameter name="args" string="false">                  */
/*   {"kata_kunci": "rumah tipe 36"}                                   */
/*   </ | DSML | parameter>                                            */
/*   </ | DSML | invoke>                                               */
/*   </ | DSML | calls>                                                */
/* Parser JSON lama tidak mengenalnya (objek args di dalamnya tidak   */
/* punya kunci "tool"), sehingga seluruh blok lolos sebagai prosa ke  */
/* pengguna. Blok DSML kini diparse menjadi panggilan yang sama      */
/* seperti protokol JSON (dijalankan lewat registry yang sama), dan   */
/* blok yang tidak valid dibuang + ditandai malformed — teks DSML     */
/* tidak pernah sampai ke pengguna dari jalur mana pun.               */
/* Varian yang diterima: pemisah '|' atau '｜' (fullwidth), spasi      */
/* bebas di sekitar pemisah, pembungkus calls/function_calls.         */
/* ------------------------------------------------------------------ */

const DSML_SEP = '[|｜]';
const DSML_MARKER_RE = new RegExp(`<\\s*/?\\s*${DSML_SEP}\\s*DSML\\s*${DSML_SEP}`);
const DSML_INVOKE_RE = new RegExp(
  `<\\s*${DSML_SEP}\\s*DSML\\s*${DSML_SEP}\\s*invoke\\s+name="([^"]+)"\\s*>([\\s\\S]*?)<\\s*/\\s*${DSML_SEP}\\s*DSML\\s*${DSML_SEP}\\s*invoke\\s*>`,
  'g',
);
const DSML_PARAM_RE = new RegExp(
  `<\\s*${DSML_SEP}\\s*DSML\\s*${DSML_SEP}\\s*parameter\\s+name="([^"]+)"[^>]*>([\\s\\S]*?)<\\s*/\\s*${DSML_SEP}\\s*DSML\\s*${DSML_SEP}\\s*parameter\\s*>`,
  'g',
);
const DSML_WRAPPER_OPEN_RE = new RegExp(
  `<\\s*${DSML_SEP}\\s*DSML\\s*${DSML_SEP}\\s*(?:function_)?calls\\s*>`,
  'g',
);
const DSML_WRAPPER_CLOSE_RE = new RegExp(
  `<\\s*/\\s*${DSML_SEP}\\s*DSML\\s*${DSML_SEP}\\s*(?:function_)?calls\\s*>`,
  'g',
);
const DSML_ANY_TAG_RE = new RegExp(
  `<\\s*/?\\s*${DSML_SEP}\\s*DSML\\s*${DSML_SEP}[^>]*>`,
  'g',
);

export function containsDsml(text: string): boolean {
  return !!text && DSML_MARKER_RE.test(text);
}

/**
 * Buang semua blok/tag DSML dari teks tampil (penjaga akhir untuk jalur
 * yang tidak melewati scanToolCalls, mis. giliran komposisi). Tidak
 * menjalankan apa pun.
 */
export function stripDsmlBlocks(text: string): string {
  if (!containsDsml(text)) return text;
  const scan = scanDsml(text);
  return removeRangesFrom(text, scan.ranges);
}

function removeRangesFrom(content: string, ranges: Array<[number, number]>): string {
  if (!ranges.length) return content;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  let out = '';
  let last = 0;
  for (const [s, e] of sorted) {
    if (s < last) continue;
    out += content.slice(last, s);
    last = e;
  }
  out += content.slice(last);
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

interface DsmlScan {
  calls: Array<{ pos: number; call: ParsedToolCall }>;
  malformed: boolean;
  ranges: Array<[number, number]>;
}

function parseDsmlInvokeArgs(body: string): Record<string, unknown> | null {
  const args: Record<string, unknown> = {};
  let sawParam = false;
  for (const m of body.matchAll(DSML_PARAM_RE)) {
    sawParam = true;
    const name = m[1];
    const raw = m[2].trim();
    if (name === 'args') {
      // Parameter args membawa objek JSON utuh (konvensi EZRAB).
      try {
        const parsed: unknown = JSON.parse(raw.replace(/,\s*([}\]])/g, '$1'));
        if (!isPlainObject(parsed)) return null;
        Object.assign(args, parsed);
      } catch {
        return null;
      }
    } else {
      // Parameter bernama lain: JSON bila bisa, kalau tidak string apa adanya.
      try {
        args[name] = JSON.parse(raw);
      } catch {
        args[name] = raw;
      }
    }
  }
  // Badan invoke tanpa parameter yang bisa dibaca tapi berisi teks
  // bukan-kosong = bentuk tak dikenal → malformed, jangan jalankan.
  if (!sawParam && body.replace(DSML_ANY_TAG_RE, '').trim() !== '') return null;
  return args;
}

function scanDsml(content: string): DsmlScan {
  const calls: DsmlScan['calls'] = [];
  const ranges: Array<[number, number]> = [];
  let malformed = false;
  if (!containsDsml(content)) return { calls, malformed, ranges };

  for (const m of content.matchAll(DSML_INVOKE_RE)) {
    const start = m.index ?? 0;
    ranges.push([start, start + m[0].length]);
    const args = parseDsmlInvokeArgs(m[2]);
    if (args === null) {
      malformed = true;
    } else {
      calls.push({ pos: start, call: { toolName: m[1], args } });
    }
  }
  // Pembungkus calls/function_calls ikut dibuang.
  for (const m of content.matchAll(DSML_WRAPPER_OPEN_RE)) {
    const start = m.index ?? 0;
    ranges.push([start, start + m[0].length]);
  }
  for (const m of content.matchAll(DSML_WRAPPER_CLOSE_RE)) {
    const start = m.index ?? 0;
    ranges.push([start, start + m[0].length]);
  }
  // Sisa tag DSML apa pun (invoke/parameter yatim, blok terpotong di
  // tengah jalan) tidak boleh tampil: buang dari tag pertama yang belum
  // tercakup sampai akhir teks bila ia membuka invoke/parameter tanpa
  // penutup; tag lepas lain dibuang per tag.
  const covered = (pos: number) => ranges.some(([s, e]) => pos >= s && pos < e);
  for (const m of content.matchAll(DSML_ANY_TAG_RE)) {
    const start = m.index ?? 0;
    if (covered(start)) continue;
    malformed = true;
    if (/\b(?:invoke|parameter)\b/.test(m[0]) && !/^<\s*\//.test(m[0])) {
      ranges.push([start, content.length]);
      break;
    }
    ranges.push([start, start + m[0].length]);
  }
  return { calls, malformed, ranges };
}

/** Heuristic: does this balanced span look like an attempted tool call? */
function looksLikeToolCall(spanText: string): boolean {
  return /"tool"\s*:/.test(spanText);
}

export function scanToolCalls(content: string): ToolCallScan {
  const calls: ParsedToolCall[] = [];
  let malformed = false;
  if (!content) return { calls, malformed, cleanText: '' };

  // Blok DSML diparse/dibuang lebih dulu; pemindaian JSON melompati
  // rentangnya agar objek args di dalamnya tidak diproses dua kali.
  const dsml = scanDsml(content);
  malformed = dsml.malformed;
  const removeRanges: Array<[number, number]> = [...dsml.ranges];
  const positioned: Array<{ pos: number; call: ParsedToolCall }> = [...dsml.calls];
  const dsmlRangeEndAt = (pos: number): number => {
    for (const [s, e] of dsml.ranges) if (pos >= s && pos < e) return e;
    return -1;
  };

  let i = 0;
  let scanned = 0;
  while (i < content.length && scanned < 200) {
    const skipTo = dsmlRangeEndAt(i);
    if (skipTo !== -1) {
      i = skipTo;
      continue;
    }
    if (content[i] !== '{') {
      i++;
      continue;
    }
    scanned++;
    const end = balancedJsonEnd(content, i);
    if (end === -1) {
      // Unbalanced from here on — if the remainder still looks like a
      // tool-call attempt, flag it malformed and hide it from the user.
      const rest = content.slice(i);
      if (looksLikeToolCall(rest)) {
        malformed = true;
        removeRanges.push([i, content.length]);
      }
      break;
    }
    const span = content.slice(i, end);
    if (looksLikeToolCall(span)) {
      let parsed: unknown = undefined;
      let parseOk = true;
      try {
        parsed = JSON.parse(span.replace(/,\s*([}\]])/g, '$1'));
      } catch {
        parseOk = false;
      }
      const valid =
        parseOk &&
        isPlainObject(parsed) &&
        typeof (parsed as Record<string, unknown>).tool === 'string' &&
        ((parsed as Record<string, unknown>).args === undefined ||
          isPlainObject((parsed as Record<string, unknown>).args));
      if (valid) {
        const obj = parsed as Record<string, unknown>;
        positioned.push({
          pos: i,
          call: {
            toolName: obj.tool as string,
            args: isPlainObject(obj.args) ? obj.args : {},
          },
        });
        removeRanges.push([i, end]);
      } else {
        malformed = true;
        removeRanges.push([i, end]);
      }
      i = end;
      continue;
    }
    // Not a tool call: step inside so a nested object can still be found.
    i++;
  }

  // Panggilan JSON + DSML digabung menurut urutan kemunculan, dibatasi
  // MAX_TOOL_CALLS; yang melewati batas tetap dibuang dari teks tampil.
  positioned.sort((a, b) => a.pos - b.pos);
  for (const p of positioned.slice(0, MAX_TOOL_CALLS)) calls.push(p.call);

  const cleanText = removeRanges.length ? removeRangesFrom(content, removeRanges) : content;
  return { calls, malformed, cleanText };
}
