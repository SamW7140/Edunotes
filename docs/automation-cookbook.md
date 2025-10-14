# Automation cookbook

These examples demonstrate how to react to the NotebookLM plugin's events or trigger actions from scripts, snippets, or other plugins. Each snippet assumes it runs inside Obsidian (for example inside a DataviewJS code block, the Console, or a community automation plugin such as QuickAdd).

## Listen for regeneration completion and post a notice
```ts
const handler = (payload) => {
  const { notebookId, notebook, artifacts, durationMs } = payload;
  const name = notebook?.name ?? notebookId;
  new Notice(`Notebook ${name} regenerated (${Object.keys(artifacts).join(', ')}) in ${Math.round(durationMs / 1000)}s`);
};

const off = app.workspace.on('notebooklm:regeneration-completed', handler);
// If the host automation tool exposes registerEvent, call it so Obsidian cleans up automatically:
this?.registerEvent?.(off);
```

## Trigger a nightly regeneration of the active notebook
Schedule regenerations from a daily note template or the Developer Console. The plugin queues the request and respects any scoped preferences configured in settings.
```ts
const ACTIVE_SCOPE = { overview: true, questions: true, flashcards: true, studyGuide: true, audio: false };

const triggerRegeneration = () => {
  const plugin = app.plugins.getPlugin('edunotes-notebooklm');
  const activeId = plugin?.state?.getActiveNotebookId();
  if (!activeId) {
    new Notice('No active NotebookLM notebook to regenerate');
    return;
  }
  app.workspace.trigger('notebooklm:regenerate-request', {
    notebookId: activeId,
    scope: ACTIVE_SCOPE,
    source: 'automation-nightly'
  });
  new Notice('Queued nightly NotebookLM regeneration');
};

// Run immediately
triggerRegeneration();
// Or schedule via window.setTimeout / community scheduling plugins
```

## Export notebooks automatically after regeneration
Chain exports by listening for regeneration completions and invoking the plugin's export command.
```ts
const handler = async ({ notebookId }) => {
  const plugin = app.plugins.getPlugin('edunotes-notebooklm');
  const activeId = plugin?.state?.getActiveNotebookId();
  if (activeId !== notebookId) {
    plugin?.state?.setActiveNotebook(notebookId);
  }
  await app.commands.executeCommandById('notebooklm-export-active-markdown');
};

const off = app.workspace.on('notebooklm:regeneration-completed', handler);
this?.registerEvent?.(off);
```

## React to export completions with shell automation
Combine the clipboard helper command with an external shell script. Add the snippet to a Templater or QuickAdd macro to run after exports finish.
```ts
app.workspace.on('notebooklm:export-completed', async ({ path }) => {
  await app.commands.executeCommandById('notebooklm-copy-last-export-path');
  new Notice(`Copied export path: ${path}`);
  // External automation can watch the clipboard or NotebookLM/exports directory.
});
```

## Refresh notebooks that fall behind
Use the run-history API to locate notebooks with repeated failures and trigger manual follow-up.
```ts
const plugin = app.plugins.getPlugin('edunotes-notebooklm');
const notebooks = plugin?.notebooks?.list?.() ?? [];

const stale = notebooks.filter(nb => (nb.history ?? []).slice(0, 3).every(run => run.status === 'failed'));
if (stale.length) {
  stale.forEach(nb => app.workspace.trigger('notebooklm:regenerate-request', { notebookId: nb.id }));
  new Notice(`Queued regenerations for ${stale.length} stale notebooks`);
} else {
  new Notice('All notebooks look healthy');
}
```
