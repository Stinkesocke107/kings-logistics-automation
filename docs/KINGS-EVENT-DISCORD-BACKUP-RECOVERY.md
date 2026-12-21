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
