import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initFrontendMonitoring } from './lib/monitoring.ts';

initFrontendMonitoring();

createRoot(document.getElementById('root')!).render(<App />);
