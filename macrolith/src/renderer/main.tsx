import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { bootstrap } from './lib/store';

void bootstrap().catch((e) => {
  document.getElementById('root')!.textContent = `Failed to connect to the Macrolith core: ${String(e)}`;
});

createRoot(document.getElementById('root')!).render(<App />);
