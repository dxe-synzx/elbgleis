import { cloud } from './cloud';
import { ios } from './applemap';
import { t } from './i18n';
import { Title } from './ui';

const operator = (import.meta.env.VITE_OPERATOR ?? '') as string, mail = (import.meta.env.VITE_OPERATOR_MAIL ?? '') as string, hosted = !!import.meta.env.VITE_STATIC, closed = !!import.meta.env.VITE_PRIVATE;

/** Rechtstexte bleiben deutsch: Nur diese Fassung wird gepflegt. */
export const Legal = () => <><Title>{t('Impressum und Datenschutz')}</Title><div class="me legal" lang="de" dir="ltr">
  <section><h2>Impressum</h2>
    {operator ? <p>{operator.split('|').map((x) => <>{x}<br /></>)}E-Mail: <a href={`mailto:${mail}`}>{mail}</a></p> : <p>{closed ? 'Private Fassung für einen festen Kreis, nur mit Zugangscode.' : 'Private Testversion, nicht veröffentlicht.'}</p>}
    <p>Elbgleis ist ein privates, kostenloses und werbefreies Projekt. Es gehört nicht zum VVO, zur DVB oder zu einem anderen Verkehrsunternehmen. Alle Angaben ohne Gewähr.</p></section>
  <section><h2>Datenschutz in Kürze</h2>
    <p>Es gibt kein Konto, keine Werbung, {closed ? 'nur ein Cookie für deinen Zugangscode' : 'keine Cookies'} und keine Nutzungsanalyse. Favoriten, Orte, Einstellungen und Reisehistorie liegen nur auf deinem Gerät. Du kannst sie unter „Ich“ jederzeit exportieren oder löschen.</p>
    {operator && <p>Verantwortlich ist die im Impressum genannte Person.</p>}</section>
  <section><h2>Wohin Daten gehen</h2>
    <p>Dein Gerät fragt die folgenden Dienste direkt ab. Sie erhalten dabei immer deine IP-Adresse und technische Angaben deines Browsers oder Geräts und können sie in eigener Verantwortung speichern.</p>
    <ul class="plain">
      <li><b>Verkehrsverbund Oberelbe (VVO)</b><span>Haltestellen, Start, Ziel, Zeiten und Sucheingaben; bei „Mein Standort“ auch deine Koordinaten</span></li>
      <li><b>{ios ? 'Apple Maps (Apple)' : 'OpenFreeMap'}</b><span>der angezeigte Kartenausschnitt{ios && '; mit anderem Kartenstil stattdessen OpenFreeMap'}</span></li>
      <li><b>FOSSGIS e. V. (Valhalla)</b><span>Start und Ziel, nur bei Radrouten</span></li>
      <li><b>Open-Meteo</b><span>Wetterabfrage für Dresden, ohne deinen Standort</span></li>
      <li><b>nextbike</b><span>Abfrage aller Radstationen, ohne deinen Standort</span></li>
      {hosted && <li><b>Cloudflare</b><span>liefert diese Web-App aus und verarbeitet dafür Verbindungsdaten, auch in den USA</span></li>}
    </ul>
    <p>Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO, soweit die Abfrage deine Anfrage beantwortet, und sonst lit. f mit dem Interesse an einer sicheren und nützlichen App. Was auf deinem Gerät gespeichert wird, ist für die gewünschten Funktionen nötig (§ 25 Abs. 2 TDDDG).</p></section>
  <section><h2>Standort, Mitteilungen, Sprache</h2>
    <p>Der Standort wird nur nach deiner Zustimmung und nur bei geöffneter App gelesen (Art. 6 Abs. 1 lit. a DSGVO). Du kannst die Zustimmung in den Einstellungen deines Geräts oder Browsers jederzeit zurücknehmen. Erinnerungen plant dein Gerät selbst.</p>
    <p>Bei der Spracheingabe im Browser wandelt der Anbieter deines Browsers die Aufnahme in Text um, zum Beispiel Google oder Apple. Ohne Tippen auf das Mikrofon wird nichts aufgenommen.</p></section>
  {cloud && <section><h2>Abgleich, Kreis und Freigaben</h2>
    <p>Wenn du diese Funktionen einschaltest, speichert der Elbgleis-Server Ende-zu-Ende-verschlüsselte Daten, die er nicht lesen kann. Standortfreigaben verfallen spätestens nach 2 Stunden, Kreis-Einträge nach 7 Tagen, der Geräteabgleich nach 365 Tagen ohne Änderung. Für Push speichert er die Adresse deines Browsers beim Push-Dienst sowie Zeit und Text der Alarme und deine gemerkten Linien unverschlüsselt. Gegen Missbrauch zählt der Server Anfragen je IP-Adresse, nur im Arbeitsspeicher und höchstens einen Tag lang. Dieser Eintrag verfällt, wenn du die App 180 Tage nicht öffnest.</p></section>}
  <section><h2>Deine Rechte</h2>
    <p>Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit und Widerspruch und kannst dich bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel bei der Sächsischen Datenschutz- und Transparenzbeauftragten.</p></section>
</div></>;
