import fs from 'fs';
import os from 'os';
import dns from 'dns';
import net from 'net';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { performance } from 'perf_hooks';
import { getPlatform } from './platform';
import { getRunningProcesses, isProtectedProcess } from './processMonitor';
import type {
  ActiveConnectionsSnapshot,
  ConnectivityProbeResult,
  DnsLookupResult,
  DnsRecordType,
  NetworkConnectionItem,
  NetworkEnvironment,
  NetworkInterfaceInfo,
  PingResult,
  ProxyConfigInfo,
  TcpProbeResult,
} from './types';

const execFileAsync = promisify(execFile);

/**
 * Resolves standard POSIX system binaries even when `/sbin` or `/usr/sbin`
 * are missing from `process.env.PATH` (e.g. Finder-launched Electron apps).
 */
function resolveBinary(name: string, candidates: string[]): string {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return name;
}

const VALID_HOSTNAME_RE =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.?$/;

const VALID_DNS_RECORD_TYPES: ReadonlySet<DnsRecordType> = new Set([
  'A',
  'AAAA',
  'CNAME',
  'MX',
  'TXT',
  'NS',
]);

/**
 * Strictly validates a hostname, IPv4, or IPv6 literal.
 * Prevents flag injection (leading `-`) and shell/control character smuggling.
 */
export function validateHostInput(host: string): string {
  if (typeof host !== 'string') {
    throw new Error('请输入有效的主机名或 IP 地址');
  }
  const trimmed = host.trim();
  if (!trimmed) {
    throw new Error('请输入有效的主机名或 IP 地址');
  }
  if (trimmed.length > 253) {
    throw new Error('主机名长度超出限制（最多 253 个字符）');
  }
  if (trimmed.startsWith('-')) {
    throw new Error('主机名不能以 "-" 开头');
  }
  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('主机名不能包含空格或控制字符');
  }

  // Unwrap bracketed IPv6 literal such as [::1]
  const unwrapped =
    trimmed.startsWith('[') && trimmed.endsWith(']')
      ? trimmed.slice(1, -1)
      : trimmed;

  if (net.isIP(unwrapped) !== 0) {
    return unwrapped;
  }

  if (VALID_HOSTNAME_RE.test(trimmed)) {
    return trimmed;
  }

  throw new Error('无效的主机名或 IP 地址，仅允许字母、数字、点、连字符或合法 IP');
}

function validatePortInput(port: number): number {
  const num = Number(port);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error('端口号必须是 1 到 65535 之间的整数');
  }
  return num;
}

function decodeLsofCommand(raw: string): string {
  return raw.replace(/\\x([0-9a-fA-F]{2})/g, (_m, hex: string) => {
    const code = parseInt(hex, 16);
    return Number.isFinite(code) ? String.fromCharCode(code) : ' ';
  });
}

function parseEndpoint(raw: string): { address: string; port: number | null } {
  const text = raw.trim();
  if (!text || text === '*:*') {
    return { address: '*', port: null };
  }

  if (text.startsWith('[')) {
    const bracketMatch = text.match(/^\[([^\]]+)\](?::(\*|\d+))?$/);
    if (bracketMatch) {
      const address = bracketMatch[1];
      const portStr = bracketMatch[2];
      const port =
        portStr && portStr !== '*' && /^\d+$/.test(portStr) ? Number(portStr) : null;
      return { address, port };
    }
  }

  const lastColon = text.lastIndexOf(':');
  if (lastColon !== -1) {
    const addr = text.slice(0, lastColon);
    const portStr = text.slice(lastColon + 1);
    const port = portStr === '*' || !/^\d+$/.test(portStr) ? null : Number(portStr);
    return { address: addr || '*', port };
  }

  return { address: text, port: null };
}

function getStateSortRank(item: NetworkConnectionItem): number {
  if (item.state === 'LISTEN') return 0;
  if (item.state === 'ESTABLISHED') return 1;
  if (item.protocol === 'TCP') return 2;
  return 3;
}

function sortAndDedupeConnections(items: NetworkConnectionItem[]): NetworkConnectionItem[] {
  const seen = new Set<string>();
  const deduped: NetworkConnectionItem[] = [];

  for (const item of items) {
    const key = `${item.protocol}|${item.localAddress}:${item.localPort}|${item.remoteAddress}:${
      item.remotePort ?? '*'
    }|${item.state}|${item.pid ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({ ...item, id: key });
  }

  deduped.sort((a, b) => {
    const rankDiff = getStateSortRank(a) - getStateSortRank(b);
    if (rankDiff !== 0) return rankDiff;
    if (a.localPort !== b.localPort) return a.localPort - b.localPort;
    return a.processName.localeCompare(b.processName);
  });

  return deduped;
}

/**
 * Parses macOS/Linux `lsof -i -n -P` output into normalized connection items.
 */
export function parseMacLsofOutput(output: string): NetworkConnectionItem[] {
  const results: NetworkConnectionItem[] = [];
  const lines = output.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('COMMAND')) continue;

    // Columns: COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME
    const match = line.match(
      /^(\S+)\s+(\d+)\s+\S+\s+\S+\s+(?:IPv4|IPv6)\s+.*?\b(TCP|UDP)\s+(.+)$/i
    );
    if (!match) continue;

    const processName = decodeLsofCommand(match[1]);
    const pid = Number(match[2]);
    const protocol = match[3].toUpperCase() as 'TCP' | 'UDP';
    const nameField = match[4].trim();

    const stateMatch = nameField.match(/\(([A-Z0-9_]+)\)\s*$/i);
    const state = stateMatch
      ? stateMatch[1].toUpperCase()
      : protocol === 'UDP'
        ? 'UDP'
        : 'UNKNOWN';

    const endpointPart = stateMatch
      ? nameField.slice(0, stateMatch.index).trim()
      : nameField;

    let localAddress = '*';
    let localPort = 0;
    let remoteAddress = '*';
    let remotePort: number | null = null;

    const arrowIdx = endpointPart.indexOf('->');
    if (arrowIdx !== -1) {
      const localEp = parseEndpoint(endpointPart.slice(0, arrowIdx));
      const remoteEp = parseEndpoint(endpointPart.slice(arrowIdx + 2));
      localAddress = localEp.address;
      localPort = localEp.port ?? 0;
      remoteAddress = remoteEp.address;
      remotePort = remoteEp.port;
    } else {
      const localEp = parseEndpoint(endpointPart);
      localAddress = localEp.address;
      localPort = localEp.port ?? 0;
    }

    results.push({
      id: '',
      protocol,
      localAddress,
      localPort,
      remoteAddress,
      remotePort,
      state,
      pid: Number.isFinite(pid) ? pid : null,
      processName,
      protected: Number.isFinite(pid) ? isProtectedProcess(pid, processName, processName) : true,
    });
  }

  return sortAndDedupeConnections(results);
}

/**
 * Parses Windows `netstat -ano` output into normalized connection items,
 * enriching process names using a PID -> name map.
 */
export function parseWindowsNetstatOutput(
  output: string,
  pidNameMap: Map<number, string>
): NetworkConnectionItem[] {
  const results: NetworkConnectionItem[] = [];
  const lines = output.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // TCP LOCAL FOREIGN STATE PID
    const tcpMatch = line.match(/^TCP\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d+)$/i);
    if (tcpMatch) {
      const localEp = parseEndpoint(tcpMatch[1]);
      const remoteEp = parseEndpoint(tcpMatch[2]);
      const rawState = tcpMatch[3].toUpperCase();
      const state = rawState === 'LISTENING' ? 'LISTEN' : rawState;
      const pid = Number(tcpMatch[4]);
      const processName =
        pidNameMap.get(pid) ||
        (pid === 0 ? 'System Idle Process' : pid === 4 ? 'System' : `PID ${pid}`);

      results.push({
        id: '',
        protocol: 'TCP',
        localAddress: localEp.address,
        localPort: localEp.port ?? 0,
        remoteAddress: remoteEp.address,
        remotePort: remoteEp.port,
        state,
        pid: Number.isFinite(pid) ? pid : null,
        processName,
        protected:
          !Number.isFinite(pid) ||
          pid === 0 ||
          pid === 4 ||
          isProtectedProcess(pid, processName, processName),
      });
      continue;
    }

    // UDP LOCAL FOREIGN PID (no state column)
    const udpMatch = line.match(/^UDP\s+(\S+)\s+(\S+)\s+(\d+)$/i);
    if (udpMatch) {
      const localEp = parseEndpoint(udpMatch[1]);
      const remoteEp = parseEndpoint(udpMatch[2]);
      const pid = Number(udpMatch[3]);
      const processName =
        pidNameMap.get(pid) ||
        (pid === 0 ? 'System Idle Process' : pid === 4 ? 'System' : `PID ${pid}`);

      results.push({
        id: '',
        protocol: 'UDP',
        localAddress: localEp.address,
        localPort: localEp.port ?? 0,
        remoteAddress: remoteEp.address,
        remotePort: remoteEp.port,
        state: 'UDP',
        pid: Number.isFinite(pid) ? pid : null,
        processName,
        protected:
          !Number.isFinite(pid) ||
          pid === 0 ||
          pid === 4 ||
          isProtectedProcess(pid, processName, processName),
      });
    }
  }

  return sortAndDedupeConnections(results);
}

/**
 * Parses ping output for macOS, Linux, Windows English, and Windows Chinese locales.
 */
export function parsePingOutput(
  output: string,
  platform: NodeJS.Platform
): Omit<PingResult, 'host' | 'rawOutput' | 'error'> {
  let transmitted = 0;
  let received = 0;
  let lossPercent = 100;
  let minMs: number | null = null;
  let avgMs: number | null = null;
  let maxMs: number | null = null;

  const parseWin = () => {
    const statsEn = output.match(
      /Sent\s*=\s*(\d+),\s*Received\s*=\s*(\d+)(?:,\s*Lost\s*=\s*\d+\s*\(([\d.]+)%\s*loss\))?/i
    );
    const statsZh = output.match(
      /已发送\s*=\s*(\d+)[,，]\s*已接收\s*=\s*(\d+)(?:[,，]\s*丢失\s*=\s*\d+\s*\(([\d.]+)%\s*丢失\))?/
    );
    const stats = statsEn || statsZh;
    if (stats) {
      transmitted = Number(stats[1]) || 0;
      received = Number(stats[2]) || 0;
      lossPercent =
        stats[3] !== undefined
          ? Number(stats[3])
          : transmitted > 0
            ? Number((((transmitted - received) / transmitted) * 100).toFixed(1))
            : 100;
    }

    const rttEn = output.match(
      /Minimum\s*=\s*([\d.]+)\s*ms[,，]\s*Maximum\s*=\s*([\d.]+)\s*ms[,，]\s*Average\s*=\s*([\d.]+)\s*ms/i
    );
    const rttZh = output.match(
      /最短\s*=\s*([\d.]+)\s*ms[,，]\s*最长\s*=\s*([\d.]+)\s*ms[,，]\s*平均\s*=\s*([\d.]+)\s*ms/
    );
    const rtt = rttEn || rttZh;
    if (rtt) {
      minMs = Number(Number(rtt[1]).toFixed(2));
      maxMs = Number(Number(rtt[2]).toFixed(2));
      avgMs = Number(Number(rtt[3]).toFixed(2));
    }
  };

  const parsePosix = () => {
    const stats = output.match(
      /(\d+)\s+packets?\s+transmitted,\s+(\d+)\s+(?:packets?\s+)?received,(?:[^%\n]*?)\s+([\d.]+)%\s+packet\s+loss/i
    );
    if (stats) {
      transmitted = Number(stats[1]) || 0;
      received = Number(stats[2]) || 0;
      lossPercent = Number(Number(stats[3]).toFixed(1));
    }

    const rtt = output.match(
      /(?:round-trip|rtt)\s+min\/avg\/max\/(?:stddev|mdev)\s*=\s*([\d.]+)\/([\d.]+)\/([\d.]+)(?:\/[\d.]+)?\s*ms/i
    );
    if (rtt) {
      minMs = Number(Number(rtt[1]).toFixed(2));
      avgMs = Number(Number(rtt[2]).toFixed(2));
      maxMs = Number(Number(rtt[3]).toFixed(2));
    }
  };

  if (platform === 'win32') {
    parseWin();
    if (transmitted === 0) parsePosix();
  } else {
    parsePosix();
    if (transmitted === 0) parseWin();
  }

  return {
    reachable: received > 0,
    transmitted,
    received,
    lossPercent: Number.isFinite(lossPercent) ? lossPercent : 100,
    minMs,
    avgMs,
    maxMs,
  };
}

function detectEnvProxy(): ProxyConfigInfo {
  const httpProxy = process.env.HTTP_PROXY || process.env.http_proxy || undefined;
  const httpsProxy = process.env.HTTPS_PROXY || process.env.https_proxy || undefined;
  const allProxy = process.env.ALL_PROXY || process.env.all_proxy || undefined;
  const noProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  const bypassList = noProxy
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const socksProxy =
    allProxy && /^socks/i.test(allProxy) ? allProxy : undefined;
  const resolvedHttp = httpProxy || (!socksProxy ? allProxy : undefined);
  const resolvedHttps = httpsProxy || (!socksProxy ? allProxy : undefined);

  const enabled = Boolean(resolvedHttp || resolvedHttps || socksProxy);
  if (!enabled) {
    return { enabled: false, source: 'none' };
  }

  return {
    enabled: true,
    httpProxy: resolvedHttp,
    httpsProxy: resolvedHttps,
    socksProxy,
    bypassList: bypassList.length > 0 ? bypassList : undefined,
    source: 'env',
  };
}

export function parseMacScutilProxy(output: string): ProxyConfigInfo {
  const getVal = (key: string): string | undefined => {
    const match = output.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'm'));
    return match ? match[1].trim() : undefined;
  };

  const httpEnabled = getVal('HTTPEnable') === '1';
  const httpsEnabled = getVal('HTTPSEnable') === '1';
  const socksEnabled = getVal('SOCKSEnable') === '1';
  const pacEnabled = getVal('ProxyAutoConfigEnable') === '1';

  const httpHost = getVal('HTTPProxy');
  const httpPort = getVal('HTTPPort');
  const httpsHost = getVal('HTTPSProxy');
  const httpsPort = getVal('HTTPSPort');
  const socksHost = getVal('SOCKSProxy');
  const socksPort = getVal('SOCKSPort');
  const pacUrl = pacEnabled ? getVal('ProxyAutoConfigURLString') : undefined;

  const httpProxy =
    httpEnabled && httpHost ? `http://${httpHost}${httpPort ? `:${httpPort}` : ''}` : undefined;
  const httpsProxy =
    httpsEnabled && httpsHost
      ? `http://${httpsHost}${httpsPort ? `:${httpsPort}` : ''}`
      : undefined;
  const socksProxy =
    socksEnabled && socksHost
      ? `socks5://${socksHost}${socksPort ? `:${socksPort}` : ''}`
      : undefined;

  const bypassList: string[] = [];
  const exceptionsBlock = output.match(/ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/);
  if (exceptionsBlock) {
    const itemRe = /^\s*\d+\s*:\s*(.+)$/gm;
    let m: RegExpExecArray | null;
    while ((m = itemRe.exec(exceptionsBlock[1])) !== null) {
      const val = m[1].trim();
      if (val) bypassList.push(val);
    }
  }

  const enabled = Boolean(httpProxy || httpsProxy || socksProxy || pacUrl);
  if (!enabled) {
    return { enabled: false, source: 'none' };
  }

  return {
    enabled: true,
    httpProxy,
    httpsProxy,
    socksProxy,
    pacUrl,
    bypassList: bypassList.length > 0 ? bypassList : undefined,
    source: 'macos-scutil',
  };
}

async function detectSystemProxy(): Promise<ProxyConfigInfo> {
  const platform = getPlatform();

  if (platform === 'darwin') {
    try {
      const scutilBin = resolveBinary('scutil', ['/usr/sbin/scutil']);
      const { stdout } = await execFileAsync(scutilBin, ['--proxy'], {
        timeout: 3000,
        maxBuffer: 512 * 1024,
      });
      const parsed = parseMacScutilProxy(stdout);
      if (parsed.enabled) return parsed;
    } catch {
      // Fall through to env vars
    }
  } else if (platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'reg',
        [
          'query',
          'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
        ],
        { timeout: 3000, maxBuffer: 512 * 1024 }
      );
      const enableMatch = stdout.match(/ProxyEnable\s+REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)/i);
      const proxyEnabled = enableMatch
        ? parseInt(enableMatch[1], enableMatch[1].startsWith('0x') ? 16 : 10) === 1
        : false;
      const serverMatch = stdout.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
      const pacMatch = stdout.match(/AutoConfigURL\s+REG_SZ\s+(.+)/i);
      const overrideMatch = stdout.match(/ProxyOverride\s+REG_SZ\s+(.+)/i);

      const proxyServer = serverMatch ? serverMatch[1].trim() : undefined;
      const pacUrl = pacMatch ? pacMatch[1].trim() : undefined;
      const bypassList = overrideMatch
        ? overrideMatch[1]
            .trim()
            .split(/[;,]/)
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;

      if ((proxyEnabled && proxyServer) || pacUrl) {
        let httpProxy: string | undefined;
        let httpsProxy: string | undefined;
        let socksProxy: string | undefined;

        if (proxyEnabled && proxyServer) {
          if (proxyServer.includes('=')) {
            for (const part of proxyServer.split(';')) {
              const [scheme, addr] = part.split('=').map((s) => s.trim());
              if (!addr) continue;
              const lower = scheme.toLowerCase();
              if (lower === 'http') httpProxy = addr;
              else if (lower === 'https') httpsProxy = addr;
              else if (lower === 'socks') socksProxy = addr;
            }
          } else {
            httpProxy = proxyServer;
            httpsProxy = proxyServer;
          }
        }

        return {
          enabled: true,
          httpProxy,
          httpsProxy,
          socksProxy,
          pacUrl,
          bypassList: bypassList && bypassList.length > 0 ? bypassList : undefined,
          source: 'windows-registry',
        };
      }
    } catch {
      // Try WinHTTP next
    }

    try {
      const { stdout } = await execFileAsync('netsh', ['winhttp', 'show', 'proxy'], {
        timeout: 3000,
        maxBuffer: 256 * 1024,
      });
      const serverMatch = stdout.match(/Proxy Server\(s\)\s*:\s*(.+)/i);
      const bypassMatch = stdout.match(/Bypass List\s*:\s*(.+)/i);
      const proxyServer = serverMatch ? serverMatch[1].trim() : undefined;
      if (proxyServer && !/direct access/i.test(proxyServer)) {
        const bypassList =
          bypassMatch && !/\(none\)/i.test(bypassMatch[1])
            ? bypassMatch[1]
                .trim()
                .split(/[;,]/)
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined;
        return {
          enabled: true,
          httpProxy: proxyServer,
          httpsProxy: proxyServer,
          bypassList,
          source: 'windows-winhttp',
        };
      }
    } catch {
      // Fall through to env vars
    }
  }

  return detectEnvProxy();
}

async function detectDefaultGateway(): Promise<string | undefined> {
  const platform = getPlatform();
  try {
    if (platform === 'darwin') {
      const routeBin = resolveBinary('route', ['/sbin/route']);
      const { stdout } = await execFileAsync(routeBin, ['-n', 'get', 'default'], {
        timeout: 2500,
        maxBuffer: 128 * 1024,
      });
      const match = stdout.match(/gateway:\s*(\S+)/i);
      return match ? match[1].trim() : undefined;
    }
    if (platform === 'linux') {
      const ipBin = resolveBinary('ip', ['/sbin/ip', '/usr/sbin/ip', '/bin/ip', '/usr/bin/ip']);
      const { stdout } = await execFileAsync(ipBin, ['route', 'show', 'default'], {
        timeout: 2500,
        maxBuffer: 128 * 1024,
      });
      const match = stdout.match(/default\s+via\s+(\S+)/i);
      return match ? match[1].trim() : undefined;
    }
    if (platform === 'win32') {
      const { stdout } = await execFileAsync('route', ['print', '0.0.0.0'], {
        timeout: 2500,
        maxBuffer: 256 * 1024,
      });
      const match = stdout.match(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)/m);
      return match ? match[1].trim() : undefined;
    }
  } catch {
    // Best-effort only
  }
  return undefined;
}

export async function getNetworkEnvironment(): Promise<NetworkEnvironment> {
  const rawIfaces = os.networkInterfaces();
  const interfaces: NetworkInterfaceInfo[] = [];

  for (const [name, entries] of Object.entries(rawIfaces)) {
    if (!entries || entries.length === 0) continue;

    let ipv4: string | undefined;
    let ipv6: string | undefined;
    let mac: string | undefined;
    let netmask: string | undefined;
    let internal = true;

    for (const entry of entries) {
      if (!entry.internal) internal = false;
      const family = String(entry.family);
      if ((family === 'IPv4' || family === '4') && !ipv4) {
        ipv4 = entry.address;
        netmask = entry.netmask;
      } else if ((family === 'IPv6' || family === '6') && !ipv6) {
        ipv6 = entry.address;
      }
      if (!mac && entry.mac && entry.mac !== '00:00:00:00:00:00') {
        mac = entry.mac;
      }
    }

    interfaces.push({
      name,
      ipv4,
      ipv6,
      mac,
      netmask,
      internal,
      familyCount: entries.length,
    });
  }

  // Sort: external interfaces with IPv4 first, then external IPv6, then internal loopback last
  interfaces.sort((a, b) => {
    const score = (i: NetworkInterfaceInfo) =>
      (i.internal ? 4 : 0) + (i.ipv4 ? 0 : 2) + (i.ipv6 ? 0 : 1);
    const diff = score(a) - score(b);
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  });

  const [proxy, defaultGateway] = await Promise.all([
    detectSystemProxy(),
    detectDefaultGateway(),
  ]);

  let dnsServers: string[] = [];
  try {
    dnsServers = dns.getServers();
  } catch {
    dnsServers = [];
  }

  return {
    hostname: os.hostname(),
    interfaces,
    dnsServers,
    proxy,
    defaultGateway,
    capturedAt: Date.now(),
  };
}

export async function getActiveConnections(): Promise<ActiveConnectionsSnapshot> {
  const platform = getPlatform();
  let connections: NetworkConnectionItem[] = [];

  if (platform === 'win32') {
    const [netstatOut, procSnap] = await Promise.all([
      execFileAsync('netstat', ['-ano'], {
        timeout: 8000,
        maxBuffer: 8 * 1024 * 1024,
      })
        .then((r) => r.stdout)
        .catch(() => ''),
      getRunningProcesses().catch(() => null),
    ]);

    const pidNameMap = new Map<number, string>();
    if (procSnap) {
      for (const proc of procSnap.processes) {
        pidNameMap.set(proc.pid, proc.appName || proc.name);
      }
    }
    connections = parseWindowsNetstatOutput(netstatOut, pidNameMap);
  } else {
    try {
      const lsofBin = resolveBinary('lsof', ['/usr/sbin/lsof', '/usr/bin/lsof']);
      const { stdout } = await execFileAsync(lsofBin, ['-i', '-n', '-P'], {
        timeout: 8000,
        maxBuffer: 8 * 1024 * 1024,
      });
      connections = parseMacLsofOutput(stdout);
    } catch (err) {
      // lsof sometimes exits with code 1 when no sockets match or with partial stdout
      const maybeStdout =
        err && typeof err === 'object' && 'stdout' in err
          ? String((err as { stdout?: unknown }).stdout || '')
          : '';
      if (maybeStdout.trim()) {
        connections = parseMacLsofOutput(maybeStdout);
      } else {
        connections = [];
      }
    }
  }

  return {
    connections,
    capturedAt: Date.now(),
    totalCount: connections.length,
  };
}

async function connectTcpInternal(
  targetHost: string,
  port: number,
  timeoutMs: number
): Promise<{ reachable: boolean; latencyMs: number | null; error?: string }> {
  return new Promise((resolve) => {
    const start = performance.now();
    let settled = false;
    const socket = net.createConnection({ host: targetHost, port });

    const finish = (result: { reachable: boolean; latencyMs: number | null; error?: string }) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);

    socket.once('connect', () => {
      const elapsed = Math.max(0.1, Number((performance.now() - start).toFixed(1)));
      finish({ reachable: true, latencyMs: elapsed });
    });

    socket.once('timeout', () => {
      finish({ reachable: false, latencyMs: null, error: `连接超时（>${timeoutMs}ms）` });
    });

    socket.once('error', (err: NodeJS.ErrnoException) => {
      finish({
        reachable: false,
        latencyMs: null,
        error: err.code ? `${err.code}: ${err.message}` : err.message,
      });
    });
  });
}

export async function probeTcpPort(
  host: string,
  port: number,
  timeoutMs = 4000
): Promise<TcpProbeResult> {
  const cleanHost = validateHostInput(host);
  const cleanPort = validatePortInput(port);
  const safeTimeout = Math.min(15000, Math.max(300, Math.round(Number(timeoutMs) || 4000)));

  let resolvedIp: string | undefined;
  if (net.isIP(cleanHost) !== 0) {
    resolvedIp = cleanHost;
  } else {
    try {
      const lookup = await dns.promises.lookup(cleanHost);
      resolvedIp = lookup.address;
    } catch (err) {
      return {
        host: cleanHost,
        port: cleanPort,
        reachable: false,
        latencyMs: null,
        error: err instanceof Error ? `DNS 解析失败: ${err.message}` : 'DNS 解析失败',
      };
    }
  }

  const tcp = await connectTcpInternal(resolvedIp || cleanHost, cleanPort, safeTimeout);
  return {
    host: cleanHost,
    port: cleanPort,
    reachable: tcp.reachable,
    latencyMs: tcp.latencyMs,
    resolvedIp,
    error: tcp.error,
  };
}

const CONNECTIVITY_TARGETS = [
  { id: 'cloudflare', name: 'Cloudflare DNS', host: '1.1.1.1', port: 443 },
  { id: 'alidns', name: '阿里公共 DNS', host: '223.5.5.5', port: 443 },
  { id: 'github', name: 'GitHub', host: 'github.com', port: 443 },
  { id: 'baidu', name: '百度', host: 'www.baidu.com', port: 443 },
] as const;

export async function runConnectivityCheck(): Promise<ConnectivityProbeResult[]> {
  return Promise.all(
    CONNECTIVITY_TARGETS.map(async (target): Promise<ConnectivityProbeResult> => {
      const isIp = net.isIP(target.host) !== 0;
      let resolvedIp: string | undefined = isIp ? target.host : undefined;
      let dnsMs: number | null = null;

      if (!isIp) {
        const dnsStart = performance.now();
        try {
          const lookup = await dns.promises.lookup(target.host);
          dnsMs = Math.max(0.1, Number((performance.now() - dnsStart).toFixed(1)));
          resolvedIp = lookup.address;
        } catch (err) {
          return {
            id: target.id,
            name: target.name,
            host: target.host,
            port: target.port,
            reachable: false,
            latencyMs: null,
            dnsMs: null,
            error: err instanceof Error ? `DNS 解析失败: ${err.message}` : 'DNS 解析失败',
          };
        }
      }

      const tcp = await connectTcpInternal(resolvedIp || target.host, target.port, 4000);
      return {
        id: target.id,
        name: target.name,
        host: target.host,
        port: target.port,
        reachable: tcp.reachable,
        latencyMs: tcp.latencyMs,
        resolvedIp,
        dnsMs,
        error: tcp.error,
      };
    })
  );
}

export async function lookupDns(
  host: string,
  recordType: DnsRecordType = 'A'
): Promise<DnsLookupResult> {
  const cleanHost = validateHostInput(host);
  const type: DnsRecordType = VALID_DNS_RECORD_TYPES.has(recordType) ? recordType : 'A';
  const start = performance.now();

  try {
    let records: string[] = [];
    switch (type) {
      case 'A':
        records = await dns.promises.resolve4(cleanHost);
        break;
      case 'AAAA':
        records = await dns.promises.resolve6(cleanHost);
        break;
      case 'CNAME':
        records = await dns.promises.resolveCname(cleanHost);
        break;
      case 'MX': {
        const mx = await dns.promises.resolveMx(cleanHost);
        records = mx
          .sort((a, b) => a.priority - b.priority)
          .map((item) => `优先级 ${item.priority} → ${item.exchange}`);
        break;
      }
      case 'TXT': {
        const txt = await dns.promises.resolveTxt(cleanHost);
        records = txt.map((chunks) => chunks.join(''));
        break;
      }
      case 'NS':
        records = await dns.promises.resolveNs(cleanHost);
        break;
    }

    const elapsedMs = Math.max(0.1, Number((performance.now() - start).toFixed(1)));
    return {
      host: cleanHost,
      recordType: type,
      records,
      elapsedMs,
    };
  } catch (err) {
    const elapsedMs = Math.max(0.1, Number((performance.now() - start).toFixed(1)));
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    const msg =
      code === 'ENODATA'
        ? `未查到该域名的 ${type} 记录`
        : code === 'ENOTFOUND'
          ? '域名不存在或当前 DNS 无法解析'
          : err instanceof Error
            ? err.message
            : String(err);

    return {
      host: cleanHost,
      recordType: type,
      records: [],
      elapsedMs,
      error: msg,
    };
  }
}

export async function pingHost(host: string, count = 4): Promise<PingResult> {
  const cleanHost = validateHostInput(host);
  const safeCount = Math.min(6, Math.max(1, Math.round(Number(count) || 4)));
  const platform = getPlatform();

  let pingBin = 'ping';
  let args: string[];
  if (platform === 'win32') {
    args = ['-n', String(safeCount), '-w', '2000', cleanHost];
  } else if (platform === 'darwin') {
    pingBin = resolveBinary('ping', ['/sbin/ping', '/usr/bin/ping']);
    args = ['-c', String(safeCount), '-t', String(Math.max(4, safeCount * 2)), cleanHost];
  } else {
    pingBin = resolveBinary('ping', ['/bin/ping', '/usr/bin/ping', '/sbin/ping']);
    args = ['-c', String(safeCount), '-w', String(Math.max(4, safeCount * 2)), cleanHost];
  }

  try {
    const { stdout, stderr } = await execFileAsync(pingBin, args, {
      timeout: 15000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const rawOutput = [stdout, stderr].filter(Boolean).join('\n').trim();
    const parsed = parsePingOutput(rawOutput, platform);
    return {
      host: cleanHost,
      ...parsed,
      rawOutput,
      error: parsed.reachable ? undefined : '目标主机未响应',
    };
  } catch (err) {
    const stdout =
      err && typeof err === 'object' && 'stdout' in err
        ? String((err as { stdout?: unknown }).stdout || '')
        : '';
    const stderr =
      err && typeof err === 'object' && 'stderr' in err
        ? String((err as { stderr?: unknown }).stderr || '')
        : '';
    const rawOutput = [stdout, stderr].filter(Boolean).join('\n').trim();
    const parsed = parsePingOutput(rawOutput, platform);
    const errMsg =
      stderr.trim() ||
      (err instanceof Error ? err.message : String(err)) ||
      '目标主机不可达或请求超时';

    return {
      host: cleanHost,
      ...parsed,
      rawOutput: rawOutput || errMsg,
      error: parsed.reachable ? undefined : errMsg,
    };
  }
}
