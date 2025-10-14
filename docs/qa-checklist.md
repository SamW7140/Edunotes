# Edunotes NotebookLM QA Checklist

This checklist exercises the full tag-scoped NotebookLM workflow before publishing a release. Run it against a clean vault copy to avoid stale state and ensure the Python backend (if used) is reachable.

## Environment setup
- [ ] Install dependencies with `npm install` and build once with `npm run build` to verify the toolchain.
- [ ] Copy `manifest.json`, `main.js`, and `styles.css` into `<vault>/.obsidian/plugins/edunotes-notebooklm/`.
- [ ] Start or confirm access to the Python Edunotes backend (if remote summarisation is required).

## First-run sanity
- [ ] Enable the plugin in Obsidian and confirm the settings tab renders with defaults.
- [ ] Verify the workspace command (**Open Notebook workspace**) creates the view without errors.
- [ ] Confirm the status bar indicator appears after opening the workspace.

## Notebook creation & tagging
- [ ] Use **Create notebook from tag** to create a new notebook and accept the suggested tag.
- [ ] Add the suggested tag to at least two Markdown notes and ensure they appear under **Sources** with matching status badges.
- [ ] Rename one tagged note and confirm the membership preview updates automatically.
- [ ] Toggle the "Confirm before stripping tags" setting and test tag removal from the workspace view.

## Summaries & study aids
- [ ] Run **Generate study materials for active notebook** and wait for all artefacts to complete.
- [ ] Inspect the overview, questions, flashcards, and study guide for citations; verify run history entries capture duration and scope.
- [ ] Regenerate only flashcards and confirm other artefacts remain untouched while run history records the scoped run.

## Conversation & audio
- [ ] Ask a question in the conversation panel and confirm the reply cites source chunks.
- [ ] Switch notebooks and ensure conversation history persists per notebook.
- [ ] Enable audio generation in settings, run another regeneration, and confirm audio files are saved and playable in the workspace view.

## Remote model integration
- [ ] Change **Model provider** to **Custom endpoint (Python Edunotes)** and supply endpoint credentials.
- [ ] Regenerate the notebook and confirm summaries/questions/flashcards update with remote responses.
- [ ] Disconnect the network or stop the backend, trigger another regeneration, and verify graceful error notices with run history failures.

## Import & export
- [ ] Export the active notebook as Markdown and JSON and confirm the paths appear in run history and clipboard command output.
- [ ] Delete a notebook, re-import the Markdown export, and ensure tag remapping prompts if collisions occur.
- [ ] Use the import preview to inspect citations, study guide snippets, and conversation history before completing the merge.

## Analytics & automation
- [ ] Open the **Run history** analytics dashboard, change the time range and notebook filters, and verify charts update immediately.
- [ ] Trigger a regeneration via `app.workspace.trigger('notebooklm:regenerate-request', { notebookId })` in the developer console and confirm automation hooks fire events.
- [ ] Validate that automation scripts from `docs/automation-cookbook.md` (e.g., export chaining) run without errors.

## Cleanup & persistence
- [ ] Reload Obsidian and confirm the last active notebook, filter selections, and settings persist.
- [ ] Disable and re-enable the plugin to verify event listeners and status indicators clean up correctly.
- [ ] Remove the plugin folder, rebuild, and reinstall to ensure the release bundle is self-contained.

Document any deviations under known limitations before shipping.
