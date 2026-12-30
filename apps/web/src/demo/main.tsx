import { createRoot } from 'react-dom/client';
import '../fonts.css';
import '../styles/app.css';
import '../styles/page.css';
import '../styles/stage.css';
import { Preview } from './Preview.tsx';

// On a site of its own, a link can lead straight to one part: "/#/tour".
const part = /^#\/(tour|venue-app)$/.exec(location.hash)?.[0];
createRoot(document.getElementById('root')!).render(<Preview start={part ?? '#/'} />);
