# Edunotes NotebookLM Release Guide

Follow this guide whenever you cut a release so the published bundle, documentation, and metadata stay in sync.

## 1. Prepare the codebase
1. Ensure the `work` branch is up-to-date with mainline changes and that all roadmap tasks for the release are complete.
2. Update `manifest.json` and `package.json` version fields using semantic versioning.
3. Mirror the new version in `versions.json`, mapping it to the minimum supported Obsidian version.
4. Run `npm install` (if dependencies changed) and `npm run build`. Confirm `main.js` is produced without warnings.
5. Execute the [QA checklist](qa-checklist.md) end-to-end. Fix any blocking issues before continuing.

## 2. Produce the release bundle
1. Create a clean directory (for example, `dist/Edunotes-NotebookLM-vX.Y.Z/`).
2. Copy the following files into the directory:
   - `manifest.json`
   - `main.js`
   - `styles.css`
3. (Optional) Include additional documentation such as `README.md` or `docs/automation-cookbook.md` for convenience, but keep the plugin root uncluttered.
4. Zip the directory contents as `Edunotes-NotebookLM-vX.Y.Z.zip` for GitHub releases or manual distribution.

## 3. Draft release notes
1. Summarise headline features, bug fixes, and compatibility notes since the last release.
2. Highlight any new settings (e.g., Python endpoint options) or automation hooks.
3. Document known limitations discovered during QA so users can self-diagnose issues.

## 4. Publish on GitHub
1. Create a tag that matches the version in `manifest.json` exactly (no leading `v` unless the manifest includes it).
2. Draft a GitHub Release using the same version string as the title.
3. Upload the zipped bundle plus the individual `manifest.json`, `main.js`, and `styles.css` files.
4. Paste the release notes summary and link to the full changelog or README sections when relevant.

## 5. Notify users and contributors
1. Update the README "Release packaging" and "Known limitations" sections if the release introduced new caveats.
2. Share the release link in the Obsidian community channels or internal comms.
3. Triage any incoming issues and respond with references to the QA checklist or known limitations where applicable.

Keep this guide with the repository so future contributors can follow the same process without guesswork.
