import {
  AlertTriangle,
  BusFront,
  Download,
  MonitorSmartphone,
  Radio,
  Satellite,
  Smartphone,
  Wifi,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useTransit } from '../../store/TransitContext';
import type { AppModule } from '../../types/transit';
import { formatClockHms } from '../../utils/time';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface AppShellProps {
  activeModule: AppModule;
  onSelectModule: (mod: AppModule) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ activeModule, onSelectModule, children }) => {
  const { snapshot, liveUnits, driverSession, realGps, syncedTabsActive, clockNowMs } = useTransit();
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const activePanics = liveUnits.filter((u) => u.panicActive);
  const unreadAlerts = snapshot.alerts.filter((a) => !a.acknowledged).length;

  const isLightMode = activeModule === 'cuandollega';

  return (
    <div className={`app-shell ${isLightMode ? 'app-shell--light' : 'app-shell--dark'}`}>
      <header className="ecosystem-bar">
        <div className="ecosystem-bar__brand">
          <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="AVL-PRO" className="ecosystem-bar__logo" />
          <div className="ecosystem-bar__title-group">
            <span className="ecosystem-bar__brand-name">EFISAT · AVL-PRO</span>
            <span className="ecosystem-bar__brand-sub">{snapshot.cityName}</span>
          </div>
        </div>

        <nav className="ecosystem-nav" aria-label="Módulos del ecosistema EFISAT">
          <button
            id="nav-module-utouch"
            type="button"
            className={`eco-tab ${activeModule === 'u-touch' ? 'eco-tab--active' : ''}`}
            onClick={() => onSelectModule('u-touch')}
          >
            <Smartphone size={16} />
            <span>U+ Touch</span>
          </button>
          <button
            id="nav-module-upro"
            type="button"
            className={`eco-tab ${activeModule === 'u-pro' ? 'eco-tab--active' : ''}`}
            onClick={() => onSelectModule('u-pro')}
          >
            <MonitorSmartphone size={16} />
            <span>U+ Pro</span>
          </button>
          <button
            id="nav-module-smartmove"
            type="button"
            className={`eco-tab ${activeModule === 'smartmove' ? 'eco-tab--active' : ''}`}
            onClick={() => onSelectModule('smartmove')}
          >
            <Satellite size={16} />
            <span>Smart Move Pro</span>
            {unreadAlerts > 0 && <span className="eco-tab__badge">{unreadAlerts}</span>}
          </button>
          <button
            id="nav-module-cuandollega"
            type="button"
            className={`eco-tab ${activeModule === 'cuandollega' ? 'eco-tab--active' : ''}`}
            onClick={() => onSelectModule('cuandollega')}
          >
            <BusFront size={16} />
            <span>¿Cuándo Llega?</span>
          </button>
        </nav>

        <div className="ecosystem-bar__status">
          {activePanics.length > 0 && (
            <button
              type="button"
              className="status-chip status-chip--panic"
              onClick={() => onSelectModule('smartmove')}
            >
              <AlertTriangle size={14} />
              <span>SOS #{activePanics[0].interno}</span>
            </button>
          )}

          <div
            className={`status-chip ${
              driverSession.gpsMode === 'GPS_REAL'
                ? realGps.lastFixMs
                  ? 'status-chip--gps-real'
                  : 'status-chip--warn'
                : 'status-chip--sim'
            }`}
            title="Fuente de posicionamiento activa"
          >
            <Radio size={13} />
            <span>{driverSession.gpsMode === 'GPS_REAL' ? 'GPS REAL' : 'SIM GPS'}</span>
          </div>

          {syncedTabsActive && (
            <div className="status-chip status-chip--sync" title="Sincronizado en vivo con otras pestañas">
              <span>SYNC</span>
            </div>
          )}

          <div className={`status-chip ${isOnline ? 'status-chip--online' : 'status-chip--offline'}`}>
            <Wifi size={13} />
            <span className="mono">{formatClockHms(clockNowMs)}</span>
          </div>

          {installPrompt && (
            <button id="btn-install-pwa" type="button" className="btn-install-pwa" onClick={handleInstall}>
              <Download size={14} />
              <span>Instalar PWA</span>
            </button>
          )}
        </div>
      </header>

      <main className="ecosystem-main">{children}</main>
    </div>
  );
};
