import { create } from 'zustand';
export type Section = 'overview' | 'deck' | 'profiles' | 'macros' | 'actions' | 'icons' | 'integrations' | 'automation' | 'diagnostics' | 'logs' | 'settings';
const SECTIONS: readonly Section[] = ['overview', 'deck', 'profiles', 'macros', 'actions', 'icons', 'integrations', 'automation', 'diagnostics', 'logs', 'settings'];
type UiState = { section: Section; selectedKey: string | null; sidebarOpen: boolean; setSection: (section: Section) => void; selectKey: (key: string | null) => void; toggleSidebar: () => void };
const hasWindow = typeof window !== 'undefined';
const sidebarStartsOpen = !hasWindow || window.innerWidth > 820;

// Each section has its own address (#/deck, #/logs, …): reload keeps the page,
// it can be bookmarked or shared, and the browser's back/forward buttons work.
// A hash route needs no server configuration (local API, Tauri or a static host).
// Only "#/…" is a route: plain anchors such as the public site's #instalar are not.
const isRoute = (hash: string) => hash.startsWith('#/');
export function sectionFromHash(hash: string): Section {
  if (!isRoute(hash)) return 'overview';
  const name = hash.slice(2).split(/[/?]/)[0];
  return (SECTIONS as readonly string[]).includes(name) ? name as Section : 'overview';
}
const hashFor = (section: Section) => `#/${section}`;

export const useUi = create<UiState>((set) => ({
  section: hasWindow ? sectionFromHash(window.location.hash) : 'overview',
  selectedKey: null,
  sidebarOpen: sidebarStartsOpen,
  setSection: (section) => {
    if (hasWindow && window.location.hash !== hashFor(section)) window.location.hash = hashFor(section);  // adds a history entry
    set({ section });
  },
  selectKey: (selectedKey) => set({ selectedKey }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
}));

if (hasWindow) window.addEventListener('hashchange', () => {
  if (!isRoute(window.location.hash)) return;
  const section = sectionFromHash(window.location.hash);
  if (useUi.getState().section !== section) useUi.setState({ section });
});
