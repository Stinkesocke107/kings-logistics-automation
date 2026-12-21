# Kings Event — unabhängige Discord-Archivprüfung

Der bestehende Workflow `event-leadership-reports.yml` unterstützt weiterhin
`workflow_dispatch` mit `report=original-backup-discord-verify` und dem
ursprünglichen `backup_run_id`. Für GitHub-Anbindungen ohne Dispatch-Funktion
gibt es genau einen zusätzlichen Startweg, keine neue Workflow-Datei:

1. Erstelle einen PR gegen `main`, der ausschließlich
   `.github/requests/event-discord-backup-recovery.json` neu anlegt oder ändert.
2. Inhalt: `{"version":1,"backupRunId":"50717332955","requestId":"<32 lowercase hexadecimal characters>"}`.
   Die Run-ID muss die ursprüngliche veröffentlichte GitHub-Backup-Run-ID sein.
   Nutze bei jedem neuen Auftrag eine neue zufällige 128-bit Request-ID.
   Es dürfen keine privaten Discord-Daten, Schlüssel oder Zugangsdaten in der
   öffentlich einsehbaren Datei stehen.
3. Nach normaler Prüfung und Merge startet ausschließlich die getrennte
   Recovery-Route im bestehenden Event-Workflow. Kein Merge aus einer
   unautorisierten Quelle und keine Mischung mit anderen Dateiänderungen.
4. Der Ergebniscode 0 bezeichnet ein vollständig wiederhergestelltes Archiv;
   2 bezeichnet ein authentisch rückgelesenes **PARTIAL**-Archiv, weiterhin
   ohne Freigabe zur Bereinigung der Quellthreads. Andere Fehler bedeuten,
   dass die Wiederherstellung nicht nachgewiesen ist. Prüfe den tatsächlichen
   Logmarker `EVENT_BACKUP_DISCORD_STORED_READBACK_VERIFIED` mit `sent=0`.
   Eine partielle Quelle ist dadurch nicht vollständig geworden.

Keine neuen Discord-Uploads, keine GitHub-Artifact-Downloads oder -Uploads,
keine Source-Scans, keine Rollenänderungen, keine Bestätigungen oder Cleanup.
Der bestehende verschlüsselte Archivleser prüft die tatsächlichen
Kanalberechtigungen, Nachrichtenbesitzer, Teile, Manifest, Hash und
authentisierte Entschlüsselung. Der Request-Router hat keine Secrets, und
der Recovery-Job hat nur GitHub-Leserechte. Ungültige, gelöschte oder gemischte
Requests und unveränderte Request-IDs schlagen vor den Secret-Jobs fehl.
Ein gewöhnlicher späterer Push verarbeitet einen alten Request nicht erneut.
Die bestehenden Zeitpläne und manuelle Backup-/Report-Modi bleiben erhalten.

## Eng begrenzte Originalanhang-Diagnose

Nach ausdrücklicher CEO-Freigabe kann dieselbe isolierte Anforderungsdatei
`{"version":2,"operation":"attachment-diagnosis","backupRunId":"50717332955","requestId":"<neue 32-stellige Hex-ID>"}`
enthalten. Diese Route wird nur für ein authentifiziertes v3-Teilarchiv mit genau
zwei Größenabweichungen und keinem ausgelassenen Anhang ausgeführt. Sie lädt
ausschließlich die betreffenden Originalnachrichten und frischen CDN-Links
erneut per GET; Identitäten, Elternkanäle, Deklarationen und Pfade müssen
übereinstimmen. Andere Dateien werden nicht einzeln abgerufen.
Ein Größen-/Formatkonflikt bleibt ein Prüfauftrag, kein Verifizierungsersatz.

Die beiden Originalnachrichten-Links, Positionen, Größen und festen Statuswerte
werden nur verschlüsselt im bestehenden Event-State gespeichert. Nach sicherem
Git-Push und erneuter bestehender Event-Operations-Zugangsprüfung aktualisiert
der Bot genau die bestehende autorisierte Übersicht per PATCH und verifiziert sie
per GET. Ohne vorhandenen authentifizierten Message-Pointer, bei Zugriffskonflikt
oder fehlgeschlagener Persistierung keine Veröffentlichung und kein POST.
Keine kopierten Dateiinhalte, Dateinamen oder CDN-URLs; keine Änderung von
Originalen, Rollen, Review-Entscheidungen, Backup oder Cleanup. Normale
Dashboard-Aktualisierungen erhalten das private Diagnosefeld aus dem State.
