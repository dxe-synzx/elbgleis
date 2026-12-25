import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-ext-400.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-ext-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-ext-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-ext-700.css';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { effect } from '@preact/signals';
import { render } from 'preact';
import { isSecret, isShare } from './cloud';
import { Home, quick, Stop } from './home';
import { lang, t } from './i18n';
import { Legal } from './legal';
import { Follow, Live, publish, refreshLive } from './livetrip';
import { dark, MapView } from './map';
import { Alerts, Me, tellCircle } from './more';
import { active, circle, dropStale, endShare, favs, go, locate, online, setCircle, settings, stale, sync, syncNow, toast, view, type View } from './state';
import './style.css';
import { Bike, Meet, RouteView, Trips } from './trips';
import { Icon, type IconName } from './ui';

function Screen({ v }: { v: View }) {
  switch (v.tab) {
    case 'home': return <Home />;
    case 'trips': return <Trips init={v} />;
    case 'stop': return <Stop key={v.stop.id} stop={v.stop} />;
    case 'route': return <RouteView key={v.route.id} v={v} />;
    case 'live': return <Live />;
    case 'alerts': return <Alerts />;
    case 'me': return <Me />;
    case 'bike': return <Bike from={v.from} to={v.to} />;
    case 'meet': return <Meet />;
    case 'follow': return <Follow secret={v.secret} />;
    case 'legal': return <Legal />;
    case 'map': return null;
  }
}
const TABS: ['home' | 'trips' | 'map' | 'alerts' | 'me', IconName, string][] = [['home', 'home', 'Start'], ['trips', 'route', 'Verbindung'], ['map', 'map', 'Karte'], ['alerts', 'alert', 'Meldungen'], ['me', 'user', 'Ich']];

function App() {
  const v = view.value, withMap = ['stop', 'route', 'live', 'bike', 'follow'].includes(v.tab);
  return (
    <div class={`app v-${v.tab} ${withMap ? 'withmap' : ''}`}>
      <a class="skip" href="#main">{t('Zum Inhalt springen')}</a>
      <nav aria-label={t('Hauptmenü')}><span class="brand"><img src="./icon.svg" alt="" />Elbgleis</span>{TABS.map(([tab, icon, name]) => <button class={`nav-${tab}`} aria-current={v.tab === tab ? 'page' : undefined} onClick={() => go({ tab } as View)}><Icon name={icon} /><span>{t(name)}</span></button>)}</nav>
      <main id="main" tabIndex={-1}>{!online.value && <p class="offline" role="status">{t('Offline. Du siehst gespeicherte Daten.')}</p>}{active.value.share && <p class="notice warn" role="status"><span>{t('Dein Live-Standort wird geteilt.')}</span><button onClick={endShare}>{t('Freigabe beenden')}</button></p>}<Screen v={v} /></main>
      <MapView />
      <div class="toast" role="status" aria-live="polite">{toast.value && <p>{toast.value}</p>}</div>
    </div>
  );
}

effect(() => {
  const s = settings.value, root = document.documentElement;
  root.lang = lang();
  root.dir = lang() === 'ar' ? 'rtl' : 'ltr';
  root.dataset.theme = dark() ? 'dark' : 'light';
  root.classList.toggle('contrast', s.contrast);
  root.classList.toggle('cvd', s.cvd);
  root.classList.toggle('simple', s.simple);
  root.style.setProperty('--user', s.accent);
  // Helle Akzentfarben wie Gelb brauchen dunkle Schrift und auf Weiß einen dunkleren Ton.
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(s.accent.slice(i, i + 2), 16) / 255) ** 2.2);
  const bright = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18;
  root.classList.toggle('bright', bright);
  // Auf der Startseite steht die Uhr des Systems auf der Akzentfarbe.
  const night = view.value.tab === 'home' ? !bright : dark();
  // Auf Android liegt die Leiste auf festem dunklem Grund.
  if (Capacitor.isNativePlatform()) void SystemBars.setStyle({ style: night || Capacitor.getPlatform() === 'android' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
  root.style.fontSize = `${s.scale * (s.simple ? 1.2 : 1) * 100}%`;
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { settings.value = { ...settings.value }; });

function openLink() {
  const [, key, secret] = /^#(folge|kreis)=([\w-]+)$/.exec(location.hash) ?? [], hash = location.hash;
  if (hash) history.replaceState(null, '', location.pathname);
  if (key === 'folge' && isShare(secret)) go({ tab: 'follow', secret }, true);
  else if (hash === '#rechtliches') go({ tab: 'legal' }, true);
  else if (key === 'kreis' && isSecret(secret)) {
    const old = circle.value.secret;
    if (old !== secret && confirm(old ? t('Dem neuen Kreis beitreten? Deinen bisherigen Kreis verlässt du damit. Geteilt wird nur, was du antippst.') : t('Dem Kreis beitreten? Geteilt wird nur, was du antippst.'))) { void setCircle(secret); void tellCircle({}).catch(() => {}); }
    go({ tab: 'me' }, true);
  } else if (hash === '#home' || hash === '#work') void quick(hash.slice(1) as 'home' | 'work');
  else go(history.state?.tab ? history.state : { tab: 'home' }, true);
}
render(<App />, document.getElementById('app')!);
openLink();
addEventListener('hashchange', openLink);

// Hintergrundarbeit: Fahrt aktualisieren und nur bei aktiver Freigabe den Standort lesen.
setInterval(() => { if (view.value.tab !== 'live' || document.hidden) void refreshLive().catch(() => {}); }, 30000);
setInterval(() => {
  if (stale.value.length) void dropStale();
  const { share, route } = active.value;
  if (!route) return;
  if (share) void (Date.now() < route.end ? locate().catch(() => {}) : Promise.resolve()).then(publish).catch(() => {});
  if (circle.value.secret && circle.value.eta && Date.now() < route.end) void tellCircle({ text: t('Unterwegs'), eta: route.end }).catch(() => {});
}, 30000);
let timer: ReturnType<typeof setTimeout>;
effect(() => { favs.value; if (sync.value.secret) { clearTimeout(timer); timer = setTimeout(() => void syncNow().catch(() => {}), 2000); } });

if ('serviceWorker' in navigator && import.meta.env.PROD && !Capacitor.isNativePlatform() && location.protocol.startsWith('http')) void navigator.serviceWorker.register('./sw.js');
