import { createRoot } from 'react-dom/client';
import '../fonts.css';
import '../styles/app.css';
import '../styles/page.css';
import '../styles/stage.css';
import { Preview } from './Preview.tsx';

createRoot(document.getElementById('root')!).render(<Preview />);
