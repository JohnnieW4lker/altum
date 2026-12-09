import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import './styles.css';
import { Home } from './screens/Home';
import { GraphScreen } from './screens/GraphScreen';
import { ArchitectureScreen } from './screens/ArchitectureScreen';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/project/:projectId/branch/:branch" element={<GraphScreen />} />
        <Route path="/project/:projectId/architecture" element={<ArchitectureScreen />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
