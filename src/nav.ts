export type PageId = 'dashboard' | 'chart' | 'signals' | 'trade' | 'sop' | 'risk' | 'backtest' | 'news' | 'journal' | 'settings';

export const NAV: { id: PageId; label: string; short: string; icon: string }[] = [
  { id: 'dashboard', label: 'Dashboard', short: 'Dash', icon: '◉' },
  { id: 'chart', label: 'Chart', short: 'Chart', icon: '▤' },
  { id: 'signals', label: 'Signals', short: 'Signal', icon: '⚡' },
  { id: 'trade', label: 'Active Trade', short: 'Trade', icon: '◎' },
  { id: 'sop', label: 'SOP', short: 'SOP', icon: '📋' },
  { id: 'risk', label: 'Risk', short: 'Risk', icon: '⚖' },
  { id: 'backtest', label: 'Backtest', short: 'Test', icon: '⏱' },
  { id: 'news', label: 'News', short: 'News', icon: '🗞' },
  { id: 'journal', label: 'Journal', short: 'Jrnl', icon: '✎' },
  { id: 'settings', label: 'Settings', short: 'Set', icon: '⚙' }
];
