import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import CameraPhone from './world/CameraPhone.tsx';
import './index.css';

const pairId = new URLSearchParams(window.location.search).get('pair');
createRoot(document.getElementById('root')!).render(pairId ? <CameraPhone /> : <App />);
