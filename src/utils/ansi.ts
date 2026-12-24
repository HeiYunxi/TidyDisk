export interface AnsiSegment {
  text: string;
  color?: string;
  bold?: boolean;
  dim?: boolean;
}

const ANSI_FG_COLORS: Record<number, string> = {
  30: '#64748b',
  31: '#f87171',
  32: '#4ade80',
  33: '#facc15',
  34: '#38bdf8',
  35: '#f472b6',
  36: '#22d3ee',
  37: '#e2e8f0',
  90: '#94a3b8',
  91: '#fca5a5',
  92: '#86efac',
  93: '#fde047',
  94: '#7dd3fc',
  95: '#f9a8d4',
  96: '#67e8f9',
  97: '#f8fafc',
};

// Matches OSC sequences, CSI sequences (including SGR), or 2-byte ESC sequences
const ANSI_TOKEN_RE =
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[([0-9;?]*)([ -/]*[@-~])|\x1b[@-Z\\-_]/g;

export function parseAnsiSegments(input: string): AnsiSegment[] {
  if (!input) return [];

  const normalized = input.replace(/\r\n/g, '\n').replace(/\r/g, '');
  const segments: AnsiSegment[] = [];

  let color: string | undefined;
  let bold = false;
  let dim = false;
  let lastIndex = 0;

  const pushText = (text: string) => {
    if (!text) return;
    const prev = segments[segments.length - 1];
    if (
      prev &&
      prev.color === color &&
      Boolean(prev.bold) === bold &&
      Boolean(prev.dim) === dim
    ) {
      prev.text += text;
      return;
    }
    const seg: AnsiSegment = { text };
    if (color) seg.color = color;
    if (bold) seg.bold = true;
    if (dim) seg.dim = true;
    segments.push(seg);
  };

  ANSI_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = ANSI_TOKEN_RE.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      pushText(normalized.slice(lastIndex, match.index));
    }
    lastIndex = match.index + match[0].length;

    const paramsRaw = match[1];
    const finalByte = match[2];

    // Only apply SGR sequences (CSI ... 'm')
    if (finalByte === 'm' && paramsRaw !== undefined && !paramsRaw.includes('?')) {
      const codes =
        paramsRaw === ''
          ? [0]
          : paramsRaw.split(';').map((part) => (part === '' ? 0 : parseInt(part, 10)));

      for (let i = 0; i < codes.length; i++) {
        const code = codes[i];
        if (Number.isNaN(code) || code === 0) {
          color = undefined;
          bold = false;
          dim = false;
        } else if (code === 1) {
          bold = true;
        } else if (code === 2) {
          dim = true;
        } else if (code === 22) {
          bold = false;
          dim = false;
        } else if (code === 39) {
          color = undefined;
        } else if (ANSI_FG_COLORS[code]) {
          color = ANSI_FG_COLORS[code];
        } else if (code === 38 || code === 48) {
          // Skip extended 256-color (5;n) or truecolor (2;r;g;b) arguments
          const mode = codes[i + 1];
          if (mode === 5) {
            i += 2;
          } else if (mode === 2) {
            i += 4;
          }
        }
      }
    }
  }

  if (lastIndex < normalized.length) {
    pushText(normalized.slice(lastIndex));
  }

  return segments;
}
