import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import './fonts.css';
import './styles.css';
import './retro.css';
import { BIG_KEYS, preloadStorage } from './state/bigStorage';

// the saved tracks, kits and the rest are read from IndexedDB first: the stores read them as they are made,
// so the app (and everything that makes a store) is loaded only after
void preloadStorage(BIG_KEYS).then(async () => {
  const [{ App }, { restorePresetFolder }] = await Promise.all([import('./App'), import('./state/presetFolder')]);
  // the presets folder chosen last time, if the browser still lets the page in
  void restorePresetFolder();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
