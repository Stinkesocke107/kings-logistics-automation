# Kings Logistics — Vollständiges Systemverzeichnis (46 aktive Workflows)

Inventar-Stand: 26. November 2026. Die Abschlussprüfung (`node kings-system-open-work.js --summary`) erzeugt nun das aktuelle UTC-Berichtsdatum und 46 individuelle Nachweislisten. Dieses Dokument deckt **jede derzeit im Kings-GitHub-Repository vorhandene GitHub-Actions-YAML-Datei** ab. Die eigentlichen Skripte und Discord-Ausgaben hängen jeweils an diesen Workflows; ein Workflow kann mehrere zusammengehörige Schritte ausführen.

> **Historischer Stand am 1. November 2026:** Der ungenutzte YouTube-Publisher `Kings Social Video News` wurde auf ausdrücklichen Wunsch des CEO entfernt. **42 aktive Workflows: 31 automatisch, 11 manuell/on-change.** Der historische Social-Publisher-Zustand (`data/social-news-state.json`) bleibt unverändert gespeichert. TruckersMP News, Changelog und der externe PostPing bleiben erhalten.

> **Historischer Stand am 21. November 2026:** 44 registrierte Workflow-Dateien auf `main` (32 zeitgesteuert; 12 manuell oder bei Codeänderungen); die Fahrer-Registrierungsworkflows waren damals neu erfasst. Diese Zahl bleibt als historischer Vergleich erhalten.

> **Stand am 19. Dezember 2026 (historisch):** 46 registrierte Workflows (32 zeitgesteuert, 14 manuell oder bei Codeänderungen). Neu sind die **manuelle, zugriffsgesperrte** Statusverwaltung `event-operations-manual-review.yml` und der **ursprünglich standardmäßig deaktivierte** Discord-Prüfkommandolauf `event-operations-discord-review.yml` für Event Operations #18. Der Discord-Lauf wurde nach privater Freigabe eines geschützten Kanals und der Event-Coordinator-Rollen am 26. November 2026 nachweislich im Echtbetrieb getestet. Die abschließende Fach- und CEO-Abnahme ist weiterhin offen. Maßgeblich sind `.github/workflows/` und `kings-workflow-registry.js`.

> **22. Dezember 2026:** Driver-/HR-Tages-, Wochen- und Monats-Einzelpublikationen waren bereits deaktiviert. Ihre vier redundanten Dauer-Zeitpläne sind entfernt; manuelle Diagnose, bisherige Historie, die separate Driver Welcome Review und die unabhängigen Verifikationen bleiben erhalten. Die zentralen festen Driver- und HR-Übersichten behalten ihre getrennten Berechtigungen. Die zuletzt gespeicherten VTC-Perioden bleiben historische Daten; kein Ersatznachweis für aktuelle HR-Recruiting-Statistiken.

## Neu: separate System- und Funktionsabnahme

Das bestehende 46-Workflow-Inventar zeigt **welche Komponenten vorhanden sind und laufen**. Ob ein **gesamtes System komplett fertig** ist, wird nun unabhängig davon anhand belegter Einzel-Funktionen, Integration, Live-Ergebnis, Schutz und expliziter Schlussfreigabe beurteilt:

- [Kings System- und Funktionsabnahme](KINGS-SYSTEM-UND-FUNKTIONSABNAHME-2026-11-26.md)
- Ausführbarer Nachweis: `kings-system-acceptance.js` (`node kings-system-acceptance.js`).
- #18 Discord Staff Review wurde am 26.11.2026 real aktiviert und lieferte bestätigte verschlüsselte Staff-Statusänderungen. Das ist **nicht gleich vollständige Schlussabnahme**; seine ausstehenden Integrations- und Bediennachweise stehen in der neuen Liste.
- Das gestrichene Event-Booking/Slot-Management #17 ist weiterhin ausgeschlossen. Keine neuen automatischen Event-Freigaben aus dieser Statusmatrix ableiten.

> **29. Dezember 2026:** Die beiden bereits unterdrückten Management-Einzelpublikationen sind zu Offline-Archivprüfungen ohne Zeitplan geworden. Das Register zählt weiterhin 46 Dateien, jetzt 25 zeitgesteuert und 21 manuell/bei Änderungen; keine produktive Datenquelle oder öffentliche Monatsveröffentlichung entfällt.

## Grundregeln

- **46 erfasst**, davon **25 automatisch eingeplant** und **21 ohne eigenen Dauer-Zeitplan** (manuell/bei Änderungen). Kein derzeitiger Workflow bleibt außerhalb des Verzeichnisses.
- Einziger gemeinsamer **technischer Wiederanlauf-Takt: etwa alle 5 Minuten**, zusätzlich durch vorhandene `workflow_run`-Signale. Der Scheduler startet nur überfällige, ausdrücklich freigegebene Produzenten. Er führt nicht alle 46 Systeme blind alle fünf Minuten aus. Für den Driver Probation Tracker gibt es jetzt ausschließlich einen prüfbaren Wiederanlauf nach mindestens drei Stunden ohne Erfolg, mit einer Stunde Sperrfrist; das Skript darf nur HR-Hinweismeldungen verschicken und weder Mitglieder noch Rollen ändern.
- **Live Tracker → Statistics → Central Overview** arbeiten innerhalb **einer** Pipeline mit demselben nachgewiesenen Snapshot-Zeitstempel. Convoy Center, zwölfmonatiger read-only Calendar und bestehendes Convoy Overview arbeiten in derselben Pipeline im nominellen 5-Minuten-Takt. Die Calendar-Projektion muss exakt zum Overview-Snapshot passen, bevor das vorhandene Discord-Overview aktualisiert wird; ein GET-Readback bestätigt die gemeinsame Generation. Ausfall oder Verzögerung bleiben sichtbar. Core E2E, Stable Core Baseline und Final Freeze sammeln nach erfolgreicher Syntax-/Test-Vorprüfung auch bei einem operativen Blocker die unabhängigen Prüfnachweise. Jeder fehlgeschlagene Pflichtschritt bleibt ein blocker; Aggregation kann keine Freigabe erteilen, wenn ein vorheriger Pflichtschritt fehlgeschlagen ist. Eine blockierte Final Freeze-Ausführung schreibt weder Final-State noch Baseline-Referenz. Die persistierte Convoy-Completeness prüft eindeutige Thread-IDs und reconciliert aktive/archivierte Threads, Templates, Testthreads und Lesefehler mit den Summen. Ihr Zeitstempel bezeichnet die ursprüngliche Checker-Generation, nicht den späteren Schreibzeitpunkt; mehr als 15 Minuten oder widersprüchliche Zählungen bleiben kritisch. Der bestehende zentrale Recovery-Scheduler verwendet bei einem zur letzten erfolgreichen Live-Ausführung passenden versionierten Convoy-Nachweis den tatsächlichen Quellenzeitpunkt für seinen 5-Minuten-Takt. Ohne passenden Nachweis bleibt der konservative Abschlusszeitpunkt maßgeblich; fehlgeschlagene Läufe behalten ihren Cooldown. Aktive Läufe werden nie dupliziert. News, Convoys, Fahrerrollen und Berichte haben unabhängige Ausgangsdaten und können nicht sinnvoll als ein einziger Live-Datenbankstand gelten.
- **News & Changelog:** Der News-Verifier bindet den Nachweis an den aktuellsten gespeicherten Artikel, den Dedupe-Stand und die exakte Discord-Nachricht. Ein neuer Artikel erhält erst nach erfolgreichem TMP-Abgleich und vollständiger begrenzter Dublettenprüfung einen Nachweis; bei unverändertem Artikel wird die Originalnachricht erneut direkt gelesen und der bereits akzeptierte Quellen-/Eindeutigkeitsnachweis wiederverwendet. Der Changelog speichert für neue bestätigte Releases pro Nachricht exakte ID, originalen Zeitstempel und SHA-256 des öffentlichen Inhalts im bestehenden Archiv. Die unabhängige Prüfung liest diese IDs direkt und prüft Ziel, Inhalt und Mentions; alte Releases bleiben mit dem ausdrücklich gekennzeichneten historischen Zeitfenster-Nachweis erhalten, ohne nachträglich erfundene IDs. Keine zusätzlichen Workflows oder Veröffentlichungen zur Abnahme.
- **Monthly Reports & Discord Milestones:** Producer und Verifier prüfen dieselbe begrenzte, chronologisch validierte Discord-Historie bis zum Beginn des Zielmonats (maximal 60 Seiten); bei unvollständiger Sicht keine Annahme eines fehlenden Berichts. Künftige Monatsberichte speichern den originalen Discord-Zeitstempel und SHA-256 des exakt gelesenen Inhalts im vorhandenen Archiv, die Verifier lesen den exakten Nachrichtenbeleg. Alte Veröffentlichungen bleiben unverändert. Der Monatsbericht zählt aus dem Discord-Milestone-Journal ausschließlich tatsächlich veröffentlichte Ereignisse mit eindeutiger Nachrichten-ID und ursprünglichem Zeitstempel im Berichtsmonat, trennt historische TMP-Meilensteine, Baselines und partielle/unverfügbare Abdeckung. Der unabhängige Audit prüft alle publizierten Discord-Milestones, nicht nur den letzten. Die Dezember-Umstellung und freigegebene LIMITED-Policy sind unverändert; eine begrenzte Veröffentlichung ist keine volle Statistikabnahme.
- **Live-Publikationsabnahme:** Die unabhängige Discord-Prüfung liest bei GitHub-Läufen eine aktuelle, unveränderliche main-Generation der sechs aggregierten Live-Dateien, ohne fremden Code auszuchecken oder Dateien zu überschreiben. Bei zeitgleicher Veröffentlichung sind bis zu drei vollständige GET-Prüfungen zulässig; ein Mix aus verschiedenen Generationen bleibt unzulässig. Der offizielle Fallback bindet seine tatsächlich verwendete anonyme Discord-Meilensteinprojektion an denselben Quellenzeitpunkt, damit spätere Änderungen des Milestone-Journals keinen alten Inhalt umdeuten. Fehlende/abweichende Nachweise und echte Karten-/Statistiklücken bleiben offen; der Fallback belegt niemals vollständige Kings-Online-Daten.
- Für **jede automatisch geplante** Pipeline prüft `system-monitoring.js` auf reale Produktionsläufe und auf das letzte erfolgreiche Ergebnis. Die dort hinterlegte **Frischefrist ist ein Alarmgrenzwert**, nicht die beabsichtigte Ausführungsfrequenz. Häufigkeiten stehen direkt im jeweiligen Workflow-`schedule`.
- Bei `on-change` und `manual` wird überprüft, dass die Werkzeuge vorhanden und klassifiziert sind. Ein nicht gestarteter manueller Restore darf nicht allein wegen Inaktivität rot werden.
- Ein fehlgeschlagener reiner `push`-Test ist ein CI-Problem, nicht automatisch ein Ausfall des Live-Feeds. Der jeweils separate CI-Lauf bleibt einsehbar. Ein fehlgeschlagener produktiver Lauf zählt weiterhin.
- Warnungen erscheinen im Discord-Monitor und im technischen Bericht. **DEGRADED** ist kein grüner, vollständig störungsfreier Zustand; eine Warnung soll aber nicht durch einen künstlich fehlgeschlagenen Monitoring-Workflow einen weiteren Ausfall auslösen.
- Für kritische Ausfälle gilt weiterhin fail-closed: **UNHEALTHY** und kritische Issues blockieren die technische Abnahme.

## Alle Bereiche und alle Workflows

### Automation

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `central-scheduler.yml` | Automatisch | 20 Min. (kritisch) |
| `self-healing.yml` | Automatisch | 90 Min. (Warnung) |
| `system-monitoring.yml` | Automatisch | 120 Min. (Warnung) |

### Backup

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `backup-recovery-verification.yml` | Bei Codeänderungen | Keine zeitgesteuerte Frist |
| `core-backup.yml` | Automatisch | 2160 Min. (kritisch) |
| `core-recovery.yml` | Nur manuell | Keine zeitgesteuerte Frist |

### Changelog

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `add-changelog-entry.yml` | Nur manuell | Keine zeitgesteuerte Frist |

### Convoys

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `convoy-announcement-verifier.yml` | Automatisch | 180 Min. (Warnung) |
| `convoy-checker.yml` | Automatisch | 15 Min. (kritisch) |
| `event-operations-manual-review.yml` | Nur manuell | Keine zeitgesteuerte Frist |
| `event-operations-discord-review.yml` | Automatisch | Im Echtbetrieb getestet, nur für freigegebene Rollen/Kanäle; 90 Min. Monitoring-Frischegrenze; keine automatische Eventfreigabe |
| `legacy-convoy-import.yml` | Nur manuell | Keine zeitgesteuerte Frist |

### Drivers

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `driver-achievements.yml` | Automatisch | 2160 Min. (Warnung) |
| `driver-management.yml` | Automatisch | 150 Min. (kritisch) |
| `driver-register-onboarding.yml` | Automatisch | 240 Min. (Warnung) |
| `driver-tmp-vtc-review.yml` | Nur manuell | Offline-Historientests; keine API/Discord-Schreibzugriffe |
| `driver-updates.yml` | Automatisch | 30 Min. (kritisch) |
| `milestones.yml` | Automatisch | 30 Min. (Warnung) |
| `probation.yml` | Automatisch | 180 Min. (Warnung) |

### HR & Staff

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `hr-leadership.yml` | Nur manuell | Historische Review-Sicherheitsprüfung; keine Produktionsschreibrechte |
| `staff-leadership-live-overview.yml` | Automatisch | 90 Min. (Warnung) |
| `staff-management.yml` | Automatisch | 150 Min. (kritisch) |

### Leadership

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `leadership-dashboard.yml` | Automatisch | 780 Min. (Warnung) |

### Live Data

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `live-tracker.yml` | Automatisch | 30 Min. (kritisch) |

### News

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `changelog.yml` | Automatisch | 75 Min. (Warnung) |
| `news-production-verification.yml` | Automatisch | 180 Min. (Warnung) |
| `news.yml` | Automatisch | 35 Min. (Warnung) |

### Reports

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `driver-leadership-reports.yml` | Bei Codeänderungen / manuell | Archivprüfung; separate manuelle Welcome Review und bestehender GET-only Privacy-Preflight |
| `driver-weekly-summary.yml` | Nur manuell | Offline-Archivprüfung; keine Einzelpublikation |
| `event-leadership-reports.yml` | Automatisch | 2400 Min. (Warnung) |
| `hr-leadership-reports.yml` | Bei Codeänderungen / manuell | Offline-Archivprüfung; keine Einzelpublikation |
| `hr-weekly-summary.yml` | Nur manuell | Offline-Archivprüfung; keine Einzelpublikation |
| `management-monthly-report.yml` | Bei Codeänderungen / manuell | Offline-Archivprüfung; keine Einzelpublikation |
| `management-weekly-overview.yml` | Nur manuell | Offline-Archivprüfung; keine Einzelpublikation |
| `monthly-report.yml` | Automatisch | 50400 Min. (Warnung) |
| `staff-leadership-reports.yml` | Nur manuell | Archiv-/Journalprüfung, keine Veröffentlichung |

### Security

| Workflow | Betrieb | Frischeprüfung |
|---|---|---|
| `api-resilience-verification.yml` | Bei Codeänderungen | Keine zeitgesteuerte Frist |
| `core-baseline-verification.yml` | Bei Codeänderungen | Keine zeitgesteuerte Frist |
| `core-e2e-verification.yml` | Bei Codeänderungen | Keine zeitgesteuerte Frist |
| `final-freeze-verification.yml` | Automatisch | 540 Min. (Warnung) |
| `git-state-hardening-verification.yml` | Bei Codeänderungen | Keine zeitgesteuerte Frist |
| `leadership-dashboard-verification.yml` | Bei Codeänderungen | Keine zeitgesteuerte Frist |
| `monthly-report-verification.yml` | Automatisch | 55000 Min. (Warnung) |
| `self-healing-stress-verification.yml` | Bei Codeänderungen | Keine zeitgesteuerte Frist |
| `system-tests.yml` | Bei Codeänderungen | Keine zeitgesteuerte Frist |
| `weekly-reports-verification.yml` | Automatisch | 12000 Min. (Warnung) |


Die **Driver-Registrierung** läuft alle zwei Stunden über `driver-register-onboarding.yml` (Minute 17 ungerader UTC-Stunden). Seit CEO-Entscheidung 23.12.2026 ausschließlich Discord; kein zusätzlicher VTC-Zeitplan oder Plattformabgleich. `driver-tmp-vtc-review.yml` ist ausschließlich manueller Offline-Test alter Verträge; keine produktive API-Abfrage. Bestehende Registerdaten und History bleiben erhalten.

## Gemeinsame Driver-Datenquelle und getrennte Aufgaben

Driver Management, Driver Updates und Driver Register verwenden dieselbe autoritative Driver-/Trial-Rollenklassifizierung (`currentDrivers`). Driver Management besteht zusätzlich auf dem bestätigten Trial-Rollenschema und mindestens einem aktuellen Driver. Ein Mitglied mit beiden Rollen zählt nur als Driver; Bots und ehemalige Mitglieder zählen nicht zur aktuellen Mitgliedschaft.

- Driver Management schreibt die geschützte aktuelle Driver-Mitgliedschaft und das aggregierte Register-Ergebnis.
- Driver Updates führt die unabhängige Beobachtung der Driver-/Trial-Rollen und die bisherige geschützte Änderungshistorie; öffentliche Member Updates besitzen eine eigene Publikationskontrolle. Das Kompatibilitätsfeld `currentDrivers` in Driver Updates bedeutet Driver + Trial, während Driver Management damit ausschließlich bestätigte Driver meint.
- Der bestehende gemeinsame Member-Updates-Publisher (Driver + Staff) speichert die letzten 256 bestätigten Zustellbelege ausschließlich im vorhandenen AES-GCM-verschlüsselten `data/member-updates.json`, gemeinsam mit dem Mitglieder-Checkpoint. Nach erfolgreichem exakten Discord-GET werden Message-/Channel-/Bot-ID, Ereignisart, HMAC-Referenz, HMAC-Inhaltsnachweis und Prüfzeit festgehalten; keine Personen-/Rollen-IDs, Namen oder Nachrichteninhalte im Beleg oder öffentlichen Status. Ein fehlgeschlagener Readback oder State-Save rückt den Checkpoint nicht vor; ein erneuter Lauf versöhnt den gleichen Originalpost ohne erneutes Senden. Alte Checkpoints ohne Belege sind kompatibel, werden aber niemals rückwirkend als zugestellt deklariert. Im bereits autorisierten technischen Secret-Kontext kann `node member-updates.js --verify-receipts` alle **vorhandenen** Belege per GET prüfen; nur aggregierter Status, kein Schreiben/Posten, `NO_RECEIPTS` bedeutet keine neue Zustellevidenz. Keine neue Workflow-Datei, kein neuer Secret-Scope und kein automatischer Test-Ping; unabhängige produktive Abnahme mit einer echten späteren Rolle-/Mitgliedsänderung bleibt offen.
- Driver Register Onboarding prüft und pflegt die originalen Eintritts-/Rückkehrnachweise im bestehenden geschützten Register. Frische Berechtigungs- und Quellenprüfungen vor Schreibaktionen bleiben unabhängig.
- Der bestehende Discord Driver Consensus gleicht die getrennten Driver-, Trial- und Register-Aggregate ab. Unterschiedliche Beobachtungszeiten oder fehlende Quellen dürfen nicht durch Kopieren eines Zählers verdeckt werden.

Keine neuen Workflows, Datenbanken, Zeitpläne oder API-Endpunkte. Keine Rollen-, Ticket- oder Serverkonfigurationsänderung.

## Interne Zuständigkeit historischer Workflows (29. Dezember 2026)

Die folgenden neun registrierten Workflows sind keine eigenständigen zeitgesteuerten Produktionssysteme. Alle bleiben vorerst erhalten; das Entfernen eines Workflows oder seiner Daten erfordert eine gesonderte Abhängigkeitsprüfung.

- `driver-leadership-reports.yml`, `driver-weekly-summary.yml`, `hr-leadership-reports.yml`, `hr-weekly-summary.yml`: historische Archivprüfungen. Die bestehenden festen Leadership-Übersichten sind autoritativ. Die alten Vorschau-/Publish-Einstiege und zugehörigen Secrets, Laufzeitaufrufe und Git-Schreibschritte sind aus den vier Workflow-Dateien entfernt; die historischen Skripte und Journale bleiben unverändert. Drei Workflows sind vollständig offline; Driver Leadership Reports behält ausschließlich die separate, explizit manuell gestartete Welcome Review und den bestehenden GET-only Privacy-Preflight bei relevanten Pushes. Die Dateinamen und Konsolidierungsmarker bleiben als Referenz der unabhängigen Prüfungen bestehen.
- `hr-leadership.yml`, `staff-leadership-reports.yml`, `driver-tmp-vtc-review.yml`: manuelle Offline-Sicherheits-/Archivprüfungen. Ihr Testumfang bleibt auch in der bestehenden allgemeinen Offline-Test-Suite erhalten.
- `management-weekly-overview.yml`, `management-monthly-report.yml`: historische Offline-Archivprüfungen ohne eigene Zeitpläne oder produktive Secrets. Die bisherigen Einzelveröffentlichungen waren bereits durch die konsolidierte Leadership-Grenze unterdrückt; die alte Management-Monthly-Quelle erhält weiterhin synthetische AES- und Vollständigkeitstests. Der feste Management-Dashboard-Workflow und dessen unabhängige Verifikationen bleiben geplant. Der öffentliche Monthly Report und seine Verifikation bleiben eigenständig. Vollständige aktuelle Driver-/HR-Wochen- und Monatsabdeckung im bestehenden Management-Dashboard ist weiterhin ein separates Abnahmeziel. Der zentrale Überblick verwendet für abgeschlossene Event-Zeiträume dieselbe frisch geprüfte verschlüsselte Historie wie Event Leadership. Driver-Rollenänderungen werden erst ab der expliziten Quellenkennzeichnung im bestehenden anonymen Verlauf als beobachtete Änderungen ausgewiesen; historische unmarkierte Einträge, unvollständige Beobachtungen und fehlende Werte sind keine bestätigten HR-Aufnahmen oder vollständigen Perioden. HR-Recruiting-Nachweise bleiben im privaten HR-Leadership-Bereich. Die private HR-Übersicht enthält die letzte abgeschlossene UTC-Woche (Montag bis Sonntag) zusätzlich zum laufenden und abgeschlossenen Monat, jeweils aus denselben autorisierten HR-Entscheidungen und Originalregister-Nachweisen. Ersteintritte, Rückkehrer und offene Belege werden getrennt ausgewiesen. Die Wochenzahlen bleiben aggregiert und werden nicht an Management, die Öffentlichkeit oder andere Systeme weitergeleitet. Die vollständige fachliche Periodenabnahme bleibt offen. Driver Leadership und Management zeigen exakt dieselben anonymen Wochen-/Monatsbeobachtungen aus einer gemeinsamen Projektion; der koordinierte GET-only-Check prüft die übereinstimmenden Werte, nicht historische Vollständigkeit. Der produktive Leadership-Loader liest keine stillgelegten Driver-, HR-, Staff- oder Management-Berichtsarchive beziehungsweise alte verschlüsselte HR-/Staff-Zustände mehr. Historische Skripte und Dateien bleiben erhalten und werden weiterhin nur über ihre vorgesehenen Offline-Archivprüfungen geprüft.
- Der aktuelle Staff Leadership Live Overview besitzt die feste Staff-Übersicht. Der konsolidierte Leadership Dashboard-Workflow veröffentlicht keine zweite Staff-Übersicht; seine anderen, getrennt berechtigten Zielansichten bleiben eigenständig.
- Keine Wiederaktivierung abgeschalteter Zeitpläne, keine zweite produktive Datenquelle, keine Änderung der Discord-Berechtigungen oder automatischen Personalentscheidungen.

Die Frischegrenzen der 25 zeitgesteuerten Workflows werden aus `kings-workflow-registry.js` übernommen und mit diesem Inventar abgeglichen. Der Driver Register läuft im Zweistundentakt; seine Monitoring-Frischegrenze beträgt 240 Minuten, nicht 2160 Minuten.

## Zuständigkeitsgrenzen außerhalb von GitHub

| Plattform/Dienst | Aktueller Automationsstatus | Kontrolle |
|---|---|---|
| TikTok `@kings__logistics` | PostPing (externer Discord-Bot) | Erfolgreiche Discord-Nachricht nach **neuem** Video überprüfen; GitHub kann den PostPing-Dienst nicht einsehen |
| Instagram `@kings___logistics` | PostPing (externer Discord-Bot) | Erfolgreiche Discord-Nachricht nach **neuem** Reel überprüfen; GitHub kann den Dienst nicht einsehen |
| Kings Discord Ticket/Support Center (Galaxy) | Extern konfigurierter Bot | Pre-Ticket-Formulare, Öffnungsnachricht, Ticket-Rechte und reale Erstellung direkt in Discord testen |
| TruckersMP | Datenquelle und Event-Plattform | GitHub zeigt nur API- und Synchronisationsnachweise; Verfügbarkeit liegt bei TruckersMP |
| Kings Logistics Website / Driver Hub | Eigenständiges Web-Projekt | Nur mit Repository/Hosting/Produktionszugang direkt verifizierbar |
| Öffentlicher Kings Hub und RealmMP | Weitere Projekte/Roadmap | Keine laufenden GitHub-Automationen dieses Repositories unterstellen |

## Geordnete Leadership-Veröffentlichung und Verifikation

- Bei einem Push auf `main`, der zugleich den konsolidierten Leadership-Publisher auslöst, prüft die bestehende read-only Verification zuerst die exakte Push-SHA, die Workflow-Identität und den erfolgreichen Abschluss dieses Publisher-Runs. Die Auslöser werden aus der bestehenden Producer-YAML und der vollständigen Git-Differenz abgeleitet; eine falsche oder ältere Ausführung zählt nicht. Es wird höchstens sechs Minuten auf die Laufmetadaten gewartet.
- Ohne gemeinsame Push-Pfade und bei manuellen Prüfungen bleibt die unabhängige Prüfung unmittelbar möglich. Die bereits vorhandene `workflow_run`-Nachprüfung bleibt bestehen. Fehlgeschlagene, abgebrochene, ausbleibende oder nicht eindeutig verifizierbare Veröffentlichungen bleiben sichtbare Fehler; keine automatische Wiederholung oder Erfolgsfiktion.
- Nur GitHub Actions-Leserechte werden für den Ablauf ergänzt; keine Discord-Schreibrechte, keine neuen Workflows, Nachrichten oder Zeitpläne. Die direkte Discord-Zustellung und die übrigen unabhängigen Core-/Quellenprüfungen bleiben verpflichtend.

## Technische Wiederherstellungsprüfung

- Das bestehende read-only Recovery-Polling verwendet eine monotone Laufzeitmessung für das Wartebudget; GitHub-Quellenzeitpunkte werden weiterhin anhand der tatsächlichen UTC-Wanduhr geprüft. Die ursprünglichen produktiven Warte- und Polling-Intervalle sowie die Scheduler-Allowlist bleiben unverändert.
- Der parallele Recovery-Integrationstest verwendet eine simulierte Uhr pro Beobachter und einen tatsächlich nach der Ausgangsabfrage auftauchenden Mock-Run. Damit kann ein ausgelasteter CI-Runner keine falsche Zeitüberschreitung mehr im Test verursachen. Fehlende, alte, mehrdeutige oder fehlgeschlagene Run-Nachweise führen weiterhin nicht zu einem Erfolg. Nur das bestehende Monitoring darf den Scheduler wecken; keine direkten Producer-/Personal-Dispatches.
- Self-Healing prüft zusätzlich in jedem Verifier-Ergebnis, dass geplante und ausgeführte Reparatur-Workflows vollständig und eindeutig eins zu eins zusammenpassen. Fehlende, doppelte, verwaiste oder ungültige Einträge blockieren sowohl eine gewöhnliche technische Abnahme als auch die Klassifikation `EXTERNAL-LIVE-DATA-BLOCKED`. Das gilt unabhängig von der aktuellen Live-Quellenverfügbarkeit; fehlgeschlagene Checks werden als solche protokolliert. Keine Änderung der bestehenden Scheduler-Allowlist, Dispatch- oder Wiederanlaufregeln.

## Prüfergebnis und reale Grenzen

- Das Dateiverzeichnis wird durch `tests/all-kings-workflows.test.cjs` mit den tatsächlichen YAML-Dateien abgeglichen; eine neue/gelöschte YAML ohne Registereintrag lässt die Tests fehlschlagen.
- Der Discord-Kanal `system-monitor` zeigt jetzt nicht nur eine einzelne veraltete „Leadership Overviews“-Datei, sondern aggregiert die **wirklich überwachten Workflow-Bereiche** mit gesunden/gesamten Werten.
- Insbesondere nach verspäteten GitHub-Cron-Läufen können echte Warnungen für Probation, Staff Leadership, Self-Healing oder andere Systeme erscheinen; das ist ein Signal für ein Produktionsproblem, nicht etwas, das wir aus den Prüfungen entfernen sollten.
- Nicht alle 46 Workflows wurden im Rahmen dieser Änderung manuell ausgelöst: Manuelle Restore- oder Import-Werkzeuge sollen **niemals** nur zu Testzwecken echte Daten/Discord-Rechte verändern.
- Ein erfolgreicher Offline-Test beweist Quellcode-/Konfigurationskonsistenz, nicht 24/7 Betriebszuverlässigkeit. Für eine Produktionsfreigabe echte Ausführung, Datenfrische und Discord-Zustellung über mindestens einen sinnvollen Zeitraum beobachten (für wöchentliche/monatliche Berichte über den entsprechenden Zeitraum).

## Sicherheitskorrektur: Loyalty Live-Rollenänderungen nur nach autorisierter manueller Freigabe

Der frühere Central-Scheduler-Fallback durfte einen ausgelassenen täglichen Loyalty-Lauf automatisch per `workflow_dispatch` im Modus `live` nachholen. Dies widerspricht dem seit PR #85/#90 dokumentierten operativen Grundsatz, dass Scheduled/Push nur `dry-run` sind und Live-Rollenänderungen privat vorab geprüft und explizit freigegeben werden müssen. **Dieser Fallback wurde aus `central-scheduler.yml` entfernt.**

- Automatische Driver Loyalty Schedule-/Push-Runs sind **weiterhin strikt `dry-run`**.
- `role_sync_mode=live` muss im bestehenden `driver-achievements.yml` bewusst manuell gewählt und nach geplanter Rollenaktion separat überprüft werden. Removal-Freigabe ist zusätzlich erforderlich.
- Central Scheduler darf keine unbeaufsichtigte Personal-/Loyalty-Rollenänderung nachholen, auch nicht bei ausbleibendem Cron-Lauf.
- Ein ausgefallener tatsächlicher manueller Live-Sync wird nicht als automatisch ausgeführt dargestellt; die Management-Entscheidung bleibt offen. Kein Rollen-Write durch diesen Sicherheits-Patch.

