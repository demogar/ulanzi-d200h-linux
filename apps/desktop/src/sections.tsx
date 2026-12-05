import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, AppWindow, Cable, CircleCheck, CircleX, Clock3, Command, Download, FileText, FolderOpen, Globe, Keyboard, Layers3, Monitor, Moon, Music, Play, Plug, Radio, RefreshCw, Search, ShieldCheck, Sun, SunDim, Terminal, TriangleAlert, Upload, Zap } from 'lucide-react';
import { api, ButtonConfig, InstalledApp, Status } from './api';
import { t, rich, getLocale, LOCALES, useT, type Locale } from './i18n';

export const slotKeys = Array.from({ length: 13 }, (_, i) => `${Math.floor(i / 5)}_${i % 5}`);
export const allKeys = [...slotKeys, '2_3'];
export const keyLabel = (key: string) => (key === '2_3' ? t('keyLabel.wide') : t('keyLabel.key', { n: String(slotKeys.indexOf(key) + 1).padStart(2, '0'), key }));

export function ago(at?: number | null) {
  if (!at) return '';
  const seconds = Math.max(0, Math.round(Date.now() / 1000 - at));
  if (seconds < 60) return t('ago.seconds', { n: seconds });
  if (seconds < 3600) return t('ago.minutes', { n: Math.round(seconds / 60) });
  return new Date(at * 1000).toLocaleString(getLocale(), { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
}

const captureLabels = (): Record<string, string> => ({ active: t('captureLabel.active'), waiting: t('captureLabel.waiting'), error: t('captureLabel.error'), stopped: t('captureLabel.stopped'), starting: t('capture.starting') });

/** One summary used by the sidebar, top bar and overview, from real daemon state. */
export function connectionSummary(status?: Status) {
  if (!status) return { ok: false, label: t('summary.offline'), detail: t('summary.offline.detail') };
  const capture = status.runtime?.capture;
  if (capture?.state === 'active') return { ok: true, label: t('summary.active'), detail: capture.message };
  if (!status.daemon.running) return { ok: false, label: status.connected ? t('summary.d200hStopped') : t('captureLabel.stopped'), detail: t('summary.notRunning') };
  if (!status.connected) return { ok: false, label: t('summary.waiting'), detail: capture?.message ?? t('summary.connectDevice') };
  return { ok: false, label: captureLabels()[capture?.state ?? 'starting'] ?? t('summary.checking'), detail: capture?.message ?? '' };
}

function StateRow({ icon: Icon, title, ok, warn, text, meta }: { icon: typeof Activity; title: string; ok: boolean; warn?: boolean; text: string; meta?: string }) {
  return <div className="state-row">
    <div className={`state-icon ${ok ? 'ok' : warn ? 'warn' : 'bad'}`}><Icon size={15} /></div>
    <div className="state-text"><b>{title}</b><span>{text}</span></div>
    {meta && <time>{meta}</time>}
    <span className={`state-pill ${ok ? 'ok' : warn ? 'warn' : 'bad'}`}>{ok ? 'OK' : warn ? t('state.warning') : t('state.failed')}</span>
  </div>;
}

export function RuntimePanel({ status }: { status?: Status }) {
  if (!status) return <div className="card runtime-card"><div className="eyebrow">{t('runtime.eyebrow')}</div><p className="muted-text">{t('runtime.offline')}</p></div>;
  const capture = status.runtime.capture;
  const link = status.runtime.host_link;
  const info = status.runtime.device_info;
  const action = status.runtime.last_action;
  const lcd = status.lcd_sync.last;
  return <div className="card runtime-card">
    <div className="card-head"><div><div className="eyebrow">{t('runtime.eyebrow')}</div><h3>{t('runtime.title')}</h3></div>{status.daemon.stale && <span className="state-pill warn">{t('runtime.staleDaemon')}</span>}</div>
    <StateRow icon={Cable} title={t('runtime.usb')} ok={status.connected} text={status.connected ? `${status.input_capture.profile}${info?.Dversion ? ` · firmware ${info.Dversion}` : ''}` : t('runtime.usbMissing')} />
    <StateRow icon={Keyboard} title={t('runtime.capture')} ok={capture.state === 'active'} warn={capture.state === 'waiting' || capture.state === 'starting'} text={`${captureLabels()[capture.state] ?? capture.state}: ${capture.message}`} meta={ago(capture.at)} />
    <StateRow icon={Radio} title={t('runtime.hid')} ok={link?.keepalive === 'ok'} warn={!link || link.keepalive === 'disabled'} text={link ? `${link.message ?? ''}${link.last_heartbeat ? ` · heartbeat ${ago(link.last_heartbeat)}` : ''}` : status.daemon.running ? t('runtime.hidNoData') : t('common.daemonStopped')} meta={ago(link?.last_sent)} />
    <StateRow icon={Command} title={t('runtime.shortcuts')} ok={status.input_backend.ready} text={status.input_backend.detail} />
    <StateRow icon={Zap} title={t('runtime.lastAction')} ok={!!action?.ok} warn={!action} text={action ? `${action.slot}${action.title ? ` · ${action.title}` : ''}: ${action.message}` : t('runtime.noAction')} meta={ago(action?.at)} />
    <StateRow icon={Monitor} title={t('runtime.lcd')} ok={!!lcd?.ok && !!lcd.acknowledged} warn={!lcd || (lcd.ok && !lcd.acknowledged)} text={lcd ? (lcd.ok ? t('runtime.lcdResult', { status: lcd.acknowledged ? t('runtime.lcdAcked') : t('runtime.lcdNoAck'), frames: lcd.frames ?? 0, slots: (lcd.slots ?? []).join(', ') || t('runtime.lcdBlank') }) : t('runtime.lcdFailed', { error: lcd.message })) : t('runtime.noUpload')} meta={ago(lcd?.at)} />
  </div>;
}

type Notify = (message: string) => void;

export function useTestAction(notify: Notify) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, config }: { key: string; config?: ButtonConfig }) => api.testButton(key, config?.type === 'keys' || config?.type === 'text' || config?.type === 'multi' ? 3 : 0),
    onSuccess: (result) => { notify(result.scheduled ? `${result.message} ${t('test.focusTarget')}` : `${result.ok ? 'OK' : t('common.failed')}: ${result.message}`); qc.invalidateQueries({ queryKey: ['status'] }); qc.invalidateQueries({ queryKey: ['events'] }); },
    onError: (e: Error) => notify(e.message),
  });
}

export function Macros({ status, buttons, onEdit, notify }: { status?: Status; buttons: Record<string, ButtonConfig>; onEdit: (key: string) => void; notify: Notify }) {
  const macros = useQuery({ queryKey: ['macros'], queryFn: api.macros, staleTime: Infinity, refetchInterval: false });
  const test = useTestAction(notify);
  const last = status?.runtime.last_button;
  return <>
    <div className="page-heading compact"><div><div className="eyebrow"><span className="eyebrow-line" />{t('macros.eyebrow')}</div><h1>Macros</h1><p>{t('macros.subtitle')}</p></div></div>
    <div className="notice info"><Radio size={17} /><span>{rich('macros.notice', { hid: <b>{t('macros.notice.hid')}</b>, macro: <b>{t('macros.notice.macro')}</b> })}</span></div>
    <div className="card live-strip"><Activity size={16} /><span>{last ? <>{rich('macros.lastPress', { slot: <b>{last.slot}</b>, channel: last.channel === 'hid' ? t('macros.channel.hid') : t('macros.notice.macro'), source: last.source, ago: ago(last.at) })}</> : t('macros.noPress')}</span></div>
    <div className="card table-card"><table className="data-table"><thead><tr><th>{t('macros.col.key')}</th><th>{t('macros.col.hid')}</th><th>{t('macros.col.windows')}</th><th>{t('macros.col.mac')}</th><th>{t('macros.col.action')}</th><th /></tr></thead><tbody>
      {allKeys.map((key) => { const row = macros.data?.[key]; const config = buttons[key]; return <tr key={key} className={last?.slot === key ? 'highlight' : ''}>
        <td><b>{keyLabel(key)}</b></td><td><code>{row?.hid_slot ?? '—'}</code></td><td><code>{row?.windows ?? '—'}</code></td><td><code>{row?.mac ?? '—'}</code></td>
        <td>{config ? <span>{config.title || t('macros.untitled')} <small className="muted-text">· {describe(config)}</small></span> : <span className="muted-text">{t('deck.legend.noAction')}</span>}</td>
        <td className="row-actions"><button className="button secondary small" disabled={!config || test.isPending} onClick={() => test.mutate({ key, config })} title={config?.type === 'keys' ? t('macros.test.delayed') : t('macros.test.now')}><Play size={13} /> {t('common.test')}</button><button className="button subtle small" onClick={() => onEdit(key)}>{t('common.edit')}</button></td>
      </tr>; })}
    </tbody></table>{macros.error && <div className="notice warn"><TriangleAlert size={16} /><span>{(macros.error as Error).message}</span></div>}</div>
    <div className="notice info"><Clock3 size={16} /><span>{t('macros.wideNote')}</span></div>
  </>;
}

export function describe(config: ButtonConfig) {
  switch (config.type) {
    case 'keys': return (config.keys ?? []).join('+');
    case 'text': return t('describe.type', { text: `${(config.text ?? '').slice(0, 24)}${(config.text ?? '').length > 24 ? '…' : ''}` });
    case 'profile': return config.profile === 'next' ? t('describe.nextProfile') : config.profile === 'previous' ? t('describe.previousProfile') : t('describe.switchProfile');
    case 'page': return ({ back: t('describe.back'), home: t('describe.home'), next: t('describe.nextPage'), previous: t('describe.previousPage') } as Record<string, string>)[config.page ?? ''] ?? t('describe.openPage');
    case 'multi': return t('describe.steps', { count: config.steps?.length ?? 0 });
    case 'none': return t('describe.displayOnly');
    default: return (config.argv ?? []).join(' ');
  }
}

type Preset = { title: string; group: string; action: ButtonConfig; icon: typeof Activity };
const presets = (): Preset[] => [
  ...([[t('preset.copy'), ['ctrl', 'c']], [t('preset.paste'), ['ctrl', 'v']], [t('preset.cut'), ['ctrl', 'x']], [t('preset.undo'), ['ctrl', 'z']], [t('preset.redo'), ['ctrl', 'shift', 'z']], [t('preset.save'), ['ctrl', 's']], [t('preset.selectAll'), ['ctrl', 'a']], [t('preset.find'), ['ctrl', 'f']]] as [string, string[]][]).map(([title, keys]) => ({ title, group: t('preset.group.editing'), icon: Command, action: { type: 'keys' as const, title, keys } })),
  ...([[t('preset.switchWindow'), ['alt', 'Tab']], [t('preset.closeWindow'), ['alt', 'F4']], [t('preset.showDesktop'), ['super', 'd']], [t('preset.overview'), ['super']], [t('preset.fullScreen'), ['F11']], [t('preset.lockScreen'), ['super', 'l']], [t('preset.screenshot'), ['Print']]] as [string, string[]][]).map(([title, keys]) => ({ title, group: t('preset.group.windows'), icon: Monitor, action: { type: 'keys' as const, title, keys } })),
  ...([[t('preset.newTab'), ['ctrl', 't']], [t('preset.reopenTab'), ['ctrl', 'shift', 't']], [t('preset.closeTab'), ['ctrl', 'w']], [t('preset.reload'), ['F5']], [t('preset.nextTab'), ['ctrl', 'Tab']]] as [string, string[]][]).map(([title, keys]) => ({ title, group: t('preset.group.browser'), icon: Globe, action: { type: 'keys' as const, title, keys } })),
  ...([['GitHub', 'https://github.com'], ['YouTube', 'https://www.youtube.com'], ['Gmail', 'https://mail.google.com'], ['Spotify Web', 'https://open.spotify.com'], ['ChatGPT', 'https://chatgpt.com'], ['Claude', 'https://claude.ai']] as [string, string][]).map(([title, url]) => ({ title, group: t('preset.group.sites'), icon: Globe, action: { type: 'app' as const, title, argv: ['xdg-open', url] } })),
  ...([[t('media.playpause'), 'playpause', 'pack:streamline:entertainment-control-button-play-pause-button-television-buttons-movies-play-pause-video-controls'], [t('media.next'), 'next', 'pack:streamline:button-next-solid'], [t('media.previous'), 'previous', 'pack:streamline:button-previous-solid'], [t('media.volumeup'), 'volumeup', 'pack:streamline:volume-level-high-solid'], [t('media.volumedown'), 'volumedown', 'pack:streamline:volume-down-solid'], [t('media.mute'), 'mute', 'pack:streamline:volume-mute-solid'], [t('media.stop'), 'stop', 'pack:streamline:button-stop-solid']] as [string, string, string][]).map(([title, key, icon]) => ({ title, group: t('preset.group.media'), icon: Music, action: { type: 'keys' as const, title, keys: [key], icon } })),
  ...([[t('preset.back'), 'back', 'pack:streamline:arrow-round-left-solid'], [t('pages.home'), 'home', 'pack:streamline:home-3-solid'], [t('pageTarget.next'), 'next', 'pack:streamline:arrow-round-right-solid'], [t('preset.previousPage'), 'previous', 'pack:streamline:arrow-round-left-solid']] as [string, string, string][]).map(([title, page, icon]) => ({ title, group: t('preset.group.pages'), icon: FolderOpen, action: { type: 'page' as const, title, page, icon } })),
  { title: t('preset.nextProfile'), group: t('preset.group.pages'), icon: Layers3, action: { type: 'profile', title: t('preset.nextProfile'), profile: 'next', icon: 'pack:streamline:arrow-round-right-solid' } },
  { title: t('editor.profile.previous'), group: t('preset.group.pages'), icon: Layers3, action: { type: 'profile', title: t('editor.profile.previous'), profile: 'previous', icon: 'pack:streamline:arrow-round-left-solid' } },
  { title: 'Terminal', group: t('preset.group.apps'), icon: Terminal, action: { type: 'app', title: 'Terminal', argv: ['x-terminal-emulator'] } },
];

export function ActionLibrary({ buttons, apps, onApplied, notify }: { buttons: Record<string, ButtonConfig>; apps: InstalledApp[]; onApplied: () => void; notify: Notify }) {
  const [target, setTarget] = useState('0_0');
  const [query, setQuery] = useState('');
  const apply = useMutation({
    mutationFn: async (action: ButtonConfig) => {
      const current = buttons[target];
      // Keep the key's look (logo, colour) unless the action brings its own app logo.
      await api.saveButton(target, { ...action, color: current?.color ?? action.color ?? '#252936', icon: action.icon ?? current?.icon, display: target === '2_3' ? current?.display : undefined });
      try { return { sync: await api.syncIcons(), error: null as string | null }; } catch (error) { return { sync: null, error: error instanceof Error ? error.message : String(error) }; }
    },
    onSuccess: (result, action) => { onApplied(); notify(result.error ? t('actions.savedLcdError', { title: action.title, key: target, error: result.error }) : t('actions.saved', { title: action.title, key: target })); },
    onError: (e: Error) => notify(e.message),
  });
  const q = query.trim().toLowerCase();
  const list = presets();
  const groups = Array.from(new Set(list.map((p) => p.group)));
  const filteredApps = apps.filter((app) => app.name.toLowerCase().includes(q)).slice(0, q ? 60 : 24);
  return <>
    <div className="page-heading compact"><div><div className="eyebrow"><span className="eyebrow-line" />{t('actions.eyebrow')}</div><h1>{t('nav.actions')}</h1><p>{t('actions.subtitle')}</p></div></div>
    <div className="icon-library-toolbar"><label className="icon-search"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('actions.search')} /></label><label className="icon-target"><span>{t('actions.applyToKey')}</span><select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>{allKeys.map((key) => <option key={key} value={key}>{keyLabel(key)}{buttons[key]?.title ? ` · ${buttons[key].title}` : ''}</option>)}</select></label></div>
    {groups.map((group) => { const items = list.filter((p) => p.group === group && p.title.toLowerCase().includes(q)); return items.length ? <div key={group} className="library-group"><div className="eyebrow">{group.toUpperCase()}</div><div className="preset-grid">{items.map((preset) => <button key={preset.title} className="preset-item" disabled={apply.isPending} onClick={() => apply.mutate(preset.action)}><span className="preset-icon"><preset.icon size={16} /></span><b>{preset.title}</b><small>{preset.action.type === 'app' ? (preset.action.argv ?? []).slice(1).join(' ') || preset.action.argv?.[0] : describe(preset.action)}</small></button>)}</div></div> : null; })}
    <div className="library-group"><div className="eyebrow">{t('actions.installedApps', { count: apps.length })}</div><div className="preset-grid">{filteredApps.map((app) => <button key={app.id} className="preset-item" disabled={apply.isPending} onClick={() => apply.mutate({ type: 'app', title: app.name.slice(0, 48), argv: app.argv, icon: app.icon ?? undefined })}><span className="preset-icon">{app.icon ? <img src={`http://127.0.0.1:8765/api/apps/${encodeURIComponent(app.icon.slice(4))}/icon`} alt="" loading="lazy" /> : <AppWindow size={16} />}</span><b>{app.name}</b><small>{app.argv.join(' ')}</small></button>)}</div>{!filteredApps.length && <p className="muted-text">{t('actions.noApps')}</p>}</div>
    <div className="notice info"><ShieldCheck size={16} /><span>{t('actions.notice')}</span></div>
  </>;
}

export function Integrations({ notify }: { notify: Notify }) {
  const qc = useQueryClient();
  const checks = useQuery({ queryKey: ['integrations'], queryFn: api.integrations, refetchInterval: 10000 });
  const inputTest = useMutation({ mutationFn: api.inputTest, onSuccess: (r) => { notify(`${r.ok ? 'OK' : t('common.failed')}: ${r.message}`); qc.invalidateQueries({ queryKey: ['integrations'] }); }, onError: (e: Error) => notify(e.message) });
  const failing = (checks.data ?? []).filter((c) => !c.ok).length;
  return <>
    <div className="page-heading compact"><div><div className="eyebrow"><span className="eyebrow-line" />{t('integrations.eyebrow')}</div><h1>{t('nav.integrations')}</h1><p>{t('integrations.subtitle')}</p></div><div className="heading-actions"><button className="button secondary" onClick={() => checks.refetch()}><RefreshCw size={15} /> {t('integrations.check')}</button><button className="button primary" disabled={inputTest.isPending} onClick={() => inputTest.mutate()}><Keyboard size={15} /> {t('integrations.testShortcuts')}</button></div></div>
    {checks.data && <div className={`notice ${failing ? 'warn' : 'info'}`}>{failing ? <TriangleAlert size={16} /> : <CircleCheck size={16} />}<span>{failing ? <><b>{t(failing === 1 ? 'integrations.failing.one' : 'integrations.failing.other', { count: failing })}</b> {t('integrations.failing.hint')}</> : <b>{t('integrations.allOk')}</b>}</span></div>}
    <div className="integration-list">{(checks.data ?? []).map((check) => <div key={check.id} className="card integration-item"><div className={`state-icon ${check.ok ? 'ok' : 'bad'}`}>{check.ok ? <CircleCheck size={16} /> : <CircleX size={16} />}</div><div className="state-text"><b>{check.name}</b><span>{check.detail}</span>{!check.ok && check.fix && <code>{check.fix}</code>}</div><span className={`state-pill ${check.ok ? 'ok' : 'bad'}`}>{check.ok ? 'OK' : t('state.failed')}</span></div>)}</div>
    {checks.isLoading && <div className="empty-activity"><b>{t('integrations.checking')}</b></div>}
    {checks.error && <div className="notice warn"><TriangleAlert size={16} /><span>{(checks.error as Error).message}</span></div>}
    <div className="notice info"><Plug size={16} /><span>{t('integrations.notice')}</span></div>
  </>;
}

export function Automation({ status, notify }: { status?: Status; notify: Notify }) {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings, refetchInterval: false });
  const save = useMutation({ mutationFn: api.saveSettings, onSuccess: (data) => { qc.setQueryData(['settings'], data); qc.invalidateQueries({ queryKey: ['status'] }); notify(t('automation.saved')); }, onError: (e: Error) => notify(e.message) });
  const value = settings.data ?? status?.settings;
  const link = status?.runtime.host_link;
  const lcd = status?.lcd_sync.last;
  const toggles: { key: 'host_mode' | 'log_keys'; title: string; text: string }[] = [
    { key: 'host_mode', title: t('automation.hostMode.title'), text: t('automation.hostMode.text') },
    { key: 'log_keys', title: t('automation.logKeys.title'), text: t('automation.logKeys.text') },
  ];
  return <>
    <div className="page-heading compact"><div><div className="eyebrow"><span className="eyebrow-line" />{t('automation.eyebrow')}</div><h1>{t('nav.automation')}</h1><p>{t('automation.subtitle')}</p></div></div>
    <div className="card toggle-card">{toggles.map((toggle) => <label key={toggle.key} className="toggle-row"><div><b>{toggle.title}</b><span>{toggle.text}</span></div><input type="checkbox" className="switch" checked={!!value?.[toggle.key]} disabled={!value || save.isPending} onChange={(e) => save.mutate({ [toggle.key]: e.target.checked })} /></label>)}</div>
    <div className="card runtime-card"><div className="eyebrow">{t('automation.flows')}</div>
      <StateRow icon={RefreshCw} title={t('automation.resume')} ok={status?.runtime.capture.state === 'active'} warn={status?.runtime.capture.state === 'waiting'} text={status?.runtime.capture.message ?? t('common.noData')} meta={ago(status?.runtime.capture.at)} />
      <StateRow icon={Radio} title={t('automation.keepalive')} ok={link?.keepalive === 'ok'} warn={!link || link.keepalive === 'disabled'} text={link?.message ?? t('automation.noDaemonData')} meta={ago(link?.last_sent)} />
      <StateRow icon={Monitor} title={t('automation.reapply')} ok={!!value?.host_mode && !!lcd?.ok} warn={!value?.host_mode} text={value?.host_mode ? (lcd ? t('automation.lcdSource', { message: lcd.message, source: lcd.source }) : t('runtime.noUpload')) : t('common.disabled')} meta={ago(lcd?.at)} />
      <StateRow icon={Zap} title={t('automation.sync')} ok text={t('automation.sync.text')} />
    </div>
  </>;
}

export function SettingsPage({ status, dark, setDark, onImported, notify }: { status?: Status; dark: boolean; setDark: (dark: boolean) => void; onImported: () => void; notify: Notify }) {
  const { locale, setLocale } = useT();
  const fileInput = useRef<HTMLInputElement>(null);
  const exportProfile = useMutation({
    mutationFn: async () => { if (!status?.profile) throw new Error(t('settings.noActiveProfile')); return api.exportProfile(status.profile.id); },
    onSuccess: (data) => { const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `deckforge-${data.name.replace(/[^\w-]+/g, '_')}.json`; link.click(); URL.revokeObjectURL(url); notify(t('profiles.exported')); },
    onError: (e: Error) => notify(e.message),
  });
  const importProfile = useMutation({
    mutationFn: async (file: File) => { const data = JSON.parse(await file.text()); if (data?.format !== 'deckforge-profile' || typeof data.buttons !== 'object') throw new Error(t('settings.import.notProfile')); return api.importProfile({ name: t('settings.import.name', { name: String(data.name ?? t('settings.import.defaultName')).slice(0, 70) }), buttons: data.buttons, pages: Array.isArray(data.pages) ? data.pages : [] }); },
    onSuccess: (result) => { onImported(); notify(t('settings.import.done', { name: result.name })); },
    onError: (e: Error) => notify(t('settings.import.failed', { error: e.message })),
  });
  const commands = [['deckforge restart', t('settings.cmd.restart')], ['deckforge stop', t('settings.cmd.stop')], ['deckforge status', t('settings.cmd.status')], ['deckforge logs -f', t('settings.cmd.logs')], ['deckforge trigger 0_0', t('settings.cmd.trigger')]];
  return <>
    <div className="page-heading compact"><div><div className="eyebrow"><span className="eyebrow-line" />{t('settings.eyebrow')}</div><h1>{t('nav.settings')}</h1><p>{t('settings.subtitle')}</p></div></div>
    <div className="settings-grid">
      <div className="card"><div className="eyebrow">{t('settings.appearance')}</div><div className="theme-choice"><button className={`button ${dark ? 'primary' : 'secondary'}`} onClick={() => setDark(true)}><Moon size={15} /> {t('settings.dark')}</button><button className={`button ${!dark ? 'primary' : 'secondary'}`} onClick={() => setDark(false)}><Sun size={15} /> {t('settings.light')}</button></div><p className="muted-text">{t('settings.themeSaved')}</p><label className="field-label" htmlFor="language-select">{t('settings.language')}</label><select id="language-select" className="input" value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>{(Object.keys(LOCALES) as Locale[]).map((id) => <option key={id} value={id}>{LOCALES[id].label}</option>)}</select></div>
      <NameCard status={status} notify={notify} /><BrightnessCard status={status} notify={notify} />
      <div className="card"><div className="eyebrow">{t('settings.backup')}</div><p className="muted-text">{t('settings.backup.text', { name: status?.profile?.name ?? '—' })}</p><div className="theme-choice"><button className="button secondary" disabled={exportProfile.isPending} onClick={() => exportProfile.mutate()}><Download size={15} /> {t('common.export')}</button><button className="button secondary" disabled={importProfile.isPending} onClick={() => fileInput.current?.click()}><Upload size={15} /> {t('common.import')}</button><input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => { const file = e.target.files?.[0]; if (file) importProfile.mutate(file); e.target.value = ''; }} /></div></div>
      <div className="card"><div className="eyebrow">{t('settings.localService')}</div><dl className="info-list"><dt>API</dt><dd>http://127.0.0.1:8765 · PID {status?.pid ?? '—'} · build {status?.build ?? '—'}</dd><dt>Daemon</dt><dd>{status?.daemon.running ? `PID ${status.daemon.pid} · ${t('settings.mode')} ${status.daemon.mode ?? '—'} · build ${status.daemon.build ?? t('settings.oldBuild')}${status.daemon.stale ? ` (${t('settings.stale')})` : ''}` : t('settings.stopped')}</dd><dt>{t('settings.session')}</dt><dd>{status ? `${status.input_backend.session} · ${status.input_backend.desktop || '—'}` : '—'}</dd><dt>{t('settings.data')}</dt><dd>{t('settings.dataPath')}</dd></dl></div>
      <div className="card"><div className="eyebrow">{t('settings.commands')}</div><ul className="command-list">{commands.map(([command, text]) => <li key={command}><code>{command}</code><span>{text}</span></li>)}</ul></div>
    </div>
  </>;
}

function NameCard({ status, notify }: { status?: Status; notify: Notify }) {
  const qc = useQueryClient();
  const saved = status?.settings.display_name ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const save = useMutation({ mutationFn: (display_name: string) => api.saveSettings({ display_name }), onSuccess: (data) => { qc.invalidateQueries({ queryKey: ['status'] }); setDraft(null); notify(data.display_name ? t('settings.name.saved', { name: data.display_name }) : t('settings.name.cleared')); }, onError: (e: Error) => notify(e.message) });
  const commit = () => { if (draft !== null && draft.trim() !== saved) save.mutate(draft.trim()); else setDraft(null); };
  return <div className="card"><div className="eyebrow">{t('settings.name.eyebrow')}</div>
    <p className="muted-text">{t('settings.name.text')}</p>
    <input className="input" maxLength={40} value={draft ?? saved} placeholder={t('settings.name.placeholder')} disabled={save.isPending} aria-label={t('settings.name')} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(null); }} />
  </div>;
}

function BrightnessCard({ status, notify }: { status?: Status; notify: Notify }) {
  const qc = useQueryClient();
  const saved = status?.settings.brightness ?? -1;
  const [level, setLevel] = useState<number | null>(null);
  const value = level ?? (saved >= 0 ? saved : 80);
  const save = useMutation({ mutationFn: (brightness: number) => api.saveSettings({ brightness }), onSuccess: (data) => { qc.invalidateQueries({ queryKey: ['status'] }); setLevel(null); notify(data.brightness >= 0 ? t('settings.brightness.saved', { value: data.brightness }) : t('settings.brightness.off')); }, onError: (e: Error) => notify(e.message) });
  return <div className="card"><div className="eyebrow">{t('settings.brightness')}</div>
    <label className="toggle-row inline"><div><b>{t('settings.brightness.label')}</b><span>{t('settings.brightness.text')}</span></div><input type="checkbox" className="switch" checked={saved >= 0} disabled={save.isPending} onChange={(e) => save.mutate(e.target.checked ? value : -1)} /></label>
    {saved >= 0 && <div className="brightness-row"><SunDim size={16} /><input type="range" min={0} max={100} step={5} value={value} onChange={(e) => setLevel(Number(e.target.value))} onMouseUp={() => level !== null && save.mutate(level)} onKeyUp={() => level !== null && save.mutate(level)} onTouchEnd={() => level !== null && save.mutate(level)} /><b>{value}%</b></div>}
  </div>;
}

export function Logs({ events, onRefresh, limit, setLimit }: { events: { id: number; kind: string; message: string; created_at: string }[]; onRefresh: () => void; limit: number; setLimit: (limit: number) => void }) {
  const [kind, setKind] = useState('todos');
  const kinds = ['todos', 'button', 'action', 'error', 'sync', 'daemon', 'device', 'input'];
  const labels: Record<string, string> = { todos: t('logs.kind.all'), button: t('logs.kind.button'), action: t('logs.kind.action'), error: t('logs.kind.error'), sync: 'LCD', daemon: 'Daemon', device: 'USB', input: t('logs.kind.input') };
  const shown = kind === 'todos' ? events : events.filter((e) => e.kind === kind);
  return <>
    <div className="page-heading compact"><div><div className="eyebrow"><span className="eyebrow-line" />{t('logs.eyebrow')}</div><h1>{t('nav.logs')}</h1><p>{t('logs.subtitle')}</p></div><div className="heading-actions"><select className="input compact-select" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[100, 300, 1000].map((n) => <option key={n} value={n}>{t('logs.last', { n })}</option>)}</select><button className="button secondary" onClick={onRefresh}><RefreshCw size={15} /> {t('common.refresh')}</button></div></div>
    <div className="filter-chips">{kinds.map((k) => <button key={k} className={`chip ${kind === k ? 'active' : ''}`} onClick={() => setKind(k)}>{labels[k]} <small>{k === 'todos' ? events.length : events.filter((e) => e.kind === k).length}</small></button>)}</div>
    <div className="card log-list">{shown.length ? shown.map((e) => <div className="log-row" key={e.id}><span className={`log-mark kind-${e.kind}`} /><span className="log-kind">{labels[e.kind] ?? e.kind}</span><b>{e.message}</b><time>{new Date(e.created_at + 'Z').toLocaleString(getLocale())}</time></div>) : <div className="empty-activity"><div className="empty-pulse"><FileText size={19} /></div><b>{t('logs.empty')}</b><span>{t('logs.emptyHint')}</span></div>}</div>
  </>;
}

