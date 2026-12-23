import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyTheme } from '@/lib/theme';
import { ClientApp } from './ClientApp';
import './client.css';

applyTheme();
createRoot(document.getElementById('root')!).render(<StrictMode><ClientApp /></StrictMode>);
