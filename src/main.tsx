import '@fontsource-variable/golos-text/index.css';
import '@fontsource/forum/cyrillic-400.css';
import '@fontsource/forum/latin-400.css';
import '@fontsource/handjet/cyrillic-600.css';
import '@fontsource/handjet/latin-600.css';
import '@fontsource/neucha/cyrillic-400.css';
import '@fontsource/neucha/latin-400.css';
import '@fontsource/pt-mono/cyrillic-400.css';
import '@fontsource/pt-mono/latin-400.css';
import './styles/app.css';
import './styles/world.css';
import './styles/text.css';
import './styles/frames.css';

import { createRoot } from 'react-dom/client';
import { App } from './App';
import { api } from './core/api';
import { docs } from './core/docs';
import { useLang } from './core/i18n';
import { setting, useSettings, useThemes } from './core/settings';
import { makeState } from './parts/markdown';
import { Guard } from './ui/Guard';

docs.factory = makeState;

// Сначала настройки, потом окно: иначе оно мигнуло бы чужими цветами и языком.
await useSettings.getState().load();
await Promise.all([useThemes.getState().load(), api.dataList('langs').then(useLang.getState().setFiles, () => {})]);
useLang.getState().use(setting().lang, setting().fallback);
createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>);
