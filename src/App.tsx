import React, { useEffect, useState } from 'react';
import { DriverConsole } from './components/console/DriverConsole';
import { CuandoLlegaApp } from './components/cuandollega/CuandoLlegaApp';
import { AppShell } from './components/shared/AppShell';
import { SmartMovePro } from './components/smartmove/SmartMovePro';
import { TransitProvider } from './store/TransitContext';
import type { AppModule } from './types/transit';

function resolveInitialModule(): AppModule {
  if (typeof window === 'undefined') return 'u-touch';
  const params = new URLSearchParams(window.location.search);
  const mod = params.get('module');
  if (mod === 'u-touch' || mod === 'u-pro' || mod === 'smartmove' || mod === 'cuandollega') {
    return mod;
  }
  return 'u-touch';
}

export const App: React.FC = () => {
  const [activeModule, setActiveModule] = useState<AppModule>(resolveInitialModule);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('module', activeModule);
    window.history.replaceState({}, '', url.toString());

    const titles: Record<AppModule, string> = {
      'u-touch': 'EFISAT U+ Touch · Consola de Conductor AVL-PRO',
      'u-pro': 'EFISAT U+ Pro · Terminal Embarcada AVL-PRO',
      smartmove: 'Smart Move Pro · Centro de Operaciones y Diagramas',
      cuandollega: '¿Cuándo Llega? / ¿Cuándo Pasa? · Arribos en Vivo',
    };
    document.title = titles[activeModule];
  }, [activeModule]);

  return (
    <TransitProvider>
      <AppShell activeModule={activeModule} onSelectModule={setActiveModule}>
        {activeModule === 'u-touch' && <DriverConsole hardwareModel="U+TOUCH" />}
        {activeModule === 'u-pro' && <DriverConsole hardwareModel="U+PRO" />}
        {activeModule === 'smartmove' && <SmartMovePro />}
        {activeModule === 'cuandollega' && <CuandoLlegaApp />}
      </AppShell>
    </TransitProvider>
  );
};

export default App;
