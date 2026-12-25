# Session Notes

A private SOAP note app for speech-language therapy sessions, served at `/notes/`. Static files only: no server and no accounts.

- **Speech to text** runs in the browser (Whisper via transformers.js, in `vendor/`). The model is downloaded from Hugging Face on first use; audio is not uploaded.
- **Storage** is IndexedDB, encrypted with AES-GCM under a passcode-derived key. A lost passcode cannot be recovered. Backups are encrypted files.
- **Sorting** dictation into S/O/A/P uses keyword rules in `logic.js`. The app never writes clinical judgments; it only adds arithmetic from trial counts.
- **Required items** (`missing()` in `logic.js`) follow the New York SSHSP Handbook, Update 10, "Session Notes", and, for Early Intervention, a summary of the state's FAQ on 10 NYCRR 69-4.26(c). Check both against current guidance.
- After changing any file, raise the `CACHE` version in `sw.js`.

Test: `node --test notes/tests/logic.test.mjs`. Run locally: `python3 -m http.server` from the repository root, then open `http://localhost:8000/notes/`.
