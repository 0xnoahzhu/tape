import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import { App } from './App';
import { startBridge } from './state/bridge';
import { useDesk } from './features/options/deskStore';
import { usePanels } from './features/panels/panelStore';
import { usePortfolioUi } from './features/portfolio/uiState';
import { removeRetiredKeys } from './lib/retiredKeys';
import { skinHint } from './lib/skin';
import { useOrderFeedback } from './state/orderFeedback';
import { useStore } from './state/store';
import { installLockKeyGuard } from './features/lock/actions';
import { focusLockInput } from './features/lock/LockScreen';
import { trackScrollbarWidth } from './ui/scrollGutter';
import { trackScrollbarHover } from './ui/scrollbarHover';

// Debug handle for scripted screenshots (see src/main/devCapture.ts): the stores.
(window as unknown as { __tape: unknown }).__tape = {
  store: useStore,
  panels: usePanels,
  feedback: useOrderFeedback,
  desk: useDesk,
  portfolio: usePortfolioUi,
};

// A window that replaced the last one for an appearance change (main: replaceMainWindow) opens where
// the change was made, Settings › General; a reload after that opens as usual.
if (new URLSearchParams(location.search).get('open') === 'settings') {
  useStore.getState().openSettings('view');
  history.replaceState(null, '', location.pathname);
}

// Per-device keys of features that are gone (the Portfolio dashboard's layout).
removeRetiredKeys();

// Apply the theme before first paint to avoid a flash.
const root = document.documentElement;
// The skin the last run used (App.tsx keeps it), so a glass window does not flash the solid one.
root.dataset.sk = skinHint();
root.dataset.platform = window.tapePlatform;
root.dataset.th = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
root.dataset.cv = 'cn';
// --sbw: the room a classic scrollbar takes, given back by scrollers with a stable gutter.
trackScrollbarWidth();
// Scrollbars widen and light up under the pointer (global.css).
trackScrollbarHover();

// Before anything else registers a key listener, so no shortcut runs behind the lock screen.
installLockKeyGuard(focusLockInput);

void startBridge();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
