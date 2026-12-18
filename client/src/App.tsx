import { useEffect, useState } from 'react';
import { Shell } from './components/Shell';
import { DeepDive } from './views/DeepDive';
import { Screener } from './views/Screener';
import { Shopping } from './views/Shopping';

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash || '#/screener');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/screener');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const recipeMatch = hash.match(/^#\/recipe\/(\d+)/);
  const recipeId = recipeMatch ? Number(recipeMatch[1]) : null;
  return (
    <Shell route={hash}>
      {recipeId != null ? <DeepDive recipeId={recipeId} /> : hash.startsWith('#/shopping') ? <Shopping /> : <Screener />}
    </Shell>
  );
}
