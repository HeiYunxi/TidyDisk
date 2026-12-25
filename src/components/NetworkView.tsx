import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Globe,
  Lock,
  Network,
  Pause,
  Play,
  Plug,
  Radio,
  RefreshCw,
  Search,
  Server,
  Shield,
  Terminal,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ActiveConnectionsSnapshot,
  ConnectivityProbeResult,
  DnsLookupResult,
  DnsRecordType,
  NetworkConnectionItem,
  NetworkEnvironment,
  PingResult,
  TcpProbeResult,
} from '../types/electron';
import { useToast } from './ToastProvider';

interface NetworkViewProps {
  isActive: boolean;
  onOpenInTerminal?: (cwd?: string, command?: string, runImmediately?: boolean) => void;
}

type SubTab = 'overview' | 'connections' | 'tools';
type ConnFilterMode = 'all' | 'listen' | 'established' | 'tcp' | 'udp';

interface PendingKillConnection {
  pid: number;
  processName: string;
  localPort: number;
  protocol: 'TCP' | 'UDP';
}

const DNS_TYPES: DnsRecordType[] = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'];

const PROXY_SOURCE_LABELS: Record<NetworkEnvironment['proxy']['source'], string> = {
  'macos-scutil': 'macOS 系统网络代理',
  'windows-registry': 'Windows 系统代理',
  'windows-winhttp': 'Windows WinHTTP 代理',
  env: '环境变量代理',
  none: '未启用代理',
};

function formatEndpoint(address: string, port: number | null): string {
  if (!address || address === '*') {
    return port !== null && port > 0 ? `*:${port}` : '*';
  }
  const isIpv6 = address.includes(':');
  const hostPart = isIpv6 ? `[${address}]` : address;
  if (port === null) return `${hostPart}:*`;
  return `${hostPart}:${port}`;
}

function getLatencyBadgeClass(reachable: boolean, latencyMs: number | null): string {
  if (!reachable || latencyMs === null) return 'badge-caution';
  if (latencyMs < 80) return 'badge-safe';
  if (latencyMs < 250) return 'badge-moderate';
  return 'badge-caution';
}

function getLatencyColor(reachable: boolean, latencyMs: number | null): string {
  if (!reachable || latencyMs === null) return 'var(--danger)';
  if (latencyMs < 80) return 'var(--success)';
  if (latencyMs < 250) return 'var(--warning)';
  return 'var(--danger)';
}

function getLatencyBarPercent(reachable: boolean, latencyMs: number | null): number {
  if (!reachable || latencyMs === null) return 100;
  // Logarithmic-feeling visual scale: 10ms -> ~14%, 80ms -> ~38%, 250ms -> ~72%, 500ms+ -> 100%
  return Math.min(100, Math.max(10, Math.round((latencyMs / 400) * 100)));
}

function formatConnState(state: string): string {
  switch (state) {
    case 'LISTEN':
      return '监听中';
    case 'ESTABLISHED':
      return '已连接';
    case 'TIME_WAIT':
      return '等待关闭';
    case 'CLOSE_WAIT':
      return '等待断开';
    case 'SYN_SENT':
      return '连接中';
    case 'SYN_RECV':
      return '握手中';
    case 'FIN_WAIT1':
    case 'FIN_WAIT2':
    case 'FIN_WAIT_1':
    case 'FIN_WAIT_2':
      return '关闭中';
    case 'CLOSED':
      return '已关闭';
    default:
      return state;
  }
}

function getStateVisual(
  state: string,
  protocol: 'TCP' | 'UDP'
): { badgeClass: string; dotColor: string } {
  if (state === 'LISTEN') {
    return { badgeClass: 'badge-safe', dotColor: 'var(--success)' };
  }
  if (state === 'ESTABLISHED') {
    return { badgeClass: 'badge-info', dotColor: 'var(--accent)' };
  }
  if (protocol === 'UDP') {
    return { badgeClass: 'badge-moderate', dotColor: 'var(--warning)' };
  }
  if (state.includes('WAIT') || state.includes('SYN') || state.includes('FIN')) {
    return { badgeClass: 'badge-moderate', dotColor: 'var(--warning)' };
  }
  return { badgeClass: 'badge-neutral', dotColor: 'var(--text-muted)' };
}

function cleanIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
}

export const NetworkView: React.FC<NetworkViewProps> = ({ isActive, onOpenInTerminal }) => {
  const toast = useToast();
  const isWin = window.tidyApi?.platform === 'win32';
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Overview & Connectivity state
  const [env, setEnv] = useState<NetworkEnvironment | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [checks, setChecks] = useState<ConnectivityProbeResult[] | null>(null);
  const [checking, setChecking] = useState(false);

  // Connections state
  const [connSnap, setConnSnap] = useState<ActiveConnectionsSnapshot | null>(null);
  const [connLoading, setConnLoading] = useState(false);
  const [connFilter, setConnFilter] = useState('');
  const [connMode, setConnMode] = useState<ConnFilterMode>('all');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [showAllConns, setShowAllConns] = useState(false);
  const [pendingKill, setPendingKill] = useState<PendingKillConnection | null>(null);
  const [forceKill, setForceKill] = useState(false);
  const [killing, setKilling] = useState(false);
  const [connNotice, setConnNotice] = useState<{ type: 'success' | 'warning'; text: string } | null>(
    null
  );

  // Diagnostic tools state - Ping
  const [pingHostInput, setPingHostInput] = useState('github.com');
  const [pingCount, setPingCount] = useState(4);
  const [pingLoading, setPingLoading] = useState(false);
  const [pingResult, setPingResult] = useState<PingResult | null>(null);
  const [pingError, setPingError] = useState<string | null>(null);
  const [pingRawOpen, setPingRawOpen] = useState(true);

  // Diagnostic tools state - TCP
  const [tcpHostInput, setTcpHostInput] = useState('github.com');
  const [tcpPortInput, setTcpPortInput] = useState('443');
  const [tcpLoading, setTcpLoading] = useState(false);
  const [tcpResult, setTcpResult] = useState<TcpProbeResult | null>(null);
  const [tcpError, setTcpError] = useState<string | null>(null);

  // Diagnostic tools state - DNS
  const [dnsHostInput, setDnsHostInput] = useState('github.com');
  const [dnsType, setDnsType] = useState<DnsRecordType>('A');
  const [dnsLoading, setDnsLoading] = useState(false);
  const [dnsResult, setDnsResult] = useState<DnsLookupResult | null>(null);
  const [dnsError, setDnsError] = useState<string | null>(null);

  const handleCopy = useCallback(
    async (text: string, label?: string) => {
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setCopiedText(text);
        toast.success(label ? `已复制${label}到剪贴板` : '已复制到剪贴板');
        setTimeout(() => {
          setCopiedText((prev) => (prev === text ? null : prev));
        }, 1800);
      } catch {
        toast.error('复制失败');
      }
    },
    [toast]
  );

  const loadEnvironment = useCallback(async () => {
    setEnvLoading(true);
    try {
      const data = await window.tidyApi.getNetworkEnvironment();
      setEnv(data);
    } catch {
      // Ignore transient errors
    } finally {
      setEnvLoading(false);
    }
  }, []);

  const runHealthCheck = useCallback(async () => {
    setChecking(true);
    try {
      const results = await window.tidyApi.runConnectivityCheck();
      setChecks(results);
    } finally {
      setChecking(false);
    }
  }, []);

  const loadConnections = useCallback(async () => {
    setConnLoading(true);
    try {
      const data = await window.tidyApi.getActiveConnections();
      setConnSnap(data);
    } catch {
      // Ignore transient errors
    } finally {
      setConnLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEnvironment();
  }, [loadEnvironment]);

  useEffect(() => {
    if (subTab === 'connections' && !connSnap && !connLoading) {
      void loadConnections();
    }
  }, [subTab, connSnap, connLoading, loadConnections]);

  useEffect(() => {
    if (!isActive || subTab !== 'connections' || !autoRefresh) return;
    const timer = setInterval(() => {
      void loadConnections();
    }, 5000);
    return () => clearInterval(timer);
  }, [isActive, subTab, autoRefresh, loadConnections]);

  useEffect(() => {
    if (!pendingKill) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !killing) {
        e.preventDefault();
        setPendingKill(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingKill, killing]);

  const externalInterfacesCount = useMemo(
    () => (env ? env.interfaces.filter((i) => !i.internal).length : 0),
    [env]
  );

  const connStats = useMemo(() => {
    const list = connSnap?.connections ?? [];
    let listenCount = 0;
    let establishedCount = 0;
    const pids = new Set<number>();
    for (const c of list) {
      if (c.state === 'LISTEN') listenCount += 1;
      if (c.state === 'ESTABLISHED') establishedCount += 1;
      if (c.pid !== null) pids.add(c.pid);
    }
    return {
      total: list.length,
      listenCount,
      establishedCount,
      processCount: pids.size,
    };
  }, [connSnap]);

  const filteredConnections = useMemo(() => {
    const list = connSnap?.connections ?? [];
    const q = connFilter.trim().toLowerCase();
    return list.filter((c) => {
      if (connMode === 'listen' && c.state !== 'LISTEN') return false;
      if (connMode === 'established' && c.state !== 'ESTABLISHED') return false;
      if (connMode === 'tcp' && c.protocol !== 'TCP') return false;
      if (connMode === 'udp' && c.protocol !== 'UDP') return false;
      if (!q) return true;
      return (
        c.processName.toLowerCase().includes(q) ||
        (c.pid !== null && String(c.pid).includes(q)) ||
        String(c.localPort).includes(q) ||
        (c.remotePort !== null && String(c.remotePort).includes(q)) ||
        c.localAddress.toLowerCase().includes(q) ||
        c.remoteAddress.toLowerCase().includes(q) ||
        c.state.toLowerCase().includes(q) ||
        formatConnState(c.state).includes(q)
      );
    });
  }, [connSnap, connFilter, connMode]);

  const visibleConnections = showAllConns
    ? filteredConnections
    : filteredConnections.slice(0, 120);

  const handleExportCsv = () => {
    const rows = [
      [
        'Process',
        'PID',
        'Protocol',
        'LocalAddress',
        'LocalPort',
        'RemoteAddress',
        'RemotePort',
        'State',
      ],
      ...filteredConnections.map((c) => [
        `"${c.processName.replace(/"/g, '""')}"`,
        c.pid !== null ? String(c.pid) : '',
        c.protocol,
        c.localAddress,
        String(c.localPort),
        c.remoteAddress,
        c.remotePort !== null ? String(c.remotePort) : '',
        c.state,
      ]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tidydisk-connections-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`已导出 ${filteredConnections.length} 条连接记录`);
  };

  const handleConfirmKill = async () => {
    if (!pendingKill) return;
    setKilling(true);
    try {
      const res = await window.tidyApi.terminateProcesses([pendingKill.pid], forceKill);
      const target = pendingKill;
      setPendingKill(null);
      setForceKill(false);
      if (res.terminatedCount > 0) {
        const msg = `已结束进程 ${target.processName} (PID ${target.pid})，端口 ${target.localPort} 正在释放`;
        setConnNotice({ type: 'success', text: msg });
        toast.success(msg);
      } else {
        const msg = res.failed[0]?.error || '未能结束该进程（可能权限不足或已退出）';
        setConnNotice({ type: 'warning', text: msg });
        toast.warning(msg);
      }
      setTimeout(() => void loadConnections(), 500);
    } finally {
      setKilling(false);
    }
  };

  const handleRunPing = async (overrideHost?: string) => {
    const host = (overrideHost ?? pingHostInput).trim();
    if (overrideHost !== undefined) setPingHostInput(overrideHost);
    setPingLoading(true);
    setPingError(null);
    try {
      const res = await window.tidyApi.pingHost(host, pingCount);
      setPingResult(res);
    } catch (err) {
      setPingResult(null);
      setPingError(cleanIpcError(err));
    } finally {
      setPingLoading(false);
    }
  };

  const handleRunTcp = async (overrideHost?: string, overridePort?: number) => {
    const host = (overrideHost ?? tcpHostInput).trim();
    const port = overridePort ?? Number(tcpPortInput);
    if (overrideHost !== undefined) setTcpHostInput(overrideHost);
    if (overridePort !== undefined) setTcpPortInput(String(overridePort));
    setTcpLoading(true);
    setTcpError(null);
    try {
      const res = await window.tidyApi.probeTcpPort(host, port, 4000);
      setTcpResult(res);
    } catch (err) {
      setTcpResult(null);
      setTcpError(cleanIpcError(err));
    } finally {
      setTcpLoading(false);
    }
  };

  const handleRunDns = async (overrideHost?: string, overrideType?: DnsRecordType) => {
    const host = (overrideHost ?? dnsHostInput).trim();
    const type = overrideType ?? dnsType;
    if (overrideHost !== undefined) setDnsHostInput(overrideHost);
    if (overrideType !== undefined) setDnsType(overrideType);
    setDnsLoading(true);
    setDnsError(null);
    try {
      const res = await window.tidyApi.lookupDns(host, type);
      setDnsResult(res);
    } catch (err) {
      setDnsResult(null);
      setDnsError(cleanIpcError(err));
    } finally {
      setDnsLoading(false);
    }
  };

  const isOnline = externalInterfacesCount > 0;

  return (
    <div className="stack-md">
      {/* Top Header Strip with Live Status Dot & Segmented Sub-tabs */}
      <div
        className="card row-between"
        style={{ padding: '12px 16px', flexWrap: 'wrap', gap: 12 }}
      >
        <div className="row-wrap" style={{ gap: 12 }}>
          <div
            className="row"
            style={{
              gap: 7,
              padding: '5px 10px',
              borderRadius: 99,
              background: isOnline ? 'var(--success-soft)' : 'var(--warning-soft)',
              color: isOnline ? 'var(--success)' : 'var(--warning)',
              fontSize: 12,
              fontWeight: 650,
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: isOnline ? 'var(--success)' : 'var(--warning)',
                display: 'inline-block',
              }}
            />
            <span>{envLoading ? '检测中' : isOnline ? '网络在线' : '未连接'}</span>
          </div>

          <div className="pill-tabs">
            <button
              type="button"
              className={`pill-tab ${subTab === 'overview' ? 'active' : ''}`}
              onClick={() => setSubTab('overview')}
            >
              网络环境
            </button>
            <button
              type="button"
              className={`pill-tab ${subTab === 'connections' ? 'active' : ''}`}
              onClick={() => setSubTab('connections')}
            >
              连接与端口
              {connSnap && (
                <span
                  className="mono"
                  style={{
                    marginLeft: 6,
                    fontSize: 11,
                    opacity: 0.78,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {connSnap.totalCount}
                </span>
              )}
            </button>
            <button
              type="button"
              className={`pill-tab ${subTab === 'tools' ? 'active' : ''}`}
              onClick={() => setSubTab('tools')}
            >
              诊断工具
            </button>
          </div>

          {copiedText && (
            <span className="badge badge-safe">
              <Check size={12} aria-hidden="true" /> 已复制{' '}
              {copiedText.length > 24 ? `${copiedText.slice(0, 24)}…` : copiedText}
            </span>
          )}
        </div>

        <div className="row" style={{ gap: 8 }}>
          {subTab === 'overview' && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void loadEnvironment()}
                disabled={envLoading}
              >
                <RefreshCw size={13} className={envLoading ? 'spin' : ''} aria-hidden="true" />
                刷新
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void runHealthCheck()}
                disabled={checking}
              >
                <Activity size={13} className={checking ? 'spin' : ''} aria-hidden="true" />
                {checking ? '检测中...' : '连通性检测'}
              </button>
            </>
          )}

          {subTab === 'connections' && (
            <>
              <button
                type="button"
                className={`btn btn-sm ${autoRefresh ? 'btn-primary' : ''}`}
                onClick={() => setAutoRefresh((v) => !v)}
                title="每 5 秒自动刷新连接列表"
              >
                {autoRefresh ? (
                  <Pause size={13} aria-hidden="true" />
                ) : (
                  <Play size={13} aria-hidden="true" />
                )}
                {autoRefresh ? '自动刷新 (5s)' : '自动刷新'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void loadConnections()}
                disabled={connLoading}
              >
                <RefreshCw size={13} className={connLoading ? 'spin' : ''} aria-hidden="true" />
                刷新
              </button>
            </>
          )}
        </div>
      </div>

      {/* ==================== TAB 1: OVERVIEW & CONNECTIVITY ==================== */}
      {subTab === 'overview' && (
        <div className="stack-md">
          {/* 4-Column KPI Strip with Tinted Icon Wells */}
          <div className="grid-4">
            <div className="card stack-sm" style={{ padding: '15px 16px' }}>
              <div className="row-between">
                <span className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
                  主机名 / 网关
                </span>
                <div
                  aria-hidden="true"
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 8,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Server size={15} />
                </div>
              </div>
              <div
                className="truncate"
                style={{ fontSize: 16.5, fontWeight: 750 }}
                title={env?.hostname}
              >
                {env?.hostname || '读取中...'}
              </div>
              <div
                className="mono muted truncate"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                网关: {env?.defaultGateway || '未检测到'}
              </div>
            </div>

            <div className="card stack-sm" style={{ padding: '15px 16px' }}>
              <div className="row-between">
                <span className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
                  活跃网络接口
                </span>
                <div
                  aria-hidden="true"
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 8,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Network size={15} />
                </div>
              </div>
              <div
                style={{
                  fontSize: 18,
                  fontWeight: 750,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {externalInterfacesCount}{' '}
                <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                  个外网网卡 / 共 {env?.interfaces.length ?? 0} 个
                </span>
              </div>
              <div
                className="mono muted truncate"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                主 IP: {env?.interfaces.find((i) => !i.internal && i.ipv4)?.ipv4 || '未分配'}
              </div>
            </div>

            <div className="card stack-sm" style={{ padding: '15px 16px' }}>
              <div className="row-between">
                <span className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
                  DNS 服务器
                </span>
                <div
                  aria-hidden="true"
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 8,
                    background: 'var(--success-soft)',
                    color: 'var(--success)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Globe size={15} />
                </div>
              </div>
              <div
                style={{
                  fontSize: 18,
                  fontWeight: 750,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {env?.dnsServers.length ?? 0}{' '}
                <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                  个已配置
                </span>
              </div>
              <div
                className="mono muted truncate"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                首选: {env?.dnsServers[0] || '系统默认'}
              </div>
            </div>

            <div className="card stack-sm" style={{ padding: '15px 16px' }}>
              <div className="row-between">
                <span className="muted" style={{ fontSize: 12, fontWeight: 550 }}>
                  系统代理状态
                </span>
                <div
                  aria-hidden="true"
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 8,
                    background: env?.proxy.enabled
                      ? 'var(--warning-soft)'
                      : 'var(--success-soft)',
                    color: env?.proxy.enabled ? 'var(--warning)' : 'var(--success)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Shield size={15} />
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <span
                  className={`badge ${env?.proxy.enabled ? 'badge-moderate' : 'badge-safe'}`}
                >
                  {env?.proxy.enabled ? '已启用代理' : '直连模式'}
                </span>
              </div>
              <div className="mono muted truncate">
                {env
                  ? env.proxy.httpProxy ||
                    env.proxy.httpsProxy ||
                    env.proxy.socksProxy ||
                    env.proxy.pacUrl ||
                    PROXY_SOURCE_LABELS[env.proxy.source]
                  : '检测中...'}
              </div>
            </div>
          </div>

          {/* One-click Connectivity Health Check with Visual Latency Bars */}
          <div className="card stack-sm">
            <div className="card-header" style={{ marginBottom: 4 }}>
              <div className="row" style={{ gap: 10 }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Wifi size={17} />
                </div>
                <div className="card-title">连通性检测</div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void runHealthCheck()}
                disabled={checking}
              >
                <Activity size={13} className={checking ? 'spin' : ''} aria-hidden="true" />
                {checking ? '检测中...' : checks ? '重新检测' : '开始检测'}
              </button>
            </div>

            {checks ? (
              <div className="grid-4">
                {checks.map((item) => {
                  const barColor = getLatencyColor(item.reachable, item.latencyMs);
                  const barPct = getLatencyBarPercent(item.reachable, item.latencyMs);
                  return (
                    <div
                      key={item.id}
                      className="net-probe-card stack-sm"
                      style={{ gap: 8, background: 'var(--bg-app)' }}
                    >
                      <div className="row-between">
                        <div className="row" style={{ gap: 7, minWidth: 0 }}>
                          <span
                            aria-hidden="true"
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              background: barColor,
                              boxShadow: `0 0 0 3px ${
                                item.reachable ? 'var(--success-soft)' : 'var(--danger-soft)'
                              }`,
                              flexShrink: 0,
                            }}
                          />
                          <strong className="truncate" style={{ fontSize: 13.5 }}>
                            {item.name}
                          </strong>
                        </div>
                        <span
                          className={`badge ${getLatencyBadgeClass(item.reachable, item.latencyMs)}`}
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          {item.reachable && item.latencyMs !== null
                            ? `${item.latencyMs} ms`
                            : '不可达'}
                        </span>
                      </div>

                      {/* Proportional Visual Latency Bar */}
                      <div className="progress-track" style={{ height: 5 }}>
                        <div
                          className="progress-fill"
                          style={{
                            width: `${barPct}%`,
                            background: barColor,
                            borderRadius: 99,
                          }}
                        />
                      </div>

                      <div className="mono muted truncate" style={{ fontSize: 11.5 }}>
                        {item.host}:{item.port}
                      </div>

                      <div
                        className="row-between"
                        style={{
                          fontSize: 11,
                          gap: 6,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        <span
                          className="badge badge-neutral mono truncate"
                          style={{ maxWidth: 120, fontWeight: 500 }}
                          title={item.resolvedIp || ''}
                        >
                          {item.resolvedIp || '-'}
                        </span>
                        <span className="badge badge-neutral mono" style={{ fontWeight: 550 }}>
                          {item.dnsMs !== null && item.dnsMs !== undefined
                            ? `DNS ${item.dnsMs}ms`
                            : '直连 IP'}
                        </span>
                      </div>

                      {!item.reachable && item.error && (
                        <div
                          className="truncate"
                          style={{ color: 'var(--danger)', fontSize: 11.5 }}
                          title={item.error}
                        >
                          {item.error}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="net-empty-inline">
                <span>点击「开始检测」测试常用节点延迟</span>
              </div>
            )}
          </div>

          {/* Local Network Interfaces Table */}
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              className="row-between"
              style={{
                padding: '14px 18px',
                borderBottom: '1px solid var(--border)',
                background: 'var(--bg-subtle)',
              }}
            >
              <div className="card-title">
                <Network size={16} color="var(--accent)" aria-hidden="true" />
                本机网络接口
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="list-table">
                <thead>
                  <tr>
                    <th style={{ width: 130 }}>接口名称</th>
                    <th style={{ width: 96 }}>类型</th>
                    <th>IPv4 地址</th>
                    <th>子网掩码</th>
                    <th>IPv6 地址</th>
                    <th>MAC 地址</th>
                  </tr>
                </thead>
                <tbody>
                  {(env?.interfaces || []).map((iface) => (
                    <tr key={iface.name}>
                      <td>
                        <strong className="mono">{iface.name}</strong>
                      </td>
                      <td>
                        <span
                          className={`badge ${iface.internal ? 'badge-neutral' : 'badge-info'}`}
                        >
                          {iface.internal ? '回环' : '外部网卡'}
                        </span>
                      </td>
                      <td>
                        {iface.ipv4 ? (
                          <button
                            type="button"
                            className="net-copy-chip mono"
                            style={{ fontVariantNumeric: 'tabular-nums' }}
                            onClick={() => void handleCopy(iface.ipv4!, 'IPv4 地址')}
                            title="点击复制 IPv4"
                          >
                            {iface.ipv4}
                            <Copy size={11} aria-hidden="true" />
                          </button>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                      <td
                        className="mono muted"
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {iface.netmask || '-'}
                      </td>
                      <td style={{ maxWidth: 240 }}>
                        {iface.ipv6 ? (
                          <button
                            type="button"
                            className="net-copy-chip mono truncate"
                            style={{ maxWidth: 220 }}
                            onClick={() => void handleCopy(iface.ipv6!, 'IPv6 地址')}
                            title={`点击复制 IPv6: ${iface.ipv6}`}
                          >
                            <span className="truncate">{iface.ipv6}</span>
                            <Copy size={11} style={{ flexShrink: 0 }} aria-hidden="true" />
                          </button>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                      <td>
                        {iface.mac ? (
                          <button
                            type="button"
                            className="net-copy-chip mono"
                            onClick={() => void handleCopy(iface.mac!, 'MAC 地址')}
                            title="点击复制 MAC 地址"
                          >
                            {iface.mac}
                            <Copy size={11} aria-hidden="true" />
                          </button>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(!env || env.interfaces.length === 0) && (
                    <tr>
                      <td
                        colSpan={6}
                        className="muted"
                        style={{ textAlign: 'center', padding: 28 }}
                      >
                        {envLoading ? '正在读取本机网络接口...' : '未检测到活动网络接口'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* DNS & Proxy Details */}
          <div className="grid-2">
            <div className="card stack-sm">
              <div className="card-title">
                <Globe size={16} color="var(--success)" aria-hidden="true" />
                DNS 与路由详情
              </div>
              <div className="stack-sm">
                <div className="row-between" style={{ fontSize: 13 }}>
                  <span className="muted">默认网关</span>
                  {env?.defaultGateway ? (
                    <button
                      type="button"
                      className="net-copy-chip mono"
                      onClick={() => void handleCopy(env.defaultGateway!, '默认网关')}
                    >
                      {env.defaultGateway}
                      <Copy size={11} aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="muted">未检测到</span>
                  )}
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
                    当前系统 DNS 服务器列表
                  </div>
                  <div className="row-wrap">
                    {env && env.dnsServers.length > 0 ? (
                      env.dnsServers.map((server) => (
                        <button
                          key={server}
                          type="button"
                          className="net-copy-chip mono"
                          onClick={() => void handleCopy(server, 'DNS 地址')}
                          title="点击复制 DNS 地址"
                        >
                          {server}
                          <Copy size={11} aria-hidden="true" />
                        </button>
                      ))
                    ) : (
                      <span className="muted" style={{ fontSize: 12.5 }}>
                        暂无显式 DNS 服务器记录
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="card stack-sm">
              <div className="row-between">
                <div className="card-title">
                  <Shield size={16} color="var(--warning)" aria-hidden="true" />
                  系统代理详情
                </div>
                {env && (
                  <span
                    className={`badge ${env.proxy.enabled ? 'badge-moderate' : 'badge-neutral'}`}
                  >
                    {PROXY_SOURCE_LABELS[env.proxy.source]}
                  </span>
                )}
              </div>

              {env?.proxy.enabled ? (
                <div className="stack-sm" style={{ fontSize: 13 }}>
                  {env.proxy.httpProxy && (
                    <div className="row-between">
                      <span className="muted">HTTP 代理</span>
                      <button
                        type="button"
                        className="net-copy-chip mono"
                        onClick={() => void handleCopy(env.proxy.httpProxy!, 'HTTP 代理')}
                      >
                        {env.proxy.httpProxy} <Copy size={11} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {env.proxy.httpsProxy && (
                    <div className="row-between">
                      <span className="muted">HTTPS 代理</span>
                      <button
                        type="button"
                        className="net-copy-chip mono"
                        onClick={() => void handleCopy(env.proxy.httpsProxy!, 'HTTPS 代理')}
                      >
                        {env.proxy.httpsProxy} <Copy size={11} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {env.proxy.socksProxy && (
                    <div className="row-between">
                      <span className="muted">SOCKS 代理</span>
                      <button
                        type="button"
                        className="net-copy-chip mono"
                        onClick={() => void handleCopy(env.proxy.socksProxy!, 'SOCKS 代理')}
                      >
                        {env.proxy.socksProxy} <Copy size={11} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {env.proxy.pacUrl && (
                    <div className="row-between">
                      <span className="muted">PAC 脚本</span>
                      <button
                        type="button"
                        className="net-copy-chip mono truncate"
                        style={{ maxWidth: 260 }}
                        onClick={() => void handleCopy(env.proxy.pacUrl!, 'PAC 地址')}
                      >
                        <span className="truncate">{env.proxy.pacUrl}</span>
                        <Copy size={11} style={{ flexShrink: 0 }} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {env.proxy.bypassList && env.proxy.bypassList.length > 0 && (
                    <div>
                      <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                        忽略代理规则 ({env.proxy.bypassList.length})
                      </div>
                      <div
                        className="mono muted"
                        style={{ fontSize: 11.5, wordBreak: 'break-all' }}
                      >
                        {env.proxy.bypassList.slice(0, 12).join(', ')}
                        {env.proxy.bypassList.length > 12 ? ' ...' : ''}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 13 }}>
                  直连模式，未启用代理
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: ACTIVE CONNECTIONS & PORTS ==================== */}
      {subTab === 'connections' && (
        <div className="stack-md">
          {/* Summary Stats Strip */}
          <div className="grid-4" style={{ fontVariantNumeric: 'tabular-nums' }}>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div className="muted" style={{ fontSize: 12 }}>
                总连接数
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, marginTop: 3 }}>
                {connStats.total}
              </div>
            </div>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div className="row" style={{ gap: 6 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: 'var(--success)',
                  }}
                />
                <span className="muted" style={{ fontSize: 12 }}>
                  监听中
                </span>
              </div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 800,
                  color: 'var(--success)',
                  marginTop: 3,
                }}
              >
                {connStats.listenCount}
              </div>
            </div>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div className="row" style={{ gap: 6 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: 'var(--accent)',
                  }}
                />
                <span className="muted" style={{ fontSize: 12 }}>
                  已连接
                </span>
              </div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 800,
                  color: 'var(--accent)',
                  marginTop: 3,
                }}
              >
                {connStats.establishedCount}
              </div>
            </div>
            <div className="card" style={{ padding: '14px 16px' }}>
              <div className="muted" style={{ fontSize: 12 }}>
                活跃进程
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, marginTop: 3 }}>
                {connStats.processCount}
              </div>
            </div>
          </div>

          {connNotice && (
            <div
              className={`banner ${
                connNotice.type === 'success' ? 'banner-success' : 'banner-warning'
              }`}
            >
              <span>{connNotice.text}</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setConnNotice(null)}
              >
                关闭
              </button>
            </div>
          )}

          {/* Connections Table Card */}
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              className="row-between"
              style={{
                padding: '12px 16px',
                borderBottom: '1px solid var(--border)',
                background: 'var(--bg-subtle)',
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div className="row-wrap" style={{ gap: 8 }}>
                <div style={{ position: 'relative', width: 238 }}>
                  <Search
                    size={14}
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: 10,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--text-muted)',
                    }}
                  />
                  <input
                    className="input"
                    style={{
                      height: 32,
                      paddingLeft: 30,
                      paddingRight: connFilter ? 28 : 10,
                      fontSize: 12.5,
                      background: 'var(--bg-card)',
                    }}
                    value={connFilter}
                    onChange={(e) => setConnFilter(e.target.value)}
                    placeholder="过滤进程名、PID、端口或 IP..."
                  />
                  {connFilter && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      aria-label="清空连接过滤词"
                      title="清空过滤"
                      onClick={() => setConnFilter('')}
                      style={{
                        position: 'absolute',
                        right: 2,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        width: 24,
                        height: 24,
                      }}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="pill-tabs">
                  {(
                    [
                      ['all', '全部'],
                      ['listen', '监听中'],
                      ['established', '已连接'],
                      ['tcp', 'TCP'],
                      ['udp', 'UDP'],
                    ] as Array<[ConnFilterMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`pill-tab ${connMode === mode ? 'active' : ''}`}
                      onClick={() => setConnMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="row" style={{ gap: 8 }}>
                <span
                  className="muted"
                  style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
                >
                  匹配 {filteredConnections.length} 条
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleExportCsv}
                  disabled={filteredConnections.length === 0}
                  title="将当前筛选结果导出为 CSV"
                >
                  <Download size={13} aria-hidden="true" />
                  导出 CSV
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="list-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 168 }}>进程 / PID</th>
                    <th style={{ width: 82 }}>协议</th>
                    <th>本地地址:端口</th>
                    <th>远程地址:端口</th>
                    <th style={{ width: 132 }}>状态</th>
                    <th style={{ width: 152, textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleConnections.map((conn: NetworkConnectionItem) => {
                    const localText = formatEndpoint(conn.localAddress, conn.localPort);
                    const remoteText = formatEndpoint(conn.remoteAddress, conn.remotePort);
                    const canKill = conn.pid !== null && !conn.protected;
                    const stateVis = getStateVisual(conn.state, conn.protocol);
                    return (
                      <tr key={conn.id}>
                        <td style={{ maxWidth: 220 }}>
                          <div className="row" style={{ gap: 6 }}>
                            <strong className="truncate" title={conn.processName}>
                              {conn.processName}
                            </strong>
                            {conn.protected && (
                              <span
                                className="badge badge-neutral"
                                title="系统关键进程受安全保护"
                              >
                                <Lock size={10} aria-hidden="true" /> 系统
                              </span>
                            )}
                          </div>
                          <div
                            className="mono muted"
                            style={{ fontVariantNumeric: 'tabular-nums' }}
                          >
                            PID {conn.pid !== null ? conn.pid : '-'}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              conn.protocol === 'TCP' ? 'badge-info' : 'badge-moderate'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: '50%',
                                background:
                                  conn.protocol === 'TCP'
                                    ? 'var(--accent)'
                                    : 'var(--warning)',
                              }}
                            />
                            {conn.protocol}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="net-copy-chip mono"
                            style={{ fontVariantNumeric: 'tabular-nums' }}
                            onClick={() => void handleCopy(localText, '本地端点')}
                            title="点击复制本地端点"
                          >
                            {localText}
                          </button>
                        </td>
                        <td className="mono muted">
                          {remoteText !== '*' ? (
                            <button
                              type="button"
                              className="net-copy-chip mono"
                              style={{ fontVariantNumeric: 'tabular-nums' }}
                              onClick={() => void handleCopy(remoteText, '远程端点')}
                              title="点击复制远程端点"
                            >
                              {remoteText}
                            </button>
                          ) : (
                            <span>*</span>
                          )}
                        </td>
                        <td>
                          <span className={`badge ${stateVis.badgeClass}`} title={conn.state}>
                            <span
                              aria-hidden="true"
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: '50%',
                                background: stateVis.dotColor,
                              }}
                            />
                            {formatConnState(conn.state)}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                            {onOpenInTerminal && conn.localPort > 0 && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title="在终端中排查端口"
                                aria-label={`在终端中排查端口 ${conn.localPort}`}
                                onClick={() =>
                                  onOpenInTerminal(
                                    undefined,
                                    isWin
                                      ? `netstat -ano | findstr :${conn.localPort}`
                                      : `lsof -nP -i:${conn.localPort}`,
                                    true
                                  )
                                }
                              >
                                <Terminal size={13} aria-hidden="true" />
                              </button>
                            )}
                            {canKill ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                style={{ color: 'var(--danger)' }}
                                title="结束该进程以释放占用端口"
                                onClick={() =>
                                  setPendingKill({
                                    pid: conn.pid!,
                                    processName: conn.processName,
                                    localPort: conn.localPort,
                                    protocol: conn.protocol,
                                  })
                                }
                              >
                                <XCircle size={13} aria-hidden="true" />
                                释放端口
                              </button>
                            ) : (
                              <span
                                className="row muted"
                                style={{
                                  fontSize: 11.5,
                                  justifyContent: 'flex-end',
                                  gap: 4,
                                }}
                                title="受保护的系统关键进程，不允许直接结束"
                              >
                                <Lock size={12} aria-hidden="true" />
                                受保护
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredConnections.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        style={{ textAlign: 'center', padding: 36 }}
                        className="muted"
                      >
                        {connLoading ? '正在加载连接...' : '暂无连接记录'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {filteredConnections.length > 120 && (
              <div
                style={{
                  padding: '10px 16px',
                  borderTop: '1px solid var(--border)',
                  textAlign: 'center',
                }}
              >
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setShowAllConns((v) => !v)}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {showAllConns
                    ? '收起列表（仅显示前 120 条）'
                    : `显示全部 ${filteredConnections.length} 条连接`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: DIAGNOSTIC TOOLS ==================== */}
      {subTab === 'tools' && (
        <div className="stack-md">
          {/* Tool 1: Ping */}
          <div className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div className="row" style={{ gap: 10 }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Radio size={16} />
                </div>
                <div className="card-title">Ping 延迟与丢包测试</div>
              </div>
              <div className="row-wrap" style={{ gap: 6 }}>
                {['github.com', '1.1.1.1', '223.5.5.5', 'localhost'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="btn btn-sm mono"
                    onClick={() => void handleRunPing(preset)}
                    disabled={pingLoading}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="row" style={{ gap: 8 }}>
              <input
                className="input mono"
                value={pingHostInput}
                onChange={(e) => setPingHostInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !pingLoading && void handleRunPing()}
                placeholder="输入域名或 IP，例如 github.com / 1.1.1.1"
              />
              <select
                className="select"
                aria-label="Ping 发包次数"
                style={{ width: 108, flexShrink: 0 }}
                value={pingCount}
                onChange={(e) => setPingCount(Number(e.target.value))}
              >
                <option value={2}>2 次</option>
                <option value={4}>4 次</option>
                <option value={6}>6 次</option>
              </select>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleRunPing()}
                disabled={pingLoading}
              >
                <Activity size={14} className={pingLoading ? 'spin' : ''} aria-hidden="true" />
                {pingLoading ? '测试中...' : '开始 Ping'}
              </button>
            </div>

            {pingError && (
              <div className="banner banner-danger">
                <span>{pingError}</span>
              </div>
            )}

            {pingResult && (
              <div className="stack-sm">
                <div className="grid-4" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  <div className="net-kpi-box">
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      连通状态
                    </div>
                    <div style={{ marginTop: 5 }}>
                      <span
                        className={`badge ${
                          pingResult.reachable ? 'badge-safe' : 'badge-caution'
                        }`}
                      >
                        {pingResult.reachable ? '可达' : '不可达'}
                      </span>
                    </div>
                  </div>
                  <div className="net-kpi-box">
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      发包 / 收包
                    </div>
                    <div className="mono" style={{ fontSize: 16, fontWeight: 750, marginTop: 4 }}>
                      {pingResult.transmitted} / {pingResult.received}
                    </div>
                  </div>
                  <div className="net-kpi-box">
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      丢包率
                    </div>
                    <div
                      className="mono"
                      style={{
                        fontSize: 16,
                        fontWeight: 750,
                        marginTop: 4,
                        color:
                          pingResult.lossPercent === 0
                            ? 'var(--success)'
                            : pingResult.lossPercent < 50
                              ? 'var(--warning)'
                              : 'var(--danger)',
                      }}
                    >
                      {pingResult.lossPercent}%
                    </div>
                  </div>
                  <div className="net-kpi-box">
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      最小 / 平均 / 最大延迟
                    </div>
                    <div className="mono" style={{ fontSize: 13.5, fontWeight: 750, marginTop: 5 }}>
                      {pingResult.avgMs !== null
                        ? `${pingResult.minMs ?? '-'} / ${pingResult.avgMs} / ${
                            pingResult.maxMs ?? '-'
                          } ms`
                        : '无响应'}
                    </div>
                  </div>
                </div>

                {/* Dark-Surface Studio Terminal Block */}
                <div
                  style={{
                    borderRadius: 12,
                    overflow: 'hidden',
                    border: '1px solid var(--border-strong)',
                    background: '#0b1120',
                  }}
                >
                  <div
                    className="row-between"
                    style={{
                      padding: '8px 12px',
                      background: '#111827',
                      borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      style={{ color: '#cbd5e1', height: 26 }}
                      onClick={() => setPingRawOpen((v) => !v)}
                    >
                      {pingRawOpen ? (
                        <ChevronDown size={14} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={14} aria-hidden="true" />
                      )}
                      <Terminal size={13} aria-hidden="true" />
                      Ping 原始终端输出
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{
                        height: 26,
                        background: 'rgba(255, 255, 255, 0.08)',
                        borderColor: 'rgba(255, 255, 255, 0.14)',
                        color: '#f8fafc',
                      }}
                      onClick={() => void handleCopy(pingResult.rawOutput, 'Ping 终端输出')}
                    >
                      <Copy size={12} aria-hidden="true" /> 复制输出
                    </button>
                  </div>
                  {pingRawOpen && (
                    <pre
                      className="net-terminal-pre"
                      style={{
                        background: '#0b1120',
                        color: '#e2e8f0',
                        border: 'none',
                        borderRadius: 0,
                      }}
                    >
                      {pingResult.rawOutput}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Tool 2 & 3 side-by-side: TCP Probe & DNS Lookup */}
          <div className="grid-2">
            {/* TCP Port Probe */}
            <div className="card stack-sm">
              <div className="row" style={{ gap: 10 }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Plug size={16} />
                </div>
                <div className="card-title">TCP 端口连通探测</div>
              </div>

              <div className="row-wrap" style={{ gap: 6 }}>
                {[
                  { label: 'localhost:3000', host: 'localhost', port: 3000 },
                  { label: 'github.com:443', host: 'github.com', port: 443 },
                  { label: '127.0.0.1:5432', host: '127.0.0.1', port: 5432 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="btn btn-sm mono"
                    onClick={() => void handleRunTcp(preset.host, preset.port)}
                    disabled={tcpLoading}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input mono"
                  value={tcpHostInput}
                  onChange={(e) => setTcpHostInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !tcpLoading && void handleRunTcp()}
                  placeholder="主机名或 IP"
                />
                <input
                  className="input mono"
                  style={{ width: 92, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
                  type="number"
                  min={1}
                  max={65535}
                  value={tcpPortInput}
                  onChange={(e) => setTcpPortInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !tcpLoading && void handleRunTcp()}
                  placeholder="端口"
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleRunTcp()}
                  disabled={tcpLoading}
                >
                  {tcpLoading ? '探测中...' : '探测'}
                </button>
              </div>

              {tcpError && (
                <div className="banner banner-danger">
                  <span>{tcpError}</span>
                </div>
              )}

              {tcpResult && (
                <div className="net-probe-card stack-sm" style={{ background: 'var(--bg-app)' }}>
                  <div className="row-between">
                    <div className="row" style={{ gap: 8 }}>
                      {tcpResult.reachable ? (
                        <CheckCircle2 size={17} color="var(--success)" aria-hidden="true" />
                      ) : (
                        <XCircle size={17} color="var(--danger)" aria-hidden="true" />
                      )}
                      <strong className="mono">
                        {tcpResult.host}:{tcpResult.port}
                      </strong>
                    </div>
                    <span
                      className={`badge ${getLatencyBadgeClass(
                        tcpResult.reachable,
                        tcpResult.latencyMs
                      )}`}
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {tcpResult.reachable && tcpResult.latencyMs !== null
                        ? `端口开放 · ${tcpResult.latencyMs} ms`
                        : '连接失败'}
                    </span>
                  </div>

                  <div className="row-between" style={{ fontSize: 12.5 }}>
                    <span className="muted">解析 IP</span>
                    <span className="mono">{tcpResult.resolvedIp || '-'}</span>
                  </div>

                  {tcpResult.error && (
                    <div style={{ color: 'var(--danger)', fontSize: 12 }}>
                      {tcpResult.error}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* DNS Lookup */}
            <div className="card stack-sm">
              <div className="row" style={{ gap: 10 }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    background: 'var(--success-soft)',
                    color: 'var(--success)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Globe size={16} />
                </div>
                <div className="card-title">DNS 记录解析</div>
              </div>

              <div className="row-wrap" style={{ gap: 6 }}>
                {['github.com', 'www.baidu.com', 'cloudflare.com'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="btn btn-sm mono"
                    onClick={() => void handleRunDns(preset)}
                    disabled={dnsLoading}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input mono"
                  value={dnsHostInput}
                  onChange={(e) => setDnsHostInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !dnsLoading && void handleRunDns()}
                  placeholder="输入域名，例如 github.com"
                />
                <select
                  className="select mono"
                  aria-label="DNS 记录类型"
                  style={{ width: 96, flexShrink: 0 }}
                  value={dnsType}
                  onChange={(e) => setDnsType(e.target.value as DnsRecordType)}
                >
                  {DNS_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleRunDns()}
                  disabled={dnsLoading}
                >
                  {dnsLoading ? '解析中...' : '解析'}
                </button>
              </div>

              {dnsError && (
                <div className="banner banner-danger">
                  <span>{dnsError}</span>
                </div>
              )}

              {dnsResult && (
                <div className="net-probe-card stack-sm" style={{ background: 'var(--bg-app)' }}>
                  <div className="row-between">
                    <div className="row" style={{ gap: 6 }}>
                      <span className="badge badge-info">{dnsResult.recordType}</span>
                      <strong className="mono">{dnsResult.host}</strong>
                    </div>
                    <span
                      className="muted mono"
                      style={{ fontSize: 11.5, fontVariantNumeric: 'tabular-nums' }}
                    >
                      耗时 {dnsResult.elapsedMs} ms
                    </span>
                  </div>

                  {dnsResult.error ? (
                    <div style={{ color: 'var(--danger)', fontSize: 12.5 }}>
                      {dnsResult.error}
                    </div>
                  ) : dnsResult.records.length > 0 ? (
                    <div className="stack-sm" style={{ gap: 6 }}>
                      {dnsResult.records.map((rec, idx) => (
                        <div key={`${rec}-${idx}`} className="row-between net-dns-row">
                          <span className="mono" style={{ wordBreak: 'break-all' }}>
                            {rec}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost btn-icon"
                            aria-label={`复制 DNS 记录 ${rec}`}
                            title="复制记录"
                            onClick={() => void handleCopy(rec, 'DNS 记录')}
                          >
                            <Copy size={12} aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      未返回任何记录
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Terminate Process to Release Port Modal */}
      {pendingKill && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kill-port-title"
          onClick={() => !killing && setPendingKill(null)}
          style={{
            background: 'rgba(9, 13, 20, 0.72)',
          }}
        >
          <div
            className="modal-panel stack-md"
            onClick={(e) => e.stopPropagation()}
            style={{
              padding: 22,
              borderRadius: 14,
              border: '1px solid var(--danger)',
            }}
          >
            <div className="row-between" style={{ alignItems: 'flex-start' }}>
              <div className="row" style={{ gap: 12 }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 10,
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h3
                    id="kill-port-title"
                    style={{ fontWeight: 700, fontSize: 15.5, margin: 0 }}
                  >
                    结束进程并释放端口
                  </h3>
                  <div
                    className="muted mono"
                    style={{ fontSize: 12, marginTop: 3, fontVariantNumeric: 'tabular-nums' }}
                  >
                    {pendingKill.processName} · PID {pendingKill.pid} · {pendingKill.protocol}{' '}
                    :{pendingKill.localPort}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="关闭窗口"
                title="关闭 (Esc)"
                onClick={() => setPendingKill(null)}
                disabled={killing}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="banner banner-warning" style={{ fontSize: 12.5 }}>
              <span>结束进程将中断网络连接并释放端口，请先保存工作。</span>
            </div>

            <label
              className="row"
              style={{
                cursor: 'pointer',
                fontSize: 12.5,
                padding: '9px 12px',
                borderRadius: 10,
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                gap: 8,
              }}
            >
              <input
                type="checkbox"
                checked={forceKill}
                onChange={(e) => setForceKill(e.target.checked)}
                style={{ accentColor: 'var(--danger)' }}
              />
              <span>强制结束进程</span>
            </label>

            <div
              className="row"
              style={{
                justifyContent: 'flex-end',
                gap: 10,
                paddingTop: 6,
                borderTop: '1px solid var(--border)',
              }}
            >
              <button
                type="button"
                className="btn"
                onClick={() => setPendingKill(null)}
                disabled={killing}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleConfirmKill()}
                disabled={killing}
              >
                <XCircle size={15} aria-hidden="true" />
                {killing ? '结束中...' : forceKill ? '强制结束' : '结束进程'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
