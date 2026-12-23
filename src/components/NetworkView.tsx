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

interface NetworkViewProps {
  isActive: boolean;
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

function getStateBadgeClass(state: string, protocol: 'TCP' | 'UDP'): string {
  if (state === 'LISTEN') return 'badge-safe';
  if (state === 'ESTABLISHED') return 'badge-info';
  if (protocol === 'UDP') return 'badge-neutral';
  if (state.includes('WAIT') || state.includes('SYN') || state.includes('FIN')) {
    return 'badge-moderate';
  }
  return 'badge-neutral';
}

function cleanIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
}

export const NetworkView: React.FC<NetworkViewProps> = ({ isActive }) => {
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

  const handleCopy = useCallback(async (text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      setTimeout(() => {
        setCopiedText((prev) => (prev === text ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard failures
    }
  }, []);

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
        c.state.toLowerCase().includes(q)
      );
    });
  }, [connSnap, connFilter, connMode]);

  const visibleConnections = showAllConns
    ? filteredConnections
    : filteredConnections.slice(0, 120);

  const handleExportCsv = () => {
    const rows = [
      ['Process', 'PID', 'Protocol', 'LocalAddress', 'LocalPort', 'RemoteAddress', 'RemotePort', 'State'],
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
        setConnNotice({
          type: 'success',
          text: `已结束进程 ${target.processName} (PID ${target.pid})，端口 ${target.localPort} 正在释放`,
        });
      } else {
        setConnNotice({
          type: 'warning',
          text: res.failed[0]?.error || '未能结束该进程（可能权限不足或已退出）',
        });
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

  return (
    <div className="stack-md">
      {/* Header bar with sub-tabs */}
      <div className="card row-between" style={{ padding: '12px 16px', flexWrap: 'wrap', gap: 12 }}>
        <div className="row" style={{ gap: 10 }}>
          <div className="pill-tabs">
            <button
              className={`pill-tab ${subTab === 'overview' ? 'active' : ''}`}
              onClick={() => setSubTab('overview')}
            >
              环境与连通性
            </button>
            <button
              className={`pill-tab ${subTab === 'connections' ? 'active' : ''}`}
              onClick={() => setSubTab('connections')}
            >
              连接与端口抓取
              {connSnap && (
                <span
                  className="mono"
                  style={{ marginLeft: 6, fontSize: 11, opacity: 0.75 }}
                >
                  {connSnap.totalCount}
                </span>
              )}
            </button>
            <button
              className={`pill-tab ${subTab === 'tools' ? 'active' : ''}`}
              onClick={() => setSubTab('tools')}
            >
              诊断工具箱
            </button>
          </div>

          {copiedText && (
            <span className="badge badge-safe">
              <Check size={12} /> 已复制 {copiedText.length > 26 ? `${copiedText.slice(0, 26)}…` : copiedText}
            </span>
          )}
        </div>

        <div className="row" style={{ gap: 8 }}>
          {subTab === 'overview' && (
            <>
              <button
                className="btn btn-sm"
                onClick={() => void loadEnvironment()}
                disabled={envLoading}
              >
                <RefreshCw size={13} className={envLoading ? 'spin' : ''} />
                刷新环境
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => void runHealthCheck()}
                disabled={checking}
              >
                <Activity size={13} className={checking ? 'spin' : ''} />
                {checking ? '体检中...' : '开始网络体检'}
              </button>
            </>
          )}

          {subTab === 'connections' && (
            <>
              <button
                className={`btn btn-sm ${autoRefresh ? 'btn-primary' : ''}`}
                onClick={() => setAutoRefresh((v) => !v)}
                title="每 5 秒自动抓取当前活动连接与监听端口"
              >
                {autoRefresh ? <Pause size={13} /> : <Play size={13} />}
                {autoRefresh ? '自动刷新中 (5s)' : '自动刷新'}
              </button>
              <button
                className="btn btn-sm"
                onClick={() => void loadConnections()}
                disabled={connLoading}
              >
                <RefreshCw size={13} className={connLoading ? 'spin' : ''} />
                立即抓取
              </button>
            </>
          )}
        </div>
      </div>

      {/* ==================== TAB 1: OVERVIEW & CONNECTIVITY ==================== */}
      {subTab === 'overview' && (
        <div className="stack-md">
          {/* Top 4 KPI summary cards */}
          <div className="grid-4">
            <div className="card stack-sm" style={{ padding: '14px 16px' }}>
              <div className="row-between">
                <span className="muted" style={{ fontSize: 12 }}>主机名 / 网关</span>
                <Server size={16} color="var(--accent)" />
              </div>
              <div className="truncate" style={{ fontSize: 16, fontWeight: 700 }} title={env?.hostname}>
                {env?.hostname || '读取中...'}
              </div>
              <div className="mono muted truncate">
                网关: {env?.defaultGateway || '未检测到'}
              </div>
            </div>

            <div className="card stack-sm" style={{ padding: '14px 16px' }}>
              <div className="row-between">
                <span className="muted" style={{ fontSize: 12 }}>活动网络接口</span>
                <Network size={16} color="#0ea5e9" />
              </div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>
                {externalInterfacesCount}{' '}
                <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                  个外部网卡 / 共 {env?.interfaces.length ?? 0} 个
                </span>
              </div>
              <div className="mono muted truncate">
                主 IP: {env?.interfaces.find((i) => !i.internal && i.ipv4)?.ipv4 || '未分配'}
              </div>
            </div>

            <div className="card stack-sm" style={{ padding: '14px 16px' }}>
              <div className="row-between">
                <span className="muted" style={{ fontSize: 12 }}>DNS 服务器</span>
                <Globe size={16} color="#10b981" />
              </div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>
                {env?.dnsServers.length ?? 0}{' '}
                <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>个已配置</span>
              </div>
              <div className="mono muted truncate">
                首选: {env?.dnsServers[0] || '系统默认'}
              </div>
            </div>

            <div className="card stack-sm" style={{ padding: '14px 16px' }}>
              <div className="row-between">
                <span className="muted" style={{ fontSize: 12 }}>系统代理状态</span>
                <Shield
                  size={16}
                  color={env?.proxy.enabled ? 'var(--warning)' : 'var(--success)'}
                />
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

          {/* One-click Connectivity Health Check */}
          <div className="card stack-sm">
            <div className="card-header" style={{ marginBottom: 4 }}>
              <div>
                <div className="card-title">
                  <Wifi size={17} color="var(--accent)" />
                  一键连通性体检
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  并发探测 DNS 解析耗时与 TCP 443 握手延迟，快速定位国内外访问异常
                </div>
              </div>
              <button
                className="btn btn-sm btn-primary"
                onClick={() => void runHealthCheck()}
                disabled={checking}
              >
                <Activity size={13} className={checking ? 'spin' : ''} />
                {checking ? '正在探测 4 个节点...' : checks ? '重新体检' : '开始网络体检'}
              </button>
            </div>

            {checks ? (
              <div className="grid-4">
                {checks.map((item) => (
                  <div key={item.id} className="net-probe-card">
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <strong style={{ fontSize: 13.5 }}>{item.name}</strong>
                      <span className={`badge ${getLatencyBadgeClass(item.reachable, item.latencyMs)}`}>
                        {item.reachable && item.latencyMs !== null
                          ? `${item.latencyMs} ms`
                          : '不可达'}
                      </span>
                    </div>
                    <div className="mono muted truncate">
                      {item.host}:{item.port}
                    </div>
                    <div className="row-between" style={{ marginTop: 8, fontSize: 11.5 }}>
                      <span className="mono muted truncate" title={item.resolvedIp || ''}>
                        IP: {item.resolvedIp || '-'}
                      </span>
                      <span className="muted">
                        {item.dnsMs !== null && item.dnsMs !== undefined
                          ? `DNS ${item.dnsMs}ms`
                          : '直连 IP'}
                      </span>
                    </div>
                    {!item.reachable && item.error && (
                      <div
                        className="truncate"
                        style={{ color: 'var(--danger)', fontSize: 11.5, marginTop: 6 }}
                        title={item.error}
                      >
                        {item.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="net-empty-inline">
                <span>点击「开始网络体检」同时测试 Cloudflare DNS、阿里 DNS、GitHub 与百度连通性。</span>
              </div>
            )}
          </div>

          {/* Local Network Interfaces Table */}
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              className="row-between"
              style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)' }}
            >
              <div className="card-title">
                <Network size={17} color="#0ea5e9" />
                本机网络接口 (Interfaces)
              </div>
              <span className="muted" style={{ fontSize: 12 }}>
                点击 IP 或 MAC 地址可快速复制
              </span>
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
                            className="net-copy-chip mono"
                            onClick={() => void handleCopy(iface.ipv4!)}
                            title="点击复制 IPv4"
                          >
                            {iface.ipv4}
                            <Copy size={11} />
                          </button>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                      <td className="mono muted">{iface.netmask || '-'}</td>
                      <td style={{ maxWidth: 240 }}>
                        {iface.ipv6 ? (
                          <button
                            className="net-copy-chip mono truncate"
                            style={{ maxWidth: 220 }}
                            onClick={() => void handleCopy(iface.ipv6!)}
                            title={`点击复制 IPv6: ${iface.ipv6}`}
                          >
                            <span className="truncate">{iface.ipv6}</span>
                            <Copy size={11} style={{ flexShrink: 0 }} />
                          </button>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                      <td>
                        {iface.mac ? (
                          <button
                            className="net-copy-chip mono"
                            onClick={() => void handleCopy(iface.mac!)}
                            title="点击复制 MAC 地址"
                          >
                            {iface.mac}
                            <Copy size={11} />
                          </button>
                        ) : (
                          <span className="muted">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(!env || env.interfaces.length === 0) && (
                    <tr>
                      <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>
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
                <Globe size={16} color="#10b981" />
                DNS 与路由详情
              </div>
              <div className="stack-sm">
                <div className="row-between" style={{ fontSize: 13 }}>
                  <span className="muted">默认网关</span>
                  {env?.defaultGateway ? (
                    <button
                      className="net-copy-chip mono"
                      onClick={() => void handleCopy(env.defaultGateway!)}
                    >
                      {env.defaultGateway}
                      <Copy size={11} />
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
                          className="net-copy-chip mono"
                          onClick={() => void handleCopy(server)}
                          title="点击复制 DNS 地址"
                        >
                          {server}
                          <Copy size={11} />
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
                  <Shield size={16} color="var(--warning)" />
                  系统代理详情
                </div>
                {env && (
                  <span className={`badge ${env.proxy.enabled ? 'badge-moderate' : 'badge-neutral'}`}>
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
                        className="net-copy-chip mono"
                        onClick={() => void handleCopy(env.proxy.httpProxy!)}
                      >
                        {env.proxy.httpProxy} <Copy size={11} />
                      </button>
                    </div>
                  )}
                  {env.proxy.httpsProxy && (
                    <div className="row-between">
                      <span className="muted">HTTPS 代理</span>
                      <button
                        className="net-copy-chip mono"
                        onClick={() => void handleCopy(env.proxy.httpsProxy!)}
                      >
                        {env.proxy.httpsProxy} <Copy size={11} />
                      </button>
                    </div>
                  )}
                  {env.proxy.socksProxy && (
                    <div className="row-between">
                      <span className="muted">SOCKS 代理</span>
                      <button
                        className="net-copy-chip mono"
                        onClick={() => void handleCopy(env.proxy.socksProxy!)}
                      >
                        {env.proxy.socksProxy} <Copy size={11} />
                      </button>
                    </div>
                  )}
                  {env.proxy.pacUrl && (
                    <div className="row-between">
                      <span className="muted">PAC 脚本</span>
                      <button
                        className="net-copy-chip mono truncate"
                        style={{ maxWidth: 260 }}
                        onClick={() => void handleCopy(env.proxy.pacUrl!)}
                      >
                        <span className="truncate">{env.proxy.pacUrl}</span>
                        <Copy size={11} style={{ flexShrink: 0 }} />
                      </button>
                    </div>
                  )}
                  {env.proxy.bypassList && env.proxy.bypassList.length > 0 && (
                    <div>
                      <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                        忽略代理规则 ({env.proxy.bypassList.length})
                      </div>
                      <div className="mono muted" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                        {env.proxy.bypassList.slice(0, 12).join(', ')}
                        {env.proxy.bypassList.length > 12 ? ' ...' : ''}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 13 }}>
                  当前未检测到系统代理或环境变量代理（HTTP_PROXY / HTTPS_PROXY / ALL_PROXY），所有请求默认直连。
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
          <div className="grid-4">
            <div className="card" style={{ padding: '12px 16px' }}>
              <div className="muted" style={{ fontSize: 12 }}>当前抓取连接总数</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>{connStats.total}</div>
            </div>
            <div className="card" style={{ padding: '12px 16px' }}>
              <div className="muted" style={{ fontSize: 12 }}>本地监听端口 (LISTEN)</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--success)', marginTop: 2 }}>
                {connStats.listenCount}
              </div>
            </div>
            <div className="card" style={{ padding: '12px 16px' }}>
              <div className="muted" style={{ fontSize: 12 }}>已建立连接 (ESTABLISHED)</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent)', marginTop: 2 }}>
                {connStats.establishedCount}
              </div>
            </div>
            <div className="card" style={{ padding: '12px 16px' }}>
              <div className="muted" style={{ fontSize: 12 }}>涉及活跃进程</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>
                {connStats.processCount}
              </div>
            </div>
          </div>

          {connNotice && (
            <div className={`banner ${connNotice.type === 'success' ? 'banner-success' : 'banner-warning'}`}>
              <span>{connNotice.text}</span>
              <button className="btn btn-sm btn-ghost" onClick={() => setConnNotice(null)}>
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
                flexWrap: 'wrap',
                gap: 10,
              }}
            >
              <div className="row-wrap" style={{ gap: 8 }}>
                <div style={{ position: 'relative', width: 230 }}>
                  <Search
                    size={14}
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
                    style={{ height: 32, paddingLeft: 30, paddingRight: 10, fontSize: 12.5 }}
                    value={connFilter}
                    onChange={(e) => setConnFilter(e.target.value)}
                    placeholder="过滤进程名、PID、端口或 IP..."
                  />
                </div>

                <div className="pill-tabs">
                  {(
                    [
                      ['all', '全部'],
                      ['listen', '监听 LISTEN'],
                      ['established', '已建立 ESTABLISHED'],
                      ['tcp', 'TCP'],
                      ['udp', 'UDP'],
                    ] as Array<[ConnFilterMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      className={`pill-tab ${connMode === mode ? 'active' : ''}`}
                      onClick={() => setConnMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="row" style={{ gap: 8 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  匹配 {filteredConnections.length} 条
                </span>
                <button
                  className="btn btn-sm"
                  onClick={handleExportCsv}
                  disabled={filteredConnections.length === 0}
                  title="将当前筛选结果导出为 CSV"
                >
                  <Download size={13} />
                  导出 CSV
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="list-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 165 }}>进程 / PID</th>
                    <th style={{ width: 72 }}>协议</th>
                    <th>本地地址:端口</th>
                    <th>远程地址:端口</th>
                    <th style={{ width: 120 }}>状态</th>
                    <th style={{ width: 112, textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleConnections.map((conn: NetworkConnectionItem) => {
                    const localText = formatEndpoint(conn.localAddress, conn.localPort);
                    const remoteText = formatEndpoint(conn.remoteAddress, conn.remotePort);
                    const canKill = conn.pid !== null && !conn.protected;
                    return (
                      <tr key={conn.id}>
                        <td style={{ maxWidth: 210 }}>
                          <div className="row" style={{ gap: 6 }}>
                            <strong className="truncate" title={conn.processName}>
                              {conn.processName}
                            </strong>
                            {conn.protected && (
                              <span
                                className="badge badge-neutral"
                                title="系统关键进程受安全保护"
                              >
                                <Shield size={10} /> 系统
                              </span>
                            )}
                          </div>
                          <div className="mono muted">
                            PID {conn.pid !== null ? conn.pid : '-'}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              conn.protocol === 'TCP' ? 'badge-info' : 'badge-neutral'
                            }`}
                          >
                            {conn.protocol}
                          </span>
                        </td>
                        <td>
                          <button
                            className="net-copy-chip mono"
                            onClick={() => void handleCopy(localText)}
                            title="点击复制本地端点"
                          >
                            {localText}
                          </button>
                        </td>
                        <td className="mono muted">
                          {remoteText !== '*' ? (
                            <button
                              className="net-copy-chip mono"
                              onClick={() => void handleCopy(remoteText)}
                              title="点击复制远程端点"
                            >
                              {remoteText}
                            </button>
                          ) : (
                            <span>*</span>
                          )}
                        </td>
                        <td>
                          <span className={`badge ${getStateBadgeClass(conn.state, conn.protocol)}`}>
                            {conn.state}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {canKill ? (
                            <button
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
                              <XCircle size={13} />
                              释放端口
                            </button>
                          ) : (
                            <span className="muted" style={{ fontSize: 11.5 }}>
                              受保护
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {filteredConnections.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: 36 }} className="muted">
                        {connLoading
                          ? '正在抓取当前网络连接与端口...'
                          : '没有符合当前筛选条件的连接记录'}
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
                  className="btn btn-sm btn-ghost"
                  onClick={() => setShowAllConns((v) => !v)}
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
              <div className="card-title">
                <Radio size={17} color="var(--accent)" />
                Ping 延迟与丢包测试
              </div>
              <div className="row-wrap" style={{ gap: 6 }}>
                {['github.com', '1.1.1.1', '223.5.5.5', 'localhost'].map((preset) => (
                  <button
                    key={preset}
                    className="btn btn-sm btn-ghost mono"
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
                style={{ width: 112, flexShrink: 0 }}
                value={pingCount}
                onChange={(e) => setPingCount(Number(e.target.value))}
              >
                <option value={2}>2 次</option>
                <option value={4}>4 次</option>
                <option value={6}>6 次</option>
              </select>
              <button
                className="btn btn-primary"
                onClick={() => void handleRunPing()}
                disabled={pingLoading}
              >
                <Activity size={14} className={pingLoading ? 'spin' : ''} />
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
                <div className="grid-4">
                  <div className="net-kpi-box">
                    <div className="muted" style={{ fontSize: 11.5 }}>连通状态</div>
                    <div style={{ marginTop: 4 }}>
                      <span className={`badge ${pingResult.reachable ? 'badge-safe' : 'badge-caution'}`}>
                        {pingResult.reachable ? '可达' : '不可达'}
                      </span>
                    </div>
                  </div>
                  <div className="net-kpi-box">
                    <div className="muted" style={{ fontSize: 11.5 }}>发包 / 收包</div>
                    <div className="mono" style={{ fontSize: 15, fontWeight: 700, marginTop: 4 }}>
                      {pingResult.transmitted} / {pingResult.received}
                    </div>
                  </div>
                  <div className="net-kpi-box">
                    <div className="muted" style={{ fontSize: 11.5 }}>丢包率</div>
                    <div
                      className="mono"
                      style={{
                        fontSize: 15,
                        fontWeight: 700,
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
                    <div className="muted" style={{ fontSize: 11.5 }}>最小 / 平均 / 最大延迟</div>
                    <div className="mono" style={{ fontSize: 13.5, fontWeight: 700, marginTop: 4 }}>
                      {pingResult.avgMs !== null
                        ? `${pingResult.minMs ?? '-'} / ${pingResult.avgMs} / ${pingResult.maxMs ?? '-'} ms`
                        : '无响应'}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="row-between" style={{ marginBottom: 6 }}>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => setPingRawOpen((v) => !v)}
                    >
                      {pingRawOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <Terminal size={13} />
                      原始输出
                    </button>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => void handleCopy(pingResult.rawOutput)}
                    >
                      <Copy size={12} /> 复制输出
                    </button>
                  </div>
                  {pingRawOpen && (
                    <pre className="net-terminal-pre">{pingResult.rawOutput}</pre>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Tool 2 & 3 side-by-side: TCP Probe & DNS Lookup */}
          <div className="grid-2">
            {/* TCP Port Probe */}
            <div className="card stack-sm">
              <div className="card-title">
                <Plug size={17} color="#0ea5e9" />
                TCP 端口连通探测
              </div>

              <div className="row-wrap" style={{ gap: 6 }}>
                {[
                  { label: 'localhost:3000', host: 'localhost', port: 3000 },
                  { label: 'github.com:443', host: 'github.com', port: 443 },
                  { label: '127.0.0.1:5432', host: '127.0.0.1', port: 5432 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    className="btn btn-sm btn-ghost mono"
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
                  style={{ width: 96, flexShrink: 0 }}
                  type="number"
                  min={1}
                  max={65535}
                  value={tcpPortInput}
                  onChange={(e) => setTcpPortInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !tcpLoading && void handleRunTcp()}
                  placeholder="端口"
                />
                <button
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
                <div className="net-probe-card stack-sm">
                  <div className="row-between">
                    <div className="row" style={{ gap: 8 }}>
                      {tcpResult.reachable ? (
                        <CheckCircle2 size={17} color="var(--success)" />
                      ) : (
                        <XCircle size={17} color="var(--danger)" />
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
              <div className="card-title">
                <Globe size={17} color="#10b981" />
                DNS 记录解析
              </div>

              <div className="row-wrap" style={{ gap: 6 }}>
                {['github.com', 'www.baidu.com', 'cloudflare.com'].map((preset) => (
                  <button
                    key={preset}
                    className="btn btn-sm btn-ghost mono"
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
                  style={{ width: 98, flexShrink: 0 }}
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
                <div className="net-probe-card stack-sm">
                  <div className="row-between">
                    <div className="row" style={{ gap: 6 }}>
                      <span className="badge badge-info">{dnsResult.recordType}</span>
                      <strong className="mono">{dnsResult.host}</strong>
                    </div>
                    <span className="muted mono" style={{ fontSize: 11.5 }}>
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
                            className="btn btn-sm btn-ghost btn-icon"
                            title="复制记录"
                            onClick={() => void handleCopy(rec)}
                          >
                            <Copy size={12} />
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
        <div className="modal-backdrop" onClick={() => !killing && setPendingKill(null)}>
          <div className="modal-panel stack-md" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <div className="row">
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: 'var(--danger-soft)',
                    color: 'var(--danger)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>确认结束进程并释放端口</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {pendingKill.processName} · PID {pendingKill.pid} · {pendingKill.protocol} 端口{' '}
                    {pendingKill.localPort}
                  </div>
                </div>
              </div>
              <button
                className="btn btn-ghost btn-icon"
                onClick={() => setPendingKill(null)}
                disabled={killing}
              >
                <X size={16} />
              </button>
            </div>

            <div className="banner banner-warning">
              <span>结束进程会立即中断该程序的网络连接并释放占用端口，请确认已保存相关工作。</span>
            </div>

            <label
              className="row"
              style={{
                cursor: 'pointer',
                fontSize: 13,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'var(--bg-subtle)',
              }}
            >
              <input
                type="checkbox"
                checked={forceKill}
                onChange={(e) => setForceKill(e.target.checked)}
              />
              <span>强制结束（SIGKILL / taskkill /F，用于无法正常退出的进程）</span>
            </label>

            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setPendingKill(null)} disabled={killing}>
                取消
              </button>
              <button
                className="btn btn-danger"
                onClick={() => void handleConfirmKill()}
                disabled={killing}
              >
                <XCircle size={15} />
                {killing ? '正在结束...' : forceKill ? '确认强制结束' : '确认结束进程'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
