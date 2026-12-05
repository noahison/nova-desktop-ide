# Build-Audit

Stand: 4. Dezember 2026. Geprüft wurden `resources/`, `build/`, `package.json` (`electron-builder`) und die Pfadauflösung in `src/` und `electron/`. Größen und Dateiköpfe sind vom Dateisystem gelesen, nicht aus Tests abgeleitet.

## Vollständig

**Windows x64, lokale Inferenz.** `resources/llama/win32-x64/` enthält ein echtes `llama-server.exe` (PE/`MZ`, 10 240 Bytes, dünner Lader) plus `llama-server-impl.dll` (10 MB) und die CUDA-Laufzeit (`ggml-cuda.dll` 800 MB, `cublasLt64_12.dll` 474 MB, `cublas64_12.dll` 100 MB). `electron-builder` kopiert diese Dateien über `extraResources` nach `resources/llama/win32-x64/`.

**Apple Silicon.** `resources/llama/darwin-arm64/llama-server` ist ein Mach-O (`CF FA ED FE`, 49 984 Bytes) mit den zugehörigen `.dylib`-Bibliotheken, einschließlich `libggml-metal`.

**Diktat unter Windows.** `resources/models/whisper/whisper-cli.exe` (479 232 Bytes, PE) und `ggml-tiny-q5_1.bin` (32 152 673 Bytes) liegen vor, zusammen mit den `ggml-*.dll` und `SDL2.dll`. Der Filter in `extraResources` übernimmt sie nach `models/whisper`.

**Icons.** Alle drei von `electron-builder` verlangten Dateien existieren und sind gültig:

| Datei | Befund |
| --- | --- |
| `build/icon.ico` | 6 Größen, einschließlich 256×256. Fenster, NSIS und Windows-Tray (`extraResources` → `tray/icon.ico`). |
| `build/icon.icns` | Container `icns`, TOC mit `ic07`–`ic14` (bis 1024×1024). Mac-App-Icon. |
| `build/icon.png` | PNG, 512×512. Linux-Icon und Tray außerhalb von Windows. |

Es gibt kein eigenes `assets/`-Verzeichnis. UI-Icons kommen aus Lucide, nicht aus Bilddateien. NSIS-Sidebar und Installer-Banner sind nicht konfiguriert; electron-builder nutzt dann seine Standardgrafik plus `icon.ico`.

**SQLite in der gepackten App.** `better-sqlite3@13.2.0` hat `"gypfile": false` und N-API-Prebuilds für `win32-x64`, `win32-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64` und `linux-arm64` unter `node_modules/better-sqlite3/prebuilds/`. `asarUnpack` enthält `**/*.node`, `npmRebuild` ist `true`. Ein klassischer `NODE_MODULE_VERSION`-Absturz ist damit unwahrscheinlich. Ein separates `electron-rebuild`-Skript ist nicht nötig.

**Desktop-Datenpfad.** Der Electron-Hauptprozess setzt `AUTOMATON_USER_DATA_DIR` auf `app.getPath("userData")` (`electron/backend-process.ts`). Ohne diese Variable fällt `getAutomatonDir()` auf `os.homedir()` plus `.automaton` zurück. Ein frischer Windows-PC braucht dafür keinen hartkodierten `C:\`-Pfad.

**Weitere Sidecars.** Chroma, LanceDB und ein Python-Environment kommen im Projekt nicht vor. Die Workspace-Suche liegt in SQLite. Leere Ordner beschränken sich auf die `.gitkeep`-Dateien unten. Es gibt kein Build-Skript, das Engines herunterlädt; vorhandene Binaries sind ins Repository gelegt.

## Handlungsbedarf

### [Hoch] Mac Intel und Linux ohne llama-server

`resources/llama/darwin-x64/` und `resources/llama/linux-x64/` enthalten nur eine leere `.gitkeep`. Der `extraResources`-Filter sucht dort `llama-server` und Bibliotheken, findet aber nichts. Ein DMG für Intel-Macs und ein Linux-AppImage starten die lokale Engine mit `missing_binary`. Apple Silicon ist davon nicht betroffen.

### [Hoch] Whisper nur für Windows

Unter `resources/models/whisper/` liegt `whisper-cli.exe`, kein `whisper-cli` und kein `main`. `src/desktop-dictation.ts` sucht auf macOS und Linux genau diese Namen. Das Modell `ggml-tiny-q5_1.bin` ist plattformneutral und vorhanden. Diktat in einem Mac- oder Linux-Paket bleibt damit auf „Programm fehlt“, auch wenn das Modell mitkopiert wird.

### [Mittel] Installer-Größe unter Windows

Die CUDA-DLLs in `win32-x64` summieren sich auf etwa 1,4 GB und werden vollständig gepackt. Das ist kein fehlendes Asset. Ein NSIS-Build auf einer kleinen Platte oder ein Download für Endnutzer ohne NVIDIA-GPU trägt diese Laufzeit trotzdem mit.

### [Mittel] Sandbox-Pfade mit `/root`

Der Desktop-Start selbst hängt nicht daran. Mehrere Agentenpfade nutzen `process.env.HOME || "/root"` (`src/config.ts` `resolvePath`, `src/agent/loop.ts`, `src/agent/system-prompt.ts`, `src/runtime/client.ts`, Replikation und Skills). Auf Windows ist `HOME` oft leer, `USERPROFILE` nicht. Läuft einer dieser Pfade im Desktop-Backend, zeigt er auf `/root` statt auf das Benutzerprofil. `os.homedir()` wäre der passende Fallback.

### [Niedrig] Nicht angeforderte Architekturen

`win32-arm64` und `linux-arm64` haben weder llama-server noch whisper-cli. Die geforderten Ziele waren x64 plus Apple Silicon. SQLite-Prebuilds für diese ARM-Ziele sind vorhanden.

## Plattformmatrix

| Ziel | llama-server | Whisper-CLI | Modell `ggml-tiny` |
| --- | --- | --- | --- |
| win32-x64 | vorhanden | `whisper-cli.exe` | vorhanden |
| darwin-arm64 | vorhanden, mit Metal-dylibs | fehlt | vorhanden, wird mitkopiert |
| darwin-x64 | nur `.gitkeep` | fehlt | wird mitkopiert, Binary fehlt |
| linux-x64 | nur `.gitkeep` | fehlt | wird mitkopiert, Binary fehlt |
