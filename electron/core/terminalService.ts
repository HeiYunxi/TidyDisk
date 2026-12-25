import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { StringDecoder } from 'string_decoder';
import {
  TerminalCommandPreset,
  TerminalCompleteResult,
  TerminalExitEvent,
  TerminalOutputEvent,
  TerminalSessionInfo,
} from './types';

const CWD_SENTINEL_START = '__TIDYDISK_CWD__';
const CWD_SENTINEL_END = '__END__';
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024; // 2 MB cap per command
const FORCE_KILL_DELAY_MS = 1500;

export interface TerminalServiceCallbacks {
  onOutput?: (event: TerminalOutputEvent) => void;
  onExit?: (event: TerminalExitEvent) => void;
}

export interface TerminalRunResult {
  ok: boolean;
  error?: string;
  cwd?: string;
}

interface InternalSession {
  sessionId: string;
  cwd: string;
  prevCwd: string;
  shell: string;
  activeChild: ChildProcessWithoutNullStreams | null;
  forceKillTimer: NodeJS.Timeout | null;
  running: boolean;
}

function compareSemverDesc(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function findNewestNvmBin(homeDir: string): string | null {
  const nvmVersionsDir = path.join(homeDir, '.nvm', 'versions', 'node');
  try {
    if (!fs.existsSync(nvmVersionsDir)) return null;
    const entries = fs
      .readdirSync(nvmVersionsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(compareSemverDesc);

    for (const ver of entries) {
      const binDir = path.join(nvmVersionsDir, ver, 'bin');
      if (fs.existsSync(binDir)) {
        return binDir;
      }
    }
  } catch {
    // Ignore permission or read errors
  }
  return null;
}

export function buildTerminalEnv(platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };

  if (platform !== 'win32') {
    const homeDir = os.homedir();
    const existing = (env.PATH || '').split(':').filter(Boolean);
    const preferred: string[] = [];

    const nvmBin = findNewestNvmBin(homeDir);
    if (nvmBin) preferred.push(nvmBin);

    const extraUserBins = [
      path.join(homeDir, '.volta', 'bin'),
      path.join(homeDir, '.cargo', 'bin'),
      path.join(homeDir, '.local', 'bin'),
    ];
    for (const dir of extraUserBins) {
      try {
        if (fs.existsSync(dir)) preferred.push(dir);
      } catch {
        // Ignore
      }
    }

    const systemDefaults = [
      '/opt/homebrew/bin',
      '/opt/homebrew/sbin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ];

    const seen = new Set<string>();
    const merged: string[] = [];
    for (const p of [...existing, ...preferred, ...systemDefaults]) {
      if (!p || seen.has(p)) continue;
      seen.add(p);
      merged.push(p);
    }

    // If launched from macOS Finder, PATH only contains /usr/bin:/bin:/usr/sbin:/sbin.
    // Ensure homebrew & nvm bins take precedence before /usr/bin when they weren't already in PATH.
    const existingSet = new Set(existing);
    const frontAdditions = [
      ...(nvmBin && !existingSet.has(nvmBin) ? [nvmBin] : []),
      ...['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin'].filter(
        (d) => !existingSet.has(d)
      ),
    ];
    if (frontAdditions.length > 0) {
      const frontSet = new Set(frontAdditions);
      const ordered = [...frontAdditions, ...merged.filter((d) => !frontSet.has(d))];
      env.PATH = ordered.join(':');
    } else {
      env.PATH = merged.join(':');
    }
  }

  env.TERM = 'xterm-256color';
  env.FORCE_COLOR = '1';
  env.CLICOLOR = '1';
  if (!env.LANG && platform !== 'win32') {
    env.LANG = 'en_US.UTF-8';
  }

  return env;
}

export function resolveDefaultShell(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    return 'powershell.exe';
  }

  const envShell = (process.env.SHELL || '').trim();
  if (envShell) {
    try {
      if (fs.existsSync(envShell)) return envShell;
    } catch {
      // Fall through
    }
  }

  const candidates =
    platform === 'darwin' ? ['/bin/zsh', '/bin/bash', '/bin/sh'] : ['/bin/bash', '/bin/zsh', '/bin/sh'];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore
    }
  }

  return '/bin/sh';
}

function expandHomeDir(rawPath: string): string {
  const home = os.homedir();
  if (rawPath === '~') return home;
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(home, rawPath.slice(2));
  }
  return rawPath;
}

function isValidDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function parseStandaloneCd(command: string): { isCd: boolean; target?: string } {
  const trimmed = command.trim();
  if (trimmed === 'cd') {
    return { isCd: true, target: '~' };
  }
  if (!/^cd(?:\s+|$)/.test(trimmed)) {
    return { isCd: false };
  }

  const rest = trimmed.slice(2).trim();
  if (!rest) {
    return { isCd: true, target: '~' };
  }

  // Parse a single shell-like argument, rejecting compound shell operators
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  const tokens: string[] = [];
  let current = '';
  let hasToken = false;

  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];

    if (escaped) {
      current += ch;
      hasToken = true;
      escaped = false;
      continue;
    }

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
        hasToken = true;
      }
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === '\\' && i + 1 < rest.length) {
        const next = rest[i + 1];
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          current += next;
          hasToken = true;
          i++;
        } else {
          current += ch;
          hasToken = true;
        }
      } else if (ch === '`' || (ch === '$' && rest[i + 1] === '(')) {
        return { isCd: false };
      } else {
        current += ch;
        hasToken = true;
      }
      continue;
    }

    if (ch === '\\' && process.platform !== 'win32') {
      escaped = true;
      hasToken = true;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }

    // Compound shell operators or newlines => let the real shell execute it
    if (
      ch === ';' ||
      ch === '&' ||
      ch === '|' ||
      ch === '>' ||
      ch === '<' ||
      ch === '`' ||
      ch === '\n' ||
      ch === '\r' ||
      (ch === '$' && rest[i + 1] === '(')
    ) {
      return { isCd: false };
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (inSingle || inDouble || escaped) {
    return { isCd: false };
  }

  if (hasToken) {
    tokens.push(current);
  }

  if (tokens.length === 1) {
    return { isCd: true, target: tokens[0] };
  }
  if (tokens.length === 2 && tokens[0] === '--') {
    return { isCd: true, target: tokens[1] };
  }

  return { isCd: false };
}

const SENTINEL_PREFIX_CANDIDATES = [
  `\r\n${CWD_SENTINEL_START}`,
  `\n${CWD_SENTINEL_START}`,
  CWD_SENTINEL_START,
];

function computeSafeFlushLength(buffer: string): number {
  const maxCheck = Math.min(buffer.length, CWD_SENTINEL_START.length + 2);
  for (let suffixLen = maxCheck; suffixLen >= 1; suffixLen--) {
    const suffix = buffer.slice(buffer.length - suffixLen);
    for (const candidate of SENTINEL_PREFIX_CANDIDATES) {
      if (candidate.startsWith(suffix)) {
        return buffer.length - suffixLen;
      }
    }
  }
  return buffer.length;
}

function stripOneTrailingNewline(text: string): string {
  if (text.endsWith('\r\n')) return text.slice(0, -2);
  if (text.endsWith('\n')) return text.slice(0, -1);
  return text;
}

function stripOneLeadingNewline(text: string): string {
  if (text.startsWith('\r\n')) return text.slice(2);
  if (text.startsWith('\n')) return text.slice(1);
  return text;
}

const MAX_COMPLETION_MATCHES = 30;

interface ExtractedShellToken {
  prefix: string;
  rawToken: string;
  value: string;
  quoteChar: '"' | "'" | null;
}

function extractLastShellToken(
  input: string,
  platform: NodeJS.Platform
): ExtractedShellToken {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let inToken = false;
  let tokenStart = input.length;
  let quoteChar: '"' | "'" | null = null;
  let value = '';

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (escaped) {
      if (!inToken) {
        inToken = true;
        tokenStart = i - 1;
        quoteChar = null;
        value = '';
      }
      value += ch;
      escaped = false;
      continue;
    }

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        value += ch;
      }
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === '\\' && platform !== 'win32' && i + 1 < input.length) {
        const next = input[i + 1];
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          value += next;
          i++;
        } else {
          value += ch;
        }
      } else {
        value += ch;
      }
      continue;
    }

    if (/\s/.test(ch) || ch === ';' || ch === '|' || ch === '&') {
      inToken = false;
      tokenStart = i + 1;
      quoteChar = null;
      value = '';
      continue;
    }

    if (!inToken) {
      inToken = true;
      tokenStart = i;
      quoteChar = null;
      value = '';
    }

    if (ch === '\\' && platform !== 'win32') {
      escaped = true;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      if (value.length === 0 && quoteChar === null) {
        quoteChar = "'";
      }
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      if (value.length === 0 && quoteChar === null) {
        quoteChar = '"';
      }
      continue;
    }

    value += ch;
  }

  if (!inToken) {
    return {
      prefix: input,
      rawToken: '',
      value: '',
      quoteChar: null,
    };
  }

  return {
    prefix: input.slice(0, tokenStart),
    rawToken: input.slice(tokenStart),
    value,
    quoteChar,
  };
}

function formatCompletedToken(
  tokenPath: string,
  quoteChar: '"' | "'" | null,
  platform: NodeJS.Platform
): string {
  const needsQuotes = /\s/.test(tokenPath) || quoteChar !== null;
  if (!needsQuotes) {
    return tokenPath;
  }
  const q = quoteChar || '"';
  if (q === "'" && !tokenPath.includes("'")) {
    return `'${tokenPath}'`;
  }
  const escaped = platform === 'win32' ? tokenPath : tokenPath.replace(/"/g, '\\"');
  return `"${escaped}"`;
}

function computeLongestCommonPrefix(
  names: string[],
  partialName: string,
  caseInsensitive: boolean
): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];

  const first = names[0];
  let prefix = '';

  for (let i = 0; i < first.length; i++) {
    const ch = first[i];
    const cmpCh = caseInsensitive ? ch.toLowerCase() : ch;
    let allMatch = true;
    let exactCaseMatch = true;

    for (let j = 1; j < names.length; j++) {
      const other = names[j];
      if (i >= other.length) {
        allMatch = false;
        break;
      }
      const otherCh = other[i];
      if ((caseInsensitive ? otherCh.toLowerCase() : otherCh) !== cmpCh) {
        allMatch = false;
        break;
      }
      if (otherCh !== ch) {
        exactCaseMatch = false;
      }
    }

    if (!allMatch) break;
    if (exactCaseMatch) {
      prefix += ch;
    } else if (i < partialName.length) {
      prefix += partialName[i];
    } else {
      prefix += ch;
    }
  }

  return prefix;
}

export async function completePathInDir(
  cwd: string,
  input: string,
  platform: NodeJS.Platform = process.platform
): Promise<TerminalCompleteResult> {
  const sep = platform === 'win32' ? '\\' : '/';
  const token = extractLastShellToken(input, platform);

  if (token.value === '~') {
    const completedToken = `~${sep}`;
    return {
      completedInput: `${token.prefix}${completedToken}`,
      matches: [{ name: '~', isDirectory: true }],
      replacedPrefix: token.rawToken,
    };
  }

  const lastSlash = token.value.lastIndexOf('/');
  const lastBackslash = token.value.lastIndexOf('\\');
  const lastSepIdx = Math.max(lastSlash, lastBackslash);

  let displayDirPrefix = '';
  let partialName = token.value;
  let searchDir = cwd;

  if (lastSepIdx !== -1) {
    displayDirPrefix = token.value.slice(0, lastSepIdx + 1);
    partialName = token.value.slice(lastSepIdx + 1);

    const fsDirPart =
      platform === 'win32' && process.platform !== 'win32'
        ? displayDirPrefix.replace(/\\/g, '/')
        : displayDirPrefix;

    if (fsDirPart.startsWith('~/') || fsDirPart.startsWith('~\\')) {
      searchDir = path.join(os.homedir(), fsDirPart.slice(2));
    } else if (
      fsDirPart.startsWith('/') ||
      /^[a-zA-Z]:[\\/]/.test(fsDirPart) ||
      fsDirPart.startsWith('\\\\')
    ) {
      searchDir = path.resolve(fsDirPart);
    } else {
      searchDir = path.resolve(cwd, fsDirPart);
    }
  }

  let dirents: fs.Dirent[];
  try {
    dirents = await fs.promises.readdir(searchDir, { withFileTypes: true });
  } catch {
    return {
      completedInput: input,
      matches: [],
      replacedPrefix: token.rawToken,
    };
  }

  const caseInsensitive = platform === 'darwin' || platform === 'win32';
  const includeHidden = partialName.startsWith('.');
  const targetPrefix = caseInsensitive ? partialName.toLowerCase() : partialName;

  const matched: Array<{ name: string; isDirectory: boolean }> = [];
  for (const dirent of dirents) {
    const name = dirent.name;
    if (!includeHidden && name.startsWith('.')) continue;
    const compareName = caseInsensitive ? name.toLowerCase() : name;
    if (!compareName.startsWith(targetPrefix)) continue;

    let isDirectory = dirent.isDirectory();
    if (!isDirectory && dirent.isSymbolicLink()) {
      try {
        const stat = await fs.promises.stat(path.join(searchDir, name));
        isDirectory = stat.isDirectory();
      } catch {
        isDirectory = false;
      }
    }
    matched.push({ name, isDirectory });
  }

  matched.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  if (matched.length === 0) {
    return {
      completedInput: input,
      matches: [],
      replacedPrefix: token.rawToken,
    };
  }

  if (matched.length === 1) {
    const single = matched[0];
    const completedPath = `${displayDirPrefix}${single.name}${single.isDirectory ? sep : ''}`;
    const formatted = formatCompletedToken(completedPath, token.quoteChar, platform);
    return {
      completedInput: `${token.prefix}${formatted}`,
      matches: matched,
      replacedPrefix: token.rawToken,
    };
  }

  const lcp = computeLongestCommonPrefix(
    matched.map((m) => m.name),
    partialName,
    caseInsensitive
  );

  let completedInput = input;
  if (lcp.length > partialName.length || (lcp.length > 0 && lcp !== partialName)) {
    const completedPath = `${displayDirPrefix}${lcp}`;
    const formatted = formatCompletedToken(completedPath, token.quoteChar, platform);
    completedInput = `${token.prefix}${formatted}`;
  }

  return {
    completedInput,
    matches: matched.slice(0, MAX_COMPLETION_MATCHES),
    replacedPrefix: token.rawToken,
  };
}

export class TerminalService {
  private readonly sessions = new Map<string, InternalSession>();
  private readonly callbacks: TerminalServiceCallbacks;
  private sessionSeq = 1;

  constructor(callbacks: TerminalServiceCallbacks = {}) {
    this.callbacks = callbacks;
  }

  private toPublicInfo(session: InternalSession): TerminalSessionInfo {
    return {
      sessionId: session.sessionId,
      cwd: session.cwd,
      shell: session.shell,
      running: session.running,
    };
  }

  private emitOutput(sessionId: string, stream: 'stdout' | 'stderr' | 'system', data: string): void {
    if (!data) return;
    this.callbacks.onOutput?.({
      sessionId,
      stream,
      data,
      timestamp: Date.now(),
    });
  }

  private emitExit(event: TerminalExitEvent): void {
    this.callbacks.onExit?.(event);
  }

  createSession(initialCwd?: string): TerminalSessionInfo {
    let resolvedCwd = os.homedir();
    if (initialCwd && initialCwd.trim()) {
      const candidate = path.resolve(expandHomeDir(initialCwd.trim()));
      if (isValidDirectory(candidate)) {
        resolvedCwd = candidate;
      }
    }
    if (!isValidDirectory(resolvedCwd)) {
      resolvedCwd = process.cwd();
    }

    const sessionId = `term-${Date.now()}-${this.sessionSeq++}`;
    const session: InternalSession = {
      sessionId,
      cwd: resolvedCwd,
      prevCwd: resolvedCwd,
      shell: resolveDefaultShell(),
      activeChild: null,
      forceKillTimer: null,
      running: false,
    };
    this.sessions.set(sessionId, session);
    return this.toPublicInfo(session);
  }

  getSession(sessionId: string): TerminalSessionInfo | null {
    const session = this.sessions.get(sessionId);
    return session ? this.toPublicInfo(session) : null;
  }

  setSessionCwd(sessionId: string, nextCwd: string): TerminalSessionInfo {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error('终端会话不存在');
    }
    const candidate = path.resolve(expandHomeDir((nextCwd || '').trim()));
    if (!isValidDirectory(candidate)) {
      throw new Error(`目录不存在或无法访问: ${nextCwd}`);
    }
    session.prevCwd = session.cwd;
    session.cwd = candidate;
    return this.toPublicInfo(session);
  }

  async completePath(sessionId: string, input: string): Promise<TerminalCompleteResult> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return {
        completedInput: input,
        matches: [],
        replacedPrefix: '',
      };
    }
    return completePathInDir(session.cwd, input);
  }

  runCommand(sessionId: string, rawCommand: string): TerminalRunResult {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return { ok: false, error: '终端会话不存在' };
    }
    if (session.running) {
      return { ok: false, error: '当前终端正在执行命令，请等待结束或先停止' };
    }

    const trimmed = (rawCommand || '').trim();
    if (!trimmed) {
      return { ok: false, error: '命令不能为空' };
    }

    const startedAt = Date.now();

    // Fast-path standalone cd
    const cdCheck = parseStandaloneCd(trimmed);
    if (cdCheck.isCd) {
      const rawTarget = cdCheck.target ?? '~';
      let targetDir: string;
      if (rawTarget === '-') {
        targetDir = session.prevCwd;
      } else {
        const expanded = expandHomeDir(rawTarget);
        targetDir = path.isAbsolute(expanded)
          ? path.normalize(expanded)
          : path.resolve(session.cwd, expanded);
      }

      if (isValidDirectory(targetDir)) {
        session.prevCwd = session.cwd;
        session.cwd = targetDir;
        if (rawTarget === '-') {
          this.emitOutput(sessionId, 'stdout', `${session.cwd}\n`);
        }
        this.emitExit({
          sessionId,
          exitCode: 0,
          signal: null,
          cwd: session.cwd,
          durationMs: Date.now() - startedAt,
        });
        return { ok: true, cwd: session.cwd };
      } else {
        this.emitOutput(sessionId, 'stderr', `cd: 目录不存在: ${rawTarget}\n`);
        this.emitExit({
          sessionId,
          exitCode: 1,
          signal: null,
          cwd: session.cwd,
          durationMs: Date.now() - startedAt,
        });
        return { ok: true, cwd: session.cwd };
      }
    }

    const env = buildTerminalEnv();
    const isWin = process.platform === 'win32';

    let child: ChildProcessWithoutNullStreams;
    try {
      if (isWin) {
        const psScript = [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          '$OutputEncoding = [System.Text.Encoding]::UTF8',
          trimmed,
          '$__td_ok = $?',
          '$__td_code = if ($null -ne $LASTEXITCODE) { $LASTEXITCODE } elseif ($__td_ok) { 0 } else { 1 }',
          `[Console]::Out.Write("\`n${CWD_SENTINEL_START}" + (Get-Location).Path + "${CWD_SENTINEL_END}\`n")`,
          'exit $__td_code',
        ].join('\n');

        child = spawn(session.shell, ['-NoLogo', '-NoProfile', '-Command', psScript], {
          cwd: session.cwd,
          env,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } else {
        const wrappedCommand = `${trimmed}\n__td_rc=$?\nprintf "\\n${CWD_SENTINEL_START}%s${CWD_SENTINEL_END}\\n" "$PWD"\nexit $__td_rc`;
        child = spawn(session.shell, ['-c', wrappedCommand], {
          cwd: session.cwd,
          env,
          detached: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emitOutput(sessionId, 'stderr', `无法启动进程: ${msg}\n`);
      this.emitExit({
        sessionId,
        exitCode: 1,
        signal: null,
        cwd: session.cwd,
        durationMs: Date.now() - startedAt,
      });
      return { ok: false, error: msg };
    }

    session.activeChild = child;
    session.running = true;

    const stdoutDecoder = new StringDecoder('utf8');
    const stderrDecoder = new StringDecoder('utf8');
    let pendingStdout = '';
    let capturedCwd: string | null = null;
    let totalBytes = 0;
    let truncated = false;
    let settled = false;

    const emitCapped = (stream: 'stdout' | 'stderr', text: string): void => {
      if (!text || truncated) return;
      const chunkBytes = Buffer.byteLength(text, 'utf8');
      if (totalBytes + chunkBytes > MAX_OUTPUT_BYTES) {
        const remaining = Math.max(0, MAX_OUTPUT_BYTES - totalBytes);
        if (remaining > 0) {
          const sliced = Buffer.from(text, 'utf8').subarray(0, remaining).toString('utf8');
          this.emitOutput(sessionId, stream, sliced);
        }
        truncated = true;
        this.emitOutput(
          sessionId,
          'system',
          '\n[输出已超过 2 MB 上限，已自动截断并终止进程]\n'
        );
        this.terminateChildProcess(session, child);
        return;
      }
      totalBytes += chunkBytes;
      this.emitOutput(sessionId, stream, text);
    };

    const drainStdoutBuffer = (finalFlush: boolean): void => {
      while (pendingStdout.length > 0) {
        const startIdx = pendingStdout.indexOf(CWD_SENTINEL_START);
        if (startIdx !== -1) {
          const endIdx = pendingStdout.indexOf(
            CWD_SENTINEL_END,
            startIdx + CWD_SENTINEL_START.length
          );
          if (endIdx !== -1) {
            const before = stripOneTrailingNewline(pendingStdout.slice(0, startIdx));
            const rawCwd = pendingStdout
              .slice(startIdx + CWD_SENTINEL_START.length, endIdx)
              .trim();
            if (rawCwd) {
              capturedCwd = rawCwd;
            }
            const after = stripOneLeadingNewline(
              pendingStdout.slice(endIdx + CWD_SENTINEL_END.length)
            );
            if (before) {
              emitCapped('stdout', before);
            }
            pendingStdout = after;
            continue;
          } else {
            // Sentinel start found, waiting for __END__
            if (finalFlush) {
              const before = stripOneTrailingNewline(pendingStdout.slice(0, startIdx));
              if (before) emitCapped('stdout', before);
              pendingStdout = '';
            } else if (startIdx > 2) {
              const safePart = pendingStdout.slice(0, startIdx - 2);
              emitCapped('stdout', safePart);
              pendingStdout = pendingStdout.slice(startIdx - 2);
            }
            return;
          }
        }

        if (finalFlush) {
          emitCapped('stdout', pendingStdout);
          pendingStdout = '';
          return;
        }

        const safeLen = computeSafeFlushLength(pendingStdout);
        if (safeLen > 0) {
          emitCapped('stdout', pendingStdout.slice(0, safeLen));
          pendingStdout = pendingStdout.slice(safeLen);
        }
        return;
      }
    };

    child.stdout.on('data', (chunk: Buffer) => {
      if (truncated) return;
      pendingStdout += stdoutDecoder.write(chunk);
      drainStdoutBuffer(false);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (truncated) return;
      const text = stderrDecoder.write(chunk);
      if (text) {
        emitCapped('stderr', text);
      }
    });

    const finalize = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;

      if (session.forceKillTimer) {
        clearTimeout(session.forceKillTimer);
        session.forceKillTimer = null;
      }

      const trailingStdout = stdoutDecoder.end();
      if (trailingStdout) {
        pendingStdout += trailingStdout;
      }
      drainStdoutBuffer(true);

      const trailingStderr = stderrDecoder.end();
      if (trailingStderr && !truncated) {
        emitCapped('stderr', trailingStderr);
      }

      if (capturedCwd && isValidDirectory(capturedCwd)) {
        if (capturedCwd !== session.cwd) {
          session.prevCwd = session.cwd;
          session.cwd = capturedCwd;
        }
      }

      if (session.activeChild === child) {
        session.activeChild = null;
        session.running = false;
      }

      // Only emit exit if session still exists
      if (this.sessions.has(sessionId)) {
        this.emitExit({
          sessionId,
          exitCode,
          signal,
          cwd: session.cwd,
          durationMs: Date.now() - startedAt,
        });
      }
    };

    child.on('error', (err) => {
      this.emitOutput(sessionId, 'stderr', `执行出错: ${err.message}\n`);
      finalize(1, null);
    });

    child.on('close', (code, signal) => {
      finalize(code, signal);
    });

    return { ok: true, cwd: session.cwd };
  }

  writeStdin(sessionId: string, input: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session || !session.running || !session.activeChild) return false;
    const stdin = session.activeChild.stdin;
    if (!stdin || stdin.destroyed || !stdin.writable) return false;
    try {
      stdin.write(input);
      return true;
    } catch {
      return false;
    }
  }

  private terminateChildProcess(
    session: InternalSession,
    child: ChildProcessWithoutNullStreams,
    immediateKill = false
  ): void {
    if (session.forceKillTimer) {
      clearTimeout(session.forceKillTimer);
      session.forceKillTimer = null;
    }

    if (process.platform === 'win32') {
      if (child.pid) {
        try {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
          return;
        } catch {
          // Fallback to child.kill
        }
      }
      try {
        child.kill();
      } catch {
        // Ignore
      }
      return;
    }

    const sig: NodeJS.Signals = immediateKill ? 'SIGKILL' : 'SIGINT';
    const sendSignal = (targetSig: NodeJS.Signals) => {
      if (child.pid) {
        try {
          process.kill(-child.pid, targetSig);
          return;
        } catch {
          // Fallback to direct child signal
        }
      }
      try {
        child.kill(targetSig);
      } catch {
        // Ignore already exited
      }
    };

    sendSignal(sig);

    if (!immediateKill) {
      session.forceKillTimer = setTimeout(() => {
        session.forceKillTimer = null;
        if (session.activeChild === child && child.exitCode === null && child.signalCode === null) {
          sendSignal('SIGKILL');
        }
      }, FORCE_KILL_DELAY_MS);
    }
  }

  interruptSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session || !session.running || !session.activeChild) {
      return false;
    }
    this.terminateChildProcess(session, session.activeChild, false);
    return true;
  }

  closeSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (session.activeChild) {
      this.terminateChildProcess(session, session.activeChild, true);
      session.activeChild = null;
    }
    if (session.forceKillTimer) {
      clearTimeout(session.forceKillTimer);
      session.forceKillTimer = null;
    }
    session.running = false;
    this.sessions.delete(sessionId);
  }

  killAll(): void {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.closeSession(sessionId);
    }
  }
}

export function getDefaultTerminalPresets(
  platform: NodeJS.Platform = process.platform
): TerminalCommandPreset[] {
  const isWin = platform === 'win32';
  const isMac = platform === 'darwin';

  return [
    // 系统与磁盘 (system)
    {
      id: 'builtin-disk-usage',
      name: '磁盘空间概览',
      command: isWin ? 'Get-PSDrive -PSProvider FileSystem' : 'df -h',
      category: 'system',
      builtin: true,
    },
    {
      id: 'builtin-dir-top10',
      name: '当前目录体积 Top 10',
      command: isWin
        ? "Get-ChildItem -Force -ErrorAction SilentlyContinue | ForEach-Object { $s = if ($_.PSIsContainer) { (Get-ChildItem $_.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum } else { $_.Length }; [PSCustomObject]@{ Name = $_.Name; MB = [math]::Round(($s / 1MB), 2) } } | Sort-Object MB -Descending | Select-Object -First 10"
        : 'du -sh * 2>/dev/null | sort -hr | head -n 10',
      category: 'system',
      builtin: true,
    },
    {
      id: 'builtin-sys-info',
      name: '系统与硬件信息',
      command: isWin
        ? 'systeminfo | Select-String "OS|内存|System"'
        : isMac
        ? 'sw_vers && uname -m && uptime'
        : 'uname -a && uptime',
      category: 'system',
      builtin: true,
    },
    {
      id: 'builtin-large-files',
      name: '查找 >100MB 大文件',
      command: isWin
        ? "Get-ChildItem -Recurse -File -Depth 4 -ErrorAction SilentlyContinue | Where-Object { $_.Length -gt 100MB } | Sort-Object Length -Descending | Select-Object -First 20 FullName, @{N='MB';E={[math]::Round($_.Length/1MB,1)}}"
        : 'find . -maxdepth 4 -type f -size +100M -exec ls -lh {} + 2>/dev/null | head -n 20',
      category: 'system',
      builtin: true,
    },
    {
      id: 'builtin-list-all',
      name: '列出全部文件含隐藏',
      command: isWin ? 'Get-ChildItem -Force' : 'ls -la',
      category: 'system',
      builtin: true,
    },

    // 网络与端口 (network)
    {
      id: 'builtin-listen-ports',
      name: '查看监听端口',
      command: isWin ? 'netstat -ano | findstr LISTENING' : 'lsof -iTCP -sTCP:LISTEN -n -P',
      category: 'network',
      builtin: true,
    },
    {
      id: 'builtin-local-ip',
      name: '查看本机 IP',
      command: isWin ? 'ipconfig' : isMac ? 'ifconfig | grep "inet "' : 'ip -brief addr',
      category: 'network',
      builtin: true,
    },
    {
      id: 'builtin-http-check',
      name: '测试网络连通',
      command: isWin
        ? 'curl.exe -I -s --max-time 5 https://www.baidu.com | Select-Object -First 5'
        : 'curl -I -s --max-time 5 https://www.baidu.com | head -n 5',
      category: 'network',
      builtin: true,
    },
    {
      id: 'builtin-ping-test',
      name: 'Ping 延迟测试',
      command: isWin ? 'ping -n 4 223.5.5.5' : 'ping -c 4 223.5.5.5',
      category: 'network',
      builtin: true,
    },
    {
      id: 'builtin-public-ip',
      name: '查看公网 IP',
      command: isWin
        ? '(Invoke-RestMethod https://ifconfig.me)'
        : 'curl -s --max-time 5 https://ifconfig.me && echo ""',
      category: 'network',
      builtin: true,
    },
    {
      id: 'builtin-flush-dns',
      name: '刷新 DNS 缓存',
      command: isWin
        ? 'ipconfig /flushdns'
        : isMac
        ? 'dscacheutil -flushcache'
        : 'resolvectl flush-caches',
      category: 'network',
      builtin: true,
    },

    // 开发与 Git (dev)
    {
      id: 'builtin-git-status',
      name: 'Git 仓库状态',
      command: 'git status -sb',
      category: 'dev',
      builtin: true,
    },
    {
      id: 'builtin-git-log',
      name: 'Git 最近 15 条提交',
      command: 'git log --oneline --decorate -n 15',
      category: 'dev',
      builtin: true,
    },
    {
      id: 'builtin-git-branches',
      name: 'Git 分支列表',
      command: 'git branch -a',
      category: 'dev',
      builtin: true,
    },
    {
      id: 'builtin-dev-versions',
      name: '开发环境版本',
      command: isWin
        ? 'node -v; npm -v; python --version; git --version'
        : 'node -v; npm -v; python3 --version; git --version',
      category: 'dev',
      builtin: true,
    },
    {
      id: 'builtin-npm-cache-clean',
      name: '清理 npm 缓存',
      command: 'npm cache clean --force',
      category: 'dev',
      builtin: true,
    },
    {
      id: 'builtin-docker-ps',
      name: '查看 Docker 容器',
      command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"',
      category: 'dev',
      builtin: true,
    },

    // 进程管理 (process)
    {
      id: 'builtin-cpu-top10',
      name: 'CPU 占用 Top 10',
      command: isWin
        ? 'Get-Process | Sort-Object CPU -Descending | Select-Object -First 10'
        : isMac
        ? 'ps aux -r | head -n 11'
        : 'ps aux --sort=-%cpu | head -n 11',
      category: 'process',
      builtin: true,
    },
    {
      id: 'builtin-mem-top10',
      name: '内存占用 Top 10',
      command: isWin
        ? 'Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 10'
        : isMac
        ? 'ps aux -m | head -n 11'
        : 'ps aux --sort=-%mem | head -n 11',
      category: 'process',
      builtin: true,
    },
    {
      id: 'builtin-port-3000',
      name: '查 3000 端口占用',
      command: isWin ? 'netstat -ano | findstr :3000' : 'lsof -i :3000 -n -P',
      category: 'process',
      builtin: true,
    },
  ];
}
